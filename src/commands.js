import { PermissionFlagsBits } from 'discord.js';

export async function handleInteraction(interaction, { engine, cfg }) {
  if (!interaction.isChatInputCommand() || interaction.commandName !== 'duo') return;
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageGuild)) {
    return interaction.reply({ content: 'サーバー管理権限が必要です', ephemeral: true });
  }
  const sub = interaction.options.getSubcommand();

  if (sub === 'start') {
    const target = interaction.options.getChannel('channel') ?? interaction.channel;
    if (!target?.isTextBased()) return interaction.reply({ content: 'テキストチャンネルを指定してください', ephemeral: true });
    if (engine.running) return interaction.reply({ content: 'すでに会話中です', ephemeral: true });
    try {
      await engine.start(target.id, interaction.user.tag);
    } catch (err) {
      return interaction.reply({ content: `開始できませんでした: ${err.message}`, ephemeral: true });
    }
    return interaction.reply(`<#${target.id}> で会話を開始しました。停止は \`/duo stop\``);
  }

  if (sub === 'stop') {
    const ok = engine.stop('command');
    return interaction.reply(ok ? '停止しました' : '動いていません', { ephemeral: !ok });
  }

  if (sub === 'status') {
    const s = engine.session;
    if (!engine.running || !s) return interaction.reply({ content: '停止中', ephemeral: true });
    const mins = Math.floor((Date.now() - s.startedAt) / 60000);
    return interaction.reply({
      content: `稼働中 <#${s.channelId}>\n話題: ${s.topic?.label ?? '-'}\n発言数: ${s.turns}\n経過: ${mins}分`,
      ephemeral: true,
    });
  }

  if (sub === 'reset') {
    engine.stop('reset');
    return interaction.reply('状態をリセットしました。`/duo start` で再開できます', { ephemeral: true });
  }

  if (sub === 'say') {
    const text = interaction.options.getString('text', true);
    const as = interaction.options.getString('as') ?? undefined;
    const channelId = engine.session?.channelId ?? interaction.channelId;
    await interaction.deferReply();
    const msg = await engine.say(channelId, text, as);
    return interaction.editReply(`<#${channelId}> に送信しました: ${msg.content}`);
  }
}

export const COMMANDS = [
  {
    name: 'duo',
    description: '2体のbotによる自動会話を操作します',
    defaultMemberPermissions: PermissionFlagsBits.ManageGuild,
    options: [
      {
        type: 1,
        name: 'start',
        description: '会話を開始',
        options: [{ type: 7, name: 'channel', description: '対象チャンネル(省略時は現在のチャンネル)' }],
      },
      { type: 1, name: 'stop', description: '会話を停止' },
      { type: 1, name: 'status', description: '稼働状態を表示' },
      { type: 1, name: 'reset', description: '状態を初期化' },
      {
        type: 1,
        name: 'say',
        description: 'どちらかのbotに1回だけ喋らせる',
        options: [
          { type: 3, name: 'text', description: '喋らせる内容', required: true },
          {
            type: 3,
            name: 'as',
            description: 'どちらが喋るか',
            choices: [
              { name: 'A', value: 'a' },
              { name: 'B', value: 'b' },
            ],
          },
        ],
      },
    ],
  },
];