import assert from 'node:assert/strict';

import { deriveAnnualCfoToNp, semanticIdentity, visibleCfoToNp } from '../../../src/research/dividend-low-vol-stock-v3/long25-replay/semantic-adapter.js';

const base = {
  identity: 'pit_fundamentals|600000|2010Q4', sourceSha256: 'a'.repeat(64),
  value: {
    reportDate: '2010-12-31',
    cashflow: { REPORT_DATE: '2010-12-31 00:00:00', NOTICE_DATE: '2011-03-01 00:00:00', NETCASH_OPERATE: 80 },
    summary: { REPORTDATE: '2010-12-31 00:00:00', NOTICE_DATE: '2011-03-02 00:00:00', PARENT_NETPROFIT: 100 },
  },
};
const row = deriveAnnualCfoToNp(base)!;
assert.equal(row.value, .8);
assert.equal(row.availableAt, '2011-03-02');
assert.equal(visibleCfoToNp([row], '2011-03-01').length, 0);
assert.equal(visibleCfoToNp([row], '2011-03-02').length, 1);
assert.equal(deriveAnnualCfoToNp({ ...base, identity: 'pit_fundamentals|600000|2010Q3' }), null);
assert.equal(deriveAnnualCfoToNp({ ...base, value: { ...base.value, summary: { ...base.value.summary, REPORTDATE: '2009-12-31 00:00:00' } } }), null);
assert.equal(deriveAnnualCfoToNp({ ...base, value: { ...base.value, summary: { ...base.value.summary, NOTICE_DATE: '2011-03-03 00:00:00', PARENT_NETPROFIT: 0 } } }), null);
assert.equal(semanticIdentity([row]), semanticIdentity([structuredClone(row)]));
process.stdout.write(`${JSON.stringify({ schemaVersion: 'dlv3.u2-long25-semantic-adapter-unit.v1', passed: 8, failed: 0, skipped: 0 })}\n`);
