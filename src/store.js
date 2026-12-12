import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

export class Store {
  #timer = null;

  constructor(file) {
    this.file = file;
    this.data = {};
  }

  async load() {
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
      /* 書き込み失敗は致命的ではない */
    }
  }
}