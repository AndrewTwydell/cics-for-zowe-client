'use strict';

const { buildTopology } = require('./topology');
const { compileRules } = require('./rules');
const { typeSpec, generateRecords, namedRecord, specialRecords, SPECIAL_TYPES } = require('./generator');
const { ResultCache } = require('../cmci/resultCache');

/**
 * Effective-config-scoped state: lazily generated records, result cache, rule
 * counters. A config change builds a new Store, which is what discards
 * mutated state and caches.
 *
 * Record sets are plain arrays of { field: "value" } objects, one per
 * (type, plex, region), generated on first use.
 */
class Store {
  constructor(config) {
    this.config = config;
    this.topology = buildTopology(config.topology);
    this.rules = compileRules(config.rules);
    this.cache = new ResultCache();
    this.sets = new Map();
  }

  typeConfig(type) {
    return (this.config.resources && this.config.resources[type]) || {};
  }

  /**
   * The record sets a request targets. A plex with no scope aggregates the
   * sets of all its regions (so state is consistent between scoped and
   * unscoped requests); everything else is a single set.
   */
  recordSets(type, context, scope) {
    const plex = !scope && context && !SPECIAL_TYPES.has(type) && this.topology.plex(context);
    if (plex && plex.regions.length > 0) return plex.regions.map((r) => this.set(type, context, r));
    return [this.set(type, context, scope)];
  }

  /** All targeted records (live objects). Do not mutate the returned array. */
  records(type, context, scope) {
    const sets = this.recordSets(type, context, scope);
    return sets.length === 1 ? sets[0] : sets.flat();
  }

  set(type, context, scope) {
    const special = SPECIAL_TYPES.has(type);
    const key = `${type}\u0000${context || ''}\u0000${special ? '' : scope || ''}`;
    let set = this.sets.get(key);
    if (!set) {
      set = this.createSet(type, context, special ? null : scope);
      this.sets.set(key, set);
    }
    return set;
  }

  createSet(type, context, scope) {
    const cfg = this.typeConfig(type);
    const defaults = this.config.resources.defaults || {};
    const list = specialRecords(type, context, this.topology, cfg.fields)
      || generateRecords(type, cfg.count ?? defaults.count ?? 10, { prefix: cfg.namePrefix, fields: cfg.fields, region: scope });
    this.applyItems(list, type, cfg.items || [], context, scope);
    return list;
  }

  /** Named records: override the generated record with the same key, else append. */
  applyItems(list, type, items, context, scope) {
    if (items.length === 0) return;
    const { keyField } = typeSpec(type);
    let byKey = null;
    for (const item of items) {
      const where = item.in || {};
      if (where.plex !== undefined && where.plex !== context) continue;
      if (where.region !== undefined && where.region !== scope) continue;
      byKey = byKey || new Map(list.map((r) => [r[keyField], r]));
      const existing = byKey.get(item.name);
      if (existing) {
        for (const k in item.attributes) existing[k] = String(item.attributes[k]);
        existing[keyField] = item.name;
      } else {
        const rec = namedRecord(type, item.name, item.attributes, scope);
        list.push(rec);
        byKey.set(item.name, rec);
      }
    }
  }

  /** Remove records from every set they live in. */
  remove(type, context, scope, records) {
    const gone = new Set(records);
    for (const set of this.recordSets(type, context, scope)) {
      let w = 0;
      for (let i = 0; i < set.length; i++) {
        if (!gone.has(set[i])) set[w++] = set[i];
      }
      set.length = w;
    }
  }
}

function createStore(config) {
  return new Store(config);
}

module.exports = { createStore, Store };
