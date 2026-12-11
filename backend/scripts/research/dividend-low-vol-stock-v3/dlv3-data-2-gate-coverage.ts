#!/usr/bin/env node
/**
 * G1-R05 / R2-06 — Gate 1 coverage in the contract's denominators.
 *
 * The denominator is built FIRST from sample membership and the frozen
 * decision dates, then each expected key is probed against the run's own
 * corpus. A key with no usable observation is missing; nothing is ever
 * removed to make a ratio look better.
 *
 * Decision dates: the frozen protocol selects monthly at the close of the
 * last trading day of each month, inside the L0 window. The window is
 * derived from the run's own price corpus (min..max trade date), never
 * from "which files exist".
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  buildMembershipTable,
  loadMembershipSummary,
} from '../../../src/research/dividend-low-vol-stock-v3/data/membership.js';
import {
  assembleGate1Coverage,
  buildExpectedDecisionEvents,
  computeCorporateActionClosure,
  computeCorePitFieldCoverage,
  computeDecisionDayPriceCoverage,
  computeHistoricalTradeStateCoverage,
  renderGate1CoverageHtml,
  type DecisionEvent,
  type Gate1Coverage,
  type PitFieldRequirement,
} from '../../../src/research/dividend-low-vol-stock-v3/data/gate-coverage.js';
import {
  DEFAULT_NORMALIZED_ROOT,
  DEFAULT_SNAPSHOT_ROOT,
  loadFacts,
  loadRunCorpus,
  BACKEND_ROOT,
} from '../../../src/research/dividend-low-vol-stock-v3/data/run-corpus.js';
import type { SecurityDailyStateRow } from '../../../src/research/dividend-low-vol-stock-v3/data/pit-accessors.js';
import { loadSemanticLock } from '../../../src/research/dividend-low-vol-stock-v3/data/field-semantics.js';

const argv = process.argv.slice(2);
function arg(name: string, dflt: string): string {
  const flag = `--${name}`;
  const i = argv.indexOf(flag);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}

const RUN_ID = arg('run-id', '');
const SEMANTIC_LOCK_PATH = arg('semantic-lock', '');
const NORMALIZED_ROOT = arg('normalized-root', DEFAULT_NORMALIZED_ROOT);
const SAMPLE_PATH = arg('sample', join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/sample/l0-sample.json'));
// G1-R2-06/F18: parameterizable so a temporary membership tree can be
// driven through the REAL coverage CLI.
const MEMBERSHIP_ROOT = join(
  arg('membership-root', join(DEFAULT_SNAPSHOT_ROOT, 'membership/cs300/baostock_query_hs300_stocks')),
);

/**
 * G1-R2-01 — membership intervals come from ONE canonical producer:
 * `data/membership.ts#buildMembershipTable`, which reads the full
 * historical snapshots and sets each symbol's interval to
 * [effectiveUpdateDate_i, effectiveUpdateDate_{i+1} - 1 day].
 * A symbol absent from snapshot i+1 therefore EXITS at that date, and
 * if it reappears later it ENTERS again with a new interval.
 *
 * This module deliberately implements no interval semantics of its own.
 */
type MembershipInterval = {
  indexCode: string;
  symbol: string;
  effectiveFrom: string;
  effectiveTo: string | null;
};

function memberOn(intervals: MembershipInterval[], symbol: string, date: string): boolean {
  return intervals.some(
    (i) => i.symbol === symbol && i.effectiveFrom <= date && (i.effectiveTo === null || i.effectiveTo >= date),
  );
}

function canonicalMembershipIntervals(): MembershipInterval[] {
  // Honour --membership-root: the summary must come from the SAME tree
  // the caller passed, otherwise the parameter is silently ignored and a
  // membership change can never move the denominator.
  const summary = loadMembershipSummary(join(MEMBERSHIP_ROOT, 'SUMMARY.json'));
  const table = buildMembershipTable(summary, MEMBERSHIP_ROOT);
  return table.intervals.map((i) => ({
    indexCode: i.indexCode,
    symbol: i.symbol,
    effectiveFrom: i.effectiveFrom,
    effectiveTo: i.effectiveTo,
  }));
}


function main(): number {
  if (!RUN_ID) {
    process.stderr.write('--run-id is required\n');
    return 1;
  }
  const sample = JSON.parse(readFileSync(SAMPLE_PATH, 'utf8')) as {
    symbols: Array<{ symbol: string }>;
  };
  const symbols = sample.symbols.map((s) => s.symbol).sort();

  const corpus = loadRunCorpus({ normalizedRoot: NORMALIZED_ROOT, runId: RUN_ID, requireAllPartitions: true });
  const loaded = loadFacts(corpus, { verifyHashes: true });

  // ---- corpus indexes, all run-scoped ----
  const dailyByKey = new Map<string, SecurityDailyStateRow>();
  const dailyDates = new Set<string>();
  for (const part of loaded.filter((p) => p.domain === 'security_daily_state')) {
    for (const f of part.facts) {
      const row = f as unknown as SecurityDailyStateRow;
      dailyByKey.set(`${row.symbol}|${row.tradeDate}`, row);
      dailyDates.add(row.tradeDate);
    }
  }
  const fundByKey = new Map<string, Array<Record<string, unknown>>>();
  for (const part of loaded.filter((p) => p.domain === 'fundamentals')) {
    for (const f of part.facts) {
      const k = `${f['symbol']}|${f['availableAt']}|${f['fieldName']}`;
      const list = fundByKey.get(k) ?? [];
      list.push(f);
      fundByKey.set(k, list);
    }
  }
  const fundReportPeriods = new Set<string>();
  for (const list of fundByKey.values()) {
    for (const f of list) fundReportPeriods.add(String(f['reportPeriod']));
  }
  const fundAvailableDates = new Set<string>();
  for (const list of fundByKey.values()) {
    for (const f of list) fundAvailableDates.add(String(f['availableAt']));
  }

  // ---- decision dates: month-ends inside the corpus window ----
  const sortedDates = Array.from(dailyDates).sort();
  const firstDate = sortedDates[0]!;
  const lastDate = sortedDates[sortedDates.length - 1]!;
  const decisionDates = monthEndsBetween(firstDate, lastDate, new Set(sortedDates));
  process.stdout.write(`DLV3 Gate 1 contract coverage\n`);
  process.stdout.write(`  runId=${RUN_ID}\n`);
  process.stdout.write(`  corpus window: ${firstDate}..${lastDate}\n`);
  process.stdout.write(`  decision dates (month-end trading days): ${decisionDates.length}\n`);

  const intervals = canonicalMembershipIntervals();
  const events: DecisionEvent[] = buildExpectedDecisionEvents({
    sampleSymbols: symbols,
    decisionDates,
    membershipAt: (symbol, date) => memberOn(intervals, symbol, date),
  });
  process.stdout.write(`  expected decision events: ${events.length}\n`);

  // ---- metric 1: decision-day price coverage ----
  const priceMetric = computeDecisionDayPriceCoverage({
    events,
    probe: (e) => {
      const row = dailyByKey.get(`${e.symbol}|${e.decisionDate}`);
      return { closeOnDecisionDate: row ? (row.close ?? null) : null };
    },
  });

  // ---- metric 2: historical trade-state coverage ----
  const tradeStateMetric = computeHistoricalTradeStateCoverage({
    events,
    probe: (e) => {
      const row = dailyByKey.get(`${e.symbol}|${e.decisionDate}`);
      if (!row) return null;
      return {
        suspendedState: row.suspendedState,
        isStState: row.isStState,
        tradableAtOpenState: row.tradableAtOpenState,
      };
    },
  });

  // ---- metric 3: core PIT field coverage ----
  const REQUIRED_FIELDS = ['roeAvg', 'npMargin', 'netProfit', 'epsTTM'];
  const requirements: PitFieldRequirement[] = [];
  for (const e of events) {
    for (const fieldName of REQUIRED_FIELDS) {
      requirements.push({ symbol: e.symbol, decisionDate: e.decisionDate, fieldName, allowValidEmpty: false });
    }
  }
  // G1-R4-03: coverage reads its unit authority from the RUN-OWNED lock.
  if (!SEMANTIC_LOCK_PATH) {
    process.stderr.write(
      'REFUSED: --semantic-lock is required; coverage must not read a mutable global registry.\n',
    );
    return 2;
  }
  const lock = loadSemanticLock(SEMANTIC_LOCK_PATH);
  if (lock.runId !== RUN_ID) {
    process.stderr.write(`REFUSED: semantic lock runId ${lock.runId} != --run-id ${RUN_ID}\n`);
    return 2;
  }
  const lockRegistry = lock.registry;

  const pitMetric = computeCorePitFieldCoverage({
    requirements,
    lockRegistry: lockRegistry as never,
    probe: (req) => {
      // Find the newest fact for this symbol+field that was visible at the
      // decision date. availableAt is derived from pubDate only.
      let best: Record<string, unknown> | null = null;
      for (const [k, list] of fundByKey) {
        if (!k.startsWith(`${req.symbol}|`) || !k.endsWith(`|${req.fieldName}`)) continue;
        for (const f of list) {
          const availableAt = String(f['availableAt']);
          if (availableAt > req.decisionDate) continue;
          if (best === null || String(f['availableAt']) > String(best['availableAt'])) best = f;
        }
      }
      if (best === null) return null;
      return {
        valueText: (best['valueText'] as string | null) ?? null,
        unit: (best['unit'] as string | null) ?? null,
        unitVerified: best['unitVerified'] === true,
      };
    },
    validEmptyKeys: [],
  });

  // ---- corporate-action closure ----
  const corpFacts = loaded
    .filter((p) => p.domain === 'corporate_actions')
    .flatMap((p) => p.facts as unknown as Array<Record<string, unknown>>);
  const closureKeys = corpFacts.map((f) => `${f['symbol']}|${f['actionIdentity']}`);
  const closure = computeCorporateActionClosure({
    keys: closureKeys,
    isClosed: (k) => {
      const f = corpFacts.find((x) => `${x['symbol']}|${x['actionIdentity']}` === k)!;
      const cash = (f['grossCashPerShare'] as number | null) !== null && (f['grossCashPerShare'] as number) > 0;
      const shares = (f['shareCreditPerShare'] as number | null) !== null && (f['shareCreditPerShare'] as number) > 0;
      const hasRecord = f['recordDate'] !== null;
      const hasEx = f['exDate'] !== null;
      const hasPay = f['payoutDate'] !== null;
      const ok = cash ? (hasRecord && hasEx && hasPay) : (shares ? (hasRecord && hasEx) : false);
      return {
        closed: ok,
        reason: ok ? undefined : cash ? 'cash action missing record/ex/pay' : 'share action missing record/ex',
      };
    },
  });

  const coverage: Gate1Coverage = assembleGate1Coverage({
    runId: RUN_ID,
    events,
    metrics: [priceMetric, tradeStateMetric, pitMetric],
    corporateActionClosure: closure,
  });

  // G1-R2-06: a temporary run may redirect its coverage output so the
  // submitted candidate directory is never written to.
  const outDir = arg(
    'coverage-out',
    join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID),
  );
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'coverage-L0.json'), `${JSON.stringify(coverage, null, 2)}\n`, 'utf8');
  writeFileSync(join(outDir, 'coverage-L0.html'), renderGate1CoverageHtml(coverage), 'utf8');
  // The completion timestamp lives OUTSIDE SHA256SUMS so coverage-L0.json
  // stays byte-deterministic across reruns, while freeze can still record
  // a real (not placeholder, not wall-clock-at-freeze) completedAt.
  writeFileSync(
    join(outDir, 'coverage-RUN-META.json'),
    `${JSON.stringify({
      schemaVersion: 'dividend_low_vol_stock_v3.coverage-meta.v1',
      runId: RUN_ID,
      generatedAt: new Date().toISOString(),
      excludedFromChecksums: true,
    }, null, 2)}\n`,
    'utf8',
  );

  process.stdout.write('\n');
  for (const m of coverage.metrics) {
    process.stdout.write(
      `  ${m.metric}: ${m.numerator}/${m.denominator} = ${m.coveragePct}% (threshold ${m.thresholdPct}%) -> ${m.verdict}\n`,
    );
    process.stdout.write(`      missing keys: ${m.missingKeys.length}${m.missingKeys.length > 0 ? ` (e.g. ${m.missingKeys.slice(0, 3).map((k) => k.key).join(', ')})` : ''}\n`);
  }
  process.stdout.write(`  corporate action closure: ${closure.closedKeys}/${closure.requiredKeys}; stageBlocked=${closure.stageBlockedIfNotClosed}\n`);
  process.stdout.write(`  overall: ${coverage.overall}\n`);
  process.stdout.write(`  wrote coverage-L0.json / coverage-L0.html\n`);

  const decisionDateSet = new Set(decisionDates);
  process.stdout.write(`  decisionDateCount=${decisionDateSet.size} reportPeriodsVisible=${fundReportPeriods.size} availableAtDates=${fundAvailableDates.size}\n`);

  return 0;
}

/** Every month whose last trading day in the window is a corpus date. */
function monthEndsBetween(from: string, to: string, tradingDates: Set<string>): string[] {
  const out: string[] = [];
  const sorted = Array.from(tradingDates).sort();
  let lastOfMonth = '';
  for (const d of sorted) {
    const month = d.slice(0, 7);
    if (month !== lastOfMonth.slice(0, 7) && lastOfMonth) {
      if (lastOfMonth >= from && lastOfMonth <= to) out.push(lastOfMonth);
    }
    lastOfMonth = d;
  }
  if (lastOfMonth && lastOfMonth >= from && lastOfMonth <= to) out.push(lastOfMonth);
  return out;
}

process.exit(main());
