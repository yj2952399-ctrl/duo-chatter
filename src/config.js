import 'dotenv/config';

const num = (v, d) => (v === undefined || v === '' ? d : Number(v));

function parseQuiet(raw) {
  if (!raw) return null;
  const m = /^(\d{1,2})\s*-\s*(\d{1,2})$/.exec(raw.trim());
  if (!m) return null;
  return { from: Number(m[1]), to: Number(m[2]) };
}

export const config = {
  tokens: { a: process.env.TOKEN_A ?? '', b: process.env.TOKEN_B ?? '' },
  guildId: process.env.GUILD_ID || null,
  autoStart: (process.env.AUTO_START ?? 'true') !== 'false',
  minDelayMs: num(process.env.MIN_DELAY_MS, 9000),
  maxDelayMs: num(process.env.MAX_DELAY_MS, 45000),
  maxTurns: num(process.env.MAX_TURNS, 0),
  maxActiveGuilds: num(process.env.MAX_ACTIVE_GUILDS, 20),
  quietHours: parseQuiet(process.env.QUIET_HOURS),
  personas: {
    a: process.env.PERSONA_A ?? 'a',
    b: process.env.PERSONA_B ?? 'b',
  },
  ai: {
    enabled: Boolean(process.env.AI_BASE_URL && process.env.AI_API_KEY && process.env.AI_MODEL),
    baseUrl: (process.env.AI_BASE_URL ?? '').replace(/\/$/, ''),
    apiKey: process.env.AI_API_KEY ?? '',
    model: process.env.AI_MODEL ?? '',
  },
};

export function inQuietHours(cfg, now = new Date()) {
  if (!cfg.quietHours) return false;
  const h = now.getHours();
  const { from, to } = cfg.quietHours;
  return from <= to ? h >= from && h < to : h >= from || h < to;
}

export function validate(cfg) {
  const errors = [];
  if (!cfg.tokens.a) errors.push('TOKEN_A が未設定');
  if (!cfg.tokens.b) errors.push('TOKEN_B が未設定');
  if (cfg.tokens.a && cfg.tokens.a === cfg.tokens.b) errors.push('TOKEN_A と TOKEN_B が同じ');
  if (cfg.minDelayMs > cfg.maxDelayMs) errors.push('MIN_DELAY_MS > MAX_DELAY_MS');
  if (cfg.minDelayMs < 3000) errors.push('MIN_DELAY_MS は3000以上を推奨(レート制限回避)');
  if (cfg.maxActiveGuilds < 1) errors.push('MAX_ACTIVE_GUILDS は1以上');
  return errors;
}