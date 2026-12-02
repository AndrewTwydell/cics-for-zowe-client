'use strict';

const http = require('node:http');
const { buildEffective, overrideLayerErrors, ConfigError } = require('./engine/config/load');
const { createStore } = require('./engine/store');
const { compileRoutes } = require('./http/customRoutes');
const { createListener } = require('./http/router');

function buildRuntime(config) {
  return { config, store: createStore(config), routes: compileRoutes(config.routes) };
}

/**
 * Create the mock server (not yet listening).
 *
 * @param {object} [fileConfig]  the baseline: parsed YAML config (see loadConfigFile)
 * @param {object} [options]
 * @param {(entry: {method, url, outcome, ms}) => void} [options.log]  per-request hook
 * @returns {http.Server} with `server.mock`:
 *   effective            current effective config
 *   configure(layer)     baseline ⊕ exactly this override   (PUT /__mock/config)
 *   patch(layer)         current override ⊕ this layer      (PATCH /__mock/config)
 *   reset()              back to baseline
 *   Each throws ConfigError (state unchanged) when the layer is invalid.
 */
function createApp(fileConfig = {}, options = {}) {
  const baseline = buildEffective([fileConfig], 'config');
  let overrides = [];

  const app = { runtime: buildRuntime(baseline) };

  function apply(next) {
    for (const layer of next) {
      const errors = overrideLayerErrors(layer);
      if (errors.length) throw new ConfigError(errors, 'override');
    }
    // Built before assignment: an invalid layer leaves the running state untouched.
    const effective = next.length === 0 ? baseline : buildEffective([fileConfig, ...next], 'override');
    app.runtime = buildRuntime(effective);
    overrides = next;
  }

  app.mock = {
    get effective() { return app.runtime.config; },
    get store() { return app.runtime.store; },
    configure: (layer) => apply([layer]),
    patch: (layer) => apply([...overrides, layer]),
    reset: () => apply([]),
  };

  const server = http.createServer(createListener(app, options.log));
  server.mock = app.mock;
  return server;
}

module.exports = { createApp };
