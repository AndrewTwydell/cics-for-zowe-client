'use strict';

const { PREFIX } = require('../cmci/path');
const { handleCmci } = require('../cmci/handlers');
const { handleAdmin } = require('../admin/routes');
const xml = require('../cmci/xml');

const CHUNK_SIZE = 1024;

function readBody(req) {
  // The Zowe SDK sends PUT with no Content-Type / Content-Length, so read the
  // stream unconditionally rather than relying on a body parser.
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Write a { status, headers, body } response after `delayMs`, optionally throttled to bytesPerSec. */
function send(res, { status, headers, body }, delayMs = 0, bytesPerSec = 0) {
  const buf = Buffer.from(body, 'utf8');
  const write = () => {
    res.writeHead(status, { ...headers, 'Content-Length': buf.length });
    if (!bytesPerSec || buf.length === 0) {
      res.end(buf);
      return;
    }
    const msPerChunk = (CHUNK_SIZE / bytesPerSec) * 1000;
    let offset = 0;
    const next = () => {
      if (offset >= buf.length) {
        res.end();
        return;
      }
      res.write(buf.subarray(offset, offset + CHUNK_SIZE));
      offset += CHUNK_SIZE;
      setTimeout(next, msPerChunk);
    };
    next();
  };
  if (delayMs > 0) setTimeout(write, delayMs);
  else write();
}

/**
 * node:http request listener. Order: /__mock/* (and legacy /admin/*) →
 * custom routes → /CICSSystemManagement/*. `app.runtime` is the current
 * { config, store, routes }; it is swapped atomically on reconfiguration.
 */
function createListener(app, log) {
  return async (req, res) => {
    const started = Date.now();
    try {
      const body = await readBody(req);
      const qs = req.url.indexOf('?');
      const pathname = qs === -1 ? req.url : req.url.slice(0, qs);
      const search = qs === -1 ? '' : req.url.slice(qs);
      const rt = app.runtime;
      const { delayMs: latency = 0, bandwidthBytesPerSec: bandwidth = 0 } = rt.config.latency || {};

      let out = handleAdmin(app.mock, { method: req.method, pathname, body });
      if (out) {
        send(res, out);
      } else {
        const request = { method: req.method, pathname, search, headers: req.headers, body };
        out = rt.routes.match(request);
        if (!out && pathname.startsWith(PREFIX)) {
          const r = handleCmci(rt.store, request);
          out = { status: r.status, headers: { 'Content-Type': 'application/xml' }, body: r.body, delayMs: r.delayMs };
        }
        if (!out) {
          out = {
            status: 404,
            headers: { 'Content-Type': 'application/xml' },
            body: xml.errorResponse({ codes: { response: 1027, response1Alt: 'NOT_FOUND', response2: 0, response2Alt: '' } }),
            delayMs: 0,
          };
        }
        send(res, out, latency + (out.delayMs || 0), bandwidth);
      }
      if (log) log({ method: req.method, url: req.url, outcome: out, ms: Date.now() - started });
    } catch (err) {
      const message = `Internal mock error: ${err && err.stack ? err.stack : err}`;
      if (!res.headersSent) send(res, { status: 500, headers: { 'Content-Type': 'text/plain' }, body: message });
      if (log) log({ method: req.method, url: req.url, outcome: { status: 500, body: message }, ms: Date.now() - started });
    }
  };
}

module.exports = { createListener, send };
