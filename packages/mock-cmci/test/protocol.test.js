'use strict';

const { startServer, get, post, put, del, request, records, attr, token, action } = require('./helpers');

// Baseline for these tests: 3 programs per region, 2 transactions.
const config = {
  resources: { defaults: { count: 3 }, CICSLocalTransaction: { count: 2 } },
};

let ts;
beforeAll(async () => { ts = await startServer(config); });
afterAll(() => ts.close());
beforeEach(() => ts.mock.reset());

const base = '/CICSSystemManagement';

describe('GET path shapes', () => {
  test('context only', async () => {
    const { status, headers, body } = await get(ts.port, `${base}/CICSProgram/MYPLEX`);
    expect(status).toBe(200);
    expect(headers['content-type']).toBe('application/xml');
    expect(body).toContain('api_response1="1024"');
    expect(body).toContain('recordcount="3"');
    expect(body).toContain('displayed_recordcount="3"');
    expect(records(body)).toBe(3);
  });

  test('context + scope; resource type is case-insensitive', async () => {
    const { body } = await get(ts.port, `${base}/cicsprogram/MYPLEX/MYREGION`);
    expect(body).toContain('<cicsprogram');
    expect(body).toContain('recordcount="3"');
  });

  test('//{count} limits displayed records but not recordcount', async () => {
    let r = await get(ts.port, `${base}/CICSProgram/MYPLEX//2`);
    expect(r.body).toContain('recordcount="3"');
    expect(r.body).toContain('displayed_recordcount="2"');
    r = await get(ts.port, `${base}/CICSProgram/MYPLEX/MYREGION//1`);
    expect(r.body).toContain('displayed_recordcount="1"');
  });

  test('negative count returns records from the end', async () => {
    const { body } = await get(ts.port, `${base}/CICSProgram/MYPLEX/R//-1`);
    expect(attr(body, 'program')).toEqual(['PROG3']);
  });

  test('a bad count is a 400', async () => {
    expect((await get(ts.port, `${base}/CICSProgram/MYPLEX/R//0`)).status).toBe(400);
  });

  test('eyu_cicsname is the URL scope on every record', async () => {
    const { body } = await get(ts.port, `${base}/CICSProgram/MYPLEX/SCOPETEST`);
    expect(attr(body, 'eyu_cicsname')).toEqual(['SCOPETEST', 'SCOPETEST', 'SCOPETEST']);
  });

  test('unknown resource type is a CMCI error body, not an empty 404', async () => {
    const r = await get(ts.port, `${base}/CICSNonsense/MYPLEX/R`);
    expect(r.status).toBe(404);
    expect(r.body).toContain('api_response1="1027"');
  });

  test('a path outside CMCI is a 404', async () => {
    expect((await get(ts.port, '/nothing/here')).status).toBe(404);
  });
});

describe('SUMMONLY', () => {
  test('summary only', async () => {
    for (const flag of ['SUMMONLY', 'summonly']) {
      const { body } = await get(ts.port, `${base}/CICSProgram/MYPLEX/R?${flag}`);
      expect(body).toContain('<resultsummary');
      expect(body).toContain('recordcount="3"');
      expect(body).toContain('api_response1="1024"');
      expect(body).not.toContain('<records');
      expect(body).not.toContain('displayed_recordcount');
    }
  });

  test('0 records is NODATA (1026), not OK', async () => {
    await ts.mock.configure({ resources: { CICSProgram: { count: 0 } } });
    const { body } = await get(ts.port, `${base}/CICSProgram/MYPLEX/R?SUMMONLY`);
    expect(body).toContain('api_response1="1026"');
    expect(body).toContain('api_response1_alt="NODATA"');
    expect(body).toContain('recordcount="0"');
  });
});

describe('NODISCARD and CICSResultCache', () => {
  test('NODISCARD adds a cachetoken (16 uppercase hex)', async () => {
    const { body } = await get(ts.port, `${base}/CICSProgram/MYPLEX/R?NODISCARD`);
    expect(token(body)).toMatch(/^[0-9A-F]{16}$/);
  });

  test('pages: /{token}/{index}/{count}', async () => {
    const t = token((await get(ts.port, `${base}/CICSProgram/MYPLEX/R?NODISCARD`)).body);
    let r = await get(ts.port, `${base}/CICSResultCache/${t}/1/2`);
    expect(r.body).toContain('displayed_recordcount="2"');
    expect(r.body).toContain('recordcount="3"');
    expect(attr(r.body, 'program')).toEqual(['PROG1', 'PROG2']);
    r = await get(ts.port, `${base}/CICSResultCache/${t}/3/10`);
    expect(attr(r.body, 'program')).toEqual(['PROG3']);
    r = await get(ts.port, `${base}/CICSResultCache/${t}`);
    expect(records(r.body)).toBe(3);
  });

  test('SUMMONLY + NODISCARD returns a summary with a cachetoken', async () => {
    const { body } = await get(ts.port, `${base}/CICSProgram/MYPLEX/R?NODISCARD&SUMMONLY`);
    expect(body).toContain('recordcount="3"');
    expect(body).toContain('cachetoken="');
    expect(body).not.toContain('<records');
  });

  test('DELETE closes the cache', async () => {
    const t = token((await get(ts.port, `${base}/CICSProgram/MYPLEX/R?NODISCARD`)).body);
    expect((await del(ts.port, `${base}/CICSResultCache/${t}`)).status).toBe(200);
    const miss = await get(ts.port, `${base}/CICSResultCache/${t}/1/10`);
    expect(miss.body).toContain('api_response1="1027"');
  });

  test('?SUMMONLY on a cache returns the summary only and discards it', async () => {
    const t = token((await get(ts.port, `${base}/CICSProgram/MYPLEX/R?NODISCARD`)).body);
    const r = await get(ts.port, `${base}/CICSResultCache/${t}?SUMMONLY`);
    expect(r.body).toContain('recordcount="3"');
    expect(r.body).not.toContain('<records');
    expect((await get(ts.port, `${base}/CICSResultCache/${t}/1/10`)).body).toContain('api_response1="1027"');
  });

  test('?SUMMONLY&NODISCARD on a cache keeps it', async () => {
    const t = token((await get(ts.port, `${base}/CICSProgram/MYPLEX/R?NODISCARD`)).body);
    await get(ts.port, `${base}/CICSResultCache/${t}?SUMMONLY&NODISCARD`);
    expect(records((await get(ts.port, `${base}/CICSResultCache/${t}`)).body)).toBe(3);
  });

  test('a retained result set is a snapshot: later changes do not leak in', async () => {
    const path = `${base}/CICSProgram/MYPLEX/SNAP`;
    const t = token((await get(ts.port, `${path}?NODISCARD`)).body);
    await put(ts.port, path, action('NEWCOPY'));
    const page = await get(ts.port, `${base}/CICSResultCache/${t}`);
    expect(attr(page.body, 'newcopycnt')).toEqual(['0', '0', '0']);
    expect(attr((await get(ts.port, path)).body, 'newcopycnt')).toEqual(['1', '1', '1']);
  });
});

describe('CRITERIA and ORDERBY', () => {
  const crit = (c) => encodeURIComponent(c);

  test('exact, wildcard, AND, OR, nested', async () => {
    const q = async (c) => attr((await get(ts.port, `${base}/CICSProgram/MYPLEX/C?CRITERIA=${crit(c)}`)).body, 'program');
    expect(await q('(program=PROG1   )')).toEqual(['PROG1']);
    expect(await q('(program=PROG*)')).toEqual(['PROG1', 'PROG2', 'PROG3']);
    expect(await q("(program='PROG1') AND (status='ENABLED')")).toEqual(['PROG1']);
    expect(await q("(program='PROG3') OR (program='PROG1')")).toEqual(['PROG1', 'PROG3']);
    expect(await q("status='ENABLED' AND (program='PROG1' OR program='PROG2')")).toEqual(['PROG1', 'PROG2']);
  });

  test('the extension NOT (...) filter', async () => {
    const q = async (c) => records((await get(ts.port, `${base}/CICSProgram/MYPLEX/C?CRITERIA=${crit(c)}`)).body);
    expect(await q('NOT (PROGRAM=PROG*)')).toBe(0);
    expect(await q('NOT (PROGRAM=CEE* OR PROGRAM=DFH*)')).toBe(3);
    expect(await q('(PROGRAM=PROG*) AND NOT (PROGRAM=PROG2)')).toBe(2);
  });

  test('CMCI-escaped CRITERIA (%3D, %2B)', async () => {
    const { body } = await get(ts.port, `${base}/CICSLocalTransaction/MYPLEX/C?CRITERIA=tranid%3DTRAN%2B`);
    expect(body).toContain('recordcount="2"');
  });

  test('* in the middle matches nothing', async () => {
    const { body } = await get(ts.port, `${base}/CICSProgram/MYPLEX/C?CRITERIA=program%3DPR*1`);
    expect(records(body)).toBe(0);
  });

  test('invalid CRITERIA is INVALIDATA / CRITERIA, not silently unfiltered', async () => {
    const { status, body } = await get(ts.port, `${base}/CICSProgram/MYPLEX/C?CRITERIA=${crit('(program=PROG1')}`);
    expect(status).toBe(200);
    expect(body).toContain('api_response1="1041"');
    expect(body).toContain('api_response1_alt="INVALIDATA"');
    expect(body).toContain('api_response2="1299"');
    expect(body).toContain('api_response2_alt="CRITERIA"');
    expect(records(body)).toBe(0);
  });

  test('ORDERBY', async () => {
    const { body } = await get(ts.port, `${base}/CICSProgram/MYPLEX/O?ORDERBY=${crit('program DESCENDING')}`);
    expect(attr(body, 'program')).toEqual(['PROG3', 'PROG2', 'PROG1']);
  });
});

describe('POST / PUT actions', () => {
  test('NEWCOPY increments newcopycnt (derived from the schema)', async () => {
    const path = `${base}/CICSProgram/MYPLEX/ACT`;
    await post(ts.port, path, action('NEWCOPY'));
    expect(attr((await get(ts.port, path)).body, 'newcopycnt')).toEqual(['1', '1', '1']);
  });

  test('DISABLE / ENABLE toggle the status field the type has', async () => {
    const path = `${base}/CICSProgram/MYPLEX/TOG`;
    await put(ts.port, path, action('DISABLE'));
    expect(attr((await get(ts.port, path)).body, 'status')).toEqual(['DISABLED', 'DISABLED', 'DISABLED']);
    await put(ts.port, path, action('ENABLE'));
    expect(attr((await get(ts.port, path)).body, 'status')).toEqual(['ENABLED', 'ENABLED', 'ENABLED']);
  });

  test('a type with enablestatus uses that field', async () => {
    const path = `${base}/CICSBundle/MYPLEX/TOG`;
    await put(ts.port, path, action('DISABLE'));
    expect(attr((await get(ts.port, path)).body, 'enablestatus')[0]).toBe('DISABLED');
  });

  test('OPEN / CLOSE set openstatus', async () => {
    const path = `${base}/CICSLocalFile/MYPLEX/F?CRITERIA=${encodeURIComponent('file=LOCFILE1')}`;
    await put(ts.port, path, action('CLOSE'));
    expect(attr((await get(ts.port, path)).body, 'openstatus')).toEqual(['CLOSED']);
    await put(ts.port, path, action('OPEN'));
    expect(attr((await get(ts.port, path)).body, 'openstatus')).toEqual(['OPEN']);
  });

  test('PUT returns the affected records; CRITERIA narrows the target', async () => {
    const path = `${base}/CICSProgram/MYPLEX/PUTNC`;
    const q = `?CRITERIA=${encodeURIComponent('(program=PROG1)')}`;
    const r1 = await put(ts.port, path + q, action('NEWCOPY'));
    expect(r1.body).toContain('<cicsprogram');
    expect(attr(r1.body, 'newcopycnt')).toEqual(['1']);
    const r2 = await put(ts.port, path + q, action('NEWCOPY'));
    expect(attr(r2.body, 'newcopycnt')).toEqual(['2']);
    expect(attr((await get(ts.port, path)).body, 'newcopycnt')).toEqual(['2', '0', '0']);
  });

  test('PURGE removes the record', async () => {
    const path = `${base}/CICSTask/MYPLEX/T`;
    const target = `${path}?CRITERIA=${encodeURIComponent('task=TASK1')}`;
    expect((await get(ts.port, target)).body).toContain('recordcount="1"');
    const r = await put(ts.port, target, action('PURGE'));
    expect(r.body).toContain('recordcount="1"');
    expect((await get(ts.port, `${target}&SUMMONLY`)).body).toContain('recordcount="0"');
    expect(records((await get(ts.port, path)).body, 'cicstask')).toBe(2);
  });

  test('an action with no schema-derivable effect is accepted and changes nothing', async () => {
    const path = `${base}/CICSProgram/MYPLEX/NOOP`;
    const before = (await get(ts.port, path)).body;
    const r = await put(ts.port, path, action('RELEASE'));
    expect(r.body).toContain('api_response1="1024"');
    expect((await get(ts.port, path)).body).toBe(before);
  });

  test('POST without an action body is a 400', async () => {
    const r = await post(ts.port, `${base}/CICSProgram/MYPLEX/BAD`, 'not xml');
    expect(r.status).toBe(400);
    expect(r.body).toContain('api_response1="1027"');
  });

  test('PUT on an unknown resource type is a 404', async () => {
    expect((await put(ts.port, `${base}/CICSNonsense/MYPLEX/R`, '')).status).toBe(404);
  });
});

describe('PUT attribute updates', () => {
  test('<cicsprogram attr/> with CRITERIA updates only matching records, and persists', async () => {
    const path = `${base}/CICSProgram/MYPLEX/UPD`;
    await put(ts.port, `${path}?CRITERIA=${encodeURIComponent('(program=PROG1)')}`,
      '<request><update><cicsprogram newcopycnt="7"/></update></request>');
    expect(attr((await get(ts.port, path)).body, 'newcopycnt')).toEqual(['7', '0', '0']);
  });

  test('<attributes UPPERCASE/> form; no CRITERIA updates all and returns them', async () => {
    const r = await put(ts.port, `${base}/CICSLocalFile/MYPLEX/UPD`,
      '<request><update><attributes ENABLESTATUS="DISABLED"/></update></request>');
    expect(r.body).toContain('recordcount="3"');
    expect(attr(r.body, 'enablestatus')).toEqual(['DISABLED', 'DISABLED', 'DISABLED']);
  });

  test('an empty body (Zowe SDK quirk) is a no-op', async () => {
    const r = await put(ts.port, `${base}/CICSProgram/MYPLEX/EMPTY`, '');
    expect(r.status).toBe(200);
    expect(r.body).toContain('recordcount="3"');
  });
});

describe('DELETE', () => {
  test('removes the targeted records', async () => {
    const path = `${base}/CICSProgram/MYPLEX/DEL`;
    const r = await del(ts.port, `${path}?CRITERIA=${encodeURIComponent('program=PROG2')}`);
    expect(r.status).toBe(200);
    expect(r.body).toContain('recordcount="1"');
    expect(attr((await get(ts.port, path)).body, 'program')).toEqual(['PROG1', 'PROG3']);
  });
});

describe('plex-wide (no scope) requests', () => {
  test('aggregate the regions of a known plex and share state with scoped requests', async () => {
    await ts.mock.configure({ topology: { plexes: [{ name: 'P1', regions: ['A', 'B'] }] }, resources: { defaults: { count: 2 } } });
    expect((await get(ts.port, `${base}/CICSProgram/P1`)).body).toContain('recordcount="4"');
    await put(ts.port, `${base}/CICSProgram/P1/A?CRITERIA=${encodeURIComponent('program=PROG1')}`, action('NEWCOPY'));
    expect(attr((await get(ts.port, `${base}/CICSProgram/P1`)).body, 'newcopycnt')).toEqual(['1', '0', '0', '0']);
  });
});

describe('request bodies', () => {
  test('PUT with no Content-Type / Content-Length header still carries the action', async () => {
    const path = `${base}/CICSProgram/MYPLEX/NOCT`;
    await request(ts.port, 'PUT', path, action('NEWCOPY'), {});
    expect(attr((await get(ts.port, path)).body, 'newcopycnt')[0]).toBe('1');
  });
});
