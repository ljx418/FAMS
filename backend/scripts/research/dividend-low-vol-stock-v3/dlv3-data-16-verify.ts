#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadStage14Input } from './dlv3-data-14-common.js';
const arg = (n: string) => { const i = process.argv.indexOf(`--${n}`), v = i < 0 ? null : process.argv[i + 1]; if (!v)
    throw new Error(`missing --${n}`); return resolve(v); }, result = JSON.parse(readFileSync(arg('results'), 'utf8')), denBytes = readFileSync(arg('denominator')), den = JSON.parse(denBytes.toString('utf8')), stage14 = JSON.parse(readFileSync(arg('stage14'), 'utf8')), replay = JSON.parse(readFileSync(arg('replay'), 'utf8')), findings: string[] = [];
const check = (v: boolean, c: string) => { if (!v)
    findings.push(c); }, sha = (v: Buffer | string) => createHash('sha256').update(v).digest('hex'), canon = (v: any): string => v === null || typeof v !== 'object' ? JSON.stringify(v) : Array.isArray(v) ? `[${v.map(canon).join(',')}]` : `{${Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => `${JSON.stringify(k)}:${canon(x)}`).join(',')}}`, pct = (value: number, all: number[]) => all.length === 1 ? .5 : (all.filter(v => v < value).length + .5 * (all.filter(v => v === value).length - 1)) / (all.length - 1), quantile = (v: number[], p: number) => { const a = [...v].sort((x, y) => x - y), i = (a.length - 1) * p, l = Math.floor(i), h = Math.ceil(i); return a[l] + (a[h] - a[l]) * (i - l); };
const loaded = loadStage14Input(), classes = new Map(replay.classificationRows.map((r: any) => [`${r.decisionAt}|${r.symbol}`, r])), decisions = replay.snapshots.slice(0, stage14.targetSurfaces.U0.length).map((r: any) => r.decisionAt), factorRows: any[] = [], targets: any = { X0: stage14.targetSurfaces.U2, X1: [], X2: [], X3: [] };
check(!replay.classificationRows.some((row: any) => row.evaluations.some((e: any) => e.availableAtMax !== null && e.availableAtMax !== undefined && e.availableAtMax > row.decisionAt)), 'FUTURE_FACTOR_INPUT');
const alloc = (date: string, rows: any[]) => { let total = 0; const ind = new Map<string, number>(), allocations = []; for (const r of [...rows].sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol))) {
    const used = ind.get(r.industryCode) ?? 0;
    if (used + .03 > .15 + 1e-12 || total + .03 > .6 + 1e-12)
        continue;
    allocations.push({ ...r, weight: .03 });
    ind.set(r.industryCode, used + .03);
    total += .03;
    if (allocations.length === 20)
        break;
} return { date, allocations }; };
for (let i = 0; i < stage14.targetSurfaces.U0.length; i++) {
    const base = stage14.targetSurfaces.U0[i], decisionAt = decisions[i];
    let di = -1;
    for (let j = 0; j < loaded.input.calendar.length && loaded.input.calendar[j] <= decisionAt; j++)
        di = j;
    const raw = [];
    for (const b of base.allocations) {
        const c: any = classes.get(`${decisionAt}|${b.symbol}`);
        if (!c) {
            findings.push('CLASSIFICATION_MISSING');
            continue;
        }
        const by = new Map(c.evaluations.map((e: any) => [e.identity.fieldId, e])), n = (id: string) => { const e: any = by.get(id); return typeof e?.value === 'number' && Number.isFinite(e.value) ? e.value : null; }, e13: any = by.get('E13'), cash = e13?.reasonCode === 'OCF_TO_NET_INCOME_FINANCIAL_EXEMPT' && e13?.evidenceState === 'verified' ? .5 : n('E13'), d21 = loaded.input.calendar[di - 21], d252 = loaded.input.calendar[di - 252], c21 = loaded.input.closes.get(b.symbol)?.get(d21), c252 = loaded.input.closes.get(b.symbol)?.get(d252);
        raw.push({ symbol: b.symbol, industryCode: b.industryCode, states: Object.fromEntries(['E06', 'E08', 'E10', 'E11', 'E12', 'E13', 'E16', 'E17'].map(id => [id, (by.get(id) as any)?.evidenceState ?? 'missing'])), yield: n('E06'), payout: n('E11'), growth: n('E12'), cash: cash === null ? null : Math.max(0, Math.min(2, cash)) / 2, evidence: n('E17'), cap: n('E10'), momentum: c21 && c252 ? c21 / c252 - 1 : null, lowVol: n('E16'), leader: n('E08') });
    }
    const c1: any[] = raw.filter(r => [r.yield, r.payout, r.growth, r.cash, r.evidence].every(v => v !== null));
    const c2: any[] = raw.filter(r => [r.yield, r.cap, r.momentum, r.lowVol, r.leader].every(v => v !== null));
    const vals = (rows: any[], k: string) => rows.map(r => r[k]);
    const s1 = new Map(c1.map(r => [r.symbol, .3 * r.cash + .25 * Math.max(0, 1 - Math.abs(r.payout - .5) / .5) + .2 * pct(Math.max(-.2, Math.min(.3, r.growth)), c1.map(x => Math.max(-.2, Math.min(.3, x.growth)))) + .15 * pct(r.evidence, vals(c1, 'evidence')) + .1 * pct(r.yield, vals(c1, 'yield'))]));
    const s2 = new Map(c2.map(r => [r.symbol, .35 * pct(r.yield, vals(c2, 'yield')) + .15 * (1 - pct(r.cap, vals(c2, 'cap'))) + .25 * pct(r.momentum, vals(c2, 'momentum')) + .15 * pct(r.lowVol, vals(c2, 'lowVol')) + .1 * pct(r.leader, vals(c2, 'leader'))]));
    targets.X1.push(alloc(base.date, raw.flatMap(r => s1.has(r.symbol) ? [{ symbol: r.symbol, industryCode: r.industryCode, score: s1.get(r.symbol) }] : [])));
    targets.X2.push(alloc(base.date, raw.flatMap(r => s2.has(r.symbol) ? [{ symbol: r.symbol, industryCode: r.industryCode, score: s2.get(r.symbol) }] : [])));
    targets.X3.push(alloc(base.date, raw.flatMap(r => s1.has(r.symbol) && s2.has(r.symbol) ? [{ symbol: r.symbol, industryCode: r.industryCode, score: .5 * (s1.get(r.symbol) as number) + .5 * (s2.get(r.symbol) as number) }] : [])));
    for (const r of raw)
        factorRows.push({ decisionAt, targetDate: base.date, symbol: r.symbol, industryCode: r.industryCode, x1: s1.get(r.symbol) ?? null, x2: s2.get(r.symbol) ?? null, x3: s1.has(r.symbol) && s2.has(r.symbol) ? .5 * (s1.get(r.symbol) as number) + .5 * (s2.get(r.symbol) as number) : null, states: r.states });
}
const core = structuredClone(result);
delete core.reportBindingSha256;
check(result.reportBindingSha256 === sha(canon(core)), 'REPORT_BINDING');
check(result.denominator.sha256 === sha(denBytes) && den.totalCount === den.cases.length && result.cases.length === den.totalCount, 'DENOMINATOR');
const ids = den.cases.map(canon);
check(new Set(ids).size === ids.length && sha([...ids].sort().join('\n') + '\n') === den.identitySetSha256, 'DENOMINATOR_IDENTITY');
check(result.cases.every((r: any, i: number) => r.identity === canon(r.case) && r.identity === canon(den.cases[i])), 'CASE_EXACT_SET');
check(result.informationBoundary.historicalMaximumFactDate === '2024-09-30' && result.informationBoundary.exposedWindowReads === 0 && result.informationBoundary.productionReads === 0, 'BOUNDARY');
check(canon(result.factors) === canon(factorRows), 'FACTOR_REBUILD');
for (const arm of ['X0', 'X1', 'X2', 'X3']) {
    check(canon(result.targetSurfaces[arm]) === canon(targets[arm]), `TARGET_REBUILD_${arm}`);
    check(result.targetHashes[arm] === sha(canon(result.targetSurfaces[arm])), `TARGET_HASH_${arm}`);
    const returns = result.mainRecords[arm].map((r: any) => r.dailyReturn);
    let w = 1, peak = 1, dd = 0;
    for (const r of returns) {
        w *= 1 + r;
        peak = Math.max(peak, w);
        dd = Math.max(dd, 1 - w / peak);
    }
    const avg = returns.reduce((a: number, b: number) => a + b, 0) / returns.length, vol = Math.sqrt(returns.reduce((a: number, b: number) => a + (b - avg) ** 2, 0) / (returns.length - 1)) * Math.sqrt(252), down = Math.sqrt(returns.reduce((a: number, b: number) => a + Math.min(b, 0) ** 2, 0) / returns.length) * Math.sqrt(252), m = result.mainSummaries[arm].metrics;
    check(Math.abs(m.totalReturn - (w - 1)) < 1e-10 && Math.abs(m.annualizedReturn - (w ** (252 / returns.length) - 1)) < 1e-10 && Math.abs(m.sharpe - avg * 252 / vol) < 1e-10 && Math.abs(m.sortino - avg * 252 / down) < 1e-10 && Math.abs(m.maxDrawdown - dd) < 1e-10, `METRIC_${arm}`);
}
const by = (a: string, t: string) => result.cases.filter((r: any) => r.case.arm === a && r.case.type === t), arms = ['X0', 'X1', 'X2', 'X3'], rebuilt: any = {}, diagnostics: any = {}, x0 = result.mainSummaries.X0;
for (const arm of arms) {
    const s = result.mainSummaries[arm], m = s.metrics, starts = by(arm, 'independentStart').filter((r: any) => r.case.horizon === 252), annual = starts.map((r: any) => r.metrics.annualizedReturn).filter(Number.isFinite), sharpes = starts.map((r: any) => r.metrics.sharpe).filter(Number.isFinite), dds = starts.map((r: any) => r.metrics.maxDrawdown).filter(Number.isFinite), delays = by(arm, 'rebalanceDelay').map((r: any) => r.metrics.totalReturn), combined = by(arm, 'combined').map((r: any) => r.summary.lossFraction), f100 = by(arm, 'friction').find((r: any) => r.case.bps === 100)?.metrics.totalReturn, h100 = by(arm, 'dividendHaircut').find((r: any) => r.case.fraction === 1)?.metrics.totalReturn, alias = sha(canon(targets[arm])) === sha(canon(targets.X0)), dom = x0.metrics.annualizedReturn >= m.annualizedReturn && x0.metrics.maxDrawdown <= m.maxDrawdown && x0.metrics.es95 >= m.es95 && x0.annualizedTurnover <= s.annualizedTurnover && [x0.metrics.annualizedReturn > m.annualizedReturn, x0.metrics.maxDrawdown < m.maxDrawdown, x0.metrics.es95 > m.es95, x0.annualizedTurnover < s.annualizedTurnover].some(Boolean), distinct = new Set(result.mainRecords[arm].flatMap((r: any) => r.holdings.map((h: any) => h.symbol))).size, industries = new Set(result.mainRecords[arm].flatMap((r: any) => r.holdings.map((h: any) => h.industryCode))).size, iv = new Map<string, number>();
    let eq = 0;
    for (const r of result.mainRecords[arm])
        for (const h of r.holdings) {
            iv.set(h.industryCode, (iv.get(h.industryCode) ?? 0) + h.weight);
            eq += h.weight;
        }
    const mi = Math.max(0, ...iv.values()) / Math.max(eq, 1e-12), boots = by(arm, 'bootstrap').map((r: any) => r.summary), factorOK = canon(result.factors) === canon(factorRows) && targets[arm].every((t: any) => t.allocations.length <= 20 && t.allocations.reduce((a: number, r: any) => a + r.weight, 0) <= .6 + 1e-12 && [...new Set(t.allocations.map((r: any) => r.industryCode))].every(i => t.allocations.filter((r: any) => r.industryCode === i).reduce((a: number, r: any) => a + r.weight, 0) <= .15 + 1e-12));
    diagnostics[arm] = { distinctHoldings: distinct, distinctIndustries: industries, maximumTimeWeightedIndustryShare: mi };
    rebuilt[arm] = [{ id: 1, pass: m.annualizedReturn >= .08 && (result.b1.annualizedReturn === null || result.b1.annualizedReturn <= 0 || m.annualizedReturn >= .7 * result.b1.annualizedReturn) }, { id: 2, pass: m.sharpe >= 1.1 && m.sortino >= 1.3 && m.calmar >= 1 && m.maxDrawdown <= .1 }, { id: 3, pass: Math.max(...combined) <= .25 }, { id: 4, pass: annual.filter((v: number) => v > 0).length / annual.length >= .8 && quantile(annual, .1) >= 0 && quantile(sharpes, .5) >= .75 && quantile(dds, .9) <= .12 && Math.max(...dds) <= .15 && quantile(annual, .75) - quantile(annual, .25) <= .1 }, { id: 5, pass: Math.min(...delays) > 0 && Math.min(...delays) >= .7 * delays[0] && f100 >= 0 && h100 >= 0 }, { id: 6, pass: s.averageEquityExposure >= .25 && s.averageEquityExposure <= .65 && s.capitalEfficiency >= .15 && s.turnoverEfficiency >= .05 }, { id: 7, pass: starts.every((r: any) => !(r.metrics.totalReturn < 0 && r.metrics.maxDrawdown > .1)) }, { id: 8, pass: Math.abs(s.conservationResidual) <= .01 && factorOK }, { id: 9, pass: arm !== 'X0' && !alias && !dom }, { id: 10, pass: distinct >= 12 && industries >= 3 && mi <= .25 }, { id: 11, pass: boots.every((b: any) => b.probabilityOfLoss <= .25 && b.es01 >= -.2) }, { id: 12, pass: factorOK }];
    check(canon(result.gates[arm]) === canon(rebuilt[arm]), `GATE_REBUILD_${arm}`);
}
check(canon(result.gateDiagnostics) === canon(diagnostics), 'GATE_DIAGNOSTICS_REBUILD');
const candidates = arms.filter(a => a !== 'X0' && rebuilt[a].every((g: any) => g.pass));
check(canon(candidates) === canon(result.candidates), 'CANDIDATE_REBUILD');
check(result.status === (candidates.length ? 'ORTHOGONAL_ALPHA_RESEARCH_CANDIDATE_AWAITING_FORWARD_SHADOW' : 'ORTHOGONAL_ALPHA_NOT_ESTABLISHED_AWAITING_HUMAN'), 'TERMINAL');
check(result.forwardShadow.status === 'NOT_STARTED_REQUIRES_FUTURE_UNEXPOSED_WINDOW', 'FORWARD_SHADOW_BOUNDARY');
const report = { schemaVersion: 'dlv3.stage16-verification.v1', status: findings.length ? 'FAILED' : 'VERIFIED', productionImports: 0, factorRebuild: true, targetRebuild: ['X0', 'X1', 'X2', 'X3'], gateRebuild: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], findings };
writeFileSync(arg('output'), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ status: report.status, findings: findings.length }));
if (findings.length)
    process.exitCode = 1;
