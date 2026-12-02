'use strict';

const { XMLParser } = require('fast-xml-parser');
const resources = require('../data/resources.json');
const { parseCmciPath, parseQuery, decodeCmciEscapes } = require('./path');
const { parseCriteria, CriteriaError } = require('./criteria');
const { applyOrderBy } = require('./orderby');
const xml = require('./xml');
const { ruleEffect } = require('../engine/rules');
const { resolveAction, applyChanges } = require('../engine/actions');
const { typeSpec } = require('../engine/generator');

const xmlParser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_' });
const typeLookup = new Map(Object.keys(resources).map((k) => [k.toLowerCase(), k]));

const result = (status, body, delayMs = 0) => ({ status, body, delayMs });

/** A CMCI-level error with no records. */
function errorResult(status, response, alt, response2 = 0, response2Alt = '') {
  return result(status, xml.errorResponse({ codes: { response, response1Alt: alt, response2, response2Alt } }));
}

const invalidCriteria = () => errorResult(200, 1041, 'INVALIDATA', 1299, 'CRITERIA');

/**
 * Handle one CMCI request against a Store. Pure: no sockets, no config
 * layering. req = { method, pathname, search, body }.
 * Returns { status, body, delayMs } (body is XML).
 */
function handleCmci(store, req) {
  const p = parseCmciPath(req.pathname);
  if (!p) return errorResult(404, 1027, 'NOT_FOUND');
  const query = parseQuery(req.search);

  if (p.type.toLowerCase() === 'cicsresultcache') return handleCache(store, req.method, p, query);

  const type = typeLookup.get(p.type.toLowerCase());
  if (!type) return errorResult(404, 1027, 'NOT_FOUND');
  if (Number.isNaN(p.count)) return errorResult(400, 1027, 'BAD_REQUEST');

  switch (req.method) {
    case 'GET': return doGet(store, type, p, query);
    case 'POST':
    case 'PUT': return doWrite(store, req, type, p, query);
    case 'DELETE': return doDelete(store, type, p, query);
    default: return errorResult(404, 1027, 'NOT_FOUND');
  }
}

// ---------------------------------------------------------------------------
// Targeting and rules
// ---------------------------------------------------------------------------

/** The records a request addresses, after CRITERIA. An invalid CRITERIA is reported, not ignored. */
function target(store, type, p, query) {
  let records = store.records(type, p.context, p.scope);
  const criteria = typeof query.CRITERIA === 'string' ? decodeCmciEscapes(query.CRITERIA) : null;
  let invalid = false;
  if (criteria !== null) {
    try {
      records = records.filter(parseCriteria(criteria));
    } catch (err) {
      if (!(err instanceof CriteriaError)) throw err;
      invalid = true;
    }
  }
  return { records, criteria, invalid };
}

/** First applicable rule for this request, interpreted. null = no effect. */
function ruleFor(store, op, type, p, tgt, { action = null, params = {} } = {}) {
  if (store.rules.size === 0) return null;
  const { keyField } = typeSpec(type);
  let names;
  const matched = store.rules.match({
    op,
    resource: type,
    action,
    params,
    plex: p.context,
    region: p.scope,
    criteria: tgt.criteria,
    names: () => (names = names || tgt.records.map((r) => (r[keyField] || '').trim())),
  });
  return matched && ruleEffect(matched, action);
}

/** The response for a rule that replaces the normal result. */
function ruleError(effect, isAction) {
  const body = xml.errorResponse({ codes: effect.codes, feedback: isAction ? effect.feedback : undefined });
  return result(effect.status, body, effect.delayMs);
}

const blocks = (effect) => effect && effect.error && !effect.keep;
const partialCodes = (effect) => (effect && effect.keep ? effect.codes : undefined);
const statusOf = (effect) => (effect ? effect.status : 200);
const delayOf = (effect) => (effect ? effect.delayMs : 0);

// ---------------------------------------------------------------------------
// GET
// ---------------------------------------------------------------------------

function doGet(store, type, p, query) {
  const tgt = target(store, type, p, query);
  const effect = ruleFor(store, 'get', type, p, tgt);
  if (blocks(effect)) return ruleError(effect, false);
  if (tgt.invalid) return invalidCriteria();

  let records = tgt.records;
  if (typeof query.ORDERBY === 'string') records = applyOrderBy(records, decodeCmciEscapes(query.ORDERBY));
  const total = records.length;
  if (p.count !== null) {
    records = p.count < 0 ? records.slice(Math.max(0, records.length + p.count)) : records.slice(0, p.count);
  }

  const cachetoken = 'NODISCARD' in query ? store.cache.store(type, records) : undefined;
  const codes = partialCodes(effect);
  const body = 'SUMMONLY' in query
    ? xml.summonlyResponse({ total, cachetoken, codes })
    : xml.recordsResponse({ type, records, total, cachetoken, codes });
  return result(statusOf(effect), body, delayOf(effect));
}

// ---------------------------------------------------------------------------
// POST / PUT
// ---------------------------------------------------------------------------

function doWrite(store, req, type, p, query) {
  const action = parseAction(req.body);
  if (!action && req.method === 'POST') return errorResult(400, 1027, 'ACTION_FAILED');
  const tgt = target(store, type, p, query);
  return action ? doAction(store, type, p, tgt, action) : doUpdate(store, req.body, type, p, tgt);
}

function doAction(store, type, p, tgt, action) {
  const effect = ruleFor(store, 'action', type, p, tgt, action);
  if (blocks(effect)) return ruleError(effect, true);
  if (tgt.invalid) return invalidCriteria();

  const spec = resolveAction(store.config, type, action.action);
  const targeted = spec.remove ? tgt.records.slice() : tgt.records;
  if (spec.set) for (const r of targeted) applyChanges(r, spec.set);
  const shown = spec.show ? targeted.map((r) => ({ ...r, ...stringValues(spec.show) })) : targeted;
  if (spec.remove) store.remove(type, p.context, p.scope, targeted);

  return result(statusOf(effect), xml.recordsResponse({ type, records: shown, codes: partialCodes(effect) }), delayOf(effect));
}

function doUpdate(store, body, type, p, tgt) {
  const updates = parsePutAttributes(body, type);
  if (updates === null) return errorResult(400, 1027, 'BAD_REQUEST');
  const effect = ruleFor(store, 'put', type, p, tgt);
  if (blocks(effect)) return ruleError(effect, false);
  if (tgt.invalid) return invalidCriteria();

  for (const r of tgt.records) Object.assign(r, updates);
  return result(statusOf(effect), xml.recordsResponse({ type, records: tgt.records, codes: partialCodes(effect) }), delayOf(effect));
}

// ---------------------------------------------------------------------------
// DELETE
// ---------------------------------------------------------------------------

function doDelete(store, type, p, query) {
  const tgt = target(store, type, p, query);
  const effect = ruleFor(store, 'delete', type, p, tgt);
  if (blocks(effect)) return ruleError(effect, false);
  if (tgt.invalid) return invalidCriteria();

  const removed = tgt.records.slice();
  store.remove(type, p.context, p.scope, removed);
  return result(statusOf(effect), xml.summonlyResponse({ total: removed.length, codes: partialCodes(effect) }), delayOf(effect));
}

// ---------------------------------------------------------------------------
// CICSResultCache
// ---------------------------------------------------------------------------

function handleCache(store, method, p, query) {
  const token = p.rest[0];
  if (method === 'DELETE') {
    store.cache.discard(token);
    return result(200, xml.summonlyResponse({ total: 0, codes: { response: 1024, response1Alt: 'OK' } }));
  }
  if (method !== 'GET') return errorResult(404, 1027, 'NOT_FOUND');

  const entry = store.cache.get(token);
  if (!entry) return errorResult(200, 1027, 'CACHE_NOT_FOUND');

  const all = entry.records;
  const effect = ruleFor(store, 'cacheGet', entry.type, { context: null, scope: null }, { records: all, criteria: null });
  if (blocks(effect)) return ruleError(effect, false);

  // SUMMONLY on a cache is how clients close it: summary only, then discard.
  // A partial-result rule is about the records, so closing (no NODISCARD) always reports OK; the close
  // response has no records and a client could not tell it from a failure.
  if ('SUMMONLY' in query) {
    const closing = !('NODISCARD' in query);
    if (closing) store.cache.discard(token);
    return result(statusOf(effect), xml.summonlyResponse({ total: all.length, codes: closing ? undefined : partialCodes(effect) }), delayOf(effect));
  }

  const index = Number.parseInt(p.rest[1], 10);
  const count = Number.parseInt(p.rest[2], 10);
  const start = Math.max(0, (Number.isNaN(index) ? 1 : index) - 1);
  let page;
  if (Number.isNaN(count)) page = all.slice(start);
  else if (count < 0) page = all.slice(Math.max(0, all.length + count));
  else page = all.slice(start, start + count);

  return result(statusOf(effect),
    xml.recordsResponse({ type: entry.type, records: page, total: all.length, codes: partialCodes(effect) }),
    delayOf(effect));
}

// ---------------------------------------------------------------------------
// Request bodies
// ---------------------------------------------------------------------------

/** <request><action name="X"><parameter name="N" value="V"/></action></request> → { action, params } */
function parseAction(body) {
  if (!body) return null;
  try {
    const action = xmlParser.parse(body)?.request?.action;
    const name = action && action['@_name'];
    if (!name) return null;
    const params = {};
    for (const prm of [].concat(action.parameter || [])) {
      const n = prm && (prm['@_name'] || prm['@_NAME']);
      if (n) params[String(n).toUpperCase()] = String(prm['@_value'] ?? prm['@_VALUE'] ?? '').toUpperCase();
    }
    return { action: String(name).toUpperCase(), params };
  } catch {
    return null;
  }
}

/**
 * <request><update><attributes ENABLESTATUS="X"/></update></request>
 * <request><update><cicsprogram enablestatus="X"/></update></request>
 * → { field: value } (lowercase keys). {} for an absent body; null if unparseable.
 */
function parsePutAttributes(body, type) {
  if (!body || body.trim() === '') return {};
  try {
    const update = xmlParser.parse(body)?.request?.update;
    if (!update) return {};
    const element = update.attributes ?? update[type.toLowerCase()];
    if (!element || typeof element !== 'object') return {};
    const out = {};
    for (const [k, v] of Object.entries(element)) {
      if (k.startsWith('@_')) out[k.slice(2).toLowerCase()] = String(v);
    }
    return out;
  } catch {
    return null;
  }
}

function stringValues(obj) {
  const out = {};
  for (const k in obj) out[k] = String(obj[k]);
  return out;
}

module.exports = { handleCmci };
