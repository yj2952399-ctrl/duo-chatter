import { PermissionFlagsBits } from 'discord.js';
import { sleep, randomInt, pick, chance } from './util.js';
import { pickTopic, phaseOf, nextLine, applyPersona } from './brain/corpus.js';
import { aiLine } from './brain/ai.js';
import { inQuietHours } from './config.js';

const REACTIONS = ['👍', '😂', '🤔', '👀', '🔥', '✨', '🙌', '😅'];
const NAMES = { a: 'A', b: 'B' };
const INVITE_PERMS = 68672; // 閲覧 + 送信 + 履歴 + リアクション

export const inviteFor = (clientId) =>
  `https://discord.com/oauth2/authorize?client_id=${clientId}&scope=bot%20applications.commands&permissions=${INVITE_PERMS}`;

export class BotMissingError extends Error {
  constructor({ key, invite }) {
    super(`bot ${key.toUpperCase()} がサーバーに参加していません`);
    this.name = 'BotMissingError';
    this.key = key;
    this.invite = invite;
  }
}

export class MissingPermissionError extends Error {
  constructor({ key, channelName }) {
    super(`bot ${key.toUpperCase()} に #${channelName} への送信権限がありません`);
    this.name = 'MissingPermissionError';
    this.key = key;
  }
}

export class Engine {
  #running = false;
  #abort = null;
  #session = null;
  #channels = new Map();
  #history = [];

  constructor({ bots, cfg, store, log, guildId }) {
    this.bots = bots;
    this.cfg = cfg;
    this.store = store;
    this.log = log;
    this.guildId = guildId;
  }

  get running() {
    return this.#running;
  }

  get session() {
    return this.#session;
  }

  /** 対象チャンネルを両方のbotが使えるか検査する */
  async checkChannel(channelId) {
    const channel = await this.#resolveAnyChannel(channelId);
    if (!channel) throw new Error('チャンネルが見つかりません(両方のbotが参加・閲覧できるか確認してください)');

    const guild = channel.guild;
    const missing = [];
    const denied = [];
    const need = channel.isThread()
      ? PermissionFlagsBits.SendMessagesInThreads
      : PermissionFlagsBits.SendMessages;

    for (const key of ['a', 'b']) {
      const clientId = this.bots[key].user?.id;
      if (!clientId) {
        missing.push({ key, invite: null });
        continue;
      }
      const member = await guild.members.fetch(clientId).catch(() => null);
      if (!member) {
        missing.push({ key, invite: inviteFor(clientId) });
        continue;
      }
      const perms = channel.permissionsFor(member);
      if (!perms?.has(PermissionFlagsBits.ViewChannel) || !perms.has(need)) {
        denied.push({ key, channelName: channel.name });
      }
    }
    return { channel, guild, missing, denied };
  }

  async start(channelId, by = 'command') {
    if (this.#running) throw new Error('すでに会話中です');

    const report = await this.checkChannel(channelId);
    if (report.guild.id !== this.guildId) throw new Error('別サーバーのチャンネルです');
    if (report.missing.length) throw new BotMissingError(report.missing[0]);
    if (report.denied.length) throw new MissingPermissionError(report.denied[0]);

    this.#abort = new AbortController();
    this.#running = true;
    this.#history = [];
    this.#session = {
      channelId,
      startedAt: Date.now(),
      turns: 0,
      topic: null,
      phase: 0,
      topicLength: 0,
      lastSpeaker: null,
      lastMessageId: null,
    };
    this.store.patch({ running: true, channelId, startedAt: this.#session.startedAt });
    this.log.info(`[${this.guildId}] 会話開始 channel=${channelId} by=${by}`);

    this.#loop().catch((err) => {
      this.log.error(`[${this.guildId}] ループ異常終了: ${err.stack ?? err}`);
      this.stop('error');
    });
    return this.#session;
  }

  stop(reason = 'manual') {
    if (!this.#running) return false;
    this.#running = false;
    this.#abort?.abort();
    this.#abort = null;
    this.store.patch({ running: false, stoppedAt: Date.now(), stopReason: reason });
    this.log.info(`[${this.guildId}] 会話停止 reason=${reason}`);
    return true;
  }

  async say(channelId, text, as) {
    const speaker = as === 'a' || as === 'b' ? as : chance(0.5) ? 'a' : 'b';
    const channel = await this.#channelFor(speaker, channelId);
    await channel.sendTyping().catch(() => {});
    await sleep(randomInt(1200, 3200));
    return channel.send({ content: text, allowedMentions: { parse: [] } });
  }

  async #resolveAnyChannel(channelId) {
    for (const key of ['a', 'b']) {
      const ch = await this.bots[key].channels.fetch(channelId).catch(() => null);
      if (ch?.isTextBased()) return ch;
    }
    return null;
  }

  async #channelFor(key, channelId) {
    const cacheKey = `${key}:${channelId}`;
    const cached = this.#channels.get(cacheKey);
    if (cached) return cached;
    const ch = await this.bots[key].channels.fetch(channelId);
    if (!ch?.isTextBased()) throw new Error('テキストチャンネルを取得できません');
    this.#channels.set(cacheKey, ch);
    return ch;
  }

  async #loop() {
    const signal = this.#abort.signal;
    while (this.#running && !signal.aborted) {
      if (this.cfg.maxTurns && this.#session.turns >= this.cfg.maxTurns) {
        this.stop('maxTurns');
        break;
      }
      if (inQuietHours(this.cfg)) {
        await sleep(60_000, signal);
        continue;
      }
      try {
        await this.#turn(signal);
      } catch (err) {
        this.log.warn(`[${this.guildId}] turn失敗: ${err.message}`);
        await sleep(15_000, signal);
      }
      await sleep(randomInt(this.cfg.minDelayMs, this.cfg.maxDelayMs), signal);
    }
  }

  async #turn(signal) {
    const s = this.#session;

    if (!s.topic || s.phase >= s.topicLength) {
      s.topic = pickTopic(s.topic?.id);
      s.phase = 0;
      s.topicLength = randomInt(4, 7);
    }

    const speaker = s.lastSpeaker
      ? chance(0.12)
        ? s.lastSpeaker
        : s.lastSpeaker === 'a'
          ? 'b'
          : 'a'
      : chance(0.5)
        ? 'a'
        : 'b';
    const other = speaker === 'a' ? 'b' : 'a';
    const phase = phaseOf(s.phase);

    const transcript =
      this.#history
        .slice(-8)
        .map((h) => `${NAMES[h.by]}: ${h.text}`)
        .join('\n') || '(まだ会話なし)';

    let text = await aiLine({
      cfg: this.cfg,
      persona: speaker === 'a' ? 'ゆるい・短文・たまに絵文字' : '丁寧め・やや長文・相槌が多い',
      speakerName: NAMES[speaker],
      otherName: NAMES[other],
      transcript,
    });

    if (!text) text = nextLine({ topic: s.topic, phase, otherName: NAMES[other] });
    text = applyPersona(speaker, text, this.cfg.personas);

    const channel = await this.#channelFor(speaker, s.channelId);
    await channel.sendTyping().catch(() => {});
    await sleep(randomInt(this.cfg.minDelayMs, this.cfg.maxDelayMs), signal);
    if (signal.aborted) return;

    const msg = await channel.send({ content: text, allowedMentions: { parse: [] } });

    if (chance(0.18) && s.lastMessageId && s.lastMessageId !== msg.id) {
      const prevChannel = await this.#channelFor(other, s.channelId).catch(() => null);
      const target = await prevChannel?.messages.fetch(s.lastMessageId).catch(() => null);
      await target?.react(pick(REACTIONS)).catch(() => {});
    }

    this.#history.push({ by: speaker, text });
    if (this.#history.length > 30) this.#history.shift();

    s.turns += 1;
    s.phase += 1;
    s.lastSpeaker = speaker;
    s.lastMessageId = msg.id;
    this.store.patch({ turns: s.turns, topic: s.topic?.id ?? null });
  }
}