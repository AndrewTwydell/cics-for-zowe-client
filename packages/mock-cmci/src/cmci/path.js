'use strict';

const PREFIX = '/CICSSystemManagement/';

function decode(s) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * Parse a CMCI request path.
 *
 *   /CICSSystemManagement/{type}[/{context}[/{scope}]][//{count}]
 *
 * Returns null when the path is not a CMCI path, otherwise
 * { type, context, scope, count, rest } where `rest` holds the raw segments
 * after the type (used for CICSResultCache, whose segments mean something else).
 * `count` is null when absent, NaN when present but invalid.
 */
function parseCmciPath(pathname) {
  if (!pathname.startsWith(PREFIX)) return null;
  const afterPrefix = pathname.slice(PREFIX.length);
  const slash = afterPrefix.indexOf('/');
  const type = decode(slash === -1 ? afterPrefix : afterPrefix.slice(0, slash));
  if (!type) return null;

  const rest = slash === -1 ? [] : afterPrefix.slice(slash + 1).split('/').map(decode);
  // rest = [context, scope?, '', count?]; the first empty segment after the
  // context marks the "//" that introduces the count.
  const context = rest[0] || null;
  let scope = null;
  let count = null;

  const emptyIdx = rest.indexOf('', 1);
  if (emptyIdx !== -1) {
    const scopeParts = rest.slice(1, emptyIdx);
    if (scopeParts.length > 0) scope = scopeParts.join('/');
    const countStr = rest[emptyIdx + 1];
    if (countStr !== undefined && countStr !== '') {
      count = parseInt(countStr, 10);
      if (Number.isNaN(count) || count === 0) count = NaN;
    }
  } else {
    const scopeParts = rest.slice(1);
    if (scopeParts.length > 0) scope = scopeParts.join('/');
  }

  return { type, context, scope, count, rest };
}

/**
 * Parse a raw query string into { NAME: value | true }.
 * Names are upper-cased unless `keepCase` (CMCI parameters are case-insensitive);
 * bare flags (SUMMONLY, NODISCARD) have the value true. A literal "+" is kept
 * as "+" because CMCI uses it as a CRITERIA wildcard.
 */
function parseQuery(search, keepCase = false) {
  const query = {};
  if (!search) return query;
  const name = (s) => (keepCase ? decode(s) : decode(s).toUpperCase());
  for (const part of search.replace(/^\?/, '').split('&')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq === -1) {
      query[name(part)] = true;
    } else {
      query[name(part.slice(0, eq))] = decode(part.slice(eq + 1));
    }
  }
  return query;
}

/** Decode the CMCI %XX escape sequences left in a CRITERIA/ORDERBY value. */
function decodeCmciEscapes(str) {
  return str
    .replace(/%28/gi, '(')
    .replace(/%29/gi, ')')
    .replace(/%26/gi, '&')
    .replace(/%2B/gi, '+')
    .replace(/%3D/gi, '=')
    .replace(/%3B/gi, ';')
    .replace(/%2C/gi, ',')
    .replace(/%27/gi, "'")
    .replace(/%25/gi, '%')
    .replace(/%20/gi, ' ');
}

module.exports = { PREFIX, parseCmciPath, parseQuery, decodeCmciEscapes, decode };
