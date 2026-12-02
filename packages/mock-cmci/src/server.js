'use strict';

const { parseArgs } = require('node:util');
const { loadConfigFile } = require('./engine/config/load');
const { createApp } = require('./app');

const USAGE = `Usage: node src/server.js [--port N] [--config file.yaml] [--debug]

  --port N         Port to listen on (0 = pick a free port). Default: config port, else 3000.
  --config FILE    YAML config (the baseline). Optional: with none, serves 2 plexes x 5 regions
                   x 10 records of every resource type.
  --debug          Also print every response body.
`;

function main() {
  let args;
  try {
    args = parseArgs({
      options: {
        port: { type: 'string' },
        config: { type: 'string' },
        debug: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    }).values;
  } catch (err) {
    console.error(`${err.message}\n\n${USAGE}`);
    process.exit(2);
  }
  if (args.help) {
    console.log(USAGE);
    return;
  }

  let port;
  if (args.port !== undefined) {
    port = Number(args.port);
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      console.error(`--port must be an integer between 0 and 65535, got "${args.port}"`);
      process.exit(2);
    }
  }

  let server;
  try {
    const fileConfig = args.config ? loadConfigFile(args.config) : {};
    server = createApp(fileConfig, { log: (entry) => logRequest(entry, args.debug) });
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  const listenPort = port !== undefined ? port : server.mock.effective.port;
  server.listen(listenPort, () => {
    console.log(`Fake CMCI server listening on port ${server.address().port}${args.config ? ` (config: ${args.config})` : ' (no config: defaults)'}`);
  });
}

function logRequest({ method, url, outcome, ms }, debug) {
  const body = outcome.body || '';
  const m = /api_response1="([^"]+)"/.exec(body);
  console.log(`${method} ${url}\n  → ${outcome.status}${m ? ` [api_response1=${m[1]}]` : ''} (${ms}ms)`);
  if (debug && body) console.log(`  response: ${body}`);
}

main();
