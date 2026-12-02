'use strict';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => (v === undefined ? v : structuredClone(v));

/**
 * Merge a config layer over a base (spec §5.3). Returns a new object.
 *
 *   objects            deep merge, override wins
 *   null               deletes the key
 *   scalars / arrays   replace
 *   topology           replaced wholesale
 *   rules / routes     override entries are PREPENDED; { replace: [...] } drops the base entries
 *   resources.<t>.items  merged by name + in
 */
function mergeConfig(base, over) {
  return mergeObjects(base, over, []);
}

function mergeObjects(base, over, path) {
  const out = clone(base) || {};
  for (const key of Object.keys(over)) {
    const value = over[key];
    if (value === null) {
      delete out[key];
    } else {
      out[key] = mergeValue(out[key], value, [...path, key]);
    }
  }
  return out;
}

function mergeValue(base, over, path) {
  if (path.length === 1) {
    if (path[0] === 'topology') return clone(over);
    if (path[0] === 'rules' || path[0] === 'routes') return mergeList(base, over);
  }
  if (path.length === 3 && path[0] === 'resources' && path[2] === 'items') return mergeItems(base, over);
  if (isObj(base) && isObj(over)) return mergeObjects(base, over, path);
  return clone(over);
}

function mergeList(base, over) {
  if (isObj(over) && Array.isArray(over.replace)) return clone(over.replace);
  if (Array.isArray(over)) return [...clone(over), ...(Array.isArray(base) ? clone(base) : [])];
  return clone(over); // invalid shape: left for schema validation to report
}

const itemKey = (item) => `${item && item.name}\u0000${JSON.stringify((item && item.in) || null)}`;

function mergeItems(base, over) {
  if (!Array.isArray(base) || !Array.isArray(over)) return clone(over);
  const out = clone(base);
  for (const item of over) {
    const idx = out.findIndex((b) => itemKey(b) === itemKey(item));
    if (idx === -1) {
      out.push(clone(item));
    } else {
      out[idx] = { ...out[idx], ...clone(item), attributes: { ...out[idx].attributes, ...(item.attributes || {}) } };
    }
  }
  return out;
}

module.exports = { mergeConfig, isObj };
