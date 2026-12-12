import 'dotenv/config';
import { REST, Routes } from 'discord.js';
import { COMMANDS } from './commands.js';
import { config, validate } from './config.js';

const errors = validate(config);
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}

// GUILD_ID があればその鯖に即時登録、なければグローバル登録(全鯖・最大1時間)
for (const [label, token] of [
  ['A', config.tokens.a],
  ['B', config.tokens.b],
]) {
  const appId = token.split('.')[0];
  const rest = new REST({ version: '10' }).setToken(token);
  const route = config.guildId
    ? Routes.applicationGuildCommands(appId, config.guildId)
    : Routes.applicationCommands(appId);
  try {
    await rest.put(route, { body: COMMANDS });
    console.log(`bot ${label}: ${config.guildId ? `ギルド ${config.guildId} に即時登録` : 'グローバル登録'} 完了`);
  } catch (err) {
    console.error(`bot ${label} 登録失敗: ${err.message}`);
    process.exitCode = 1;
  }
}