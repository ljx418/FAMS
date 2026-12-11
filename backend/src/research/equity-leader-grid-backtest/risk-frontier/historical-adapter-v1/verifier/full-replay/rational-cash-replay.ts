/** PHASE41 independent replay fork. Origin verifier-v3/replay.ts SHA256 c1ab5b945582feefe006f311ab26fa3dafb8c5d19a0d2e22fc45554b4d7db5f7.
 * Delta: local path relocation and explicitly dated quantity/tick context only.
 * Original accepted verifier bytes remain unchanged. */
/**
 * ELG-E3 — the VERIFIER's replay of an observed journal.
 *
 * The replay starts at genesis and it checks EVERY equation of contract 92 §6 and §8:
 *
 *   - the conservation identity after every event;
 *   - the cash identities of a buy and of a sell;
 *   - the FIFO allocation identities;
 *   - the realized P&L identities;
 *   - the owner, executing and unassigned split, which may never double count an amount;
 *   - the tier transitions, which may change a tier flag ONLY inside a committed fill;
 *   - the reservation release, which happens exactly once;
 *   - the order terminal states, which never reopen;
 *   - the chain graph and the immutable chain membership;
 *   - the settlement rule of the T+1 boundary;
 *   - the receivable lifecycle;
 *   - the risk and policy rows;
 *   - the non-recursive close digests.
 *
 * The producer's DECLARED after rows are compared with the verifier's DERIVED after rows.
 * The declared rows are never reducer input: the verifier applies its own derived rows.
 */

import { e3CanonicalBytes, e3Sha256OfBytes } from '../../../shared-v3/canonical.js';
import {
  V3RiskDecision,
  v3CostBps,
  v3CostFen,
  v3DecisionRank,
  v3DividendTaxFen,
  v3RiskDecision,
} from './economics.js';
import {
  V3Working,
  v3CanonicalDigest,
  v3CanonicalJson,
  v3InitialWorking,
  v3JournalPrefixSha256,
  v3MarkedValues,
  v3NavFen,
  v3NextCanonicalIndex,
  v3PolicyOf,
  v3ProjectState,
  v3RiskRowOf,
  v3ReservationId,
  v3ReceivableId,
  v3StateDigest,
} from './projector.js';
import {
  V3DerivedOutcome,
  v3ComparePayload,
  v3DeriveOutcome,
  v3DeriveProposal,
} from './resolution.js';
import { v3ValidateEventPayload } from './schemas.js';
import { v41ExpectedDecisions, V41ExpectedDecisions } from './rational-cash-intents.js';
import type {
  V3Allocation,
  V3Chain,
  V3Event,
  V3Fixture,
  V3Lot,
  V3Order,
  V3PositionPolicy,
  V3ProjectedState,
  V3Receivable,
  V3Reservation,
} from './types.js';

/** One check of the replay. */
export interface V3ReplayCheck {
  readonly checkId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** One derived or observed atomic-resolution event. */
export interface V3ResolutionEvent {
  readonly sequence: number;
  readonly kind: string;
  readonly payload: Record<string, unknown>;
}

/** The complete verifier-owned economic state on the two sides of one atomic resolution. */
export interface V3ResolutionEconomicState {
  readonly availableCashFen: number;
  readonly reservedCashFen: number;
  readonly cumulativeCostFen: number;
  readonly unassignedRealizedPnlFen: number;
  readonly ownedRealizedPnlFen: number;
  readonly fills: readonly unknown[];
  readonly lots: readonly unknown[];
  readonly positionPolicies: readonly unknown[];
}

/** One independently derived before/after trace of an atomic resolution. */
export interface V3ResolutionEconomicTrace {
  readonly sequence: number;
  readonly kind: string;
  readonly orderId: string;
  readonly reasonCode: string;
  readonly before: V3ResolutionEconomicState;
  readonly after: V3ResolutionEconomicState;
}

/** The result of one replay. */
export interface V3ReplayResult {
  readonly ok: boolean;
  readonly checks: readonly V3ReplayCheck[];
  readonly failedCheckIds: readonly string[];
  readonly state: V3ProjectedState;
  readonly derivedResolutionEvents: readonly V3ResolutionEvent[];
  readonly observedResolutionEvents: readonly V3ResolutionEvent[];
  readonly resolutionEconomicTraces: readonly V3ResolutionEconomicTrace[];
  readonly expectedEventCount: number;
  readonly observedEventCount: number;
  readonly verifiedBoundaryCount: number;
}

/** The phase rank of every event kind inside one session, per contract 92 §3. */
const PHASE_RANK: Readonly<Record<string, number>> = Object.freeze({
  MARKET_FACTS_BOUND: 1,
  COMPANY_ACTION_APPLIED: 2,
  PENDING_CASH_CREDITED: 3,
  LOT_SETTLED: 4,
  ORDER_TERMINATED: 5,
  ORDER_NO_FILL_TERMINATED: 6,
  ORDER_FILL_COMMITTED: 6,
  RISK_STATE_CHANGED: 7,
  POSITION_POLICY_CHANGED: 8,
  CHAIN_CREATED: 9,
  CHAIN_STATE_CHANGED: 9,
  ORDER_CREATED: 9,
  RESERVATION_CREATED: 9,
  RECEIVABLE_TO_PENDING: 10,
  SESSION_CLOSED: 11,
});

/** The terminal order states of contract 92 §5. */
const TERMINAL_ORDER_STATES: readonly string[] = Object.freeze([
  'FILLED',
  'PARTIALLY_FILLED',
  'CANCELLED',
  'EXPIRED',
]);

/** Is the order state terminal? */
function isTerminalState(state: string): boolean {
  return TERMINAL_ORDER_STATES.includes(state);
}

/** The digest of a list of resolution events. */
function resolutionDigest(events: readonly V3ResolutionEvent[]): string {
  const parts: Buffer[] = [];
  for (const event of events) parts.push(e3CanonicalBytes(event));
  return e3Sha256OfBytes(Buffer.concat(parts));
}

/** The deterministic event identifier of one envelope, per contract 70 §7. */
function deriveEventId(
  fixtureId: string,
  sequence: number,
  kind: string,
  payload: unknown,
): string {
  return e3Sha256OfBytes(
    Buffer.from(`${fixtureId}|${sequence}|${kind}|${v3CanonicalJson(payload)}`, 'utf8'),
  );
}

/** The mutable bookkeeping of one replay. */
interface ReplayBook {
  readonly violations: Map<string, string[]>;
  readonly derived: V3ResolutionEvent[];
  readonly observed: V3ResolutionEvent[];
  readonly economicTraces: V3ResolutionEconomicTrace[];
  readonly chainMembership: Map<string, readonly string[]>;
  readonly fillIds: Set<string>;
  expectedEventCount: number;
  verifiedBoundaryCount: number;
}

/** Capture the full economic subset that an atomic resolution is allowed to change. */
function economicStateOf(work: V3Working): V3ResolutionEconomicState {
  const by = (key: string) => (left: Record<string, unknown>, right: Record<string, unknown>): number =>
    String(left[key]).localeCompare(String(right[key]));
  const fills = [...work.fills.values()].map((row) => ({ ...row })).sort(by('fillId'));
  const lots = [...work.lots.values()].map((row) => ({ ...row })).sort(by('lotId'));
  const positionPolicies = [...work.positionPolicies.values()]
    .map((row) => ({ ...row }))
    .sort(by('symbol'));
  const ownedRealizedPnlFen = [...work.chains.values()].reduce(
    (total, chain) => total + chain.ownedRealizedPnlFen,
    0,
  );
  return {
    availableCashFen: work.availableCashFen,
    reservedCashFen: work.reservedCashFen,
    cumulativeCostFen: work.cumulativeCostFen,
    unassignedRealizedPnlFen: work.unassignedRealizedPnlFen,
    ownedRealizedPnlFen,
    fills,
    lots,
    positionPolicies,
  };
}

/** Record a failure of one check. */
function fail(book: ReplayBook, checkId: string, detail: string): void {
  const existing = book.violations.get(checkId);
  if (existing === undefined) book.violations.set(checkId, [detail]);
  else existing.push(detail);
}

/** The rows of a payload that carry a lot. */
function lotsById(rows: readonly V3Lot[]): Map<string, V3Lot> {
  const map = new Map<string, V3Lot>();
  for (const lot of rows) map.set(lot.lotId, lot);
  return map;
}

/**
 * Check the arithmetic identities of one DECLARED outcome payload.
 *
 * These identities are computed from the declared payload alone. They are independent of the
 * derivation of the expected payload, so a coordinated mutation of the declared numbers
 * fails here even when every downstream hash was recomputed.
 */
function checkDeclaredIdentities(
  kind: string,
  payload: Record<string, unknown>,
  book: ReplayBook,
  sequence: number,
): void {
  // ---- the tier flags of the DECLARED payload -----------------------------------------------------
  const policyBefore = payload['positionPolicyBefore'] as V3PositionPolicy;
  const policyAfter = payload['positionPolicyAfter'] as V3PositionPolicy;
  const declaredReason = (payload['orderBefore'] as V3Order).reason;
  if (policyBefore.profitTier1Taken !== policyAfter.profitTier1Taken) {
    const allowed =
      kind === 'ORDER_FILL_COMMITTED' &&
      declaredReason === 'PROFIT_TIER_1' &&
      policyAfter.profitTier1Taken === true;
    if (!allowed) {
      fail(
        book,
        'E3-VR-18',
        `the declared payload of the sequence ${sequence} changes the tier-1 flag of a ${kind}`,
      );
    }
  }
  if (policyBefore.profitTier2Taken !== policyAfter.profitTier2Taken) {
    const allowed =
      kind === 'ORDER_FILL_COMMITTED' &&
      declaredReason === 'PROFIT_TIER_2' &&
      policyAfter.profitTier2Taken === true;
    if (!allowed) {
      fail(
        book,
        'E3-VR-18',
        `the declared payload of the sequence ${sequence} changes the tier-2 flag of a ${kind}`,
      );
    }
  }
  const availableBefore = Number(payload['availableCashBeforeFen']);
  const availableAfter = Number(payload['availableCashAfterFen']);
  const reservedBefore = Number(payload['reservedCashBeforeFen']);
  const reservedAfter = Number(payload['reservedCashAfterFen']);
  const reservationBefore = payload['reservationBefore'] as V3Reservation | null;

  if (kind === 'ORDER_NO_FILL_TERMINATED') {
    const released = reservationBefore === null || reservationBefore === undefined
      ? 0
      : reservationBefore.remainingAmountFen;
    if (availableAfter !== availableBefore + released) {
      fail(
        book,
        'E3-VR-24',
        `the no-fill of the sequence ${sequence} moves ${availableAfter - availableBefore} fen instead of the released ${released}`,
      );
    }
    if (reservedAfter !== reservedBefore - released) {
      fail(
        book,
        'E3-VR-24',
        `the no-fill of the sequence ${sequence} releases ${reservedBefore - reservedAfter} fen out of the reserved pool instead of ${released}`,
      );
    }
    const reservationAfter = payload['reservationAfter'] as V3Reservation | null;
    if (reservationBefore !== null && reservationBefore !== undefined) {
      if (reservationAfter === null || reservationAfter === undefined) {
        fail(book, 'E3-VR-23', `the no-fill of the sequence ${sequence} releases no reservation`);
      } else {
        if (reservationAfter.remainingAmountFen !== 0 || reservationAfter.state !== 'RELEASED') {
          fail(
            book,
            'E3-VR-23',
            `the reservation ${reservationBefore.reservationId} is not released exactly once`,
          );
        }
      }
    } else if (reservationAfter !== null && reservationAfter !== undefined) {
      fail(book, 'E3-VR-23', `the no-fill of the sequence ${sequence} releases an absent reservation`);
    }
    return;
  }

  const fill = payload['fill'] as {
    qty: number;
    rawOpenFen: number;
    rawNotionalFen: number;
    costBps: number;
    costFen: number;
    cashDeltaFen: number;
    side: string;
  } | undefined;
  if (fill === undefined || fill === null) {
    // A declared fill commit without its fill member is a malformed payload: it FAILS
    // CLOSED and it never throws.
    fail(book, 'E3-VR-20', `the fill commit of the sequence ${sequence} carries no fill member`);
    return;
  }
  const notional = fill.rawNotionalFen;
  const cost = fill.costFen;
  if (fill.rawNotionalFen !== fill.rawOpenFen * fill.qty) {
    fail(book, 'E3-VR-24', `the fill of the sequence ${sequence} carries a wrong notional`);
  }
  if (fill.side === 'buy') {
    if (fill.cashDeltaFen !== -(notional + cost)) {
      fail(book, 'E3-VR-24', `the buy fill of the sequence ${sequence} carries a wrong cash delta`);
    }
    const reserved = reservationBefore === null || reservationBefore === undefined
      ? 0
      : reservationBefore.remainingAmountFen;
    const required = notional + cost;
    const reservedConsumed = Math.min(reserved, required);
    const availableConsumed = required - reservedConsumed;
    const expectedAvailable = availableBefore - availableConsumed + (reserved - reservedConsumed);
    if (availableAfter !== expectedAvailable) {
      fail(
        book,
        'E3-VR-24',
        `the buy fill of the sequence ${sequence} leaves ${availableAfter} available instead of ${expectedAvailable}`,
      );
    }
    if (reservedAfter !== reservedBefore - reserved) {
      fail(
        book,
        'E3-VR-24',
        `the buy fill of the sequence ${sequence} leaves ${reservedAfter} reserved instead of ${reservedBefore - reserved}`,
      );
    }
  } else {
    if (fill.cashDeltaFen !== notional - cost) {
      fail(book, 'E3-VR-24', `the sell fill of the sequence ${sequence} carries a wrong cash delta`);
    }
    if (availableAfter !== availableBefore + notional - cost) {
      fail(
        book,
        'E3-VR-24',
        `the sell fill of the sequence ${sequence} leaves ${availableAfter} available instead of ${availableBefore + notional - cost}`,
      );
    }
    if (reservedAfter !== reservedBefore) {
      fail(book, 'E3-VR-24', `the sell fill of the sequence ${sequence} changes the reserved pool`);
    }
  }

  // ---- the FIFO allocation identities ----------------------------------------------------------------
  const allocations = payload['allocations'] as readonly V3Allocation[];
  const lotsBefore = payload['lotsBefore'] as readonly V3Lot[];
  const lotsAfter = payload['lotsAfter'] as readonly V3Lot[];
  const before = lotsById(lotsBefore);
  const after = lotsById(lotsAfter);
  if (fill.side === 'sell' && lotsBefore.length !== lotsAfter.length) {
    fail(book, 'E3-VR-25', `the fill of the sequence ${sequence} changes the number of lots`);
  }
  if (fill.side === 'buy' && (lotsBefore.length !== 0 || lotsAfter.length !== 1)) {
    fail(book, 'E3-VR-25', `the buy fill of the sequence ${sequence} does not create exactly one lot`);
  }
  if (before.size !== lotsBefore.length || after.size !== lotsAfter.length) {
    fail(book, 'E3-VR-25', `the fill of the sequence ${sequence} repeats a lot`);
  }
  const sortedLotIds = lotsBefore.map((lot) => lot.lotId);
  const lotIdOrder = v3CanonicalJson(sortedLotIds) === v3CanonicalJson([...sortedLotIds].sort());
  const fifoOrder = v3CanonicalJson(
    [...lotsBefore]
      .sort((left, right) =>
        left.acquiredSessionIndex !== right.acquiredSessionIndex
          ? left.acquiredSessionIndex - right.acquiredSessionIndex
          : left.lotId < right.lotId
            ? -1
            : left.lotId > right.lotId
              ? 1
              : 0,
      )
      .map((lot) => lot.lotId),
  ) === v3CanonicalJson(sortedLotIds);
  if (!lotIdOrder && !fifoOrder) {
    fail(
      book,
      'E3-VR-29',
      `the affected lots of the sequence ${sequence} are not listed in a canonical order`,
    );
  }
  if (fill.side === 'sell') {
    let allocatedQty = 0;
    let remaining = fill.qty;
    const fifo = [...lotsBefore].sort((left, right) =>
      left.acquiredSessionIndex !== right.acquiredSessionIndex
        ? left.acquiredSessionIndex - right.acquiredSessionIndex
        : left.lotId < right.lotId
          ? -1
          : left.lotId > right.lotId
            ? 1
            : 0,
    );
    for (const lot of fifo) {
      const allocation = allocations.find((row) => row.lotId === lot.lotId);
      if (allocation === undefined) continue;
      const take = Math.min(lot.qty, lot.settledQty, remaining);
      if (allocation.qty !== take) {
        fail(
          book,
          'E3-VR-25',
          `the allocation of the lot ${lot.lotId} takes ${allocation.qty} instead of the FIFO quantity ${take}`,
        );
      }
      remaining -= take;
    }
    for (const allocation of allocations) {
      allocatedQty += allocation.qty;
      const lot = before.get(allocation.lotId);
      if (lot === undefined) {
        fail(book, 'E3-VR-25', `the allocation names the unknown lot ${allocation.lotId}`);
        continue;
      }
      if (allocation.qty > lot.qty || allocation.qty > lot.settledQty) {
        fail(
          book,
          'E3-VR-25',
          `the allocation of the lot ${lot.lotId} exceeds the positive settled quantity`,
        );
      }
      if (allocation.lotQtyAfter !== lot.qty - allocation.qty) {
        fail(book, 'E3-VR-25', `the after quantity of the lot ${lot.lotId} differs`);
      }
      if (allocation.lotBasisAfterFen !== lot.remainingRawBasisFen - allocation.rawBasisFen) {
        fail(book, 'E3-VR-25', `the after basis of the lot ${lot.lotId} differs`);
      }
      if (allocation.lotBuyCostAfterFen !== lot.allocatedBuyCostFen - allocation.buyCostFen) {
        fail(book, 'E3-VR-25', `the after buy cost of the lot ${lot.lotId} differs`);
      }
      const afterLot = after.get(allocation.lotId);
      if (afterLot !== undefined && afterLot.qty !== allocation.lotQtyAfter) {
        fail(book, 'E3-VR-25', `the after row of the lot ${lot.lotId} differs from its allocation`);
      }
    }
    if (allocatedQty !== fill.qty) {
      fail(
        book,
        'E3-VR-25',
        `the allocations of the sequence ${sequence} cover ${allocatedQty} instead of ${fill.qty}`,
      );
    }
  }

  // ---- the realized P&L identities ---------------------------------------------------------------------
  const allocatedBasis = allocations.reduce((total, row) => total + row.rawBasisFen, 0);
  const allocatedBuyCost = allocations.reduce((total, row) => total + row.buyCostFen, 0);
  const allocatedSellCost = allocations.reduce((total, row) => total + row.sellCostFen, 0);
  const allocatedRealized = allocations.reduce((total, row) => total + row.realizedPnlFen, 0);
  const totalRealized = notional - cost - allocatedBasis - allocatedBuyCost;
  if (fill.side === 'sell' && allocatedSellCost !== cost) {
    fail(
      book,
      'E3-VR-26',
      `the allocations of the sequence ${sequence} distribute ${allocatedSellCost} of sell cost instead of ${cost}`,
    );
  }
  if (fill.side === 'sell' && allocatedRealized !== totalRealized) {
    fail(
      book,
      'E3-VR-26',
      `the allocations of the sequence ${sequence} distribute ${allocatedRealized} of realized P&L instead of ${totalRealized}`,
    );
  }
  const cumulativeBefore = Number(payload['cumulativeCostBeforeFen']);
  const cumulativeAfter = Number(payload['cumulativeCostAfterFen']);
  if (cumulativeAfter !== cumulativeBefore + cost) {
    fail(book, 'E3-VR-26', `the cumulative cost of the sequence ${sequence} differs`);
  }
  const unassignedBefore = Number(payload['unassignedRealizedPnlBeforeFen']);
  const unassignedAfter = Number(payload['unassignedRealizedPnlAfterFen']);
  const unassignedRealized = allocations
    .filter((row) => row.owningChainId === null)
    .reduce((total, row) => total + row.realizedPnlFen, 0);
  if (fill.side === 'sell' && unassignedAfter !== unassignedBefore + unassignedRealized) {
    fail(
      book,
      'E3-VR-26',
      `the unassigned realized P&L of the sequence ${sequence} differs`,
    );
  }

  // ---- the owner, executing and unassigned split -----------------------------------------------------
  const chainsBefore = payload['chainsBefore'] as readonly V3Chain[];
  const chainsAfter = payload['chainsAfter'] as readonly V3Chain[];
  const beforeChains = new Map(chainsBefore.map((chain) => [chain.chainId, chain]));
  let ownerDelta = 0;
  let executionDelta = 0;
  for (const chain of chainsAfter) {
    const prior = beforeChains.get(chain.chainId);
    if (prior === undefined) {
      fail(book, 'E3-VR-27', `the chain ${chain.chainId} appears without a before row`);
      continue;
    }
    ownerDelta += chain.ownedRealizedPnlFen - prior.ownedRealizedPnlFen;
    executionDelta += chain.executionRealizedPnlFen - prior.executionRealizedPnlFen;
  }
  if (fill.side === 'sell') {
    const ownerRealized = allocations
      .filter((row) => row.owningChainId !== null)
      .reduce((total, row) => total + row.realizedPnlFen, 0);
    if (ownerDelta !== ownerRealized) {
      fail(
        book,
        'E3-VR-27',
        `the owning chains of the sequence ${sequence} credit ${ownerDelta} instead of ${ownerRealized}`,
      );
    }
    if (executionDelta !== 0 && executionDelta !== totalRealized) {
      fail(
        book,
        'E3-VR-27',
        `the execution column of the sequence ${sequence} credits ${executionDelta} instead of ${totalRealized}`,
      );
    }
    if (ownerDelta + unassignedRealized !== allocatedRealized) {
      fail(
        book,
        'E3-VR-27',
        `the account realized P&L of the sequence ${sequence} does not reconcile`,
      );
    }
  }
}

/**
 * Replay an observed journal of one fixture.
 *
 * The function NEVER trusts the observed journal: it derives its own expected rows and it
 * compares them with the declared ones.
 */
export function v3ReplayJournal(
  fixture: V3Fixture,
  events: readonly V3Event[],
  rationalCash: RationalCashContext,
): V3ReplayResult {
  const book: ReplayBook = {
    violations: new Map(),
    derived: [],
    observed: [],
    economicTraces: [],
    chainMembership: new Map(),
    fillIds: new Set(),
    expectedEventCount: 0,
    verifiedBoundaryCount: 0,
  };
  const work: V3Working = v3InitialWorking(fixture);
  const costBps = v3CostBps(fixture.costSliceId);
  const appliedActions = new Set<string>();
  const resolutionCounts = new Map<string, number>();
  const tierFlags = new Map<string, { tier1: boolean; tier2: boolean }>();
  let previousEventSha256 = '0'.repeat(64);
  let sessionIndex = -1;
  let sessionNavForRisk: number | null = null;
  let sessionRiskDecision: V3RiskDecision | null = null;
  let dueOrdersSnapshot: readonly string[] | null = null;
  let lastResolutionKey: string | null = null;
  let sessionPhaseRank = 0;
  let decisions: V41ExpectedDecisions | null = null;
  const observedDecisionOrders = new Set<string>();
  const observedDecisionChains = new Set<string>();
  const requiredActionCancellations = new Set<string>();
  const requiredStrategyCancellations = new Set<string>();
  const observedCancellations = new Set<string>();
  let cancellationPlanFrozen = false;

  const snapshotTierFlags = (symbol: string, policy: V3PositionPolicy): void => {
    tierFlags.set(symbol, {
      tier1: policy.profitTier1Taken,
      tier2: policy.profitTier2Taken,
    });
  };

  const checkTierFlags = (kind: string, sequence: number): void => {
    for (const [symbol, policy] of work.positionPolicies) {
      const before = tierFlags.get(symbol);
      if (before === undefined) {
        snapshotTierFlags(symbol, policy);
        continue;
      }
      if (before.tier1 === policy.profitTier1Taken && before.tier2 === policy.profitTier2Taken) {
        continue;
      }
      if (kind !== 'ORDER_FILL_COMMITTED') {
        fail(
          book,
          'E3-VR-18',
          `the tier flags of ${symbol} changed at the sequence ${sequence} of ${kind}`,
        );
      }
      snapshotTierFlags(symbol, policy);
    }
  };

  const checkConservation = (sequence: number): void => {
    let reserved = 0;
    for (const reservation of work.reservations.values()) {
      if (reservation.state !== 'ACTIVE') continue;
      reserved += reservation.remainingAmountFen;
    }
    if (reserved !== work.reservedCashFen) {
      fail(
        book,
        'E3-VR-31',
        `the reserved pool is ${work.reservedCashFen} instead of ${reserved} at the sequence ${sequence}`,
      );
    }
    let pending = 0;
    let receivable = 0;
    for (const row of work.receivables.values()) {
      if (row.state === 'PENDING_CREDIT') pending += row.netFen;
      if (row.state === 'RECEIVABLE') receivable += row.netFen;
    }
    if (pending !== work.pendingCashCreditFen) {
      fail(
        book,
        'E3-VR-31',
        `the pending credit is ${work.pendingCashCreditFen} instead of ${pending} at the sequence ${sequence}`,
      );
    }
    if (receivable !== work.receivablesFen) {
      fail(
        book,
        'E3-VR-31',
        `the receivable pool is ${work.receivablesFen} instead of ${receivable} at the sequence ${sequence}`,
      );
    }
    let liabilities = 0;
    for (const row of work.liabilities.values()) liabilities += row.amountFen;
    if (liabilities !== work.liabilitiesFen) {
      fail(
        book,
        'E3-VR-31',
        `the liability pool is ${work.liabilitiesFen} instead of ${liabilities} at the sequence ${sequence}`,
      );
    }
    if (work.availableCashFen < 0) {
      fail(book, 'E3-VR-32', `the available cash is ${work.availableCashFen} at the sequence ${sequence}`);
    }
    if (work.reservedCashFen < 0) {
      fail(book, 'E3-VR-32', `the reserved cash is ${work.reservedCashFen} at the sequence ${sequence}`);
    }
    for (const lot of work.lots.values()) {
      if (lot.qty < 0 || lot.settledQty < 0) {
        fail(book, 'E3-VR-32', `the lot ${lot.lotId} carries a negative quantity at the sequence ${sequence}`);
      }
      if (lot.settledQty > lot.qty) {
        fail(book, 'E3-VR-32', `the lot ${lot.lotId} settles more than it holds at the sequence ${sequence}`);
      }
      if (lot.remainingRawBasisFen < 0 || lot.allocatedBuyCostFen < 0) {
        fail(book, 'E3-VR-32', `the lot ${lot.lotId} carries a negative basis at the sequence ${sequence}`);
      }
    }
    for (const order of work.orders.values()) {
      if (order.filledQty < 0 || order.remainingQty < 0) {
        fail(book, 'E3-VR-32', `the order ${order.orderId} carries a negative quantity at the sequence ${sequence}`);
      }
      if (order.filledQty + order.remainingQty > order.requestedQty) {
        fail(book, 'E3-VR-33', `the order ${order.orderId} is over-filled at the sequence ${sequence}`);
      }
    }
  };

  const phaseRankOf = (kind: string, payload: Record<string, unknown>): number => {
    if (kind === 'ORDER_TERMINATED' && payload['reasonCode'] === 'COMPANY_ACTION_CANCELLED') {
      return 2;
    }
    return PHASE_RANK[kind] ?? 0;
  };

  for (const event of events) {
    const sequence = event.sequence;
    const payload = event.payload as Record<string, unknown>;

    // ---- the envelope ---------------------------------------------------------------------------
    if (sequence !== work.lastSequence + 1) {
      fail(book, 'E3-VR-01', `the sequence ${sequence} does not follow ${work.lastSequence}`);
    }
    if (event.previousEventSha256 !== previousEventSha256) {
      fail(
        book,
        'E3-VR-02',
        `the previous-event hash of the sequence ${sequence} is ${event.previousEventSha256} instead of ${previousEventSha256}`,
      );
    }
    const expectedEventId = deriveEventId(fixture.fixtureId, sequence, event.kind, payload);
    if (expectedEventId !== event.eventId) {
      fail(
        book,
        'E3-VR-03',
        `the event identifier of the sequence ${sequence} is ${event.eventId} instead of ${expectedEventId}`,
      );
    }
    const { eventSha256: _eventSha256, ...withoutHash } = event;
    const expectedEventSha256 = v3CanonicalDigest(withoutHash);
    if (expectedEventSha256 !== event.eventSha256) {
      fail(
        book,
        'E3-VR-04',
        `the event hash of the sequence ${sequence} is ${event.eventSha256} instead of ${expectedEventSha256}`,
      );
    }
    if (event.fixtureId !== fixture.fixtureId) {
      fail(book, 'E3-VR-05', `the event of the sequence ${sequence} belongs to ${event.fixtureId}`);
    }
    const payloadResult = v3ValidateEventPayload(event.kind, payload);
    if (!payloadResult.ok) {
      fail(
        book,
        'E3-VR-06',
        `the payload of the sequence ${sequence} of ${event.kind}: ${payloadResult.errors.slice(0, 2).join('; ')}`,
      );
    }

    // ---- the session boundary ---------------------------------------------------------------------
    if (event.sessionIndex !== sessionIndex) {
      sessionIndex = event.sessionIndex;
      sessionPhaseRank = 0;
      sessionNavForRisk = null;
      sessionRiskDecision = null;
      dueOrdersSnapshot = null;
      lastResolutionKey = null;
      decisions = null;
      observedDecisionOrders.clear();
      observedDecisionChains.clear();
      requiredActionCancellations.clear();
      requiredStrategyCancellations.clear();
      observedCancellations.clear();
      cancellationPlanFrozen = false;
    }

    // ---- the frozen session order -----------------------------------------------------------------
    const rank = phaseRankOf(event.kind, payload);
    if (rank < sessionPhaseRank) {
      fail(
        book,
        'E3-VR-35',
        `the event ${event.kind} of the sequence ${sequence} breaks the frozen session order`,
      );
    }
    sessionPhaseRank = rank;

    // The risk decision of the session is derived from the state that the session carries IN:
    // its prior-close NAV is the NAV before the executions of the session. The risk rows are
    // created at the same point, so the projected state carries them in both implementations.
    if (rank >= 5 && sessionNavForRisk === null) {
      sessionNavForRisk = v3NavFen(work).navFen;
      v3RiskRowOf(work, 'global');
      v3RiskRowOf(work, 'local');
    }

    const session = fixture.sessions.find((entry) => entry.sessionIndex === event.sessionIndex);
    if (rank >= 3 && session) {
      for (const action of session.companyActionFacts) {
        if (work.appliedActions.has(action.actionId)) continue;
        if (session.companyActionFacts.some(other => other.actionId === action.actionId && other.factSha256 !== action.factSha256)) continue;
        if (action.actionType !== 'CASH_DIVIDEND') {
          const numerator = action.shareFactorNumerator ?? 0, denominator = action.shareFactorDenominator ?? 0;
          if (numerator <= 0 || denominator <= 0 || [...work.lots.values()].some(lot => lot.symbol === action.symbol
              && (!Number.isSafeInteger(lot.qty * numerator / denominator)
                || !Number.isSafeInteger(lot.settledQty * numerator / denominator)))) continue;
        }
        fail(book, 'E3-VR-14', `session omitted required source action ${action.actionId}`);
      }
    }
    if (rank >= 5 && !cancellationPlanFrozen && session) {
      cancellationPlanFrozen = true;
      sessionRiskDecision = v3RiskDecision({ armId: fixture.armId, sessionIndex: event.sessionIndex,
        priorCloseNavFen: sessionNavForRisk ?? v3NavFen(work).navFen,
        global: v3RiskRowOf(work, 'global'), local: v3RiskRowOf(work, 'local'), depthProfileId: fixture.depthProfileId,
        durationPolicyId: fixture.durationPolicyId, regime: session.sessionFact.regime, breadth60Ppm: session.sessionFact.breadth60Ppm });
      if (sessionRiskDecision.depthExit || sessionRiskDecision.durationExit) {
        for (const order of work.orders.values()) if (!isTerminalState(order.state)) requiredStrategyCancellations.add(order.orderId);
      }
    }
    if (rank >= 7 && dueOrdersSnapshot === null) {
      dueOrdersSnapshot = [...work.orders.values()].filter(order => order.earliestSessionIndex === event.sessionIndex
        && !isTerminalState(order.state)).map(order => order.orderId).sort();
    }
    if (rank >= 9 && decisions === null && session && fixture.quantityRulesBySession) {
      const next = v3NextCanonicalIndex(fixture, event.sessionIndex);
      if (next === null) decisions = { orders: new Map(), chains: new Map() };
      else {
        const risk = sessionRiskDecision ?? v3RiskDecision({ armId: fixture.armId, sessionIndex: event.sessionIndex,
          priorCloseNavFen: sessionNavForRisk ?? v3NavFen(work).navFen,
          global: v3RiskRowOf(work, 'global'), local: v3RiskRowOf(work, 'local'), depthProfileId: fixture.depthProfileId,
          durationPolicyId: fixture.durationPolicyId, regime: session.sessionFact.regime, breadth60Ppm: session.sessionFact.breadth60Ppm });
        decisions = v41ExpectedDecisions({ work, fixture, session, next, risk, costBps });
      }
    }

    // ---- the dispatch -----------------------------------------------------------------------------
    switch (event.kind) {
      case 'ENGINE_INITIALIZED': {
        if (sequence !== 0) {
          fail(book, 'E3-VR-07', 'the genesis event is not at the sequence zero');
        }
        const initialization = fixture.initialization;
        const expectedDigest = v3StateDigest(v3ProjectState(v3InitialWorking(fixture)));
        if (payload['initializationSha256'] !== expectedDigest) {
          fail(
            book,
            'E3-VR-07',
            `the initialization digest is ${String(payload['initializationSha256'])} instead of ${expectedDigest}`,
          );
        }
        if (payload['initialCashFen'] !== initialization.initialCashFen) {
          fail(book, 'E3-VR-07', 'the genesis cash differs from the sealed initialization');
        }
        const rowComparisons: [string, unknown, readonly unknown[]][] = [
          ['orders', payload['orders'], initialization.orders],
          ['reservations', payload['reservations'], initialization.reservations],
          ['attemptResolutions', payload['attemptResolutions'], initialization.attemptResolutions],
          ['fills', payload['fills'], initialization.fills],
          ['lots', payload['lots'], initialization.lots],
          ['chains', payload['chains'], initialization.chains],
          ['receivables', payload['receivables'], initialization.receivables],
          ['liabilities', payload['liabilities'], initialization.liabilities],
          ['appliedActions', payload['appliedActions'], initialization.appliedActions],
          ['positionPolicies', payload['positionPolicies'], initialization.positionPolicies],
          ['riskStates', payload['riskStates'], initialization.riskStates],
        ];
        for (const [name, declared, expected] of rowComparisons) {
          if (v3CanonicalJson(declared) !== v3CanonicalJson(expected)) {
            fail(book, 'E3-VR-07', `the genesis ${name} differ from the sealed initialization`);
          }
        }
        for (const order of initialization.orders) work.orders.set(order.orderId, order);
        for (const reservation of initialization.reservations) {
          work.reservations.set(reservation.reservationId, reservation);
        }
        for (const resolution of initialization.attemptResolutions) {
          work.attemptResolutions.set(resolution.resolutionId, resolution);
        }
        for (const fill of initialization.fills) work.fills.set(fill.fillId, fill);
        for (const lot of initialization.lots) work.lots.set(lot.lotId, lot);
        for (const chain of initialization.chains) work.chains.set(chain.chainId, chain);
        for (const receivable of initialization.receivables) {
          work.receivables.set(receivable.receivableId, receivable);
        }
        for (const liability of initialization.liabilities) {
          work.liabilities.set(liability.liabilityId, liability);
        }
        for (const action of initialization.appliedActions) {
          work.appliedActions.set(action.actionId, action);
          appliedActions.add(action.actionId);
        }
        for (const policy of initialization.positionPolicies) {
          work.positionPolicies.set(policy.symbol, policy);
          snapshotTierFlags(policy.symbol, policy);
        }
        for (const risk of initialization.riskStates) {
          work.riskStates.set(`${risk.scopeId}|${risk.localOrGlobal}`, risk);
        }
        book.expectedEventCount += 1;
        break;
      }
      case 'MARKET_FACTS_BOUND': {
        if (session === undefined) {
          fail(book, 'E3-VR-08', `the session ${event.sessionIndex} is not in the fixture`);
          break;
        }
        if (payload['sessionFactSha256'] !== session.sessionFact.factSha256) {
          fail(book, 'E3-VR-08', `the session fact digest of the session ${session.sessionIndex} differs`);
        }
        const expectedBindings = session.symbolFacts.map((fact) => ({
          symbol: fact.symbol,
          factSha256: fact.factSha256,
        }));
        if (v3CanonicalJson(payload['symbolFactBindings']) !== v3CanonicalJson(expectedBindings)) {
          fail(book, 'E3-VR-08', 'the symbol fact bindings of the session differ');
        }
        const expectedMarks = session.symbolFacts.map((fact) => ({
          symbol: fact.symbol,
          rawCloseFen: fact.rawCloseFen,
        }));
        if (v3CanonicalJson(payload['rawMarksFen']) !== v3CanonicalJson(expectedMarks)) {
          fail(book, 'E3-VR-08', 'the raw marks of the session differ');
        }
        // A fact that becomes effective AFTER the close of its own session is a future
        // fact, and a future fact is invalid evidence.
        for (const fact of session.symbolFacts) {
          if (fact.effectiveAt > session.sessionCloseAt) {
            fail(
              book,
              'E3-VR-08',
              `the symbol fact ${fact.factId} of ${fact.symbol} is effective at ${fact.effectiveAt}, after the close of the session ${session.sessionIndex}`,
            );
          }
        }
        work.marketFacts.push({
          sessionIndex: session.sessionIndex,
          sessionFactSha256: session.sessionFact.factSha256,
          symbolFactBindings: expectedBindings,
          rawMarksFen: expectedMarks,
          qfqSignalBindings: session.symbolFacts.map((fact) => ({
            symbol: fact.symbol,
            factSha256: fact.factSha256,
            qfqCloseFen: fact.qfqCloseFen,
          })),
          navMarkFactIds: session.symbolFacts.map((fact) => fact.factId),
        });
        book.expectedEventCount += 1;
        break;
      }
      case 'CHAIN_CREATED': {
        const chain = payload['chain'] as V3Chain;
        if (decisions && v3CanonicalJson(decisions.chains.get(chain.chainId) ?? null) !== v3CanonicalJson(chain)) {
          fail(book, 'PHASE41-INTENT', `chain ${chain.chainId} differs from independently derived intent`);
        }
        observedDecisionChains.add(chain.chainId);
        if (work.chains.has(chain.chainId)) {
          fail(book, 'E3-VR-09', `the chain ${chain.chainId} already exists`);
        }
        checkChainGraph(work, chain, book);
        book.chainMembership.set(chain.chainId, [...chain.memberLotIds]);
        work.chains.set(chain.chainId, chain);
        book.expectedEventCount += 1;
        break;
      }
      case 'CHAIN_STATE_CHANGED': {
        const chain = work.chains.get(String(payload['chainId']));
        if (chain === undefined) {
          fail(book, 'E3-VR-09', `the chain ${String(payload['chainId'])} is unknown`);
          break;
        }
        if (chain.state !== payload['fromState']) {
          fail(
            book,
            'E3-VR-09',
            `the chain ${chain.chainId} is ${chain.state} instead of ${String(payload['fromState'])}`,
          );
        }
        if (payload['fromState'] === payload['toState']) {
          fail(book, 'E3-VR-09', `the chain ${chain.chainId} does not change its state`);
        }
        work.chains.set(chain.chainId, {
          ...chain,
          state: String(payload['toState']) as V3Chain['state'],
        });
        book.expectedEventCount += 1;
        break;
      }
      case 'ORDER_CREATED': {
        const order = payload['order'] as V3Order;
        if (decisions && v3CanonicalJson(decisions.orders.get(order.orderId) ?? null) !== v3CanonicalJson(order)) {
          fail(book, 'PHASE41-INTENT', `order ${order.orderId} differs from independently derived quantity/intent`);
        }
        observedDecisionOrders.add(order.orderId);
        if (work.orders.has(order.orderId)) {
          fail(book, 'E3-VR-11', `the order ${order.orderId} already exists`);
        }
        if (order.filledQty !== 0) {
          fail(book, 'E3-VR-11', `the order ${order.orderId} is created with a positive filled quantity`);
        }
        if (order.requestedQty !== order.remainingQty) {
          fail(book, 'E3-VR-11', `the order ${order.orderId} is created with a different remaining quantity`);
        }
        if (order.state !== 'INTENT') {
          fail(book, 'E3-VR-11', `the order ${order.orderId} is created in the state ${order.state}`);
        }
        if (order.chainId !== null && !work.chains.has(order.chainId)) {
          fail(book, 'E3-VR-11', `the order ${order.orderId} names the unknown chain ${order.chainId}`);
        }
        work.orders.set(order.orderId, order);
        book.expectedEventCount += 1;
        break;
      }
      case 'RESERVATION_CREATED': {
        const reservation = payload['reservation'] as V3Reservation;
        if (work.reservations.has(reservation.reservationId)) {
          fail(book, 'E3-VR-12', `the reservation ${reservation.reservationId} already exists`);
        }
        if (reservation.initialAmountFen !== reservation.remainingAmountFen) {
          fail(book, 'E3-VR-12', `the reservation ${reservation.reservationId} is not fully reserved`);
        }
        if (reservation.state !== 'ACTIVE') {
          fail(book, 'E3-VR-12', `the reservation ${reservation.reservationId} is created in the state ${reservation.state}`);
        }
        if (payload['availableCashDecreaseFen'] !== reservation.initialAmountFen) {
          fail(book, 'E3-VR-12', `the reservation ${reservation.reservationId} does not transfer its complete amount`);
        }
        const order = work.orders.get(reservation.orderId);
        if (order === undefined) {
          fail(book, 'E3-VR-12', `the reservation ${reservation.reservationId} names the unknown order ${reservation.orderId}`);
        } else {
          const price = order.orderType === 'LIMIT_RAW_OPEN_BUY' ? order.limitPriceFen
            : session?.symbolFacts.find(row => row.symbol === order.symbol)?.upperLimitFen;
          const expected = price === null || price === undefined ? null
            : price * order.requestedQty + v3CostFen(price * order.requestedQty, costBps);
          if (order.side !== 'buy' || expected !== reservation.initialAmountFen
              || reservation.reservationId !== v3ReservationId(fixture, order.orderId)) {
            fail(book, 'E3-VR-12', `reservation ${reservation.reservationId} differs from independently derived price/quantity/cost`);
          }
          work.orders.set(order.orderId, { ...order, state: 'RESERVED' });
        }
        work.reservations.set(reservation.reservationId, reservation);
        work.availableCashFen -= reservation.initialAmountFen;
        work.reservedCashFen += reservation.initialAmountFen;
        book.expectedEventCount += 1;
        break;
      }
      case 'ORDER_NO_FILL_TERMINATED':
      case 'ORDER_FILL_COMMITTED': {
        if (dueOrdersSnapshot === null) {
          dueOrdersSnapshot = [...work.orders.values()]
            .filter(
              (order) =>
                order.earliestSessionIndex === event.sessionIndex && !isTerminalState(order.state),
            )
            .map((order) => order.orderId)
            .sort();
        }
        const orderBefore = payload['orderBefore'] as V3Order;
        const order = work.orders.get(orderBefore.orderId);
        if (order === undefined) {
          fail(book, 'E3-VR-20', `the order ${orderBefore.orderId} is unknown`);
          break;
        }
        if (isTerminalState(order.state)) {
          fail(
            book,
            'E3-VR-28',
            `the order ${order.orderId} is ${order.state} and it may not be resolved again`,
          );
        }
        if (v3CanonicalJson(order) !== v3CanonicalJson(orderBefore)) {
          fail(
            book,
            'E3-VR-20',
            `the before row of the order ${order.orderId} differs from the current state`,
          );
        }
        const counts = resolutionCounts.get(order.orderId) ?? 0;
        resolutionCounts.set(order.orderId, counts + 1);
        if (counts > 0) {
          fail(book, 'E3-VR-19', `the order ${order.orderId} carries more than one resolution`);
        }
        if (!dueOrdersSnapshot.includes(order.orderId)) {
          fail(
            book,
            'E3-VR-19',
            `the order ${order.orderId} is not a due order of the session ${event.sessionIndex}`,
          );
        }
        // The due orders resolve in the frozen priority order and then in the order-id order.
        const resolutionKey = `${String(v3DecisionRank(order.reason)).padStart(3, '0')}|${order.orderId}`;
        if (lastResolutionKey !== null && resolutionKey < lastResolutionKey) {
          fail(
            book,
            'E3-VR-19',
            `the resolution of the order ${order.orderId} breaks the frozen priority order of the session ${event.sessionIndex}`,
          );
        }
        lastResolutionKey = resolutionKey;
        let outcome: V3DerivedOutcome | null = null;
        const economicBefore = economicStateOf(work);
        try {
          const fact =
            session === undefined
              ? undefined
              : session.symbolFacts.find((entry) => entry.symbol === order.symbol);
          const reservation = [...work.reservations.values()].find(
            (entry) => entry.orderId === order.orderId && entry.state === 'ACTIVE',
          );
          const proposal = v3DeriveProposal({
            quantityRule: fixture.quantityRulesBySession?.[event.sessionIndex]?.[order.symbol],
            side: order.side,
            orderType: order.orderType,
            limitPriceFen: order.limitPriceFen,
            remainingQty: order.remainingQty,
            rawOpenFen: fact?.rawOpenFen ?? null,
            maxFillQty: fact?.maxFillQty ?? null,
            isSuspended: fact === undefined ? null : fact.isSuspended,
            upperLimitFen: fact?.upperLimitFen ?? null,
            lowerLimitFen: fact?.lowerLimitFen ?? null,
            grade: fact?.grade ?? 'U',
            hasReservation: order.side === 'buy' ? reservation !== undefined : true,
          });
          outcome = v3DeriveOutcome({
            work,
            fixture,
            sessionIndex: event.sessionIndex,
            sequence,
            costBps,
            order,
            proposal,
          });
        } catch (error) {
          fail(
            book,
            'E3-VR-20',
            `the outcome of the order ${order.orderId} is not derivable: ${(error as Error).message}`,
          );
        }
        if (outcome !== null) {
          if (outcome.kind !== event.kind) {
            fail(
              book,
              'E3-VR-20',
              `the order ${order.orderId} declares ${event.kind} instead of the derived ${outcome.kind}`,
            );
          }
          const comparison = v3ComparePayload(outcome.payload, payload);
          if (!comparison.equal) {
            const checkId =
              event.kind === 'ORDER_NO_FILL_TERMINATED'
                ? 'E3-VR-20'
                : order.side === 'buy'
                  ? 'E3-VR-21'
                  : 'E3-VR-22';
            fail(book, checkId, comparison.differences.slice(0, 3).join('; '));
          }
          checkDeclaredIdentities(event.kind, payload, book, sequence);
          checkChainMembership(payload, book, sequence);
          book.derived.push({ sequence, kind: outcome.kind, payload: outcome.payload });
          outcome.apply(work);
          book.economicTraces.push({
            sequence,
            kind: outcome.kind,
            orderId: order.orderId,
            reasonCode: String(
              (outcome.payload.resolution as Record<string, unknown>)['reasonCode'],
            ),
            before: economicBefore,
            after: economicStateOf(work),
          });
        }
        book.observed.push({ sequence, kind: event.kind, payload });
        book.expectedEventCount += 1;
        break;
      }
      case 'ORDER_TERMINATED': {
        const order = work.orders.get(String(payload['orderId']));
        if (order === undefined) {
          fail(book, 'E3-VR-11', `the order ${String(payload['orderId'])} is unknown`);
          break;
        }
        const reason = payload['reasonCode'];
        if (!((reason === 'COMPANY_ACTION_CANCELLED' && requiredActionCancellations.has(order.orderId))
            || (reason === 'STRATEGY_EXIT_CANCELLED' && requiredStrategyCancellations.has(order.orderId)))) {
          fail(book, 'PHASE41-CANCELLATION', `cancellation of ${order.orderId} is not required by source action/risk`);
        }
        observedCancellations.add(order.orderId);
        if (isTerminalState(order.state)) {
          fail(
            book,
            'E3-VR-28',
            `the order ${order.orderId} is ${order.state} and it may not be terminated again`,
          );
        }
        if (order.state !== payload['fromState']) {
          fail(
            book,
            'E3-VR-11',
            `the order ${order.orderId} is ${order.state} instead of ${String(payload['fromState'])}`,
          );
        }
        if (payload['toState'] !== 'CANCELLED') {
          fail(book, 'E3-VR-11', `the order ${order.orderId} is terminated into ${String(payload['toState'])}`);
        }
        if (payload['expiredOrCancelledQty'] !== order.remainingQty) {
          fail(book, 'E3-VR-11', `the cancelled quantity of the order ${order.orderId} differs`);
        }
        const reservationId = payload['reservationId'];
        const released = Number(payload['reservationReleasedFen']);
        if (reservationId !== null && reservationId !== undefined) {
          const reservation = work.reservations.get(String(reservationId));
          if (reservation === undefined) {
            fail(book, 'E3-VR-23', `the reservation ${String(reservationId)} is unknown`);
          } else {
            if (reservation.state !== 'ACTIVE') {
              fail(book, 'E3-VR-23', `the reservation ${reservation.reservationId} is released more than once`);
            }
            if (reservation.remainingAmountFen !== released) {
              fail(
                book,
                'E3-VR-23',
                `the released amount of the reservation ${reservation.reservationId} is ${released} instead of ${reservation.remainingAmountFen}`,
              );
            }
            work.reservations.set(reservation.reservationId, {
              ...reservation,
              remainingAmountFen: 0,
              state: 'RELEASED',
            });
            work.reservedCashFen -= released;
            work.availableCashFen += released;
          }
        } else if (released !== 0) {
          fail(book, 'E3-VR-23', `a reservation of zero is released with ${released} fen`);
        }
        work.orders.set(order.orderId, { ...order, remainingQty: 0, state: 'CANCELLED' });
        book.expectedEventCount += 1;
        break;
      }
      case 'LOT_SETTLED': {
        const lot = work.lots.get(String(payload['lotId']));
        if (lot === undefined) {
          fail(book, 'E3-VR-13', `the lot ${String(payload['lotId'])} is unknown`);
          break;
        }
        if (payload['settledQtyBefore'] !== lot.settledQty) {
          fail(book, 'E3-VR-13', `the before quantity of the lot ${lot.lotId} differs`);
        }
        if (payload['settledQtyAfter'] !== lot.qty) {
          fail(book, 'E3-VR-13', `the lot ${lot.lotId} does not settle its complete quantity`);
        }
        const nextCanonical = v3NextCanonicalIndex(fixture, lot.acquiredSessionIndex);
        if (nextCanonical === null || lot.settlesAtSessionIndex !== nextCanonical) {
          fail(book, 'E3-VR-13', `the lot ${lot.lotId} does not settle at the next canonical session`);
        } else if (event.sessionIndex < nextCanonical) {
          fail(book, 'E3-VR-13', `the lot ${lot.lotId} settles early at the session ${event.sessionIndex}`);
        }
        work.lots.set(lot.lotId, { ...lot, settledQty: lot.qty });
        book.expectedEventCount += 1;
        break;
      }
      case 'COMPANY_ACTION_APPLIED': {
        const actionId = String(payload['actionId']);
        if (appliedActions.has(actionId)) {
          fail(book, 'E3-VR-33', `the action ${actionId} is applied more than once`);
        }
        appliedActions.add(actionId);
        const action = session?.companyActionFacts.find((entry) => entry.actionId === actionId);
        if (action === undefined) {
          fail(book, 'E3-VR-14', `the action ${actionId} is not in the sealed facts`);
          break;
        }
        for (const order of work.orders.values()) {
          if (order.symbol === action.symbol && order.chainId !== null && !isTerminalState(order.state)) {
            requiredActionCancellations.add(order.orderId);
          }
        }
        if (payload['factSha256'] !== action.factSha256) {
          fail(book, 'E3-VR-14', `the action ${actionId} binds a different fact digest`);
        }
        // Reconstruct every economic field from the source fact and BEFORE lots.
        // Never let a self-consistent event choose a pay date, lot set or basis.
        const entitledLotIds: string[] = [];
        const expectedTransforms: {
          lotId: string; qtyBefore: number; qtyAfter: number;
          settledQtyBefore: number; settledQtyAfter: number;
          basisBeforeFen: number; basisAfterFen: number;
          buyCostBeforeFen: number; buyCostAfterFen: number;
        }[] = [];
        let expectedReceivable: V3Receivable | null = null;
        const lots = [...work.lots.values()].sort((a, b) => a.lotId.localeCompare(b.lotId));
        if (action.actionType === 'CASH_DIVIDEND') {
          let entitledQty = 0;
          for (const lot of lots) {
            if (lot.symbol !== action.symbol || lot.settledQty <= 0) continue;
            entitledQty += lot.settledQty;
            entitledLotIds.push(lot.lotId);
          }
          const grossFen = rationalVerifierGrossFen(action, entitledQty, rationalCash);
          const taxFen = v3DividendTaxFen(grossFen);
          expectedReceivable = {
            receivableId: v3ReceivableId(fixture, actionId), actionId, symbol: action.symbol,
            grossFen, taxFen, netFen: grossFen - taxFen, state: 'RECEIVABLE',
            createdSessionIndex: event.sessionIndex,
            paySessionIndex: action.payDate === null ? null
              : fixture.sessions.find(row => row.sessionDate === action.payDate)?.sessionIndex ?? null,
            pendingSessionIndex: null, creditedSessionIndex: null,
          };
        } else {
          const numerator = action.shareFactorNumerator ?? 0;
          const denominator = action.shareFactorDenominator ?? 0;
          if (numerator <= 0 || denominator <= 0) {
            fail(book, 'E3-VR-14', `the action ${actionId} has no valid share factor`);
          }
          for (const lot of lots) {
            if (lot.symbol !== action.symbol) continue;
            const qtyAfter = lot.qty * numerator / denominator;
            const settledQtyAfter = lot.settledQty * numerator / denominator;
            if (!Number.isSafeInteger(qtyAfter) || !Number.isSafeInteger(settledQtyAfter)) {
              fail(book, 'E3-VR-14', `the action ${actionId} has a fractional lot transform`);
              continue;
            }
            entitledLotIds.push(lot.lotId);
            expectedTransforms.push({ lotId: lot.lotId, qtyBefore: lot.qty, qtyAfter,
              settledQtyBefore: lot.settledQty, settledQtyAfter,
              basisBeforeFen: lot.remainingRawBasisFen, basisAfterFen: lot.remainingRawBasisFen,
              buyCostBeforeFen: lot.allocatedBuyCostFen, buyCostAfterFen: lot.allocatedBuyCostFen });
          }
        }
        const expectedPayload = { actionId, factSha256: action.factSha256, symbol: action.symbol,
          actionType: action.actionType, entitledLotIds,
          shareFactorNumerator: action.actionType === 'CASH_DIVIDEND' ? null : action.shareFactorNumerator,
          shareFactorDenominator: action.actionType === 'CASH_DIVIDEND' ? null : action.shareFactorDenominator,
          dividendPerShareFen: action.actionType === 'CASH_DIVIDEND' ? action.dividendPerShareFen : null,
          lotTransforms: expectedTransforms, createdReceivable: expectedReceivable };
        if (v3CanonicalJson(payload) !== v3CanonicalJson(expectedPayload)) {
          fail(book, 'E3-VR-14', `the complete action/receivable/transform payload of ${actionId} differs from source facts`);
        }
        for (const transform of expectedTransforms) {
          const lot = work.lots.get(transform.lotId)!;
          work.lots.set(transform.lotId, { ...lot, qty: transform.qtyAfter,
            settledQty: transform.settledQtyAfter, remainingRawBasisFen: transform.basisAfterFen,
            allocatedBuyCostFen: transform.buyCostAfterFen });
        }
        if (expectedReceivable !== null) {
          work.receivables.set(expectedReceivable.receivableId, expectedReceivable);
          work.receivablesFen += expectedReceivable.netFen;
        }
        work.appliedActions.set(actionId, {
          actionId,
          factSha256: action.factSha256,
          symbol: action.symbol,
          actionType: action.actionType,
          effectiveSessionIndex: event.sessionIndex,
          appliedEventId: event.eventId,
        });
        book.expectedEventCount += 1;
        break;
      }
      case 'RECEIVABLE_TO_PENDING': {
        const receivable = work.receivables.get(String(payload['receivableId']));
        if (receivable === undefined) {
          fail(book, 'E3-VR-15', `the receivable ${String(payload['receivableId'])} is unknown`);
          break;
        }
        if (receivable.state !== 'RECEIVABLE') {
          fail(
            book,
            'E3-VR-15',
            `the receivable ${receivable.receivableId} is ${receivable.state} and it may not move to pending`,
          );
        }
        if (receivable.paySessionIndex !== event.sessionIndex) {
          fail(book, 'E3-VR-15', `the receivable ${receivable.receivableId} moves to pending before its pay date`);
        }
        if (payload['netFen'] !== receivable.netFen) {
          fail(book, 'E3-VR-15', `the net amount of the receivable ${receivable.receivableId} differs`);
        }
        work.receivables.set(receivable.receivableId, {
          ...receivable,
          state: 'PENDING_CREDIT',
          pendingSessionIndex: event.sessionIndex,
        });
        work.receivablesFen -= receivable.netFen;
        work.pendingCashCreditFen += receivable.netFen;
        book.expectedEventCount += 1;
        break;
      }
      case 'PENDING_CASH_CREDITED': {
        const receivable = work.receivables.get(String(payload['receivableId']));
        if (receivable === undefined) {
          fail(book, 'E3-VR-15', `the receivable ${String(payload['receivableId'])} is unknown`);
          break;
        }
        if (receivable.state !== 'PENDING_CREDIT') {
          fail(
            book,
            'E3-VR-15',
            `the receivable ${receivable.receivableId} is ${receivable.state} and it may not be credited`,
          );
        }
        if (session !== undefined && !session.isCanonicalSession) {
          fail(book, 'E3-VR-15', `the receivable ${receivable.receivableId} is credited outside a canonical session`);
        }
        if (payload['netFen'] !== receivable.netFen) {
          fail(book, 'E3-VR-15', `the net amount of the receivable ${receivable.receivableId} differs`);
        }
        work.receivables.set(receivable.receivableId, {
          ...receivable,
          state: 'CREDITED',
          creditedSessionIndex: event.sessionIndex,
        });
        work.pendingCashCreditFen -= receivable.netFen;
        work.availableCashFen += receivable.netFen;
        book.expectedEventCount += 1;
        break;
      }
      case 'POSITION_POLICY_CHANGED': {
        const symbol = String(payload['symbol']);
        const before = payload['before'] as V3PositionPolicy;
        const after = payload['after'] as V3PositionPolicy;
        const current = v3PolicyOf(work, symbol);
        if (v3CanonicalJson(current) !== v3CanonicalJson(before)) {
          fail(book, 'E3-VR-17', `the before row of the policy of ${symbol} differs`);
        }
        if (
          before.profitTier1Taken !== after.profitTier1Taken ||
          before.profitTier2Taken !== after.profitTier2Taken
        ) {
          fail(book, 'E3-VR-17', `the mark-only policy event of ${symbol} changes a tier flag`);
        }
        if (before.liquidationGeneration !== after.liquidationGeneration) {
          fail(book, 'E3-VR-17', `the mark-only policy event of ${symbol} changes the liquidation generation`);
        }
        const mark = session?.symbolFacts.find(row => row.symbol === symbol)?.rawCloseFen ?? null;
        const expected = { ...current,
          lastVerifiedRawCloseFen: mark === null ? current.lastVerifiedRawCloseFen : mark,
          signalPeakRawFen: mark === null ? current.signalPeakRawFen
            : current.signalPeakRawFen === null ? mark : Math.max(current.signalPeakRawFen, mark) };
        if (v3CanonicalJson(expected) !== v3CanonicalJson(after)) fail(book, 'E3-VR-17', `policy mark/peak of ${symbol} differs from the source`);
        work.positionPolicies.set(symbol, expected);
        snapshotTierFlags(symbol, expected);
        book.expectedEventCount += 1;
        break;
      }
      case 'RISK_STATE_CHANGED': {
        const scopeId = String(payload['scopeId']);
        const key = `${scopeId}|${String(payload['localOrGlobal'])}`;
        const current = work.riskStates.get(key);
        if (current === undefined) {
          fail(book, 'E3-VR-16', `the risk scope ${key} is unknown`);
          break;
        }
        if (v3CanonicalJson(current) !== v3CanonicalJson(payload['before'])) {
          fail(book, 'E3-VR-16', `the before row of the risk scope ${key} differs`);
        }
        if (sessionNavForRisk === null) sessionNavForRisk = v3NavFen(work).navFen;
        if (sessionRiskDecision === null) {
          sessionRiskDecision = v3RiskDecision({
            armId: fixture.armId,
            sessionIndex: event.sessionIndex,
            priorCloseNavFen: sessionNavForRisk,
            global: v3RiskRowOf(work, 'global'),
            local: v3RiskRowOf(work, 'local'),
            depthProfileId: fixture.depthProfileId,
            durationPolicyId: fixture.durationPolicyId,
            regime: session?.sessionFact.regime ?? 'riskOff',
            breadth60Ppm: session?.sessionFact.breadth60Ppm ?? null,
          });
        }
        const derived =
          scopeId === 'global' ? sessionRiskDecision.global : sessionRiskDecision.local;
        if (v3CanonicalJson(derived) !== v3CanonicalJson(payload['after'])) {
          fail(
            book,
            'E3-VR-16',
            `the after row of the risk scope ${key} differs from the independently derived row`,
          );
        }
        work.riskStates.set(key, derived);
        book.expectedEventCount += 1;
        break;
      }
      case 'SESSION_CLOSED': {
        for (const lot of work.lots.values()) {
          if (lot.settlesAtSessionIndex !== null && lot.settlesAtSessionIndex <= event.sessionIndex && lot.settledQty < lot.qty) {
            fail(book, 'E3-VR-13', `session omitted settlement of ${lot.lotId}`);
          }
        }
        for (const row of work.receivables.values()) {
          if (row.state === 'RECEIVABLE' && row.paySessionIndex === event.sessionIndex) {
            fail(book, 'E3-VR-15', `session omitted pay-date transition of ${row.receivableId}`);
          }
          if (session?.isCanonicalSession && row.state === 'PENDING_CREDIT'
              && row.pendingSessionIndex !== null && row.pendingSessionIndex < event.sessionIndex) {
            fail(book, 'E3-VR-15', `session omitted canonical-open credit of ${row.receivableId}`);
          }
        }

        if ([...requiredActionCancellations, ...requiredStrategyCancellations].some(id => !observedCancellations.has(id))) {
          fail(book, 'PHASE41-CANCELLATION', 'session omitted a required action/risk cancellation');
        }
        if (decisions && ([...decisions.orders.keys()].some(id => !observedDecisionOrders.has(id))
            || [...decisions.chains.keys()].some(id => !observedDecisionChains.has(id)))) {
          fail(book, 'PHASE41-INTENT', 'session omitted an independently required order or chain');
        }
        const prefix = v3JournalPrefixSha256(work.events, work.events.length - 1);
        if (payload['priorJournalPrefixSha256'] !== prefix) {
          fail(book, 'E3-VR-30', 'the prior journal prefix digest differs');
        }
        const preCloseDigest = v3StateDigest(v3ProjectState(work));
        if (payload['preCloseStateSha256'] !== preCloseDigest) {
          fail(book, 'E3-VR-30', 'the pre-close state digest differs');
        }
        const marked = v3MarkedValues(work);
        const navFen = v3NavFen(work).navFen;
        if (payload['navFen'] !== navFen) {
          fail(book, 'E3-VR-30', `the close NAV is ${String(payload['navFen'])} instead of ${navFen}`);
        }
        if (payload['markedCoreFen'] !== marked.coreFen) {
          fail(book, 'E3-VR-30', 'the marked core value of the close differs');
        }
        if (payload['markedTacticalFen'] !== marked.tacticalFen) {
          fail(book, 'E3-VR-30', 'the marked tactical value of the close differs');
        }
        if (payload['sessionIndex'] !== event.sessionIndex) {
          fail(book, 'E3-VR-30', 'the close carries a different session index');
        }
        work.sessionCloses.push({
          sessionIndex: event.sessionIndex,
          sessionDate: event.sessionDate,
          preCloseStateSha256: preCloseDigest,
          priorJournalPrefixSha256: prefix,
          navFen,
          markedCoreFen: marked.coreFen,
          markedTacticalFen: marked.tacticalFen,
          closedByEventId: event.eventId,
        });
        work.lastClosedSessionIndex = event.sessionIndex;
        book.verifiedBoundaryCount += 1;
        book.expectedEventCount += 1;
        break;
      }
      default: {
        fail(book, 'E3-VR-05', `the event kind ${event.kind} is not a frozen kind`);
        break;
      }
    }

    checkTierFlags(event.kind, sequence);
    checkConservation(sequence);

    work.lastSequence = sequence;
    work.lastEventSha256 = event.eventSha256;
    previousEventSha256 = event.eventSha256;
    work.events.push(event);
  }

  // ---- the per-session obligations ------------------------------------------------------------------
  for (const session of fixture.sessions) {
    const closes = work.sessionCloses.filter((row) => row.sessionIndex === session.sessionIndex);
    if (closes.length === 0) {
      fail(book, 'E3-VR-30', `the session ${session.sessionIndex} carries no close event`);
      continue;
    }
    if (closes.length > 1) {
      fail(book, 'E3-VR-30', `the session ${session.sessionIndex} carries more than one close event`);
    }
    const facts = work.marketFacts.filter((row) => row.sessionIndex === session.sessionIndex);
    if (facts.length !== 1) {
      fail(book, 'E3-VR-08', `the session ${session.sessionIndex} carries ${facts.length} market-fact bindings`);
    }
  }

  // Every due order carries exactly one terminal resolution.
  for (const [orderId, count] of resolutionCounts) {
    if (count !== 1) {
      fail(book, 'E3-VR-19', `the order ${orderId} carries ${count} resolutions`);
    }
    const order = work.orders.get(orderId);
    if (order !== undefined && !isTerminalState(order.state)) {
      fail(book, 'E3-VR-19', `the order ${orderId} is not terminal after its resolution`);
    }
  }

  // ---- the check list ------------------------------------------------------------------------------
  const checks: V3ReplayCheck[] = [];
  const add = (checkId: string, name: string): void => {
    const failures = book.violations.get(checkId) ?? [];
    checks.push({
      checkId,
      name,
      ok: failures.length === 0,
      detail:
        failures.length === 0
          ? 'the rule holds for every event of the journal'
          : failures.slice(0, 3).join(' | '),
    });
  };
  add('E3-VR-01', 'the event sequence is contiguous and starts at zero');
  add('E3-VR-02', 'the previous-event hash chain is exact');
  add('E3-VR-03', 'the event identifier is the frozen identity of the envelope');
  add('E3-VR-04', 'the event hash is the frozen identity of the envelope');
  add('E3-VR-05', 'every event kind is a frozen kind and belongs to the fixture');
  add('E3-VR-06', 'every event payload validates against its closed schema');
  add('E3-VR-07', 'the genesis event reconstructs the exact opening state');
  add('E3-VR-08', 'the market facts bind the exact session fact digest and the exact marks');
  add('E3-VR-09', 'the chain events mutate the chains only and the chain graph is exact');
  add('E3-VR-10', 'the chain membership is immutable');
  add('E3-VR-11', 'the order events mutate the orders only');
  add('E3-VR-12', 'the reservation creation transfers the available cash to the reserved pool exactly');
  add('E3-VR-13', 'the settlement rule of the T+1 boundary is exact');
  add('E3-VR-14', 'the company action applies once and transforms exactly the named lots');
  add('E3-VR-15', 'the receivable lifecycle is exact');
  add('E3-VR-16', 'the risk rows are exactly the independently derived rows');
  add('E3-VR-17', 'the mark-only position policy event preserves the tier flags');
  add('E3-VR-18', 'a tier flag changes only inside a committed fill');
  add('E3-VR-19', 'every due order carries exactly one terminal resolution');
  add('E3-VR-20', 'the derived no-fill termination equals the declared payload');
  add('E3-VR-21', 'the derived buy fill commit equals the declared payload');
  add('E3-VR-22', 'the derived sell fill commit equals the declared payload');
  add('E3-VR-23', 'the reservation is released exactly once');
  add('E3-VR-24', 'the cash identities are exact');
  add('E3-VR-25', 'the FIFO allocation identities are exact');
  add('E3-VR-26', 'the realized P&L identities are exact');
  add('E3-VR-27', 'the owner, executing and unassigned split is not double counted');
  add('E3-VR-28', 'the order terminal states never reopen');
  add('E3-VR-29', 'the affected lot rows are listed in the canonical lot-id order');
  add('E3-VR-30', 'the non-recursive close digests are exact');
  add('E3-VR-31', 'the conservation identity holds after every event');
  add('E3-VR-32', 'no negative cash, reservation, quantity or basis exists');
  add('E3-VR-33', 'no oversell and no duplicate fill, action or resolution exists');
  add('E3-VR-35', 'the frozen session event order is exact');
  add('PHASE41-INTENT', 'orders and chains equal independent pre-decision expectations including omissions');
  add('PHASE41-CANCELLATION', 'action/risk cancellations are source-derived and complete');
  for (const checkId of book.violations.keys()) {
    if (!checks.some(check => check.checkId === checkId)) add(checkId, 'additional replay invariant');
  }

  const failedCheckIds = checks.filter((check) => !check.ok).map((check) => check.checkId);
  return {
    ok: failedCheckIds.length === 0,
    checks,
    failedCheckIds,
    state: v3ProjectState(work),
    derivedResolutionEvents: book.derived,
    observedResolutionEvents: book.observed,
    resolutionEconomicTraces: book.economicTraces,
    expectedEventCount: book.expectedEventCount,
    observedEventCount: events.length,
    verifiedBoundaryCount: book.verifiedBoundaryCount,
  };
}

/** Check the graph rules of one chain row of contract 70 §9. */
function checkChainGraph(work: V3Working, chain: V3Chain, book: ReplayBook): void {
  const parent =
    chain.parentChainId === null ? undefined : work.chains.get(chain.parentChainId);
  if (chain.kind === 'parent_buy') {
    if (chain.parentChainId !== null) {
      fail(book, 'E3-VR-09', `the parent buy ${chain.chainId} names a parent`);
    }
    if (chain.owningChainId !== chain.chainId) {
      fail(book, 'E3-VR-09', `the parent buy ${chain.chainId} does not own itself`);
    }
    if (chain.generation < 0) {
      fail(book, 'E3-VR-09', `the parent buy ${chain.chainId} carries a negative generation`);
    }
  } else if (chain.kind === 'child_sell') {
    if (parent === undefined) {
      fail(book, 'E3-VR-09', `the child sell ${chain.chainId} names no existing parent`);
    } else if (parent.kind !== 'parent_buy' && parent.kind !== 'conditional_rebuy') {
      fail(book, 'E3-VR-09', `the parent of the child sell ${chain.chainId} is a ${parent.kind}`);
    } else if (parent.owningChainId !== chain.owningChainId) {
      fail(book, 'E3-VR-09', `the child sell ${chain.chainId} does not share the owning chain of its parent`);
    }
  } else if (parent === undefined) {
    fail(book, 'E3-VR-09', `the rebuy ${chain.chainId} names no existing parent`);
  } else if (parent.kind !== 'child_sell') {
    fail(book, 'E3-VR-09', `the parent of the rebuy ${chain.chainId} is a ${parent.kind}`);
  } else if (chain.generation !== parent.generation + 1) {
    fail(book, 'E3-VR-09', `the rebuy ${chain.chainId} does not increment the generation of its parent`);
  }
  const sorted = [...chain.memberLotIds].sort();
  if (v3CanonicalJson(sorted) !== v3CanonicalJson(chain.memberLotIds)) {
    fail(book, 'E3-VR-10', `the member lots of the chain ${chain.chainId} are not sorted`);
  }
  if (new Set(chain.memberLotIds).size !== chain.memberLotIds.length) {
    fail(book, 'E3-VR-10', `the member lots of the chain ${chain.chainId} carry a duplicate`);
  }
}

/** Check that the chain rows of a fill keep their immutable membership. */
function checkChainMembership(
  payload: Record<string, unknown>,
  book: ReplayBook,
  sequence: number,
): void {
  const chainsBefore = payload['chainsBefore'] as readonly V3Chain[] | undefined;
  const chainsAfter = payload['chainsAfter'] as readonly V3Chain[] | undefined;
  if (chainsBefore === undefined || chainsAfter === undefined) return;
  const before = new Map(chainsBefore.map((chain) => [chain.chainId, chain]));
  for (const chain of chainsAfter) {
    const prior = before.get(chain.chainId);
    if (prior === undefined) continue;
    if (v3CanonicalJson(prior.memberLotIds) !== v3CanonicalJson(chain.memberLotIds)) {
      fail(
        book,
        'E3-VR-10',
        `the chain ${chain.chainId} rewrites its membership at the sequence ${sequence}`,
      );
    }
  }
}

/** The digest of the derived and the observed resolution events. */
export { resolutionDigest };

// BEGIN PRIVATE RATIONAL CASH EXTENSION
export interface RationalCashRow {readonly actionId:string;readonly sourceActionSha256:string;readonly sourceAmountCny:string;readonly numeratorFen:string;readonly denominator:string;readonly factSha256:string;}
export type RationalCashContext=Readonly<Record<string,RationalCashRow>>;
export function rationalVerifierGrossFen(action:{actionId:string;factSha256:string;dividendPerShareFen:number|null},quantity:number,table:RationalCashContext):number {
  function demand(value:unknown,message:string):asserts value {if(!value)throw new Error('RATIONAL_VERIFIER_REFUSED:'+message);}
  const item=table[action.actionId];demand(item&&Object.keys(item).length===6,'schema_count');
  const fields=['sourceAmountCny','numeratorFen','denominator','actionId','sourceActionSha256','factSha256'];demand(fields.every(k=>Object.hasOwn(item,k)&&typeof (item as unknown as Record<string,unknown>)[k]==='string'),'schema_fields');
  demand(item.actionId===action.actionId&&item.factSha256===action.factSha256&&/^[a-f0-9]{64}$/.test(item.factSha256)&&/^[a-f0-9]{64}$/.test(item.sourceActionSha256),'identity');
  demand(/^(0|[1-9][0-9]*)$/.test(item.numeratorFen)&&/^[1-9][0-9]*$/.test(item.denominator)&&/^[0-9]+(?:\.[0-9]+)?$/.test(item.sourceAmountCny),'decimal');
  const parts=item.sourceAmountCny.split('.');const places=parts[1]?.length||0;let n=BigInt(parts.join(''))*100n;let d=10n**BigInt(places);
  let divisor=n,remaining=d;for(;remaining!==0n;){const next=divisor%remaining;divisor=remaining;remaining=next;}n=n/divisor;d=d/divisor;
  demand(n.toString()===item.numeratorFen&&d.toString()===item.denominator,'rational_source');
  demand(d===1n?(Number.isSafeInteger(Number(n))&&action.dividendPerShareFen===Number(n)):action.dividendPerShareFen===null,'legacy_value');
  demand(Number.isSafeInteger(quantity)&&quantity>=0,'quantity');const total=n*BigInt(quantity);let rounded=total/d;if((total%d)*2n>=d)rounded++;const result=Number(rounded);demand(Number.isSafeInteger(result)&&result>=0,'total_range');return result;
}
// END PRIVATE RATIONAL CASH EXTENSION
