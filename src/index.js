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
// グローバル登録は反映まで最大1時間かかるため、
// ギルドコマンドとして即時登録する。
// 参加済み全鯖 + 新規参加鯖 + グローバル(フォールバック)の3経路で担保。
// ---------------------------------------------------------------
const registering = new Set();

async function registerCommandsForGuild(guildId) {
  if (registering.has(guildId)) return;
  registering.add(guildId);
  try {
    for (const key of ['a', 'b']) {
      const appId = appIdOf(key);
      if (!appId) {
        log.warn(`[${guildId}] ${key.toUpperCase()} アプリIDを解決できません`);
        continue;
      }
      const rest = new REST({ version: '10' }).setToken(config.tokens[key]);
      await rest
        .put(Routes.applicationGuildCommands(appId, guildId), { body: COMMANDS })
        .catch((err) => log.warn(`[${guildId}] ${key.toUpperCase()} コマンド登録失敗: ${err.message}`));
    }
    log.info(`[${guildId}] コマンド登録完了`);
  } finally {
    registering.delete(guildId);
  }
}

async function registerGlobalCommands() {
  for (const key of ['a', 'b']) {
    const appId = appIdOf(key);
    if (!appId) {
      log.warn(`${key.toUpperCase()} アプリIDを解決できません`);
      continue;
    }
    const rest = new REST({ version: '10' }).setToken(config.tokens[key]);
    await rest
      .put(Routes.applicationCommands(appId), { body: COMMANDS })
      .catch((err) => log.warn(`${key.toUpperCase()} グローバルコマンド登録失敗: ${err.message}`));
  }
  log.info('グローバルコマンド登録完了(反映に時間がかかる場合あり)');
}

async function registerCommands() {
  // 両botのキャッシュを合算して重複排除
  const guildIds = new Set();
  for (const client of Object.values(bots)) {
    for (const guild of client.guilds.cache.values()) guildIds.add(guild.id);
  }
  if (!guildIds.size) {
    log.warn('参加済みサーバーがありません。招待URLに applications.commands スコープが必要です。');
    return;
  }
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

bots.a.on(Events.InteractionCreate, (i) => {
  handleInteraction(i, { manager }).catch((err) => log.error(`interaction: ${err.message}`));
});

// 参加した鯖にその場でコマンドを登録(グローバル反映待ちを回避)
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