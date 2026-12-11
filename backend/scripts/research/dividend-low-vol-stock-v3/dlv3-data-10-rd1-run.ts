#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import { deriveDailyLimitStates } from '../../../src/research/dividend-low-vol-stock-v3/data/contracts.js';
import {
  replayP4ResearchCell,
  type P4ReplayActionRow,
  type P4ReplayBar,
  type P4ReplayCellResult,
  type P4ReplayClassificationRow,
  type P4ReplayFacts,
  type P4ReplaySelectionRow,
} from './dlv3-data-6-p4-run-engine.js';

const RUN_ID = 'DLV3-STAGE10-RD1-CODEX-FIX-20261028T150000Z';
const WINDOW = { from: '2025-10-01', to: '2026-09-30', classification: 'exposed_diagnostic' as const };
const CONTRACT_SHA256 = 'b64959f873ff5535e4aff9cdee208eee4bc7f96e9b53a7d30c916cdd8696199a';
const STAGE10_SEAL_SHA256 = 'f3020067dfa62a074cbe069ec088931253e5fc34ccd7ab09001c890b1269142b';
const SELECTED_SYMBOLS = ['000333', '600036', '600887', '600941'] as const;

const args = process.argv.slice(2);
const arg = (name: string): string => { const index = args.indexOf(`--${name}`); if (index < 0 || !args[index + 1]) throw new Error(`missing --${name}`); return args[index + 1]!; };
const root = resolve(arg('root'));
const stage10 = resolve(arg('stage10'));
if (basename(root) !== RUN_ID || basename(stage10) !== 'DLV3-STAGE10-C0-20261028T000000Z') throw new Error('RD1_ROOT_IDENTITY_MISMATCH');
const sha = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
if (sha(readFileSync(join(stage10, 'SHA256SUMS'))) !== STAGE10_SEAL_SHA256) throw new Error('RD1_STAGE10_SEAL_DRIFT');
const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(',')}]`
  : value !== null && typeof value === 'object'
    ? `{${Object.keys(value as Record<string, unknown>).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`
    : JSON.stringify(value === undefined ? null : value);
const writeJson = (path: string, value: unknown): void => writeFileSync(path, `${canonical(value)}\n`, 'utf8');
const toFen = (value: unknown): number => Math.round(Number(value) * 100);

const supplement = new Map<string, Map<string, { tradestatus: string; isST: string; open: string; high: string; low: string; close: string; preclose: string }>>();
for (const symbol of SELECTED_SYMBOLS) {
  const payload = readJson<{ rowCount: number; rows: Array<{ date: string; tradestatus: string; isST: string; open: string; high: string; low: string; close: string; preclose: string }> }>(join(root, 'trade-state', `${symbol}.json`));
  if (payload.rowCount !== 241 || payload.rows.some((row) => !['0', '1'].includes(row.tradestatus) || !['0', '1'].includes(row.isST))) throw new Error(`RD1_TRADE_STATE_INCOMPLETE: ${symbol}`);
  supplement.set(symbol, new Map(payload.rows.map((row) => [row.date, {
    tradestatus: row.tradestatus, isST: row.isST, open: row.open, high: row.high, low: row.low, close: row.close, preclose: row.preclose,
  }])));
}

const bars = new Map<string, Map<string, P4ReplayBar>>();
for (const symbol of SELECTED_SYMBOLS) {
  const perSymbol = new Map<string, P4ReplayBar>();
  const warmup = readJson<{ purpose: string; rowCount: number; rows: Array<{ date: string; open: string; high: string; low: string; close: string; preclose: string; amount: string; tradestatus: string; isST: string }> }>(join(root, 'warmup', `${symbol}.json`));
  if (warmup.purpose !== 'signal_only_not_performance' || warmup.rowCount < 250 || warmup.rows.at(-1)?.date !== '2025-09-30') {
    throw new Error(`RD1_WARMUP_INVALID: ${symbol}`);
  }
  for (const row of warmup.rows) {
    const limit = deriveDailyLimitStates({
      symbol, tradeDate: row.date, open: Number(row.open), high: Number(row.high), low: Number(row.low), close: Number(row.close),
      preclose: Number(row.preclose), tradestatus: Number(row.tradestatus), isST: Number(row.isST),
    });
    if (limit.atOpenLimitUpState === 'unknown' || limit.atOpenLimitDownState === 'unknown') throw new Error(`RD1_WARMUP_LIMIT_UNKNOWN: ${symbol} ${row.date}`);
    const tradeState = row.tradestatus === '0' ? 'suspended'
      : limit.atOpenLimitUpState === 'true' ? 'limit_up_locked'
        : limit.atOpenLimitDownState === 'true' ? 'limit_down_locked' : 'normal';
    perSymbol.set(row.date, {
      date: row.date, openFen: toFen(row.open), highFen: toFen(row.high), lowFen: toFen(row.low), closeFen: toFen(row.close),
      amountFen: toFen(row.amount || 0), tradeState, tradeStatusObserved: true, limitStateObserved: true,
    });
  }
  for (const year of ['2025', '2026']) {
    const payload = readJson<{ rows: Array<Record<string, unknown>> }>(join(stage10, 'acquisition', 'raw_ohlc', `raw_ohlc|${symbol}|${year}`, 'payload.json'));
    for (const row of payload.rows) {
      const date = String(row['date']);
      const state = supplement.get(symbol)!.get(date);
      if (!state) throw new Error(`RD1_TRADE_STATE_MISSING: ${symbol} ${date}`);
      if (['open', 'high', 'low', 'close'].some((field) => Math.abs(Number(row[field]) - Number(state[field as 'open' | 'high' | 'low' | 'close'])) > 0.011)) {
        throw new Error(`RD1_SAME_FACT_OHLC_MISMATCH: ${symbol} ${date}`);
      }
      const limit = deriveDailyLimitStates({
        symbol, tradeDate: date, open: Number(row['open']), high: Number(row['high']), low: Number(row['low']), close: Number(row['close']),
        preclose: Number(state.preclose), tradestatus: Number(state.tradestatus), isST: Number(state.isST),
      });
      if (limit.atOpenLimitUpState === 'unknown' || limit.atOpenLimitDownState === 'unknown') throw new Error(`RD1_LIMIT_STATE_UNKNOWN: ${symbol} ${date}`);
      const tradeState = state.tradestatus === '0' ? 'suspended'
        : limit.atOpenLimitUpState === 'true' ? 'limit_up_locked'
          : limit.atOpenLimitDownState === 'true' ? 'limit_down_locked' : 'normal';
      perSymbol.set(date, {
        date, openFen: toFen(row['open']), highFen: toFen(row['high']), lowFen: toFen(row['low']), closeFen: toFen(row['close']),
        amountFen: toFen(row['amount'] ?? 0), tradeState, tradeStatusObserved: true, limitStateObserved: true,
      });
    }
  }
  bars.set(symbol, perSymbol);
}

type BenchmarkPayload = { rows: Array<{ tradeDate: string; close: number }> };
const benchmark = (code: string): Map<string, number> => {
  const payload = readJson<BenchmarkPayload>(join(stage10, 'acquisition', 'benchmark', `benchmark|${code}`, 'payload.json'));
  return new Map(payload.rows.map((row) => [row.tradeDate, toFen(row.close)]));
};
const benchmarkB0 = benchmark('H00300');
const benchmarkB1 = benchmark('H20269');
const p0Payload = readJson<{ rows: Array<{ date: string; close: string }> }>(join(stage10, 'acquisition', 'proxy_series', 'proxy_series|512890', 'payload.json'));
const proxyP0 = new Map(p0Payload.rows.map((row) => [row.date, toFen(row.close)]));
const calendar = [...proxyP0.keys()].filter((date) => benchmarkB0.has(date) && benchmarkB1.has(date)).sort();
if (calendar.length !== 241 || calendar[0] !== '2025-10-09' || calendar.at(-1) !== WINDOW.to) throw new Error(`RD1_CALENDAR_MISMATCH: ${calendar.length} ${calendar[0]} ${calendar.at(-1)}`);
for (const symbol of SELECTED_SYMBOLS) if (calendar.some((date) => !bars.get(symbol)!.has(date))) throw new Error(`RD1_BAR_CALENDAR_GAP: ${symbol}`);

const snapshots = readJson<{ snapshots: Array<Record<string, unknown>> }>(join(stage10, 'selection', 'gold', 'gate4-snapshots.json'));
const selection = new Map<string, P4ReplaySelectionRow[]>();
for (const snapshot of snapshots.snapshots) {
  const decisionAt = String(snapshot['decisionAt']);
  const scores = (snapshot['scores'] ?? []) as Array<Record<string, unknown>>;
  const vectors = new Map(scores.map((entry) => [String(entry['symbol']), (entry['scoreVector'] ?? {}) as Record<string, unknown>]));
  selection.set(decisionAt, ((snapshot['allocations'] ?? []) as Array<Record<string, unknown>>).map((row) => ({
    decisionAt, symbol: String(row['symbol']), targetWeight: Number(row['targetWeight']), rank: Number(row['rank']),
    industryCode: String(row['industryCode']), scoreVector: vectors.get(String(row['symbol'])) ?? {},
  })));
}
const selectedIdentityCount = [...selection.values()].reduce((sum, rows) => sum + rows.length, 0);
if (selection.size !== 12 || selectedIdentityCount !== 13) throw new Error(`RD1_SELECTION_DENOMINATOR_MISMATCH: ${selection.size}/${selectedIdentityCount}`);
const classificationPayload = readJson<{ records: P4ReplayClassificationRow[] }>(join(stage10, 'selection', 'gold', 'gate4-classifications.json'));
const classifications = new Map(classificationPayload.records.map((row) => [`${row.decisionAt}|${row.symbol}`, row]));

const actionPayload = readJson<{ rows: P4ReplayActionRow[] }>(join(stage10, 'derived', 'corporate-action-events.json'));
const actions = new Map<string, P4ReplayActionRow[]>();
for (const row of actionPayload.rows) actions.set(row.symbol, [...(actions.get(row.symbol) ?? []), row]);
const facts: P4ReplayFacts = { bars, selection, classifications, actions, benchmarkB0, benchmarkB1, proxyP0 };
const cells = (['R0', 'R1', 'R2'] as const).map((arm) => replayP4ResearchCell({
  arm, capitalFen: 30_000_000, slippageBps: 0, executionDelayDays: 1, costMultiplier: 1, facts, calendar, researchWindow: WINDOW,
}));
if (cells.some((cell) => cell.errors.length > 0 || cell.orders === 0 || cell.fills === 0 || cell.maxConservationErrorFen > 1 || cell.attribution?.withinTolerance !== true)) {
  throw new Error(`RD1_REPLAY_FAILED: ${cells.map((cell) => `${cell.arm}:orders=${cell.orders}:fills=${cell.fills}:error=${cell.errors.join(',')}`).join(';')}`);
}

const compact = (cell: P4ReplayCellResult) => ({
  arm: cell.arm, metrics: cell.metrics, benchmarks: cell.benchmarks, turnover: cell.turnover, averageCashWeight: cell.averageCashWeight,
  cashDragVsB1Fen: cell.cashDragVsB1Fen, attribution: cell.attribution, fees: cell.fees, dividendCashFen: cell.dividendCashFen,
  contingentDividendTaxFen: cell.contingentDividendTaxFen, orders: cell.orders, fills: cell.fills, expiredOrders: cell.expiredOrders,
  pendingOrders: cell.pendingOrders, blockedEvaluations: cell.blockedEvaluations, pendingExits: cell.pendingExits,
  maxConservationErrorFen: cell.maxConservationErrorFen, journalHash: cell.journalHash, ledgerHash: cell.ledgerHash,
  eventCount: cell.eventCount, dailyRows: cell.dailyRows, endCashFen: cell.endCashFen, endMarketValueFen: cell.endMarketValueFen,
  endPositions: cell.endPositions,
});
mkdirSync(join(root, 'result'), { recursive: true });
for (const cell of cells) writeJson(join(root, 'result', `cell-${cell.arm}.json`), cell);
const summary = {
  schemaVersion: 'dlv3.stage10-rd1.exposed-diagnostic-result.v1', runId: RUN_ID, releaseIdentity: '3.0.1-diagnostic',
  parentReleaseIdentity: '3.0.0-research', status: 'RD1_DIAGNOSTIC_AWAITING_INDEPENDENT_REVIEW', contractSha256: CONTRACT_SHA256,
  epistemicStatus: 'EXPOSED_DIAGNOSTIC_NOT_HOLDOUT_ELIGIBLE', productionEligible: false,
  eligibilityLabels: ['NOT_HOLDOUT_ELIGIBLE', 'NOT_PRODUCTION_ELIGIBLE'],
  window: { ...WINDOW, calendarCount: calendar.length, firstSession: calendar[0], lastSession: calendar.at(-1) },
  denominators: { decisionDates: selection.size, selectedIdentities: selectedIdentityCount, classifications: classifications.size, selectedSymbols: SELECTED_SYMBOLS },
  tradeState: { provider: 'BaoStock', symbols: SELECTED_SYMBOLS.length, expectedRows: 964, observedRows: [...supplement.values()].reduce((sum, rows) => sum + rows.size, 0), complete: true },
  warmup: { provider: 'BaoStock', purpose: 'signal_only_not_performance', minimumRowsPerSymbol: 250,
    observedRows: [...bars.values()].reduce((sum, rows) => sum + [...rows.keys()].filter((date) => date < WINDOW.from).length, 0) },
  cells: cells.map(compact),
  bestOfThreeUsed: false,
  forbiddenTouches: { productionDatabase: 0, productionServices: 0, scheduler: 0, schemaMigration: 0, mcp: 0, broker: 0, liveOrders: 0 },
};
writeJson(join(root, 'result', 'diagnostic-summary.json'), summary);
console.log(JSON.stringify(summary, null, 2));
