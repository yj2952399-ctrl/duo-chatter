import {
  PermissionFlagsBits,
  ModalBuilder,
  FileUploadBuilder,
  LabelBuilder,
} from 'discord.js';
import { BotMissingError, MissingPermissionError, inviteFor } from './engine.js';
import { SPEED_PRESETS } from './settings.js';
import { TOPICS, CATEGORIES } from './brain/corpus.js';

const AVATAR_OPTIONS = 10;
const MAX_AVATAR_BYTES = 8 * 1024 * 1024;

function describe(err) {
  if (err instanceof BotMissingError) {
    return `${err.message}\n招待: ${err.invite ?? '(招待リンク不明)'}`;
  }
  if (err instanceof MissingPermissionError) {
    return `${err.message}\n(権限を付与するか、チャンネルの権限上書きを確認してください)`;
  }
  return err.message;
}

function guard(interaction) {
  if (!interaction.guildId) {
    interaction.reply({ content: 'サーバー内でのみ使えます', ephemeral: true });
    return false;
  }
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    interaction.reply({ content: 'サーバー管理権限が必要です', ephemeral: true });
    return false;
  }
  return true;
}

const sec = (ms) => `${(ms / 1000).toFixed(ms % 1000 === 0 ? 0 : 1)}秒`;
const pct = (v) => `${Math.round(v * 100)}%`;

function summary(s, cfg) {
  const quiet = s.quietHours ? `${s.quietHours.from}時〜${s.quietHours.to}時` : 'なし';
  return [
    '```',
    `間隔        : ${sec(s.minDelayMs)} 〜 ${sec(s.maxDelayMs)}`,
    `タイピング  : ${sec(s.typingMinMs)} 〜 ${sec(s.typingMaxMs)}`,
    `最大発言数  : ${s.maxTurns ? `${s.maxTurns}回` : '無制限'}`,
    `話題の長さ  : ${s.topicLengthMin} 〜 ${s.topicLengthMax} 発言`,
    `話題ストック: 組み込み${TOPICS.length} / 無効${s.disabledCategories.length} / 自作${s.customTopics.length}`,
    `話題メモリ  : ${s.topicMemory}件`,
    `リアクション: ${pct(s.reactChance)}`,
    `連投        : ${pct(s.repeatChance)}`,
    `履歴参照    : 直近 ${s.historyDepth} 発言`,
    `静かな時間  : ${quiet}`,
    `Webhook     : ${s.webhookEnabled ? `有効 (${s.webhookCount}人)` : '無効'}`,
    `AI          : ${s.aiEnabled ? '有効' : '無効'}${cfg.ai.enabled ? '' : ' (API未設定)'}`,
    `AI調整      : temp ${s.aiTemperature} / ${s.aiMaxTokens}tok / ${s.aiMaxChars}字 / ${s.aiTimeoutMs}ms`,
    `人格A       : ${s.personaA}`,
    `人格B       : ${s.personaB}`,
    `同鯖上限    : ${cfg.maxActiveGuilds}サーバー(全体設定)`,
    '```',
  ].join('\n');
}

// ---------------------------------------------------------------
// 添付された画像を Buffer に落とす
// ---------------------------------------------------------------
async function fetchAvatar(att) {
  if (!att) return null;
  if (att.size > MAX_AVATAR_BYTES) return null;
  if (att.contentType && !att.contentType.startsWith('image/')) return null;
  const res = await fetch(att.url).catch(() => null);
  if (!res?.ok) return null;
  return Buffer.from(await res.arrayBuffer());
}

async function collectAvatarOptions(interaction, max) {
  const buffers = [];
  const skipped = [];
  for (let i = 1; i <= Math.min(max, AVATAR_OPTIONS); i += 1) {
    const att = interaction.options.getAttachment(`avatar${i}`);
    if (!att) continue;
    const buf = await fetchAvatar(att);
    if (buf) buffers.push(buf);
    else skipped.push(att.name);
  }
  return { buffers, skipped };
}

async function applyAvatars(manager, list, buffers) {
  const failed = [];
  for (let i = 0; i < list.length; i += 1) {
    const wh = await manager.bots.a.fetchWebhook(list[i].id).catch(() => null);
    if (!wh) {
      failed.push(list[i].name);
      continue;
    }
    await wh
      .edit({ avatar: buffers[i] ?? null, reason: 'duo-chatter avatar' })
      .catch(() => failed.push(list[i].name));
  }
  return failed;
}

function resultText(channelId, list, buffers, skipped, failed) {
  const lines = list.map((w, i) => `・${w.name}${buffers[i] ? ' (画像あり)' : ''}`);
  return (
    `<#${channelId}> に ${list.length}人分のWebhookを発行しました。\n` +
    `${lines.join('\n')}\n` +
    (skipped.length ? `読み込みを飛ばした画像: ${skipped.join(', ')}\n` : '') +
    (failed.length ? `アイコン設定に失敗: ${failed.join(', ')}\n` : '') +
    '`/duo start` でこの人数の会話になります。'
  );
}

// ---------------------------------------------------------------
// モーダル(添付オプション未使用時の複数選択)
// ---------------------------------------------------------------
async function handleAvatarModal(interaction, { manager }) {
  if (!guard(interaction)) return;

  const guildId = interaction.guildId;
  const channelId = interaction.customId.split(':')[1];
  if (!channelId) {
    return interaction.reply({ content: '対象チャンネルが不明です', ephemeral: true });
  }

  const s = await manager.settingsFor(guildId);
  const count = Math.max(2, Math.min(AVATAR_OPTIONS, s.webhookCount || 2));

  await interaction.deferReply({ ephemeral: true });

  let files = [];
  try {
    files = [...interaction.fields.getUploadedFiles('avatars', true).values()];
  } catch {
    files = [];
  }

  const buffers = [];
  const skipped = [];
  for (const att of files.slice(0, count)) {
    const buf = await fetchAvatar(att);
    if (buf) buffers.push(buf);
    else skipped.push(att.name);
  }

  if (!buffers.length) {
    return interaction.editReply(
      '画像を読み込めませんでした。もう一度 `/duo-config webhook-setup` からやり直してください' +
        (skipped.length ? `\n対象外: ${skipped.join(', ')}` : ''),
    );
  }

  let list;
  try {
    list = await manager.setupWebhooks(guildId, channelId);
  } catch (err) {
    return interaction.editReply(`Webhook発行に失敗しました: ${describe(err)}`);
  }

  const failed = await applyAvatars(manager, list, buffers);
  return interaction.editReply(resultText(channelId, list, buffers, skipped, failed));
}

async function handleConfig(interaction, { manager }) {
  if (!guard(interaction)) return;
  const guildId = interaction.guildId;
  const sub = interaction.options.getSubcommand();
  const opt = (name) => interaction.options.getNumber(name);
  const int = (name) => interaction.options.getInteger(name);
  const cfg = manager.cfg;

  let patch = null;
  let note = '';

  switch (sub) {
    case 'show':
      return interaction.reply({ content: summary(await manager.settingsFor(guildId), cfg), ephemeral: true });
    case 'reset': {
      const s = await manager.resetSettings(guildId);
      return interaction.reply({ content: `初期値に戻しました。\n${summary(s, cfg)}`, ephemeral: true });
    }
    case 'speed': {
      const preset = interaction.options.getString('preset', true);
      if (preset === 'custom') {
        const min = opt('min');
        const max = opt('max');
        if (!min || !max) {
          return interaction.reply({ content: 'custom には min と max(秒)が必要です', ephemeral: true });
        }
        patch = { minDelayMs: min * 1000, maxDelayMs: max * 1000 };
        note = '任意の間隔に設定しました';
      } else {
        patch = SPEED_PRESETS[preset];
        note = `プリセット「${preset}」を適用しました`;
      }
      break;
    }
    case 'interval': {
      const min = opt('min', true);
      const max = opt('max', true);
      patch = { minDelayMs: min * 1000, maxDelayMs: max * 1000 };
      note = '発言間隔を変更しました';
      break;
    }
    case 'maxturns': {
      const count = int('count', true);
      patch = { maxTurns: count };
      note = count ? `最大${count}回で自動停止します` : '無制限にしました';
      break;
    }
    case 'typing': {
      patch = { typingMinMs: opt('min', true), typingMaxMs: opt('max', true) };
      note = 'タイピング時間を変更しました';
      break;
    }
    case 'reactchance': {
      patch = { reactChance: opt('percent', true) / 100 };
      note = 'リアクション確率を変更しました';
      break;
    }
    case 'repeatchance': {
      patch = { repeatChance: opt('percent', true) / 100 };
      note = '連投確率を変更しました';
      break;
    }
    case 'topiclength': {
      patch = { topicLengthMin: int('min', true), topicLengthMax: int('max', true) };
      note = '1話題あたりの発言数を変更しました';
      break;
    }
    case 'topicmemory': {
      patch = { topicMemory: int('count', true) };
      note = '直近の話題を避ける件数を変更しました';
      break;
    }
    case 'historydepth': {
      patch = { historyDepth: int('depth', true) };
      note = 'AIが参照する履歴数を変更しました';
      break;
    }
    case 'quiethours': {
      if (interaction.options.getBoolean('off')) {
        patch = { quietHours: null };
        note = '静かな時間を解除しました';
      } else {
        const from = int('from', true);
        const to = int('to', true);
        patch = { quietHours: { from, to } };
        note = `${from}時〜${to}時の間は発言しません`;
      }
      break;
    }
    case 'persona': {
      const bot = interaction.options.getString('bot', true);
      const style = interaction.options.getString('style', true);
      const tone = interaction.options.getString('tone');
      patch = bot === 'a' ? { personaA: style } : { personaB: style };
      if (tone) patch[bot === 'a' ? 'toneA' : 'toneB'] = tone;
      note = `bot ${bot.toUpperCase()} の人格を変更しました`;
      break;
    }
    case 'ai': {
      patch = { aiEnabled: interaction.options.getBoolean('enabled', true) };
      note = patch.aiEnabled ? 'AI生成を有効にしました' : 'テンプレート生成のみにしました';
      break;
    }
    case 'aituning': {
      patch = {};
      for (const [name, key] of [
        ['temperature', 'aiTemperature'],
        ['max_tokens', 'aiMaxTokens'],
        ['max_chars', 'aiMaxChars'],
        ['timeout_ms', 'aiTimeoutMs'],
      ]) {
        const v = opt(name);
        if (v !== null) patch[key] = v;
      }
      if (!Object.keys(patch).length) {
        return interaction.reply({ content: '変更する項目を1つ以上指定してください', ephemeral: true });
      }
      note = 'AIパラメータを変更しました';
      break;
    }
    case 'topics': {
      const s = await manager.settingsFor(guildId);
      const counts = new Map();
      for (const t of TOPICS) counts.set(t.category, (counts.get(t.category) ?? 0) + 1);
      const lines = Object.entries(CATEGORIES).map(([key, label]) => {
        const off = s.disabledCategories.includes(key);
        return `${off ? '×' : '○'} ${label} (${counts.get(key) ?? 0})`;
      });
      return interaction.reply({
        content: `組み込み話題: ${TOPICS.length}件\n${lines.join('\n')}\n自作: ${s.customTopics.length}件`,
        ephemeral: true,
      });
    }
    case 'category': {
      const name = interaction.options.getString('name', true);
      const enabled = interaction.options.getBoolean('enabled', true);
      const s = await manager.settingsFor(guildId);
      const set = new Set(s.disabledCategories);
      if (enabled) set.delete(name);
      else set.add(name);
      patch = { disabledCategories: [...set] };
      note = `${CATEGORIES[name]} を${enabled ? '有効' : '無効'}にしました`;
      break;
    }
    case 'topic-add': {
      const split = (v) => (v ? v.split(';').map((x) => x.trim()).filter(Boolean) : []);
      const entry = {
        label: interaction.options.getString('label', true).trim(),
        open: split(interaction.options.getString('open', true)),
        react: split(interaction.options.getString('react')),
        expand: split(interaction.options.getString('expand')),
        agree: split(interaction.options.getString('agree')),
        close: split(interaction.options.getString('close')),
      };
      const s = await manager.settingsFor(guildId);
      patch = { customTopics: [...s.customTopics.filter((t) => t.label !== entry.label), entry] };
      note = `話題「${entry.label}」を追加しました`;
      break;
    }
    case 'topic-remove': {
      const label = interaction.options.getString('label', true).trim();
      const s = await manager.settingsFor(guildId);
      const next = s.customTopics.filter((t) => t.label !== label);
      if (next.length === s.customTopics.length) {
        return interaction.reply({ content: `「${label}」は見つかりません`, ephemeral: true });
      }
      patch = { customTopics: next };
      note = `話題「${label}」を削除しました`;
      break;
    }
    case 'webhook-setup': {
      const store = await manager.store.loadGuild(guildId);
      const target = interaction.options.getChannel('channel')?.id ?? store.data.channelId;
      if (!target) {
        return interaction.reply({
          content: 'チャンネルを指定するか、先に `/duo channel` で保存してください',
          ephemeral: true,
        });
      }
      const count = int('count', true);
      const names = (interaction.options.getString('names') ?? '')
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);

      await manager.updateSettings(guildId, {
        webhookEnabled: true,
        webhookCount: count,
        webhookNames: names,
        webhookAvatar: '',
      });

      // 画像が添付されていればそれを使う(avatar1 が1人目)
      const attached = await collectAvatarOptions(interaction, count);
      if (attached.buffers.length) {
        await interaction.deferReply({ ephemeral: true });
        let list;
        try {
          list = await manager.setupWebhooks(guildId, target);
        } catch (err) {
          return interaction.editReply(`Webhook発行に失敗しました: ${describe(err)}`);
        }
        const failed = await applyAvatars(manager, list, attached.buffers);
        return interaction.editReply(resultText(target, list, attached.buffers, attached.skipped, failed));
      }

      // 未添付なら複数選択モーダル
      const modal = new ModalBuilder()
        .setCustomId(`duo-avatar:${target}`)
        .setTitle('アイコン画像を選択');
      modal.addComponents(
        new LabelBuilder()
          .setLabel(`アイコン画像(${count}枚まで)`)
          .setDescription('選んだ順に A, B, C… へ割り当てます。足りない人は既定アイコンになります')
          .setFileUploadComponent(
            new FileUploadBuilder()
              .setCustomId('avatars')
              .setMinValues(1)
              .setMaxValues(count)
              .setRequired(),
          ),
      );
      return interaction.showModal(modal);
    }
    case 'webhook-off': {
      const store = await manager.store.loadGuild(guildId);
      const target = interaction.options.getChannel('channel')?.id ?? store.data.channelId;
      await manager.updateSettings(guildId, { webhookEnabled: false });
      if (target) await manager.clearWebhooks(guildId, target).catch(() => {});
      note = 'Webhookを解除し、bot投稿に戻しました';
      break;
    }
    case 'webhook-status': {
      const s = await manager.settingsFor(guildId);
      const store = await manager.store.loadGuild(guildId);
      const target = store.data.channelId;
      const list = target ? s.webhooks?.[target] ?? [] : [];
      return interaction.reply({
        content:
          `Webhook: ${s.webhookEnabled ? '有効' : '無効'}\n人数: ${s.webhookCount}\n` +
          `保存チャンネル: ${target ? `<#${target}>` : '未設定'}\n登録: ${list.length}件\n` +
          `名前: ${s.webhookNames.join(', ') || '(既定のA,B,...)'}\n` +
          `アイコン: 各Webhook個別(写真)${s.webhookAvatar ? ' / 共通URL' : ''}`,
        ephemeral: true,
      });
    }
    case 'webhook-clear': {
      const store = await manager.store.loadGuild(guildId);
      const target = interaction.options.getChannel('channel')?.id ?? store.data.channelId;
      if (!target) return interaction.reply({ content: '対象チャンネルがありません', ephemeral: true });
      const n = await manager.clearWebhooks(guildId, target);
      patch = { webhookEnabled: false };
      note = `${n}件のWebhookを削除しました`;
      break;
    }
    default:
      return;
  }

  const s = await manager.updateSettings(guildId, patch);
  return interaction.reply({ content: `${note}\n${summary(s, cfg)}`, ephemeral: true });
}

export async function handleInteraction(interaction, ctx) {
  if (interaction.isModalSubmit() && interaction.customId.startsWith('duo-avatar:')) {
    return handleAvatarModal(interaction, ctx);
  }
  if (!interaction.isChatInputCommand()) return;
  if (interaction.commandName === 'duo-config') return handleConfig(interaction, ctx);
  if (interaction.commandName !== 'duo') return;
  if (!guard(interaction)) return;

  const { manager } = ctx;
  const guildId = interaction.guildId;
  const store = await manager.store.loadGuild(guildId);
  const sub = interaction.options.getSubcommand();

  if (sub === 'channel') {
    const target = interaction.options.getChannel('channel', true);
    if (!target.isTextBased()) {
      return interaction.reply({ content: 'テキストチャンネルを指定してください', ephemeral: true });
    }
    await interaction.deferReply();
    store.patch({ channelId: target.id });

    const report = await manager.checkChannel(guildId, target.id).catch(() => null);
    if (!report) {
      return interaction.editReply(
        `<#${target.id}> を保存しましたが、取得できませんでした。両方のbotが参加しているか確認してください。`,
      );
    }

    const problems = [];
    for (const m of report.missing) problems.push(`bot ${m.key.toUpperCase()} が未参加 → ${m.invite ?? '(招待リンク不明)'}`);
    for (const d of report.denied) problems.push(`bot ${d.key.toUpperCase()} に #${d.channelName} の${d.reason}権限なし`);
    if (report.webhookDenied) problems.push('Webhookを使うには bot A に「ウェブフックの管理」権限が必要');

    if (problems.length) {
      return interaction.editReply(`<#${target.id}> を保存しました。開始前に以下を解消してください。\n${problems.join('\n')}`);
    }

    if (manager.isRunning(guildId)) {
      manager.stop(guildId, 'channel-changed');
      await manager
        .start(guildId, target.id, interaction.user.tag)
        .catch((e) => interaction.followUp(`再開失敗: ${describe(e)}`));
      return interaction.editReply(`チャンネルを <#${target.id}> に変更して再開しました。`);
    }
    return interaction.editReply(`チャンネルを <#${target.id}> に設定しました。\`/duo start\` で開始できます。`);
  }

  if (sub === 'start') {
    const target =
      interaction.options.getChannel('channel') ??
      (store.data.channelId ? { id: store.data.channelId } : interaction.channel);
    if (!target) return interaction.reply({ content: 'チャンネルを指定してください', ephemeral: true });
    if (manager.isRunning(guildId)) return interaction.reply({ content: 'すでに会話中です', ephemeral: true });

    await interaction.deferReply();
    try {
      await manager.start(guildId, target.id, interaction.user.tag);
    } catch (err) {
      return interaction.editReply(`開始できませんでした。\n${describe(err)}`);
    }
    const s = await manager.settingsFor(guildId);
    const people = s.webhookEnabled ? ` / ${s.webhookCount}人` : '';
    return interaction.editReply(`<#${target.id}> で会話を開始しました${people}。停止は \`/duo stop\``);
  }

  if (sub === 'stop') {
    const ok = manager.stop(guildId, 'command');
    return interaction.reply({ content: ok ? '停止しました(自動再開もオフ)' : '動いていません', ephemeral: !ok });
  }

  if (sub === 'status') {
    const s = manager.session(guildId);
    if (!manager.isRunning(guildId) || !s) {
      const saved = store.data.channelId;
      return interaction.reply({
        content: `停止中。保存チャンネル: ${saved ? `<#${saved}>` : '未設定'}`,
        ephemeral: true,
      });
    }
    const mins = Math.floor((Date.now() - s.startedAt) / 60000);
    const cfgS = await manager.settingsFor(guildId);
    return interaction.reply({
      content:
        `稼働中 <#${s.channelId}>\n話題: ${s.topic?.label ?? '-'} (${s.phase}/${s.topicLength})\n` +
        `発言数: ${s.turns}\n経過: ${mins}分\n全体稼働: ${manager.activeCount}サーバー\n` +
        `間隔: ${sec(cfgS.minDelayMs)}〜${sec(cfgS.maxDelayMs)}\n` +
        `Webhook: ${cfgS.webhookEnabled ? `有効 (${cfgS.webhookCount}人)` : '無効'}`,
      ephemeral: true,
    });
  }

  if (sub === 'reset') {
    manager.stop(guildId, 'reset');
    return interaction.reply({ content: 'リセットしました', ephemeral: true });
  }

  if (sub === 'say') {
    const text = interaction.options.getString('text', true);
    const as = interaction.options.getString('as') ?? undefined;
    const channelId = manager.session(guildId)?.channelId ?? store.data.channelId ?? interaction.channelId;
    await interaction.deferReply();
    try {
      const msg = await manager.say(guildId, channelId, text, as);
      return interaction.editReply(`<#${channelId}> に送信しました: ${msg.content}`);
    } catch (err) {
      return interaction.editReply(`送信できませんでした: ${describe(err)}`);
    }
  }

  if (sub === 'invite') {
    const lines = [];
    for (const key of ['a', 'b']) {
      const id = manager.bots[key].user?.id;
      if (id) lines.push(`${key.toUpperCase()}: ${inviteFor(id)}`);
    }
    return interaction.reply({ content: lines.join('\n') || 'clientIdが未確定です', ephemeral: true });
  }
}

export const COMMANDS = [
  {
    name: 'duo',
    description: '2体のbotによる自動会話を操作します',
    defaultMemberPermissions: PermissionFlagsBits.ManageGuild.toString(),
    options: [
      {
        type: 1,
        name: 'channel',
        description: '会話チャンネルを設定(保存)',
        options: [{ type: 7, name: 'channel', description: '対象チャンネル', required: true }],
      },
      {
        type: 1,
        name: 'start',
        description: '会話を開始',
        options: [{ type: 7, name: 'channel', description: 'この場だけ別チャンネル' }],
      },
      { type: 1, name: 'stop', description: '停止(自動再開もオフ)' },
      { type: 1, name: 'status', description: '稼働状態' },
      { type: 1, name: 'reset', description: '状態初期化' },
      {
        type: 1,
        name: 'say',
        description: '1回だけ喋らせる',
        options: [
          { type: 3, name: 'text', description: '内容', required: true },
          {
            type: 3,
            name: 'as',
            description: 'A or B',
            choices: [
              { name: 'A', value: 'a' },
              { name: 'B', value: 'b' },
            ],
          },
        ],
      },
      { type: 1, name: 'invite', description: '招待リンクを表示' },
    ],
  },
  {
    name: 'duo-config',
    description: '会話の頻度・間隔などの詳細設定',
    defaultMemberPermissions: PermissionFlagsBits.ManageGuild.toString(),
    options: [
      { type: 1, name: 'show', description: '現在の設定を表示' },
      { type: 1, name: 'reset', description: '設定を初期値に戻す' },
      {
        type: 1,
        name: 'speed',
        description: '会話の速さをプリセットで変更',
        options: [
          {
            type: 3,
            name: 'preset',
            description: 'プリセット',
            required: true,
            choices: [
              { name: 'fast (3〜10秒)', value: 'fast' },
              { name: 'normal (9〜45秒)', value: 'normal' },
              { name: 'slow (30〜120秒)', value: 'slow' },
              { name: 'chill (60〜300秒)', value: 'chill' },
              { name: 'custom (min/max指定)', value: 'custom' },
            ],
          },
          { type: 10, name: 'min', description: 'custom用: 最小間隔(秒)' },
          { type: 10, name: 'max', description: 'custom用: 最大間隔(秒)' },
        ],
      },
      {
        type: 1,
        name: 'interval',
        description: '発言間隔を秒で直接指定',
        options: [
          { type: 10, name: 'min', description: '最小間隔(秒)', required: true },
          { type: 10, name: 'max', description: '最大間隔(秒)', required: true },
        ],
      },
      {
        type: 1,
        name: 'maxturns',
        description: 'この回数発言したら自動停止(0で無制限)',
        options: [{ type: 4, name: 'count', description: '回数', required: true, min_value: 0 }],
      },
      {
        type: 1,
        name: 'typing',
        description: 'タイピング表示の長さ(ms)',
        options: [
          { type: 10, name: 'min', description: '最小(ms)', required: true },
          { type: 10, name: 'max', description: '最大(ms)', required: true },
        ],
      },
      {
        type: 1,
        name: 'reactchance',
        description: '相手の発言にリアクションする確率(%)',
        options: [{ type: 10, name: 'percent', description: '0〜100', required: true }],
      },
      {
        type: 1,
        name: 'repeatchance',
        description: '同じ参加者が連投する確率(%)',
        options: [{ type: 10, name: 'percent', description: '0〜100', required: true }],
      },
      {
        type: 1,
        name: 'topiclength',
        description: '1つの話題を続ける発言数',
        options: [
          { type: 4, name: 'min', description: '最小', required: true, min_value: 1, max_value: 20 },
          { type: 4, name: 'max', description: '最大', required: true, min_value: 1, max_value: 20 },
        ],
      },
      {
        type: 1,
        name: 'topicmemory',
        description: '直近何件の話題を避けるか',
        options: [{ type: 4, name: 'count', description: '0〜40', required: true, min_value: 0, max_value: 40 }],
      },
      {
        type: 1,
        name: 'historydepth',
        description: 'AIが参照する直近の発言数',
        options: [{ type: 4, name: 'depth', description: '1〜20', required: true, min_value: 1, max_value: 20 }],
      },
      {
        type: 1,
        name: 'quiethours',
        description: '発言しない時間帯を設定',
        options: [
          { type: 4, name: 'from', description: '開始時(0〜23)', min_value: 0, max_value: 23 },
          { type: 4, name: 'to', description: '終了時(0〜23)', min_value: 0, max_value: 23 },
          { type: 5, name: 'off', description: '設定を解除する' },
        ],
      },
      {
        type: 1,
        name: 'persona',
        description: '参加者の人格を変更',
        options: [
          {
            type: 3,
            name: 'bot',
            description: '対象',
            required: true,
            choices: [
              { name: 'A', value: 'a' },
              { name: 'B', value: 'b' },
            ],
          },
          { type: 3, name: 'style', description: '性格の説明', required: true },
          {
            type: 3,
            name: 'tone',
            description: '語尾のノリ',
            choices: [
              { name: 'a (ラフ)', value: 'a' },
              { name: 'b (丁寧)', value: 'b' },
            ],
          },
        ],
      },
      {
        type: 1,
        name: 'ai',
        description: 'AI生成の有効/無効',
        options: [{ type: 5, name: 'enabled', description: '有効にするか', required: true }],
      },
      {
        type: 1,
        name: 'aituning',
        description: 'AIパラメータの微調整',
        options: [
          { type: 10, name: 'temperature', description: '0〜2' },
          { type: 4, name: 'max_tokens', description: '16〜512' },
          { type: 4, name: 'max_chars', description: '10〜500' },
          { type: 4, name: 'timeout_ms', description: '1000〜60000' },
        ],
      },
      { type: 1, name: 'topics', description: '話題カテゴリの一覧と件数' },
      {
        type: 1,
        name: 'category',
        description: 'カテゴリの有効/無効を切り替え',
        options: [
          {
            type: 3,
            name: 'name',
            description: 'カテゴリ',
            required: true,
            choices: [
              { name: '食べ物', value: 'food' },
              { name: '飲み物', value: 'drink' },
              { name: '日常', value: 'daily' },
              { name: 'PC・ガジェット', value: 'tech' },
              { name: 'ゲーム', value: 'game' },
              { name: '映画・アニメ・音楽', value: 'media' },
              { name: '趣味', value: 'hobby' },
              { name: '仕事・勉強', value: 'work' },
              { name: '体調・運動', value: 'health' },
              { name: '睡眠', value: 'sleep' },
              { name: '天気・季節', value: 'weather' },
              { name: '動物', value: 'animal' },
              { name: '買い物', value: 'shopping' },
              { name: '外出・旅行', value: 'travel' },
              { name: '家・部屋', value: 'home' },
              { name: '雑多', value: 'misc' },
            ],
          },
          { type: 5, name: 'enabled', description: '有効にするなら true', required: true },
        ],
      },
      {
        type: 1,
        name: 'topic-add',
        description: '自作の話題を追加',
        options: [
          { type: 3, name: 'label', description: '話題名', required: true },
          { type: 3, name: 'open', description: '切り出し文', required: true },
          { type: 3, name: 'react', description: '反応文(; 区切りで複数)' },
          { type: 3, name: 'expand', description: '掘り下げ文(; 区切り)' },
          { type: 3, name: 'agree', description: '同意文(; 区切り)' },
          { type: 3, name: 'close', description: '締め文(; 区切り)' },
        ],
      },
      {
        type: 1,
        name: 'topic-remove',
        description: '自作の話題を削除',
        options: [{ type: 3, name: 'label', description: '話題名', required: true }],
      },
      {
        type: 1,
        name: 'webhook-setup',
        description: 'Webhookを発行して人数を設定(投稿の見た目を変更)',
        options: [
          { type: 4, name: 'count', description: '人数(2〜10)', required: true, min_value: 2, max_value: 10 },
          { type: 7, name: 'channel', description: '対象チャンネル(未指定なら保存済み)' },
          { type: 3, name: 'names', description: 'カンマ区切りの名前(例: 太郎,次郎)' },
          // type 11 = 添付ファイル(画像選択)
          ...Array.from({ length: AVATAR_OPTIONS }, (_, i) => ({
            type: 11,
            name: `avatar${i + 1}`,
            description: `${i + 1}人目のアイコン画像(任意)`,
            required: false,
          })),
        ],
      },
      { type: 1, name: 'webhook-off', description: 'Webhookを解除してbot投稿に戻す' },
      { type: 1, name: 'webhook-status', description: 'Webhook設定の状態' },
      { type: 1, name: 'webhook-clear', description: '発行済みWebhookを削除' },
    ],
  },
];