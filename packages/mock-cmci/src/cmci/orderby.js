'use strict';

/** Sort records by "FIELD", "FIELD ASCENDING" or "FIELD DESCENDING". Returns a new array. */
function applyOrderBy(records, expr) {
  const parts = expr.trim().split(/\s+/);
  const field = parts[0].toLowerCase();
  const desc = /^desc/i.test(parts[1] || '');

  return [...records].sort((a, b) => {
    const va = (a[field] || '').trim();
    const vb = (b[field] || '').trim();
    const na = Number(va);
    const nb = Number(vb);
    const cmp = va !== '' && vb !== '' && !Number.isNaN(na) && !Number.isNaN(nb)
      ? na - nb
      : va.localeCompare(vb);
    return desc ? -cmp : cmp;
  });
}

module.exports = { applyOrderBy };
