'use strict';

class CriteriaError extends Error {}

/**
 * Parse a (decoded) CRITERIA expression into a predicate over records.
 *
 *   expr → term ( ('AND' | 'OR') term )*      evaluated left to right
 *   term → 'NOT' term | '(' expr ')' | atom
 *   atom → FIELD '=' VALUE                    VALUE may be 'quoted'
 *
 * Wildcards in VALUE: "+" is any single character, "*" is any run of
 * characters and is only valid as the last character. An atom with an invalid
 * wildcard never matches. Syntax errors throw CriteriaError.
 */
function parseCriteria(str) {
  let pos = 0;

  const skipWs = () => {
    while (pos < str.length && /\s/.test(str[pos])) pos++;
  };

  function keyword(kw) {
    skipWs();
    const m = /^(AND|OR|NOT)(?=[\s(]|$)/i.exec(str.slice(pos, pos + 4));
    if (m && m[1].toUpperCase() === kw) {
      pos += kw.length;
      return true;
    }
    return false;
  }

  function char(ch) {
    skipWs();
    if (str[pos] === ch) {
      pos++;
      return true;
    }
    return false;
  }

  function parseExpr() {
    let left = parseTerm();
    for (;;) {
      if (keyword('AND')) {
        const l = left, r = parseTerm();
        left = (rec) => l(rec) && r(rec);
      } else if (keyword('OR')) {
        const l = left, r = parseTerm();
        left = (rec) => l(rec) || r(rec);
      } else {
        return left;
      }
    }
  }

  function parseTerm() {
    if (keyword('NOT')) {
      const inner = parseTerm();
      return (rec) => !inner(rec);
    }
    if (char('(')) {
      const inner = parseExpr();
      if (!char(')')) throw new CriteriaError('Expected closing )');
      return inner;
    }
    return parseAtom();
  }

  function parseAtom() {
    skipWs();
    const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:'([^']*)'|([^\s)]+))/.exec(str.slice(pos));
    if (!m) throw new CriteriaError(`Expected FIELD=VALUE at position ${pos}`);
    pos += m[0].length;
    return atomMatcher(m[1].toLowerCase(), m[2] !== undefined ? m[2] : m[3]);
  }

  const predicate = parseExpr();
  skipWs();
  if (pos < str.length) throw new CriteriaError(`Unexpected "${str.slice(pos)}" in CRITERIA`);
  return predicate;
}

function atomMatcher(field, pattern) {
  if (!pattern.includes('+') && !pattern.includes('*')) {
    return (rec) => (rec[field] || '').trim() === pattern;
  }
  const star = pattern.indexOf('*');
  if (star !== -1 && star !== pattern.length - 1) return () => false;
  const source = pattern
    .replace(/[.^${}()|[\]\\?]/g, '\\$&')
    .replace(/\+/g, '.')
    .replace(/\*/g, '.*');
  const re = new RegExp(`^${source}$`);
  return (rec) => re.test((rec[field] || '').trim());
}

module.exports = { parseCriteria, CriteriaError };
