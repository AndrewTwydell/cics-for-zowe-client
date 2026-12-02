#!/usr/bin/env node
'use strict';

/**
 * Benchmark against the performance budget (docs/rewrite-plan.md §4):
 * a 1000-region CICSManagedRegion and a 10k-record GET must each take < 100 ms.
 *
 *   pnpm bench
 */

const { createApp } = require('../src/app');
const { handleCmci } = require('../src/cmci/handlers');

const BUDGET_MS = 100;
const base = '/CICSSystemManagement';

function median(fn, runs = 7) {
  const times = [];
  for (let i = 0; i < runs; i++) {
    const t0 = process.hrtime.bigint();
    fn(i);
    times.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  times.sort((a, b) => a - b);
  return { median: times[Math.floor(runs / 2)], first: times[0] };
}

function makeStore(config) {
  return createApp(config).mock.store;
}

const cases = [
  {
    name: '1000-region CICSManagedRegion (cold, includes generation)',
    run: () => {
      const regions = Array.from({ length: 1000 }, (_, i) => `REG${i + 1}`);
      const store = makeStore({ topology: { plexes: [{ name: 'BIG', regions }] } });
      const r = handleCmci(store, { method: 'GET', pathname: `${base}/CICSManagedRegion/BIG/`, search: '' });
      if (!r.body.includes('recordcount="1000"')) throw new Error('wrong record count');
    },
  },
  {
    name: '10k-record GET (cold, includes generation)',
    run: () => {
      const store = makeStore({ resources: { CICSProgram: { count: 10000 } } });
      const r = handleCmci(store, { method: 'GET', pathname: `${base}/CICSProgram/PLEX1/REGION1`, search: '' });
      if (!r.body.includes('recordcount="10000"')) throw new Error('wrong record count');
    },
  },
  {
    name: '10k-record GET with CRITERIA + ORDERBY (warm)',
    setup: () => {
      const store = makeStore({ resources: { CICSProgram: { count: 10000 } } });
      handleCmci(store, { method: 'GET', pathname: `${base}/CICSProgram/PLEX1/REGION1`, search: '?SUMMONLY' });
      return store;
    },
    run: (store) => {
      const r = handleCmci(store, {
        method: 'GET',
        pathname: `${base}/CICSProgram/PLEX1/REGION1`,
        search: '?CRITERIA=(NOT%20(program%3DPROG1*))&ORDERBY=DESC(program)',
      });
      if (!r.body.includes('<cicsprogram')) throw new Error('no records');
    },
  },
  {
    name: '10k-record SUMMONLY+NODISCARD then cache page 1/250 (warm)',
    setup: () => {
      const store = makeStore({ resources: { CICSProgram: { count: 10000 } } });
      handleCmci(store, { method: 'GET', pathname: `${base}/CICSProgram/PLEX1/REGION1`, search: '?SUMMONLY' });
      return store;
    },
    run: (store) => {
      const s = handleCmci(store, { method: 'GET', pathname: `${base}/CICSProgram/PLEX1/REGION1`, search: '?SUMMONLY&NODISCARD' });
      const token = /cachetoken="([^"]+)"/.exec(s.body)[1];
      const p = handleCmci(store, { method: 'GET', pathname: `${base}/CICSResultCache/${token}/1/250`, search: '?NODISCARD' });
      if (!p.body.includes('displayed_recordcount="250"')) throw new Error('wrong page');
      handleCmci(store, { method: 'GET', pathname: `${base}/CICSResultCache/${token}`, search: '?SUMMONLY' });
    },
  },
];

let failed = false;
for (const c of cases) {
  const state = c.setup ? c.setup() : undefined;
  const { median: ms } = median(() => c.run(state));
  const ok = ms < BUDGET_MS;
  failed = failed || !ok;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${ms.toFixed(1).padStart(7)} ms  ${c.name}`);
}
console.log(`\nBudget: < ${BUDGET_MS} ms each (median of 7 runs).`);
process.exitCode = failed ? 1 : 0;
