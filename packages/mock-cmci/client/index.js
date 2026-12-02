'use strict';

/**
 * Tiny helper for tests: control a running mock server over /__mock/*.
 * Plain fetch (Node >= 18), no dependencies.
 *
 *   const mock = createClient('http://localhost:3000');
 *   beforeAll(() => mock.configure({ resources: { CICSProgram: { count: 0 } } }));
 *   afterAll(() => mock.reset());
 */
function createClient(baseUrl = process.env.MOCK_CMCI_URL || 'http://localhost:3000') {
  const root = baseUrl.replace(/\/+$/, '');

  async function call(method, path, body) {
    const res = await fetch(`${root}${path}`, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    if (!res.ok) {
      const detail = json && json.errors ? json.errors.map((e) => `${e.path}: ${e.message}`).join('; ') : text;
      throw new Error(`${method} ${path} failed (${res.status}): ${detail}`);
    }
    return json;
  }

  return {
    /** Baseline + exactly this override (idempotent; resets mutated state and caches). */
    configure: (config) => call('PUT', '/__mock/config', config),
    /** Layer another override on top of the current one. */
    patch: (config) => call('PATCH', '/__mock/config', config),
    /** Back to the baseline config and a clean state. */
    reset: () => call('POST', '/__mock/reset'),
    /** The effective config the server is using. */
    config: () => call('GET', '/__mock/config'),
    health: () => call('GET', '/__mock/health'),
  };
}

module.exports = { createClient };
