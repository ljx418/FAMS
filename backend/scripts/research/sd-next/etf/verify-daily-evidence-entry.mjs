import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';

// Load the actual service, registry, RRG and factory modules. Only external
// infrastructure ports are replaced. Unlisted imports fail closed.
const origin = new URL('../../../../src/services/relative-rotation/', import.meta.url);
const allowed = new Set([
  'industryEtfDailyEvidence.ts', 'industryEtfRegistry.ts', 'industryEtfRotationBacktestService.ts',
  'industryEtfTrendBacktest.ts', 'industryEtfGuardedRrgBacktest.ts', 'relativeRotationService.ts',
]);
const stub = source => 'data:text/javascript,' + encodeURIComponent(source);
const blocked = '() => { throw new Error("UNEXPECTED_EXTERNAL_PORT") }';
const stubs = new Map([
  ['../../db/prisma.js', 'export const prisma = globalThis.etfFixturePrisma;'],
  ['../../utils/user.js', 'export const ensureUser = globalThis.etfFixtureEnsureUser;'],
  ['../../utils/stockUtils.js', `export const getSmartChinaIndexHistory = ${blocked}; export const getSmartQfqStockHistory = ${blocked};`],
  ['../market-data/marketBarCacheService.js', 'export const marketBarCacheService = {};'],
]);
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (!context.parentURL?.startsWith(origin.href)) return nextResolve(specifier, context);
    if (stubs.has(specifier)) return { url: stub(stubs.get(specifier)), shortCircuit: true };
    if (['node:crypto', 'node:zlib', 'node:fs/promises', 'node:path'].includes(specifier)) return nextResolve(specifier, context);
    const filename = specifier.replace(/^\.\//, '').replace(/\.js$/, '.ts');
    assert.ok(allowed.has(filename), `Unexpected module: ${specifier}`);
    return nextResolve(new URL(filename, origin).href, context);
  },
});

const userId = 'synthetic-user', studyId = 'synthetic-study';
const codes = ['900001', '900002', '900003', '900004', '900005', '900006'];
const [unranked, suspended, stopped, , , challenger] = codes;
const names = ['合成半导体', '合成机器人', '合成光伏', '合成银行', '合成消费', '合成生物医药'];
const study = { market: 'CN', targets: codes.map((symbol, i) => ({ symbol, name: names[i], kind: 'equity' })) };
const calls = [];
globalThis.etfFixturePrisma = {
  relativeRotationResearchStudy: {
    findFirst(query) {
      calls.push(query.select ? 'daily.study' : 'legacy.study');
      assert.deepEqual(query.where, { id: studyId, userId });
      return study;
    },
    findMany(query) {
      calls.push('registry');
      assert.deepEqual(query, { where: { userId, market: 'CN' }, include: { targets: true } });
      return [study];
    },
  },
  marketBarCanonical: { async findMany() { calls.push('legacy.canonical'); throw new Error('LEGACY_CANONICAL_SENTINEL'); } },
};
globalThis.etfFixtureEnsureUser = (port, id) => {
  assert.equal(port, globalThis.etfFixturePrisma);
  assert.equal(id, userId);
  calls.push('legacy.ensureUser');
};

const { industryEtfRotationBacktestService: service } = await import(new URL('industryEtfRotationBacktestService.ts', origin));
const { dailyCounterfactual, dailyEvidenceVersion } = await import(new URL('industryEtfDailyEvidence.ts', origin));
const { createGuardedRrgSimulator, adaptiveMainWaveRrgDefaults: p } = await import(new URL('industryEtfGuardedRrgBacktest.ts', origin));
const { buildRelativeRotationSeries } = await import(new URL('relativeRotationService.ts', origin));
const calendar = [];
for (let offset = 5; calendar.length < 395; offset++) {
  const date = new Date(Date.UTC(2099, 0, offset));
  if (date.getUTCDay() >= 1 && date.getUTCDay() <= 5) calendar.push(date.toISOString().slice(0, 10));
}
const first = calendar.findIndex((date, i) => i >= 370 && new Date(date).getUTCDay() === 1);
const dates = calendar.slice(first, first + 8);
const [, , , , friday, weekTwo, stopDay, resumeDay] = dates;
const price = (symbol, i) => symbol === challenger
  ? 24 - i / 100 + (i >= first + 4 ? 3 + (i - first - 4) / 20 : 0)
  : 12 + i * .015 + codes.indexOf(symbol) / 10;
const bars = (symbol, end) => calendar.slice(0, end + 1).map((date, i) => {
  const close = symbol === 'benchmark' ? 20 + i / 40 : price(symbol, i);
  return { date, open: close, close, volume: 1_000_000, availableAt: date + 'T15:40:00+08:00' };
});
const base = { userId, studyId, initialCapital: 100_000, transactionFee: 10 };
const input = { version: dailyEvidenceVersion, profile: dailyCounterfactual, registryRef: 'synthetic:registry',
  sourceRef: 'synthetic:three-ports', calendar,
  days: dates.map(date => {
    const index = calendar.indexOf(date), signalDate = calendar[index - 1];
    return { date, signalDate, cutoff: signalDate + 'T16:00:00+08:00', universeComplete: true,
      benchmarkPrefix: bars('benchmark', index - 1),
      active: codes.filter(symbol => !(date >= stopDay && symbol === stopped)).map(symbol => ({
        symbol, listingDate: calendar[0], effectiveFrom: calendar[0], availableAt: calendar[0] + 'T00:00:00+08:00',
        prefix: (symbol === unranked && signalDate === friday) || (symbol === suspended && signalDate === weekTwo)
          ? null : bars(symbol, index - 1),
      })),
      holdings: codes.map(symbol => {
        const signalClose = signalDate === weekTwo && [stopped, suspended].includes(symbol) ? 12 : price(symbol, index - 1);
        return { symbol, signalClose, signalAvailableAt: signalDate + 'T15:50:00+08:00', openingMark: price(symbol, index),
          valuation: date === stopDay && symbol === unranked ? null : price(symbol, index),
          execution: date === stopDay && symbol === suspended ? { status: 'suspended' } : {
            status: 'tradable', price: date === stopDay && symbol === stopped ? 12 : price(symbol, index),
          },
        };
      }),
    };
  }),
};

const result = await service.run({ ...base, dailyEvidence: input });
assert.deepEqual(calls.splice(0), ['daily.study', 'registry']);
assert.equal(result.version, dailyEvidenceVersion);
assert.equal(result.profile, dailyCounterfactual);
assert.equal(result.main.evidenceDays.length, 8);
assert.equal(result.main.evidenceDays[0].positions.length, 5);
const missingRank = result.main.evidenceDays.find(row => row.date === weekTwo);
assert.equal(missingRank.rankActionReady, false);
assert.ok(missingRank.ranked.includes(challenger));
assert.ok(missingRank.missingRanking.includes(unranked));
assert.equal(missingRank.positions.length, 5);
assert.equal(result.main.trades.filter(trade => trade.date === weekTwo).length, 0);
const stopTraces = result.main.trades.filter(trade => trade.date === stopDay);
assert.deepEqual(stopTraces.map(t => [t.symbol, t.reason, t.quantity, t.price]), [[stopped, 'position_stop_loss', 500, 11.994]]);
const gap = result.main.evidenceDays.find(row => row.date === stopDay);
assert.equal(gap.rankActionReady, false);
assert.ok(gap.positions.some(row => row.symbol === suspended && row.shares === 500));
assert.equal(result.main.diagnostics.find(row => row.date === stopDay).blockingReasons.daily_exit_suspended, 1);
assert.equal(gap.equity, null);
assert.equal(result.main.equityCurve.some(row => row.date === stopDay), false);
assert.equal(result.main.metrics, null);
assert.equal(result.main.metricsUnavailable, 'MISSING_DAILY_VALUATION');
assert.equal(result.main.evidenceDays.find(row => row.date === resumeDay).equity, 97249.81);
assert.equal(result.main.equityCurve.at(-1).drawdownPercent, null);

const blockedEntry = structuredClone(input);
blockedEntry.days = blockedEntry.days.slice(0, 1);
blockedEntry.days[0].active.find(member => member.symbol === unranked).prefix = null;
const emptyWithRankGap = (await service.run({ ...base, dailyEvidence: blockedEntry })).main;
assert.equal(emptyWithRankGap.evidenceDays[0].rankActionReady, false);
assert.ok(emptyWithRankGap.evidenceDays[0].ranked.length > 0);
assert.deepEqual(emptyWithRankGap.trades, []);
assert.deepEqual(emptyWithRankGap.finalPositions, []);

const finalGap = structuredClone(input);
finalGap.days.at(-1).holdings.find(row => row.symbol === unranked).valuation = null;
const tail = (await service.run({ ...base, dailyEvidence: finalGap })).main;
assert.equal(tail.evidenceDays.at(-1).equity, null);
assert.equal(tail.metrics, null);
assert.ok(tail.finalPositions.some(row => row.symbol === unranked && row.shares === 500 && row.marketValue === null));

const allGaps = structuredClone(input);
for (const day of allGaps.days) for (const holding of day.holdings) holding.valuation = null;
const noCurve = (await service.run({ ...base, dailyEvidence: allGaps })).main;
assert.deepEqual(noCurve.equityCurve, []);
assert.equal(noCurve.metrics, null);
assert.equal(noCurve.evidenceDays.length, 8);

calls.length = 0;
await assert.rejects(service.run({ ...base, dailyEvidence: { ...input, version: 'other' } }), /VERSION_OR_PROFILE_UNSUPPORTED/);
await assert.rejects(service.runAndSave({ ...base, dailyEvidence: input }), /READ_ONLY/);
assert.deepEqual(calls, []);
const late = structuredClone(input);
late.days[0].active[0].prefix.at(-1).availableAt = late.days[0].signalDate + 'T17:00:00+08:00';
await assert.rejects(service.run({ ...base, dailyEvidence: late }), /NON_CAUSAL_OR_INVALID_PREFIX/);
const lateStop = structuredClone(input);
lateStop.days.find(day => day.date === stopDay).holdings.find(row => row.symbol === stopped).signalAvailableAt =
  weekTwo + 'T17:00:00+08:00';
await assert.rejects(service.run({ ...base, dailyEvidence: lateStop }), /HOLDING_EVIDENCE_INVALID/);

calls.length = 0;
await assert.rejects(service.run(base), /LEGACY_CANONICAL_SENTINEL/);
assert.deepEqual(calls, ['legacy.ensureUser', 'legacy.study', 'registry', 'legacy.canonical', 'legacy.canonical']);

// Compare the unversioned factory to the pinned pre-change Git source.
const baseline = readFileSync(process.argv[2], 'utf8');
const { createGuardedRrgSimulator: oldFactory } = await import(stub(stripTypeScriptTypes(baseline)));
const bench = bars('benchmark', calendar.length - 1);
const prepared = codes.map(symbol => {
  const series = bars(symbol, calendar.length - 1);
  const rrg = buildRelativeRotationSeries(series, bench, 'daily').points;
  return { symbol, name: symbol, bars: series, barByDate: new Map(series.map(bar => [bar.date, bar])),
    rrgByDate: new Map(rrg.map(row => [row.date, row])) };
});
const legacy = createGuardedRrgSimulator(prepared, bench, calendar, 100_000, 10);
const old = oldFactory(prepared, bench, calendar, 100_000, 10);
for (const collectDetails of [true, false]) {
  assert.equal(JSON.stringify(legacy(dates, 0, p, collectDetails)), JSON.stringify(old(dates, 0, p, collectDetails)));
}
console.log(JSON.stringify({
  version: result.version, profile: result.profile, sessions: result.main.evidenceDays.length,
  carriedAtBlockedRotation: missingRank.positions.length, blockedEntryTrades: emptyWithRankGap.trades.length,
  stopped: stopTraces.map(t => t.symbol),
  suspendedRetained: suspended, gapAt: gap.date, metrics: result.main.metrics, restoredEquity: result.main.equityCurve.at(-1).equity,
  lastGap: tail.evidenceDays.at(-1).equity, allGapPoints: noCurve.equityCurve.length, legacyFactoryBytesEqual: true,
}));
