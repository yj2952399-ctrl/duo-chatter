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

let readyCount = 0;
const onReady = (key) => async () => {
  log.info(`${key.toUpperCase()} 起動: ${bots[key].user.tag}`);
  readyCount += 1;
  if (readyCount < 2) return;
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
  for (const key of ['a', 'b']) {
    const rest = new REST({ version: '10' }).setToken(config.tokens[key]);
    const appId = config.tokens[key].split('.')[0];
    await rest
      .put(Routes.applicationGuildCommands(appId, guild.id), { body: COMMANDS })
      .catch((err) => log.warn(`[${guild.id}] コマンド登録失敗: ${err.message}`));
  }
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