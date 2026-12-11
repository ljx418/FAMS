/**
 * DLV3 C1-T operational shadow — the INDEPENDENT replay verifier.
 *
 * The verifier recomputes the shadow's economics from the RAW FACTS, the PREDICTION and the
 * REVISION JOURNAL. It does NOT call the C1-T plan builder, it does NOT call the production
 * reducer and it does NOT trust an economic expectation of the caller: an answer computed by
 * the same code that produced the answer proves nothing.
 *
 * It therefore recomputes, with its own arithmetic:
 *
 *   - the C1 caps (5% per name, 25% per PIT industry, 70% total equity);
 *   - the order quantities (the whole-lot rule, the full odd-lot liquidation, the cash
 *     constraint);
 *   - the retry window (five trading days, the sixth expires);
 *   - the fills, their costs and their cash effects;
 *   - the dividend tax, out of the FIFO lots;
 *   - the corporate actions, the receivable and the daily NAV;
 *   - the conservation of the two equity paths;
 *   - the benchmark return of the session;
 *   - the session qualification and the controller breakers.
 *
 * Every difference is a finding. The tolerance is ZERO.
 */

import { C1T_CAPS } from '../contracts.js';
import {
  C1TShadowError, type C1TBreakerCode, type C1TSessionState,
} from './contracts.js';
import { canonicalJson, economicHash, sha256 } from './identity.js';
import { tradeCost } from '../../ledger/costs.js';
import { canTradeOn, tryFill, type FillAttempt } from '../../ledger/fills.js';
import { validateOrder, type SellablePosition } from '../../ledger/orders.js';
import { dividendTaxOnDisposal, type AcquisitionLot, type DividendEntitlement } from '../../performance/policy.js';
import type { JournalEvent, RawBar } from '../../ledger/contracts.js';
import {
  computeSeriesBreakers, qualifySession, type NavSeriesPoint, type SessionQualification,
} from './qualification.js';
import type { SessionFacts } from './realization.js';
import type { PredictionReceipt } from './prediction.js';
import type { OperationalShadowStore } from './store.js';

/** One finding of the verifier. */
export interface VerifierFinding {
  readonly field: string;
  readonly expected: unknown;
  readonly observed: unknown;
}

/** The state the verifier recomputes. */
interface RecomputedState {
  cashFen: number;
  receivableFen: number;
  dividendCashFen: number;
  externalContributionFen: number;
  realizedFen: number;
  costBasisFen: number;
  marketValueFen: number;
  navFen: number;
  profitPathEquityFen: number;
  conservationErrorFen: number;
  minimumCashFen: number;
  positions: Map<string, number>;
  costBasisFenBySymbol: Map<string, number>;
}

interface VerifierLot {
  lotId: string;
  symbol: string;
  bucket: 'core' | 'satellite';
  acquiredOn: string;
  quantity: number;
  costBasisFen: number;
  entitlements: DividendEntitlement[];
}

/**
 * The verifier's own replay of a journal.
 *
 * It is deliberately NOT the accepted ledger: the arithmetic below is the verifier's, so a
 * defect of the ledger cannot hide behind itself. The FROZEN RULES (the cost model, the
 * dividend-tax policy) are used as rules, never as answers.
 */
function replayIndependent(events: readonly JournalEvent[]): {
  state: RecomputedState;
  lots: Map<string, VerifierLot>;
  marks: Map<string, number>;
} {
  const state: RecomputedState = {
    cashFen: 0, receivableFen: 0, dividendCashFen: 0, externalContributionFen: 0,
    realizedFen: 0, costBasisFen: 0, marketValueFen: 0, navFen: 0, profitPathEquityFen: 0,
    conservationErrorFen: 0, positions: new Map<string, number>(), costBasisFenBySymbol: new Map<string, number>(),
    minimumCashFen: 0,
  };
  const lots = new Map<string, VerifierLot>();
  const marks = new Map<string, number>();

  // The SIDE of a fill is a property of its ORDER: the fill event itself does not carry it.
  const sideOfOrder = new Map<string, 'buy' | 'sell'>();
  for (const event of events) {
    if (event.type === 'order_submitted') {
      sideOfOrder.set(String(event.payload['orderId'] ?? ''), event.payload['side'] === 'sell' ? 'sell' : 'buy');
    }
  }

  for (const event of events) {
    const payload = event.payload ?? {};
    switch (event.type) {
      case 'capital_contributed': {
        const amount = Number(payload['amountFen'] ?? 0);
        state.cashFen += amount;
        state.externalContributionFen += amount;
        break;
      }
      case 'fill_executed': {
        const side = sideOfOrder.get(String(payload['orderId'] ?? '')) ?? (payload['side'] === 'sell' ? 'sell' : 'buy');
        const quantity = Number(payload['quantity'] ?? 0);
        const priceFen = Number(payload['referencePriceFen'] ?? 0);
        const cost = tradeCost(side, quantity, priceFen / 100, Number(payload['slippageBps'] ?? 0));
        const grossFen = cost.grossFen;
        const commissionFen = cost.commissionFen;
        const stampDutyFen = cost.stampDutyFen;
        if (side === 'buy') {
          state.cashFen -= grossFen + commissionFen + stampDutyFen;
          state.minimumCashFen = Math.min(state.minimumCashFen, state.cashFen);
          const lotId = String(payload['lotId'] ?? `${payload['orderId']}|${payload['symbol']}|${payload['bucket'] ?? 'core'}`);
          const existing = lots.get(lotId);
          if (existing) {
            existing.quantity += quantity;
            existing.costBasisFen += grossFen + commissionFen + stampDutyFen;
          } else {
            lots.set(lotId, {
              lotId, symbol: String(payload['symbol']), acquiredOn: event.date, quantity,
              bucket: payload['bucket'] === 'satellite' ? 'satellite' : 'core',
              costBasisFen: grossFen + commissionFen + stampDutyFen, entitlements: [],
            });
          }
          state.costBasisFen += grossFen + commissionFen + stampDutyFen;
          const symbol = String(payload['symbol']);
          state.costBasisFenBySymbol.set(symbol, (state.costBasisFenBySymbol.get(symbol) ?? 0) + grossFen + commissionFen + stampDutyFen);
        } else {
          // the dividend tax is charged out of the FIFO lots
          const symbol = String(payload['symbol']);
          const ordered = [...lots.values()]
            .filter((lot) => lot.symbol === symbol && lot.quantity > 0)
            .sort((left, right) => (left.acquiredOn !== right.acquiredOn
              ? left.acquiredOn.localeCompare(right.acquiredOn)
              : left.lotId.localeCompare(right.lotId)));
          const acquisitionLots: AcquisitionLot[] = ordered.map((lot) => ({
            lotId: lot.lotId, acquiredOn: lot.acquiredOn, quantity: lot.quantity,
            dividendEntitlements: lot.entitlements.map((entitlement) => ({ ...entitlement })),
          }));
          const disposal = dividendTaxOnDisposal(acquisitionLots, quantity, event.date);
          let taxFen = 0;
          let remaining = quantity;
          for (const match of disposal.matched) {
            const lot = lots.get(match.lotId);
            if (!lot) continue;
            for (const entitlement of match.entitlements) {
              const share = Math.floor((entitlement.grossFen * match.quantity + lot.quantity / 2) / lot.quantity);
              const stored = lot.entitlements.find((candidate) => candidate.entitlementId === entitlement.entitlementId);
              if (!stored) continue;
              stored.grossFen -= share;
            }
            const consumed = Math.min(remaining, match.quantity);
            lot.quantity -= consumed;
            remaining -= consumed;
            taxFen += match.taxFen;
          }
          const proceeds = grossFen - commissionFen - stampDutyFen - taxFen;
          state.cashFen += proceeds;
          state.minimumCashFen = Math.min(state.minimumCashFen, state.cashFen);
          // the released cost basis: the position's cost basis, pro rata over the SOLD
          // quantity, in whole fen
          const heldQuantity = state.positions.get(symbol) ?? 0;
          const heldCostBasis = state.costBasisFenBySymbol.get(symbol) ?? 0;
          const released = heldQuantity <= 0
            ? 0
            : Math.floor((heldCostBasis * quantity + heldQuantity / 2) / heldQuantity);
          state.costBasisFenBySymbol.set(symbol, heldCostBasis - released);
          state.realizedFen += proceeds - released;
          state.costBasisFen -= released;
        }
        const symbol = String(payload['symbol']);
        state.positions.set(symbol, (state.positions.get(symbol) ?? 0) + (side === 'buy' ? quantity : -quantity));
        break;
      }
      case 'dividend_receivable_accrued': {
        const grossFen = Number(payload['grossFen'] ?? 0);
        state.receivableFen += grossFen;
        const lotId = String(payload['lotId'] ?? '');
        const lot = lots.get(lotId);
        if (lot) {
          lot.entitlements.push({
            entitlementId: String(payload['entitlementId'] ?? `${lotId}|${event.date}`),
            grossFen, recordDate: String(payload['recordDate'] ?? event.date),
            payDate: String(payload['payDate'] ?? event.date), lotId,
          });
        }
        break;
      }
      case 'dividend_receivable_settled': {
        const grossFen = Number(payload['grossFen'] ?? 0);
        state.receivableFen -= grossFen;
        state.dividendCashFen += grossFen;
        state.cashFen += grossFen;
        break;
      }
      case 'stock_dividend_applied': {
        const bonus = Number(payload['bonusQuantity'] ?? 0);
        const symbol = String(event.symbol ?? payload['symbol'] ?? '');
        state.positions.set(symbol, (state.positions.get(symbol) ?? 0) + bonus);
        const lotId = String(payload['lotId'] ?? '');
        const lot = lots.get(lotId);
        if (lot) lot.quantity += bonus;
        break;
      }
      case 'mark_to_market': {
        const closes = (payload['closesFen'] ?? {}) as Record<string, number>;
        for (const [symbol, close] of Object.entries(closes)) marks.set(symbol, close);
        break;
      }
      default:
        break;
    }
  }
  return { state, lots, marks };
}

/** The result of the independent verification of one revision. */
export interface VerifierResult {
  readonly ok: boolean;
  readonly findings: readonly VerifierFinding[];
  readonly recomputed: {
    readonly navFen: number;
    readonly cashFen: number;
    readonly receivableFen: number;
    readonly marketValueFen: number;
    readonly totalWeight: number;
    readonly perName: Readonly<Record<string, number>>;
    readonly perIndustry: Readonly<Record<string, number>>;
    readonly benchmarkReturnBps: number;
    readonly state: C1TSessionState;
    readonly forward: boolean;
    readonly breakers: readonly C1TBreakerCode[];
    readonly conservationErrorFen: number;
    readonly canonicalBytes: string;
  };
}

/**
 * The independent verification of one revision.
 *
 * The recorded values are read from the STORE, not from the caller: the caller cannot hand
 * the verifier an answer it agrees with.
 */
export function verifySessionRevision(
  store: OperationalShadowStore,
  revisionId: string,
  suppliedFacts: SessionFacts,
  suppliedPrediction: PredictionReceipt,
): VerifierResult {
  const findings: VerifierFinding[] = [];
  const recorded = store.get(
    `SELECT realization_id, trading_date, revision, input_hash, idempotency_hash, prior_state_hash,
            realized_at, drift, realization_json
     FROM realizations WHERE revision_id = ?`,
    revisionId,
  );
  if (!recorded) {
    throw new C1TShadowError('C1T_SHADOW_VERIFIER_NOT_INDEPENDENT', `the revision ${revisionId} is not in the shadow`, { revisionId });
  }
  const stored = JSON.parse(String(recorded.realization_json)) as {
    dailyNav?: Array<{ navFen: number; cashFen: number; receivableFen: number; marketValueFen: number; conservationErrorFen: number; provenance: string }>;
    factEnvelopeId?: string;
    prediction?: PredictionReceipt;
    provenance?: 'forward' | 'historical' | 'bootstrap' | 'unknown';
    leaseEvidence?: { scope?: string; tokenHash?: string; verifiedAt?: string; expiresAt?: string };
  };
  const recordedNav = stored.dailyNav?.[0];
  if (!recordedNav) {
    throw new C1TShadowError('C1T_SHADOW_VERIFIER_NOT_INDEPENDENT', `the revision ${revisionId} carries no daily NAV`, { revisionId });
  }
  if (!stored.factEnvelopeId || !stored.prediction || !stored.leaseEvidence || !stored.provenance) {
    throw new C1TShadowError('C1T_SHADOW_VERIFIER_NOT_INDEPENDENT', `the revision ${revisionId} lacks persisted verification inputs`, { revisionId });
  }
  const factRow = store.get(
    `SELECT domain, identity, fact_date, content_hash, provider, request_json, retrieved_at,
            available_at, effective_at, raw_bytes_sha256, envelope_json
     FROM fact_envelopes WHERE envelope_id = ?`,
    stored.factEnvelopeId,
  );
  if (!factRow) {
    throw new C1TShadowError('C1T_SHADOW_VERIFIER_NOT_INDEPENDENT', `the raw fact envelope ${stored.factEnvelopeId} is missing`, { revisionId });
  }
  const facts = JSON.parse(String(factRow.envelope_json)) as SessionFacts;
  if (String(factRow.domain) !== 'session_facts'
    || String(factRow.fact_date) !== facts.tradingDate
    || String(factRow.content_hash) !== sha256(canonicalJson(facts))
    || !/^[0-9a-f]{64}$/u.test(String(factRow.raw_bytes_sha256))) {
    findings.push({ field: 'facts.envelope', expected: 'a byte-bound session_facts envelope', observed: factRow });
  }
  const prediction = stored.prediction;
  if (canonicalJson(suppliedFacts) !== canonicalJson(facts)) {
    findings.push({ field: 'caller.facts', expected: facts, observed: suppliedFacts });
  }
  if (canonicalJson(suppliedPrediction) !== canonicalJson(prediction)) {
    findings.push({ field: 'caller.prediction', expected: prediction, observed: suppliedPrediction });
  }

  // The prior journal: everything BEFORE the session, from the canonical revisions.
  const priorEvents = store.canonicalJournal(revisionId, facts.tradingDate);
  const revisionEvents = store.revisionJournal(revisionId);
  // The state at the OPEN of the session: the prior sessions plus the capital the revision
  // itself contributes on the decision date.
  const openingEvents = [
    ...priorEvents,
    ...revisionEvents.filter((event) => event.date < facts.tradingDate),
  ];
  const prior = replayIndependent(openingEvents);
  const combined = replayIndependent([...priorEvents, ...revisionEvents]);

  // The market value of the session: the quantity of every held symbol at the raw close.
  let marketValueFen = 0;
  for (const [symbol, quantity] of combined.state.positions) {
    const close = facts.closesFen[symbol];
    if (!Number.isFinite(close)) {
      findings.push({ field: `marketValue.${symbol}`, expected: 'a raw close', observed: close });
      continue;
    }
    marketValueFen += Math.round(quantity * close);
  }
  const navFen = combined.state.cashFen + combined.state.receivableFen + marketValueFen;
  const profitPathEquityFen = combined.state.externalContributionFen + combined.state.realizedFen
    + (marketValueFen - combined.state.costBasisFen)
    + combined.state.receivableFen + combined.state.dividendCashFen;
  const conservationErrorFen = Math.abs(navFen - profitPathEquityFen);

  // The caps, recomputed from the plan of the prediction.
  const perName: Record<string, number> = {};
  const perIndustry: Record<string, number> = {};
  let totalWeight = 0;
  const targets = (prediction.plan as { targets?: Array<{ symbol: string; industryCode: string; weight: number }> }).targets ?? [];
  for (const target of targets) {
    perName[target.symbol] = (perName[target.symbol] ?? 0) + target.weight;
    perIndustry[target.industryCode] = (perIndustry[target.industryCode] ?? 0) + target.weight;
    totalWeight += target.weight;
  }
  let capsOk = true;
  for (const [symbol, weight] of Object.entries(perName)) {
    if (weight > C1T_CAPS.name + 1e-12) {
      capsOk = false;
      findings.push({ field: `caps.name.${symbol}`, expected: `<= ${C1T_CAPS.name}`, observed: weight });
    }
  }
  for (const [industry, weight] of Object.entries(perIndustry)) {
    if (weight > C1T_CAPS.industry + 1e-12) {
      capsOk = false;
      findings.push({ field: `caps.industry.${industry}`, expected: `<= ${C1T_CAPS.industry}`, observed: weight });
    }
  }
  if (totalWeight > C1T_CAPS.totalEquity + 1e-12) {
    capsOk = false;
    findings.push({ field: 'caps.totalEquity', expected: `<= ${C1T_CAPS.totalEquity}`, observed: totalWeight });
  }

  // The SIDE of a fill is a property of its ORDER.
  const orderSide = new Map<string, 'buy' | 'sell'>();
  for (const event of revisionEvents) {
    if (event.type === 'order_submitted') {
      orderSide.set(String(event.payload['orderId'] ?? ''), event.payload['side'] === 'sell' ? 'sell' : 'buy');
    }
  }
  const submitted = revisionEvents.filter((event) => event.type === 'order_submitted');
  const firstBuySequence = submitted
    .filter((event) => event.payload['side'] !== 'sell')
    .reduce((minimum, event) => Math.min(minimum, event.seq), Number.POSITIVE_INFINITY);
  const lastSellSequence = submitted
    .filter((event) => event.payload['side'] === 'sell')
    .reduce((maximum, event) => Math.max(maximum, event.seq), Number.NEGATIVE_INFINITY);
  if (Number.isFinite(firstBuySequence) && Number.isFinite(lastSellSequence) && firstBuySequence < lastSellSequence) {
    findings.push({ field: 'orders.sellFirst', expected: 'all sells before every buy', observed: { firstBuySequence, lastSellSequence } });
  }

  // T+1 is reconstructed from the predecessor lots. Shares acquired on the current
  // trading date are never part of the sellable inventory.
  const sellableAtOpen = new Map<string, number>();
  for (const lot of prior.lots.values()) {
    if (lot.acquiredOn < facts.tradingDate) {
      sellableAtOpen.set(lot.symbol, (sellableAtOpen.get(lot.symbol) ?? 0) + lot.quantity);
    }
  }

  // Establish the EXACT expected modeled-order and attempt sets independently. The
  // verifier reconstructs the producer's inputs from the predecessor state and applies
  // the frozen order/fill RULES. It never derives an expected state or reason from the
  // persisted modeled_order_attempts rows it is checking.
  interface ExpectedOrderSpec {
    orderId: string;
    symbol: string;
    side: 'buy' | 'sell';
    requestedQuantity: number;
    decisionDate: string;
    waitedBefore: number;
  }
  interface ExpectedOrderOutcome {
    row: {
      symbol: string;
      side: 'buy' | 'sell';
      quantity: number;
      state: 'filled' | 'not_filled' | 'expired' | 'cancelled';
      reason: string;
      decisionDate: string;
      executionDate: string;
      waitedTradingDays: number;
    };
    attempt: FillAttempt | null;
  }
  const pendingOrders = store.pendingModeledOrders(facts.tradingDate);
  const waitingPairs = new Set(pendingOrders.map((pending) => `${pending.symbol}:${pending.side}`));
  const sellSpecs: ExpectedOrderSpec[] = pendingOrders
    .filter((pending) => pending.side === 'sell')
    .map((pending) => ({
      orderId: pending.orderId, symbol: pending.symbol, side: pending.side,
      requestedQuantity: pending.quantity, decisionDate: pending.decisionDate,
      waitedBefore: pending.waitedTradingDays,
    }));
  const buySpecs: ExpectedOrderSpec[] = pendingOrders
    .filter((pending) => pending.side === 'buy')
    .map((pending) => ({
      orderId: pending.orderId, symbol: pending.symbol, side: pending.side,
      requestedQuantity: pending.quantity, decisionDate: pending.decisionDate,
      waitedBefore: pending.waitedTradingDays,
    }));
  const equityForOrders = prior.state.cashFen + [...prior.state.positions.entries()].reduce((sum, [symbol, quantity]) => {
    const open = facts.opensFen[symbol];
    return sum + (Number.isFinite(open) ? Math.round(quantity * open) : 0);
  }, 0);
  const newOrderDecisionDate = priorEvents.length > 0
    ? priorEvents.map((event) => event.date).sort().at(-1)!
    : prediction.decisionDate;
  for (const [symbol, held] of [...prior.state.positions.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    const open = facts.opensFen[symbol];
    if (!Number.isFinite(open) || open <= 0) continue;
    const desired = Math.floor((equityForOrders * (perName[symbol] ?? 0)) / open);
    if (desired < held && !waitingPairs.has(`${symbol}:sell`)) {
      sellSpecs.push({
        orderId: `modeled-${revisionId}-${facts.tradingDate}-${symbol}-sell`,
        symbol, side: 'sell', requestedQuantity: held - desired,
        decisionDate: newOrderDecisionDate, waitedBefore: 0,
      });
    }
  }
  for (const symbol of Object.keys(perName).sort()) {
    const open = facts.opensFen[symbol];
    if (!Number.isFinite(open) || open <= 0) continue;
    const held = prior.state.positions.get(symbol) ?? 0;
    const desired = Math.floor((equityForOrders * (perName[symbol] ?? 0)) / open);
    if (desired > held && !waitingPairs.has(`${symbol}:buy`)) {
      buySpecs.push({
        orderId: `modeled-${revisionId}-${facts.tradingDate}-${symbol}-buy`,
        symbol, side: 'buy', requestedQuantity: desired - held,
        decisionDate: newOrderDecisionDate, waitedBefore: 0,
      });
    }
  }
  const expectedOrders = new Map<string, ExpectedOrderOutcome>();
  const livePositions = new Map<string, SellablePosition>();
  for (const [symbol, quantity] of prior.state.positions) {
    livePositions.set(symbol, { symbol, quantity, sellableQuantity: sellableAtOpen.get(symbol) ?? 0 });
  }
  let expectedCashFen = prior.state.cashFen;
  for (const spec of [...sellSpecs, ...buySpecs]) {
    const priceFen = facts.opensFen[spec.symbol];
    const request = {
      orderId: spec.orderId, symbol: spec.symbol, side: spec.side,
      requestedQuantity: spec.requestedQuantity, decisionDate: spec.decisionDate,
      intent: spec.side === 'buy' ? 'review_buy' : 'review_sell',
    } as never;
    let quantity = 0;
    try {
      const preliminary = validateOrder(request, {
        cashCny: expectedCashFen / 100, positions: livePositions,
        referencePriceCny: priceFen / 100, commissionCny: 0, stampDutyCny: 0,
      });
      const estimated = tradeCost(spec.side, preliminary.quantity, priceFen / 100, 0);
      quantity = validateOrder(request, {
        cashCny: expectedCashFen / 100, positions: livePositions,
        referencePriceCny: priceFen / 100,
        commissionCny: estimated.commissionCny, stampDutyCny: estimated.stampDutyCny,
      }).quantity;
    } catch (error) {
      expectedOrders.set(spec.orderId, {
        row: {
          symbol: spec.symbol, side: spec.side, quantity: 0, state: 'cancelled',
          reason: `order_constraint_refused:${String((error as { code?: string }).code ?? 'unknown')}`,
          decisionDate: spec.decisionDate, executionDate: facts.tradingDate,
          waitedTradingDays: spec.waitedBefore,
        },
        attempt: null,
      });
      continue;
    }
    const bar = {
      date: facts.tradingDate, open: priceFen / 100, high: priceFen / 100,
      low: priceFen / 100, close: (facts.closesFen[spec.symbol] ?? priceFen) / 100, amount: 0,
    } as RawBar;
    const attempt = tryFill({
      orderId: spec.orderId, symbol: spec.symbol, side: spec.side, quantity,
      decisionDate: spec.decisionDate, waitedTradingDays: spec.waitedBefore,
    }, facts.session, bar);
    const state = attempt.state === 'filled'
      ? 'filled' : attempt.reason === 'expired_after_max_delay' ? 'expired' : 'not_filled';
    const waitedTradingDays = state === 'not_filled' ? spec.waitedBefore + 1 : spec.waitedBefore;
    expectedOrders.set(spec.orderId, {
      row: {
        symbol: spec.symbol, side: spec.side, quantity, state, reason: attempt.reason,
        decisionDate: spec.decisionDate, executionDate: facts.tradingDate, waitedTradingDays,
      },
      attempt,
    });
    if (state === 'filled') {
      const cost = tradeCost(spec.side, quantity, priceFen / 100, 0);
      const current = livePositions.get(spec.symbol) ?? { symbol: spec.symbol, quantity: 0, sellableQuantity: 0 };
      if (spec.side === 'buy') {
        expectedCashFen -= cost.grossFen + cost.commissionFen + cost.stampDutyFen;
        livePositions.set(spec.symbol, { ...current, quantity: current.quantity + quantity });
      } else {
        expectedCashFen += cost.grossFen - cost.commissionFen - cost.stampDutyFen;
        livePositions.set(spec.symbol, {
          symbol: spec.symbol, quantity: current.quantity - quantity,
          sellableQuantity: Math.max(0, current.sellableQuantity - quantity),
        });
      }
    }
  }
  const observedOrderIds = new Set((store.all(
    'SELECT order_id FROM modeled_orders WHERE revision_id = ? ORDER BY order_id', revisionId,
  ) as Array<{ order_id: string }>).map((row) => row.order_id));
  if (canonicalJson([...observedOrderIds].sort()) !== canonicalJson([...expectedOrders.keys()].sort())) {
    findings.push({
      field: 'orders.exactSet', expected: [...expectedOrders.keys()].sort(), observed: [...observedOrderIds].sort(),
    });
  }
  const modeledRows = store.all(
    `SELECT order_id, symbol, side, quantity, state, reason, decision_date, execution_date,
            waited_trading_days, order_json FROM modeled_orders WHERE revision_id = ? ORDER BY order_id`,
    revisionId,
  ) as Array<Record<string, unknown>>;
  for (const row of modeledRows) {
    const orderId = String(row.order_id);
    const expected = expectedOrders.get(orderId);
    if (!expected) continue;
    const expectedRow = expected.row;
    const observedRow = {
      symbol: String(row.symbol), side: String(row.side), quantity: Number(row.quantity),
      state: String(row.state), reason: String(row.reason), decisionDate: String(row.decision_date),
      executionDate: String(row.execution_date), waitedTradingDays: Number(row.waited_trading_days),
    };
    if (canonicalJson(expectedRow) !== canonicalJson(observedRow)) {
      findings.push({ field: `orders.fields.${orderId}`, expected: expectedRow, observed: observedRow });
    }
    const json = JSON.parse(String(row.order_json)) as Record<string, unknown>;
    const jsonProjection = Object.fromEntries(Object.keys(observedRow).map((key) => [key, json[key]]));
    if (canonicalJson(jsonProjection) !== canonicalJson(observedRow)) {
      findings.push({ field: `orders.rowJson.${orderId}`, expected: observedRow, observed: jsonProjection });
    }
  }
  const expectedAttempts = [...expectedOrders.entries()].flatMap(([orderId, outcome]) => outcome.attempt ? [{
    orderId, attemptNo: 1, state: outcome.attempt.state, reason: outcome.attempt.reason,
    executionDate: outcome.attempt.executionDate, attemptJson: canonicalJson(outcome.attempt),
  }] : []);
  const observedAttempts = (store.all(
    `SELECT order_id, attempt_no, state, reason, execution_date, attempt_json
     FROM modeled_order_attempts WHERE revision_id = ? ORDER BY order_id, attempt_no`, revisionId,
  ) as Array<Record<string, unknown>>).map((row) => ({
    orderId: String(row.order_id), attemptNo: Number(row.attempt_no), state: String(row.state),
    reason: String(row.reason), executionDate: String(row.execution_date), attemptJson: String(row.attempt_json),
  }));
  const sortAttempt = (left: { orderId: string; attemptNo: number }, right: { orderId: string; attemptNo: number }): number => (
    left.orderId !== right.orderId ? left.orderId.localeCompare(right.orderId) : left.attemptNo - right.attemptNo
  );
  if (canonicalJson([...observedAttempts].sort(sortAttempt)) !== canonicalJson([...expectedAttempts].sort(sortAttempt))) {
    findings.push({
      field: 'orderAttempts.exactSet',
      expected: [...expectedAttempts].sort(sortAttempt), observed: [...observedAttempts].sort(sortAttempt),
    });
  }

  // Establish the company-action exact set. Every economically applicable action must have
  // an event; a verifier that only checks present events would miss a silently dropped action.
  const expectedActions: Array<Record<string, unknown>> = [];
  for (const receivable of store.openReceivables(facts.tradingDate)) {
    if (receivable.payDate === facts.tradingDate) {
      expectedActions.push({
        type: 'dividend_receivable_settled', actionKey: receivable.actionKey,
        symbol: receivable.symbol, bucket: receivable.bucket, grossFen: receivable.grossFen,
      });
    }
  }
  for (const action of facts.corporateActions) {
    if (action.exDate !== facts.tradingDate || (prior.state.positions.get(action.symbol) ?? 0) <= 0) continue;
    const actionLots = [...prior.lots.values()]
      .filter((lot) => lot.symbol === action.symbol && lot.quantity > 0)
      .sort((left, right) => left.lotId.localeCompare(right.lotId));
    if (action.kind === 'cash_dividend') {
      const grossFenTotal = Math.round((action.cashPerShareFen ?? 0) * (prior.state.positions.get(action.symbol) ?? 0));
      for (const lot of actionLots) {
        expectedActions.push({
          type: 'dividend_receivable_accrued', actionKey: action.eventKey,
          receivableKey: `${action.eventKey}|${lot.lotId}`, symbol: action.symbol, bucket: lot.bucket,
          grossFen: Math.round((action.cashPerShareFen ?? 0) * lot.quantity), grossFenTotal,
          lotId: lot.lotId, entitlementId: `${lot.lotId}|${action.exDate}`,
          recordDate: action.exDate, payDate: action.payDate,
        });
      }
    } else if (actionLots.length === 1) {
      const lot = actionLots[0]!;
      expectedActions.push({
        type: 'stock_dividend_applied', actionKey: action.eventKey, symbol: action.symbol,
        bucket: lot.bucket, bonusQuantity: Math.floor((action.bonusPerShare ?? 0) * lot.quantity),
        lotId: lot.lotId, entitlementId: `${lot.lotId}|${action.exDate}`,
        recordDate: action.exDate, payDate: action.payDate,
      });
    }
  }
  const observedActions = revisionEvents
    .filter((event) => event.type === 'dividend_receivable_accrued'
      || event.type === 'dividend_receivable_settled' || event.type === 'stock_dividend_applied')
    .map((event) => ({ type: event.type, symbol: event.symbol, ...event.payload }));
  const sortAction = (left: Record<string, unknown>, right: Record<string, unknown>): number => (
    canonicalJson(left).localeCompare(canonicalJson(right))
  );
  if (canonicalJson([...observedActions].sort(sortAction)) !== canonicalJson([...expectedActions].sort(sortAction))) {
    findings.push({
      field: 'corporateActions.exactSet', expected: [...expectedActions].sort(sortAction), observed: [...observedActions].sort(sortAction),
    });
  }
  const expectedReceivables = expectedActions
    .filter((action) => action['type'] === 'dividend_receivable_accrued')
    .map((action) => ({
      actionKey: String(action['receivableKey']), symbol: String(action['symbol']),
      bucket: String(action['bucket']), grossFen: Number(action['grossFen']),
      exDate: facts.tradingDate, payDate: String(action['payDate']), lotId: String(action['lotId']), state: 'open',
    }))
    .sort((left, right) => left.actionKey.localeCompare(right.actionKey));
  const observedReceivables = (store.all(
    `SELECT action_key, symbol, bucket, gross_fen, ex_date, pay_date, lot_id, state
     FROM receivables WHERE revision_id = ? ORDER BY action_key`, revisionId,
  ) as Array<Record<string, unknown>>).map((row) => ({
    actionKey: String(row.action_key), symbol: String(row.symbol), bucket: String(row.bucket),
    grossFen: Number(row.gross_fen), exDate: String(row.ex_date), payDate: String(row.pay_date),
    lotId: String(row.lot_id), state: String(row.state),
  }));
  if (canonicalJson(observedReceivables) !== canonicalJson(expectedReceivables)) {
    findings.push({ field: 'receivables.exactSet', expected: expectedReceivables, observed: observedReceivables });
  }

  // The cost claims of every fill of the revision, recomputed with the accepted cost model.
  for (const event of revisionEvents) {
    if (event.type !== 'fill_executed') continue;
    const payload = event.payload;
    const orderId = String(payload['orderId'] ?? '');
    const recordedSide = orderSide.get(orderId);
    if (!recordedSide) {
      findings.push({ field: `fill.order.${event.eventId}`, expected: 'a persisted submitted order', observed: orderId || null });
    }
    const side = recordedSide ?? (payload['side'] === 'sell' ? 'sell' : 'buy');
    const tradability = canTradeOn(side, facts.session);
    if (!tradability.tradable) {
      findings.push({ field: `fill.tradability.${event.eventId}`, expected: 'allowed', observed: tradability.reason });
    }
    const quantity = Number(payload['quantity'] ?? 0);
    if (side === 'sell') {
      const symbol = String(payload['symbol'] ?? event.symbol ?? '');
      const available = sellableAtOpen.get(symbol) ?? 0;
      if (quantity > available) {
        findings.push({ field: `fill.tPlusOne.${event.eventId}`, expected: `<= ${available}`, observed: quantity });
      }
      sellableAtOpen.set(symbol, Math.max(0, available - quantity));
    }
    const priceFen = Number(payload['referencePriceFen'] ?? 0);
    const cost = tradeCost(side, quantity, priceFen / 100, Number(payload['slippageBps'] ?? 0));
    if (Number(payload['grossFen']) !== cost.grossFen) {
      findings.push({ field: `fill.grossFen.${event.eventId}`, expected: cost.grossFen, observed: Number(payload['grossFen']) });
    }
    if (Number(payload['commissionFen']) !== cost.commissionFen) {
      findings.push({ field: `fill.commissionFen.${event.eventId}`, expected: cost.commissionFen, observed: Number(payload['commissionFen']) });
    }
    if (Number(payload['stampDutyFen']) !== cost.stampDutyFen) {
      findings.push({ field: `fill.stampDutyFen.${event.eventId}`, expected: cost.stampDutyFen, observed: Number(payload['stampDutyFen']) });
    }
    // the lot rule: a buy is a whole number of lots
    if (side === 'buy' && quantity % 100 !== 0) {
      findings.push({ field: `fill.lotSize.${event.eventId}`, expected: 'a multiple of 100', observed: quantity });
    }
  }

  // The order quantities, recomputed from the targets and the equity at the open.
  const equityAtOpen = prior.state.cashFen + [...prior.state.positions.entries()].reduce((sum, [symbol, quantity]) => {
    const open = facts.opensFen[symbol];
    return sum + (Number.isFinite(open) ? Math.round(quantity * open) : 0);
  }, 0);
  for (const event of revisionEvents) {
    if (event.type !== 'order_submitted') continue;
    const payload = event.payload;
    const symbol = String(payload['symbol']);
    const side = payload['side'] === 'sell' ? 'sell' : 'buy';
    const quantity = Number(payload['quantity'] ?? 0);
    const price = facts.opensFen[symbol];
    if (!Number.isFinite(price) || price <= 0) continue;
    const held = prior.state.positions.get(symbol) ?? 0;
    const desired = Math.floor((equityAtOpen * (perName[symbol] ?? 0)) / price);
    if (side === 'buy') {
      const expected = Math.floor(Math.max(0, desired - held) / 100) * 100;
      if (quantity !== expected) {
        findings.push({ field: `order.quantity.${event.eventId}`, expected, observed: quantity });
      }
    } else {
      const requested = Math.max(0, held - desired);
      const expected = requested >= held ? held : Math.floor(requested / 100) * 100;
      if (quantity !== expected) {
        findings.push({ field: `order.quantity.${event.eventId}`, expected, observed: quantity });
      }
    }
  }

  // The retry window: an order waits at most five trading days.
  const attemptRows = store.all(
    `SELECT a.order_id, a.attempt_no, a.state, a.reason
     FROM modeled_order_attempts a
     JOIN realizations r ON r.revision_id = a.revision_id
     WHERE r.drift = 0 OR a.revision_id = ?
     ORDER BY a.order_id, r.trading_date, a.attempt_no`,
    revisionId,
  ) as Array<{ order_id: string; attempt_no: number; state: string; reason: string }>;
  const attemptsByOrder = new Map<string, number>();
  for (const row of attemptRows) attemptsByOrder.set(row.order_id, (attemptsByOrder.get(row.order_id) ?? 0) + 1);
  for (const [orderId, count] of attemptsByOrder) {
    if (count > 6) {
      findings.push({ field: `retry.window.${orderId}`, expected: '<= 6 attempts (five waits and the expiry)', observed: count });
    }
  }

  // The recorded values, compared with the recomputed ones.
  if (recordedNav.navFen !== navFen) findings.push({ field: 'navFen', expected: navFen, observed: recordedNav.navFen });
  if (recordedNav.cashFen !== combined.state.cashFen) {
    findings.push({ field: 'cashFen', expected: combined.state.cashFen, observed: recordedNav.cashFen });
  }
  if (recordedNav.receivableFen !== combined.state.receivableFen) {
    findings.push({ field: 'receivableFen', expected: combined.state.receivableFen, observed: recordedNav.receivableFen });
  }
  if (recordedNav.marketValueFen !== marketValueFen) {
    findings.push({ field: 'marketValueFen', expected: marketValueFen, observed: recordedNav.marketValueFen });
  }
  if (conservationErrorFen !== 0) {
    findings.push({ field: 'conservationErrorFen', expected: 0, observed: conservationErrorFen });
  }
  if (combined.state.minimumCashFen < 0) {
    findings.push({ field: 'cash.nonnegative', expected: '>= 0 fen at every event', observed: combined.state.minimumCashFen });
  }

  // The benchmark and the qualification, recomputed from the series.
  const benchmarkReturnBps = facts.benchmarkB1Bps - facts.benchmarkB0Bps;
  const navSeries: NavSeriesPoint[] = (store.all(
    `SELECT p.effective_date AS d,
            (SELECT n.nav_fen FROM daily_nav n
             JOIN realizations r ON r.revision_id = n.revision_id
             WHERE r.drift = 0 AND r.prediction_id = p.prediction_id
             ORDER BY r.revision DESC LIMIT 1) AS nav
     FROM predictions p
     WHERE p.strategy_version = ? AND p.effective_date <= ?
     ORDER BY p.effective_date`,
    prediction.strategyVersion, facts.tradingDate,
  ) as Array<{ d: string; nav: number | null }>).map((row) => ({
    tradingDate: row.d, navFen: row.nav === null ? 0 : Number(row.nav), present: row.nav !== null,
  }));
  if (!navSeries.some((point) => point.tradingDate === facts.tradingDate)) {
    navSeries.push({ tradingDate: facts.tradingDate, navFen: recordedNav.navFen, present: true });
    navSeries.sort((left, right) => left.tradingDate.localeCompare(right.tradingDate));
  }
  const computedBreakers = computeSeriesBreakers(navSeries);
  const intents = (prediction.plan as { intents?: Array<{ symbol: string; action: string; currentWeight: number; targetWeight: number }> }).intents ?? [];
  const factsComplete = Number.isFinite(facts.benchmarkB0Bps) && Number.isFinite(facts.benchmarkB1Bps)
    && intents.every((intent) => intent.action === 'hold'
      || (Number.isFinite(facts.opensFen[intent.symbol]) && Number.isFinite(facts.closesFen[intent.symbol])));
  const closed = String(recorded.realized_at) >= `${facts.tradingDate}T09:00:00.000Z`;
  const receiptBeforeDeadline = prediction.predictionRecordedAt < prediction.earliestOutcomeAvailableAt;
  const leaseHeld = stored.leaseEvidence.scope === 'shadow'
    && typeof stored.leaseEvidence.tokenHash === 'string'
    && stored.leaseEvidence.tokenHash.length === 64
    && String(stored.leaseEvidence.verifiedAt) < String(stored.leaseEvidence.expiresAt);
  const recomputedIdempotencyHash = economicHash({
    strategyVersion: prediction.strategyVersion,
    predictionId: prediction.predictionId,
    predictionInputHash: prediction.inputHash,
    tradingDate: facts.tradingDate,
    tradeState: facts.session.tradeState,
    isTradingDay: facts.session.isTradingDay,
    facts: {
      opensFen: facts.opensFen,
      closesFen: facts.closesFen,
      benchmarkB0Bps: facts.benchmarkB0Bps,
      benchmarkB1Bps: facts.benchmarkB1Bps,
      corporateActions: facts.corporateActions,
    },
    intents,
  });
  const recomputedInputHash = economicHash({
    idempotencyHash: recomputedIdempotencyHash,
    priorStateHash: String(recorded.prior_state_hash),
  });
  const identityStable = recomputedIdempotencyHash === String(recorded.idempotency_hash)
    && recomputedInputHash === String(recorded.input_hash);
  if (!identityStable) {
    findings.push({ field: 'identity.inputHash', expected: recomputedInputHash, observed: String(recorded.input_hash) });
  }
  const qualification = qualifySession({
    session: {
      strategyVersion: prediction.strategyVersion,
      tradingDate: facts.tradingDate,
      revision: Number(recorded.revision),
      provenance: stored.provenance,
      closed,
      factsComplete,
      receiptBeforeDeadline,
      ledgerConserved: conservationErrorFen === 0,
      identityStable,
      leaseHeld,
      reconciled: conservationErrorFen === 0 && capsOk,
      drift: Number(recorded.drift) !== 0,
      observedBreakers: [],
    },
    navSeries,
  });
  const persistedQualificationRow = store.get(
    'SELECT qualification_json FROM session_qualifications WHERE revision_id = ?',
    revisionId,
  );
  if (!persistedQualificationRow) {
    findings.push({ field: 'qualification.persisted', expected: qualification.qualificationJson, observed: null });
  } else {
    const persistedQualification = JSON.parse(String(persistedQualificationRow.qualification_json)) as SessionQualification;
    if (canonicalJson(persistedQualification) !== qualification.qualificationJson) {
      findings.push({
        field: 'qualification.persisted', expected: JSON.parse(qualification.qualificationJson), observed: persistedQualification,
      });
    }
  }
  if (recordedNav.provenance !== stored.provenance) {
    findings.push({ field: 'qualification.provenance', expected: stored.provenance, observed: recordedNav.provenance });
  }

  const canonicalBytes = canonicalJson({
    caps: { perName, perIndustry, totalWeight },
    navFen, cashFen: combined.state.cashFen, receivableFen: combined.state.receivableFen, marketValueFen,
    benchmarkReturnBps, state: qualification.state, forward: qualification.forward,
    breakers: [...computedBreakers].sort(), conservationErrorFen,
  });

  return {
    ok: findings.length === 0,
    findings,
    recomputed: {
      navFen, cashFen: combined.state.cashFen, receivableFen: combined.state.receivableFen,
      marketValueFen, totalWeight, perName, perIndustry, benchmarkReturnBps,
      state: qualification.state, forward: qualification.forward, breakers: computedBreakers,
      conservationErrorFen, canonicalBytes,
    },
  };
}

/** The economic identity of a verified session. */
export function verifiedSessionHash(result: VerifierResult): string {
  return economicHash(result.recomputed);
}
