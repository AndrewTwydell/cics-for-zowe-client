'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { mergeConfig } = require('../src/engine/config/merge');
const {
  buildEffective, loadConfigFile, overrideLayerErrors, ConfigError, DEFAULTS,
} = require('../src/engine/config/load');

const paths = (fn) => {
  try { fn(); } catch (err) { return err.errors.map((e) => e.path); }
  throw new Error('expected ConfigError');
};

describe('merge semantics (spec §5.3)', () => {
  test('objects deep-merge, scalars replace', () => {
    const out = mergeConfig({ latency: { delayMs: 5, bandwidthBytesPerSec: 9 }, port: 1 }, { latency: { delayMs: 7 }, port: 2 });
    expect(out).toEqual({ latency: { delayMs: 7, bandwidthBytesPerSec: 9 }, port: 2 });
  });

  test('null deletes a key', () => {
    const out = mergeConfig({ resources: { CICSProgram: { count: 3 }, CICSLIBRARY: { count: 1 } } }, { resources: { CICSProgram: null } });
    expect(out.resources).toEqual({ CICSLIBRARY: { count: 1 } });
  });

  test('topology is replaced wholesale', () => {
    const out = mergeConfig({ topology: { plexes: 2, regionsPerPlex: 5 } }, { topology: { plexes: [{ name: 'A', regions: ['R'] }] } });
    expect(out.topology).toEqual({ plexes: [{ name: 'A', regions: ['R'] }] });
  });

  test('rules and routes: override entries are prepended', () => {
    const out = mergeConfig({ rules: [{ name: 'base' }], routes: [{ name: 'b' }] }, { rules: [{ name: 'o' }], routes: [{ name: 'p' }] });
    expect(out.rules.map((r) => r.name)).toEqual(['o', 'base']);
    expect(out.routes.map((r) => r.name)).toEqual(['p', 'b']);
  });

  test('{ replace: [...] } drops the base rules', () => {
    const out = mergeConfig({ rules: [{ name: 'base' }] }, { rules: { replace: [{ name: 'only' }] } });
    expect(out.rules).toEqual([{ name: 'only' }]);
  });

  test('items merge by name + in; attributes merge, others append', () => {
    const base = { resources: { CICSProgram: { items: [
      { name: 'A', attributes: { x: '1', y: '1' } },
      { name: 'A', in: { region: 'R1' }, attributes: { x: 'r1' } },
    ] } } };
    const over = { resources: { CICSProgram: { items: [
      { name: 'A', attributes: { y: '2' } },
      { name: 'A', in: { region: 'R1' }, attributes: { z: '3' } },
      { name: 'B' },
    ] } } };
    const items = mergeConfig(base, over).resources.CICSProgram.items;
    expect(items).toEqual([
      { name: 'A', attributes: { x: '1', y: '2' } },
      { name: 'A', in: { region: 'R1' }, attributes: { x: 'r1', z: '3' } },
      { name: 'B' },
    ]);
  });

  test('does not mutate its inputs', () => {
    const base = { rules: [{ name: 'a' }], resources: { defaults: { count: 1 } } };
    const copy = structuredClone(base);
    mergeConfig(base, { rules: [{ name: 'b' }], resources: { defaults: { count: 2 } } });
    expect(base).toEqual(copy);
  });
});

describe('buildEffective', () => {
  test('no layers = the built-in defaults', () => {
    const eff = buildEffective([]);
    expect(eff).toEqual(DEFAULTS);
    expect(eff.topology).toEqual({ plexes: 2, regionsPerPlex: 5 });
    expect(eff.resources.defaults.count).toBe(10);
  });

  test('later layers win', () => {
    const eff = buildEffective([{ resources: { defaults: { count: 2 } } }, { resources: { defaults: { count: 4 } } }]);
    expect(eff.resources.defaults.count).toBe(4);
  });

  test('resource and action names are canonicalised case-insensitively', () => {
    const eff = buildEffective([{
      resources: { cicsprogram: { count: 1 } },
      actions: { CICSPROGRAM: { newcopy: { set: { newcopycnt: '+1' } } } },
      rules: [{ when: { resource: 'cicsprogram', action: 'newcopy' }, then: { pass: true } }],
    }]);
    expect(eff.resources.CICSProgram.count).toBe(1);
    expect(eff.actions.CICSProgram.NEWCOPY).toBeDefined();
    expect(eff.rules[0].when).toEqual({ resource: 'CICSProgram', action: 'NEWCOPY' });
  });

  test('error paths: unknown top-level key', () => {
    expect(paths(() => buildEffective([{ bogus: 1 }]))).toEqual(['/bogus']);
  });

  test('error paths: wrong types and ranges', () => {
    expect(paths(() => buildEffective([{ latency: { delayMs: -1 } }]))).toEqual(['/latency/delayMs']);
    expect(paths(() => buildEffective([{ resources: { defaults: { count: 'x' } } }]))).toContain('/resources/defaults/count');
    expect(paths(() => buildEffective([{ port: 70000 }]))).toEqual(['/port']);
  });

  test('error paths: unknown resource type in resources, actions, and rules', () => {
    expect(paths(() => buildEffective([{ resources: { CICSNope: { count: 1 } } }]))).toEqual(['/resources/CICSNope']);
    expect(paths(() => buildEffective([{ actions: { CICSNope: {} } }]))).toEqual(['/actions/CICSNope']);
    expect(paths(() => buildEffective([{ rules: [{ when: { resource: 'CICSNope' }, then: {} }] }]))).toEqual(['/rules/0/when/resource']);
  });

  test('error paths: rule needs `then`; bad regex in a route', () => {
    expect(paths(() => buildEffective([{ rules: [{ when: {} }] }]))).toContain('/rules/0');
    expect(paths(() => buildEffective([{ routes: [{ when: { pathRegex: '(' }, then: {} }] }]))).toEqual(['/routes/0/when/pathRegex']);
  });

  test('collects every error, not just the first', () => {
    expect(paths(() => buildEffective([{ port: -1, bogus: 1 }])).sort()).toEqual(['/bogus', '/port']);
  });

  test('non-object layer', () => {
    expect(() => buildEffective([[]])).toThrow(ConfigError);
  });

  test('ConfigError message lists each path', () => {
    expect(() => buildEffective([{ bogus: 1 }], 'override')).toThrow(/override[\s\S]*\/bogus/);
  });
});

describe('overrideLayerErrors', () => {
  test('bodyFile is rejected in an override', () => {
    const errors = overrideLayerErrors({ routes: [{ then: { bodyFile: 'x.json' } }] });
    expect(errors).toEqual([{ path: '/routes/0/then/bodyFile', message: expect.stringContaining('config file') }]);
  });

  test('also inside { replace: [...] }', () => {
    expect(overrideLayerErrors({ routes: { replace: [{ then: { bodyFile: 'x' } }] } })).toHaveLength(1);
  });

  test('inline bodies and non-object layers', () => {
    expect(overrideLayerErrors({ routes: [{ then: { body: 'x' } }] })).toEqual([]);
    expect(overrideLayerErrors([])).toHaveLength(1);
  });
});

describe('loadConfigFile', () => {
  let dir;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockcfg-')); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (name, text) => { const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };

  test('parses YAML', () => {
    expect(loadConfigFile(write('c.yaml', 'port: 1234\nresources:\n  defaults: { count: 1 }\n'))).toEqual({
      port: 1234, resources: { defaults: { count: 1 } },
    });
  });

  test('empty file is an empty config', () => {
    expect(loadConfigFile(write('c.yaml', ''))).toEqual({});
  });

  test('missing file, bad YAML and non-mapping all fail with the file name', () => {
    expect(() => loadConfigFile(path.join(dir, 'nope.yaml'))).toThrow(/Cannot read config file/);
    expect(() => loadConfigFile(write('bad.yaml', 'a: [1'))).toThrow(/Cannot parse config file/);
    expect(() => loadConfigFile(write('list.yaml', '- 1\n'))).toThrow(/YAML mapping/);
  });

  test('bodyFile is inlined relative to the config file, with a content type by extension', () => {
    write('routes/info.json', '{"a":1}');
    write('routes/page.txt', 'hello');
    const cfg = loadConfigFile(write('c.yaml', [
      'routes:',
      '  - when: { path: /a }',
      '    then: { bodyFile: routes/info.json }',
      '  - when: { path: /b }',
      '    then: { bodyFile: routes/page.txt }',
      '  - when: { path: /c }',
      '    then: { bodyFile: routes/info.json, headers: { content-type: text/json } }',
    ].join('\n')));
    expect(cfg.routes[0].then).toEqual({ body: '{"a":1}', headers: { 'Content-Type': 'application/json' } });
    expect(cfg.routes[1].then.headers).toEqual({ 'Content-Type': 'text/plain' });
    expect(cfg.routes[2].then.headers).toEqual({ 'content-type': 'text/json' });
    expect(() => buildEffective([cfg])).not.toThrow();
  });

  test('unreadable bodyFile names the file', () => {
    const f = write('c.yaml', 'routes:\n  - when: { path: /a }\n    then: { bodyFile: missing.json }\n');
    expect(() => loadConfigFile(f)).toThrow(/Cannot read bodyFile "missing.json"/);
  });
});
