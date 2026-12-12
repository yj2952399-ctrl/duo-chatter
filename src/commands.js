import { PermissionFlagsBits } from 'discord.js';
import { BotMissingError, MissingPermissionError, inviteFor } from './engine.js';

function describe(err) {
  if (err instanceof BotMissingError) {
    return `${err.message}\n招待: ${err.invite ?? '(招待リンク不明)'}`;
  }
  return err.message;
}

export async function handleInteraction(interaction, { manager }) {
  if (!interaction.isChatInputCommand() || interaction.commandName !== 'duo') return;
  if (!interaction.guildId) {
    return interaction.reply({ content: 'サーバー内でのみ使えます', ephemeral: true });
  }
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    return interaction.reply({ content: 'サーバー管理権限が必要です', ephemeral: true });
  }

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
    for (const d of report.denied) problems.push(`bot ${d.key.toUpperCase()} に #${d.channelName} への送信権限なし`);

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
    return interaction.editReply(`<#${target.id}> で会話を開始しました。停止は \`/duo stop\``);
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
    return interaction.reply({
      content: `稼働中 <#${s.channelId}>\n話題: ${s.topic?.label ?? '-'}\n発言数: ${s.turns}\n経過: ${mins}分\n全体稼働: ${manager.activeCount}サーバー`,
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
    defaultMemberPermissions: PermissionFlagsBits.ManageGuild.toString(), // ← ここ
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
];