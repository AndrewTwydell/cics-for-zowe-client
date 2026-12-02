'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { importWiremock } = require('../scripts/import-wiremock');
const { buildEffective } = require('../src/engine/config/load');
const { startServer, get, attr } = require('./helpers');

const NS = 'xmlns="http://www.ibm.com/xmlns/prod/CICS/smw2int"';
const summary = (n, token) => `<resultsummary api_response1="1024" api_response2="0" recordcount="${n}"${token ? ` cachetoken="${token}"` : ''}/>`;
const response = (inner) => `<?xml version="1.0"?><response ${NS}>${inner}</response>`;

let dir;
const writeMapping = (name, mapping) => fs.writeFileSync(path.join(dir, 'mappings', `${name}.json`), JSON.stringify(mapping));
const writeFile = (name, text) => fs.writeFileSync(path.join(dir, '__files', name), text);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wm-'));
  fs.mkdirSync(path.join(dir, 'mappings'));
  fs.mkdirSync(path.join(dir, '__files'));

  // initial programs, via the SUMMONLY → cache chain the extension uses
  writeMapping('summary', {
    request: { method: 'GET', urlPath: '/CICSSystemManagement/CICSProgram/MYPLEX1/MYREG1' },
    response: { status: 200, body: response(summary(2, 'TOKEN1')) },
  });
  writeMapping('records', {
    request: { method: 'GET', urlPath: '/CICSSystemManagement/CICSResultCache/TOKEN1/1/250' },
    response: {
      status: 200,
      bodyFileName: 'programs.xml',
    },
  });
  writeFile('programs.xml', response(`${summary(2)}<records>`
    + '<cicsprogram program="MYPROG1" status="DISABLED" language="COBOL" newcopycnt="0" eyu_cicsname="MYREG1"/>'
    + '<cicsprogram program="MYPROG2" status="ENABLED" newcopycnt="0" eyu_cicsname="MYREG1"/>'
    + '</records>'));

  // after an action: a later scenario state must be ignored
  writeMapping('after', {
    scenarioName: 's', requiredScenarioState: 'Disabled',
    request: { method: 'GET', url: '/CICSSystemManagement/CICSProgram/MYPLEX1/MYREG1' },
    response: { status: 200, body: response(`${summary(1)}<records><cicsprogram program="MYPROG1" status="ENABLED" eyu_cicsname="MYREG1"/></records>`) },
  });

  writeMapping('regions', {
    request: { method: 'GET', url: '/CICSSystemManagement/CICSManagedRegion/MYPLEX1/' },
    response: { status: 200, body: response(`${summary(2)}<records><cicsmanagedregion cicsname="MYREG1"/><cicsmanagedregion cicsname="ERRORS"/></records>`) },
  });
  writeMapping('plex2', {
    request: { method: 'GET', url: '/CICSSystemManagement/CICSManagedRegion/MYPLEX2/' },
    response: { status: 200, body: response('<resultsummary api_response1="1034" api_response2="1294"/><records/>') },
  });

  // non-CMCI
  writeMapping('zosmf-info', {
    request: { method: 'GET', url: '/zosmf/info' },
    response: { status: 200, headers: { 'Content-Type': 'text/json' }, jsonBody: { zosmf_hostname: 'wm' } },
  });
  writeMapping('zosmf-ds', {
    request: { method: 'GET', urlPath: '/zosmf/restfiles/ds', queryParameters: { dslevel: { contains: 'MYLIBDS1' } } },
    response: { status: 200, headers: { 'Content-Type': 'application/json' }, bodyFileName: 'ds.json' },
  });
  writeFile('ds.json', '{"items":[]}');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

test('imports topology, delta-only named records, and non-CMCI routes', () => {
  const routesDir = path.join(dir, 'out', 'routes');
  const { config, warnings } = importWiremock(dir, { copyRoutesTo: routesDir });
  expect(warnings).toEqual([]);

  expect(config.topology.plexes).toEqual([{ name: 'MYPLEX1', regions: ['ERRORS', 'MYREG1'] }, { name: 'MYPLEX2' }]);
  expect(config.resources.defaults).toEqual({ count: 0 });
  expect(config.resources.CICSProgram.items).toEqual([
    { name: 'MYPROG1', in: { plex: 'MYPLEX1', region: 'MYREG1' }, attributes: { status: 'DISABLED', language: 'COBOL' } },
    { name: 'MYPROG2', in: { plex: 'MYPLEX1', region: 'MYREG1' } },
  ]);
  expect(config.routes.map((r) => r.name)).toEqual(['zosmf-ds', 'zosmf-info']);
  const ds = config.routes.find((r) => r.name === 'zosmf-ds');
  expect(ds.when).toEqual({ method: 'GET', path: '/zosmf/restfiles/ds', query: { dslevel: '*MYLIBDS1*' } });
  expect(ds.then.bodyFile).toBe('routes/ds.json');
  expect(fs.readFileSync(path.join(routesDir, 'ds.json'), 'utf8')).toBe('{"items":[]}');
  expect(config.routes.find((r) => r.name === 'zosmf-info').then.body).toEqual({ zosmf_hostname: 'wm' });
});

test('the generated config is valid and the mock reproduces the stubbed records', async () => {
  const { config } = importWiremock(dir);
  const cfg = JSON.parse(JSON.stringify(config));
  cfg.routes.forEach((r) => { if (r.then.bodyFile) { r.then.body = '{}'; delete r.then.bodyFile; } });
  expect(() => buildEffective([cfg])).not.toThrow();

  const ts = await startServer(cfg);
  try {
    const { body } = await get(ts.port, '/CICSSystemManagement/CICSProgram/MYPLEX1/MYREG1');
    expect(attr(body, 'program')).toEqual(['MYPROG1', 'MYPROG2']);
    expect(attr(body, 'status')).toEqual(['DISABLED', 'ENABLED']);
    expect(attr(body, 'language')).toEqual(['COBOL', 'ASSEMBLER']);
    const other = await get(ts.port, '/CICSSystemManagement/CICSProgram/MYPLEX1/ERRORS');
    expect(attr(other.body, 'program')).toEqual([]);
  } finally {
    await ts.close();
  }
});
