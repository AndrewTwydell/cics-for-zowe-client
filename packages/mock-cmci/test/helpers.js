'use strict';

const http = require('node:http');
const { createApp } = require('../src/app');

/** Start an in-process mock on a free port. */
async function startServer(config = {}) {
  const server = createApp(config);
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  return {
    server,
    port,
    mock: server.mock,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); }),
  };
}

function request(port, method, path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const buf = body ? Buffer.from(body, 'utf8') : null;
    const req = http.request({
      hostname: 'localhost', port, path, method, agent: false,
      headers: { ...(buf ? { 'Content-Length': buf.length } : {}), ...headers },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    if (buf) req.write(buf);
    req.end();
  });
}

const get = (port, path, headers) => request(port, 'GET', path, null, headers);
const post = (port, path, body) => request(port, 'POST', path, body, { 'Content-Type': 'application/xml' });
const put = (port, path, body) => request(port, 'PUT', path, body, { 'Content-Type': 'application/xml' });
const del = (port, path) => request(port, 'DELETE', path);

const count = (body, re) => (body.match(re) || []).length;
const records = (body, element = 'cicsprogram') => count(body, new RegExp(`<${element}[ />]`, 'g'));
const attr = (body, name) => [...body.matchAll(new RegExp(`\\b${name}="([^"]*)"`, 'g'))].map((m) => m[1]);
const token = (body) => /cachetoken="([^"]+)"/.exec(body)[1];

const action = (name, params = {}) =>
  `<request><action name="${name}">${Object.entries(params).map(([k, v]) => `<parameter name="${k}" value="${v}"/>`).join('')}</action></request>`;

module.exports = { startServer, request, get, post, put, del, count, records, attr, token, action };
