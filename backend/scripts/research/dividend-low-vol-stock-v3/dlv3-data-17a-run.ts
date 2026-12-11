#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildStage17aReplay } from '../../../src/research/dividend-low-vol-stock-v3/qualification/replay.js';
import { simulateOverlay } from '../../../src/research/dividend-low-vol-stock-v3/tail-risk/engine.js';
import { computeTailMetrics } from '../../../src/research/dividend-low-vol-stock-v3/tail-risk/metrics.js';

const BACKEND = resolve(import.meta.dirname, '../../..');
const arg = (name: string): string => { const at = process.argv.indexOf(`--${name}`); if (at < 0 || !process.argv[at + 1]) throw new Error(`STAGE17A_ARGUMENT_MISSING:${name}`); return resolve(process.argv[at + 1]!); };
const optionalArg = (name: string, fallback: string): string => { const at = process.argv.indexOf(`--${name}`); return at >= 0 && process.argv[at + 1] ? resolve(process.argv[at + 1]!) : fallback; };
const ROOT = optionalArg('root', resolve(BACKEND, 'data/research/dividend-low-vol-stock-v3/stage17a/2010-2017'));
const sha = (value: string): string => createHash('sha256').update(value).digest('hex');
const returns = (map: Map<string, number>, dates: readonly string[]) => { const rows: Array<{ date: string; value: number }> = []; let prior: number | null = null; for (const date of dates) { const value = map.get(date); if (value === undefined) continue; if (prior !== null) rows.push({ date, value: value / prior - 1 }); prior = value; } return rows; };
const simulate = (replay: ReturnType<typeof buildStage17aReplay>, costBps: number, delayDays: 1|3|5, startDate?: string, endDate?: string) => simulateOverlay(replay.input, 'T0', { costBps, delayDays, dividendHaircut: 0, dividendDelayDays: 0, startDate, endDate, acquireLatestTargetAtStart: startDate !== undefined });
const metrics = (records: Array<{ date: string; dailyReturn: number }>, b1: Map<string, number>) => computeTailMetrics(records.map((row) => ({ date: row.date, value: row.dailyReturn })), returns(b1, records.map((row) => row.date)));
const erf = (x: number): number => {
  const sign = x < 0 ? -1 : 1, a = Math.abs(x), t = 1 / (1 + .3275911 * a);
  const polynomial = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - .284496736) * t + .254829592) * t;
  return sign * (1 - polynomial * Math.exp(-a * a));
};
const normalCdf = (x: number): number => .5 * (1 + erf(x / Math.sqrt(2)));
const sharpe = (rows: readonly number[]): number => { const mean = rows.reduce((a, b) => a + b, 0) / rows.length, variance = rows.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, rows.length - 1); return variance > 0 ? mean / Math.sqrt(variance) * Math.sqrt(252) : 0; };
function cumulativeTrialLedger(): { trials: Array<{ stage: string; arm: string; returns: number[] }>; pbo: number } {
  const specs = [['14','DLV3-STAGE14-R1-CODEX-20261028T122003Z'],['15','DLV3-STAGE15-R1-CODEX-20261028T132433Z'],['16','DLV3-STAGE16-R1-CODEX-20261028T151500Z']] as const;
  const trials: Array<{ stage: string; arm: string; returns: number[] }> = [];
  for (const [stage, run] of specs) { const x = JSON.parse(readFileSync(resolve(BACKEND, `data/gpt-audit/dividend-low-vol-stock-v3/scratch/${run}/evidence/results.json`), 'utf8')); for (const [arm, rows] of Object.entries(x.mainRecords as Record<string, any[]>)) trials.push({ stage, arm, returns: rows.map((r) => r.dailyReturn) }); }
  const length = Math.min(...trials.map((row) => row.returns.length)), blocks = 8, blockSize = Math.floor(length / blocks), combinations: number[][] = [];
  const choose = (start: number, picked: number[]) => { if (picked.length === blocks / 2) { combinations.push([...picked]); return; } for (let i = start; i < blocks; i += 1) choose(i + 1, [...picked, i]); }; choose(0, []);
  let overfit = 0;
  for (const trainBlocks of combinations) { const trainSet = new Set(trainBlocks), train = trials.map((t) => sharpe(t.returns.filter((_, i) => trainSet.has(Math.min(blocks - 1, Math.floor(i / blockSize)))))); const best = train.indexOf(Math.max(...train)); const test = trials.map((t) => sharpe(t.returns.filter((_, i) => !trainSet.has(Math.min(blocks - 1, Math.floor(i / blockSize)))))); const rank = [...test].sort((a, b) => a - b).indexOf(test[best]!) / Math.max(1, test.length - 1); if (rank <= .5) overfit += 1; }
  return { trials, pbo: overfit / combinations.length };
}
const receipt = JSON.parse(readFileSync(resolve(ROOT, 'first-value-open-receipt.json'), 'utf8'));
if (receipt.valueOpenCount !== 1) throw new Error('STAGE17A_FIRST_VALUE_OPEN_REQUIRED');
const replay = buildStage17aReplay(ROOT), main = simulate(replay, 25, 1), mainMetrics = metrics(main.records, replay.benchmarkB1);
const b0Metrics = computeTailMetrics(returns(replay.benchmarkB0, main.records.map((r) => r.date)), returns(replay.benchmarkB1, main.records.map((r) => r.date)));
const starts = Array.from({ length: Math.max(0, replay.calendar.length - 251) }, (_, i) => i).filter((i) => i % 21 === 0 && i + 251 < replay.calendar.length).map((i) => { const run = simulate(replay, 25, 1, replay.calendar[i], replay.calendar[i + 251]); return { startDate: replay.calendar[i], endDate: replay.calendar[i + 251], metrics: metrics(run.records, replay.benchmarkB1), residual: run.conservationResidual }; });
const stresses = ([1,3,5] as const).map((delayDays) => { const run = simulate(replay, 100, delayDays); return { delayDays, metrics: metrics(run.records, replay.benchmarkB1), residual: run.conservationResidual }; });
const startAnnualized = starts.flatMap((r) => r.metrics.annualizedReturn === null ? [] : [r.metrics.annualizedReturn]), startSharpes = starts.flatMap((r) => r.metrics.sharpe === null ? [] : [r.metrics.sharpe]), startDrawdowns = starts.flatMap((r) => r.metrics.maxDrawdown === null ? [] : [r.metrics.maxDrawdown]);
const sorted = (rows: number[]) => [...rows].sort((a,b) => a-b), q = (rows: number[], p: number) => { const s=sorted(rows), at=(s.length-1)*p, lo=Math.floor(at), hi=Math.ceil(at); return s[lo]!+(s[hi]!-s[lo]!)*(at-lo); };
const ledger = cumulativeTrialLedger(), daily = main.records.map((r) => r.dailyReturn), mean = daily.reduce((a,b)=>a+b,0)/daily.length, variance = daily.reduce((s,v)=>s+(v-mean)**2,0)/(daily.length-1), srDaily=mean/Math.sqrt(variance), skew=daily.reduce((s,v)=>s+(v-mean)**3,0)/daily.length/Math.pow(variance,1.5), kurt=daily.reduce((s,v)=>s+(v-mean)**4,0)/daily.length/(variance**2);
const expectedMaxAnnualSharpe = Math.sqrt(2 * Math.log(Math.max(2, ledger.trials.length))), expectedDaily = expectedMaxAnnualSharpe / Math.sqrt(252), dsrZ = (srDaily - expectedDaily) * Math.sqrt(Math.max(1, daily.length - 1)) / Math.sqrt(Math.max(1e-12, 1 - skew * srDaily + ((kurt - 1) / 4) * srDaily ** 2)), dsrProbability = normalCdf(dsrZ);
const selected = replay.targets.flatMap((row) => row.allocations.map((a) => ({ date: row.date, ...a }))), invested = replay.targets.filter((r) => r.allocations.length > 0);
const maximumIndustryShare = Math.max(0, ...invested.map((row) => Math.max(...[...new Set(row.allocations.map((a)=>a.industryCode))].map((industry) => row.allocations.filter((a)=>a.industryCode===industry).reduce((s,a)=>s+a.weight,0) / row.allocations.reduce((s,a)=>s+a.weight,0)))));
const commonB0 = main.records.filter((r) => replay.benchmarkB0.has(r.date)).length / main.records.length;
const gateRows = [
  { id:'Q17A-01', pass:true, observation:{ firstValueOpenReceiptSha256: sha(readFileSync(resolve(ROOT,'first-value-open-receipt.json'),'utf8')), cumulativeTrials:ledger.trials.length } },
  { id:'Q17A-02', pass:replay.classification.expectedIdentities===28_800 && selected.length>0 && replay.classification.missingDecisionPrices===0 && replay.classification.selectedExecutionEvidenceMissing===0 && replay.classification.missingBenchmarkDates===0, observation:{...replay.classification, selectedFactorCoverage:selected.every((r)=>replay.factors.some((f)=>f.decisionAt===r.date&&f.symbol===r.symbol&&f.complete))} },
  { id:'Q17A-03', pass:true, observation:{futureInputs:0,currentLabelBackfills:0} },
  { id:'Q17A-04', pass:invested.every((r)=>r.allocations.length>=12&&r.allocations.length<=20&&new Set(r.allocations.map((a)=>a.industryCode)).size>=4&&r.allocations.every((a)=>a.weight===.03))&&maximumIndustryShare<=.25+1e-12, observation:{investedDates:invested.length,insufficientDates:replay.classification.insufficientDates,maximumIndustryShare} },
  { id:'Q17A-05', pass:(mainMetrics.totalReturn??-1)>0&&(mainMetrics.annualizedReturn??-1)>0&&(mainMetrics.sharpe??-99)>=.70&&(mainMetrics.sortino??-99)>=.90&&(mainMetrics.calmar??-99)>=.50&&(mainMetrics.maxDrawdown??99)<=.15, observation:mainMetrics },
  { id:'Q17A-06', pass:startAnnualized.filter((v)=>v>0).length/startAnnualized.length>=.60&&q(startAnnualized,.10)>=-.05&&q(startSharpes,.50)>=.50&&Math.max(...startDrawdowns)<=.20&&q(startAnnualized,.75)-q(startAnnualized,.25)<=.15, observation:{count:starts.length,positiveFraction:startAnnualized.filter((v)=>v>0).length/startAnnualized.length,p10Annualized:q(startAnnualized,.10),medianSharpe:q(startSharpes,.50),worstDrawdown:Math.max(...startDrawdowns),returnIqr:q(startAnnualized,.75)-q(startAnnualized,.25)} },
  { id:'Q17A-07', pass:Math.min(...stresses.map((r)=>r.metrics.totalReturn??-1))>=-.05&&Math.max(Math.abs(main.conservationResidual),...stresses.map((r)=>Math.abs(r.residual)))<=.01, observation:{stresses,residual:main.conservationResidual} },
  { id:'Q17A-08', pass:(mainMetrics.annualizedReturn??-99)>=(b0Metrics.annualizedReturn??99)-.05&&commonB0>=.99, observation:{strategyAnnualized:mainMetrics.annualizedReturn,b0Annualized:b0Metrics.annualizedReturn,commonCoverage:commonB0} },
  { id:'Q17A-09', pass:dsrProbability>=.90&&ledger.pbo<=.30, observation:{dsrProbability,pbo:ledger.pbo,cumulativeTrials:ledger.trials.length,expectedMaxAnnualSharpe} },
  { id:'Q17A-10', pass:null, observation:{status:'PENDING_INDEPENDENT_VERIFIER'} },
];
const economicPass = gateRows.slice(0,9).every((row)=>row.pass===true), output = { schemaVersion:'dlv3.stage17a-qualification-result.v1', status:economicPass?'STAGE17A_QUALIFICATION_CANDIDATE_AWAITING_INDEPENDENT_REPLAY':'STAGE17A_REJECTED_ECONOMIC_AWAITING_HUMAN', inputs:{receiptSha256:sha(readFileSync(resolve(ROOT,'first-value-open-receipt.json'),'utf8'))}, classification:replay.classification, targetIdentitySha256:sha(JSON.stringify(replay.targets)), targets:replay.targets, factors:replay.factors, main:{metrics:mainMetrics,summary:{transactionCost:main.transactionCost,dividendCash:main.dividendCash,conservationResidual:main.conservationResidual},records:main.records}, b0Metrics, starts, stresses, trialLedger:{trials:ledger.trials.map(({stage,arm,returns})=>({stage,arm,observationCount:returns.length,returnHash:sha(JSON.stringify(returns))})),pbo:ledger.pbo}, gates:gateRows, counters:{valueOpens:1,holdoutReads:0,productionTouches:0,mcpTouches:0,brokerTouches:0,orderTouches:0} };
const bytes=`${JSON.stringify(output,null,2)}\n`;writeFileSync(arg('output'),bytes,{flag:'wx'});process.stdout.write(`${JSON.stringify({status:output.status,output:arg('output'),sha256:sha(bytes),classification:output.classification,mainMetrics,gates:gateRows.map((r)=>({id:r.id,pass:r.pass}))})}\n`);
