'use strict';

const HEADER = '<?xml version="1.0" encoding="UTF-8"?>';
const NS = 'http://www.ibm.com/xmlns/prod/CICS/smw2int';

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' };

function escape(value) {
  const s = String(value);
  return /[&<>"]/.test(s) ? s.replace(/[&<>"]/g, (c) => ESCAPES[c]) : s;
}

/** Render { a: 1, b: 'x' } as ` a="1" b="x"` (undefined values are skipped). */
function attrs(obj) {
  let out = '';
  for (const k in obj) {
    if (obj[k] !== undefined) out += ` ${k}="${escape(obj[k])}"`;
  }
  return out;
}

function summary(fields) {
  // Real CMCI always names the API call on a non-OK result; clients (the VS Code extension) rely on it.
  const failed = fields.response !== undefined && fields.response !== 1024;
  return `<resultsummary${attrs({
    api_source: failed ? 'CICSPlex SM' : undefined,
    api_function: failed ? 'GET' : undefined,
    api_response1: fields.response ?? 1024,
    api_response2: fields.response2 ?? 0,
    api_response1_alt: fields.response1Alt ?? 'OK',
    api_response2_alt: fields.response2Alt ?? '',
    recordcount: fields.recordcount,
    displayed_recordcount: fields.displayed,
    cachetoken: fields.cachetoken,
  })}/>`;
}

/**
 * A normal result: summary + records. `total` defaults to records.length.
 * `codes` overrides the api_response fields (partial results, e.g. NOTPERMIT with data).
 */
function recordsResponse({ type, records, total, cachetoken, codes = {} }) {
  const element = type.toLowerCase();
  const parts = [HEADER, `<response xmlns="${NS}">`];
  parts.push(summary({
    ...codes,
    recordcount: total ?? records.length,
    displayed: records.length,
    cachetoken,
  }));
  if (records.length === 0) {
    parts.push('<records/>');
  } else {
    parts.push('<records>');
    for (const r of records) parts.push(`<${element}${attrs(r)}/>`);
    parts.push('</records>');
  }
  parts.push('</response>');
  return parts.join('');
}

/** A SUMMONLY result. 0 records is NODATA (1026), per the CMCI spec. */
function summonlyResponse({ total, cachetoken, codes = {} }) {
  const nodata = total === 0 && codes.response === undefined;
  return `${HEADER}<response xmlns="${NS}">${summary({
    response: nodata ? 1026 : undefined,
    response1Alt: nodata ? 'NODATA' : undefined,
    ...codes,
    recordcount: total,
    cachetoken,
  })}</response>`;
}

/**
 * An error result with no records. When `feedback` is given the real CMCI
 * action-failure shape is used (api_source/api_function + <errors><feedback/>).
 */
function errorResponse({ codes, feedback }) {
  if (feedback) {
    return `${HEADER}<response xmlns="${NS}"><resultsummary${attrs({
      api_source: 'CICSPlex SM',
      api_function: feedback.function || 'PERFORM SET',
      api_response1: codes.response,
      api_response1_alt: codes.response1Alt,
      api_response2: codes.response2 ?? 0,
      api_response2_alt: codes.response2Alt ?? '',
      recordcount: 1,
    })}/><errors><feedback${attrs({
      action: feedback.action,
      eibfn_alt: feedback.eibfn,
      resp: feedback.resp,
      resp_alt: feedback.resp !== undefined ? feedback.respAlt || '' : undefined,
      resp2: feedback.resp !== undefined ? feedback.resp2 ?? '' : undefined,
    })}/></errors></response>`;
  }
  return `${HEADER}<response xmlns="${NS}">${summary({
    ...codes,
    recordcount: 0,
    displayed: 0,
  })}<records/></response>`;
}

module.exports = { escape, recordsResponse, summonlyResponse, errorResponse };
