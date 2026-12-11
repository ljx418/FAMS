#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import { computeBenchmarkAlignment, type DailyPoint } from '../../../src/research/dividend-low-vol-stock-v3/performance/metrics.js';
import { freezeStrategyRelease } from '../../../src/research/dividend-low-vol-stock-v3/release/strategy-release.js';
import { classifyRegimes, exposureDiagnostics, fullWindowUncertainty, pairedWindowDeltas, regimePerformance, type DatedValue } from '../../../src/research/dividend-low-vol-stock-v3/studies/analytics.js';
import { canonicalJson, STAGE7B_CONTRACT_VERSION, STAGE7B_RISK_FREE_POLICY, type StudyArm } from '../../../src/research/dividend-low-vol-stock-v3/studies/contracts.js';
import { buildOneAtATimeStressDenominator, buildParameterDenominator, buildTimeDenominators } from '../../../src/research/dividend-low-vol-stock-v3/studies/denominators.js';
import { createStage7bInputAdapter, type AuthorizedStudyFile } from '../../../src/research/dividend-low-vol-stock-v3/studies/input-adapter.js';
import { computeWindowStudy, summarizeWindowMetric, type LedgerRow, type WindowStudyResult } from '../../../src/research/dividend-low-vol-stock-v3/studies/window-study.js';

const argv = process.argv.slice(2);
function arg(name: string): string { const i=argv.indexOf(`--${name}`); if(i<0||!argv[i+1]) throw new Error(`missing --${name}`); return argv[i+1]!; }
const root = resolve(arg('root'));
const runId = arg('run-id');
const stage7aRoot = resolve(arg('stage7a-root'));
const gate6Root = resolve(arg('gate6-root'));
if (!/^DLV3-STAGE7B-C0-\d{8}T\d{6}Z-[A-Z0-9]+$/u.test(basename(root))) throw new Error(`STAGE7B_OUTPUT_PATH_UNSAFE: ${root}`);

const sha = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const writeJson = (path: string, value: unknown): void => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
mkdirSync(root, { recursive: false });
mkdirSync(join(root,'evidence'),{recursive:false});
mkdirSync(join(root, 'studies', runId, 'generation-0001'), { recursive: true });
const out = join(root, 'studies', runId, 'generation-0001');

const stage7Files: AuthorizedStudyFile[] = [
  { relativePath:'payload/benchmark/benchmark|H00300/payload.json',sha256:'cca600e18fb7b32feaf5833eab523c240b8ed974cd79bd2329af8d8ef120afcb',minDate:'2020-10-01',maxDate:'2024-09-30',rowCount:969,purpose:'formal_benchmark_B0' },
  { relativePath:'payload/benchmark/benchmark|H20269/payload.json',sha256:'6d626b635a426bdd3ece561e7e9bb80ca77bd8f8e852ea98eb7a4fb2dc3d0171',minDate:'2020-10-01',maxDate:'2024-09-30',rowCount:969,purpose:'formal_benchmark_B1' },
  { relativePath:'payload/proxy_series/proxy_series|512890/payload.json',sha256:'e63480e71e712415474c4b8feee5494688c2f85fc248955731a793d58e71de07',minDate:'2020-10-01',maxDate:'2024-09-30',rowCount:968,purpose:'proxy_only_P0' },
  { relativePath:'derived/fundamentals_cashflow.json',sha256:'9adf0ab4701627036fe627f3d9bc5d424b9bd8aef93a078b85d625a76eef7580',minDate:'2018-01-01',maxDate:'2024-09-30',rowCount:2952,purpose:'counterfactual_replay_capability_cashflow' },
  { relativePath:'derived/corporate-action-events.json',sha256:'15f4028b95036d8bbd7ff45cddd7ed11f358138e3d69ec2ca13f8f4d5ef54d4d',minDate:'2018-01-01',maxDate:'2024-09-30',rowCount:3192,purpose:'counterfactual_replay_capability_actions' },
];
const gate6Files: AuthorizedStudyFile[] = [
  ['R0','37b1f3907abcac4c63631891eba5d2298a9334351e46f9b762f61d6343df1003'],
  ['R1','10fd57fe9cd52155eab46d7ce2d486fa3965630799b7dd3969b973383d91b1d7'],
  ['R2','3406286e54f78177693518423f635a3fb88cd21a674c852e07dd48b3cd0d8813'],
].map(([arm,hash])=>({relativePath:`evidence/daily-ledger-${arm}-300000-0.json`,sha256:hash!,minDate:'2021-10-08',maxDate:'2024-09-30',rowCount:726,purpose:`baseline_daily_ledger_${arm}`}));
const stage7 = createStage7bInputAdapter({root:stage7aRoot,rootTreeDigest:'7854d56aabe2b857856ab6af21ed3fae820751dceacdff4440bab4c84f6a52df',latestAllowedDate:'2024-09-30',files:stage7Files});
const gate6 = createStage7bInputAdapter({root:gate6Root,rootTreeDigest:'35ff4380dc95dcd9eca89ab6e055bd44c345cb3b6ff5c547e2feb9c11fd90018',latestAllowedDate:'2024-09-30',files:gate6Files});

type BenchmarkPayload={rows:Array<{tradeDate:string;close:number}>};
const b0=stage7.readJson<BenchmarkPayload>(stage7Files[0]!.relativePath,stage7Files[0]!.purpose);
const b1=stage7.readJson<BenchmarkPayload>(stage7Files[1]!.relativePath,stage7Files[1]!.purpose);
const p0=stage7.readJson<{rows:Array<{date:string;close:string}>}>(stage7Files[2]!.relativePath,stage7Files[2]!.purpose);
type DerivedCashflow={rows:Array<{values:Record<string,{usable:boolean;value:number|null}>}>};
type DerivedActions={rows:Array<Record<string,unknown>>};
const derivedCashflow=stage7.readJson<DerivedCashflow>(stage7Files[3]!.relativePath,stage7Files[3]!.purpose);
const derivedActions=stage7.readJson<DerivedActions>(stage7Files[4]!.relativePath,stage7Files[4]!.purpose);
const usableCashflowRows=derivedCashflow.rows.filter(row=>Object.values(row.values).some(value=>value.usable&&value.value!==null)).length;
const actionRowsWithReportPeriod=derivedActions.rows.filter(row=>typeof row['reportPeriod']==='string'&&String(row['reportPeriod']).length>0).length;
const replayBlockers=[
  ...(usableCashflowRows===0?[{id:'BLOCKED-DATA-STAGE7B-CASHFLOW-SEMANTICS',classification:'external_blocker',required:'PIT operating cash flow to net income values for E13 and delayed-data replay',observed:`0/${derivedCashflow.rows.length} accepted derived cashflow rows contain a usable provider-defined field`,affectedFamilies:['parameter','delayed_data','missingness','industry','size_liquidity']}]:[]),
  ...(actionRowsWithReportPeriod===0?[{id:'BLOCKED-DATA-STAGE7B-DIVIDEND-REPORT-LINEAGE',classification:'external_blocker',required:'provider-proven dividend-to-report-period lineage for E11 and counterfactual eligibility',observed:`0/${derivedActions.rows.length} accepted corporate-action rows carry reportPeriod`,affectedFamilies:['parameter','delayed_data','missingness']}]:[]),
  {id:'BLOCKED-DATA-STAGE7B-SELECTION-ORACLE',classification:'external_blocker',required:'decision-time full-universe selection/classification inputs or a replayable equivalent inside the Stage 7B value allowlist',observed:'the exact Gate 6 allowlist contains only three daily ledgers, three tax files and three journals; journals do not carry monthly full-universe scores/classifications',affectedFamilies:['parameter','execution_delay','leave_one_out','industry','size_liquidity','missingness','delayed_data']},
];
const b0Dates=new Set(b0.rows.filter(x=>x.tradeDate>='2021-10-01'&&x.tradeDate<='2024-09-30').map(x=>x.tradeDate));
const b1Dates=new Set(b1.rows.filter(x=>x.tradeDate>='2021-10-01'&&x.tradeDate<='2024-09-30').map(x=>x.tradeDate));
const calendar=[...b0Dates].filter(date=>b1Dates.has(date)).sort();
const timeDenominators=buildTimeDenominators(calendar);
const parameterDenominator=buildParameterDenominator();
const stressDenominator=buildOneAtATimeStressDenominator();
const denominator={schemaVersion:'dlv3.stage7b-denominator.v1',calendar:{count:calendar.length,first:calendar[0],last:calendar.at(-1),sha256:sha(canonicalJson(calendar))},families:[...timeDenominators,parameterDenominator,stressDenominator].map(({identities,...summary})=>summary),parameterApplicability:{R0:{corePct:'not_applicable',satelliteSell:'not_applicable'},R1:{corePct:'not_applicable',satelliteSell:'not_applicable'},R2:{corePct:'applicable',satelliteSell:'applicable'}}};
writeJson(join(out,'denominator.json'),denominator);

type LedgerPayload={arm:StudyArm;rows:LedgerRow[]};
const ledgers=new Map<StudyArm,LedgerRow[]>();
for(const arm of ['R0','R1','R2'] as const){const file=gate6Files.find(f=>f.relativePath.includes(`-${arm}-`))!;const payload=gate6.readJson<LedgerPayload>(file.relativePath,file.purpose);ledgers.set(arm,payload.rows);}

const computableFamilies=new Set(['weekly','rolling','calendar','boundary_shift']);
const windowResults: WindowStudyResult[]=timeDenominators.flatMap(set=>set.identities.map(identity=>computableFamilies.has(identity.family)?computeWindowStudy(identity,ledgers.get(identity.arm)!):({identity:identity.identity,family:identity.family,arm:identity.arm,status:'blocked_data' as const,startDate:identity.startDate??'',endDate:identity.endDate??'',observations:0,metrics:null,resultHash:sha(canonicalJson(identity))})));
const b0Points:DailyPoint[]=b0.rows.filter(x=>calendar.includes(x.tradeDate)).map(x=>({date:x.tradeDate,value:Math.round(x.close*100)}));
const b1Points:DailyPoint[]=b1.rows.filter(x=>calendar.includes(x.tradeDate)).map(x=>({date:x.tradeDate,value:Math.round(x.close*100)}));
const performance=[];
const b0Research:DatedValue[]=b0.rows.filter(x=>calendar.includes(x.tradeDate)).map(x=>({date:x.tradeDate,value:x.close}));
const b1Research:DatedValue[]=b1.rows.filter(x=>calendar.includes(x.tradeDate)).map(x=>({date:x.tradeDate,value:x.close}));
const regimes=classifyRegimes(b0Research);
for(const arm of ['R0','R1','R2'] as const){const rows=ledgers.get(arm)!;const strategy=rows.map(x=>({date:x.date,value:x.totalEquityFen}));const rowDates=new Set(rows.map(r=>r.date));const alignedB0=computeBenchmarkAlignment({strategy,benchmark:b0Points.filter(x=>rowDates.has(x.date)),expectedStrategyTradingDays:rows.length,benchmarkLabel:'B0'});const alignedB1=computeBenchmarkAlignment({strategy,benchmark:b1Points.filter(x=>rowDates.has(x.date)),expectedStrategyTradingDays:rows.length,benchmarkLabel:'B1'});const full=windowResults.find(x=>x.arm===arm&&x.family==='weekly'&&x.startDate===rows[0]!.date);performance.push({arm,fullWindow:full??null,benchmark:{B0:alignedB0,B1:alignedB1},averageCashWeight:rows.reduce((s,r)=>s+r.cashFen/r.totalEquityFen,0)/rows.length,uncertainty:fullWindowUncertainty(rows),exposure:exposureDiagnostics(rows,b0Research)});}
const summary=Object.fromEntries((['R0','R1','R2'] as const).map(arm=>{const rows=windowResults.filter(x=>x.arm===arm);return[arm,{totalReturn:summarizeWindowMetric(rows,x=>x.metrics?.totalReturn??null),sharpe:summarizeWindowMetric(rows,x=>x.metrics?.sharpe??null),maxDrawdown:summarizeWindowMetric(rows,x=>x.metrics?.maxDrawdown??null)}]}));
const comparableFamilies=new Set(['weekly','rolling','calendar','boundary_shift']);
const byArm=(arm:StudyArm):WindowStudyResult[]=>windowResults.filter(x=>x.arm===arm&&comparableFamilies.has(x.family));
const paired=[pairedWindowDeltas(byArm('R1'),byArm('R0'),'R1_minus_R0'),pairedWindowDeltas(byArm('R2'),byArm('R1'),'R2_minus_R1')];
const regimeResults=(['R0','R1','R2'] as const).map(arm=>regimePerformance({arm,rows:ledgers.get(arm)!,regimes,b0:b0Research,b1:b1Research}));

const release=freezeStrategyRelease({strategyType:'dividend_low_vol_stock_v3',version:'3.0.0-research',protocolHash:'5b9e690c63b5972097401f0ee2c16c9f5af9e114188015a776e824a57f6ad9bd',researchContractHash:'d2ac07a186d4c9cf11ae1306f7fc909f9a2296f099835bb88e0c39f99bd2090e',inputTreeDigest:'7854d56aabe2b857856ab6af21ed3fae820751dceacdff4440bab4c84f6a52df',bundle:{riskFreePolicy:STAGE7B_RISK_FREE_POLICY,center:{ttmDividendYieldPct:4,average3yDividendYieldPct:3.5,corePct:70,satelliteSell:0.55},parameterResearchIsDiagnosticOnly:true}});
const pendingParameter=parameterDenominator.identities.map(identity=>({identity:identity.identity,status:'blocked_data',blockerIds:replayBlockers.map(blocker=>blocker.id),promotionEligible:false}));
const pendingStress=stressDenominator.identities.map(identity=>({identity:identity.identity,status:'blocked_data',blockerIds:replayBlockers.map(blocker=>blocker.id),promotionEligible:false}));
writeJson(join(out,'study.json'),{schemaVersion:STAGE7B_CONTRACT_VERSION,studyId:runId,status:'blocked_data',reason:'the accepted input surface cannot reproduce the frozen full-universe counterfactual selection denominator',blockers:replayBlockers});
writeJson(join(out,'strategy-release.json'),release);
writeJson(join(out,'input-snapshot.json'),{stage7a:{runId:'DLV3-STAGE7A-R1-CODEX-20261027T090841Z',treeDigest:'7854d56aabe2b857856ab6af21ed3fae820751dceacdff4440bab4c84f6a52df',frozenManifestDigest:'96886171f325c1f9d5b431ec11cd152085d04a6a47ed6d40818f4aefeb06300e'},gate6:{runId:'P4-RUN-G6-CODEX-20261026T080500Z',payloadTreeDigest:'35ff4380dc95dcd9eca89ab6e055bd44c345cb3b6ff5c547e2feb9c11fd90018'},openTrace:[...stage7.trace(),...gate6.trace()]});
writeJson(join(out,'data-coverage.json'),{calendarDays:calendar.length,ledgerRows:Object.fromEntries([...ledgers].map(([arm,rows])=>[arm,rows.length])),proxyRows:p0.rows.length,replayCapability:{cashflowRows:derivedCashflow.rows.length,usableCashflowRows,corporateActionRows:derivedActions.rows.length,actionRowsWithReportPeriod,blockers:replayBlockers},counters:{stage7a:stage7.counters(),gate6:gate6.counters()},holdoutReads:stage7.counters().holdoutReads+gate6.counters().holdoutReads});
writeJson(join(out,'variants.json'),{centerReleaseAuditHash:release.auditHash,parameters:pendingParameter,stress:pendingStress});
writeFileSync(join(out,'daily-equity.csv'),['date,R0,R1,R2',...calendar.map(date=>[date,...(['R0','R1','R2'] as const).map(arm=>ledgers.get(arm)!.find(row=>row.date===date)?.totalEquityFen??'')].join(','))].join('\n')+'\n');
writeJson(join(out,'performance.json'),performance);
writeJson(join(out,'rolling-metrics.json'),{allResults:windowResults,rolling:windowResults.filter(x=>x.family==='rolling'),calendar:windowResults.filter(x=>x.family==='calendar'),summary});
writeJson(join(out,'start-date-sensitivity.json'),{weekly:windowResults.filter(x=>x.family==='weekly'),boundary:windowResults.filter(x=>x.family==='boundary_shift')});
writeJson(join(out,'parameter-neighborhood.json'),{status:'blocked_data',denominator:parameterDenominator,results:pendingParameter,blockers:replayBlockers});
writeJson(join(out,'regime-stability.json'),{status:'computed',rule:'B0 126d return and 60d volatility against lagged expanding median',dailyLabels:regimes,arms:regimeResults});
writeJson(join(out,'execution-stress.json'),{status:'blocked_data',denominator:stressDenominator,results:pendingStress,blockers:replayBlockers});
writeJson(join(out,'concentration-and-attribution.json'),{status:'partial',pairedWindowDeltas:paired,exposure:Object.fromEntries(performance.map(row=>[row.arm,row.exposure])),pending:['leave_one_out','largest_contributor','industry_exclusion','size_liquidity_quartiles']});
writeJson(join(out,'failed-windows.json'),{failed:windowResults.filter(x=>x.status==='blocked_data'||x.status==='out_of_range')});
writeJson(join(out,'narrative.json'),{status:'draft_partial',requiredDisclosures:['Sharpe does not imply high absolute return','cash can reduce volatility and inflate Sharpe','historical research is not a promise or trading advice','overlapping windows, start-date dependence, survivorship and multiple testing remain disclosed']});
writeJson(join(root,'STATUS.json'),{schemaVersion:'dlv3.stage7b-status.v1',runId,status:'DLV3_STAGE7_BLOCKED_DATA',complete:false,holdoutReads:0,performanceRuns:3,blockedReplayCount:pendingParameter.length+pendingStress.length+9,blockerIds:replayBlockers.map(blocker=>blocker.id)});
process.stdout.write(JSON.stringify({runId,status:'blocked_data',calendarDays:calendar.length,windowResults:windowResults.length,parameterBlocked:pendingParameter.length,stressBlocked:pendingStress.length,holdoutReads:0,blockers:replayBlockers.map(blocker=>blocker.id)})+'\n');

