import { Client, GatewayIntentBits, Events, REST, Routes } from 'discord.js';
import { config, validate } from './config.js';
import { Store } from './store.js';
import { Manager } from './manager.js';
import { handleInteraction, COMMANDS } from './commands.js';

const log = {
  info: (m) => console.log(`[info] ${m}`),
  warn: (m) => console.warn(`[warn] ${m}`),
  error: (m) => console.error(`[error] ${m}`),
};

const errors = validate(config);
if (errors.length) {
  errors.forEach((e) => log.error(e));
  process.exit(1);
}

const store = new Store('data/guilds');
const bots = {
  a: new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
  }),
  b: new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
  }),
};
const manager = new Manager({ bots, cfg: config, store, log });

// ---------------------------------------------------------------
// アプリIDの解決
// 新形式トークンは先頭セグメントが base64url(appId) なのでデコードする。
// ready 後は client.user.id を優先。
// ---------------------------------------------------------------
function decodeAppId(token) {
  const head = String(token).split('.')[0] ?? '';
  if (/^\d{17,20}$/.test(head)) return head;
  const b64 = head.replace(/-/g, '+').replace(/_/g, '/');
  const decoded = Buffer.from(b64, 'base64').toString('ascii').trim();
  return /^\d{17,20}$/.test(decoded) ? decoded : null;
}

function appIdOf(key) {
  const live = bots[key].user?.id ?? bots[key].application?.id;
  if (live) return live;
  return decodeAppId(config.tokens[key]);
}

// ---------------------------------------------------------------
// コマンド登録
// コマンドは A のみが持つ(B に登録すると同じコマンドが2個並び、
// B は InteractionCreate を処理しないのでタイムアウトする)
// ---------------------------------------------------------------
const registering = new Set();

async function registerCommandsForGuild(guildId) {
  if (registering.has(guildId)) return;
  registering.add(guildId);
  try {
    const appId = appIdOf('a');
    if (!appId) {
      log.warn(`[${guildId}] A アプリIDを解決できません`);
      return;
    }
    const rest = new REST({ version: '10' }).setToken(config.tokens.a);
    await rest
      .put(Routes.applicationGuildCommands(appId, guildId), { body: COMMANDS })
      .catch((err) => log.warn(`[${guildId}] コマンド登録失敗: ${err.message}`));
  } finally {
    registering.delete(guildId);
  }
}

async function registerGlobalCommands() {
  const appId = appIdOf('a');
  if (!appId) {
    log.warn('A アプリIDを解決できません');
    return;
  }
  const rest = new REST({ version: '10' }).setToken(config.tokens.a);
  await rest
    .put(Routes.applicationCommands(appId), { body: COMMANDS })
    .catch((err) => log.warn(`グローバルコマンド登録失敗: ${err.message}`));
}

// B 側に残っている古いコマンドを消す(重複表示の解消)
async function clearStaleBCommands(guildIds) {
  const appId = appIdOf('b');
  if (!appId) return;
  const rest = new REST({ version: '10' }).setToken(config.tokens.b);
  await rest
    .put(Routes.applicationCommands(appId), { body: [] })
    .catch((err) => log.warn(`B グローバルコマンド削除失敗: ${err.message}`));
  for (const guildId of guildIds) {
    await rest
      .put(Routes.applicationGuildCommands(appId, guildId), { body: [] })
      .catch((err) => log.warn(`[${guildId}] B コマンド削除失敗: ${err.message}`));
  }
}

async function registerCommands() {
  const guildIds = new Set();
  for (const client of Object.values(bots)) {
    for (const guild of client.guilds.cache.values()) guildIds.add(guild.id);
  }
  if (!guildIds.size) {
    log.warn('参加済みサーバーがありません。招待URLに applications.commands スコープが必要です。');
    return;
  }
  await clearStaleBCommands(guildIds);
  await registerGlobalCommands();
  for (const guildId of guildIds) await registerCommandsForGuild(guildId);
  log.info(`コマンド登録: ${guildIds.size}サーバー`);
}

let readyCount = 0;
let commandsReady = false;

const onReady = (key) => async () => {
  log.info(`${key.toUpperCase()} 起動: ${bots[key].user.tag}`);
  readyCount += 1;
  if (readyCount < 2) return;

  if (!commandsReady) {
    commandsReady = true;
    await registerCommands().catch((err) => log.error(`コマンド登録: ${err.message}`));
  }

  if (config.autoStart) await manager.restoreAll();
};

bots.a.once(Events.ClientReady, onReady('a'));
bots.b.once(Events.ClientReady, onReady('b'));

// 例外時も必ず応答して「応答しませんでした」を防ぐ
bots.a.on(Events.InteractionCreate, async (i) => {
  try {
    await handleInteraction(i, { manager });
  } catch (err) {
    log.error(`interaction: ${err.message}`);
    if (!i.isRepliable()) return;
    const body = { content: `エラー: ${err.message}`, ephemeral: true };
    try {
      if (i.deferred || i.replied) await i.editReply(body);
      else await i.reply(body);
    } catch (e) {
      log.warn(`interaction 応答失敗: ${e.message}`);
    }
  }
});

// B が押された場合の保険(登録はAのみだが、Bに残骸があっても応答できる)
bots.b.on(Events.InteractionCreate, async (i) => {
  try {
    await handleInteraction(i, { manager });
  } catch (err) {
    log.error(`interaction(b): ${err.message}`);
  }
});

bots.a.on(Events.GuildCreate, async (guild) => {
  log.info(`参加: ${guild.name} (${guild.id})`);
  await registerCommandsForGuild(guild.id);
});

bots.a.on(Events.GuildDelete, (guild) => {
  log.info(`退出: ${guild.id}`);
  manager.forget(guild.id);
});

for (const [key, client] of Object.entries(bots)) {
  client.on(Events.Error, (err) => log.error(`${key} client error: ${err.message}`));
}

const shutdown = async (sig) => {
  log.info(`${sig} 受信、終了します`);
  await Promise.allSettled(Object.values(bots).map((c) => c.destroy()));
  process.exit(0);
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

await Promise.all([bots.a.login(config.tokens.a), bots.b.login(config.tokens.b)]);