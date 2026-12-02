'use strict';

const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const Ajv = require('ajv');
const { mergeConfig, isObj } = require('./merge');
const resources = require('../../data/resources.json');
const schema = require('./schema.json');

const DEFAULTS = yaml.load(fs.readFileSync(path.join(__dirname, 'defaults.yaml'), 'utf8'));

const typeLookup = new Map(Object.keys(resources).map((k) => [k.toLowerCase(), k]));
const canonicalType = (name) => typeLookup.get(String(name).toLowerCase());

const validateSchema = new Ajv({ allErrors: true, strict: false }).compile(schema);

class ConfigError extends Error {
  constructor(errors, source) {
    super(`Invalid config${source ? ` (${source})` : ''}:\n${errors.map((e) => `  ${e.path || '/'}: ${e.message}`).join('\n')}`);
    this.name = 'ConfigError';
    this.errors = errors;
  }
}

/** Use canonical resource-type names and upper-case action names so layers merge cleanly. */
function canonicalizeLayer(layer) {
  const out = { ...layer };
  if (isObj(layer.resources)) {
    out.resources = {};
    for (const [k, v] of Object.entries(layer.resources)) {
      out.resources[k === 'defaults' ? k : canonicalType(k) || k] = v;
    }
  }
  if (isObj(layer.actions)) {
    out.actions = {};
    for (const [type, actions] of Object.entries(layer.actions)) {
      const upper = isObj(actions)
        ? Object.fromEntries(Object.entries(actions).map(([a, v]) => [a.toUpperCase(), v]))
        : actions;
      out.actions[canonicalType(type) || type] = upper;
    }
  }
  const canonRules = (rules) => (Array.isArray(rules) ? rules.map(canonicalizeRule) : rules);
  if (Array.isArray(layer.rules)) out.rules = canonRules(layer.rules);
  else if (isObj(layer.rules) && Array.isArray(layer.rules.replace)) out.rules = { replace: canonRules(layer.rules.replace) };
  return out;
}

function canonicalizeRule(rule) {
  if (!isObj(rule) || !isObj(rule.when)) return rule;
  const when = { ...rule.when };
  if (typeof when.resource === 'string') when.resource = canonicalType(when.resource) || when.resource;
  if (typeof when.action === 'string') when.action = when.action.toUpperCase();
  return { ...rule, when };
}

function semanticErrors(config) {
  const errors = [];
  for (const type of Object.keys(config.resources || {})) {
    if (type !== 'defaults' && !resources[type]) {
      errors.push({ path: `/resources/${type}`, message: 'unknown resource type' });
    }
  }
  for (const type of Object.keys(config.actions || {})) {
    if (!resources[type]) errors.push({ path: `/actions/${type}`, message: 'unknown resource type' });
  }
  (config.rules || []).forEach((rule, i) => {
    const r = rule && rule.when && rule.when.resource;
    if (r && !resources[r]) errors.push({ path: `/rules/${i}/when/resource`, message: `unknown resource type "${r}"` });
  });
  (config.routes || []).forEach((route, i) => {
    const w = route && route.when;
    for (const key of ['pathRegex', 'bodyRegex']) {
      if (w && w[key]) {
        try { new RegExp(w[key]); } catch (e) { errors.push({ path: `/routes/${i}/when/${key}`, message: e.message }); }
      }
    }
  });
  return errors;
}

function schemaErrors(config) {
  if (validateSchema(config)) return [];
  return validateSchema.errors.map((e) => {
    let p = e.instancePath;
    if (e.keyword === 'additionalProperties') p += `/${e.params.additionalProperty}`;
    return { path: p, message: e.message };
  });
}

/** Reject runtime-override features that only make sense in a config file. */
function overrideLayerErrors(layer) {
  if (!isObj(layer)) return [{ path: '/', message: 'must be a JSON object' }];
  const errors = [];
  const routes = Array.isArray(layer.routes) ? layer.routes : (layer.routes && layer.routes.replace) || [];
  if (Array.isArray(routes)) {
    routes.forEach((r, i) => {
      if (r && r.then && r.then.bodyFile !== undefined) {
        errors.push({ path: `/routes/${i}/then/bodyFile`, message: 'bodyFile is only allowed in the config file' });
      }
    });
  }
  return errors;
}

/**
 * defaults ⊕ each layer in order, validated. Throws ConfigError.
 * Layers must be plain objects (already parsed).
 */
function buildEffective(layers, source) {
  let effective = DEFAULTS;
  for (const layer of layers) {
    if (!isObj(layer)) throw new ConfigError([{ path: '/', message: 'must be an object' }], source);
    effective = mergeConfig(effective, canonicalizeLayer(layer));
  }
  const errors = [...schemaErrors(effective), ...semanticErrors(effective)];
  if (errors.length) throw new ConfigError(errors, source);
  return effective;
}

/** Read a YAML config file; route `bodyFile`s are read once, relative to the file. */
function loadConfigFile(file) {
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    throw new Error(`Cannot read config file "${file}": ${err.message}`);
  }
  let parsed;
  try {
    parsed = yaml.load(raw);
  } catch (err) {
    throw new Error(`Cannot parse config file "${file}": ${err.message}`);
  }
  if (parsed === undefined || parsed === null) parsed = {};
  if (!isObj(parsed)) throw new Error(`Config file "${file}" must contain a YAML mapping at the top level`);
  return inlineBodyFiles(parsed, path.dirname(path.resolve(file)));
}

function inlineBodyFiles(config, baseDir) {
  const list = Array.isArray(config.routes) ? config.routes : (config.routes && config.routes.replace);
  if (!Array.isArray(list)) return config;
  const routes = list.map((route) => {
    const file = route && route.then && route.then.bodyFile;
    if (typeof file !== 'string') return route;
    const full = path.resolve(baseDir, file);
    let body;
    try {
      body = fs.readFileSync(full, 'utf8');
    } catch (err) {
      throw new Error(`Cannot read bodyFile "${file}" (${full}): ${err.message}`);
    }
    const { bodyFile, ...then } = route.then;
    const headers = { ...(then.headers || {}) };
    const hasType = Object.keys(headers).some((h) => h.toLowerCase() === 'content-type');
    if (!hasType) headers['Content-Type'] = full.endsWith('.json') ? 'application/json' : 'text/plain';
    return { ...route, then: { ...then, body, headers } };
  });
  return { ...config, routes: Array.isArray(config.routes) ? routes : { replace: routes } };
}

module.exports = {
  ConfigError, DEFAULTS, buildEffective, loadConfigFile, overrideLayerErrors, canonicalType,
};
