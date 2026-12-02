'use strict';

const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const resources = require('../data/resources.json');

const PREFIXES = yaml.load(fs.readFileSync(path.join(__dirname, '../data/name-prefixes.yaml'), 'utf8')) || {};

// resources.json lists a non-key field first for a few types.
const KEY_OVERRIDES = { CICSCICSplex: 'plexname' };

const specs = new Map();

/** Per-type generation template, built once from resources.json. */
function typeSpec(type) {
  let spec = specs.get(type);
  if (spec) return spec;
  const def = resources[type];
  const keyField = KEY_OVERRIDES[type] || def.keyField;
  const base = {};
  const pathFields = [];
  for (const f of def.fields) {
    base[f.name] = defaultValue(f);
    if (f.type === 'string' && f.name !== keyField && /(dir|home)$/.test(f.name)) pathFields.push(f.name);
  }
  spec = {
    keyField,
    prefix: PREFIXES[type] || keyField.slice(0, 4).toUpperCase(),
    base,
    // An object literal per record is several times faster than spreading `base`.
    blank: new Function(`return {${Object.entries(base).map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(',')}}`),
    pathFields,
    hasField: (name) => name in base,
    declaresAction: (action) => def.actions.includes(action),
  };
  specs.set(type, spec);
  return spec;
}

/** Uniform defaults: ENABLED / OPEN for status fields, "0" for numbers, else first enum value / "". */
function defaultValue(field) {
  if (field.type === 'enum') {
    if ((field.name === 'enablestatus' || field.name === 'status') && field.values.includes('ENABLED')) return 'ENABLED';
    if (field.name === 'openstatus' && field.values.includes('OPEN')) return 'OPEN';
    return field.values[0];
  }
  return field.type === 'number' ? '0' : '';
}

/** Build record `index` (1-based) of a type. */
function makeRecord(type, index, { prefix, fields, region, key } = {}) {
  const spec = typeSpec(type);
  const record = spec.blank();
  for (const p of spec.pathFields) record[p] = `/u/cicsts/${p}${index}`;
  record[spec.keyField] = key ?? `${prefix ?? spec.prefix}${index}`;
  crossLinks(record, type, index);
  if (fields) for (const k in fields) record[k] = String(fields[k]);
  if (region) record.eyu_cicsname = region;
  return record;
}

/** Link related generated resources to their parent of the same index (Program -> Library, Endpoint -> JVM server, ...). */
function crossLinks(record, type, index) {
  if (type === 'CICSProgram') {
    record.library = `LIB${index}`;
    record.librarydsn = `LIB${index}.LOADLIB`;
  } else if (type === 'CICSLIBRARYDataSetName') {
    record.library = `LIB${index}`;
    record.dsname = `LIB${index}.LOADLIB`;
  } else if (type === 'CICSJVMEndpoint') {
    record.jvmserver = `${PREFIXES.CICSJVMServer}${index}`;
  } else if (type === 'CICSBundlePart') {
    record.bundle = `${PREFIXES.CICSBundle}${index}`;
  }
}

function generateRecords(type, count, opts) {
  const out = new Array(count);
  for (let i = 0; i < count; i++) out[i] = makeRecord(type, i + 1, opts);
  return out;
}

/**
 * A named record: the generated defaults (as record 1) with the key set to
 * `name` and `attributes` on top. The Wiremock importer diffs against this.
 */
function namedRecord(type, name, attributes, region) {
  const record = makeRecord(type, 1, { key: name, region });
  const { keyField } = typeSpec(type);
  for (const k in attributes) record[k] = String(attributes[k]);
  record[keyField] = name;
  if (region) record.eyu_cicsname = region;
  return record;
}

/**
 * Topology-driven record sets (null for ordinary types):
 *   CICSCICSplex      one per plex
 *   CICSManagedRegion regions of the plex named by the context
 *   CICSRegion        all regions, the regions of a plex context, or the region named by the context
 */
function specialRecords(type, context, topology, fields) {
  const build = (index, overrides) => Object.assign(makeRecord(type, index, { fields }), overrides);
  if (type === 'CICSCICSplex') {
    return topology.plexes.map((p, i) => build(i + 1, { plexname: p.name, accesstype: 'LOCAL', status: 'ACTIVE', mpstatus: 'NO' }));
  }
  if (type === 'CICSManagedRegion') {
    const plex = context && topology.plex(context);
    return (plex ? plex.regions : []).map((name, i) =>
      build(i + 1, { applid: name, cicsname: name, cicsstate: 'ACTIVE', eyu_cicsname: name }));
  }
  if (type === 'CICSRegion') {
    let names;
    const plex = context && topology.plex(context);
    if (!context) names = [...new Set(topology.plexes.flatMap((p) => p.regions))];
    else if (plex) names = plex.regions;
    else names = topology.plexes.some((p) => p.regions.includes(context)) ? [context] : [];
    return names.map((name, i) => build(i + 1, { applid: name, jobname: name, eyu_cicsname: name }));
  }
  return null;
}

const SPECIAL_TYPES = new Set(['CICSCICSplex', 'CICSManagedRegion', 'CICSRegion']);

module.exports = { typeSpec, makeRecord, generateRecords, namedRecord, specialRecords, SPECIAL_TYPES };
