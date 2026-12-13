import { PermissionFlagsBits, WebhookClient } from 'discord.js';
import { sleep, randomInt, pick, chance } from './util.js';
import { pickTopic, phaseOf, nextLine, applyPersona, buildPool } from './brain/corpus.js';
import { aiLine } from './brain/ai.js';
import { inQuietHours } from './config.js';
import { resolveSettings } from './settings.js';

const REACTIONS = ['👍', '😂', '🤔', '👀', '🔥', '✨', '🙌', '😅'];
const PARTICIPANT_NAMES = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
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
  constructor({ key, channelName, reason = '送信' }) {
    super(`bot ${key.toUpperCase()} に #${channelName} の${reason}権限がありません`);
    this.name = 'MissingPermissionError';
    this.key = key;
    this.reason = reason;
  }
}

export class Engine {
  #running = false;
  #abort = null;
  #session = null;
  #channels = new Map();
  #history = [];
  #wake = null;
  #participants = [];
  #webhookClients = new Map();

  constructor({ bots, cfg, store, log, guildId }) {
    this.bots = bots;
    this.cfg = cfg;
    this.store = store;
    this.log = log;
    this.guildId = guildId;
    this.settings = resolveSettings(store, cfg);
  }

  get running() {
    return this.#running;
  }

  get session() {
    return this.#session;
  }

  refreshSettings() {
    this.settings = resolveSettings(this.store, this.cfg);
    this.#wake?.();
  }

  #wait(ms, signal) {
    if (signal?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', finish);
        if (this.#wake === finish) this.#wake = null;
        resolve();
      };
      const timer = setTimeout(finish, Math.max(0, ms));
      this.#wake = finish;
      signal?.addEventListener('abort', finish, { once: true });
    });
  }

  #delay() {
    const { minDelayMs, maxDelayMs } = this.settings;
    return minDelayMs === maxDelayMs ? minDelayMs : randomInt(minDelayMs, maxDelayMs);
  }

  #typingDelay() {
    const { typingMinMs, typingMaxMs } = this.settings;
    return typingMinMs === typingMaxMs ? typingMinMs : randomInt(typingMinMs, typingMaxMs);
  }

  #nameFor(i) {
    return this.settings.webhookNames[i] ?? PARTICIPANT_NAMES[i] ?? `P${i + 1}`;
  }

  #webhookClient(w) {
    let c = this.#webhookClients.get(w.id);
    if (!c) {
      c = new WebhookClient({ id: w.id, token: w.token });
      this.#webhookClients.set(w.id, c);
    }
    return c;
  }

  async #memberPerms(guild, key, channel) {
    const clientId = this.bots[key].user?.id;
    if (!clientId) return { member: null, perms: null };
    const member = await guild.members.fetch(clientId).catch(() => null);
    if (!member) return { member: null, perms: null };
    return { member, perms: channel.permissionsFor(member) };
  }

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
      const { member, perms } = await this.#memberPerms(guild, key, channel);
      if (!member) {
        missing.push({ key, invite: this.bots[key].user?.id ? inviteFor(this.bots[key].user.id) : null });
        continue;
      }
      if (!perms || !perms.has(PermissionFlagsBits.ViewChannel)) {
        denied.push({ key, channelName: channel.name, reason: '閲覧' });
        continue;
      }
      if (!perms.has(need)) {
        denied.push({ key, channelName: channel.name, reason: '送信' });
      }
    }

    let webhookDenied = false;
    if (this.settings.webhookEnabled) {
      const { perms } = await this.#memberPerms(guild, 'a', channel);
      if (!perms || !perms.has(PermissionFlagsBits.ManageWebhooks)) webhookDenied = true;
    }

    return { channel, guild, missing, denied, webhookDenied };
  }

  async setupWebhooks(channelId) {
    const channel = await this.#resolveAnyChannel(channelId);
    if (!channel) throw new Error('チャンネルが見つかりません');
    await this.checkChannel(channelId);
    const count = Math.max(2, Math.min(10, this.settings.webhookCount || 2));
    return this.#createWebhooks(channel, count);
  }

  async clearWebhooks(channelId) {
    const saved = this.settings.webhooks?.[channelId] ?? [];
    for (const w of saved) {
      const wh = await this.bots.a.fetchWebhook(w.id).catch(() => null);
      await wh?.delete('duo-chatter clear').catch(() => {});
    }
    const next = { ...(this.settings.webhooks ?? {}) };
    delete next[channelId];
    this.store.patch({ settings: { ...this.settings, webhooks: next } });
    this.settings = resolveSettings(this.store, this.cfg);
    return saved.length;
  }

  async #createWebhooks(channel, count) {
    const saved = this.settings.webhooks?.[channel.id] ?? [];
    const alive = [];

    for (const w of saved) {
      if (alive.length >= count) break;
      const ok = await this.bots.a
        .fetchWebhook(w.id)
        .then((x) => x.channelId === channel.id)
        .catch(() => false);
      if (ok) alive.push(w);
    }

    for (const w of saved.slice(alive.length)) {
      const wh = await this.bots.a.fetchWebhook(w.id).catch(() => null);
      await wh?.delete('duo-chatter resize').catch(() => {});
    }

    while (alive.length < count) {
      const name = this.#nameFor(alive.length);
      const created = await channel.createWebhook({
        name,
        avatar: this.settings.webhookAvatar || undefined,
        reason: 'duo-chatter',
      });
      alive.push({ id: created.id, token: created.token, name });
    }

    const next = { ...(this.settings.webhooks ?? {}), [channel.id]: alive };
    this.store.patch({ settings: { ...this.settings, webhooks: next } });
    this.settings = resolveSettings(this.store, this.cfg);
    return alive;
  }

  async #ensureWebhooks(channel, count) {
    const saved = this.settings.webhooks?.[channel.id] ?? [];
    const alive = [];
    for (const w of saved) {
      if (alive.length >= count) break;
      const ok = await this.bots.a
        .fetchWebhook(w.id)
        .then((x) => x.channelId === channel.id)
        .catch(() => false);
      if (ok) alive.push(w);
    }
    if (alive.length === count) return alive;
    return this.#createWebhooks(channel, count);
  }

  #buildParticipants(count, webhooks) {
    return Array.from({ length: count }, (_, i) => ({
      name: this.#nameFor(i),
      webhook: webhooks?.[i] ?? null,
      botKey: i % 2 === 0 ? 'a' : 'b',
      persona: i % 2 === 0 ? this.settings.personaA : this.settings.personaB,
      tone: i % 2 === 0 ? this.settings.toneA : this.settings.toneB,
    }));
  }

  async start(channelId, by = 'command') {
    if (this.#running) throw new Error('すでに会話中です');

    const report = await this.checkChannel(channelId);
    if (report.guild.id !== this.guildId) throw new Error('別サーバーのチャンネルです');
    if (report.missing.length) throw new BotMissingError(report.missing[0]);
    if (report.denied.length) throw new MissingPermissionError(report.denied[0]);

    this.settings = resolveSettings(this.store, this.cfg);

    const wantWebhook = this.settings.webhookEnabled && !report.webhookDenied;
    if (this.settings.webhookEnabled && report.webhookDenied) {
      this.log.warn(`[${this.guildId}] ウェブフック管理権限がないためbot投稿で開始`);
    }

    let participants;
    if (wantWebhook) {
      const count = Math.max(2, Math.min(10, this.settings.webhookCount || 2));
      let hooks = null;
      try {
        hooks = await this.#ensureWebhooks(report.channel, count);
      } catch (err) {
        this.log.warn(`[${this.guildId}] webhook準備失敗、bot投稿で継続: ${err.message}`);
      }
      participants = this.#buildParticipants(count, hooks);
    } else {
      participants = this.#buildParticipants(2, null);
    }

    this.#participants = participants;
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
      recentTopics: [],
    };
    this.store.patch({ running: true, channelId, startedAt: this.#session.startedAt });
    this.log.info(`[${this.guildId}] 会話開始 channel=${channelId} by=${by} 人数=${participants.length}`);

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
    this.#wake?.();
    this.store.patch({ running: false, stoppedAt: Date.now(), stopReason: reason });
    this.log.info(`[${this.guildId}] 会話停止 reason=${reason}`);
    return true;
  }

  async say(channelId, text, as) {
    const p = this.#participants[0];
    const key = as === 'a' || as === 'b' ? as : p?.botKey ?? 'a';
    const channel = await this.#channelFor(key, channelId);
    await channel.sendTyping().catch(() => {});
    await sleep(this.#typingDelay());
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

  async #sendAs(p, channel, text) {
    if (p.webhook) {
      try {
        return await this.#webhookClient(p.webhook).send({
          content: text,
          username: p.name,
          avatarURL: this.settings.webhookAvatar || undefined,
          allowedMentions: { parse: [] },
        });
      } catch (err) {
        this.log.warn(`[${this.guildId}] webhook送信失敗、bot投稿に切替: ${err.message}`);
        p.webhook = null;
      }
    }
    const ch = await this.#channelFor(p.botKey, channel.id);
    return ch.send({ content: text, allowedMentions: { parse: [] } });
  }

  async #react(channelId, messageId) {
    const key = chance(0.5) ? 'a' : 'b';
    const ch = await this.#channelFor(key, channelId).catch(() => null);
    const target = await ch?.messages.fetch(messageId).catch(() => null);
    await target?.react(pick(REACTIONS)).catch(() => {});
  }

  async #loop() {
    const signal = this.#abort.signal;
    while (this.#running && !signal.aborted) {
      const st = this.settings;
      if (st.maxTurns && this.#session.turns >= st.maxTurns) {
        this.stop('maxTurns');
        break;
      }
      if (inQuietHours(st)) {
        await this.#wait(60_000, signal);
        continue;
      }
      try {
        await this.#turn(signal);
      } catch (err) {
        this.log.warn(`[${this.guildId}] turn失敗: ${err.message}`);
        await this.#wait(15_000, signal);
      }
      await this.#wait(this.#delay(), signal);
    }
  }

  async #turn(signal) {
    const s = this.#session;
    const st = this.settings;
    const ps = this.#participants;

    if (!s.topic || s.phase >= s.topicLength) {
      const pool = buildPool(st.disabledCategories, st.customTopics);
      s.topic = pickTopic({
        excludeId: s.topic?.id,
        recentIds: s.recentTopics.slice(-st.topicMemory),
        pool,
      });
      s.phase = 0;
      s.topicLength = st.topicLengthMin === st.topicLengthMax
        ? st.topicLengthMin
        : randomInt(st.topicLengthMin, st.topicLengthMax);
      s.recentTopics.push(s.topic.id);
      if (s.recentTopics.length > 40) s.recentTopics.shift();
    }

    let idx;
    if (s.lastSpeaker === null) {
      idx = randomInt(0, ps.length - 1);
    } else if (ps.length === 1) {
      idx = 0;
    } else if (chance(st.repeatChance)) {
      idx = s.lastSpeaker;
    } else {
      do {
        idx = randomInt(0, ps.length - 1);
      } while (idx === s.lastSpeaker);
    }

    const speaker = ps[idx];
    const others = ps.filter((_, i) => i !== idx);
    const other = others.length ? pick(others) : speaker;
    const phase = phaseOf(s.phase);

    const transcript =
      this.#history
        .slice(-st.historyDepth)
        .map((h) => `${ps[h.by]?.name ?? '?'}: ${h.text}`)
        .join('\n') || '(まだ会話なし)';

    let text = null;
    if (st.aiEnabled && this.cfg.ai.enabled) {
      text = await aiLine({
        cfg: this.cfg,
        persona: speaker.persona,
        speakerName: speaker.name,
        otherName: other.name,
        transcript,
        temperature: st.aiTemperature,
        maxTokens: st.aiMaxTokens,
        maxChars: st.aiMaxChars,
        timeoutMs: st.aiTimeoutMs,
      });
    }

    if (!text) text = nextLine({ topic: s.topic, phase, otherName: other.name });
    text = applyPersona(speaker.tone, text, { a: st.toneA, b: st.toneB });

    const channel = await this.#channelFor(speaker.botKey, s.channelId);
    if (!speaker.webhook) await channel.sendTyping().catch(() => {});
    await this.#wait(this.#typingDelay(), signal);
    if (signal.aborted) return;

    const msg = await this.#sendAs(speaker, channel, text);

    if (chance(st.reactChance) && s.lastMessageId && s.lastMessageId !== msg.id) {
      await this.#react(s.channelId, s.lastMessageId);
    }

    this.#history.push({ by: idx, text });
    if (this.#history.length > 30) this.#history.shift();

    s.turns += 1;
    s.phase += 1;
    s.lastSpeaker = idx;
    s.lastMessageId = msg.id;
    this.store.patch({ turns: s.turns, topic: s.topic?.id ?? null });
  }
}