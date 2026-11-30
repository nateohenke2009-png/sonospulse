// Persistent pairing / lounge state in the add-on volume (/data/yt-cast/store.json),
// so phones stay paired across restarts and "Link with TV code" pairings survive.
import fs from 'node:fs/promises';
import path from 'node:path';
import * as ytcr from 'yt-cast-receiver';
import { log } from './config.js';

const Base = ytcr.DataStore ?? class {};

export class JsonFileDataStore extends Base {
  constructor(dir) {
    super();
    this.file = path.join(dir, 'store.json');
    this.dir = dir;
    this.data = null;
    this.writing = Promise.resolve();
  }

  async #load() {
    if (this.data) return this.data;
    try {
      this.data = JSON.parse(await fs.readFile(this.file, 'utf8'));
    } catch {
      this.data = {};
    }
    return this.data;
  }

  async #persist() {
    const snapshot = JSON.stringify(this.data, null, 2);
    // serialise writes; write to a temp file and rename for crash safety
    this.writing = this.writing.then(async () => {
      try {
        await fs.mkdir(this.dir, { recursive: true });
        const tmp = `${this.file}.tmp`;
        await fs.writeFile(tmp, snapshot, 'utf8');
        await fs.rename(tmp, this.file);
      } catch (err) {
        log.error('datastore write failed:', err.message);
      }
    });
    return this.writing;
  }

  async set(key, value) {
    const data = await this.#load();
    data[key] = value;
    await this.#persist();
  }

  async get(key) {
    const data = await this.#load();
    return key in data ? data[key] : null;
  }

  async clear() {
    this.data = {};
    await this.#persist();
  }
}
