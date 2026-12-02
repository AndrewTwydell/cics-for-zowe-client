# The Cobol Complaints Department

Repository for WatsonX challenge 2026 - Bob edition!

## Goals

- Understand how we can use public CMCI schema
- Bob understands CMCI API
- Replace E2E wiremock testing server with something that is simpler to configure ... without rewriting the tests
- Add capability for extended scenario testing - additional latency, 1000+ regions, etc

## Development style

We have three developers working on this concurrently - we will need to break down and split out the work.

## Architecture

- Plain `node:http` server speaking the CMCI protocol (XML), in-memory state, no persistence
- Zero config: 2 plexes × 5 regions × 10 uniform records of every one of the 301 CMCI resource types
- Optional YAML baseline, per-test JSON overrides over `/__mock/config`, one `rules:` engine for injected errors,
  a freestyle `routes:` section for non-CMCI endpoints (`/zosmf/*`)
- Layout: `src/cmci` (protocol), `src/engine` (behaviour), `src/http` + `src/admin` (transport), `client/` (test helper)

## Description - Understand how ew can use public CMCI schema

There is a CMCI schema provided with our returned XML. Let's introspect this and see how much it can help us to spec up responses - does it contain enough information?

## Description - Bob understands CMCI API

Bob struggles with the nuance of the CMCI API - summonly, nodiscard, requesting a subset of records etc. It would be good to build up a skill that helps make Bob's understanding more reliable.

## Description - Replace E2E wiremock testing server

Aiming for a low-config way to specify a fake CMCI server. So for instance if you ask for Regions, you are offered 10 (a configurable number) of regions back. They'll have automatically populated data.

If you ask for Programs within a Region, you'll get back 20 (a configurable number) of Programs.

So we have a basic set of resources that will get returned by default.

Next we layer on some smarts - we can configure that actions run on a resource will alter the resource. So a new copy or a phase in on a program will increment newcopycnt. A disable on a resource will change the enabled status of the resource to disabled, an enable action will set the status to enabled. Some of these (e.g. enable/disable) would apply to every resource, some to a specific set of resources or a specific resource.

We then cover some error or specific response scenarios - we're able to configure a specific region or resource name will return an error response (either HTTP error or CMCI error). Or another specific response.

Finally we'd be able to control some overall parameters e.g. a delay or slowness on HTTP response.

---

## Getting Started

```bash
pnpm install
node src/server.js                                  # zero config, port 3000
node src/server.js --port 8080 --config my-config.yaml   # optional YAML baseline
```

| Flag | Default | Description |
|------|---------|-------------|
| `--port` | config `port`, else `3000` | TCP port (`0` = pick a free one; the chosen port is printed) |
| `--config` | none | YAML baseline. Optional. |
| `--debug` | off | Also print every response body |

With no config the server answers every CMCI request: `GET /CICSSystemManagement/CICSProgram/PLEX1/REGION1`
returns `PROG1`…`PROG10`, all `ENABLED`, and the output is identical on every run. Actions persist
(`DISABLE`, `ENABLE`, `OPEN`, `CLOSE`, `NEWCOPY`, `PURGE`, … are derived from each type's own schema),
`CRITERIA` (AND / OR / NOT / parentheses / wildcards), `ORDERBY`, `//N` counts, `SUMMONLY`, `NODISCARD`
and `CICSResultCache` paging work as in real CMCI.

### Configuration

Layers, lowest to highest: built-in defaults → your YAML file → a runtime override posted to `/__mock/config`.

```yaml
topology:
  plexes: [{ name: MYPLEX1, regions: [MYREG1, ERRORS] }]   # or: plexes: 2 + regionsPerPlex: 5
resources:
  defaults: { count: 0 }                    # records generated per type per region (default 10)
  CICSProgram:
    items:                                  # named records; only list what differs from the defaults
      - { name: MYPROG1, in: { region: MYREG1 }, attributes: { status: DISABLED } }
actions:
  CICSProgram: { NEWCOPY: { set: { newcopycnt: "+1" } } }   # set / show / remove
rules:                                      # injected errors and partial responses, first match wins
  - when: { op: action, resource: CICSProgram, action: DISABLE, region: ERRORS, name: "MYPROG[12]" }
    then: { cmci: { response: 1038, response2: 1361, resp: 16, resp2: 1 } }
routes:                                     # raw HTTP endpoints, checked before CMCI
  - when: { method: GET, path: /zosmf/info }
    then: { body: { zosmf_hostname: mock } }
latency: { delayMs: 0, bandwidthBytesPerSec: 0 }
```

- [`src/engine/config/defaults.yaml`](src/engine/config/defaults.yaml) — the built-in defaults.
- [`src/engine/config/schema.json`](src/engine/config/schema.json) — the JSON Schema for the YAML file **and** for the runtime override.

### Test control: `/__mock/*`

| Request | Effect |
|---------|--------|
| `PUT` (or `POST`) `/__mock/config` | Baseline + exactly this JSON override. Idempotent; drops mutated state and caches. |
| `PATCH /__mock/config` | Layer another override on the current one. |
| `DELETE /__mock/config`, `POST /__mock/reset` | Back to the baseline. |
| `GET /__mock/config` | The effective config. |
| `GET /__mock/health` | Readiness. |

Overrides merge as follows: objects deep-merge, `null` deletes a key, scalars and arrays replace, `topology` is
replaced wholesale, `rules`/`routes` entries are **prepended** (`{ replace: [...] }` drops the baseline ones),
`items` merge by `name` + `in`. An invalid override is rejected with `400 { "errors": [{ "path", "message" }] }`
and leaves the running state untouched. (`POST /admin/setup` and `DELETE /admin/reset` remain as aliases.)

```js
const { createClient } = require('./client');
const mock = createClient('http://localhost:3000');
beforeAll(() => mock.configure({ resources: { CICSProgram: { count: 0 } } }));
afterAll(() => mock.reset());
```

### Parallel tests

Serial tests share an instance (`configure` / `reset`). Parallel suites run one instance per port, either
`node src/server.js --port 3001 &` or in-process: `createApp(config)` from [`src/app.js`](src/app.js) returns an
`http.Server`; `server.mock` has `configure` / `patch` / `reset`.

### Development

```bash
pnpm test        # jest
pnpm bench       # 1000-region + 10k-record budgets (< 100 ms each)
node scripts/import-wiremock.js <wiremock-dir> --out my-config.yaml   # one-off: Wiremock stubs → config
```

Design and decisions: [`docs/rewrite-plan.md`](docs/rewrite-plan.md), history: [`docs/project-log.md`](docs/project-log.md).

---
