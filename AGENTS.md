# Agent guidance

## Repository structure

This is a monorepo. The primary packages are under `packages/`:

| Package | Path | Purpose |
|---|---|---|
| `vsce` | `packages/vsce` | VS Code extension |
| `sdk` | `packages/sdk` | CICS REST client SDK |
| `vsce-api` | `packages/vsce-api` | Extender API types |
| `cli` | `packages/cli` | Zowe CLI plug-in |

## Running commands

Always run package-level scripts via `pnpm run <script>` or `pnpm --filter <pkg> <script>` — do not invoke `jest`, `tsc`, `eslint`, or `webpack` directly. Each package has its own config files and the npm scripts wire them up correctly.

```sh
cd packages/vsce

pnpm run test:unit   # unit tests (uses unit.jest_config.ts)
pnpm run lint        # ESLint
pnpm run build       # webpack dev build + l10n export
```

To run all unit tests across the whole monorepo:

```sh
# from repo root
pnpm run test:unit
```

## Typecheck

`tsc --noEmit` is safe to run directly from a package directory when you need a quick type check without building:

```sh
cd packages/vsce
npx tsc --noEmit
```


## End-to-end tests

The E2E suite lives in `packages/vsce/__tests__/__e2e__/` and uses [ExTester](https://github.com/redhat-developer/vscode-extension-tester) (`vscode-extension-tester`) to drive a real VS Code desktop build. CMCI and z/OSMF responses come from the mock server in `packages/mock-cmci`, which tests configure per test through `support/mockClient.ts`.

```sh
cd packages/vsce

pnpm run test:e2e:setup   # one-off: build the vsix files, download VS Code and ChromeDriver, install Zowe Explorer and the CICS extension
pnpm run test:e2e:run     # run all tests (`cleanRun.js` resets `.extester/` first)
pnpm run test:e2e:dev     # run tests locally with hidden window (--hidden_window)
npx tsc --noEmit -p __tests__/__e2e__/tsconfig.json   # type check the suite
```

- To run one file, set `run.testFiles` in `__tests__/__e2e__/extester.config.json`, or use the ExTester Runner VS Code extension (configured in `.vscode/settings.json`).
- `MOCK_LOG=1` prints the mock server's request log; `MOCK_DEBUG=1` also prints response bodies.
- Failed tests save screenshots under `$TEST_RESOURCES/screenshots/` (default `$TMPDIR/test-resources`); extension host logs are in `$TEST_RESOURCES/settings/logs/`.
- A VS Code or ChromeDriver left over from an interrupted run makes the next run hang or fail oddly. Kill it first: `pkill -f extest-code; pkill -f chromedriver`.
- Do not run the suite from a shell that exits right afterwards (it takes about 14 minutes); run it in a real terminal or in the background.
