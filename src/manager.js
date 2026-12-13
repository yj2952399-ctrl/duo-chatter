import { Engine } from './engine.js';
import { applyPatch, clearSettings, resolveSettings } from './settings.js';

export class Manager {
  #engines = new Map();

  constructor({ bots, cfg, store, log }) {
    this.bots = bots;
    this.cfg = cfg;
    this.store = store;
    this.log = log;
  }

  get activeCount() {
    let n = 0;
    for (const e of this.#engines.values()) if (e.running) n += 1;
    return n;
  }

  isRunning(guildId) {
    return Boolean(this.#engines.get(guildId)?.running);
  }

  session(guildId) {
    return this.#engines.get(guildId)?.session ?? null;
  }

  async #engineFor(guildId) {
    const existing = this.#engines.get(guildId);
    if (existing) return existing;
    const guildStore = await this.store.loadGuild(guildId);
    const engine = new Engine({
      bots: this.bots,
      cfg: this.cfg,
      store: guildStore,
      log: this.log,
      guildId,
    });
    this.#engines.set(guildId, engine);
    return engine;
  }

  async start(guildId, channelId, by = 'command') {
    if (this.isRunning(guildId)) throw new Error('このサーバーではすでに会話中です');
    if (this.activeCount >= this.cfg.maxActiveGuilds) {
      throw new Error(`同時稼働の上限(${this.cfg.maxActiveGuilds}サーバー)に達しています`);
    }
    const engine = await this.#engineFor(guildId);
    await engine.start(channelId, by);
    engine.store.patch({ autoStart: true });
    return engine.session;
  }

  stop(guildId, reason = 'manual') {
    const engine = this.#engines.get(guildId);
    if (!engine) return false;
    const ok = engine.stop(reason);
    if (ok && reason !== 'guild-removed') engine.store.patch({ autoStart: false });
    return ok;
  }

  async checkChannel(guildId, channelId) {
    const engine = await this.#engineFor(guildId);
    return engine.checkChannel(channelId);
  }

  async say(guildId, channelId, text, as) {
    const engine = await this.#engineFor(guildId);
    return engine.say(channelId, text, as);
  }

  async settingsFor(guildId) {
    const guildStore = await this.store.loadGuild(guildId);
    return resolveSettings(guildStore, this.cfg);
  }

  async updateSettings(guildId, patch) {
    const guildStore = await this.store.loadGuild(guildId);
    const next = applyPatch(guildStore, this.cfg, patch);
    this.#engines.get(guildId)?.refreshSettings();
    return next;
  }

  async resetSettings(guildId) {
    const guildStore = await this.store.loadGuild(guildId);
    clearSettings(guildStore);
    this.#engines.get(guildId)?.refreshSettings();
    return resolveSettings(guildStore, this.cfg);
  }

  async setupWebhooks(guildId, channelId) {
    const engine = await this.#engineFor(guildId);
    return engine.setupWebhooks(channelId);
  }

  async clearWebhooks(guildId, channelId) {
    const engine = await this.#engineFor(guildId);
    return engine.clearWebhooks(channelId);
  }

  forget(guildId) {
    this.#engines.get(guildId)?.stop('guild-removed');
    this.#engines.delete(guildId);
    this.store.drop(guildId);
  }

  async restoreAll() {
    const ids = await this.store.listGuildIds();
    for (const guildId of ids) {
      const guildStore = await this.store.loadGuild(guildId);
      const channelId = guildStore.data.channelId;
      if (!guildStore.data.autoStart || !channelId) continue;
      try {
        await this.start(guildId, channelId, 'restore');
      } catch (err) {
        this.log.warn(`[${guildId}] 復帰失敗: ${err.message}`);
      }
    }
  }
}