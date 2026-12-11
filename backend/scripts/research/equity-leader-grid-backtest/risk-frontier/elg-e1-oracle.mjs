/**
 * ELG-E1 — the read-only parity oracle.
 *
 * This script is NOT part of the E1 engine. It is the harness that runs the ACCEPTED
 * ARC-1 engine, read-only, over a synthetic E1 parity fixture and writes a normalized
 * JSON summary to stdout.
 *
 * The accepted engine is never modified, never copied into the E1 namespace and never
 * imported by the E1 engine itself: the E1 engine and the oracle are two independent
 * implementations that must agree.
 *
 * The request is a JSON document:
 *
 *   {
 *     "enginePath": "<absolute path of execution-engine.mjs>",
 *     "calendar": ["YYYY-MM-DD", ...],
 *     "symbols": ["600001", ...],
 *     "groups": { "600001": "G1", ... },
 *     "rows": [
 *       {
 *         "date": "YYYY-MM-DD",
 *         "selection": ["600001", ...],
 *         "regime": "riskOn",
 *         "breadth60": 0.55,
 *         "breadth20": 0.5,
 *         "bars": {
 *           "600001": { "open": 20, "high": 20, "low": 20, "close": 20, "volume": 1000000 }
 *         },
 *         "qfq": { "600001": { "open": 20, "high": 20, "low": 20, "close": 20 } }
 *       }
 *     ],
 *     "candidate": { ...the accepted candidate config... },
 *     "cost": { "id": "5bps", "additionalOneWayImpactBp": 5 },
 *     "scenario": { "id": "base", "scenarioImpactBp": 0, "participationRate": 1 },
 *     "policy": { "initialCapital": 100000 },
 *     "identity": { "candidateId": "...", "cellKey": "...", "key": "..." },
 *     "startIndex": 0,
 *     "endIndex": 194
 *   }
 */

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const requestPath = process.argv[2];
if (!requestPath) {
  process.stderr.write('usage: elg-e1-oracle.mjs <request.json>\n');
  process.exit(64);
}

const request = JSON.parse(readFileSync(requestPath, 'utf8'));

const { runCell } = await import(pathToFileURL(request.enginePath).href);

const calendar = request.calendar;
const symbols = request.symbols;
const groups = request.groups;

const closeRaw = new Map();
const closeQfq = new Map();
const barsByDate = new Map();
for (const symbol of symbols) {
  closeRaw.set(symbol, []);
  closeQfq.set(symbol, []);
}
for (const row of request.rows) {
  barsByDate.set(row.date, row);
  for (const symbol of symbols) {
    const bar = row.bars[symbol];
    const qfq = row.qfq[symbol];
    closeRaw.get(symbol).push(bar ? bar.close : null);
    closeQfq.get(symbol).push(qfq ? qfq.close : null);
  }
}

const groupOf = new Map(Object.entries(groups));

const rawBarOn = (symbol, date) => {
  const row = barsByDate.get(date);
  if (!row) return null;
  const bar = row.bars[symbol];
  if (!bar) return null;
  return {
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
    amount: null,
    isObserved: true,
  };
};

const rawCloseOn = (symbol, date) => {
  const row = barsByDate.get(date);
  if (!row) return null;
  const bar = row.bars[symbol];
  return bar ? bar.close : null;
};

const previousRawBarBefore = (symbol, index) => {
  if (index <= 0) return null;
  const date = calendar[index - 1];
  return rawBarOn(symbol, date);
};

const signalAt = (calIndex) => {
  const row = request.rows[calIndex];
  if (!row) throw new Error(`no row at the calendar index ${calIndex}`);
  return {
    regime: row.regime,
    breadth60: row.breadth60,
    breadth20: row.breadth20,
    selectedSymbols: row.selection,
  };
};

const dataset = {
  calendar,
  closeQfq,
  closeRaw,
  rawBarOn,
  rawCloseOn,
  previousRawBarBefore,
  groupOf,
  signalAt,
  companyActionsOn: () => [],
  qfqSeriesOverlapping: () => [],
};

const factIndex = new Map();
const first = calendar[0];
const last = calendar[calendar.length - 1];
for (const symbol of symbols) {
  factIndex.set(`company_action_interval|${symbol}|${first}|${last}`, 'A');
}

const result = runCell({
  dataset,
  candidate: request.candidate,
  startIndex: request.startIndex,
  endIndex: request.endIndex,
  cost: request.cost,
  scenario: request.scenario,
  factIndex,
  policy: request.policy,
  identity: request.identity,
  withStrategyTrace: true,
});

const summary = {
  status: result.status,
  reasonCode: result.reasonCode ?? null,
  metrics: result.metrics,
  dailyLedger: result.dailyLedger,
  curve: result.curve,
  fills: result.fills.map((fill) => ({
    date: fill.date,
    symbol: fill.symbol,
    side: fill.side,
    quantity: fill.quantity,
    referencePrice: fill.referencePrice,
    price: fill.price,
    feeTotal: fill.feeTotal,
    totalImpactBp: fill.totalImpactBp,
    cashDelta: fill.cashDelta,
    strategyReasonCode: fill.strategyReasonCode,
  })),
  orderAttempts: result.orderAttempts.map((attempt) => ({
    date: attempt.date,
    orderId: attempt.orderId,
    side: attempt.side,
    outcome: attempt.outcome,
    reasonCode: attempt.reasonCode,
    filledQty: attempt.filledQty ?? 0,
    requestedQty: attempt.requestedQty,
    referenceClose: attempt.referenceClose ?? null,
    feeTotal: attempt.feeTotal ?? 0,
  })),
  trace: result.strategyDecisionTrace.map((entry) => ({
    decisionDate: entry.decisionDate,
    index: entry.index,
    targetExposure: entry.referenceRisk.targetExposure,
    marketBudget: entry.referenceRisk.marketBudget,
    localRiskScale: entry.referenceRisk.localRiskScale,
    globalRiskScale: entry.referenceRisk.globalRiskScale,
    accountDrawdown: entry.referenceRisk.accountDrawdown,
    globalDrawdown: entry.referenceRisk.globalDrawdown,
    localPeak: entry.referenceRisk.localPeak,
    portfolioCooldownUntilIndex: entry.referenceRisk.portfolioCooldownUntilIndex,
    rebuildPhase: entry.referenceRisk.rebuildPhase,
    recoveryConfirmationDays: entry.referenceRisk.recoveryConfirmationDays,
    riskState: entry.referenceRisk.riskState,
  })),
};

process.stdout.write(JSON.stringify(summary));
