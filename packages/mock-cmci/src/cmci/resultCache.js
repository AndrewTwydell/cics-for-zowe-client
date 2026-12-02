'use strict';

const crypto = require('node:crypto');

// Real CMCI keeps a retained result set for 15 minutes of inactivity.
const TTL_MS = 15 * 60 * 1000;

/**
 * Retained result sets for NODISCARD pagination. Each entry is a snapshot
 * (copies of the records), so later mutations never leak into a retained set.
 */
class ResultCache {
  constructor(now = Date.now) {
    this.entries = new Map();
    this.now = now;
  }

  /** Snapshot `records` and return a 16-hex-char token. */
  store(type, records) {
    this.prune();
    let token;
    do {
      token = crypto.randomBytes(8).toString('hex').toUpperCase();
    } while (this.entries.has(token));
    this.entries.set(token, { type, records: records.map((r) => ({ ...r })), last: this.now() });
    return token;
  }

  /** Look up an entry, refreshing its TTL. Returns undefined when missing/expired. */
  get(token) {
    const entry = this.entries.get(token);
    if (!entry) return undefined;
    if (this.now() - entry.last > TTL_MS) {
      this.entries.delete(token);
      return undefined;
    }
    entry.last = this.now();
    return entry;
  }

  discard(token) {
    return this.entries.delete(token);
  }

  prune() {
    const cutoff = this.now() - TTL_MS;
    for (const [token, entry] of this.entries) {
      if (entry.last < cutoff) this.entries.delete(token);
    }
  }

  clear() {
    this.entries.clear();
  }
}

module.exports = { ResultCache, TTL_MS };
