'use strict';

const PASS = Object.freeze({ pass: true });

const CODE_NAMES = {
  1024: 'OK', 1026: 'NODATA', 1031: 'NOTPERMIT', 1034: 'NOTAVAILABLE', 1038: 'TABLEERROR', 1041: 'INVALIDATA',
  1294: 'SCOPE', 1299: 'CRITERIA', 1345: 'USRID', 1361: 'DATAERROR',
};

// CICS EXEC RESP values
const RESP_NAMES = {
  0: 'NORMAL', 1: 'ERROR', 12: 'FILENOTFOUND', 13: 'NOTFND', 16: 'INVREQ', 22: 'LENGERR', 26: 'ITEMERR',
  27: 'PGMIDERR', 28: 'TRANSIDERR', 70: 'NOTAUTH', 84: 'DISABLED',
};

/** Glob → RegExp. Supports *, ? and [set] / [!set]. Anchored. */
function globToRegExp(pattern, flags = '') {
  let src = '';
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '*') src += '.*';
    else if (c === '?') src += '.';
    else if (c === '[') {
      const end = pattern.indexOf(']', i + 2);
      if (end === -1) {
        src += '\\[';
      } else {
        let body = pattern.slice(i + 1, end).replace(/\\/g, '\\\\');
        if (body[0] === '!') body = `^${body.slice(1)}`;
        src += `[${body}]`;
        i = end;
      }
    } else src += c.replace(/[.+^${}()|\\\]]/g, '\\$&');
  }
  return new RegExp(`^${src}$`, flags);
}

const hasGlob = (p) => /[*?[]/.test(p);

/** Matcher: whole-string glob (case-insensitive when asked). */
const globMatcher = (pattern, insensitive) => {
  const re = globToRegExp(String(pattern), insensitive ? 'i' : '');
  return (s) => s !== null && s !== undefined && re.test(s);
};

/** `criteria`: substring unless the pattern uses glob characters. */
function criteriaMatcher(pattern) {
  if (!hasGlob(pattern)) return (s) => s !== null && s.includes(pattern);
  const re = globToRegExp(pattern);
  return (s) => s !== null && re.test(s);
}

function compileRule(rule, index) {
  const when = rule.when || {};
  const then = rule.then || {};
  const tests = [];
  const eq = (key, expected, ctxKey = key) => {
    if (expected !== undefined) tests.push((ctx) => ctx[ctxKey] === expected);
  };
  eq('op', when.op);
  eq('resource', when.resource);
  eq('action', when.action);
  if (when.plex !== undefined) { const m = globMatcher(when.plex); tests.push((ctx) => m(ctx.plex)); }
  if (when.region !== undefined) { const m = globMatcher(when.region); tests.push((ctx) => m(ctx.region)); }
  if (when.criteria !== undefined) { const m = criteriaMatcher(when.criteria); tests.push((ctx) => m(ctx.criteria)); }
  if (when.params) {
    for (const [k, v] of Object.entries(when.params)) {
      const key = k.toUpperCase();
      const m = globMatcher(v, true);
      tests.push((ctx) => m(ctx.params[key] ?? null));
    }
  }
  if (when.name !== undefined) {
    const m = globMatcher(when.name);
    tests.push((ctx) => ctx.names().some(m));
  }
  return { index, then, tests, fired: 0, op: when.op, resource: when.resource };
}

/**
 * Compile config.rules. Matching walks only the rules that can apply to the
 * request's (op, resource), memoised, so requests with no applicable rule cost
 * a Map lookup.
 */
function compileRules(rules) {
  const compiled = rules.map(compileRule);
  const buckets = new Map();
  const candidates = (op, resource) => {
    const key = `${op}|${resource}`;
    let list = buckets.get(key);
    if (!list) {
      list = compiled.filter((r) => (r.op === undefined || r.op === op) && (r.resource === undefined || r.resource === resource));
      buckets.set(key, list);
    }
    return list;
  };

  return {
    size: compiled.length,
    /**
     * ctx: { op, resource, action, params, plex, region, criteria, names() }.
     * Returns the first matching rule's `then` (PASS for an explicit no-error rule), or null.
     */
    match(ctx) {
      for (const rule of candidates(ctx.op, ctx.resource)) {
        if (rule.then.times !== undefined && rule.fired >= rule.then.times) continue;
        if (!rule.tests.every((t) => t(ctx))) continue;
        rule.fired++;
        return rule.then.pass ? PASS : rule.then;
      }
      return null;
    },
  };
}

/**
 * Interpret a matched rule's `then`:
 *   null              no effect (pass rule)
 *   { delayMs }       delay only
 *   { error, keep, status, delayMs, codes, feedback }
 */
function ruleEffect(then, actionName) {
  if (then === PASS) return null;
  const effect = { delayMs: then.delayMs || 0, status: then.http || 200 };
  if (!then.cmci && !then.http) return effect;
  const c = then.cmci || {};
  const response = c.response ?? 1027;
  const response2 = c.response2 ?? 0;
  effect.error = true;
  effect.keep = then.records === 'keep';
  effect.codes = {
    response,
    response1Alt: c.response1Alt ?? CODE_NAMES[response] ?? 'ERROR',
    response2,
    response2Alt: c.response2Alt ?? (response2 ? CODE_NAMES[response2] ?? '' : ''),
  };
  effect.feedback = {
    function: c.function,
    action: actionName,
    eibfn: c.eibfn,
    resp: c.resp,
    respAlt: c.respAlt ?? (c.resp !== undefined ? RESP_NAMES[c.resp] : undefined),
    resp2: c.resp2,
  };
  return effect;
}

module.exports = { compileRules, ruleEffect, globToRegExp, CODE_NAMES };
