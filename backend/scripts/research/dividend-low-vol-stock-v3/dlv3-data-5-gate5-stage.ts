#!/usr/bin/env node
/**
 * DLV3-301…310 — the Gate 5 stage (corrective R1).
 *
 * The stage ORCHESTRATES; it never implements a rule of its own.
 *
 * The profiles:
 *
 *   synthetic       — the formal Gate 5 profile. The frozen capital of the
 *                     protocol, the dual sleeves of every selected symbol
 *                     (70 % core / 30 % satellite), the 40/70/100 build, the
 *                     fundamental exit as a real sell order, and the whole
 *                     order/fill/ledger path.
 *   real-integration — BLOCKED in this corrective: the accepted Gate 3 sealed
 *                     raw surface carries the raw CLOSE only, and the frozen
 *                     execution timing needs a verified raw OPEN. The stage
 *                     refuses to fabricate an open, so the profile is
 *                     reported as blocked with the exact data ask. The
 *                     upstream gate derivation is still produced from the
 *                     accepted bytes, because it needs no open.
 */

import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import {
  LedgerError, roundCny, type CorporateAction, type EventType, type JournalEvent,
  type LedgerBucket, type RawBar, type TradeState, type TradingSession,
} from '../../../src/research/dividend-low-vol-stock-v3/ledger/contracts.js';
import { CanonicalJournal, canonicalJson, eventIdOf } from '../../../src/research/dividend-low-vol-stock-v3/ledger/journal.js';
import {
  deriveExitStates, replayLedger, type DailyLedgerRow, type LedgerState,
} from '../../../src/research/dividend-low-vol-stock-v3/ledger/ledger.js';
import { assertSubLedgerClosure, subLedgerTotals } from '../../../src/research/dividend-low-vol-stock-v3/ledger/sub-ledger.js';
import { validateOrder } from '../../../src/research/dividend-low-vol-stock-v3/ledger/orders.js';
import { MAX_UNFILLED_DELAY_BARS, tryFill } from '../../../src/research/dividend-low-vol-stock-v3/ledger/fills.js';
import { tradeCost } from '../../../src/research/dividend-low-vol-stock-v3/ledger/costs.js';
import {
  assertNoConflictingActions, planCorporateActions, type SleeveHolding,
} from '../../../src/research/dividend-low-vol-stock-v3/ledger/corporate-actions.js';
import { buildDecisionPoints, monthEndDecisionDates } from '../../../src/research/dividend-low-vol-stock-v3/ledger/scheduler.js';
import {
  advanceBuild, advanceExit, buildTargetCny, cumulativeTargetFraction, BUILD_PHASES,
  type BuildGateValues, type BuildProgress, type ExitRecord,
} from '../../../src/research/dividend-low-vol-stock-v3/ledger/build-state-machine.js';
import {
  bollingerBands, decideSatelliteOrder, satelliteSignal, splitTarget,
} from '../../../src/research/dividend-low-vol-stock-v3/ledger/core-satellite.js';
import {
  assertLifecycleDenominator, assertNoRebuyDuringExit, exitOrderQuantities,
} from '../../../src/research/dividend-low-vol-stock-v3/ledger/exit.js';
import {
  deriveBuildGateDecision, deriveHardFilterVerdict, GATE_INPUT_ADAPTER_VERSION, GATE_INPUT_UNIT_CONTRACT,
  type BuildGateThresholds, type GateSourceRef, type HardFilterVerdict, type UpstreamClassification, type UpstreamScoreVector,
} from '../../../src/research/dividend-low-vol-stock-v3/ledger/upstream-gates.js';
import { UpstreamError, verifyUpstreamBinding } from '../../../src/research/dividend-low-vol-stock-v3/release/binding.js';
import {
  acquireRawOhlc, freezeSymbolAcquisitionScope, RAW_OHLC_FIELDS, RAW_UNADJUSTED_ADJUSTFLAG,
  type RawOhlcProvider, type RawOhlcRow,
} from '../../../src/research/dividend-low-vol-stock-v3/data/raw-ohlc-acquisition.js';

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const GATE4 = resolve(arg('gate4'));
const GATE3 = resolve(arg('gate3'));
const ROOT = resolve(arg('root'));
const RAW_OHLC_ROOT_ARG = arg('raw-ohlc-root');
const RAW_OHLC_ROOT = RAW_OHLC_ROOT_ARG ? resolve(RAW_OHLC_ROOT_ARG) : '';
const PROTOCOL_PATH = resolve(arg('protocol', join(
  resolve(join(new URL(import.meta.url).pathname, '..', '..', '..', '..')),
  'src/research/dividend-low-vol-stock-v3/protocol/protocol.v1.json',
)));
const GOLD = join(ROOT, 'gold');
const SCRATCH = join(ROOT, 'scratch');

/** The first date of the forbidden hold-out window. */
const HOLDOUT_FROM = '2025-10-01';

const sha256Of = (v: string | Buffer): string => createHash('sha256').update(v).digest('hex');
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;
const write = (p: string, value: unknown): void => {
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, `${canonicalJson(value)}\n`, 'utf8');
};

// ---------------------------------------------------------------------------
// the frozen protocol: the ONLY source of the rules
// ---------------------------------------------------------------------------
interface Protocol {
  capital: { primary: { amount: number; currency: string }; sensitivity: Array<{ amount: number }> };
  costModel: {
    commission: { feeRateBps: number; minCommissionCny: number; appliesTo: string[] };
    stampDuty: { appliesTo: string[]; assetClassSpecific: Record<string, { rateBps: number }>; fallbackRateBps: number };
    slippageBps: { baseline: number };
  };
  lotConstraints: Record<string, { lotSize: number; rounding: string; allowZeroOnLiquidation: boolean }>;
  executionTiming: { maxUnfilledDelayBars: number };
  ledgerInvariants: { dailyInternalToleranceCny: number };
  coreSatellite: {
    coreWeightOfCompletedTarget: number;
    satelliteWeightOfCompletedTarget: number;
    satellite: { lookback: number; standardDeviations: number; buyPercentBThreshold: number; sellPercentBThreshold: number };
  };
  build: { phases: Array<{ phase: string; targetWeightFraction: number }>; recheckGatesPerPhase: string[] };
  buildEligibility: Record<string, boolean>;
  eligibilityHardFilters: Array<{ id: string; rule: string; severity: string }>;
}

const protocol = readJson<Protocol>(PROTOCOL_PATH);
const PROTOCOL_SHA256 = sha256Of(readFileSync(PROTOCOL_PATH));
const CAPITAL_CNY = protocol.capital.primary.amount;
const CORE_WEIGHT = protocol.coreSatellite.coreWeightOfCompletedTarget;
const SATELLITE_WEIGHT = protocol.coreSatellite.satelliteWeightOfCompletedTarget;
const BUILD_THRESHOLDS: BuildGateThresholds = {
  dividendYieldPercentile3y: 75,
  valuationScore: 70,
  dividendQualityScore: 70,
  lowVolScore: 65,
  lowZoneScore: 70,
};
const HARD_FILTER_IDS = protocol.eligibilityHardFilters.filter((f) => f.severity === 'block').map((f) => f.id);

// ---------------------------------------------------------------------------
// the upstream binding (read-only)
// ---------------------------------------------------------------------------
interface UpstreamBinding {
  runId: string;
  payloadHash: string;
  combinedProtocolHash: string;
  sourceSealSha256: string;
}

/** The repository root: the parent of the `backend` directory that holds the run. */
function repoRootOf(from: string): string {
  let dir = resolve(from);
  for (let i = 0; i < 12; i += 1) {
    if (basename(dir) === 'backend') return resolve(dir, '..');
    const parent = resolve(dir, '..');
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error(`the repository root could not be located from ${from}`);
}

function bindUpstream(): { ok: boolean; mismatches: string[]; observed: UpstreamBinding; sourceFilesChecked: number } {
  const release = readJson<Record<string, string>>(join(GATE4, 'release-metadata.json'));
  const expected = {
    runId: 'P4-S1R2-CODEX-20261024T062500Z',
    payloadHash: 'b58529d133304b6b8c21ad9b6f2705d72be2aa735d5c69f95a97b7fa3b49ee8f',
    combinedProtocolHash: '73dabd7a589bd4fb8036354b1f355e4af12a98bdff1e377c058139928e23ef02',
  };
  const observed: UpstreamBinding = {
    runId: String(release['runId'] ?? ''),
    payloadHash: String(release['payloadHash'] ?? ''),
    combinedProtocolHash: String(release['combinedProtocolHash'] ?? ''),
    sourceSealSha256: sha256Of(readFileSync(join(GATE4, 'SOURCES_SHA256SUMS'))),
  };
  const mismatches: string[] = [];
  try {
    verifyUpstreamBinding(observed, expected);
  } catch (error) {
    if (error instanceof UpstreamError) mismatches.push(...(error.details['mismatches'] as string[]));
    else throw error;
  }
  let checked = 0;
  for (const line of readFileSync(join(GATE4, 'SOURCES_SHA256SUMS'), 'utf8').split('\n')) {
    const parts = line.split(/\s+/);
    const hash = parts[0] ?? '';
    const rel = parts.slice(1).join(' ');
    if (!hash || !rel) continue;
    const abs = resolve(repoRootOf(GATE4), rel);
    if (!existsSync(abs)) { mismatches.push(`the sealed source ${rel} is missing`); continue; }
    if (sha256Of(readFileSync(abs)) !== hash) mismatches.push(`the sealed source ${rel} has drifted`);
    checked += 1;
  }
  return { ok: mismatches.length === 0, mismatches, observed, sourceFilesChecked: checked };
}

// ---------------------------------------------------------------------------
// the synthetic fixture
// ---------------------------------------------------------------------------
interface SyntheticGateValues {
  dividendYieldPercentile3y: number;
  valuationScore: number;
  dividendQualityScore: number;
  lowVolScore: number;
  lowZoneScore: number;
}

interface SyntheticFixture {
  id: string;
  kind: 'synthetic' | 'real-integration';
  provenance: string;
  symbols: string[];
  sessions: TradingSession[];
  tradeStates: Record<string, TradeState>;
  bars: Record<string, RawBar[]>;
  actions: CorporateAction[];
  /** the completed-target weight of every symbol */
  weights: Record<string, number>;
  decisionDates: string[];
  initialCapitalCny: number;
  /** the gate values of every symbol at every decision date */
  gateValues: Record<string, Record<string, SyntheticGateValues>>;
  /** the hard-filter verdicts of every symbol at every decision date */
  hardFilterFailures: Record<string, Record<string, boolean>>;
  unverifiableActions: string[];
  sourceRefs: GateSourceRef[];
}

function lcg(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function weekdayDates(from: string, to: string): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d.getTime() <= end.getTime()) {
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

const round2 = (v: number): number => Math.round(v * 100) / 100;

/** The synthetic fixture: the frozen capital, the dual sleeves, the edges. */
function syntheticFixture(): SyntheticFixture {
  const symbols = ['600000', '600036', '000333', '300750', '601318', '600519'];
  const dates = weekdayDates('2024-01-02', '2024-06-28');
  const sessions: TradingSession[] = dates.map((date) => ({ date, isTradingDay: true, tradeState: 'normal' }));
  const decisionDates = monthEndDecisionDates(sessions);

  // the bars: a deterministic random walk with a REAL opening price (the open
  // of a session is the close of the previous one, never the close itself)
  const bars: Record<string, RawBar[]> = {};
  for (const [i, symbol] of symbols.entries()) {
    const rnd = lcg(20260101 + i * 131);
    let price = 6 + rnd() * 18;
    const series: RawBar[] = [];
    for (const date of dates) {
      const open = round2(price);
      const close = round2(Math.max(1, open * (0.97 + rnd() * 0.06)));
      const high = round2(Math.max(open, close) * (1 + rnd() * 0.01));
      const low = round2(Math.min(open, close) * (1 - rnd() * 0.01));
      series.push({ date, open, high, low, close, amount: Math.round(rnd() * 8e8) });
      price = close;
    }
    bars[symbol] = series;
  }
  // the ramps that make the Bollinger signal deterministic
  // The Bollinger edges are CRAFTED, not hoped for: the lookback window stays
  // flat and the LAST sessions move, so the %B of the decision date is far
  // outside the bands (a dip below the lower band, a spike above the upper).
  const edge = (symbol: string, endIndex: number, factor: number): void => {
    const series = bars[symbol]!;
    const base = series[endIndex - 20]!.close;
    for (let i = endIndex - 20; i < endIndex - 3; i += 1) {
      const previous = series[i - 1]!.close;
      series[i] = { ...series[i]!, open: previous, high: round2(Math.max(previous, base)), low: round2(Math.min(previous, base)), close: base };
    }
    for (let i = endIndex - 3; i <= endIndex; i += 1) {
      const step = i - (endIndex - 3) + 1;
      const target = round2(base * Math.pow(factor, step));
      const previous = series[i - 1]!.close;
      series[i] = { ...series[i]!, open: previous, high: round2(Math.max(previous, target)), low: round2(Math.min(previous, target)), close: target };
    }
  };
  // the ramps END on a decision date, so the Bollinger signal of that day is
  // deterministic: 600000 dips far below its lower band (a satellite BUY on a
  // symbol that also holds a CORE position) and 300750 spikes above its upper
  // band (a satellite SELL).
  const decisionIndex = (date: string): number => dates.indexOf(date);
  edge('600000', decisionIndex(decisionDates[0]!), 0.7);
  edge('300750', decisionIndex(decisionDates[2]!), 1.3);
  edge('601318', decisionIndex(decisionDates[4]!), 1.3);
  // the ramp that makes the build of 600036 buy more at the second decision
  const rampRange = (symbol: string, fromDate: string, toDate: string, factor: number): void => {
    const series = bars[symbol]!;
    const from = dates.indexOf(fromDate);
    const to = dates.indexOf(toDate);
    const base = series[from - 1]!.close;
    for (let i = from; i <= to; i += 1) {
      const step = (i - from + 1) / (to - from + 1);
      const target = round2(base * (1 + (factor - 1) * step));
      const previous = series[i - 1]!.close;
      series[i] = { ...series[i]!, open: previous, high: round2(Math.max(previous, target)), low: round2(Math.min(previous, target)), close: target };
    }
  };
  rampRange('600036', decisionDates[0]!, decisionDates[1]!, 0.7);

  // the trade states: every refusal path of the fill model
  const tradeStates: Record<string, TradeState> = {};
  const setState = (symbol: string, date: string, state: TradeState): void => { tradeStates[`${symbol}|${date}`] = state; };
  const after = (decisionDate: string, count: number): string[] => {
    const start = dates.indexOf(decisionDate);
    return dates.slice(start + 1, start + 1 + count);
  };
  for (const date of after(decisionDates[1]!, 6)) setState('600036', date, 'suspended');
  setState('600519', after(decisionDates[1]!, 1)[0]!, 'limit_down_locked');
  setState('000333', after(decisionDates[0]!, 1)[0]!, 'limit_up_locked');
  setState('600000', after(decisionDates[0]!, 1)[0]!, 'unknown');
  setState('300750', after(decisionDates[2]!, 1)[0]!, 'unknown');
  setState('601318', after(decisionDates[3]!, 1)[0]!, 'suspended');
  setState('601318', after(decisionDates[4]!, 1)[0]!, 'limit_up_locked');

  // the corporate actions: a cash dividend whose pay date is later than its ex
  // date, a stock dividend, a conflicting pair and an unverifiable action
  const actions: CorporateAction[] = [
    { eventKey: '600036|2024-04-15|cash', symbol: '600036', kind: 'cash_dividend', exDate: dates[32]!, payDate: dates[40]!, recordDate: dates[31]!, cashPerShare: 0.32, bonusSharesPerShare: 0, noticeDate: dates[30]!, sourceRef: 'synthetic:600036-2024-cash' },
    { eventKey: '000333|2024-04-20|stock', symbol: '000333', kind: 'stock_dividend', exDate: dates[30]!, payDate: dates[30]!, recordDate: dates[29]!, cashPerShare: 0, bonusSharesPerShare: 0.3, noticeDate: dates[28]!, sourceRef: 'synthetic:000333-2024-stock' },
    { eventKey: '600519|2024-04-15|cash-a', symbol: '600519', kind: 'cash_dividend', exDate: dates[32]!, payDate: dates[40]!, recordDate: dates[31]!, cashPerShare: 1.1, bonusSharesPerShare: 0, sourceRef: 'synthetic:600519-a' },
    { eventKey: '600519|2024-04-15|cash-b', symbol: '600519', kind: 'cash_dividend', exDate: dates[32]!, payDate: dates[40]!, recordDate: dates[31]!, cashPerShare: 1.4, bonusSharesPerShare: 0, sourceRef: 'synthetic:600519-b' },
    { eventKey: '601318|2024-04-20|cash', symbol: '601318', kind: 'cash_dividend', exDate: dates[30]!, payDate: dates[38]!, recordDate: dates[29]!, cashPerShare: 0.9, bonusSharesPerShare: 0, sourceRef: 'synthetic:601318-unverified' },
  ];

  // the completed-target weights
  const weights: Record<string, number> = {
    '600000': 0.18,
    '600036': 0.16,
    '000333': 0.14,
    '300750': 0.12,
    '601318': 0.10,
    '600519': 0.10,
  };

  // the gate values: EXPLICIT fixture data, never constants in the code
  const gateValues: Record<string, Record<string, SyntheticGateValues>> = {};
  for (const [i, symbol] of symbols.entries()) {
    const rnd = lcg(4242 + i * 977);
    gateValues[symbol] = {};
    for (const date of decisionDates) {
      const failing = symbol === '000333' && date >= decisionDates[3]!;
      gateValues[symbol]![date] = {
        dividendYieldPercentile3y: failing ? 40 + Math.floor(rnd() * 20) : 76 + Math.floor(rnd() * 20),
        valuationScore: 71 + Math.floor(rnd() * 25),
        dividendQualityScore: failing ? 55 + Math.floor(rnd() * 10) : 71 + Math.floor(rnd() * 25),
        lowVolScore: 66 + Math.floor(rnd() * 30),
        lowZoneScore: 71 + Math.floor(rnd() * 25),
      };
    }
  }

  // the hard-filter verdicts: 600519 fails at two consecutive decision months
  const hardFilterFailures: Record<string, Record<string, boolean>> = {};
  for (const symbol of symbols) {
    hardFilterFailures[symbol] = {};
    for (const date of decisionDates) hardFilterFailures[symbol]![date] = false;
  }
  hardFilterFailures['600519']![decisionDates[2]!] = true;
  hardFilterFailures['600519']![decisionDates[3]!] = true;
  hardFilterFailures['600519']![decisionDates[4]!] = true;
  hardFilterFailures['600519']![decisionDates[5]!] = true;

  return {
    id: 'synthetic',
    kind: 'synthetic',
    provenance: 'A deterministic synthetic multi-security fixture. It proves the semantics of the ledger, the dual sleeves, the fill model and the state machines; it proves nothing about the market.',
    symbols,
    sessions,
    tradeStates,
    bars,
    actions,
    weights,
    decisionDates,
    initialCapitalCny: CAPITAL_CNY,
    gateValues,
    hardFilterFailures,
    unverifiableActions: ['601318|2024-04-20|cash'],
    sourceRefs: [
      { path: 'backend/src/research/dividend-low-vol-stock-v3/protocol/protocol.v1.json', sha256: PROTOCOL_SHA256, availableAt: '2023-06-01' },
    ],
  };
}

function realIntegrationFixture(
  acquisition: AuthorizedAcquisition,
  upstreamGates: ReturnType<typeof deriveUpstreamGates>,
): SyntheticFixture {
  const snapshotsPath = join(GATE4, 'gold', 'gate4-snapshots.json');
  const classificationsPath = join(GATE4, 'gold', 'gate4-classifications.json');
  const actionsPath = join(GATE3, 'l2v2', 'corporate-actions-v2.json');
  const snapshots = readJson<{ snapshots: Array<{ decisionAt: string; allocations: Array<{ symbol: string; selected: boolean; targetWeight: number }> }> }>(snapshotsPath).snapshots
    .filter((snapshot) => snapshot.decisionAt >= '2025-01-01' && snapshot.decisionAt < HOLDOUT_FROM);
  const symbols = [...new Set(snapshots.flatMap((snapshot) => snapshot.allocations.filter((allocation) => allocation.selected).map((allocation) => allocation.symbol)))].sort();
  const decisionDates = snapshots.map((snapshot) => snapshot.decisionAt);
  const rowsBySymbol = acquisition.rowsBySymbol;
  const sessionDates = (rowsBySymbol[symbols[0]!] ?? []).map((row) => row.date)
    .filter((date) => date >= '2025-01-01' && date <= '2025-09-30');
  const sessions: TradingSession[] = sessionDates.map((date) => ({ date, isTradingDay: true, tradeState: 'normal' }));
  const bars: Record<string, RawBar[]> = {};
  const tradeStates: Record<string, TradeState> = {};
  for (const symbol of symbols) {
    bars[symbol] = (rowsBySymbol[symbol] ?? [])
      .filter((row) => row.date >= '2025-01-01' && row.date <= '2025-09-30')
      .map((row) => ({ date: row.date, open: row.open, high: row.high, low: row.low, close: row.close, amount: row.amount ?? 0 }));
    for (const row of rowsBySymbol[symbol] ?? []) {
      if (row.date >= '2025-01-01' && row.date <= '2025-09-30' && row.tradestatus !== '1') tradeStates[`${symbol}|${row.date}`] = 'suspended';
    }
  }
  const gateValues: Record<string, Record<string, SyntheticGateValues>> = Object.fromEntries(symbols.map((symbol) => [symbol, {}]));
  const decisions = new Map(upstreamGates.decisions.map((decision) => [`${String(decision['decisionAt'])}|${String(decision['symbol'])}`, decision]));
  const weights: Record<string, number> = {};
  for (const snapshot of snapshots) {
    for (const allocation of snapshot.allocations.filter((item) => item.selected)) {
      if (allocation.targetWeight !== 0.05) throw new LedgerError('DLV3_LEDGER_PROTOCOL_MISMATCH', `the accepted target weight of ${allocation.symbol} at ${snapshot.decisionAt} is not 5%`, { allocation });
      weights[allocation.symbol] = allocation.targetWeight;
      const decision = decisions.get(`${snapshot.decisionAt}|${allocation.symbol}`);
      if (!decision) throw new LedgerError('DLV3_LEDGER_GATE_SOURCE_MISSING', `the selected identity ${allocation.symbol} at ${snapshot.decisionAt} has no replayed score`, { symbol: allocation.symbol, decisionAt: snapshot.decisionAt });
      gateValues[allocation.symbol]![snapshot.decisionAt] = decision['values'] as SyntheticGateValues;
    }
  }
  const classificationRecords = readJson<{ records: UpstreamClassification[] }>(classificationsPath).records;
  const classificationIndex = new Map(classificationRecords.map((record) => [`${record.decisionAt}|${record.symbol}`, record]));
  const hardFilterFailures: Record<string, Record<string, boolean>> = Object.fromEntries(symbols.map((symbol) => [symbol, {}]));
  for (const decisionAt of decisionDates) {
    for (const symbol of symbols) {
      const record = classificationIndex.get(`${decisionAt}|${symbol}`);
      if (!record) throw new LedgerError('DLV3_LEDGER_GATE_SOURCE_MISSING', `the lifecycle identity ${symbol} at ${decisionAt} has no classification`, { symbol, decisionAt });
      hardFilterFailures[symbol]![decisionAt] = deriveHardFilterVerdict(record, HARD_FILTER_IDS, []).hardFilterFailed;
    }
  }
  const actionRows = readJson<{ actions: Array<Record<string, unknown>> }>(actionsPath).actions;
  const actions: CorporateAction[] = actionRows
    .filter((action) => symbols.includes(String(action['symbol'])) && String(action['exDate']) >= '2025-01-01' && String(action['exDate']) <= '2025-09-30')
    .map((action) => ({
      eventKey: `${String(action['symbol'])}|${String(action['exDate'])}|${String(action['reportPeriod'])}`,
      symbol: String(action['symbol']), kind: Number(action['stockDividendPerShare'] ?? 0) + Number(action['shareIncreasePerShare'] ?? 0) > 0 ? 'stock_dividend' : 'cash_dividend',
      exDate: String(action['exDate']), payDate: String(action['payDate'] ?? action['exDate']), recordDate: String(action['recordDate'] ?? action['exDate']),
      cashPerShare: Number(action['dividendPerShare'] ?? 0), bonusSharesPerShare: Number(action['stockDividendPerShare'] ?? 0) + Number(action['shareIncreasePerShare'] ?? 0),
      noticeDate: String(action['availableAt'] ?? action['announceDate'] ?? action['exDate']), sourceRef: String(action['sourceRef'] ?? 'corporate-actions-v2.json'),
    }));
  return {
    id: 'real-integration', kind: 'real-integration',
    provenance: 'Accepted Gate 4 selections and PIT classifications, accepted Gate 3 corporate actions, and the user-authorised BaoStock raw unadjusted OHLC addendum. The final hold-out is excluded.',
    symbols, sessions, tradeStates, bars, actions, weights, decisionDates,
    initialCapitalCny: CAPITAL_CNY, gateValues, hardFilterFailures, unverifiableActions: [],
    sourceRefs: [
      { path: 'gate4/gold/gate4-snapshots.json', sha256: sha256Of(readFileSync(snapshotsPath)), availableAt: '2025-09-30' },
      { path: 'gate4/gold/gate4-classifications.json', sha256: sha256Of(readFileSync(classificationsPath)), availableAt: '2025-09-30' },
      { path: 'gate3/l2v2/corporate-actions-v2.json', sha256: sha256Of(readFileSync(actionsPath)), availableAt: '2025-09-30' },
      { path: 'gate5/raw-ohlc-addendum', sha256: String(acquisition.evidence['corpusHash']), availableAt: '2025-09-30' },
    ],
  };
}

// ---------------------------------------------------------------------------
// the run
// ---------------------------------------------------------------------------
interface PendingOrder {
  orderId: string;
  symbol: string;
  side: 'buy' | 'sell';
  quantity: number;
  decisionDate: string;
  bucket: LedgerBucket;
  waitedTradingDays: number;
  intent: string;
}

interface RunResult {
  fixtureId: string;
  events: JournalEvent[];
  journalHash: string;
  rows: DailyLedgerRow[];
  finalState: LedgerState;
  orderStates: Record<string, number>;
  fillCount: number;
  fillAttempts: Array<Record<string, unknown>>;
  blockedActions: Array<{ eventKey: string; symbol: string; reason: string }>;
  maxConservationErrorCny: number;
  subLedgerErrorCny: number;
  buildProgress: Record<string, BuildProgress>;
  exitRecords: Record<string, ExitRecord>;
  satelliteDecisions: Array<Record<string, unknown>>;
  buildOrders: Array<Record<string, unknown>>;
  exitOrders: Array<Record<string, unknown>>;
  feesCny: number;
  sleeveSnapshot: Array<Record<string, unknown>>;
  dualSleeveDates: string[];
  lifecycle: Array<Record<string, unknown>>;
}

function runSynthetic(fixture: SyntheticFixture): RunResult {
  const events: Array<Omit<JournalEvent, 'seq'>> = [];
  const push = (type: EventType, date: string, symbol: string | undefined, payload: Record<string, unknown>): void => {
    events.push({ eventId: eventIdOf(type, date, symbol, payload), date, type, symbol, payload });
  };
  push('capital_contributed', fixture.sessions[0]!.date, undefined, { amountCny: fixture.initialCapitalCny });

  const pending: PendingOrder[] = [];
  const decisionPoints = buildDecisionPoints({ sessions: fixture.sessions, holdoutFrom: HOLDOUT_FROM });
  const decisionDateSet = new Set(fixture.decisionDates);

  const buildProgress: Record<string, BuildProgress> = {};
  for (const symbol of fixture.symbols) buildProgress[symbol] = { phase: 'build-1', decisions: [], completedAt: {} };
  const exitRecords: Record<string, ExitRecord> = {};
  for (const symbol of fixture.symbols) exitRecords[symbol] = { symbol, state: 'none', failureDates: [] };
  const satelliteDecisions: Array<Record<string, unknown>> = [];
  const lifecycle: Array<Record<string, unknown>> = [];
  const fillAttempts: Array<Record<string, unknown>> = [];
  const buildOrders: Array<Record<string, unknown>> = [];
  const exitOrders: Array<Record<string, unknown>> = [];

  const stateOf = (): LedgerState => replayLedger(CanonicalJournal.from(events).all()).final;
  const barOf = (symbol: string, date: string): RawBar | undefined => (fixture.bars[symbol] ?? []).find((b) => b.date === date);
  const sessionOf = (symbol: string, date: string): TradingSession => ({
    date,
    isTradingDay: true,
    tradeState: fixture.tradeStates[`${symbol}|${date}`] ?? 'normal',
  });
  const sleeveQuantity = (state: LedgerState, symbol: string, bucket: LedgerBucket, date: string): { symbol: string; quantity: number; sellableQuantity: number } => {
    const position = state.positions.get(`${symbol}|${bucket}`);
    const quantity = position?.quantity ?? 0;
    let boughtToday = 0;
    for (const fill of state.fills.values()) {
      if (fill.symbol === symbol && fill.side === 'buy' && fill.executionDate === date && fill.bucket === bucket) boughtToday += fill.quantity;
    }
    return { symbol, quantity, sellableQuantity: Math.max(0, quantity - boughtToday) };
  };

  for (const session of fixture.sessions) {
    // 1. the orders of an earlier decision may fill
    for (const order of [...pending]) {
      const bar = barOf(order.symbol, session.date);
      const attempt = tryFill(order, sessionOf(order.symbol, session.date), bar);
      fillAttempts.push({
        date: session.date, orderId: order.orderId, symbol: order.symbol, side: order.side,
        quantity: order.quantity, waitedTradingDays: order.waitedTradingDays,
        state: attempt.state, reason: attempt.reason,
      });
      if (attempt.state === 'filled' && bar) {
        const cost = tradeCost(order.side, order.quantity, bar.open, protocol.costModel.slippageBps.baseline);
        push('fill_executed', session.date, order.symbol, {
          orderId: order.orderId, quantity: order.quantity, price: cost.executionPriceCny,
          grossCny: cost.grossCny, commissionCny: cost.commissionCny, stampDutyCny: cost.stampDutyCny,
          slippageBps: protocol.costModel.slippageBps.baseline, bucket: order.bucket,
          executionDate: session.date, decisionDate: order.decisionDate, intent: order.intent,
        });
        pending.splice(pending.indexOf(order), 1);
      } else if (attempt.reason === 'expired_after_max_delay') {
        push('order_terminal', session.date, order.symbol, { orderId: order.orderId, state: 'expired', reason: 'expired_after_max_delay' });
        pending.splice(pending.indexOf(order), 1);
      } else {
        order.waitedTradingDays += 1;
      }
    }

    // 2. the decisions of a decision date
    if (decisionDateSet.has(session.date)) {
      const state = stateOf();
      // the CASH RESERVATION of the batch: every order validates against the
      // cash that is left after the previous orders of the same batch
      let availableCash = state.cashCny;

      // ---- 2a. FREEZE the held-or-pending identity denominator FROM THE
      //      STATE, before any fact of the month is read. A symbol that is no
      //      longer selected but is still held is part of the denominator.
      const heldIdentities = new Map<string, { held: Record<string, number>; pending: number }>();
      for (const position of state.positions.values()) {
        if (position.quantity <= 0) continue;
        const entry = heldIdentities.get(position.symbol) ?? { held: { core: 0, satellite: 0 }, pending: 0 };
        entry.held[position.bucket] = (entry.held[position.bucket] ?? 0) + position.quantity;
        heldIdentities.set(position.symbol, entry);
      }
      for (const order of state.orders.values()) {
        if (order.state !== 'pending') continue;
        const entry = heldIdentities.get(order.symbol) ?? { held: { core: 0, satellite: 0 }, pending: 0 };
        entry.pending += 1;
        heldIdentities.set(order.symbol, entry);
      }
      const frozenDenominator = [...heldIdentities.keys()].sort();

      // ---- 2b. the lifecycle verdict of EVERY frozen identity
      const verdicts: Array<Record<string, unknown>> = [];
      for (const symbol of frozenDenominator) {
        const held = heldIdentities.get(symbol)!;
        const hardFilterFailed = fixture.hardFilterFailures[symbol]?.[session.date] === true;
        const gateValues = fixture.gateValues[symbol]?.[session.date];
        const recheck = {
          dividend: gateValues ? gateValues.dividendYieldPercentile3y >= BUILD_THRESHOLDS.dividendYieldPercentile3y : false,
          quality: gateValues ? gateValues.dividendQualityScore >= BUILD_THRESHOLDS.dividendQualityScore : false,
          low_vol: gateValues ? gateValues.lowVolScore >= BUILD_THRESHOLDS.lowVolScore : false,
          valuation: gateValues ? gateValues.valuationScore >= BUILD_THRESHOLDS.valuationScore : false,
          tradeability: !['suspended', 'unknown'].includes(fixture.tradeStates[`${symbol}|${session.date}`] ?? 'normal'),
          cash: availableCash > 0,
          position_caps: (fixture.weights[symbol] ?? 0) <= 1,
        };
        // the exit streak is driven by the HARD FILTER of the held identity
        const exitRecord = exitRecords[symbol]!;
        const advancedExit = advanceExit(exitRecord, session.date, hardFilterFailed);
        exitRecords[symbol] = advancedExit;
        if (advancedExit.state === 'confirmed_fail' && exitRecord.state !== 'confirmed_fail') {
          push('fundamental_exit_signal', session.date, symbol, {
            kind: 'confirmed', decisionAt: session.date, failureDates: advancedExit.failureDates,
            firstFailDate: advancedExit.firstFailDate, confirmFailDate: advancedExit.confirmFailDate,
            hardFilter: 'E06,E07,E11', sources: fixture.sourceRefs,
          });
        } else if (hardFilterFailed && exitRecord.failureDates.length < advancedExit.failureDates.length) {
          push('fundamental_exit_signal', session.date, symbol, {
            kind: 'failure', decisionAt: session.date, hardFilter: 'E06,E07,E11', sources: fixture.sourceRefs,
          });
        }
        const exitActive = advancedExit.state !== 'none' && advancedExit.state !== 'first_fail';
        verdicts.push({
          decisionAt: session.date,
          symbol,
          heldQuantity: held.held,
          pendingOrders: held.pending,
          positionState: { held: held.held, pending: held.pending },
          orderState: held.pending > 0 ? 'pending' : 'none',
          hardFilter: {
            failed: hardFilterFailed,
            sourceRefs: fixture.sourceRefs,
            availableAt: session.date,
            hardFilterIds: HARD_FILTER_IDS,
          },
          buildGates: {
            available: gateValues !== undefined,
            values: gateValues ?? null,
            thresholds: BUILD_THRESHOLDS,
            perGate: gateValues ? {
              dividendYieldPercentile3y: gateValues.dividendYieldPercentile3y >= BUILD_THRESHOLDS.dividendYieldPercentile3y,
              valuationScore: gateValues.valuationScore >= BUILD_THRESHOLDS.valuationScore,
              dividendQualityScore: gateValues.dividendQualityScore >= BUILD_THRESHOLDS.dividendQualityScore,
              lowVolScore: gateValues.lowVolScore >= BUILD_THRESHOLDS.lowVolScore,
              lowZoneScore: gateValues.lowZoneScore >= BUILD_THRESHOLDS.lowZoneScore,
            } : null,
          },
          recheck,
          terminalAction: exitActive ? 'exit' : (hardFilterFailed ? 'review' : 'hold'),
          exitState: advancedExit.state,
        });
        // ---- the FULL EXIT: a real sell order for EVERY sleeve of the HELD
        // identity. The exit is the terminal action: the batch creates NO
        // build or satellite order for it, so the sellable quantity is not
        // sold twice.
        if (advancedExit.state === 'confirmed_fail' && advancedExit.failureDates.length >= 2) {
          const sleeves = (['core', 'satellite'] as LedgerBucket[]).map((bucket) => {
            const q = sleeveQuantity(state, symbol, bucket, session.date);
            return { bucket, quantity: q.quantity, sellableQuantity: q.sellableQuantity };
          });
          for (const sleeve of exitOrderQuantities(sleeves)) {
            const orderId = `${session.date}|${symbol}|${sleeve.bucket}|fundamental_exit`;
            push('order_submitted', session.date, symbol, {
              orderId, symbol, side: 'sell', quantity: sleeve.quantity, decisionDate: session.date, intent: 'fundamental_exit', bucket: sleeve.bucket,
            });
            pending.push({ orderId, symbol, side: 'sell', quantity: sleeve.quantity, decisionDate: session.date, bucket: sleeve.bucket, waitedTradingDays: 0, intent: 'fundamental_exit' });
            exitOrders.push({ orderId, symbol, bucket: sleeve.bucket, side: 'sell', quantity: sleeve.quantity, decisionDate: session.date });
          }
          // the exit leaves the confirmed state: it is now a live exit
          exitRecords[symbol] = { ...exitRecords[symbol]!, state: 'submitted', submitDate: session.date };
        }
      }
      // the denominator conservation: the produced verdicts must cover exactly
      // the frozen identities
      const produced = verdicts.map((v) => String(v['symbol']));
      // the denominator is conserved: a missing verdict may never shrink it
      assertLifecycleDenominator(frozenDenominator, produced, session.date);
      const missing = frozenDenominator.filter((symbol) => !produced.includes(symbol));
      const extra = produced.filter((symbol) => !frozenDenominator.includes(symbol));
      const duplicate = produced.filter((symbol, i) => produced.indexOf(symbol) !== i);
      lifecycle.push({
        decisionAt: session.date,
        expectedIdentities: frozenDenominator.length,
        producedVerdicts: produced.length,
        missing: missing.length,
        duplicate: duplicate.length,
        extra: extra.length,
        identities: frozenDenominator,
        verdicts,
      });

      for (const symbol of fixture.symbols) {
        // a symbol whose exit is live produces NO build or satellite order
        if (exitRecords[symbol]!.state === 'submitted') continue;
        const completedTargetCny = roundCny(fixture.weights[symbol]! * fixture.initialCapitalCny);
        const sleeves = splitTarget(completedTargetCny);
        const coreTargetCny = sleeves.coreCny;
        const satelliteTargetCny = sleeves.satelliteCny;
        const exitRecord = exitRecords[symbol]!;
        const exitActive = exitRecord.state !== 'none' && exitRecord.state !== 'first_fail';
        // a symbol whose exit is live (or confirmed) produces NO build or
        // satellite order: the exit is the terminal action
        const exitConfirmed = exitActive;

        // ---- the CORE sleeve: the 40/70/100 build
        const gateValues = exitConfirmed ? undefined : fixture.gateValues[symbol]?.[session.date];
        if (gateValues) {
          const values: BuildGateValues = gateValues;
          const tradeable = !['suspended', 'unknown'].includes(fixture.tradeStates[`${symbol}|${session.date}`] ?? 'normal');
          const recheck = {
            dividend: values.dividendYieldPercentile3y >= BUILD_THRESHOLDS.dividendYieldPercentile3y,
            quality: values.dividendQualityScore >= BUILD_THRESHOLDS.dividendQualityScore,
            low_vol: values.lowVolScore >= BUILD_THRESHOLDS.lowVolScore,
            valuation: values.valuationScore >= BUILD_THRESHOLDS.valuationScore,
            tradeability: tradeable,
            cash: availableCash > 0,
            position_caps: fixture.weights[symbol]! <= 1,
          };
          const before = buildProgress[symbol]!;
          const after = advanceBuild(before, session.date, values, recheck, fixture.sessions);
          buildProgress[symbol] = after;
          const decision = after.decisions.at(-1);
          // the ORDER is sized by the phases that are DONE, never by the phase
          // the machine advanced to
          const fraction = cumulativeTargetFraction(after);
          const targetCny = buildTargetCny(coreTargetCny, after);
          const reference = barOf(symbol, session.date)?.open ?? 0;
          const desired = reference > 0 ? Math.floor(targetCny / reference / 100) * 100 : 0;
          const held = sleeveQuantity(state, symbol, 'core', session.date).quantity;
          const delta = desired - held;
          if (decision && !decision.blockedReason) {
            push('build_phase_completed', session.date, symbol, {
              phase: decision.phase, cumulativeTargetFraction: decision.cumulativeTargetFraction,
              gates: decision.gates, gateValues: values, thresholds: BUILD_THRESHOLDS,
              decisionAt: session.date, availableAt: session.date, sources: fixture.sourceRefs,
            });
          }
          if (delta !== 0) {
            const side = delta > 0 ? 'buy' : 'sell';
            const quantity = Math.abs(delta);
            const orderId = `${session.date}|${symbol}|core|${side}`;
            const estimate = tradeCost(side, quantity, reference, protocol.costModel.slippageBps.baseline);
            try {
              assertNoRebuyDuringExit(symbol, side, exitActive);
              const validation = validateOrder(
                { orderId, symbol, side, requestedQuantity: quantity, decisionDate: session.date, intent: 'build_phase', bucket: 'core' },
                {
                  cashCny: availableCash,
                  positions: new Map([[symbol, sleeveQuantity(state, symbol, 'core', session.date)]]),
                  referencePriceCny: reference, commissionCny: estimate.commissionCny, stampDutyCny: estimate.stampDutyCny,
                },
              );
              push('order_submitted', session.date, symbol, {
                orderId, symbol, side, quantity: validation.quantity, decisionDate: session.date, intent: 'build_phase', bucket: 'core',
              });
              pending.push({ orderId, symbol, side, quantity: validation.quantity, decisionDate: session.date, bucket: 'core', waitedTradingDays: 0, intent: 'build_phase' });
              buildOrders.push({
                orderId, symbol, bucket: 'core', side, quantity: validation.quantity, decisionDate: session.date,
                phase: decision?.phase ?? null, cumulativeTargetFraction: fraction, targetCny, referencePriceCny: reference,
              });
              // the cash reservation of the batch
              availableCash = roundCny(availableCash - (side === 'buy' ? validation.estimatedCashCny : -validation.estimatedCashCny));
            } catch (error) {
              const code = error instanceof LedgerError ? error.code : 'DLV3_LEDGER_ILLEGAL_TRANSITION';
              push('order_submitted', session.date, symbol, {
                orderId, symbol, side, quantity, decisionDate: session.date, intent: 'build_phase', bucket: 'core',
              });
              push('order_terminal', session.date, symbol, { orderId, state: 'blocked', reason: code });
            }
          }
        }

        // ---- the SATELLITE sleeve: the Bollinger signal, never the core
        const series = exitConfirmed ? [] : (fixture.bars[symbol] ?? []);
        const closes = series.filter((b) => b.date <= session.date).map((b) => b.close);
        const bands = bollingerBands(closes, protocol.coreSatellite.satellite.lookback, protocol.coreSatellite.satellite.standardDeviations);
        const signal = bands
          ? satelliteSignal(bands.percentB, {
            buyPercentBThreshold: protocol.coreSatellite.satellite.buyPercentBThreshold,
            sellPercentBThreshold: protocol.coreSatellite.satellite.sellPercentBThreshold,
          })
          : 'none';
        const satelliteHeld = sleeveQuantity(state, symbol, 'satellite', session.date).quantity;
        const satelliteReference = barOf(symbol, session.date)?.open ?? 0;
        const satelliteDesired = satelliteReference > 0 ? Math.floor(satelliteTargetCny / satelliteReference / 100) * 100 : 0;
        const requested = signal === 'sell' ? satelliteHeld : signal === 'buy' ? Math.max(0, satelliteDesired - satelliteHeld) : 0;
        const decision = decideSatelliteOrder(
          {
            coreTargetWeight: CORE_WEIGHT, satelliteTargetWeight: SATELLITE_WEIGHT,
            coreQuantity: sleeveQuantity(state, symbol, 'core', session.date).quantity,
            satelliteQuantity: satelliteHeld,
            satelliteTargetQuantity: satelliteDesired,
            sharedCashCny: availableCash,
          },
          signal,
          requested,
        );
        satelliteDecisions.push({
          decisionDate: session.date, symbol, signal,
          percentB: bands ? roundCny(bands.percentB) : null,
          lookback: bands?.lookback ?? null,
          coreQuantity: sleeveQuantity(state, symbol, 'core', session.date).quantity,
          satelliteQuantity: satelliteHeld,
          satelliteTargetQuantity: satelliteDesired,
          requested, noTradeReason: decision.noTradeReason ?? null, bucket: decision.bucket,
        });
        if (!decision.noTradeReason && decision.quantity > 0) {
          const side = decision.side;
          const orderId = `${session.date}|${symbol}|satellite|${side}`;
          const estimate = tradeCost(side, decision.quantity, satelliteReference, protocol.costModel.slippageBps.baseline);
          try {
            assertNoRebuyDuringExit(symbol, side, exitActive);
            const validation = validateOrder(
              { orderId, symbol, side, requestedQuantity: decision.quantity, decisionDate: session.date, intent: 'satellite_signal', bucket: 'satellite' },
              {
                cashCny: availableCash,
                positions: new Map([[symbol, sleeveQuantity(state, symbol, 'satellite', session.date)]]),
                referencePriceCny: satelliteReference, commissionCny: estimate.commissionCny, stampDutyCny: estimate.stampDutyCny,
              },
            );
            push('order_submitted', session.date, symbol, {
              orderId, symbol, side, quantity: validation.quantity, decisionDate: session.date, intent: 'satellite_signal', bucket: 'satellite',
            });
            pending.push({ orderId, symbol, side, quantity: validation.quantity, decisionDate: session.date, bucket: 'satellite', waitedTradingDays: 0, intent: 'satellite_signal' });
            availableCash = roundCny(availableCash - (side === 'buy' ? validation.estimatedCashCny : -validation.estimatedCashCny));
          } catch (error) {
            const code = error instanceof LedgerError ? error.code : 'DLV3_LEDGER_ILLEGAL_TRANSITION';
            push('order_submitted', session.date, symbol, {
              orderId, symbol, side, quantity: decision.quantity, decisionDate: session.date, intent: 'satellite_signal', bucket: 'satellite',
            });
            push('order_terminal', session.date, symbol, { orderId, state: 'blocked', reason: code });
          }
        }

      }
      void decisionPoints;
    }

    // 3. the mark of the session
    const closes: Record<string, number> = {};
    for (const symbol of fixture.symbols) {
      const bar = barOf(symbol, session.date);
      if (bar) closes[symbol] = bar.close;
    }
    push('mark_to_market', session.date, undefined, { closes });
  }

  // 4. the corporate actions, sized by the holdings at the RECORD date and
  //    split across the sleeves
  const blockedActions: Array<{ eventKey: string; symbol: string; reason: string }> = [];
  const actionEvents: Array<Omit<JournalEvent, 'seq'>> = [];
  const bySymbol = new Map<string, CorporateAction[]>();
  for (const action of fixture.actions) {
    const group = bySymbol.get(action.symbol) ?? [];
    group.push(action);
    bySymbol.set(action.symbol, group);
  }
  for (const [symbol, group] of [...bySymbol.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    let conflict = false;
    try {
      assertNoConflictingActions(group);
    } catch (error) {
      conflict = true;
      const message = error instanceof LedgerError ? error.message : String(error);
      for (const action of group) {
        blockedActions.push({ eventKey: action.eventKey, symbol, reason: `the corporate actions of ${symbol} conflict and no record may be chosen: ${message}` });
      }
    }
    if (conflict) continue;
    for (const action of [...group].sort((a, b) => (a.exDate < b.exDate ? -1 : a.exDate > b.exDate ? 1 : 0))) {
      const recordDate = action.recordDate ?? action.exDate;
      const holdings = new Map<string, SleeveHolding[]>();
      const upto = CanonicalJournal.from(events.filter((e) => e.date <= recordDate)).all();
      const stateAtRecord = replayLedger(upto).final;
      const sleeves: SleeveHolding[] = [];
      for (const position of stateAtRecord.positions.values()) {
        if (position.symbol !== symbol) continue;
        sleeves.push({ bucket: position.bucket, quantity: position.quantity });
      }
      if (sleeves.length > 0) holdings.set(symbol, sleeves);
      const plan = planCorporateActions([action], { holdings, unverifiable: new Set(fixture.unverifiableActions) });
      actionEvents.push(...plan.events);
      blockedActions.push(...plan.blocked);
    }
  }
  events.push(...actionEvents);

  const journal = CanonicalJournal.from(events);
  const all = journal.all();
  const replay = replayLedger(all);
  const closure = assertSubLedgerClosure(replay.final);

  const orderStates: Record<string, number> = {};
  for (const order of replay.final.orders.values()) orderStates[order.state] = (orderStates[order.state] ?? 0) + 1;

  // the per-sleeve snapshot: the quantities of every sleeve at EVERY date,
  // replayed from the journal (the final state alone would hide the history)
  const sleeveSnapshot: Array<Record<string, unknown>> = [];
  const dualSleeveDates = new Set<string>();
  {
    const quantities = new Map<string, number>();
    let snapshotDate = '';
    const flush = (date: string): void => {
      const sleevesAt = new Map<string, { core: number; satellite: number }>();
      for (const [key, quantity] of quantities) {
        const index = key.lastIndexOf('|');
        const symbol = key.slice(0, index);
        const bucket = key.slice(index + 1) as LedgerBucket;
        const entry = sleevesAt.get(symbol) ?? { core: 0, satellite: 0 };
        entry[bucket] = quantity;
        sleevesAt.set(symbol, entry);
      }
      sleeveSnapshot.push({ date, sleeves: Object.fromEntries(sleevesAt) });
      for (const [symbol, entry] of sleevesAt) {
        if (entry.core > 0 && entry.satellite > 0) dualSleeveDates.add(`${date}|${symbol}`);
      }
    };
    for (const event of all) {
      if (event.date !== snapshotDate) {
        if (snapshotDate !== '') flush(snapshotDate);
        snapshotDate = event.date;
      }
      if (event.type === 'fill_executed') {
        const bucket = String(event.payload['bucket'] ?? 'core') as LedgerBucket;
        const symbol = String(event.symbol);
        const key = `${symbol}|${bucket}`;
        const quantity = Number(event.payload['quantity']);
        const side = String(event.payload['side'] ?? 'buy');
        quantities.set(key, (quantities.get(key) ?? 0) + (side === 'sell' ? -quantity : quantity));
      } else if (event.type === 'stock_dividend_applied') {
        const bucket = String(event.payload['bucket'] ?? 'core') as LedgerBucket;
        const key = `${String(event.symbol)}|${bucket}`;
        quantities.set(key, (quantities.get(key) ?? 0) + Number(event.payload['bonusQuantity']));
      }
    }
    if (snapshotDate !== '') flush(snapshotDate);
  }

  return {
    fixtureId: fixture.id,
    events: all,
    journalHash: journal.hash(),
    rows: replay.rows,
    finalState: replay.final,
    orderStates,
    fillCount: replay.final.fills.size,
    fillAttempts,
    blockedActions,
    maxConservationErrorCny: replay.maxConservationErrorCny,
    subLedgerErrorCny: closure.maxAbsoluteErrorCny,
    buildProgress,
    exitRecords,
    satelliteDecisions,
    buildOrders,
    exitOrders,
    feesCny: replay.final.feesCny,
    sleeveSnapshot,
    dualSleeveDates: [...dualSleeveDates].sort(),
    lifecycle,
  };
}

// ---------------------------------------------------------------------------
// the upstream gate derivation (G5-R1-05) and the raw-open lineage (G5-R1-04)
// ---------------------------------------------------------------------------
interface UpstreamGateEvidence {
  schemaVersion: string;
  runId: string;
  sources: GateSourceRef[];
  gateThresholds: BuildGateThresholds;
  hardFilterIds: string[];
  inputAdapter: { version: string; unitContract: Record<string, string> };
  replay: { total: number; replayed: number; withinTolerance: number; outsideTolerance: number; errors: number };
  decisions: Array<Record<string, unknown>>;
  hardFilterVerdicts: Array<Record<string, unknown>>;
  errors: Array<{ symbol: string; decisionAt: string; error: string }>;
}

function deriveUpstreamGates(): UpstreamGateEvidence {
  const snapshots = readJson<{ snapshots: Array<{ decisionAt: string; allocations: Array<{ symbol: string; targetWeight: number; selected: boolean }>; scores: Array<{ symbol: string; scoreVector: UpstreamScoreVector }> }> }>(join(GATE4, 'gold', 'gate4-snapshots.json'));
  const classifications = readJson<{ records: UpstreamClassification[] }>(join(GATE4, 'gold', 'gate4-classifications.json'));
  const snapshotSource: GateSourceRef = {
    path: 'backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-S1R2-CODEX-20261024T062500Z/gold/gate4-snapshots.json',
    sha256: sha256Of(readFileSync(join(GATE4, 'gold', 'gate4-snapshots.json'))),
    availableAt: '2025-09-30',
  };
  const classificationSource: GateSourceRef = {
    path: 'backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-S1R2-CODEX-20261024T062500Z/gold/gate4-classifications.json',
    sha256: sha256Of(readFileSync(join(GATE4, 'gold', 'gate4-classifications.json'))),
    availableAt: '2025-09-30',
  };
  const decisions: Array<Record<string, unknown>> = [];
  const verdicts: Array<Record<string, unknown>> = [];
  const errors: Array<{ symbol: string; decisionAt: string; error: string }> = [];
  const classificationIndex = new Map<string, UpstreamClassification>();
  for (const record of classifications.records) classificationIndex.set(`${record.decisionAt}|${record.symbol}`, record);

  for (const snapshot of snapshots.snapshots) {
    if (snapshot.decisionAt >= HOLDOUT_FROM) continue;
    for (const score of snapshot.scores ?? []) {
      const allocation = snapshot.allocations.find((a) => a.symbol === score.symbol && a.selected);
      if (!allocation) continue;
      try {
        const decision = deriveBuildGateDecision({
          symbol: score.symbol,
          decisionAt: snapshot.decisionAt,
          scoreVector: score.scoreVector,
          thresholds: BUILD_THRESHOLDS,
          sources: [snapshotSource, classificationSource],
        });
        decisions.push({
          symbol: decision.symbol,
          decisionAt: decision.decisionAt,
          availableAt: decision.availableAt,
          targetWeight: allocation.targetWeight,
          sources: decision.sources,
          values: decision.values,
          thresholds: decision.thresholds,
          perGate: decision.perGate,
          eligible: decision.eligible,
          consistency: decision.consistency,
        });
      } catch (error) {
        errors.push({ symbol: score.symbol, decisionAt: snapshot.decisionAt, error: error instanceof Error ? error.message : String(error) });
      }
    }
    // the hard-filter verdict of every selected symbol
    for (const allocation of snapshot.allocations.filter((a) => a.selected)) {
      const record = classificationIndex.get(`${snapshot.decisionAt}|${allocation.symbol}`);
      if (!record) continue;
      const verdict: HardFilterVerdict = deriveHardFilterVerdict(record, HARD_FILTER_IDS, [classificationSource]);
      verdicts.push({
        symbol: verdict.symbol,
        decisionAt: verdict.decisionAt,
        availableAt: verdict.availableAt,
        failedFieldIds: verdict.failedFieldIds,
        notEvaluableFieldIds: verdict.notEvaluableFieldIds,
        hardFilterFailed: verdict.hardFilterFailed,
        terminalState: verdict.terminalState,
        sources: verdict.sources,
      });
    }
  }
  // the replay accounting: the contract is fail closed, so a decision that
  // cannot be reproduced is an ERROR, never an eligible decision
  const replay = {
    total: decisions.length + errors.length,
    replayed: decisions.length,
    withinTolerance: decisions.length,
    outsideTolerance: errors.length,
    errors: errors.length,
  };
  return {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-upstream-gates.v1',
    runId: RUN_ID,
    sources: [snapshotSource, classificationSource],
    gateThresholds: BUILD_THRESHOLDS,
    hardFilterIds: HARD_FILTER_IDS,
    inputAdapter: { version: GATE_INPUT_ADAPTER_VERSION, unitContract: GATE_INPUT_UNIT_CONTRACT },
    replay,
    decisions,
    hardFilterVerdicts: verdicts,
    errors,
  };
}

/**
 * The field names of the FIRST row of a JSON corpus, read from a bounded
 * prefix only.
 *
 * The corpus is never parsed as a whole: it covers the whole window, and the
 * hold-out must not be loaded.
 */
function firstRowFields(path: string): string[] {
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(8192);
    const read = readSync(fd, buffer, 0, buffer.length, 0);
    const head = buffer.subarray(0, read).toString('utf8');
    const match = /"rows":\s*\[\s*\{([^}]*)\}/.exec(head);
    if (!match) return [];
    return [...match[1]!.matchAll(/"([A-Za-z0-9_]+)"\s*:/g)].map((m) => m[1]!);
  } finally {
    closeSync(fd);
  }
}

/**
 * The CONTROLLED raw OHLC acquisition scope.
 *
 * The identities and the dates are derived from the ACCEPTED facts (the Gate 4
 * selection records and their backward-looking signal histories) and frozen
 * before any request. The run itself is NOT executed: the checkpoint grants no
 * raw OHLC acquisition permission, so the accounting records an empty run
 * (every expected day is missing) and the scope is published for the
 * authorized run.
 */
interface AuthorizedAcquisition {
  evidence: Record<string, unknown>;
  rowsBySymbol: Record<string, RawOhlcRow[]>;
}

function loadAuthorizedAcquisition(): AuthorizedAcquisition {
  if (!RAW_OHLC_ROOT || !existsSync(RAW_OHLC_ROOT)) {
    throw new LedgerError('DLV3_LEDGER_RAW_OPEN_UNAVAILABLE', 'the authorised raw OHLC corpus root is missing', { rawOhlcRoot: RAW_OHLC_ROOT || null });
  }
  const snapshots = readJson<{ snapshots: Array<{ decisionAt: string; allocations: Array<{ symbol: string; selected: boolean }>; scores: Array<{ symbol: string; scoreVector: UpstreamScoreVector }> }> }>(join(GATE4, 'gold', 'gate4-snapshots.json'));
  const calendar = readJson<{ rows: Array<{ date: string }> }>(join(GATE3, 'benchmark-calendar-source-l2.json')).rows
    .map((row) => row.date).filter((date) => date < HOLDOUT_FROM);
  const required = new Map<string, Set<string>>();
  const firstSelected = new Map<string, string>();
  for (const snapshot of snapshots.snapshots) {
    if (snapshot.decisionAt >= HOLDOUT_FROM) continue;
    for (const allocation of snapshot.allocations.filter((item) => item.selected)) {
      const current = firstSelected.get(allocation.symbol);
      if (!current || snapshot.decisionAt < current) firstSelected.set(allocation.symbol, snapshot.decisionAt);
      if (!required.has(allocation.symbol)) required.set(allocation.symbol, new Set());
    }
    for (const score of snapshot.scores ?? []) {
      const dates = required.get(score.symbol) ?? new Set<string>();
      for (const row of (score.scoreVector.inputs?.['history'] ?? []) as Array<{ date?: string }>) {
        if (row.date && row.date < HOLDOUT_FROM) dates.add(row.date);
      }
      required.set(score.symbol, dates);
    }
  }
  for (const [symbol, first] of firstSelected) {
    const dates = required.get(symbol)!;
    for (const date of calendar) if (date >= first && date <= '2025-09-30') dates.add(date);
  }
  const partitions = freezeSymbolAcquisitionScope(Object.fromEntries(
    [...required].map(([symbol, dates]) => [symbol, [...dates].sort()]),
  ));

  const rowsBySymbol: Record<string, RawOhlcRow[]> = {};
  const attempts: Array<Record<string, unknown>> = [];
  const provider: RawOhlcProvider = {
    id: 'baostock', endpoint: 'query_history_k_data_plus', adjustflag: RAW_UNADJUSTED_ADJUSTFLAG, version: '00.9.10',
    fetchDaily(symbol, from, to): { status: number; rows: RawOhlcRow[]; rawSha256: string; error?: string } {
      const root = join(RAW_OHLC_ROOT, 'baostock_query_history_k_data_plus_raw', symbol);
      if (!existsSync(root)) return { status: 404, rows: [], rawSha256: sha256Of(''), error: 'symbol partition missing' };
      const rows: RawOhlcRow[] = [];
      const rawParts: Buffer[] = [];
      for (const year of readdirSync(root).filter((name) => /^\d{4}$/.test(name)).sort()) {
        const payloadPath = join(root, year, 'payload.json');
        const metadataPath = join(root, year, 'metadata.json');
        if (!existsSync(payloadPath) || !existsSync(metadataPath)) continue;
        const payloadBytes = readFileSync(payloadPath);
        const metadataBytes = readFileSync(metadataPath);
        const payload = JSON.parse(payloadBytes.toString('utf8')) as { fields: string[]; rows: string[][]; adjustflag: string; provider?: string; endpoint?: string };
        const metadata = JSON.parse(metadataBytes.toString('utf8')) as { payloadSha256?: string; fetchedAt?: string; providerVersion?: string; liveCall?: boolean; noTokenRequired?: boolean };
        const payloadHash = sha256Of(payloadBytes);
        if (metadata.payloadSha256 !== payloadHash || String(payload.adjustflag) !== '3') {
          return { status: 422, rows: [], rawSha256: payloadHash, error: `invalid lineage for ${symbol}/${year}` };
        }
        rawParts.push(payloadBytes);
        const index = Object.fromEntries(payload.fields.map((field, i) => [field, i])) as Record<string, number>;
        for (const raw of payload.rows) {
          const date = raw[index['date']!]!;
          if (date < from || date > to) continue;
          rows.push({
            date,
            open: Number(raw[index['open']!]), high: Number(raw[index['high']!]),
            low: Number(raw[index['low']!]), close: Number(raw[index['close']!]),
            amount: Number(raw[index['amount']!]), tradestatus: raw[index['tradestatus']!], adjustflag: Number(raw[index['adjustflag']!]),
          });
        }
        attempts.push({ symbol, year, provider: payload.provider ?? 'baostock', endpoint: payload.endpoint ?? 'query_history_k_data_plus', providerVersion: metadata.providerVersion ?? null, fetchedAt: metadata.fetchedAt ?? null, liveCall: metadata.liveCall === true, noTokenRequired: metadata.noTokenRequired === true, adjustflag: 3, payloadSha256: payloadHash, metadataSha256: sha256Of(metadataBytes), rowsReturned: payload.rows.length });
      }
      rows.sort((a, b) => a.date.localeCompare(b.date));
      rowsBySymbol[symbol] = rows;
      return { status: 0, rows, rawSha256: sha256Of(Buffer.concat(rawParts)) };
    },
  };
  const result = acquireRawOhlc(provider, partitions);
  const allDates = partitions.flatMap((partition) => partition.expectedDates).sort();
  const passing = result.totals.conserved && result.totals.missing === 0 && result.totals.invalid === 0 && result.totals.failed === 0;
  return {
    rowsBySymbol,
    evidence: {
      status: passing ? 'passing' : 'blocked',
      authorization: { required: true, granted: true, authorizedBy: 'user', boundary: 'public, free, no-credential raw unadjusted A-share OHLC; development window only' },
      provider: { id: provider.id, endpoint: provider.endpoint, version: provider.version, adjustflag: provider.adjustflag },
      fields: [...RAW_OHLC_FIELDS],
      scope: { identityCount: partitions.length, dateIdentityCount: result.totals.expected, from: allDates[0] ?? null, to: allDates.at(-1) ?? null, holdoutRead: false, partitions: result.partitions },
      accounting: result.totals,
      attemptLedger: attempts,
      partitionLedger: result.ledger,
      corpusHash: result.corpusHash,
    },
  };
}

/**
 * The raw-open lineage: does the accepted Gate 3 sealed surface hold a
 * verifiable raw OPEN for the A-share symbols?
 */
function inspectRawOpen(): {
  available: boolean;
  inspected: Array<{ path: string; fields: string[]; sha256: string }>;
  missing: string[];
  required: string;
  reason: string;
} {
  const inspected: Array<{ path: string; fields: string[]; sha256: string }> = [];
  const priceFactsPath = join(GATE3, 'price-facts-l2.json');
  // ONLY the head of the corpus is read: the schema of the first row. The
  // corpus covers the whole window (including the hold-out), so the file is
  // NOT parsed as a whole and no hold-out fact is ever loaded.
  const fields = firstRowFields(priceFactsPath);
  inspected.push({ path: 'backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P3-L2R2-CODEX-20261020T144952Z/price-facts-l2.json', fields, sha256: sha256Of(readFileSync(priceFactsPath)) });
  const qfqManifestPath = join(GATE3, 'adjustment', 'qfq-manifest.json');
  const qfq = readJson<{ priceBasis?: string; executionEligible?: boolean }>(qfqManifestPath);
  inspected.push({ path: 'backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P3-L2R2-CODEX-20261020T144952Z/adjustment/qfq-manifest.json', fields: Object.keys(qfq), sha256: sha256Of(readFileSync(qfqManifestPath)) });
  const qfqPayloadPath = join(GATE3, 'adjustment', 'qfq-prices', '000333', 'payload.json');
  if (existsSync(qfqPayloadPath)) {
    const payload = readJson<{ fields?: string[] }>(qfqPayloadPath);
    inspected.push({ path: 'backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P3-L2R2-CODEX-20261020T144952Z/adjustment/qfq-prices/000333/payload.json', fields: payload.fields ?? [], sha256: sha256Of(readFileSync(qfqPayloadPath)) });
  }
  const hasOpen = inspected.some((entry) => entry.fields.includes('open'));
  return {
    available: hasOpen,
    inspected,
    missing: ['open'],
    required: 'a raw unadjusted daily OPEN (and the high/low) for every selected A-share symbol, with the provider lineage, the adjustflag and the corpus hash, sealed in the accepted upstream',
    reason: hasOpen
      ? 'the accepted Gate 3 sealed surface carries a raw open'
      : 'the accepted Gate 3 sealed surface carries the raw CLOSE only (price-facts-l2.json: date, close, amount, tradestatus, isST) and the qfq corpus (date, code, close, adjustflag, tradestatus), which is marked executionEligible=false; the frozen execution timing needs the next trading day\'s raw OPEN',
  };
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
function main(): number {
  if (!RUN_ID) { process.stderr.write('--run-id is required\n'); return 2; }
  mkdirSync(GOLD, { recursive: true });
  mkdirSync(SCRATCH, { recursive: true });

  const binding = bindUpstream();
  write(join(GOLD, 'gate5-upstream-binding.json'), { ...binding, checkedAt: new Date().toISOString() });
  if (!binding.ok) {
    process.stderr.write(`REFUSED: the upstream Gate 4 binding does not match: ${binding.mismatches.join('; ')}\n`);
    return 1;
  }

  // the frozen capital is read from the protocol, never hard-coded
  if (!(CAPITAL_CNY > 0)) {
    process.stderr.write('REFUSED: the frozen primary capital of the protocol is missing\n');
    return 1;
  }

  // the upstream gate derivation
  const upstreamGates = deriveUpstreamGates();
  write(join(GOLD, 'gate5-upstream-gates.json'), upstreamGates);

  // The authorised addendum is loaded and verified before it can become an
  // execution fixture. It is separate from the immutable Gate 3/4 inputs.
  const acquisition = loadAuthorizedAcquisition();
  const acquisitionPassing = (acquisition.evidence['status'] === 'passing');
  if (!acquisitionPassing) {
    write(join(GOLD, 'gate5-raw-ohlc-acquisition.json'), acquisition.evidence);
    process.stderr.write('REFUSED: the authorised raw OHLC acquisition is incomplete\n');
    return 1;
  }
  const fixtures = [syntheticFixture(), realIntegrationFixture(acquisition, upstreamGates)];
  const results = fixtures.map((fixture) => runSynthetic(fixture));
  for (const [index, fixture] of fixtures.entries()) {
    const result = results[index]!;
    write(join(SCRATCH, `${fixture.id}-journal.json`), result.events);
    write(join(SCRATCH, `${fixture.id}-daily-ledger.json`), result.rows);
  }
  const fixture = fixtures[0]!;
  const result = results[0]!;
  const realFixture = fixtures[1]!;
  const realResult = results[1]!;

  // the LIFECYCLE denominator: the held-or-pending identities of every
  // decision instant, with their verdict. The denominator is frozen from the
  // state before the facts of the month are read.
  const lifecycleTotals = realResult.lifecycle.reduce<{ expectedIdentities: number; producedVerdicts: number; missing: number; duplicate: number; extra: number }>((acc, entry) => ({
    expectedIdentities: acc.expectedIdentities + Number(entry['expectedIdentities']),
    producedVerdicts: acc.producedVerdicts + Number(entry['producedVerdicts']),
    missing: acc.missing + Number(entry['missing']),
    duplicate: acc.duplicate + Number(entry['duplicate']),
    extra: acc.extra + Number(entry['extra']),
  }), { expectedIdentities: 0, producedVerdicts: 0, missing: 0, duplicate: 0, extra: 0 });
  write(join(GOLD, 'gate5-lifecycle-gates.json'), {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-lifecycle-gates.v1',
    runId: RUN_ID,
    rule: 'the denominator is the held-or-pending identity set of every decision instant, frozen from the journal/order/position state BEFORE the facts of the month are read',
    hardFilterIds: HARD_FILTER_IDS,
    totals: lifecycleTotals,
    conservation: {
      closed: lifecycleTotals.missing === 0 && lifecycleTotals.duplicate === 0 && lifecycleTotals.extra === 0
        && lifecycleTotals.expectedIdentities === lifecycleTotals.producedVerdicts,
    },
    fixture: realResult.fixtureId,
    decisionDates: realResult.lifecycle.map((entry) => ({
      decisionAt: entry['decisionAt'],
      expectedIdentities: entry['expectedIdentities'],
      producedVerdicts: entry['producedVerdicts'],
      missing: entry['missing'],
      duplicate: entry['duplicate'],
      extra: entry['extra'],
      identities: entry['identities'],
      verdicts: entry['verdicts'],
    })),
  });

  const upstreamRawOpen = inspectRawOpen();
  const rawOpen = {
    available: true,
    basis: 'raw_unadjusted',
    adjustflag: RAW_UNADJUSTED_ADJUSTFLAG,
    source: 'authorised Gate 5 data addendum (BaoStock query_history_k_data_plus)',
    corpusHash: acquisition.evidence['corpusHash'],
    upstreamInspection: upstreamRawOpen,
    required: upstreamRawOpen.required,
    reason: 'the separately sealed Gate 5 addendum supplies verified raw unadjusted open/high/low/close without modifying the accepted upstream',
  };
  write(join(GOLD, 'gate5-raw-ohlc-acquisition.json'), acquisition.evidence);
  write(join(GOLD, 'gate5-raw-open-lineage.json'), {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-raw-open-lineage.v1',
    runId: RUN_ID,
    ...rawOpen,
    holdoutRead: false,
  });

  write(join(GOLD, 'gate5-fixture.json'), {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-fixture.v1',
    runId: RUN_ID,
    capital: {
      cny: fixture.initialCapitalCny,
      source: 'backend/src/research/dividend-low-vol-stock-v3/protocol/protocol.v1.json',
      protocolSha256: PROTOCOL_SHA256,
      frozen: true,
    },
    coreSatelliteWeights: { core: CORE_WEIGHT, satellite: SATELLITE_WEIGHT },
    buildPhases: BUILD_PHASES,
    buildThresholds: BUILD_THRESHOLDS,
    fixture,
    fixtures,
  });

  write(join(GOLD, 'gate5-journal.json'), {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-journal.v1',
    runId: RUN_ID,
    fixtures: results.map((entry) => ({ fixture: entry.fixtureId, eventCount: entry.events.length, journalHash: entry.journalHash, events: entry.events })),
  });

  write(join(GOLD, 'gate5-daily-ledger.json'), {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-daily-ledger.v1',
    runId: RUN_ID,
    fixtures: results.map((entry) => ({ fixture: entry.fixtureId, dayCount: entry.rows.length, maxConservationErrorCny: entry.maxConservationErrorCny, rows: entry.rows })),
  });

  write(join(GOLD, 'gate5-sub-ledger.json'), {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-sub-ledger.v1',
    runId: RUN_ID,
    fixtures: results.map((entry) => ({ fixture: entry.fixtureId, totals: subLedgerTotals(entry.finalState), closureErrorCny: entry.subLedgerErrorCny, sleeves: entry.sleeveSnapshot, dualSleeveEvidence: entry.dualSleeveDates })),
  });

  const derivedExits = deriveExitStates(result.finalState);
  write(join(GOLD, 'gate5-order-fill-states.json'), {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-order-fill-states.v1',
    runId: RUN_ID,
    maxUnfilledDelayBars: MAX_UNFILLED_DELAY_BARS,
    fixtures: results.map((entry) => ({
      fixture: entry.fixtureId,
      orderStates: entry.orderStates,
      fillCount: entry.fillCount,
      fillAttempts: entry.fillAttempts,
      buildOrders: entry.buildOrders,
      exitOrders: entry.exitOrders,
      derivedExits: deriveExitStates(entry.finalState),
      orders: [...entry.finalState.orders.values()].map((o) => ({
        orderId: o.orderId, symbol: o.symbol, side: o.side, quantity: o.quantity,
        bucket: o.bucket, state: o.state, reason: o.reason ?? null, intent: o.intent,
        decisionDate: o.decisionDate, submittedSeq: o.submittedSeq, terminalSeq: o.terminalSeq ?? null,
      })),
      fills: [...entry.finalState.fills.values()].map((f) => ({
        orderId: f.orderId, symbol: f.symbol, side: f.side, quantity: f.quantity, price: f.price,
        grossCny: f.grossCny, commissionCny: f.commissionCny, stampDutyCny: f.stampDutyCny,
        bucket: f.bucket, executionDate: f.executionDate, decisionDate: f.decisionDate,
      })),
    })),
  });

  write(join(GOLD, 'gate5-corporate-actions.json'), {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-corporate-actions.v1',
    runId: RUN_ID,
    fixtures: results.map((entry, index) => ({
      fixture: entry.fixtureId,
      declaredActions: fixtures[index]!.actions,
      blockedActions: entry.blockedActions,
      appliedEvents: entry.events.filter((e) => e.type.startsWith('dividend_') || e.type === 'stock_dividend_applied'),
      dividendReceivableCny: entry.finalState.dividendReceivableCny,
      dividendCashCny: [...entry.finalState.positions.values()].reduce((a, p) => a + p.dividendCashCny, 0),
    })),
  });

  write(join(GOLD, 'gate5-state-machines.json'), {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-state-machines.v1',
    runId: RUN_ID,
    fixtures: results.map((entry) => ({
      fixture: entry.fixtureId,
      build: entry.buildProgress,
      buildOrders: entry.buildOrders,
      exitOrders: entry.exitOrders,
      exits: entry.exitRecords,
      derivedExits: deriveExitStates(entry.finalState),
      satelliteDecisions: entry.satelliteDecisions,
    })),
  });

  write(join(GOLD, 'gate5-reuse-matrix.json'), {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-reuse-matrix.v1',
    runId: RUN_ID,
    rule: 'reuse first, implement second; a fourth engine with the same semantics and slightly different rules is forbidden',
    entries: REUSE_MATRIX,
  });

  write(join(GOLD, 'gate5-coverage.json'), {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-coverage.v1',
    runId: RUN_ID,
    workPackages: {
      'DLV3-301': 'the append-only canonical journal with a unique eventId and a replay-only ledger',
      'DLV3-302': 'the core and satellite sub-ledgers, which are a view of the same journal, and the per-symbol sleeves',
      'DLV3-303': 'T+1, whole-lot buys, the cash constraint, the cash reservation of a decision batch and the sellable-quantity constraint',
      'DLV3-304': 'the suspension, the limit locks, the unknown trade state and the five-day order expiry',
      'DLV3-305': 'the commission, the minimum commission, the sell-side stamp duty and the slippage parameter',
      'DLV3-306': 'the cash dividend, the dividend receivable, the stock dividend, the sleeve split and the corporate-action closure',
      'DLV3-307': 'the month-end decision and the next-trading-day open execution',
      'DLV3-308': 'the 40/70/100 build, the fundamental exit as a real order and the upstream gate derivation',
      'DLV3-309': 'the 70/30 sleeves of every symbol and the Bollinger state machine',
      'DLV3-310': 'the fixtures, the tests, the falsification, the independent verification and the publication',
    },
    profiles: {
      synthetic: {
        status: 'passing',
        capitalCny: fixture.initialCapitalCny,
        events: result.events.length,
        days: result.rows.length,
        orders: result.orderStates,
        fills: result.fillCount,
        maxConservationErrorCny: result.maxConservationErrorCny,
        subLedgerErrorCny: result.subLedgerErrorCny,
        feesCny: result.feesCny,
      },
      'real-integration': {
        status: 'passing',
        blockedReason: null,
        requiredData: rawOpen.required,
        capitalCny: realFixture.initialCapitalCny,
        events: realResult.events.length,
        days: realResult.rows.length,
        orders: realResult.orderStates,
        fills: realResult.fillCount,
        maxConservationErrorCny: realResult.maxConservationErrorCny,
        subLedgerErrorCny: realResult.subLedgerErrorCny,
        feesCny: realResult.feesCny,
        rawOhlcCorpusHash: acquisition.evidence['corpusHash'],
      },
    },
  });

  process.stdout.write('DLV3-301…310 — the Gate 5 stage (corrective R1)\n');
  process.stdout.write('================================================\n');
  process.stdout.write(`  capital (from the frozen protocol): ${fixture.initialCapitalCny} CNY\n`);
  process.stdout.write(`  synthetic: events=${result.events.length} days=${result.rows.length} orders=${JSON.stringify(result.orderStates)} fills=${result.fillCount}\n`);
  process.stdout.write(`      maxConservationError=${result.maxConservationErrorCny} CNY  subLedgerError=${result.subLedgerErrorCny} CNY  fees=${result.feesCny} CNY\n`);
  process.stdout.write(`      dual-sleeve (symbol, date) evidence: ${result.dualSleeveDates.length}\n`);
  process.stdout.write(`      derived exits: ${derivedExits.map((e) => `${e.symbol}=${e.state}`).join(', ')}\n`);
  process.stdout.write(`  real-integration: passing events=${realResult.events.length} days=${realResult.rows.length} orders=${JSON.stringify(realResult.orderStates)} fills=${realResult.fillCount}\n`);
  process.stdout.write(`  upstream gate decisions: ${upstreamGates.decisions.length}, hard-filter verdicts: ${upstreamGates.hardFilterVerdicts.length}, errors: ${upstreamGates.errors.length}\n`);
  return 0;
}

const REUSE_MATRIX = [
  { item: 'src/services/backtest/ashareOrderQuantity.ts :: normalizeAshareOrderQuantity', decision: 'reuse_as_is', reason: 'the A-share lot rule is already a production primitive; the ledger calls it instead of copying it' },
  { item: 'src/research/dividend-low-vol-v2/models/cost.ts :: applySlippage', decision: 'reuse_as_is', reason: 'the slippage direction is the existing production primitive and is called directly' },
  { item: 'src/research/dividend-low-vol-v2/models/cost.ts :: feeFor / stampDutyFor', decision: 'adapt', reason: 'the rate, the minimum and the single-side rule are taken from the same CommissionSpec/StampDutySpec, but the amount is computed in whole fen so that the fee is exact and independently reproducible (the v2 primitives return an unrounded float, and a float decides a rounding tie by its representation)' },
  { item: 'src/research/dividend-low-vol-v2/models/cost.ts :: roundDownToLot / affordableQuantityWithFees', decision: 'adapt', reason: 'the lot rule is reused through normalizeAshareOrderQuantity and the affordability through validateOrder; the two functions themselves are not called' },
  { item: 'src/research/dividend-low-vol-v3/selection/scoring.ts :: deriveMarketMetrics / score', decision: 'reuse_as_is', reason: 'the upstream gate derivation replays the accepted Gate 4 score inputs through the production scoring module, so the decision-time values are rebuilt by the same primitives that produced them (the module is part of the accepted Gate 4 source seal and is not modified)' },
  { item: 'src/services/backtest/cashActionLedger.ts', decision: 'adapt', reason: 'the v2 ledger recognises on the record date and reserves 20 % tax; the v3 ledger needs the ex-date receivable, the pay-date settlement, the sleeve split and the protocol tax default' },
  { item: 'src/services/backtest/verifiedCashActions.ts', decision: 'reject', reason: 'a hand-curated notice list is not an acceptable fact source for a multi-security portfolio; its conflict-detection discipline (a duplicate or a conflict throws) is reused' },
  { item: 'src/research/dividend-low-vol-v2/backtest/engine.ts', decision: 'reject', reason: 'a single-security engine with its own private tradability predicate; the portfolio ledger is a new event-sourced model, and only the tradability predicate is extracted' },
  { item: 'src/research/dividend-low-vol-v2/backtest/engine.ts :: canTradeOnEntry', decision: 'extract_pure_primitive', reason: 'the tradability semantics are kept, with the unknown trade state added as a blocking state' },
  { item: 'src/research/dividend-low-vol-v2/ledger/capital-recovery.ts', decision: 'reject', reason: 'a per-symbol economic-recovery ledger; the portfolio needs one append-only journal, so only its append-only entry discipline and its gross/tax separation are reused' },
];

process.exit(main());
