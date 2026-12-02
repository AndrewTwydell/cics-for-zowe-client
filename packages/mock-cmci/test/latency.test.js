'use strict';

const { startServer, get } = require('./helpers');

const url = '/CICSSystemManagement/CICSProgram/PLEX1/REGION1';
let ts;
afterEach(() => ts.close());

const timed = async (path) => {
  const t0 = Date.now();
  const r = await get(ts.port, path);
  return { ...r, ms: Date.now() - t0 };
};

test('no latency by default', async () => {
  ts = await startServer({});
  expect((await timed(url)).ms).toBeLessThan(100);
});

test('latency.delayMs delays every CMCI response', async () => {
  ts = await startServer({ latency: { delayMs: 150 } });
  const r = await timed(url);
  expect(r.ms).toBeGreaterThanOrEqual(130);
  expect(r.body).toContain('api_response1="1024"');
});

test('latency.delayMs delays custom routes too, but not /__mock/*', async () => {
  ts = await startServer({ latency: { delayMs: 150 }, routes: [{ when: { path: '/r' }, then: { body: 'x' } }] });
  expect((await timed('/r')).ms).toBeGreaterThanOrEqual(130);
  expect((await timed('/__mock/health')).ms).toBeLessThan(100);
});

test('a runtime override changes latency; reset restores it', async () => {
  ts = await startServer({});
  ts.mock.configure({ latency: { delayMs: 150 } });
  expect((await timed(url)).ms).toBeGreaterThanOrEqual(130);
  ts.mock.reset();
  expect((await timed(url)).ms).toBeLessThan(100);
});

test('bandwidth throttle: transfer time scales with body size', async () => {
  ts = await startServer({ resources: { defaults: { count: 10 } } });
  const size = (await get(ts.port, url)).body.length;
  expect(size).toBeGreaterThan(5000);

  const bytesPerSec = 20 * 1024;
  ts.mock.configure({ latency: { bandwidthBytesPerSec: bytesPerSec } });
  const r = await timed(url);
  const expectedMs = (size / bytesPerSec) * 1000;
  expect(r.body.length).toBe(size);
  expect(r.ms).toBeGreaterThanOrEqual(expectedMs * 0.5);
  expect(r.ms).toBeLessThan(expectedMs * 3 + 500);

  const small = await timed(`${url}?CRITERIA=(program%3DPROG1)`);
  expect(small.ms).toBeLessThan(r.ms);
});

test('bandwidth 0 is unlimited', async () => {
  ts = await startServer({ latency: { bandwidthBytesPerSec: 0 } });
  expect((await timed(url)).ms).toBeLessThan(100);
});
