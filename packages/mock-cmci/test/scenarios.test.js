'use strict';

const { startServer, get, put, del, records, attr, token, action } = require('./helpers');

const base = '/CICSSystemManagement';
const P = 'MYPLEX1';

// A small E2E-style baseline: named records only, in two regions.
const config = {
  topology: { plexes: [{ name: P, regions: ['MYREG1', 'ERRORS'] }] },
  resources: {
    defaults: { count: 0 },
    CICSProgram: { items: [
      { name: 'MYPROG1', in: { region: 'MYREG1' }, attributes: { library: 'MYLIB1' } },
      { name: 'MYPROG2', in: { region: 'MYREG1' } },
      { name: 'MYPROG3', in: { region: 'MYREG1' } },
      { name: 'MYPROG4', in: { region: 'MYREG1' } },
      { name: 'MYPROG1', in: { region: 'ERRORS' } },
      { name: 'MYPROG2', in: { region: 'ERRORS' } },
    ] },
    CICSLIBRARY: { items: [{ name: 'DFHRPL', in: { region: 'MYREG1' } }, { name: 'MYLIB1', in: { region: 'MYREG1' } }] },
    CICSBundle: { items: [{ name: 'MYBUNDLE1', in: { region: 'MYREG1' }, attributes: { enabledcount: '1' } }] },
    CICSBundlePart: { items: [{ name: 'MYPART1', in: { region: 'MYREG1' }, attributes: { bundle: 'MYBUNDLE1' } }] },
    CICSJVMServer: { items: [{ name: 'MYJVM1', in: { region: 'MYREG1' } }, { name: 'MYJVM2', in: { region: 'MYREG1' } }] },
    CICSJVMEndpoint: { items: [{ name: 'MYJVMEP1', in: { region: 'MYREG1' } }] },
    CICSLocalFile: { items: [{ name: 'LOCFILE1', in: { region: 'MYREG1' } }] },
    CICSTask: { items: [{ name: 'TASK1', in: { region: 'MYREG1' }, attributes: { tranid: 'CEMT' } }] },
  },
};

let ts;
beforeAll(async () => { ts = await startServer(config); });
afterAll(() => ts.close());
beforeEach(() => ts.mock.reset());

const url = (type, region, key, name) => `${base}/${type}/${P}/${region}${key ? `?CRITERIA=(${key}%3D${name})` : ''}`;
const read = async (type, region, key, name) => (await get(ts.port, url(type, region, key, name))).body;

describe('scenario flows: state transitions', () => {
  test.each([
    ['CICSProgram', 'program', 'MYPROG1', 'status', 'DISABLE', 'DISABLED', 'ENABLE', 'ENABLED'],
    ['CICSLIBRARY', 'name', 'DFHRPL', 'enablestatus', 'DISABLE', 'DISABLED', 'ENABLE', 'ENABLED'],
    ['CICSBundle', 'name', 'MYBUNDLE1', 'enablestatus', 'DISABLE', 'DISABLED', 'ENABLE', 'ENABLED'],
    ['CICSJVMEndpoint', 'jvmendpoint', 'MYJVMEP1', 'enablestatus', 'DISABLE', 'DISABLED', 'ENABLE', 'ENABLED'],
    ['CICSLocalFile', 'file', 'LOCFILE1', 'enablestatus', 'DISABLE', 'DISABLED', 'ENABLE', 'ENABLED'],
    ['CICSLocalFile', 'file', 'LOCFILE1', 'openstatus', 'CLOSE', 'CLOSED', 'OPEN', 'OPEN'],
  ])('%s %s %s: %s %s→%s then %s→%s', async (type, key, name, field, down, downValue, up, upValue) => {
    const keyField = require('../src/data/resources.json')[type].keyField;
    expect(keyField).toBe(key);
    expect(attr(await read(type, 'MYREG1', key, name), field)).toEqual([upValue]);

    const r = await put(ts.port, url(type, 'MYREG1', key, name), action(down));
    expect(r.body).toContain('api_response1="1024"');
    expect(attr(await read(type, 'MYREG1', key, name), field)).toEqual([downValue]);

    await put(ts.port, url(type, 'MYREG1', key, name), action(up));
    expect(attr(await read(type, 'MYREG1', key, name), field)).toEqual([upValue]);
  });

  test('Bundle DISABLE also zeroes enabledcount', async () => {
    await put(ts.port, url('CICSBundle', 'MYREG1', 'name', 'MYBUNDLE1'), action('DISABLE'));
    expect(attr(await read('CICSBundle', 'MYREG1', 'name', 'MYBUNDLE1'), 'enabledcount')).toEqual(['0']);
  });

  test('NEWCOPY increments newcopycnt each time', async () => {
    const u = url('CICSProgram', 'MYREG1', 'program', 'MYPROG1');
    expect(attr(await read('CICSProgram', 'MYREG1', 'program', 'MYPROG1'), 'newcopycnt')).toEqual(['0']);
    await put(ts.port, u, action('NEWCOPY'));
    expect(attr(await read('CICSProgram', 'MYREG1', 'program', 'MYPROG1'), 'newcopycnt')).toEqual(['1']);
    await put(ts.port, u, action('NEWCOPY'));
    expect(attr(await read('CICSProgram', 'MYREG1', 'program', 'MYPROG1'), 'newcopycnt')).toEqual(['2']);
  });

  test('PURGE removes the task: recordcount 1 → 0', async () => {
    const u = url('CICSTask', 'MYREG1', 'task', 'TASK1');
    expect((await get(ts.port, `${u}&SUMMONLY`)).body).toContain('recordcount="1"');
    const r = await put(ts.port, u, action('PURGE'));
    expect(r.body).toContain('api_response1="1024"');
    expect((await get(ts.port, `${u}&SUMMONLY`)).body).toContain('api_response1="1026"');
  });

  test('JVM server DISABLE responds DISABLING, the next GET shows DISABLED', async () => {
    const u = url('CICSJVMServer', 'MYREG1', 'name', 'MYJVM1');
    const r = await put(ts.port, u, action('DISABLE'));
    expect(attr(r.body, 'enablestatus')).toEqual(['DISABLING']);
    expect(attr(await read('CICSJVMServer', 'MYREG1', 'name', 'MYJVM1'), 'enablestatus')).toEqual(['DISABLED']);
  });

  test('actions affect only the targeted region and record', async () => {
    await put(ts.port, url('CICSProgram', 'MYREG1', 'program', 'MYPROG1'), action('DISABLE'));
    expect(attr(await read('CICSProgram', 'ERRORS', 'program', 'MYPROG1'), 'status')).toEqual(['ENABLED']);
    expect(attr(await read('CICSProgram', 'MYREG1', 'program', 'MYPROG2'), 'status')).toEqual(['ENABLED']);
  });

  test('mutated state is dropped by reset', async () => {
    await put(ts.port, url('CICSProgram', 'MYREG1', 'program', 'MYPROG1'), action('DISABLE'));
    ts.mock.reset();
    expect(attr(await read('CICSProgram', 'MYREG1', 'program', 'MYPROG1'), 'status')).toEqual(['ENABLED']);
  });
});

describe('scenario flows: read-only navigation', () => {
  test('region inspect: the managed region list and one region by applid', async () => {
    const regions = await get(ts.port, `${base}/CICSManagedRegion/${P}/`);
    expect(attr(regions.body, 'cicsname')).toEqual(['MYREG1', 'ERRORS']);
    expect(attr((await get(ts.port, `${base}/CICSRegion/ERRORS`)).body, 'applid')).toEqual(['ERRORS']);
  });

  test('the extension request chain: SUMMONLY+NODISCARD, page fetch, cache close', async () => {
    const crit = '(NOT%20(program%3DCEE*%20OR%20program%3DDFH*))';
    const summary = await get(ts.port, `${base}/CICSProgram/${P}/MYREG1?CRITERIA=${crit}&SUMMONLY&NODISCARD&OVERRIDEWARNINGCOUNT`);
    expect(summary.body).toContain('recordcount="4"');
    const page = await get(ts.port, `${base}/CICSResultCache/${token(summary.body)}/1/250?NODISCARD`);
    expect(attr(page.body, 'program')).toEqual(['MYPROG1', 'MYPROG2', 'MYPROG3', 'MYPROG4']);
    const close = await get(ts.port, `${base}/CICSResultCache/${token(summary.body)}?SUMMONLY`);
    expect(close.body).not.toContain('<cicsprogram');
    expect((await get(ts.port, `${base}/CICSResultCache/${token(summary.body)}/1/250?NODISCARD`)).body).not.toContain('<cicsprogram');
  });

  test('NOT (program=PROG*) excludes matches', async () => {
    const r = await get(ts.port, `${base}/CICSProgram/${P}/MYREG1?CRITERIA=(NOT%20(program%3DMYPROG*))`);
    expect(records(r.body)).toBe(0);
  });

  test('bundle → bundle parts and library → programs by cross-reference', async () => {
    const parts = await get(ts.port, `${base}/CICSBundlePart/${P}/MYREG1?CRITERIA=(bundle%3DMYBUNDLE1)`);
    expect(attr(parts.body, 'bundlepart')).toEqual(['MYPART1']);
    const progs = await get(ts.port, `${base}/CICSProgram/${P}/MYREG1?CRITERIA=(library%3DMYLIB1)`);
    expect(attr(progs.body, 'program')).toEqual(['MYPROG1']);
  });

  test('DELETE removes the targeted records', async () => {
    const u = url('CICSProgram', 'MYREG1', 'program', 'MYPROG4');
    await del(ts.port, u);
    expect(records(await read('CICSProgram', 'MYREG1'))).toBe(3);
  });
});

describe('named items', () => {
  test('exact counts come from config: defaults.count 0, items only', async () => {
    expect(records(await read('CICSProgram', 'MYREG1'))).toBe(4);
    expect(records(await read('CICSProgram', 'ERRORS'))).toBe(2);
    expect(records(await read('CICSLocalTransaction', 'MYREG1'))).toBe(0);
  });

  test('`in` scopes by region and plex; omitted = every region', async () => {
    ts.mock.configure({ resources: { CICSBundle: { items: [
      { name: 'EVERYWHERE' },
      { name: 'ONLYERR', in: { region: 'ERRORS' } },
      { name: 'OTHERPLEX', in: { plex: 'NOPE' } },
    ] } } });
    expect(attr(await read('CICSBundle', 'MYREG1'), 'name').sort()).toEqual(['EVERYWHERE', 'MYBUNDLE1']);
    expect(attr(await read('CICSBundle', 'ERRORS'), 'name').sort()).toEqual(['EVERYWHERE', 'ONLYERR']);
  });

  test('an item overrides the generated record with the same key, else is appended', async () => {
    const s = await startServer({
      resources: { defaults: { count: 3 }, CICSProgram: { items: [
        { name: 'PROG2', attributes: { status: 'DISABLED' } },
        { name: 'EXTRA', attributes: { status: 'DISABLED' } },
      ] } },
    });
    try {
      const body = (await get(s.port, `${base}/CICSProgram/PLEX1/REGION1`)).body;
      expect(attr(body, 'program')).toEqual(['PROG1', 'PROG2', 'PROG3', 'EXTRA']);
      expect(attr(body, 'status')).toEqual(['ENABLED', 'DISABLED', 'ENABLED', 'DISABLED']);
      expect(new Set(attr(body, 'eyu_cicsname'))).toEqual(new Set(['REGION1']));
    } finally {
      await s.close();
    }
  });

  test('`fields` apply to generated records; `namePrefix` renames them; `count` per type', async () => {
    const s = await startServer({ resources: { CICSProgram: { count: 2, namePrefix: 'ABC', fields: { language: 'COBOL' } } } });
    try {
      const body = (await get(s.port, `${base}/CICSProgram/PLEX1/REGION1`)).body;
      expect(attr(body, 'program')).toEqual(['ABC1', 'ABC2']);
      expect(attr(body, 'language')).toEqual(['COBOL', 'COBOL']);
    } finally {
      await s.close();
    }
  });
});

describe('action overrides', () => {
  test('`set` changes persisted fields ("+1" increments, others are literals)', async () => {
    ts.mock.configure({ actions: { CICSProgram: { newcopy: { set: { newcopycnt: '+1', language: 'LE370' } } } } });
    const u = url('CICSProgram', 'MYREG1', 'program', 'MYPROG1');
    await put(ts.port, u, action('NEWCOPY'));
    await put(ts.port, u, action('NEWCOPY'));
    const body = await read('CICSProgram', 'MYREG1', 'program', 'MYPROG1');
    expect(attr(body, 'newcopycnt')).toEqual(['2']);
    expect(attr(body, 'language')).toEqual(['LE370']);
  });

  test('`show` appears only in the action response', async () => {
    ts.mock.configure({ actions: { CICSProgram: { DISABLE: { show: { status: 'DISABLING' } } } } });
    const u = url('CICSProgram', 'MYREG1', 'program', 'MYPROG1');
    expect(attr((await put(ts.port, u, action('DISABLE'))).body, 'status')).toEqual(['DISABLING']);
    expect(attr(await read('CICSProgram', 'MYREG1', 'program', 'MYPROG1'), 'status')).toEqual(['DISABLED']);
  });

  test('`remove` makes the record disappear; `remove: false` turns off a built-in remover', async () => {
    ts.mock.configure({ actions: { CICSProgram: { DISABLE: { remove: true } } } });
    await put(ts.port, url('CICSProgram', 'MYREG1', 'program', 'MYPROG1'), action('DISABLE'));
    expect(records(await read('CICSProgram', 'MYREG1'))).toBe(3);

    ts.mock.configure({ actions: { CICSTask: { PURGE: { remove: false } } } });
    await put(ts.port, url('CICSTask', 'MYREG1', 'task', 'TASK1'), action('PURGE'));
    expect(records(await read('CICSTask', 'MYREG1'), 'cicstask')).toBe(1);
  });

  test('an action a type does not declare is accepted with no state change', async () => {
    const r = await put(ts.port, url('CICSProgram', 'MYREG1', 'program', 'MYPROG1'), action('FROBNICATE'));
    expect(r.body).toContain('api_response1="1024"');
    expect(attr(await read('CICSProgram', 'MYREG1', 'program', 'MYPROG1'), 'status')).toEqual(['ENABLED']);
  });
});
