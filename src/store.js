import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';

export class GuildStore {
  #timer = null;
  #loaded = false;

  constructor(dir, guildId) {
    this.file = path.join(dir, `${guildId}.json`);
    this.data = {};
  }

  async load() {
    if (this.#loaded) return this.data;
    this.#loaded = true;
    try {
      this.data = JSON.parse(await readFile(this.file, 'utf8'));
    } catch {
      this.data = {};
    }
    return this.data;
  }

  patch(obj) {
    Object.assign(this.data, obj);
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.#flush(), 300);
  }

  async #flush() {
    try {
      await mkdir(path.dirname(this.file), { recursive: true });
      await writeFile(this.file, JSON.stringify(this.data, null, 2), 'utf8');
    } catch {
      /* 致命的ではない */
    }
  }
}

export class Store {
  #cache = new Map();

  constructor(dir) {
    this.dir = dir;
  }

  async listGuildIds() {
    try {
      const files = await readdir(this.dir);
      return files.filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));
    } catch {
      return [];
    }
  }

  forGuild(guildId) {
    let s = this.#cache.get(guildId);
    if (!s) {
      s = new GuildStore(this.dir, guildId);
      this.#cache.set(guildId, s);
    }
    return s;
  }

  async loadGuild(guildId) {
    const s = this.forGuild(guildId);
    await s.load();
    return s;
  }

  drop(guildId) {
    this.#cache.delete(guildId);
  }
}