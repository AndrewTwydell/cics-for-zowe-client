#!/usr/bin/env node
'use strict';

/**
 * One-off dev tool (not shipped, not used by the server): convert a Wiremock
 * stub directory into a baseline mock config.
 *
 *   node scripts/import-wiremock.js tmp/wiremock --out config.e2e.yaml
 *
 * Reads <dir>/mappings/*.json (and referenced <dir>/__files/*) and emits:
 *   topology   plexes / regions seen in CMCI URLs and ManagedRegion records
 *   resources  `defaults.count: 0` plus one `items:` entry per distinct named
 *              record, holding ONLY the attributes that differ from the
 *              generated defaults (namedRecord)
 *   routes     every non-CMCI mapping (e.g. /zosmf/*); body files are copied
 *              to <out dir>/routes/ and referenced with bodyFile
 *
 * Only initial scenario state (none / "Started") is imported; later states are
 * what the mock's own actions produce. Error responses are NOT converted —
 * write those as `rules:` by hand (see the plan, §7).
 */

const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const { XMLParser } = require('fast-xml-parser');
const resources = require('../src/data/resources.json');
const { namedRecord, typeSpec, SPECIAL_TYPES } = require('../src/engine/generator');

const PREFIX = '/CICSSystemManagement/';
const typeLookup = new Map(Object.keys(resources).map((k) => [k.toLowerCase(), k]));
const xmlParser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '', parseAttributeValue: false, parseTagValue: false });

function readMappings(dir) {
  const mappingsDir = path.join(dir, 'mappings');
  const out = [];
  for (const file of fs.readdirSync(mappingsDir).filter((f) => f.endsWith('.json')).sort()) {
    const json = JSON.parse(fs.readFileSync(path.join(mappingsDir, file), 'utf8'));
    for (const m of json.mappings || [json]) out.push({ ...m, _file: file });
  }
  return out;
}

function bodyOf(dir, mapping) {
  const r = mapping.response || {};
  if (typeof r.body === 'string') return r.body;
  if (r.bodyFileName) {
    const file = path.join(dir, '__files', r.bodyFileName);
    if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8');
  }
  return '';
}

/** The request's literal URL (path + query), or null for patterns we cannot read literally. */
function literalUrl(request) {
  if (request.url) return request.url;
  if (request.urlPath) return request.urlPath;
  const pattern = request.urlPattern || request.urlPathPattern;
  if (pattern && !/[\\^$*+|(){}[\]]/.test(pattern.replace(/\\\?/g, '?').replace(/\.\*$/, ''))) return pattern.replace(/\\\?/g, '?');
  return null;
}

const isInitial = (m) => !m.requiredScenarioState || m.requiredScenarioState === 'Started';

function parseCmciUrl(url) {
  const [pathname] = url.split('?');
  if (!pathname.startsWith(PREFIX)) return null;
  const [type, ...rest] = pathname.slice(PREFIX.length).split('/').filter(Boolean);
  const canonical = String(type).toLowerCase() === 'cicsresultcache' ? 'CICSResultCache' : typeLookup.get(String(type).toLowerCase());
  if (!canonical) return null;
  return { type: canonical, context: rest[0], scope: rest[1], rest };
}

function recordsIn(body) {
  if (!body.includes('<records')) return [];
  const records = xmlParser.parse(body)?.response?.records;
  if (!records || typeof records !== 'object') return [];
  const out = [];
  for (const [element, value] of Object.entries(records)) {
    for (const rec of [].concat(value)) if (rec && typeof rec === 'object') out.push({ element, rec });
  }
  return out;
}

function itemFor(type, rec, scope) {
  const { keyField } = typeSpec(type);
  const name = rec[keyField];
  if (!name) return null;
  const defaults = namedRecord(type, name, {}, scope);
  const attributes = {};
  for (const [k, v] of Object.entries(rec)) {
    if (k === keyField || k === 'eyu_cicsname') continue;
    if (String(v) !== defaults[k]) attributes[k] = String(v);
  }
  return { name, attributes };
}

function importWiremock(dir, { copyRoutesTo } = {}) {
  const warnings = [];
  const mappings = readMappings(dir);
  const plexes = new Map(); // name -> Set(regions)
  const note = (plex, region) => {
    if (!plex) return;
    if (!plexes.has(plex)) plexes.set(plex, new Set());
    if (region) plexes.get(plex).add(region);
  };

  // pass 1: cache tokens → where the records came from
  const tokens = new Map();
  const cmci = [];
  const routes = [];
  for (const m of mappings) {
    const request = m.request || {};
    const url = literalUrl(request);
    const target = url && parseCmciUrl(url);
    if (!target) {
      if (url && url.startsWith('/CICSSystemManagement')) continue;
      if (url || request.urlPattern || request.urlPathPattern || request.urlPath) routes.push(m);
      else warnings.push(`${m._file}: no usable URL`);
      continue;
    }
    if (target.type !== 'CICSResultCache') note(target.context, target.scope);
    const body = bodyOf(dir, m);
    const token = /cachetoken="([^"]+)"/.exec(body);
    if (token && target.type !== 'CICSResultCache') tokens.set(token[1], target);
    cmci.push({ m, target, body });
  }

  // pass 2: records
  const items = new Map(); // type -> Map(key -> item)
  for (const { m, target, body } of cmci) {
    if (!isInitial(m) || (m.request.method && m.request.method !== 'GET')) continue;
    let { type, context, scope } = target;
    if (type === 'CICSResultCache') {
      const origin = tokens.get(target.rest[0]);
      if (!origin) continue;
      ({ type, context, scope } = origin);
    }
    if (SPECIAL_TYPES.has(type)) {
      if (type === 'CICSManagedRegion') {
        for (const { rec } of recordsIn(body)) note(context, rec.cicsname);
      }
      continue;
    }
    for (const { rec } of recordsIn(body)) {
      const region = scope || rec.eyu_cicsname;
      const item = itemFor(type, rec, region);
      if (!item) continue;
      const entry = { name: item.name };
      if (context || region) entry.in = { ...(context ? { plex: context } : {}), ...(region ? { region } : {}) };
      if (Object.keys(item.attributes).length) entry.attributes = item.attributes;
      const byType = items.get(type) || new Map();
      const key = `${entry.name}|${JSON.stringify(entry.in || {})}`;
      if (!byType.has(key)) byType.set(key, entry);
      items.set(type, byType);
    }
  }

  const config = {
    topology: {
      plexes: [...plexes.keys()].sort().map((name) => {
        const regions = [...plexes.get(name)].sort();
        return regions.length ? { name, regions } : { name };
      }),
    },
    resources: { defaults: { count: 0 } },
  };
  for (const type of [...items.keys()].sort()) config.resources[type] = { items: [...items.get(type).values()] };
  config.routes = routes.map((m) => toRoute(dir, m, copyRoutesTo, warnings));
  return { config, warnings };
}

const glob = (matcher) => {
  if (matcher.equalTo !== undefined) return matcher.equalTo;
  if (matcher.contains !== undefined) return `*${matcher.contains}*`;
  if (matcher.matches !== undefined) return matcher.matches.replace(/\.\*/g, '*');
  return '*';
};

function toRoute(dir, m, copyRoutesTo, warnings) {
  const req = m.request;
  const url = literalUrl(req) || req.urlPath || req.urlPattern || req.urlPathPattern;
  const [pathname, search] = url.split('?');
  const query = {};
  for (const [k, v] of Object.entries(req.queryParameters || {})) query[k] = glob(v);
  if (search) for (const [k, v] of new URLSearchParams(search)) query[k] = v;

  const when = { method: req.method || 'GET', path: pathname };
  if (Object.keys(query).length) when.query = query;

  const res = m.response || {};
  const then = {};
  if (res.status && res.status !== 200) then.status = res.status;
  if (res.headers) then.headers = res.headers;
  if (res.bodyFileName) {
    const src = path.join(dir, '__files', res.bodyFileName);
    if (copyRoutesTo && fs.existsSync(src)) {
      fs.mkdirSync(copyRoutesTo, { recursive: true });
      fs.copyFileSync(src, path.join(copyRoutesTo, path.basename(res.bodyFileName)));
      then.bodyFile = `routes/${path.basename(res.bodyFileName)}`;
    } else {
      warnings.push(`${m._file}: body file ${res.bodyFileName} not found`);
    }
  } else if (res.jsonBody !== undefined) {
    then.body = res.jsonBody;
  } else if (typeof res.body === 'string') {
    then.body = res.body;
  }
  return { name: path.basename(m._file, '.json'), when, then };
}

function main(argv) {
  const args = argv.slice(2);
  const outIdx = args.indexOf('--out');
  const out = outIdx === -1 ? null : args.splice(outIdx, 2)[1];
  const dir = args[0];
  if (!dir) {
    process.stderr.write('Usage: node scripts/import-wiremock.js <wiremock-dir> [--out config.e2e.yaml]\n');
    return 1;
  }
  const { config, warnings } = importWiremock(dir, { copyRoutesTo: out ? path.join(path.dirname(path.resolve(out)), 'routes') : null });
  const text = yaml.dump(config, { lineWidth: 120, noRefs: true });
  if (out) fs.writeFileSync(out, text);
  else process.stdout.write(text);
  for (const w of warnings) process.stderr.write(`warning: ${w}\n`);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv);

module.exports = { importWiremock };
