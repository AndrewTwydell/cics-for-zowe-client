'use strict';

const { ConfigError } = require('../engine/config/load');

const json = (status, obj) => ({ status, body: JSON.stringify(obj), headers: { 'Content-Type': 'application/json' }, delayMs: 0 });
const ok = () => json(200, { ok: true });

/**
 * Test control surface. `mock` is app.mock (configure / patch / reset / effective).
 *
 *   PUT|POST /__mock/config   replace the override (idempotent: baseline + exactly this)
 *   PATCH    /__mock/config   layer another override on top of the current one
 *   DELETE   /__mock/config   back to baseline          (also POST /__mock/reset)
 *   GET      /__mock/config   effective config
 *   GET      /__mock/health
 *
 * Legacy aliases: POST /admin/setup (= PUT config), DELETE /admin/reset.
 * Returns a response object, or null when the path is not an admin path.
 */
function handleAdmin(mock, { method, pathname, body }) {
  let route;
  if (pathname === '/__mock/config') route = 'config';
  else if (pathname === '/__mock/reset') route = 'reset';
  else if (pathname === '/__mock/health') route = 'health';
  else if (pathname === '/admin/setup') route = 'config';
  else if (pathname === '/admin/reset') route = 'reset';
  else return null;

  if (route === 'health') return method === 'GET' ? json(200, { ok: true }) : json(405, { error: 'Method not allowed' });

  if (route === 'reset') {
    if (method !== 'POST' && method !== 'DELETE') return json(405, { error: 'Method not allowed' });
    mock.reset();
    return ok();
  }

  switch (method) {
    case 'GET': return json(200, mock.effective);
    case 'DELETE': mock.reset(); return ok();
    case 'PUT':
    case 'POST':
    case 'PATCH': {
      let layer;
      try {
        layer = body && body.trim() ? JSON.parse(body) : {};
      } catch (err) {
        return json(400, { errors: [{ path: '/', message: `Invalid JSON: ${err.message}` }] });
      }
      try {
        if (method === 'PATCH') mock.patch(layer);
        else mock.configure(layer);
      } catch (err) {
        if (err instanceof ConfigError) return json(400, { errors: err.errors });
        throw err;
      }
      return ok();
    }
    default:
      return json(405, { error: 'Method not allowed' });
  }
}

module.exports = { handleAdmin };
