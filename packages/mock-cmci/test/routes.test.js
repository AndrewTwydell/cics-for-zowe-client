'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { startServer, request, get, put, records } = require('./helpers');
const { loadConfigFile } = require('../src/engine/config/load');

let ts;
afterEach(() => ts.close());

const serve = async (routes, extra = {}) => { ts = await startServer({ routes, ...extra }); return ts; };

test('exact path, method default any, object body → JSON', async () => {
  await serve([{ when: { method: 'GET', path: '/zosmf/info' }, then: { body: { zosmf_hostname: 'mock', api_version: '1' } } }]);
  const r = await get(ts.port, '/zosmf/info');
  expect(r.status).toBe(200);
  expect(r.headers['content-type']).toBe('application/json');
  expect(JSON.parse(r.body)).toEqual({ zosmf_hostname: 'mock', api_version: '1' });
  expect((await request(ts.port, 'POST', '/zosmf/info')).status).toBe(404);
});

test('explicit status/headers; string body default content type is text/plain', async () => {
  await serve([
    { when: { path: '/a' }, then: { status: 201, headers: { 'Content-Type': 'text/json', 'X-Mock': 'y' }, body: '{"k":1}' } },
    { when: { path: '/b' }, then: { body: 'hello' } },
  ]);
  const a = await get(ts.port, '/a');
  expect(a.status).toBe(201);
  expect(a.headers['content-type']).toBe('text/json');
  expect(a.headers['x-mock']).toBe('y');
  const b = await get(ts.port, '/b');
  expect(b.headers['content-type']).toBe('text/plain');
  expect(b.body).toBe('hello');
});

test('path globs and pathRegex', async () => {
  await serve([
    { when: { path: '/g/*' }, then: { body: 'glob' } },
    { when: { pathRegex: '^/r/\\d+$' }, then: { body: 'regex' } },
  ]);
  expect((await get(ts.port, '/g/anything/deep')).body).toBe('glob');
  expect((await get(ts.port, '/r/42')).body).toBe('regex');
  expect((await get(ts.port, '/r/x')).status).toBe(404);
});

test('query values are decoded globs; all listed params must match', async () => {
  await serve([
    { when: { path: '/zosmf/restfiles/ds', query: { dslevel: '*MYLIBDS1*' } }, then: { body: 'specific' } },
    { when: { path: '/zosmf/restfiles/fs', query: { path: '/u/expauto/bundles/test_plugin_1.0.1*' } }, then: { body: 'uss' } },
    { when: { path: '/zosmf/restfiles/ds' }, then: { body: 'fallback' } },
  ]);
  expect((await get(ts.port, '/zosmf/restfiles/ds?dslevel=A.MYLIBDS1.B')).body).toBe('specific');
  expect((await get(ts.port, '/zosmf/restfiles/ds?dslevel=OTHER')).body).toBe('fallback');
  expect((await get(ts.port, '/zosmf/restfiles/ds')).body).toBe('fallback');
  expect((await get(ts.port, '/zosmf/restfiles/fs?path=%2Fu%2Fexpauto%2Fbundles%2Ftest_plugin_1.0.1%2Fx')).body).toBe('uss');
  expect((await get(ts.port, '/zosmf/restfiles/fs?path=%2Fother')).status).toBe(404);
});

test('headers are matched case-insensitively; body by substring and regex', async () => {
  await serve([
    { when: { method: 'POST', headers: { 'X-CSRF-ZOSMF-HEADER': '*' }, body: 'needle' }, then: { body: 'by-body' } },
    { when: { method: 'POST', bodyRegex: '^\\{"n":\\d+\\}$' }, then: { body: 'by-regex' } },
  ]);
  expect((await request(ts.port, 'POST', '/x', 'a needle b', { 'x-csrf-zosmf-header': 'true' })).body).toBe('by-body');
  expect((await request(ts.port, 'POST', '/x', 'a needle b')).status).toBe(404);
  expect((await request(ts.port, 'POST', '/x', '{"n":7}')).body).toBe('by-regex');
});

test('first match wins and `times` falls through to the next route', async () => {
  await serve([
    { when: { path: '/flaky' }, then: { status: 503, body: 'down', times: 2 } },
    { when: { path: '/flaky' }, then: { body: 'up' } },
  ]);
  const seen = [];
  for (let i = 0; i < 4; i++) seen.push((await get(ts.port, '/flaky')).body);
  expect(seen).toEqual(['down', 'down', 'up', 'up']);
});

test('routes run before CMCI and can override a CMCI URL', async () => {
  await serve([{ when: { path: '/CICSSystemManagement/CICSProgram/P/R' }, then: { status: 502, body: 'bad gateway' } }]);
  const r = await get(ts.port, '/CICSSystemManagement/CICSProgram/P/R');
  expect(r.status).toBe(502);
  expect(records((await get(ts.port, '/CICSSystemManagement/CICSProgram/P/R2')).body)).toBe(10);
});

test('unmatched non-CMCI path is a 404', async () => {
  await serve([]);
  expect((await get(ts.port, '/nothing/here')).status).toBe(404);
});

test('delayMs delays the route', async () => {
  await serve([{ when: { path: '/slow' }, then: { body: 'x', delayMs: 120 } }]);
  const t0 = Date.now();
  await get(ts.port, '/slow');
  expect(Date.now() - t0).toBeGreaterThanOrEqual(100);
});

test('runtime override can add a route (prepended); reset removes it', async () => {
  await serve([{ when: { path: '/base' }, then: { body: 'base' } }]);
  ts.mock.configure({ routes: [{ when: { path: '/extra' }, then: { body: 'extra' } }] });
  expect((await get(ts.port, '/extra')).body).toBe('extra');
  expect((await get(ts.port, '/base')).body).toBe('base');
  ts.mock.reset();
  expect((await get(ts.port, '/extra')).status).toBe(404);
});

test('bodyFile from a config file is served, relative to the file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mockroutes-'));
  try {
    fs.mkdirSync(path.join(dir, 'routes'));
    fs.writeFileSync(path.join(dir, 'routes', 'info.json'), '{"from":"file"}');
    fs.writeFileSync(path.join(dir, 'c.yaml'), 'routes:\n  - when: { path: /zosmf/info }\n    then: { bodyFile: routes/info.json }\n');
    ts = await startServer(loadConfigFile(path.join(dir, 'c.yaml')));
    const r = await get(ts.port, '/zosmf/info');
    expect(JSON.parse(r.body)).toEqual({ from: 'file' });
    expect(r.headers['content-type']).toBe('application/json');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CMCI and routes coexist on one server', async () => {
  await serve([{ when: { path: '/zosmf/info' }, then: { body: 'ok' } }]);
  expect((await put(ts.port, '/CICSSystemManagement/CICSProgram/P/R?CRITERIA=(program%3DNOSUCH)', '<request><action name="DISABLE"/></request>')).status).toBe(200);
  expect((await get(ts.port, '/zosmf/info')).body).toBe('ok');
});
