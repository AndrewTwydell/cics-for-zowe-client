'use strict';

const { parseQuery, decode } = require('../cmci/path');
const { globToRegExp } = require('../engine/rules');

function matcher(pattern, insensitive) {
  const re = globToRegExp(String(pattern), insensitive ? 'i' : '');
  return (s) => s !== undefined && s !== null && re.test(String(s));
}

function compileRoute(route) {
  const when = route.when || {};
  const then = route.then || {};
  const tests = [];

  if (when.method !== undefined) {
    const m = matcher(when.method, true);
    tests.push((req) => m(req.method));
  }
  if (when.path !== undefined) {
    const m = matcher(when.path);
    tests.push((req) => m(req.pathname));
  }
  if (when.pathRegex !== undefined) {
    const re = new RegExp(when.pathRegex);
    tests.push((req) => re.test(req.pathname));
  }
  for (const [k, v] of Object.entries(when.query || {})) {
    const m = matcher(v);
    tests.push((req) => m(req.query[k]));
  }
  for (const [k, v] of Object.entries(when.headers || {})) {
    const name = k.toLowerCase();
    const m = matcher(v, true);
    tests.push((req) => m(req.headers[name]));
  }
  if (when.body !== undefined) tests.push((req) => req.body.includes(when.body));
  if (when.bodyRegex !== undefined) {
    const re = new RegExp(when.bodyRegex);
    tests.push((req) => re.test(req.body));
  }
  return { then, tests, fired: 0 };
}

/** One reply from a route's `then`. */
function reply(then) {
  const headers = {};
  for (const [k, v] of Object.entries(then.headers || {})) headers[k] = String(v);
  const hasType = Object.keys(headers).some((h) => h.toLowerCase() === 'content-type');
  let body = then.body;
  if (body !== undefined && typeof body !== 'string') {
    body = JSON.stringify(body);
    if (!hasType) headers['Content-Type'] = 'application/json';
  } else if (!hasType) {
    headers['Content-Type'] = 'text/plain';
  }
  return { status: then.status || 200, headers, body: body ?? '', delayMs: then.delayMs || 0 };
}

/**
 * Freestyle non-CMCI endpoints: raw request → raw response, first match wins.
 * match({ method, pathname, search, headers, body }) → { status, headers, body, delayMs } | null
 */
function compileRoutes(routes) {
  const compiled = routes.map(compileRoute);
  return {
    size: compiled.length,
    match(req) {
      if (compiled.length === 0) return null;
      const ctx = { ...req, pathname: decode(req.pathname), query: parseQuery(req.search, true) };
      for (const route of compiled) {
        if (route.then.times !== undefined && route.fired >= route.then.times) continue;
        if (!route.tests.every((t) => t(ctx))) continue;
        route.fired++;
        return reply(route.then);
      }
      return null;
    },
  };
}

module.exports = { compileRoutes };
