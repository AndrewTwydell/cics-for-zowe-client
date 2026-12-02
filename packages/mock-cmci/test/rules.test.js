'use strict';

const { startServer, request, get, put, post, records, attr, token, action } = require('./helpers');

const base = '/CICSSystemManagement';
const MYPLEX1 = 'MYPLEX1';

// The Wiremock error cases (spec §3.2 / §7), expressed as rules.
const config = {
  topology: { plexes: [
    { name: 'MYPLEX1', regions: ['MYREG1', 'ERRORS'] },
    { name: 'MYPLEX2', regions: ['MYREG2'] },
    { name: 'MYPLEX3', regions: ['MYREG3'] },
    { name: 'MYPLEX4', regions: ['MYREG4'] },
  ] },
  resources: { defaults: { count: 4 } },
  rules: [
    { name: 'disable-fails',
      when: { op: 'action', resource: 'CICSProgram', action: 'DISABLE', region: 'ERRORS', name: 'PROG[12]' },
      then: { cmci: { response: 1038, response2: 1361, resp: 16, resp2: 1, eibfn: 'SET PROGRAM' } } },
    { name: 'invalid-criteria', when: { op: 'get', region: 'ERRORS', criteria: '*PROG3*' },
      then: { cmci: { response: 1041, response2: 1299 } } },
    { name: 'myplex2', when: { plex: 'MYPLEX2', resource: 'CICSManagedRegion' },
      then: { cmci: { response: 1034, response2: 1294 } } },
    { name: 'myreg3-partial', when: { region: 'MYREG3' },
      then: { cmci: { response: 1031, response2: 1345 }, records: 'keep' } },
    { name: 'myplex4', when: { plex: 'MYPLEX4' }, then: { cmci: { response: 1031, response2: 1345 } } },
  ],
};

let ts;
beforeAll(async () => { ts = await startServer(config); });
afterAll(() => ts.close());
beforeEach(() => ts.mock.reset());

describe('Wiremock error cases', () => {
  test('action failure uses the <errors><feedback> form with code names', async () => {
    const { body } = await put(ts.port, `${base}/CICSProgram/${MYPLEX1}/ERRORS?CRITERIA=(program%3DPROG1)`, action('DISABLE'));
    expect(body).toContain('api_response1="1038"');
    expect(body).toContain('api_response1_alt="TABLEERROR"');
    expect(body).toContain('api_response2="1361"');
    expect(body).toContain('api_response2_alt="DATAERROR"');
    expect(body).toMatch(/<errors><feedback [^>]*action="DISABLE"/);
    expect(body).toContain('resp="16"');
    expect(body).toContain('resp_alt="INVREQ"');
    expect(body).toContain('resp2="1"');
    expect(body).toContain('eibfn_alt="SET PROGRAM"');
  });

  test('action rule matches on key glob only: other names and other regions succeed', async () => {
    const other = await put(ts.port, `${base}/CICSProgram/${MYPLEX1}/ERRORS?CRITERIA=(program%3DPROG4)`, action('DISABLE'));
    expect(other.body).toContain('api_response1="1024"');
    const region = await put(ts.port, `${base}/CICSProgram/${MYPLEX1}/MYREG1?CRITERIA=(program%3DPROG1)`, action('DISABLE'));
    expect(region.body).toContain('api_response1="1024"');
  });

  test('a failed action leaves state unchanged', async () => {
    await put(ts.port, `${base}/CICSProgram/${MYPLEX1}/ERRORS?CRITERIA=(program%3DPROG1)`, action('DISABLE'));
    const { body } = await get(ts.port, `${base}/CICSProgram/${MYPLEX1}/ERRORS?CRITERIA=(program%3DPROG1)`);
    expect(attr(body, 'status')).toEqual(['ENABLED']);
  });

  test('criteria text rule gives INVALIDATA / CRITERIA with no records', async () => {
    const crit = '(program%3DPROG3%20OR%20program%3DPROG4)';
    const { body, status } = await get(ts.port, `${base}/CICSProgram/${MYPLEX1}/ERRORS?CRITERIA=${crit}`);
    expect(status).toBe(200);
    expect(body).toContain('api_response1="1041"');
    expect(body).toContain('api_response1_alt="INVALIDATA"');
    expect(body).toContain('api_response2="1299"');
    expect(body).toContain('api_response2_alt="CRITERIA"');
    expect(records(body)).toBe(0);
    const fine = await get(ts.port, `${base}/CICSProgram/${MYPLEX1}/ERRORS?CRITERIA=(program%3DPROG1)`);
    expect(fine.body).toContain('api_response1="1024"');
  });

  test('MYPLEX2 managed regions: NOTAVAILABLE / SCOPE; other types unaffected', async () => {
    const { body } = await get(ts.port, `${base}/CICSManagedRegion/MYPLEX2/`);
    expect(body).toContain('api_response1="1034"');
    expect(body).toContain('api_response1_alt="NOTAVAILABLE"');
    expect(body).toContain('api_response2="1294"');
    expect(body).toContain('api_response2_alt="SCOPE"');
    const progs = await get(ts.port, `${base}/CICSProgram/MYPLEX2/MYREG2`);
    expect(progs.body).toContain('api_response1="1024"');
  });

  test('MYREG3 is a partial result: NOTPERMIT / USRID with records kept', async () => {
    const { body } = await get(ts.port, `${base}/CICSProgram/MYPLEX3/MYREG3`);
    expect(body).toContain('api_response1="1031"');
    expect(body).toContain('api_response1_alt="NOTPERMIT"');
    expect(body).toContain('api_response2="1345"');
    expect(body).toContain('api_response2_alt="USRID"');
    expect(records(body)).toBe(4);
    expect(body).toContain('recordcount="4"');
  });

  test('partial result also applies to SUMMONLY and the result cache', async () => {
    const summary = await get(ts.port, `${base}/CICSProgram/MYPLEX3/MYREG3?SUMMONLY&NODISCARD`);
    expect(summary.body).toContain('api_response1="1031"');
    expect(summary.body).toContain('recordcount="4"');
    const page = await get(ts.port, `${base}/CICSResultCache/${token(summary.body)}/1/250?NODISCARD`);
    expect(records(page.body)).toBe(4);
  });

  test('closing the result cache reports OK under a partial-result rule', async () => {
    const summary = await get(ts.port, `${base}/CICSProgram/MYPLEX3/MYREG3?SUMMONLY&NODISCARD`);
    const close = await get(ts.port, `${base}/CICSResultCache/${token(summary.body)}?SUMMONLY`);
    expect(close.body).toContain('api_response1="1024"');
    const reopened = await get(ts.port, `${base}/CICSResultCache/${token(summary.body)}/1/250`);
    expect(reopened.body).toContain('CACHE_NOT_FOUND');
  });

  test('MYPLEX4: NOTPERMIT with no records, for any type', async () => {
    for (const type of ['CICSProgram', 'CICSLocalTransaction', 'CICSBundle']) {
      const { body } = await get(ts.port, `${base}/${type}/MYPLEX4/MYREG4`);
      expect(body).toContain('api_response1="1031"');
      expect(body).toContain('recordcount="0"');
      expect(body).toContain('<records/>');
    }
  });
});

describe('rule engine', () => {
  const rule = (when, then) => ({ rules: [{ when, then }] });
  const A = `${base}/CICSProgram/MYPLEX1/MYREG1`;

  test('first match wins; `pass` suppresses a later rule', async () => {
    ts.mock.configure({ rules: [
      { when: { resource: 'CICSProgram' }, then: { pass: true } },
      { when: { resource: 'CICSProgram' }, then: { cmci: { response: 1031 } } },
    ] });
    expect((await get(ts.port, A)).body).toContain('api_response1="1024"');
    expect((await get(ts.port, `${base}/CICSBundle/MYPLEX1/MYREG1`)).body).toContain('api_response1="1024"');
  });

  test('override rules are prepended to baseline rules; replace drops them', async () => {
    ts.mock.configure(rule({ plex: 'MYPLEX4' }, { pass: true }));
    expect((await get(ts.port, `${base}/CICSProgram/MYPLEX4/MYREG4`)).body).toContain('api_response1="1024"');
    ts.mock.configure({ rules: { replace: [] } });
    expect((await get(ts.port, `${base}/CICSProgram/MYPLEX3/MYREG3`)).body).toContain('api_response1="1024"');
  });

  test('`times` fails N times then falls through (fail-then-succeed)', async () => {
    ts.mock.configure({ rules: { replace: [{ when: { op: 'get', resource: 'CICSProgram' }, then: { cmci: { response: 1034 }, times: 2 } }] } });
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push(attr((await get(ts.port, A)).body, 'api_response1')[0]);
    expect(codes).toEqual(['1034', '1034', '1024', '1024']);
  });

  test('`params` matches action parameters case-insensitively (PURGETYPE=KILL)', async () => {
    ts.mock.configure({ rules: { replace: [{
      when: { op: 'action', resource: 'CICSJVMServer', action: 'DISABLE', params: { PURGETYPE: 'KILL' } },
      then: { cmci: { response: 1038, response2: 1361, resp: 16, resp2: 10 } },
    }] } });
    const url = `${base}/CICSJVMServer/MYPLEX1/MYREG1?CRITERIA=(name%3DJVMSERV1)`;
    const kill = await put(ts.port, url, action('DISABLE', { PURGETYPE: 'KILL' }));
    expect(kill.body).toContain('api_response1="1038"');
    expect(kill.body).toContain('resp2="10"');
    const plain = await put(ts.port, url, action('DISABLE'));
    expect(plain.body).toContain('api_response1="1024"');
  });

  test('rule `op` selects get / put / delete / cacheGet', async () => {
    ts.mock.configure({ rules: { replace: [{ when: { op: 'delete' }, then: { cmci: { response: 1031 } } }] } });
    expect((await get(ts.port, A)).body).toContain('api_response1="1024"');
    expect((await request(ts.port, 'DELETE', `${A}?CRITERIA=(program%3DPROG1)`)).body).toContain('api_response1="1031"');

    ts.mock.configure({ rules: { replace: [{ when: { op: 'cacheGet' }, then: { cmci: { response: 1034 } } }] } });
    const summary = await get(ts.port, `${A}?SUMMONLY&NODISCARD`);
    expect(summary.body).toContain('api_response1="1024"');
    const cached = await get(ts.port, `${base}/CICSResultCache/${token(summary.body)}/1/10?NODISCARD`);
    expect(cached.body).toContain('api_response1="1034"');
  });

  test('`http` sets the HTTP status; a bare http rule gives a CMCI error body', async () => {
    ts.mock.configure({ rules: { replace: [{ when: { resource: 'CICSProgram' }, then: { http: 503 } }] } });
    const r = await get(ts.port, A);
    expect(r.status).toBe(503);
    expect(r.body).toContain('<resultsummary');
  });

  test('`delayMs` delays only the matching response', async () => {
    ts.mock.configure({ rules: { replace: [{ when: { resource: 'CICSProgram' }, then: { delayMs: 120 } }] } });
    const t0 = Date.now();
    const slow = await get(ts.port, A);
    const slowMs = Date.now() - t0;
    expect(slow.body).toContain('api_response1="1024"');
    expect(slowMs).toBeGreaterThanOrEqual(100);
    const t1 = Date.now();
    await get(ts.port, `${base}/CICSBundle/MYPLEX1/MYREG1`);
    expect(Date.now() - t1).toBeLessThan(100);
  });

  test('plex / region globs', async () => {
    ts.mock.configure({ rules: { replace: [{ when: { plex: 'MYPLEX[12]', region: 'MYREG*' }, then: { cmci: { response: 1031 } } }] } });
    expect((await get(ts.port, A)).body).toContain('api_response1="1031"');
    expect((await get(ts.port, `${base}/CICSProgram/MYPLEX1/ERRORS`)).body).toContain('api_response1="1024"');
    expect((await get(ts.port, `${base}/CICSProgram/MYPLEX3/MYREG3`)).body).toContain('api_response1="1024"');
  });

  test('POST actions are ruled the same as PUT', async () => {
    ts.mock.configure({ rules: { replace: [{ when: { op: 'action' }, then: { cmci: { response: 1038 } } }] } });
    const r = await post(ts.port, `${A}?CRITERIA=(program%3DPROG1)`, action('NEWCOPY'));
    expect(r.body).toContain('api_response1="1038"');
  });
});
