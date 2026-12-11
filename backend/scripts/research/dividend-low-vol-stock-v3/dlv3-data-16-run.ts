#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { simulateOverlay, type DailyRecord, type SimulationConfig, type SimulationResult } from '../../../src/research/dividend-low-vol-stock-v3/tail-risk/engine.js';
import { computeTailMetrics, quantile, type DatedReturn } from '../../../src/research/dividend-low-vol-stock-v3/tail-risk/metrics.js';
import type { Stage16Arm } from '../../../src/research/dividend-low-vol-stock-v3/orthogonal-alpha/targets.js';
import { arg, canonical, loadStage16Input, sha256 } from './dlv3-data-16-common.js';
const arms: Stage16Arm[] = ['X0', 'X1', 'X2', 'X3'], denPath = arg('denominator'), out = arg('output'), denBytes = readFileSync(denPath), den = JSON.parse(denBytes.toString('utf8')) as any, input = loadStage16Input();
if (!den.builtBeforeResultOpen || den.totalCount !== den.cases.length || den.factorIdentityCount !== input.factors.length || Object.entries(den.inputs).some(([k, v]) => (input.identities as any)[k] !== v))
    throw new Error('STAGE16_DENOMINATOR_BINDING');
const benchmark: DatedReturn[] = input.loaded.benchmarkRows.map((r, i) => ({ date: r.tradeDate, value: i ? r.close / input.loaded.benchmarkRows[i - 1]!.close - 1 : 0 })), b1 = computeTailMetrics(benchmark, benchmark), base: SimulationConfig = { costBps: 5, delayDays: 0, dividendHaircut: 0, dividendDelayDays: 0 }, simulate = (arm: Stage16Arm, c: SimulationConfig): SimulationResult => simulateOverlay({ ...input.loaded.input, targets: input.targets[arm] }, 'T3', c), metrics = (r: DailyRecord[]) => computeTailMetrics(r.map(x => ({ date: x.date, value: x.dailyReturn })), benchmark), summary = (s: SimulationResult) => { const m = metrics(s.records), ex = s.records.reduce((a, r) => a + r.equityExposure, 0) / s.records.length, to = s.records.reduce((a, r) => a + r.oneWayTurnover, 0) * 252 / s.records.length; return { metrics: m, averageEquityExposure: ex, annualizedTurnover: to, capitalEfficiency: m.annualizedReturn === null ? null : m.annualizedReturn / ex, turnoverEfficiency: m.annualizedReturn === null || to <= 0 ? null : m.annualizedReturn / to, conservationResidual: s.conservationResidual, transactionCost: s.transactionCost }; };
const main = new Map(arms.map(a => [a, simulate(a, base)])), mainSummaries: Record<Stage16Arm, any> = Object.fromEntries(arms.map(a => [a, summary(main.get(a)!)])) as Record<Stage16Arm, any>;
const bootstrap = (records: DailyRecord[], blockLength: number, seed: number) => { let state = seed >>> 0; const rand = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 2 ** 32; }, values: number[] = []; for (let p = 0; p < 10000; p++) {
    let w = 1, n = 0;
    while (n < 252) {
        const start = Math.floor(rand() * records.length);
        for (let j = 0; j < blockLength && n < 252; j++, n++)
            w *= 1 + records[(start + j) % records.length]!.dailyReturn;
    }
    values.push(w - 1);
} values.sort((a, b) => a - b); const p01 = quantile(values, .01)!; return { probabilityOfLoss: values.filter(v => v < 0).length / values.length, p01, es01: values.filter(v => v <= p01).reduce((a, b) => a + b, 0) / values.filter(v => v <= p01).length }; };
const cases: any[] = [];
for (const item of den.cases) {
    let sim: SimulationResult | null = null, caseSummary: any = null;
    if (item.type === 'main')
        sim = main.get(item.arm)!;
    else if (item.type === 'independentStart') {
        const i = input.loaded.input.calendar.indexOf(item.startDate);
        sim = simulate(item.arm, { ...base, startDate: item.startDate, endDate: input.loaded.input.calendar[i + item.horizon - 1], acquireLatestTargetAtStart: true });
    }
    else if (item.type === 'calendarYear') {
        const dates = input.loaded.input.calendar.filter(d => d.startsWith(String(item.year)));
        sim = simulate(item.arm, { ...base, startDate: dates[0], endDate: dates.at(-1), acquireLatestTargetAtStart: true });
    }
    else if (item.type === 'rebalanceDelay')
        sim = simulate(item.arm, { ...base, delayDays: item.days });
    else if (item.type === 'friction')
        sim = simulate(item.arm, { ...base, costBps: item.bps });
    else if (item.type === 'dividendHaircut')
        sim = simulate(item.arm, { ...base, dividendHaircut: item.fraction });
    else if (item.type === 'combined') {
        const r = main.get(item.arm)!.records.find(x => x.date === item.holdingDate)!;
        const largest = Math.max(0, ...r.holdings.map(h => h.weight)), remaining = Math.max(0, r.equityExposure - largest), future = main.get(item.arm)!.records.filter(x => x.date > item.holdingDate).reduce((a, x) => a + x.dividendCash, 0) / r.value;
        caseSummary = { lossFraction: largest + remaining * .25 + future + remaining * .75 * .01 };
    }
    else if (item.type === 'bootstrap')
        caseSummary = bootstrap(main.get(item.arm)!.records, item.blockLength, item.seed);
    else
        throw new Error(`STAGE16_CASE:${item.type}`);
    cases.push({ identity: canonical(item), case: item, terminal: 'evaluated', ...(sim ? { metrics: metrics(sim.records), summary: summary(sim) } : { summary: caseSummary }) });
}
const by = (a: string, t: string) => cases.filter(r => r.case.arm === a && r.case.type === t), gates: any = {}, gateDiagnostics: any = {}, x0 = mainSummaries.X0;
for (const arm of arms) {
    const s = (mainSummaries as any)[arm], m = s.metrics, starts = by(arm, 'independentStart').filter((r: any) => r.case.horizon === 252), annual = starts.map((r: any) => r.metrics.annualizedReturn).filter(Number.isFinite), sharpes = starts.map((r: any) => r.metrics.sharpe).filter(Number.isFinite), dds = starts.map((r: any) => r.metrics.maxDrawdown).filter(Number.isFinite), delays = by(arm, 'rebalanceDelay').map((r: any) => r.metrics.totalReturn), combined = by(arm, 'combined').map((r: any) => r.summary.lossFraction), f100 = by(arm, 'friction').find((r: any) => r.case.bps === 100)?.metrics.totalReturn, h100 = by(arm, 'dividendHaircut').find((r: any) => r.case.fraction === 1)?.metrics.totalReturn, alias = sha256(canonical(input.targets[arm])) === sha256(canonical(input.targets.X0)), dominated = x0.metrics.annualizedReturn >= m.annualizedReturn && x0.metrics.maxDrawdown <= m.maxDrawdown && x0.metrics.es95 >= m.es95 && x0.annualizedTurnover <= s.annualizedTurnover && [x0.metrics.annualizedReturn > m.annualizedReturn, x0.metrics.maxDrawdown < m.maxDrawdown, x0.metrics.es95 > m.es95, x0.annualizedTurnover < s.annualizedTurnover].some(Boolean), distinct = new Set(main.get(arm)!.records.flatMap(r => r.holdings.map(h => h.symbol))).size, industries = new Set(main.get(arm)!.records.flatMap(r => r.holdings.map(h => h.industryCode))).size, industryValue = new Map<string, number>();
    let equity = 0;
    for (const r of main.get(arm)!.records)
        for (const h of r.holdings) {
            industryValue.set(h.industryCode, (industryValue.get(h.industryCode) ?? 0) + h.weight);
            equity += h.weight;
        }
    const maxIndustry = Math.max(0, ...industryValue.values()) / Math.max(equity, 1e-12), boots = by(arm, 'bootstrap').map((r: any) => r.summary), factorOK = input.factors.length === den.factorIdentityCount && input.targets[arm].every(t => t.allocations.length <= 20 && t.allocations.reduce((a, r) => a + r.weight, 0) <= .6 + 1e-12 && [...new Set(t.allocations.map(r => r.industryCode))].every(i => t.allocations.filter(r => r.industryCode === i).reduce((a, r) => a + r.weight, 0) <= .15 + 1e-12));
    gateDiagnostics[arm] = { distinctHoldings: distinct, distinctIndustries: industries, maximumTimeWeightedIndustryShare: maxIndustry };
    gates[arm] = [{ id: 1, pass: m.annualizedReturn >= .08 && (b1.annualizedReturn === null || b1.annualizedReturn <= 0 || m.annualizedReturn >= .7 * b1.annualizedReturn) }, { id: 2, pass: m.sharpe >= 1.1 && m.sortino >= 1.3 && m.calmar >= 1 && m.maxDrawdown <= .1 }, { id: 3, pass: Math.max(...combined) <= .25 }, { id: 4, pass: annual.filter((v: number) => v > 0).length / annual.length >= .8 && quantile(annual, .1)! >= 0 && quantile(sharpes, .5)! >= .75 && quantile(dds, .9)! <= .12 && Math.max(...dds) <= .15 && quantile(annual, .75)! - quantile(annual, .25)! <= .1 }, { id: 5, pass: Math.min(...delays) > 0 && Math.min(...delays) >= .7 * delays[0] && f100 >= 0 && h100 >= 0 }, { id: 6, pass: s.averageEquityExposure >= .25 && s.averageEquityExposure <= .65 && s.capitalEfficiency >= .15 && s.turnoverEfficiency >= .05 }, { id: 7, pass: starts.every((r: any) => !(r.metrics.totalReturn < 0 && r.metrics.maxDrawdown > .1)) }, { id: 8, pass: Math.abs(s.conservationResidual) <= .01 && factorOK }, { id: 9, pass: arm !== 'X0' && !alias && !dominated }, { id: 10, pass: distinct >= 12 && industries >= 3 && maxIndustry <= .25 }, { id: 11, pass: boots.every((b: any) => b.probabilityOfLoss <= .25 && b.es01 >= -.2) }, { id: 12, pass: factorOK }];
}
const candidates = arms.filter(a => a !== 'X0' && gates[a].every((g: any) => g.pass)), status = candidates.length ? 'ORTHOGONAL_ALPHA_RESEARCH_CANDIDATE_AWAITING_FORWARD_SHADOW' : 'ORTHOGONAL_ALPHA_NOT_ESTABLISHED_AWAITING_HUMAN', core = { schemaVersion: 'dlv3.stage16-results.v1', status, inputs: input.identities, denominator: { sha256: sha256(denBytes), totalCount: den.totalCount, identitySetSha256: den.identitySetSha256, factorIdentityCount: den.factorIdentityCount }, informationBoundary: { historicalMaximumFactDate: '2024-09-30', exposedWindowReads: 0, productionReads: 0 }, factors: input.factors, targetSurfaces: input.targets, targetHashes: Object.fromEntries(arms.map(a => [a, sha256(canonical(input.targets[a]))])), mainSummaries, mainRecords: Object.fromEntries(arms.map(a => [a, main.get(a)!.records])), b1, cases, gates, gateDiagnostics, candidates, forwardShadow: { status: 'NOT_STARTED_REQUIRES_FUTURE_UNEXPOSED_WINDOW', minimumMonths: 6, preferredMonths: 12, earliestAllowedDate: '2026-10-01' }, weightedScoreUsed: false }, payload = { ...core, reportBindingSha256: sha256(canonical(core)) };
writeFileSync(out, `${JSON.stringify(payload, null, 2)}\n`);
console.log(JSON.stringify({ status, candidates, cases: cases.length, factors: input.factors.length, main: mainSummaries, failedGates: Object.fromEntries(arms.map(a => [a, gates[a].filter((g: any) => !g.pass).map((g: any) => g.id)])) }));
