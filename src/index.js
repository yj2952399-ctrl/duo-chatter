import { Client, GatewayIntentBits, Events } from 'discord.js';
import { config, validate } from './config.js';
import { Store } from './store.js';
import { Engine } from './engine.js';
import { handleInteraction } from './commands.js';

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

const store = new Store('data/state.json');
await store.load();

const bots = {
  a: new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] }),
  b: new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent] }),
};

const engine = new Engine({ bots, cfg: config, store, log });

let readyCount = 0;
const onReady = (key) => () => {
  log.info(`${key.toUpperCase()} 起動: ${bots[key].user.tag}`);
  readyCount += 1;
  if (readyCount < 2) return;

  const channelId = store.data.channelId ?? config.channelId;
  if (!config.autoStart || !channelId) return;
  engine.start(channelId, 'autostart').catch((err) => log.error(`自動開始失敗: ${err.message}`));
};

bots.a.once(Events.ClientReady, onReady('a'));
bots.b.once(Events.ClientReady, onReady('b'));

bots.a.on(Events.InteractionCreate, (i) => {
  handleInteraction(i, { engine, cfg: config }).catch((err) => log.error(`interaction: ${err.message}`));
});

for (const [key, client] of Object.entries(bots)) {
  client.on(Events.Error, (err) => log.error(`${key} client error: ${err.message}`));
}

const shutdown = async (sig) => {
  log.info(`${sig} 受信、終了します`);
  engine.stop('shutdown');
  await Promise.allSettled(Object.values(bots).map((c) => c.destroy()));
  process.exit(0);
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

await Promise.all([bots.a.login(config.tokens.a), bots.b.login(config.tokens.b)]);