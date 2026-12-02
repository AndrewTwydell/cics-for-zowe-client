'use strict';

const resources = require('../src/data/resources.json');
const { startServer, get, put, records, attr, token } = require('./helpers');

const base = '/CICSSystemManagement';
const stripToken = (body) => body.replace(/cachetoken="[^"]*"/g, '');

describe('zero config', () => {
  let ts;
  beforeAll(async () => { ts = await startServer({}); });
  afterAll(() => ts.close());
  beforeEach(() => ts.mock.reset());

  test('every type returns 10 uniform records, ENABLED/OPEN with newcopycnt 0', async () => {
    const { body } = await get(ts.port, `${base}/CICSProgram/PLEX1/REGION1`);
    expect(records(body)).toBe(10);
    expect(attr(body, 'program')).toEqual(Array.from({ length: 10 }, (_, i) => `PROG${i + 1}`));
    expect(new Set(attr(body, 'status'))).toEqual(new Set(['ENABLED']));
    expect(new Set(attr(body, 'newcopycnt'))).toEqual(new Set(['0']));
    expect(new Set(attr(body, 'eyu_cicsname'))).toEqual(new Set(['REGION1']));

    const files = await get(ts.port, `${base}/CICSLocalFile/PLEX1/REGION2`);
    expect(attr(files.body, 'file')[0]).toBe('LOCFILE1');
    expect(new Set(attr(files.body, 'openstatus'))).toEqual(new Set(['OPEN']));
  });

  test('programs link to libraries by index', async () => {
    const { body } = await get(ts.port, `${base}/CICSProgram/PLEX1/REGION1`);
    expect(attr(body, 'library').slice(0, 2)).toEqual(['LIB1', 'LIB2']);
    expect(attr(body, 'librarydsn')[0]).toBe('LIB1.LOADLIB');
  });

  test('JVM endpoints and bundle parts link to their parent by index', async () => {
    const ep = await get(ts.port, `${base}/CICSJVMEndpoint/PLEX1/REGION1?CRITERIA=(JVMSERVER%3D'JVMSERV6')&SUMMONLY&NODISCARD&OVERRIDEWARNINGCOUNT`);
    expect(ep.body).toContain('recordcount="1"');
    const jvm = await get(ts.port, `${base}/CICSJVMServer/PLEX1/REGION1?CRITERIA=(name%3DJVMSERV6)`);
    expect(attr(jvm.body, 'name')).toEqual(['JVMSERV6']);
    const part = await get(ts.port, `${base}/CICSBundlePart/PLEX1/REGION1?CRITERIA=(bundle%3DBUNDLE3)`);
    expect(records(part.body, 'cicsbundlepart')).toBe(1);
  });

  test('every one of the 301 types answers a GET with 10 records', async () => {
    for (const type of Object.keys(resources).filter((t) => !['CICSCICSplex', 'CICSManagedRegion', 'CICSRegion', 'CICSResultCache'].includes(t))) {
      const { body } = await get(ts.port, `${base}/${type}/PLEX1/REGION1?SUMMONLY`);
      if (!/recordcount="10"/.test(body)) throw new Error(`${type}: ${body}`);
    }
  });

  test('output is byte-identical across servers (apart from cache tokens)', async () => {
    const other = await startServer({});
    try {
      const paths = [
        `${base}/CICSProgram/PLEX1/REGION1`,
        `${base}/CICSLocalFile/PLEX2/REGION3?ORDERBY=file`,
        `${base}/CICSBundle/PLEX1`,
        `${base}/CICSRegion/`,
        `${base}/CICSCICSplex/?SUMMONLY&NODISCARD`,
      ];
      for (const p of paths) {
        const a = await get(ts.port, p);
        const b = await get(other.port, p);
        expect(stripToken(a.body)).toBe(stripToken(b.body));
      }
    } finally {
      await other.close();
    }
  });

  test('actions that a type declares work with no config', async () => {
    const one = `${base}/CICSProgram/PLEX1/REGION1?CRITERIA=(program%3DPROG1)`;
    await put(ts.port, one, '<request><action name="DISABLE"/></request>');
    await put(ts.port, one, '<request><action name="NEWCOPY"/></request>');
    const { body } = await get(ts.port, one);
    expect(attr(body, 'status')).toEqual(['DISABLED']);
    expect(attr(body, 'newcopycnt')).toEqual(['1']);
    // other regions are untouched
    const other = await get(ts.port, `${base}/CICSProgram/PLEX1/REGION2?CRITERIA=(program%3DPROG1)`);
    expect(attr(other.body, 'status')).toEqual(['ENABLED']);
  });

  test('every declared ENABLE/DISABLE/OPEN/CLOSE/NEWCOPY/PURGE has its effect on every type', async () => {
    const effects = {
      ENABLE: (r, f) => r[f.enable] === 'ENABLED',
      DISABLE: (r, f) => r[f.enable] === 'DISABLED',
      OPEN: (r) => r.openstatus === 'OPEN',
      CLOSE: (r) => r.openstatus === 'CLOSED',
      NEWCOPY: (r) => r.newcopycnt === '1',
    };
    let tried = 0;
    for (const [type, def] of Object.entries(resources)) {
      if (['CICSCICSplex', 'CICSManagedRegion', 'CICSRegion'].includes(type) || def.keyField === 'eyu_cicsname') continue;
      const names = new Set(def.fields.map((f) => f.name));
      const f = { enable: names.has('enablestatus') ? 'enablestatus' : 'status' };
      const first = attr((await get(ts.port, `${base}/${type}/PLEX1/REGION1`)).body, def.keyField)[0];
      const url = `${base}/${type}/PLEX1/REGION1?CRITERIA=(${def.keyField}%3D${first})`;
      for (const act of def.actions.filter((a) => [...Object.keys(effects), 'PURGE'].includes(a))) {
        if (act === 'ENABLE' || act === 'DISABLE') { if (!names.has(f.enable)) continue; }
        if ((act === 'OPEN' || act === 'CLOSE') && !names.has('openstatus')) continue;
        if (act === 'NEWCOPY' && !names.has('newcopycnt')) continue;
        ts.mock.reset();
        const r = await put(ts.port, url, `<request><action name="${act}"/></request>`);
        if (!r.body.includes('api_response1="1024"')) throw new Error(`${type} ${act}: ${r.body}`);
        const before = (await get(ts.port, `${base}/${type}/PLEX1/REGION1?SUMMONLY`)).body;
        if (act === 'PURGE') {
          if (!/recordcount="9"/.test(before)) throw new Error(`${type} PURGE did not remove: ${before}`);
        } else {
          const check = await get(ts.port, url);
          const rec = Object.fromEntries([...check.body.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
          if (!effects[act](rec, f)) throw new Error(`${type} ${act}: ${check.body}`);
        }
        tried++;
      }
    }
    expect(tried).toBeGreaterThan(50);
  });
});

describe('environment discovery and topology', () => {
  let ts;
  afterEach(() => ts.close());

  test('plex SM probe, cache fetch, then regions of a plex', async () => {
    ts = await startServer({ topology: { plexes: [{ name: 'MYPLEX1', regions: ['MYREG1', 'ERRORS'] }, { name: 'MYPLEX2', regions: [] }] } });
    const probe = await get(ts.port, `${base}/CICSCICSPlex/?SUMMONLY&NODISCARD`);
    expect(probe.body).toContain('api_response1="1024"');
    expect(probe.body).toContain('recordcount="2"');

    const cached = await get(ts.port, `${base}/CICSResultCache/${token(probe.body)}/1/250?NODISCARD`);
    expect(attr(cached.body, 'plexname')).toEqual(['MYPLEX1', 'MYPLEX2']);

    const close = await get(ts.port, `${base}/CICSResultCache/${token(probe.body)}?SUMMONLY`);
    expect(records(close.body, 'cicscicsplex')).toBe(0);
    const gone = await get(ts.port, `${base}/CICSResultCache/${token(probe.body)}/1/250?NODISCARD`);
    expect(gone.body).not.toContain('<cicscicsplex');

    const regions = await get(ts.port, `${base}/CICSManagedRegion/MYPLEX1/`);
    expect(attr(regions.body, 'cicsname')).toEqual(['MYREG1', 'ERRORS']);
  });

  test('context-less CICSRegion lists every region once; by applid returns one', async () => {
    ts = await startServer({});
    const all = await get(ts.port, `${base}/CICSRegion/`);
    expect(records(all.body, 'cicsregion')).toBe(5); // REGION1-5 shared by both plexes
    const one = await get(ts.port, `${base}/CICSRegion/REGION3`);
    expect(attr(one.body, 'applid')).toEqual(['REGION3']);
    const none = await get(ts.port, `${base}/CICSRegion/NOPE`);
    expect(records(none.body, 'cicsregion')).toBe(0);
  });

  test('an empty plex has no managed regions; unknown plex too', async () => {
    ts = await startServer({ topology: { plexes: [{ name: 'EMPTY' }] } });
    const r = await get(ts.port, `${base}/CICSManagedRegion/EMPTY/?SUMMONLY`);
    expect(r.body).toContain('api_response1="1026"');
    const u = await get(ts.port, `${base}/CICSManagedRegion/UNKNOWN/?SUMMONLY`);
    expect(u.body).toContain('api_response1="1026"');
  });

  test('plexes: [] means no CICSplex at all (NODATA)', async () => {
    ts = await startServer({ topology: { plexes: [] } });
    const r = await get(ts.port, `${base}/CICSCICSPlex/?SUMMONLY&NODISCARD`);
    expect(r.body).toContain('api_response1="1026"');
  });

  test('integer topology generates PLEXn/REGIONn', async () => {
    ts = await startServer({ topology: { plexes: 3, regionsPerPlex: 2 } });
    const plexes = await get(ts.port, `${base}/CICSCICSPlex/`);
    expect(attr(plexes.body, 'plexname')).toEqual(['PLEX1', 'PLEX2', 'PLEX3']);
    const regions = await get(ts.port, `${base}/CICSManagedRegion/PLEX3/`);
    expect(attr(regions.body, 'cicsname')).toEqual(['REGION1', 'REGION2']);
  });

  test('plex-only URL aggregates its regions and stays consistent with scoped requests', async () => {
    ts = await startServer({ topology: { plexes: [{ name: 'P', regions: ['A', 'B'] }] }, resources: { defaults: { count: 2 } } });
    const all = await get(ts.port, `${base}/CICSProgram/P`);
    expect(records(all.body)).toBe(4);
    await put(ts.port, `${base}/CICSProgram/P/A?CRITERIA=(program%3DPROG1)`, '<request><action name="DISABLE"/></request>');
    const after = await get(ts.port, `${base}/CICSProgram/P?CRITERIA=(status%3DDISABLED)`);
    expect(attr(after.body, 'eyu_cicsname')).toEqual(['A']);
  });
});
