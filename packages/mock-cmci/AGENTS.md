# Cobol Complaints Department — Bob Context

## What this project is

A fake CMCI HTTP server that replaces Wiremock in E2E testing. It speaks the real CMCI protocol
(XML over HTTP), holds in-memory state per server instance, and works with **zero config**:
2 plexes × 5 regions × 10 uniform records of every one of the 301 CMCI resource types.
An optional YAML file is the baseline; tests send per-test JSON overrides to `/__mock/config` and reset.
Injected errors and partial responses go through one `rules:` engine; non-CMCI endpoints (`/zosmf/*`)
go through a freestyle `routes:` section. Multiple instances on separate ports give parallel isolation.

## Tech stack

- **Node.js ≥18, CommonJS**, plain `node:http` (no Express) — deps: ajv, fast-xml-parser, js-yaml
- **Tests** — jest (`pnpm test`); benchmark `pnpm bench`
- **Config** — YAML file via `--config` (optional) ⊕ JSON overrides over `/__mock/config`;
  validated by `src/engine/config/schema.json`

## Key file locations

| File | Purpose |
|------|---------|
| `src/server.js` | CLI — `node src/server.js [--port N] [--config file.yaml] [--debug]` |
| `src/app.js` | `createApp(fileConfig, {log})` → `http.Server` with `server.mock` = `{effective, store, configure, patch, reset}` |
| `src/http/router.js` | Request listener. Order: `/__mock/*` → custom routes → `/CICSSystemManagement/*`. Latency / bandwidth throttle |
| `src/http/customRoutes.js` | `routes:` matcher (method/path/query/headers/body → raw response) |
| `src/admin/routes.js` | `/__mock/config` (PUT/POST/PATCH/DELETE/GET), `/__mock/reset`, `/__mock/health`, legacy `/admin/setup` + `/admin/reset` |
| `src/cmci/` | **Protocol only**: `path.js`, `criteria.js` (AND/OR/NOT/parens/wildcards), `orderby.js`, `xml.js`, `resultCache.js`, `handlers.js` |
| `src/engine/` | **Behaviour only**: `topology.js`, `generator.js`, `actions.js`, `rules.js`, `store.js` |
| `src/engine/config/` | `schema.json`, `defaults.yaml`, `merge.js` (§5.3 merge table), `load.js` (`buildEffective`, `loadConfigFile`, `ConfigError`) |
| `src/data/resources.json` | 301 CMCI resource types from the live XSD (field names are **lowercase**) |
| `src/data/action-defaults.yaml` | Type-specific action behaviour beyond what the schema implies (Bundle DISABLE, JVM `DISABLING`) |
| `src/data/name-prefixes.yaml` | Generated key prefixes (`PROG`, `LIB`, `LOCFILE`, …) |
| `client/index.js` | `createClient(url)` → `configure / patch / reset / config / health` for tests |
| `scripts/introspect-xsd.js` | Regenerates `src/data/resources.json` from the live XSD |
| `scripts/import-wiremock.js` | One-off: Wiremock stubs → topology / named records / routes (delta vs generated defaults) |
| `scripts/bench.js` | Performance budget: 1000-region and 10k-record GET < 100 ms |
| `docs/rewrite-plan.md` | The design spec this implementation follows |
| `docs/project-log.md` | Full project history — what was researched, decided, built |
| `.bob/skills/cmci-api/SKILL.md` | Bob skill — auto-activates for CMCI work |

## Architecture

`createApp` builds an immutable **effective config** (defaults ⊕ file ⊕ overrides) and a runtime
`{config, store, routes}`. A config change builds a new runtime — that is what discards mutated state and caches.

- **`Store`** — lazily generated record sets keyed `(type, plex, region)` (plain arrays of `{field: "value"}`),
  the result cache (snapshot-on-store, 15-minute TTL), and the compiled rules.
- A plex-only URL aggregates the plex's regions' sets, so scoped and unscoped requests see the same state.
- `CICSCICSplex`, `CICSManagedRegion` and `CICSRegion` records come from the topology.
- Generated data is deterministic: key `<PREFIX><n>`, `ENABLED`/`OPEN`, numbers `"0"`, other enums = first XSD value,
  `eyu_cicsname` = URL scope. No randomness.

## Config structure (defaults in `src/engine/config/defaults.yaml`)

```yaml
port: 3000
latency: { delayMs: 0, bandwidthBytesPerSec: 0 }
topology: { plexes: 2, regionsPerPlex: 5 }       # or plexes: [{name, regions: [..]}]
resources:
  defaults: { count: 10 }
  CICSProgram:
    count: 3
    namePrefix: PROG
    fields: { language: LE370 }                  # on generated records
    items:                                       # named records; `in` scopes by plex/region
      - { name: MYPROG1, in: { region: MYREG1 }, attributes: { status: DISABLED } }
actions:
  CICSProgram: { NEWCOPY: { set: { newcopycnt: "+1" } } }    # set | show | remove
rules:                                           # first match wins; override rules are prepended
  - when: { op: action, resource: CICSProgram, action: DISABLE, region: ERRORS, name: "MYPROG[12]" }
    then: { cmci: { response: 1038, response2: 1361, resp: 16, resp2: 1 }, records: none, times: 1 }
routes:
  - when: { method: GET, path: /zosmf/info }
    then: { body: { zosmf_hostname: mock } }
```

Built-in actions (no config): `ENABLE`/`DISABLE` → `enablestatus` (or `status`), `OPEN`/`CLOSE` → `openstatus`,
`NEWCOPY`/`PHASEIN` → `newcopycnt` +1, `PURGE`/`FORCEPURGE`/`KILL`/`DISCARD` → record removed — each only on types that declare the action.
Other declared actions are accepted and change nothing.

Override merge (§5.3): objects deep-merge · `null` deletes · scalars/arrays replace · `topology` replaced wholesale ·
`rules`/`routes` prepended (`{replace: [...]}` drops baseline) · `items` merge by `name`+`in`.
`bodyFile` is allowed in the config file only.

## Test control API

`PUT|POST /__mock/config` (baseline + exactly this) · `PATCH` (layer) · `DELETE /__mock/config` / `POST /__mock/reset` ·
`GET /__mock/config` (effective) · `GET /__mock/health`. Invalid → `400 {errors:[{path,message}]}`, state unchanged.

## CMCI API conventions (critical — activate the `cmci-api` skill for full detail)

- **All field names are lowercase** (`enablestatus`, `newcopycnt`) — they come from the XSD
- **CMCI always returns HTTP 200**, even for errors — check `api_response1` in the XML body
- **Both context and scope are optional**: topology discovery omits context entirely; scope can always be omitted
- **No `?MAXCOUNT` or `?STARTINDEX`** — pagination uses `//N` path suffix + `CICSResultCache`
- **`NODISCARD` and `SUMMONLY` are bare flags** — no `=value`
- **`SUMMONLY` with 0 records returns `api_response1="1026"` (NODATA)**, not `"1"` (OK)
- **`CICSResultCache/{token}?SUMMONLY` returns the summary only and discards the cache** (the client's "close cache")
- **`CRITERIA` needs CMCI escape sequences**, not standard URL encoding (`%3D` not `=`); `NOT`, `AND`, `OR`, parentheses
  are supported; `*` is valid only as the last character of a value; invalid criteria → `1041 INVALIDATA / 1299 CRITERIA`
- Resource type names in the URL are **case-insensitive**; an unknown type is a 404 with CMCI error XML

## Environment discovery (activate `cmci-api` skill for full detail)

When the SDK connects with no plex/region configured it probes in sequence:
1. `GET /CICSSystemManagement/CICSCICSPlex/?SUMMONLY&NODISCARD` — detect plex SM (no context in URL)
2a. `GET /CICSSystemManagement/CICSResultCache/<token>/1/250` — fetch plex list (reads `plexname`)
2b. `GET /CICSSystemManagement/CICSRegion/` — fetch regions if no plexes (no context in URL)
3. `GET /CICSSystemManagement/CICSRegion/<applid>` — per-region detail
4. `GET /CICSSystemManagement/CICSManagedRegion/<plexName>/` — regions in a plex (lazy on expand)

## Not implemented

- Compound `CRITERIA` precedence: `AND`/`OR` are evaluated left to right with equal precedence (use parentheses)
- Per-session isolation (`X-Mock-Session`) — use one instance per port
- Stateful non-CMCI logic in `routes:` (one static reply per route; `times` for fail-then-succeed only)
- The ~370 definition/ops actions (`INSTALL`, `CSDCOPY`, …) accept and return OK with no state change
- Real-data E2E acceptance: no project config is shipped — the server runs on built-in defaults only;
  `scripts/import-wiremock.js` can generate one from Wiremock stubs if needed
