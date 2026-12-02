'use strict';

const { startServer, request, get, records } = require('./helpers');
const { createClient } = require('../client');

const base = '/CICSSystemManagement';
const json = (port, method, path, body) =>
  request(port, method, path, body === undefined ? null : JSON.stringify(body), { 'Content-Type': 'application/json' })
    .then((r) => ({ ...r, json: r.body ? JSON.parse(r.body) : undefined }));
const programs = async (port) => records((await get(port, `${base}/CICSProgram/PLEX1/REGION1`)).body);

let ts;
beforeEach(async () => { ts = await startServer({ resources: { defaults: { count: 3 } } }); });
afterEach(() => ts.close());

describe('/__mock/config', () => {
  test('PUT replaces: baseline + exactly this override', async () => {
    expect(await programs(ts.port)).toBe(3);
    expect((await json(ts.port, 'PUT', '/__mock/config', { resources: { CICSProgram: { count: 0 } } })).json).toEqual({ ok: true });
    expect(await programs(ts.port)).toBe(0);
    await json(ts.port, 'PUT', '/__mock/config', { resources: { CICSProgram: { count: 7 } } });
    expect(await programs(ts.port)).toBe(7); // not layered on the previous override
    await json(ts.port, 'PUT', '/__mock/config', {});
    expect(await programs(ts.port)).toBe(3);
  });

  test('POST is an alias of PUT', async () => {
    await json(ts.port, 'POST', '/__mock/config', { resources: { CICSProgram: { count: 1 } } });
    expect(await programs(ts.port)).toBe(1);
  });

  test('PATCH layers on the current override', async () => {
    await json(ts.port, 'PATCH', '/__mock/config', { resources: { CICSProgram: { count: 1 } } });
    await json(ts.port, 'PATCH', '/__mock/config', { resources: { CICSLocalFile: { count: 2 } } });
    expect(await programs(ts.port)).toBe(1);
    expect(records((await get(ts.port, `${base}/CICSLocalFile/PLEX1/REGION1`)).body, 'cicslocalfile')).toBe(2);
  });

  test('configure discards mutated state and caches', async () => {
    const u = `${base}/CICSProgram/PLEX1/REGION1`;
    await request(ts.port, 'PUT', `${u}?CRITERIA=(program%3DPROG1)`, '<request><action name="PURGE"/></request>');
    const { body } = await get(ts.port, `${u}?SUMMONLY&NODISCARD`);
    const token = /cachetoken="([^"]+)"/.exec(body)[1];
    await json(ts.port, 'PUT', '/__mock/config', {});
    expect(await programs(ts.port)).toBe(3);
    expect((await get(ts.port, `${base}/CICSResultCache/${token}/1/10`)).body).toContain('CACHE_NOT_FOUND');
  });

  test('DELETE and POST /__mock/reset drop the override', async () => {
    await json(ts.port, 'PUT', '/__mock/config', { resources: { CICSProgram: { count: 0 } } });
    expect((await json(ts.port, 'DELETE', '/__mock/config')).json).toEqual({ ok: true });
    expect(await programs(ts.port)).toBe(3);
    await json(ts.port, 'PUT', '/__mock/config', { resources: { CICSProgram: { count: 0 } } });
    await json(ts.port, 'POST', '/__mock/reset');
    expect(await programs(ts.port)).toBe(3);
  });

  test('invalid config: 400 { errors: [{path, message}] } and state is unchanged', async () => {
    await json(ts.port, 'PUT', '/__mock/config', { resources: { CICSProgram: { count: 1 } } });
    const bad = await json(ts.port, 'PUT', '/__mock/config', { resources: { CICSNope: { count: 1 }, defaults: { count: 'x' } }, bogus: true });
    expect(bad.status).toBe(400);
    expect(bad.json.errors.map((e) => e.path).sort()).toEqual(['/bogus', '/resources/CICSNope', '/resources/defaults/count']);
    expect(bad.json.errors.every((e) => typeof e.message === 'string')).toBe(true);
    expect(await programs(ts.port)).toBe(1);
    expect((await json(ts.port, 'PATCH', '/__mock/config', { rules: [{ when: {} }] })).status).toBe(400);
    expect(await programs(ts.port)).toBe(1);
  });

  test('invalid JSON and bodyFile in an override are 400s', async () => {
    const bad = await request(ts.port, 'PUT', '/__mock/config', '{nope', { 'Content-Type': 'application/json' });
    expect(bad.status).toBe(400);
    expect(JSON.parse(bad.body).errors[0].message).toMatch(/Invalid JSON/);
    const file = await json(ts.port, 'PUT', '/__mock/config', { routes: [{ then: { bodyFile: 'x.json' } }] });
    expect(file.status).toBe(400);
    expect(file.json.errors[0].path).toBe('/routes/0/then/bodyFile');
  });

  test('GET returns the effective config', async () => {
    await json(ts.port, 'PUT', '/__mock/config', { resources: { CICSProgram: { count: 9 } } });
    const { json: eff } = await json(ts.port, 'GET', '/__mock/config');
    expect(eff.resources.CICSProgram.count).toBe(9);
    expect(eff.resources.defaults.count).toBe(3);
    expect(eff.topology).toEqual({ plexes: 2, regionsPerPlex: 5 });
  });

  test('unsupported methods are 405', async () => {
    expect((await json(ts.port, 'OPTIONS', '/__mock/config')).status).toBe(405);
    expect((await json(ts.port, 'GET', '/__mock/reset')).status).toBe(405);
  });
});

describe('health and legacy aliases', () => {
  test('GET /__mock/health', async () => {
    const r = await json(ts.port, 'GET', '/__mock/health');
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true });
  });

  test('POST /admin/setup and DELETE /admin/reset', async () => {
    await json(ts.port, 'POST', '/admin/setup', { resources: { CICSProgram: { count: 0 } } });
    expect(await programs(ts.port)).toBe(0);
    await json(ts.port, 'DELETE', '/admin/reset');
    expect(await programs(ts.port)).toBe(3);
  });
});

describe('createClient against a live server', () => {
  test('configure → 0 programs → reset', async () => {
    const mock = createClient(`http://localhost:${ts.port}`);
    expect(await mock.health()).toEqual({ ok: true });
    expect(await programs(ts.port)).toBe(3);
    await mock.configure({ resources: { CICSProgram: { count: 0 } } });
    expect(await programs(ts.port)).toBe(0);
    await mock.patch({ resources: { CICSProgram: { count: 2 } } });
    expect(await programs(ts.port)).toBe(2);
    expect((await mock.config()).resources.CICSProgram.count).toBe(2);
    await mock.reset();
    expect(await programs(ts.port)).toBe(3);
  });

  test('errors carry the server-reported path and message', async () => {
    const mock = createClient(`http://localhost:${ts.port}/`);
    await expect(mock.configure({ bogus: 1 })).rejects.toThrow(/PUT \/__mock\/config failed \(400\): \/bogus:/);
  });
});
