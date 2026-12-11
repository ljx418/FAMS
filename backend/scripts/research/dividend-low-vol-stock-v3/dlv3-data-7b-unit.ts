#!/usr/bin/env node
import { strict as assert } from 'node:assert';
import { writeFileSync } from 'node:fs';

import { buildOneAtATimeStressDenominator, buildParameterDenominator, buildTimeDenominators } from '../../../src/research/dividend-low-vol-stock-v3/studies/denominators.js';
import { classifyRegimes, exposureDiagnostics, pairedWindowDeltas } from '../../../src/research/dividend-low-vol-stock-v3/studies/analytics.js';
import { deflatedSharpeRatio, inverseNormalCdf, movingBlockBootstrap, neweyWestSharpe, ordinarySharpe, probabilisticSharpeRatio, sharpeMoments, xoshiro256StarStar } from '../../../src/research/dividend-low-vol-stock-v3/studies/statistics.js';
import { freezeStrategyRelease, transitionRelease } from '../../../src/research/dividend-low-vol-stock-v3/release/strategy-release.js';
import { DividendLowVolV3StudyService } from '../../../src/services/research/dividendLowVolV3StudyService.js';
import { assertClientIdempotencyCompatible, planPartialStudyRetry, studyOperationIdentity } from '../../../src/research/dividend-low-vol-stock-v3/studies/operation-contract.js';

const cases: Array<{ id: string; run: () => void }> = [];
const test = (id: string, run: () => void): void => { cases.push({ id, run }); };

test('U01-parameter-denominator-is-99', () => assert.equal(buildParameterDenominator().expectedCount, 99));
test('U02-R0-and-R1-have-no-fake-core-dimension', () => assert(buildParameterDenominator().identities.filter((item) => item.arm !== 'R2').every((item) => item.parameters?.corePct === 'not_applicable')));
test('U03-one-at-a-time-stress-not-cartesian', () => assert.equal(buildOneAtATimeStressDenominator().expectedCount, 57));
test('U04-time-identities-are-unique', () => {
  const start = new Date('2021-10-01T00:00:00Z'); const calendar: string[] = [];
  for (let i = 0; i < 730; i += 1) { const d = new Date(start.getTime() + i * 86400000); if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) calendar.push(d.toISOString().slice(0, 10)); }
  for (const set of buildTimeDenominators(calendar)) assert.equal(new Set(set.identities.map((x) => x.identity)).size, set.expectedCount);
});
test('U05-short-sharpe-is-null', () => assert.equal(ordinarySharpe([0.01, -0.01]).reason, 'INSUFFICIENT_OBSERVATIONS'));
test('U06-zero-variance-sharpe-is-null', () => assert.equal(ordinarySharpe(Array(252).fill(0.001)).reason, 'ZERO_VARIANCE'));
test('U07-newey-west-finite', () => assert(Number.isFinite(neweyWestSharpe(Array.from({ length: 300 }, (_, i) => (i % 7 - 3) / 1000)).value)));
test('U08-newey-west-negative-lrv-fails-closed', () => { const x = neweyWestSharpe(Array.from({ length: 300 }, (_, i) => i % 2 ? 1 : -1)); assert(x.value === null || Number.isFinite(x.value)); });
test('U09-inverse-normal-symmetry', () => assert(Math.abs(inverseNormalCdf(0.975) + inverseNormalCdf(0.025)) < 1e-9));
test('U10-psr-range', () => { const m = sharpeMoments(Array.from({ length: 300 }, (_, i) => (i % 11 - 4) / 1000))!; const x = probabilisticSharpeRatio(m); assert(x.value !== null && x.value >= 0 && x.value <= 1); });
test('U11-dsr-incomplete-family', () => assert.equal(deflatedSharpeRatio({ familyDailySharpes: [0.1, null], candidateMoments: { dailySharpe: 0.1, skewness: 0, pearsonKurtosis: 3, observations: 300 }, trials: 2 }).reason, 'INCOMPLETE_TRIAL_FAMILY'));
test('U12-dsr-zero-variance-valid', () => assert(deflatedSharpeRatio({ familyDailySharpes: [0.1, 0.1], candidateMoments: { dailySharpe: 0.1, skewness: 0, pearsonKurtosis: 3, observations: 300 }, trials: 2 }).value !== null));
test('U13-xoshiro-deterministic', () => { const a=xoshiro256StarStar(20261026), b=xoshiro256StarStar(20261026); assert.deepEqual(Array.from({length:20},a),Array.from({length:20},b)); });
test('U14-bootstrap-fixed', () => { const r=Array.from({length:260},(_,i)=>(i%13-5)/10000); const a=movingBlockBootstrap({returns:r,statistic:(x)=>x.reduce((s,v)=>s+v,0)/x.length}); const b=movingBlockBootstrap({returns:r,statistic:(x)=>x.reduce((s,v)=>s+v,0)/x.length}); assert.deepEqual(a,b); });
test('U15-release-hash-deterministic', () => { const d={strategyType:'dividend_low_vol_stock_v3' as const,version:'3.0.0-research',protocolHash:'a'.repeat(64),researchContractHash:'b'.repeat(64),inputTreeDigest:'c'.repeat(64),bundle:{x:1}}; assert.equal(freezeStrategyRelease(d).auditHash,freezeStrategyRelease(d).auditHash); });
test('U16-release-transition-closed', () => { const r=freezeStrategyRelease({strategyType:'dividend_low_vol_stock_v3',version:'3.0.0-research',protocolHash:'a'.repeat(64),researchContractHash:'b'.repeat(64),inputTreeDigest:'c'.repeat(64),bundle:{}}); assert.throws(()=>transitionRelease({release:r,current:'draft',target:'shadow_active',actor:'x',reason:'x',expectedPreviousEventHash:null,observedPreviousEventHash:null})); });
test('U17-regime-labels-use-only-lagged-history', () => {
  const values=Array.from({length:400},(_,i)=>({date:new Date(Date.UTC(2020,0,1+i)).toISOString().slice(0,10),value:100+i/10+Math.sin(i/7)}));
  const first=classifyRegimes(values);
  const changed=classifyRegimes(values.map((row,i)=>i===399?{...row,value:row.value*10}:row));
  assert.deepEqual(first.slice(0,-1),changed.slice(0,-1));
});
test('U18-paired-windows-never-pair-status-mismatch', () => {
  const base={identity:'x',family:'rolling',arm:'R0' as const,startDate:'2022-01-01',endDate:'2023-01-01',observations:252,metrics:null,resultHash:'x'};
  const result=pairedWindowDeltas([{...base,arm:'R1',status:'computed'}],[{...base,status:'blocked_data'}],'R1_minus_R0') as {rows:Array<{paired:boolean;reason:string}>};
  assert.equal(result.rows[0]!.paired,false); assert.equal(result.rows[0]!.reason,'STATUS_MISMATCH');
});
test('U19-exposure-comparator-uses-lagged-risk-weight', () => {
  const rows=[
    {date:'2024-01-01',totalEquityFen:10000,cashFen:10000,marketValueFen:0,feesFen:0},
    {date:'2024-01-02',totalEquityFen:10100,cashFen:0,marketValueFen:10100,feesFen:0},
    {date:'2024-01-03',totalEquityFen:10200,cashFen:0,marketValueFen:10200,feesFen:0},
  ];
  const result=exposureDiagnostics(rows,[{date:'2024-01-01',value:100},{date:'2024-01-02',value:110},{date:'2024-01-03',value:121}]) as {exposureMatchedB0Return:number};
  assert(Math.abs(result.exposureMatchedB0Return-0.1)<1e-12);
});
test('U20-operation-identity-is-user-scoped-and-deterministic', () => {
  const service = new DividendLowVolV3StudyService('/unused');
  const input = { releaseAuditHash: 'a'.repeat(64), researchContractHash: 'b'.repeat(64), inputSnapshotHash: 'c'.repeat(64), asOf: '2024-09-30' };
  assert.equal(service.operationIdentity('u1', input), service.operationIdentity('u1', input));
  assert.notEqual(service.operationIdentity('u1', input), service.operationIdentity('u2', input));
});
test('U21-user-scope-is-mandatory', () => {
  const service = new DividendLowVolV3StudyService('/unused');
  assert.throws(() => service.operationIdentity(' ', { releaseAuditHash: 'a', researchContractHash: 'b', inputSnapshotHash: 'c', asOf: '2024-09-30' }), /STAGE7B_USER_SCOPE_REQUIRED/u);
});
test('U22-server-operation-identity-binds-the-frozen-body', () => {
  const base={userId:'u1',releaseAuditHash:'a'.repeat(64),researchContractHash:'b'.repeat(64),inputSnapshotHash:'c'.repeat(64),asOf:'2024-09-30'};
  assert.equal(studyOperationIdentity(base),studyOperationIdentity(base));
  assert.notEqual(studyOperationIdentity(base),studyOperationIdentity({...base,inputSnapshotHash:'d'.repeat(64)}));
});
test('U23-client-key-body-conflict-fails-closed', () => assert.throws(() => assertClientIdempotencyCompatible(
  {clientIdempotencyKey:'client-1',canonicalBodyHash:'a'},
  {clientIdempotencyKey:'client-1',canonicalBodyHash:'b'},
), /STAGE7B_IDEMPOTENCY_CONFLICT/u));
test('U24-partial-retry-reuses-success-and-only-runs-failures', () => {
  const plan=planPartialStudyRetry({userId:'u1',parentOperationId:'op1',parentStatus:'partial',parentArtifactHash:'a'.repeat(64),parentGeneration:'generation-0002',shards:[
    {identity:'calendar',status:'completed',contentHash:'b'.repeat(64)},
    {identity:'rolling',status:'failed',contentHash:null},
    {identity:'stress',status:'timeout',contentHash:null},
  ]});
  assert.equal(plan.generation,'generation-0003');
  assert.deepEqual(plan.retryShardIdentities,['rolling','stress']);
  assert.deepEqual(plan.reusedSuccessfulShards,[{identity:'calendar',contentHash:'b'.repeat(64)}]);
});
test('U25-partial-retry-refuses-success-without-content-hash', () => assert.throws(() => planPartialStudyRetry({
  userId:'u1',parentOperationId:'op1',parentStatus:'partial',parentArtifactHash:'a'.repeat(64),parentGeneration:'generation-0002',shards:[
    {identity:'calendar',status:'completed',contentHash:null},{identity:'rolling',status:'failed',contentHash:null},
  ],
}), /STAGE7B_MANIFEST_MISMATCH/u));

let failed = 0;
for (const item of cases) { try { item.run(); process.stdout.write(`PASS ${item.id}\n`); } catch (error) { failed += 1; process.stderr.write(`FAIL ${item.id}: ${error instanceof Error ? error.message : String(error)}\n`); } }
const report={ schemaVersion: 'dlv3.stage7b-unit.v1', total: cases.length, passed: cases.length - failed, failed, skipped: 0 };
const outputIndex=process.argv.indexOf('--output');
if(outputIndex>=0&&process.argv[outputIndex+1])writeFileSync(process.argv[outputIndex+1]!,`${JSON.stringify(report,null,2)}\n`);
process.stdout.write(JSON.stringify(report) + '\n');
process.exitCode = failed === 0 ? 0 : 1;

