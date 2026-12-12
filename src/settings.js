export const DEFAULTS = {
  minDelayMs: 9000,
  maxDelayMs: 45000,
  typingMinMs: 1200,
  typingMaxMs: 3200,
  maxTurns: 0,
  topicLengthMin: 4,
  topicLengthMax: 7,
  historyDepth: 8,
  reactChance: 0.18,
  repeatChance: 0.12,
  quietHours: null,
  personaA: 'ゆるい・短文・たまに絵文字',
  personaB: '丁寧め・やや長文・相槌が多い',
  toneA: 'a',
  toneB: 'b',
  aiEnabled: true,
  aiTemperature: 0.95,
  aiMaxTokens: 80,
  aiMaxChars: 90,
  aiTimeoutMs: 12000,
};

export const SPEED_PRESETS = {
  fast: { minDelayMs: 3000, maxDelayMs: 10000 },
  normal: { minDelayMs: 9000, maxDelayMs: 45000 },
  slow: { minDelayMs: 30000, maxDelayMs: 120000 },
  chill: { minDelayMs: 60000, maxDelayMs: 300000 },
};

const clamp = (n, min, max) => Math.min(max, Math.max(min, Math.round(Number(n))));
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);

export function resolveSettings(store, cfg) {
  const base = { ...DEFAULTS };
  if (Number.isFinite(cfg.minDelayMs)) base.minDelayMs = cfg.minDelayMs;
  if (Number.isFinite(cfg.maxDelayMs)) base.maxDelayMs = cfg.maxDelayMs;
  if (Number.isFinite(cfg.maxTurns)) base.maxTurns = cfg.maxTurns;
  if (cfg.quietHours) base.quietHours = cfg.quietHours;
  if (cfg.personas?.a) base.personaA = cfg.personas.a;
  if (cfg.personas?.b) base.personaB = cfg.personas.b;
  return { ...base, ...(store.data.settings ?? {}) };
}

function normalizeQuiet(v) {
  if (v === null || v === undefined) return null;
  const from = clamp(v.from, 0, 23);
  const to = clamp(v.to, 0, 23);
  return { from, to };
}

export function sanitizePatch(patch) {
  const out = {};
  for (const [key, raw] of Object.entries(patch)) {
    const n = num(raw);
    switch (key) {
      case 'minDelayMs':
      case 'maxDelayMs':
        if (n !== null) out[key] = clamp(n, 1000, 3_600_000);
        break;
      case 'typingMinMs':
      case 'typingMaxMs':
        if (n !== null) out[key] = clamp(n, 0, 20_000);
        break;
      case 'maxTurns':
        if (n !== null) out[key] = clamp(n, 0, 1_000_000);
        break;
      case 'topicLengthMin':
      case 'topicLengthMax':
        if (n !== null) out[key] = clamp(n, 1, 20);
        break;
      case 'historyDepth':
        if (n !== null) out[key] = clamp(n, 1, 20);
        break;
      case 'reactChance':
      case 'repeatChance':
        if (n !== null) out[key] = Math.min(1, Math.max(0, n));
        break;
      case 'aiEnabled':
        out[key] = Boolean(raw);
        break;
      case 'aiTemperature':
        if (n !== null) out[key] = Math.min(2, Math.max(0, n));
        break;
      case 'aiMaxTokens':
        if (n !== null) out[key] = clamp(n, 16, 512);
        break;
      case 'aiMaxChars':
        if (n !== null) out[key] = clamp(n, 10, 500);
        break;
      case 'aiTimeoutMs':
        if (n !== null) out[key] = clamp(n, 1000, 60000);
        break;
      case 'quietHours':
        out[key] = normalizeQuiet(raw);
        break;
      case 'personaA':
      case 'personaB':
        out[key] = String(raw).slice(0, 200);
        break;
      case 'toneA':
      case 'toneB':
        out[key] = raw === 'b' ? 'b' : 'a';
        break;
      default:
        break;
    }
  }
  return out;
}

export function applyPatch(store, cfg, patch) {
  const next = { ...resolveSettings(store, cfg), ...sanitizePatch(patch) };
  if (next.minDelayMs > next.maxDelayMs) [next.minDelayMs, next.maxDelayMs] = [next.maxDelayMs, next.minDelayMs];
  if (next.typingMinMs > next.typingMaxMs) [next.typingMinMs, next.typingMaxMs] = [next.typingMaxMs, next.typingMinMs];
  if (next.topicLengthMin > next.topicLengthMax) {
    [next.topicLengthMin, next.topicLengthMax] = [next.topicLengthMax, next.topicLengthMin];
  }
  store.patch({ settings: next });
  return next;
}

export function clearSettings(store) {
  store.patch({ settings: {} });
}