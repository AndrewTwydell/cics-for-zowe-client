'use strict';

const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const { typeSpec } = require('./generator');

const ACTION_DEFAULTS = yaml.load(fs.readFileSync(path.join(__dirname, '../data/action-defaults.yaml'), 'utf8')) || {};

const REMOVING = new Set(['PURGE', 'FORCEPURGE', 'KILL', 'DISCARD']);

/** Effect of an action derivable from the type's own schema (spec §3.3). Undeclared actions have none. */
function deriveAction(type, action) {
  const spec = typeSpec(type);
  if (!spec.declaresAction(action)) return {};
  if (action === 'ENABLE' || action === 'DISABLE') {
    const field = spec.hasField('enablestatus') ? 'enablestatus' : spec.hasField('status') ? 'status' : null;
    return field ? { set: { [field]: action === 'ENABLE' ? 'ENABLED' : 'DISABLED' } } : {};
  }
  if ((action === 'OPEN' || action === 'CLOSE') && spec.hasField('openstatus')) {
    return { set: { openstatus: action === 'OPEN' ? 'OPEN' : 'CLOSED' } };
  }
  if ((action === 'NEWCOPY' || action === 'PHASEIN') && spec.hasField('newcopycnt')) {
    return { set: { newcopycnt: '+1' } };
  }
  if (REMOVING.has(action)) return { remove: true };
  return {};
}

function layer(into, from) {
  if (!from) return;
  if (from.set) into.set = { ...into.set, ...from.set };
  if (from.show) into.show = { ...into.show, ...from.show };
  if (from.remove !== undefined) into.remove = from.remove;
}

/**
 * schema-derived ⊕ data/action-defaults.yaml ⊕ config `actions`.
 * Returns { set, show, remove } (any may be undefined). Unknown actions have no effect.
 */
function resolveAction(config, type, action) {
  const spec = {};
  layer(spec, deriveAction(type, action));
  layer(spec, ACTION_DEFAULTS[type] && ACTION_DEFAULTS[type][action]);
  layer(spec, config.actions && config.actions[type] && config.actions[type][action]);
  return spec;
}

/** Apply { field: "+1" | "-1" | literal } to a record in place. */
function applyChanges(record, changes) {
  for (const field in changes) {
    const v = changes[field];
    if (v === '+1') record[field] = String((Number(record[field]) || 0) + 1);
    else if (v === '-1') record[field] = String((Number(record[field]) || 0) - 1);
    else record[field] = String(v);
  }
}

module.exports = { resolveAction, applyChanges };
