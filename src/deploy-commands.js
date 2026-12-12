import 'dotenv/config';
import { REST, Routes } from 'discord.js';
import { COMMANDS } from './commands.js';
import { config, validate } from './config.js';

const errors = validate(config);
if (!config.guildId) errors.push('GUILD_ID が未設定(コマンド登録に必要)');
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}

const rest = new REST({ version: '10' }).setToken(config.tokens.a);
await rest.put(Routes.applicationGuildCommands(config.tokens.a.split('.')[0], config.guildId), { body: COMMANDS });
console.log(`${COMMANDS.length}件のコマンドを登録しました (guild ${config.guildId})`);