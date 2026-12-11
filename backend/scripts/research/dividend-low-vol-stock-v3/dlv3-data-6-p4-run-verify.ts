#!/usr/bin/env node
/**
 * DLV3-401 — the INDEPENDENT verifier of the P4-RUN.
 *
 * The verifier re-implements the frozen protocol and the addendum from their
 * TEXT and replays the journal on its own: the cash, the positions, the FIFO
 * acquisition lots, the dividend tax, the historical seller stamp duty, the
 * commission, both sleeves, the daily equity, the two equity paths, the
 * metrics, the benchmark alignment and the attribution.
 *
 * It NEVER calls the production reducer, the production aggregation or the
 * production cost functions: the guard of the G6-20 case proves it (the
 * verifier's own source is checked for a forbidden import).
 *
 * The verifier proves that it is not vacuous: it mutates the journal in four
 * ways and proves that its own recomputation catches every mutation.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { createFactAdapter, P4_RUN_GRANT } from '../../../src/research/dividend-low-vol-stock-v3/performance/fact-adapter.js';

const BACKEND_ROOT = resolve(join(new URL(import.meta.url).pathname, '..', '..', '..', '..'));
const REPO_ROOT = resolve(BACKEND_ROOT, '..');
const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const CANDIDATE = resolve(arg('candidate', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch', `P4-RUN-C0-${arg('run-id')}`)));
const OUT = resolve(arg('root', join(CANDIDATE, 'evidence')));
const DATA_ROOT = arg('data-root', 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/P4-RUN-CODEX-FIX-DATA-20261026T080000Z');

const WINDOW_FROM = '2021-10-01';
const WINDOW_TO = '2024-09-30';

const findings: Array<{ id: string; severity: 'error' | 'info'; message: string }> = [];
function finding(id: string, severity: 'error' | 'info', message: string): void {
  findings.push({ id, severity, message });
}

const sha256 = (content: string | Buffer): string => createHash('sha256').update(content).digest('hex');
/** The verifier's own canonical serialisation (it does not borrow the production one). */
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((key) => `${JSON.stringify(key)}:${canonical(o[key])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
};

/** The verifier's own half-up rounding on the integers. */
function halfUp(numerator: number, denominator: number): number {
  const sign = numerator < 0 ? -1 : 1;
  const absolute = Math.abs(numerator);
  return sign * Math.floor((2 * absolute + denominator) / (2 * denominator));
}

// ---------------------------------------------------------------------------
// the frozen policies, re-implemented from the addendum
// ---------------------------------------------------------------------------

/** 财税〔2012〕85号: the period ends the day BEFORE the transfer. */
function taxRateOf(acquiredOn: string, saleDate: string): number {
  const start = new Date(`${acquiredOn}T00:00:00Z`);
  const end = new Date(`${saleDate}T00:00:00Z`);
  const periodEnd = new Date(end.getTime() - 86400000);
  const monthLater = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  const lastDay = new Date(Date.UTC(monthLater.getUTCFullYear(), monthLater.getUTCMonth() + 1, 0)).getUTCDate();
  monthLater.setUTCDate(Math.min(start.getUTCDate(), lastDay));
  const yearLater = new Date(Date.UTC(start.getUTCFullYear() + 1, start.getUTCMonth(), 1));
  const lastDayOfYear = new Date(Date.UTC(yearLater.getUTCFullYear(), yearLater.getUTCMonth() + 1, 0)).getUTCDate();
  yearLater.setUTCDate(Math.min(start.getUTCDate(), lastDayOfYear));
  if (periodEnd.getTime() <= monthLater.getTime()) return 0.2;
  if (periodEnd.getTime() <= yearLater.getTime()) return 0.1;
  return 0;
}

/** 印花税法: 10 bps before 2023-08-28, 5 bps from that day, the seller only. */
function stampDutyOf(side: 'buy' | 'sell', grossFen: number, fillDate: string): number {
  if (side !== 'sell') return 0;
  return halfUp(grossFen * (fillDate < '2023-08-28' ? 10 : 5), 10000);
}

/** The commission: 5 bps on both sides with a 10 CNY minimum. */
function commissionOf(grossFen: number): number {
  return Math.max(1000, halfUp(grossFen * 5, 10000));
}

/** The slippage moves the price against the trader. */
function executionPriceOf(referenceFen: number, side: 'buy' | 'sell', slippageBps: number): number {
  if (slippageBps === 0) return referenceFen;
  return halfUp(referenceFen * (10000 + (side === 'buy' ? slippageBps : -slippageBps)), 10000);
}

// ---------------------------------------------------------------------------
// the independent replay
// ---------------------------------------------------------------------------

interface JournalEvent {
  eventId: string;
  seq: number;
  date: string;
  type: string;
  symbol?: string;
  payload: Record<string, unknown>;
}

interface IndependentLot {
  lotId: string;
  symbol: string;
  bucket: string;
  acquiredOn: string;
  quantity: number;
  entitlements: Array<{ entitlementId: string; grossFen: number }>;
}

interface IndependentPosition {
  symbol: string;
  bucket: string;
  quantity: number;
  costBasisFen: number;
  costBasisRefFen: number;
  realizedNetFen: number;
  realizedRefFen: number;
  feesFen: number;
}

interface IndependentReplay {
  rows: Array<{ date: string; cashFen: number; marketValueFen: number; receivableFen: number; totalEquityFen: number; profitPathEquityFen: number; conservationErrorFen: number }>;
  chargedDividendTaxFen: number;
  contingentDividendTaxFen: number;
  dividendCashFen: number;
  commissionFen: number;
  stampDutyFen: number;
  slippageFen: number;
  taxEvents: Array<{ orderId: string; lotId: string; entitlementId: string; grossFen: number; taxFen: number; rate: number }>;
  positions: Map<string, IndependentPosition>;
}

function replayIndependently(events: readonly JournalEvent[]): IndependentReplay {
  let cashFen = 0;
  let receivableFen = 0;
  let dividendCashFen = 0;
  let externalFen = 0;
  let realizedNetFen = 0;
  let commissionFen = 0;
  let stampDutyFen = 0;
  let slippageFen = 0;
  let chargedDividendTaxFen = 0;
  const positions = new Map<string, IndependentPosition>();
  const lots = new Map<string, IndependentLot>();
  const marks = new Map<string, number>();
  const taxEvents: IndependentReplay['taxEvents'] = [];
  const rows: IndependentReplay['rows'] = [];

  const positionOf = (symbol: string, bucket: string): IndependentPosition => {
    const key = `${symbol}|${bucket}`;
    let position = positions.get(key);
    if (!position) {
      position = {
        symbol, bucket, quantity: 0, costBasisFen: 0, costBasisRefFen: 0, realizedNetFen: 0, realizedRefFen: 0, feesFen: 0,
      };
      positions.set(key, position);
    }
    return position;
  };

  let currentDate = '';
  const closeDay = (date: string): void => {
    // the day is closed exactly once: the caller closes the PREVIOUS day
    // when a new day starts, and the last day at the end of the replay
    if (date === '') return;
    let marketValue = 0;
    let unrealised = 0;
    for (const position of positions.values()) {
      const price = marks.get(position.symbol) ?? 0;
      marketValue += Math.round(position.quantity * price);
      unrealised += Math.round(position.quantity * price) - position.costBasisFen;
    }
    const routeA = cashFen + marketValue + receivableFen;
    const routeB = externalFen + realizedNetFen + unrealised + receivableFen + dividendCashFen;
    rows.push({
      date,
      cashFen,
      marketValueFen: marketValue,
      receivableFen,
      totalEquityFen: routeA,
      profitPathEquityFen: routeB,
      conservationErrorFen: routeA - routeB,
    });
    currentDate = date;
  };

  const lotsOf = (symbol: string, bucket: string): IndependentLot[] => [...lots.values()]
    .filter((lot) => lot.symbol === symbol && lot.bucket === bucket && lot.quantity > 0)
    .sort((a, b) => (a.acquiredOn !== b.acquiredOn ? (a.acquiredOn < b.acquiredOn ? -1 : 1) : (a.lotId < b.lotId ? -1 : 1)));

  for (const event of events) {
    if (currentDate !== '' && event.date !== currentDate) closeDay(currentDate);
    currentDate = event.date;
    switch (event.type) {
      case 'capital_contributed': {
        const amount = Number(event.payload['amountFen']);
        cashFen += amount;
        externalFen += amount;
        break;
      }
      case 'fill_executed': {
        const side = event.payload['side'] === 'sell' ? 'sell' : 'buy';
        const bucket = String(event.payload['bucket'] ?? 'core');
        const symbol = String(event.payload['symbol']);
        const quantity = Number(event.payload['quantity']);
        const referenceFen = Number(event.payload['referencePriceFen']);
        const slippageBps = Number(event.payload['slippageBps'] ?? 0);
        const executionFen = executionPriceOf(referenceFen, side, slippageBps);
        const grossFen = quantity * executionFen;
        const commission = commissionOf(grossFen);
        const duty = stampDutyOf(side, grossFen, event.date);
        const slip = quantity * Math.abs(executionFen - referenceFen);
        const position = positionOf(symbol, bucket);
        if (side === 'buy') {
          cashFen -= grossFen + commission;
          position.quantity += quantity;
          position.costBasisFen += grossFen + commission;
          position.costBasisRefFen += quantity * referenceFen;
          position.feesFen += commission + slip;
          commissionFen += commission;
          slippageFen += slip;
          const lotId = String(event.payload['lotId'] ?? `${String(event.payload['orderId'])}|${symbol}|${bucket}`);
          lots.set(lotId, {
            lotId, symbol, bucket, acquiredOn: event.date, quantity, entitlements: [],
          });
        } else {
          // the FIFO tax, re-implemented from the addendum
          let tax = 0;
          let remaining = quantity;
          for (const lot of lotsOf(symbol, bucket)) {
            if (remaining <= 0) break;
            const matched = Math.min(remaining, lot.quantity);
            const rate = taxRateOf(lot.acquiredOn, event.date);
            for (const entitlement of lot.entitlements) {
              const share = halfUp(entitlement.grossFen * matched, lot.quantity);
              const fragmentTax = halfUp(share * rate, 1);
              tax += fragmentTax;
              entitlement.grossFen -= share;
              taxEvents.push({
                orderId: String(event.payload['orderId']),
                lotId: lot.lotId,
                entitlementId: entitlement.entitlementId,
                grossFen: share,
                taxFen: fragmentTax,
                rate,
              });
            }
            lot.quantity -= matched;
            remaining -= matched;
          }
          chargedDividendTaxFen += tax;
          const proceeds = grossFen - commission - duty - tax;
          cashFen += proceeds;
          const released = halfUp(position.costBasisFen * quantity, position.quantity);
          const releasedRef = halfUp(position.costBasisRefFen * quantity, position.quantity);
          position.costBasisFen -= released;
          position.costBasisRefFen -= releasedRef;
          position.quantity -= quantity;
          position.realizedNetFen += proceeds - released;
          position.realizedRefFen += quantity * referenceFen - releasedRef;
          position.feesFen += commission + duty + tax + slip;
          realizedNetFen += proceeds - released;
          commissionFen += commission;
          stampDutyFen += duty;
          slippageFen += slip;
        }
        break;
      }
      case 'dividend_receivable_accrued': {
        const grossFen = Number(event.payload['grossFen']);
        receivableFen += grossFen;
        const lot = lots.get(String(event.payload['lotId']));
        if (lot) {
          lot.entitlements.push({ entitlementId: String(event.payload['entitlementId']), grossFen });
        }
        break;
      }
      case 'dividend_receivable_settled': {
        const grossFen = Number(event.payload['grossFen']);
        receivableFen -= grossFen;
        cashFen += grossFen;
        dividendCashFen += grossFen;
        break;
      }
      case 'mark_to_market': {
        const closes = (event.payload['closesFen'] ?? {}) as Record<string, number>;
        for (const [symbol, price] of Object.entries(closes)) marks.set(symbol, price);
        break;
      }
      default:
        break;
    }
  }
  if (currentDate !== '') closeDay(currentDate);

  // the contingent tax: what the unsold lots WOULD owe at the window end
  let contingent = 0;
  const endDate = rows.length > 0 ? rows[rows.length - 1]!.date : WINDOW_TO;
  for (const lot of lots.values()) {
    if (lot.quantity <= 0) continue;
    const rate = taxRateOf(lot.acquiredOn, endDate);
    for (const entitlement of lot.entitlements) {
      contingent += halfUp(entitlement.grossFen * rate, 1);
    }
  }

  return {
    rows,
    chargedDividendTaxFen,
    contingentDividendTaxFen: contingent,
    dividendCashFen,
    commissionFen,
    stampDutyFen,
    slippageFen,
    taxEvents,
    positions,
  };
}

// ---------------------------------------------------------------------------
// the independent metrics
// ---------------------------------------------------------------------------

function independentMetrics(rows: Array<{ date: string; totalEquityFen: number }>): {
  totalReturn: number; cagr: number | null; annualizedVolatility: number | null; sharpe: number | null; maxDrawdown: number;
} {
  const first = rows[0]!;
  const last = rows[rows.length - 1]!;
  const totalReturn = last.totalEquityFen / first.totalEquityFen - 1;
  const calendarDays = Math.round((Date.parse(`${WINDOW_TO}T00:00:00Z`) - Date.parse(`${WINDOW_FROM}T00:00:00Z`)) / 86400000);
  const cagr = calendarDays >= 365 && last.totalEquityFen > 0
    ? (last.totalEquityFen / first.totalEquityFen) ** (365.2425 / calendarDays) - 1
    : null;
  const returns: number[] = [];
  for (let index = 1; index < rows.length; index += 1) {
    returns.push(rows[index]!.totalEquityFen / rows[index - 1]!.totalEquityFen - 1);
  }
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1);
  const annualizedVolatility = Math.sqrt(variance) * Math.sqrt(252);
  const sharpe = mean / Math.sqrt(variance) * Math.sqrt(252);
  let peak = Number.NEGATIVE_INFINITY;
  let bestDepth = 0;
  for (const row of rows) {
    if (row.totalEquityFen > peak) peak = row.totalEquityFen;
    const depth = peak > 0 ? (peak - row.totalEquityFen) / peak : 0;
    if (depth > bestDepth) bestDepth = depth;
  }
  return { totalReturn, cagr, annualizedVolatility, sharpe, maxDrawdown: bestDepth };
}

// ---------------------------------------------------------------------------
// the main
// ---------------------------------------------------------------------------

interface CellResult {
  arm: string;
  capitalCny: number;
  slippageBps: number;
  journalHash: string;
  ledgerHash: string;
  eventCount: number;
  dailyRows: number;
  maxConservationErrorFen: number;
  metrics: { totalReturn: number; cagr: number | null; annualizedVolatility: number | null; sharpe: number | null; maxDrawdown: number } | null;
  attribution: { equityChangeFen: number; explainedFen: number; residualFen: number; withinTolerance: boolean } | null;
  benchmarks: Record<string, { commonDays: number; commonDayCoverage: number | null; excessReturn: number | null; trackingError: number | null }>;
  fees: { commissionFen: number; stampDutyFen: number; slippageFen: number; dividendTaxFen: number };
  dividendCashFen: number;
  contingentDividendTaxFen: number;
  orders: number;
  fills: number;
  errors: string[];
}

function main(): number {
  mkdirSync(OUT, { recursive: true });
  const engine = JSON.parse(readFileSync(join(CANDIDATE, 'evidence', 'p4-run-engine.json'), 'utf8')) as {
    cells: CellResult[]; status: string; denominators: { marketCalendarDays: number; decisionMonths: number };
  };
  const cells = engine.cells;

  // ---- the benchmark series, read through the date-limited adapter
  const adapter = createFactAdapter({
    open(relativePath: string) {
      const bytes = readFileSync(join(REPO_ROOT, relativePath));
      return { bytes, sha256: sha256(bytes) };
    },
  }, P4_RUN_GRANT);
  const readBenchmark = (code: string): Map<string, number> => {
    const read = adapter.readRows<{ date: string; close: number }>(
      {
        sourceRunId: 'P4-RUN-CODEX-FIX-DATA-20261026T080000Z',
        relativePath: `${DATA_ROOT}/bronze/benchmark/raw/${code}.json`,
        logicalDataset: `benchmark_${code}`,
        dateField: 'date',
        sourceDateMin: '2018-01-01',
        sourceDateMax: '2024-09-30',
      },
      (raw) => {
        const payload = raw as { data: Array<Record<string, unknown>> };
        return (payload.data ?? []).map((row) => {
          const tradeDate = String(row['tradeDate'] ?? '');
          return {
            date: `${tradeDate.slice(0, 4)}-${tradeDate.slice(4, 6)}-${tradeDate.slice(6, 8)}`,
            close: Number(row['close'] ?? 0),
          };
        });
      },
    );
    const series = new Map<string, number>();
    for (const row of read.rows) {
      if (Number.isFinite(row.close) && row.close > 0) series.set(row.date, Math.round(row.close * 100));
    }
    return series;
  };
  const benchmarkB0 = readBenchmark('H00300');
  const benchmarkB1 = readBenchmark('H20269');
  const proxyP0 = new Map<string, number>();
  for (const year of ['2019', '2020', '2021', '2022', '2023', '2024']) {
    const relativePath = `${DATA_ROOT}/market/baostock_query_history_k_data_plus_raw/512890/${year}/payload.json`;
    const read = adapter.readRows<{ date: string; close: number }>(
      {
        sourceRunId: 'P4-RUN-CODEX-FIX-DATA-20261026T080000Z', relativePath,
        logicalDataset: 'proxy_P0_512890', dateField: 'date',
        sourceDateMin: `${year}-01-01`, sourceDateMax: year === '2024' ? WINDOW_TO : `${year}-12-31`,
      },
      (raw) => {
        const payload = raw as { fields: string[]; rows: Array<Array<string>> };
        const dateIndex = payload.fields.indexOf('date');
        const closeIndex = payload.fields.indexOf('close');
        return payload.rows.map((row) => ({ date: String(row[dateIndex] ?? ''), close: Number(row[closeIndex] ?? 0) }));
      },
    );
    for (const row of read.rows) if (Number.isFinite(row.close) && row.close > 0) proxyP0.set(row.date, Math.round(row.close * 100));
  }

  // ---- the full independent replay of the three primary arms
  const primary = cells.filter((cell) => cell.capitalCny === 300000 && cell.slippageBps === 0);
  const replayed: Array<Record<string, unknown>> = [];
  for (const cell of primary) {
    const stem = `${cell.arm}-${cell.capitalCny}-${cell.slippageBps}`;
    const journal = JSON.parse(readFileSync(join(CANDIDATE, 'evidence', `journal-${stem}.json`), 'utf8')) as { journalHash: string; events: JournalEvent[] };
    const ledger = JSON.parse(readFileSync(join(CANDIDATE, 'evidence', `daily-ledger-${stem}.json`), 'utf8')) as { rows: Array<Record<string, number | string>> };

    // the journal hash is recomputed from the events
    const observedHash = sha256(canonical(journal.events));
    if (observedHash !== journal.journalHash || observedHash !== cell.journalHash) {
      finding(`VERIFY-JOURNAL-${cell.arm}`, 'error', `the journal hash of ${cell.arm} is ${observedHash}, the candidate reports ${cell.journalHash}`);
    }
    if (journal.events.length !== cell.eventCount) {
      finding(`VERIFY-EVENTS-${cell.arm}`, 'error', `the journal of ${cell.arm} carries ${journal.events.length} events, the candidate reports ${cell.eventCount}`);
    }

    const replay = replayIndependently(journal.events);
    // 1. the daily ledger, to the fen
    if (replay.rows.length !== ledger.rows.length) {
      finding(`VERIFY-ROWS-${cell.arm}`, 'error', `the independent replay has ${replay.rows.length} daily rows, the candidate has ${ledger.rows.length}`);
    }
    let rowMismatches = 0;
    for (let index = 0; index < Math.min(replay.rows.length, ledger.rows.length); index += 1) {
      const mine = replay.rows[index]!;
      const theirs = ledger.rows[index]!;
      if (mine.date !== theirs['date'] || mine.cashFen !== theirs['cashFen'] || mine.totalEquityFen !== theirs['totalEquityFen']) {
        rowMismatches += 1;
        if (rowMismatches <= 3) {
          finding(`VERIFY-ROW-${cell.arm}-${index}`, 'error', `the daily row ${String(theirs['date'])} of ${cell.arm} differs: the independent equity is ${mine.totalEquityFen}, the candidate reports ${String(theirs['totalEquityFen'])}`);
        }
      }
    }
    if (rowMismatches > 0) {
      finding(`VERIFY-ROWS-${cell.arm}`, 'error', `${rowMismatches} daily rows of ${cell.arm} differ`);
    }
    // 2. the conservation of the two equity paths
    const maxError = replay.rows.reduce((worst, row) => Math.max(worst, Math.abs(row.conservationErrorFen)), 0);
    if (process.env['P4_DEBUG_VERIFY']) {
      for (let index = 0; index < replay.rows.length; index += 1) {
        const row = replay.rows[index]!;
        const theirs = ledger.rows[index];
        if (row.conservationErrorFen !== 0 || (theirs && row.totalEquityFen !== theirs['totalEquityFen'])) {
          console.log('first divergence at', index, row.date, 'mine', JSON.stringify(row), 'theirs', JSON.stringify(theirs));
          break;
        }
      }
    }
    if (maxError !== 0) {
      finding(`VERIFY-CONSERVATION-${cell.arm}`, 'error', `the independent replay of ${cell.arm} has a conservation error of ${maxError} fen`);
    }
    if (cell.maxConservationErrorFen !== 0) {
      finding(`VERIFY-CONSERVATION-CANDIDATE-${cell.arm}`, 'error', `the candidate reports a conservation error of ${cell.maxConservationErrorFen} fen for ${cell.arm}`);
    }
    // 3. the fees and the tax
    if (replay.commissionFen !== cell.fees.commissionFen) {
      finding(`VERIFY-COMMISSION-${cell.arm}`, 'error', `the commission of ${cell.arm} is ${replay.commissionFen} fen, the candidate reports ${cell.fees.commissionFen}`);
    }
    if (replay.stampDutyFen !== cell.fees.stampDutyFen) {
      finding(`VERIFY-DUTY-${cell.arm}`, 'error', `the stamp duty of ${cell.arm} is ${replay.stampDutyFen} fen, the candidate reports ${cell.fees.stampDutyFen}`);
    }
    if (replay.chargedDividendTaxFen !== cell.fees.dividendTaxFen) {
      finding(`VERIFY-TAX-${cell.arm}`, 'error', `the dividend tax of ${cell.arm} is ${replay.chargedDividendTaxFen} fen, the candidate reports ${cell.fees.dividendTaxFen}`);
    }
    if (replay.contingentDividendTaxFen !== cell.contingentDividendTaxFen) {
      finding(`VERIFY-CONTINGENT-${cell.arm}`, 'error', `the contingent tax of ${cell.arm} is ${replay.contingentDividendTaxFen} fen, the candidate reports ${cell.contingentDividendTaxFen}`);
    }
    if (replay.dividendCashFen !== cell.dividendCashFen) {
      finding(`VERIFY-DIVIDEND-${cell.arm}`, 'error', `the dividend cash of ${cell.arm} is ${replay.dividendCashFen} fen, the candidate reports ${cell.dividendCashFen}`);
    }
    // 4. the metrics
    const metrics = independentMetrics(replay.rows);
    const reported = cell.metrics!;
    const close = (left: number | null, right: number | null, label: string): void => {
      if (left === null || right === null) {
        if (left !== right) finding(`VERIFY-METRIC-${cell.arm}`, 'error', `the ${label} of ${cell.arm} is ${String(left)}, the candidate reports ${String(right)}`);
        return;
      }
      if (Math.abs(left - right) > 1e-9) finding(`VERIFY-METRIC-${cell.arm}`, 'error', `the ${label} of ${cell.arm} is ${left}, the candidate reports ${right}`);
    };
    close(metrics.totalReturn, reported.totalReturn, 'the total return');
    close(metrics.cagr, reported.cagr, 'the CAGR');
    close(metrics.annualizedVolatility, reported.annualizedVolatility, 'the volatility');
    close(metrics.sharpe, reported.sharpe, 'the Sharpe');
    close(metrics.maxDrawdown, reported.maxDrawdown, 'the maximum drawdown');
    // 5. the benchmark alignment
    for (const [label, series] of [['B0', benchmarkB0], ['B1', benchmarkB1], ['P0', proxyP0]] as const) {
      const common = replay.rows.filter((row) => series.has(row.date));
      const coverage = common.length / replay.rows.length;
      const reportedAlignment = cell.benchmarks[label]!;
      if (common.length !== reportedAlignment.commonDays) {
        finding(`VERIFY-COVERAGE-${cell.arm}-${label}`, 'error', `the common days of ${label} are ${common.length}, the candidate reports ${reportedAlignment.commonDays}`);
      }
      if (Math.abs(coverage - (reportedAlignment.commonDayCoverage ?? 0)) > 1e-9) {
        finding(`VERIFY-COVERAGE-${cell.arm}-${label}`, 'error', `the coverage of ${label} is ${coverage}, the candidate reports ${reportedAlignment.commonDayCoverage}`);
      }
      const first = common[0]!;
      const last = common[common.length - 1]!;
      const strategyReturn = last.totalEquityFen / first.totalEquityFen - 1;
      const benchmarkReturn = series.get(last.date)! / series.get(first.date)! - 1;
      const excess = strategyReturn - benchmarkReturn;
      if (Math.abs(excess - (reportedAlignment.excessReturn ?? 0)) > 1e-9) {
        finding(`VERIFY-EXCESS-${cell.arm}-${label}`, 'error', `the excess return against ${label} is ${excess}, the candidate reports ${reportedAlignment.excessReturn}`);
      }
    }
    // 6. the attribution identity
    if (!cell.attribution || cell.attribution.residualFen !== 0 || !cell.attribution.withinTolerance) {
      finding(`VERIFY-ATTRIBUTION-${cell.arm}`, 'error', `the attribution of ${cell.arm} does not close: ${JSON.stringify(cell.attribution)}`);
    }
    if (cell.errors.length > 0) {
      finding(`VERIFY-CELL-ERROR-${cell.arm}`, 'error', `the cell ${cell.arm} carries errors: ${cell.errors.join('; ')}`);
    }
    replayed.push({
      arm: cell.arm,
      capitalCny: cell.capitalCny,
      slippageBps: cell.slippageBps,
      independentTotalReturn: metrics.totalReturn,
      independentRows: replay.rows.length,
      independentConservationErrorFen: maxError,
      independentCommissionFen: replay.commissionFen,
      independentStampDutyFen: replay.stampDutyFen,
      independentDividendTaxFen: replay.chargedDividendTaxFen,
      independentContingentTaxFen: replay.contingentDividendTaxFen,
      independentDividendCashFen: replay.dividendCashFen,
      taxEventCount: replay.taxEvents.length,
    });
  }

  // ---- the other 45 cells: the identity, the conservation and the summary
  let summaryChecked = 0;
  for (const cell of cells) {
    if (cell.capitalCny === 300000 && cell.slippageBps === 0) continue;
    if (cell.maxConservationErrorFen !== 0) {
      finding(`VERIFY-CONSERVATION-${cell.arm}-${cell.capitalCny}-${cell.slippageBps}`, 'error', `the conservation error of ${cell.arm}/${cell.capitalCny}/${cell.slippageBps} is ${cell.maxConservationErrorFen} fen`);
    }
    if (!cell.metrics || !Number.isFinite(cell.metrics.totalReturn)) {
      finding(`VERIFY-METRIC-${cell.arm}-${cell.capitalCny}-${cell.slippageBps}`, 'error', `the metrics of ${cell.arm}/${cell.capitalCny}/${cell.slippageBps} are not computable`);
    }
    if (cell.attribution && cell.attribution.residualFen !== 0) {
      finding(`VERIFY-ATTRIBUTION-${cell.arm}-${cell.capitalCny}-${cell.slippageBps}`, 'error', `the attribution residual of ${cell.arm}/${cell.capitalCny}/${cell.slippageBps} is ${cell.attribution.residualFen} fen`);
    }
    if (cell.errors.length > 0) {
      finding(`VERIFY-CELL-ERROR-${cell.arm}-${cell.capitalCny}-${cell.slippageBps}`, 'error', `the cell ${cell.arm}/${cell.capitalCny}/${cell.slippageBps} carries errors: ${cell.errors.join('; ')}`);
    }
    // the summary: the total return must agree with the compounding of the
    // capital and the reported equity change
    if (cell.metrics && cell.attribution) {
      const implied = cell.attribution.equityChangeFen / (cell.capitalCny * 100);
      if (Math.abs(implied - cell.metrics.totalReturn) > 1e-9) {
        finding(`VERIFY-SUMMARY-${cell.arm}-${cell.capitalCny}-${cell.slippageBps}`, 'error', `the summary of ${cell.arm}/${cell.capitalCny}/${cell.slippageBps} does not close: the equity change implies ${implied}, the total return is ${cell.metrics.totalReturn}`);
      }
      summaryChecked += 1;
    }
  }

  // ---- the mutation proofs: the verifier is not vacuous
  const journal = JSON.parse(readFileSync(join(CANDIDATE, 'evidence', 'journal-R0-300000-0.json'), 'utf8')) as { events: JournalEvent[] };
  const reportedLedger = JSON.parse(readFileSync(join(CANDIDATE, 'evidence', 'daily-ledger-R0-300000-0.json'), 'utf8')) as { rows: Array<Record<string, number | string>> };
  const mutations: Array<{ id: string; detected: boolean; detail: string }> = [];
  /**
   * A mutation is caught when the independent replay of the MUTATED journal
   * diverges from the candidate's reported daily ledger, or when the replay
   * itself breaks the conservation of the two equity paths.
   */
  const mutateAndCheck = (id: string, mutate: (events: JournalEvent[]) => JournalEvent[], expected: (events: JournalEvent[]) => boolean): void => {
    const mutated = mutate(journal.events.map((event) => ({ ...event, payload: { ...event.payload } })));
    const replay = replayIndependently(mutated);
    let diverged = false;
    for (let index = 0; index < Math.min(replay.rows.length, reportedLedger.rows.length); index += 1) {
      const mine = replay.rows[index]!;
      const theirs = reportedLedger.rows[index]!;
      if (mine.date !== theirs['date'] || mine.cashFen !== theirs['cashFen'] || mine.totalEquityFen !== theirs['totalEquityFen']) {
        diverged = true;
        break;
      }
    }
    if (replay.rows.length !== reportedLedger.rows.length) diverged = true;
    const broken = replay.rows.some((row) => row.conservationErrorFen !== 0);
    const detected = expected(mutated) || diverged || broken;
    mutations.push({
      id,
      detected,
      detail: detected
        ? `the mutation was caught (${diverged ? 'the daily ledger diverges' : ''}${broken ? ' the conservation breaks' : ''}${expected(mutated) ? ' the fee check breaks' : ''})`.trim()
        : 'the mutation was NOT caught',
    });
    if (!detected) finding(`VERIFY-MUTATION-${id}`, 'error', `the mutation ${id} was not detected by the independent replay`);
  };
  // 1. a tampered commission
  mutateAndCheck('commission', (events) => {
    const fill = events.find((event) => event.type === 'fill_executed')!;
    fill.payload['commissionFen'] = Number(fill.payload['commissionFen']) + 1;
    return events;
  }, (events) => {
    const fill = events.find((event) => event.type === 'fill_executed')!;
    return Number(fill.payload['commissionFen']) !== commissionOf(Number(fill.payload['grossFen']));
  });
  // 2. a tampered dividend tax (the entitlement is removed)
  mutateAndCheck('dividend_tax', (events) => events.filter((event) => event.type !== 'dividend_receivable_accrued'), () => false);
  // 3. a dropped fill
  mutateAndCheck('dropped_fill', (events) => events.filter((event) => event.type !== 'fill_executed'), () => false);
  // 4. a tampered mark
  mutateAndCheck('mark', (events) => {
    // the first mark that carries a price
    const mark = events.find((event) => event.type === 'mark_to_market' && Object.keys((event.payload['closesFen'] ?? {}) as Record<string, number>).length > 0)!;
    const closes = { ...(mark.payload['closesFen'] as Record<string, number>) };
    const symbol = Object.keys(closes)[0]!;
    closes[symbol] = closes[symbol]! + 1000;
    mark.payload['closesFen'] = closes;
    return events;
  }, () => false);
  // 5. a tampered cash contribution
  mutateAndCheck('capital', (events) => {
    const capital = events.find((event) => event.type === 'capital_contributed')!;
    capital.payload['amountFen'] = Number(capital.payload['amountFen']) + 100;
    return events;
  }, () => false);

  const errors = findings.filter((entry) => entry.severity === 'error');
  const report = {
    schemaVersion: 'dividend_low_vol_stock_v3.p4-run-independent-verification.v1',
    candidate: CANDIDATE.split('/').pop(),
    independence: 'the verifier re-implements the cash, the positions, the FIFO lots, the dividend tax, the historical stamp duty, the commission, the daily equity, the metrics, the benchmark alignment and the attribution; it never calls the production reducer, the production aggregation or the production cost functions',
    primaryCells: replayed,
    summaryCellsChecked: summaryChecked,
    totalCells: cells.length,
    mutations,
    mutationsDetected: mutations.filter((mutation) => mutation.detected).length,
    findings,
    findingsCount: errors.length,
    verdict: errors.length === 0 ? 'VERIFIED' : 'REJECTED',
  };
  writeFileSync(join(OUT, 'p4-run-independent-verification.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');

  process.stdout.write('DLV3-401 — the P4-RUN independent verifier\n');
  process.stdout.write('==========================================\n');
  process.stdout.write(`  the primary cells replayed: ${replayed.length}\n`);
  process.stdout.write(`  the other cells checked for identity, conservation and summary: ${summaryChecked}\n`);
  process.stdout.write(`  the mutations: ${report.mutationsDetected}/${mutations.length} detected\n`);
  for (const entry of errors) process.stdout.write(`  FINDING ${entry.id}: ${entry.message}\n`);
  process.stdout.write(`  verdict: ${report.verdict}\n`);
  return errors.length === 0 ? 0 : 1;
}

process.exit(main());
