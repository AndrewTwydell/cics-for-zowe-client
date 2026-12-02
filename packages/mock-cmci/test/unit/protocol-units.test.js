'use strict';

const { parseCriteria, CriteriaError } = require('../../src/cmci/criteria');
const { parseCmciPath, parseQuery } = require('../../src/cmci/path');
const { applyOrderBy } = require('../../src/cmci/orderby');
const { escape } = require('../../src/cmci/xml');

const recs = [
  { program: 'PROG1', status: 'ENABLED' },
  { program: 'PROG2', status: 'ENABLED' },
  { program: 'PROG3', status: 'DISABLED' },
  { program: 'CEEMAIN', status: 'ENABLED' },
  { program: 'DFHAPP', status: 'ENABLED' },
];
const run = (criteria) => recs.filter(parseCriteria(criteria)).map((r) => r.program);

describe('parseCriteria', () => {
  test('exact, quoted and wildcard atoms', () => {
    expect(run('program=PROG1')).toEqual(['PROG1']);
    expect(run("program='PROG1'")).toEqual(['PROG1']);
    expect(run('program=PROG*')).toEqual(['PROG1', 'PROG2', 'PROG3']);
    expect(run('program=PROG+')).toEqual(['PROG1', 'PROG2', 'PROG3']);
    expect(run('program=P++G1')).toEqual(['PROG1']);
  });

  test('* anywhere but last never matches', () => {
    expect(run('program=PR*1')).toEqual([]);
  });

  test('AND / OR / parentheses', () => {
    expect(run("(program='PROG1') AND (status='ENABLED')")).toEqual(['PROG1']);
    expect(run('(program=PROG3) OR (program=PROG1)')).toEqual(['PROG1', 'PROG3']);
    expect(run('status=ENABLED AND (program=PROG1 OR program=PROG2)')).toEqual(['PROG1', 'PROG2']);
  });

  test('NOT negates a term or a group (the extension sends this on every request)', () => {
    expect(run('NOT (PROGRAM=PROG*)')).toEqual(['CEEMAIN', 'DFHAPP']);
    expect(run('NOT (PROGRAM=CEE* OR PROGRAM=DFH*)')).toEqual(['PROG1', 'PROG2', 'PROG3']);
    expect(run('(PROGRAM=PROG*) AND NOT (PROGRAM=PROG2)')).toEqual(['PROG1', 'PROG3']);
    expect(run('NOT PROGRAM=PROG1 AND status=DISABLED')).toEqual(['PROG3']);
  });

  test('syntax errors throw CriteriaError (never silently unfiltered)', () => {
    for (const bad of ['program', 'program=', '(program=PROG1', 'program=PROG1 XOR status=ENABLED', 'program=A)', '']) {
      expect(() => parseCriteria(bad)).toThrow(CriteriaError);
    }
  });

  test('values are trimmed on the record side', () => {
    expect(['PROG1   '].map((p) => ({ program: p })).filter(parseCriteria('program=PROG1'))).toHaveLength(1);
  });
});

describe('parseCmciPath', () => {
  test('type / context / scope / count', () => {
    expect(parseCmciPath('/CICSSystemManagement/CICSProgram/PLEX1/REG1')).toMatchObject({ type: 'CICSProgram', context: 'PLEX1', scope: 'REG1', count: null });
    expect(parseCmciPath('/CICSSystemManagement/CICSProgram/PLEX1//5')).toMatchObject({ context: 'PLEX1', scope: null, count: 5 });
    expect(parseCmciPath('/CICSSystemManagement/CICSProgram/PLEX1/REG1//-2')).toMatchObject({ scope: 'REG1', count: -2 });
  });

  test('context and scope are optional', () => {
    expect(parseCmciPath('/CICSSystemManagement/CICSCICSPlex/')).toMatchObject({ type: 'CICSCICSPlex', context: null, scope: null });
    expect(parseCmciPath('/CICSSystemManagement/CICSCICSPlex')).toMatchObject({ context: null });
    expect(parseCmciPath('/CICSSystemManagement/CICSManagedRegion/PLEX1/')).toMatchObject({ context: 'PLEX1', scope: null });
  });

  test('bad counts are NaN; non-CMCI paths are null', () => {
    expect(parseCmciPath('/CICSSystemManagement/CICSProgram/P//0').count).toBeNaN();
    expect(parseCmciPath('/CICSSystemManagement/CICSProgram/P//x').count).toBeNaN();
    expect(parseCmciPath('/zosmf/info')).toBeNull();
  });
});

describe('parseQuery', () => {
  test('bare flags, upper-cased names, literal + preserved, one decode', () => {
    expect(parseQuery('?summonly&NODISCARD&criteria=tranid%3DP%2B%2B9&orderby=a+b'))
      .toEqual({ SUMMONLY: true, NODISCARD: true, CRITERIA: 'tranid=P++9', ORDERBY: 'a+b' });
  });
  test('keepCase', () => {
    expect(parseQuery('?dslevel=X', true)).toEqual({ dslevel: 'X' });
  });
});

describe('applyOrderBy', () => {
  const rows = [{ n: '10', s: 'b' }, { n: '9', s: 'a' }, { n: '100', s: 'c' }];
  test('numeric and string, ascending and descending', () => {
    expect(applyOrderBy(rows, 'n').map((r) => r.n)).toEqual(['9', '10', '100']);
    expect(applyOrderBy(rows, 'S DESCENDING').map((r) => r.s)).toEqual(['c', 'b', 'a']);
    expect(rows.map((r) => r.n)).toEqual(['10', '9', '100']); // input untouched
  });
});

test('xml escape', () => {
  expect(escape('a&b<c>"d"')).toBe('a&amp;b&lt;c&gt;&quot;d&quot;');
});
