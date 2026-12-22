'use strict';
const fs = require('fs');
const path = require('path');

/**
 * Tiny JSON-file store with atomic writes.
 * Good for a single-instance deployment / demo. The interface (load/save of a
 * plain object) is deliberately small so it can be swapped for SQLite or
 * Postgres later without touching the domain logic.
 */
class JsonStore {
  constructor(file) {
    this.file = file;
    this.data = this.#load();
  }

  #empty() {
    return { users: [], tickets: [], activity: [], counters: { ticket: 0 } };
  }

  #load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return { ...this.#empty(), ...parsed, counters: { ticket: 0, ...(parsed.counters || {}) } };
    } catch (err) {
      if (err.code !== 'ENOENT') {
        // Corrupt file: keep a backup instead of silently discarding data.
        const backup = `${this.file}.corrupt-${Date.now()}`;
        try { fs.renameSync(this.file, backup); } catch { /* ignore */ }
        console.error(`Database file was unreadable; backed up to ${backup}`);
      }
      const data = this.#empty();
      this.data = data;
      this.save();
      return data;
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file); // atomic on the same filesystem
  }
}

module.exports = { JsonStore };
