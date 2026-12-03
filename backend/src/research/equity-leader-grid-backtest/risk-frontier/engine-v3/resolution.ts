/**
 * ELG-E3 — the atomic outcome union.
 *
 * A due order resolves ATOMICALLY into exactly one of the two closed outcomes:
 *
 *   - `ORDER_NO_FILL_TERMINATED`: the order expires, an active reservation is released
 *     exactly once, the execution chain may expire and a persistent liquidation generation
 *     may advance. No fill, lot, cost, realized P&L, tier, anchor or layer field changes.
 *   - `ORDER_FILL_COMMITTED`: the fill, the order terminal state, the reservation and cash,
 *     the affected lots and chains, the cost, the realized P&L and the tier transition
 *     commit together.
 *
 * Every after row is DERIVED from the prior state and the sealed facts. The declared after
 * rows are comparisons, never reducer input. A failed equation is invalid evidence and it is
 * never converted into a no-fill event.
 */

import {
  E3Allocation,
  E3Chain,
  E3Fill,
  E3Fixture,
  E3Lot,
  E3Order,
  E3OwningChainDelta,
  E3PositionPolicy,
  E3Reservation,
  E3Resolution,
} from '../shared-v3/types.js';
import {
  e3CostFen,
  e3DistributeInteger,
  e3RoundHalfUp,
} from './economics.js';
import {
  E3InvalidEvidenceError,
  E3Working,
  e3AllocationId,
  e3ChainId,
  e3FillId,
  e3LotId,
  e3NextCanonicalIndex,
  e3PolicyOf,
  e3ResolutionId,
} from './projector.js';

/** The plan of one atomic resolution: the payload and the single state transaction. */
export interface E3AtomicPlan {
  readonly kind: 'ORDER_NO_FILL_TERMINATED' | 'ORDER_FILL_COMMITTED';
  readonly payload: Record<string, unknown>;
  readonly apply: (work: E3Working) => void;
}

/** The input of one atomic resolution. */
export interface E3ResolveInput {
  readonly work: E3Working;
  readonly fixture: E3Fixture;
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly costBps: number;
  readonly order: E3Order;
  readonly proposedQty: number;
  readonly rawOpenFen: number | null;
  readonly maxFillQty: number | null;
  readonly proposalReasonCode: string;
}

/** The persistent liquidation reasons of the frozen order reasons. */
const LIQUIDATION_REASONS: readonly string[] = Object.freeze([
  'PORTFOLIO_DEPTH_EXIT',
  'PORTFOLIO_DURATION_EXIT',
]);

/** Is the order a persistent risk-liquidation order? */
export function e3IsPersistentLiquidation(reason: string): boolean {
  return LIQUIDATION_REASONS.includes(reason);
}

/** The active reservation of one order. */
function activeReservationOf(
  work: E3Working,
  orderId: string,
): E3Reservation | undefined {
  for (const reservation of work.reservations.values()) {
    if (reservation.orderId === orderId && reservation.state === 'ACTIVE') return reservation;
  }
  return undefined;
}

/** The execution chain of one order. */
function executionChainOf(work: E3Working, chainId: string | null): E3Chain | null {
  if (chainId === null) return null;
  return work.chains.get(chainId) ?? null;
}

/**
 * Resolve one due order atomically.
 *
 * The function derives the outcome, derives every after row and validates every equation.
 * It returns the plan; the caller applies the single transaction.
 */
export function e3ResolveOrder(input: E3ResolveInput): E3AtomicPlan {
  const { work, order } = input;
  const orderBefore = order;
  const reservationBefore = activeReservationOf(work, order.orderId) ?? null;
  const policyBefore = e3PolicyOf(work, order.symbol);
  const chainBefore = executionChainOf(work, order.chainId);
  const persistent = e3IsPersistentLiquidation(order.reason);
  const attemptNo = 1;
  const resolutionId = e3ResolutionId(
    input.fixture.fixtureId,
    order.orderId,
    attemptNo,
    input.sessionIndex,
  );

  const availableCashBeforeFen = work.availableCashFen;
  const reservedCashBeforeFen = work.reservedCashFen;
  const unassignedBeforeFen = work.unassignedRealizedPnlFen;
  const cumulativeCostBeforeFen = work.cumulativeCostFen;

  // ---- the zero proposal -----------------------------------------------------------------------
  if (input.proposedQty <= 0) {
    return noFillPlan({
      input,
      resolutionId,
      orderBefore,
      reservationBefore,
      chainBefore,
      policyBefore,
      persistent,
      reasonCode: input.proposalReasonCode === 'PROPOSAL_ACCEPTED' ? 'ZERO_PROPOSAL' : input.proposalReasonCode,
      availableCashBeforeFen,
      reservedCashBeforeFen,
      unassignedBeforeFen,
      cumulativeCostBeforeFen,
      fillId: null,
    });
  }

  // ---- the buy commit ---------------------------------------------------------------------------
  if (order.side === 'buy') {
    const p = input.rawOpenFen;
    if (p === null) {
      throw new E3InvalidEvidenceError('NO_MARKET', `the buy ${order.orderId} has no raw open`);
    }
    const q = input.proposedQty;
    if (q > orderBefore.remainingQty) {
      throw new E3InvalidEvidenceError(
        'PROPOSAL_EXCEEDS_REMAINING',
        `the proposal ${q} exceeds the remaining ${orderBefore.remainingQty} of ${order.orderId}`,
      );
    }
    const notionalFen = p * q;
    const costFen = e3CostFen(notionalFen, input.costBps);
    const requiredFen = notionalFen + costFen;
    const reservedAvailableFen = reservationBefore?.remainingAmountFen ?? 0;
    const reservedConsumedFen = Math.min(reservedAvailableFen, requiredFen);
    const availableConsumedFen = requiredFen - reservedConsumedFen;
    if (availableCashBeforeFen < availableConsumedFen) {
      return noFillPlan({
        input,
        resolutionId,
        orderBefore,
        reservationBefore,
        chainBefore,
        policyBefore,
        persistent,
        reasonCode: 'FUNDING_INSUFFICIENT',
        availableCashBeforeFen,
        reservedCashBeforeFen,
        unassignedBeforeFen,
        cumulativeCostBeforeFen,
        fillId: null,
      });
    }
    const reservationReleasedFen = reservedAvailableFen - reservedConsumedFen;
    const reservedCashAfterFen = reservedCashBeforeFen - reservedAvailableFen;
    const availableCashAfterFen =
      availableCashBeforeFen - availableConsumedFen + reservationReleasedFen;
    const lotId = e3LotId(input.fixture, order.orderId);
    const lot: E3Lot = {
      lotId,
      symbol: order.symbol,
      sleeve: order.sleeve,
      owningChainId: order.chainId,
      acquiredSessionIndex: input.sessionIndex,
      settlesAtSessionIndex: e3NextCanonicalIndex(input.fixture, input.sessionIndex),
      qty: q,
      settledQty: 0,
      remainingRawBasisFen: notionalFen,
      allocatedBuyCostFen: costFen,
      realizedPnlFen: 0,
    };
    const orderAfter: E3Order = {
      ...orderBefore,
      filledQty: orderBefore.filledQty + q,
      remainingQty: 0,
      state: q === orderBefore.remainingQty ? 'FILLED' : 'PARTIALLY_FILLED',
    };
    const expiredRemainderQty = orderBefore.remainingQty - q;
    const fillId = e3FillId(input.fixture, order.orderId, work.lastSequence + 1);
    const fill: E3Fill = {
      fillId,
      orderId: order.orderId,
      declaredChainId: order.chainId,
      symbol: order.symbol,
      sleeve: order.sleeve,
      side: 'buy',
      qty: q,
      rawOpenFen: p,
      rawNotionalFen: notionalFen,
      costBps: input.costBps,
      costFen,
      cashDeltaFen: -(notionalFen + costFen),
      allocationIds: [],
    };
    const resolution: E3Resolution = {
      resolutionId,
      orderId: order.orderId,
      attemptNo,
      sessionIndex: input.sessionIndex,
      kind: 'FILL_COMMITTED',
      proposedQty: q,
      rawOpenFen: p,
      maxFillQty: input.maxFillQty,
      reasonCode: 'PROPOSAL_ACCEPTED',
      fillId,
    };
    const reservationAfter: E3Reservation | null =
      reservationBefore === null
        ? null
        : { ...reservationBefore, remainingAmountFen: 0, state: 'RELEASED' };
    const chainAfter = e3ChainAfterBuy(
      work,
      chainBefore,
      fill,
      q === orderBefore.remainingQty,
    );
    const policyAfter: E3PositionPolicy = { ...policyBefore };

    return {
      kind: 'ORDER_FILL_COMMITTED',
      payload: {
        resolution,
        fill,
        orderBefore,
        orderAfter,
        expiredRemainderQty,
        reservationBefore,
        reservationAfter,
        availableCashBeforeFen,
        availableCashAfterFen,
        reservedCashBeforeFen,
        reservedCashAfterFen,
        lotsBefore: [],
        lotsAfter: [lot],
        allocations: [],
        chainsBefore: chainBefore === null ? [] : [chainBefore],
        chainsAfter: chainAfter === null ? [] : [chainAfter],
        unassignedRealizedPnlBeforeFen: unassignedBeforeFen,
        unassignedRealizedPnlAfterFen: unassignedBeforeFen,
        cumulativeCostBeforeFen,
        cumulativeCostAfterFen: cumulativeCostBeforeFen + costFen,
        positionPolicyBefore: policyBefore,
        positionPolicyAfter: policyAfter,
        persistentReissueRequired: false,
      },
      apply: (state: E3Working): void => {
        state.orders.set(orderAfter.orderId, orderAfter);
        if (reservationBefore !== null && reservationAfter !== null) {
          state.reservations.set(reservationAfter.reservationId, reservationAfter);
        }
        state.reservedCashFen = reservedCashAfterFen;
        state.availableCashFen = availableCashAfterFen;
        state.cumulativeCostFen = cumulativeCostBeforeFen + costFen;
        state.fills.set(fill.fillId, fill);
        state.lots.set(lot.lotId, lot);
        if (chainAfter !== null) state.chains.set(chainAfter.chainId, chainAfter);
        state.attemptResolutions.set(resolution.resolutionId, resolution);
        state.positionPolicies.set(policyAfter.symbol, policyAfter);
      },
    };
  }

  // ---- the sell commit --------------------------------------------------------------------------
  const p = input.rawOpenFen;
  if (p === null) {
    throw new E3InvalidEvidenceError('NO_MARKET', `the sell ${order.orderId} has no raw open`);
  }
  const q = input.proposedQty;
  if (q > orderBefore.remainingQty) {
    throw new E3InvalidEvidenceError(
      'PROPOSAL_EXCEEDS_REMAINING',
      `the proposal ${q} exceeds the remaining ${orderBefore.remainingQty} of ${order.orderId}`,
    );
  }
  const chain = chainBefore;
  const eligible = [...work.lots.values()]
    .filter((lot) => {
      if (lot.symbol !== order.symbol || lot.sleeve !== order.sleeve) return false;
      if (lot.qty <= 0 || lot.settledQty <= 0) return false;
      if (chain !== null) {
        if (!chain.memberLotIds.includes(lot.lotId)) return false;
        if (lot.owningChainId !== chain.owningChainId) return false;
      }
      return true;
    })
    .sort((left, right) =>
      left.acquiredSessionIndex !== right.acquiredSessionIndex
        ? left.acquiredSessionIndex - right.acquiredSessionIndex
        : left.lotId < right.lotId
          ? -1
          : left.lotId > right.lotId
            ? 1
            : 0,
    );
  let remaining = q;
  const consumed: { lot: E3Lot; take: number; basisFen: number; buyCostFen: number }[] = [];
  for (const lot of eligible) {
    if (remaining <= 0) break;
    const take = Math.min(lot.qty, lot.settledQty, remaining);
    if (take <= 0) continue;
    remaining -= take;
    const basisFen = lot.qty === 0 ? 0 : e3RoundHalfUp(lot.remainingRawBasisFen * take, lot.qty);
    const buyCostFen =
      lot.qty === 0 ? 0 : e3RoundHalfUp(lot.allocatedBuyCostFen * take, lot.qty);
    consumed.push({ lot, take, basisFen, buyCostFen });
  }
  if (remaining > 0) {
    return noFillPlan({
      input,
      resolutionId,
      orderBefore,
      reservationBefore,
      chainBefore,
      policyBefore,
      persistent,
      reasonCode: 'ALLOCATION_INSUFFICIENT',
      availableCashBeforeFen,
      reservedCashBeforeFen,
      unassignedBeforeFen,
      cumulativeCostBeforeFen,
      fillId: null,
    });
  }

  const notionalFen = p * q;
  const costFen = e3CostFen(notionalFen, input.costBps);
  const allocatedBasisFen = consumed.reduce((total, entry) => total + entry.basisFen, 0);
  const allocatedBuyCostFen = consumed.reduce((total, entry) => total + entry.buyCostFen, 0);
  const totalRealizedFen = notionalFen - costFen - allocatedBasisFen - allocatedBuyCostFen;
  const sellCostShares = e3DistributeInteger(
    costFen,
    consumed.map((entry) => ({ id: entry.lot.lotId, weight: entry.take })),
  );
  const realizedShares = e3DistributeInteger(
    totalRealizedFen,
    consumed.map((entry) => ({
      id: entry.lot.lotId,
      weight: entry.basisFen + entry.buyCostFen,
    })),
  );
  const fillKey = `${input.fixture.fixtureId}|${order.orderId}|${p}`;
  const allocations: E3Allocation[] = [];
  const ownerTotals = new Map<string, E3OwningChainDelta>();
  let unassignedDeltaFen = 0;
  for (let index = 0; index < consumed.length; index += 1) {
    const entry = consumed[index]!;
    const lot = entry.lot;
    const realizedFen = realizedShares.get(lot.lotId) ?? 0;
    const sellCostFen = sellCostShares.get(lot.lotId) ?? 0;
    const allocation: E3Allocation = {
      allocationId: e3AllocationId(fillKey, lot.lotId, index),
      lotId: lot.lotId,
      owningChainId: lot.owningChainId,
      qty: entry.take,
      rawBasisFen: entry.basisFen,
      buyCostFen: entry.buyCostFen,
      sellCostFen,
      realizedPnlFen: realizedFen,
      lotQtyAfter: lot.qty - entry.take,
      lotBasisAfterFen: lot.remainingRawBasisFen - entry.basisFen,
      lotBuyCostAfterFen: lot.allocatedBuyCostFen - entry.buyCostFen,
    };
    allocations.push(allocation);
    if (lot.owningChainId === null) {
      unassignedDeltaFen += realizedFen;
      continue;
    }
    const current = ownerTotals.get(lot.owningChainId);
    ownerTotals.set(lot.owningChainId, {
      owningChainId: lot.owningChainId,
      qty: (current?.qty ?? 0) + entry.take,
      basisFen: (current?.basisFen ?? 0) + entry.basisFen,
      buyCostFen: (current?.buyCostFen ?? 0) + entry.buyCostFen,
      sellCostFen: (current?.sellCostFen ?? 0) + sellCostFen,
      realizedPnlFen: (current?.realizedPnlFen ?? 0) + realizedFen,
    });
  }
  const owningChainDeltas = [...ownerTotals.values()].sort((left, right) =>
    left.owningChainId < right.owningChainId ? -1 : left.owningChainId > right.owningChainId ? 1 : 0,
  );
  // The affected lots are sorted by lot ID, as contract 92 §5.2 freezes.
  const consumedByLotId = [...consumed].sort((left, right) =>
    left.lot.lotId < right.lot.lotId ? -1 : left.lot.lotId > right.lot.lotId ? 1 : 0,
  );
  const lotsBefore = consumedByLotId.map((entry) => entry.lot);
  const lotsAfter = consumedByLotId.map((entry) => {
    const lot = entry.lot;
    const allocation = allocations.find((row) => row.lotId === lot.lotId)!;
    return {
      ...lot,
      qty: allocation.lotQtyAfter,
      settledQty: Math.max(0, lot.settledQty - allocation.qty),
      remainingRawBasisFen: allocation.lotBasisAfterFen,
      allocatedBuyCostFen: allocation.lotBuyCostAfterFen,
      realizedPnlFen: lot.realizedPnlFen + allocation.realizedPnlFen,
    } satisfies E3Lot;
  });
  const orderAfter: E3Order = {
    ...orderBefore,
    filledQty: orderBefore.filledQty + q,
    remainingQty: 0,
    state: q === orderBefore.remainingQty ? 'FILLED' : 'PARTIALLY_FILLED',
  };
  const expiredRemainderQty = orderBefore.remainingQty - q;
  const fillId = e3FillId(input.fixture, order.orderId, work.lastSequence + 1);
  const fill: E3Fill = {
    fillId,
    orderId: order.orderId,
    declaredChainId: order.chainId,
    symbol: order.symbol,
    sleeve: order.sleeve,
    side: 'sell',
    qty: q,
    rawOpenFen: p,
    rawNotionalFen: notionalFen,
    costBps: input.costBps,
    costFen,
    cashDeltaFen: notionalFen - costFen,
    allocationIds: allocations.map((row) => row.allocationId),
  };
  const resolution: E3Resolution = {
    resolutionId,
    orderId: order.orderId,
    attemptNo,
    sessionIndex: input.sessionIndex,
    kind: 'FILL_COMMITTED',
    proposedQty: q,
    rawOpenFen: p,
    maxFillQty: input.maxFillQty,
    reasonCode: 'PROPOSAL_ACCEPTED',
    fillId,
  };
  const availableCashAfterFen = availableCashBeforeFen + notionalFen - costFen;
  const reservedCashAfterFen = reservedCashBeforeFen;
  const unassignedAfterFen = unassignedBeforeFen + unassignedDeltaFen;
  const cumulativeCostAfterFen = cumulativeCostBeforeFen + costFen;

  // The affected chains: the executing chain and every affected owning chain, once each.
  const affectedChainIds = new Set<string>();
  if (chainBefore !== null) affectedChainIds.add(chainBefore.chainId);
  for (const delta of owningChainDeltas) affectedChainIds.add(delta.owningChainId);
  const chainsBefore = [...affectedChainIds]
    .map((chainId) => work.chains.get(chainId))
    .filter((row): row is E3Chain => row !== undefined)
    .sort((left, right) => (left.chainId < right.chainId ? -1 : left.chainId > right.chainId ? 1 : 0));
  const executingState = q === orderBefore.remainingQty ? ('FILLED' as const) : ('OPEN' as const);
  const chainsAfter = chainsBefore.map((row) => {
    const isExecuting = chainBefore !== null && chainBefore.chainId === row.chainId;
    const delta = ownerTotals.get(row.chainId);
    if (delta === undefined) {
      return isExecuting ? { ...row, state: executingState } : row;
    }
    const executionDelta = isExecuting ? totalRealizedFen : 0;
    return {
      ...row,
      state: isExecuting ? executingState : row.state,
      executionRealizedPnlFen: row.executionRealizedPnlFen + executionDelta,
      ownedRealizedPnlFen: row.ownedRealizedPnlFen + delta.realizedPnlFen,
    } satisfies E3Chain;
  });

  // The tier transition happens ONLY inside a committed tier fill.
  let policyAfter: E3PositionPolicy = { ...policyBefore };
  if (order.reason === 'PROFIT_TIER_1') {
    if (policyBefore.profitTier1Taken) {
      throw new E3InvalidEvidenceError(
        'IMPOSSIBLE_TIER_PRECONDITION',
        `the tier-1 order ${order.orderId} is illegal because tier1 is already taken`,
      );
    }
    policyAfter = { ...policyAfter, profitTier1Taken: true };
  }
  if (order.reason === 'PROFIT_TIER_2') {
    if (!policyBefore.profitTier1Taken || policyBefore.profitTier2Taken) {
      throw new E3InvalidEvidenceError(
        'IMPOSSIBLE_TIER_PRECONDITION',
        `the tier-2 order ${order.orderId} is illegal for the before state`,
      );
    }
    policyAfter = { ...policyAfter, profitTier2Taken: true };
  }
  const stillHeldQty = Math.max(0, orderBefore.requestedQty - q);
  const reissueRequired =
    persistent && (expiredRemainderQty > 0 || stillHeldQty > 0);
  if (persistent && reissueRequired) {
    policyAfter = {
      ...policyAfter,
      liquidationGeneration: policyBefore.liquidationGeneration + 1,
    };
  }

  return {
    kind: 'ORDER_FILL_COMMITTED',
    payload: {
      resolution,
      fill,
      orderBefore,
      orderAfter,
      expiredRemainderQty,
      reservationBefore,
      reservationAfter: null,
      availableCashBeforeFen,
      availableCashAfterFen,
      reservedCashBeforeFen,
      reservedCashAfterFen,
      lotsBefore,
      lotsAfter,
      allocations,
      chainsBefore,
      chainsAfter,
      unassignedRealizedPnlBeforeFen: unassignedBeforeFen,
      unassignedRealizedPnlAfterFen: unassignedAfterFen,
      cumulativeCostBeforeFen,
      cumulativeCostAfterFen,
      positionPolicyBefore: policyBefore,
      positionPolicyAfter: policyAfter,
      persistentReissueRequired: reissueRequired,
    },
    apply: (state: E3Working): void => {
      state.orders.set(orderAfter.orderId, orderAfter);
      state.reservedCashFen = reservedCashAfterFen;
      state.availableCashFen = availableCashAfterFen;
      state.cumulativeCostFen = cumulativeCostAfterFen;
      state.unassignedRealizedPnlFen = unassignedAfterFen;
      state.fills.set(fill.fillId, fill);
      for (const lot of lotsAfter) state.lots.set(lot.lotId, lot);
      for (const chain of chainsAfter) state.chains.set(chain.chainId, chain);
      state.attemptResolutions.set(resolution.resolutionId, resolution);
      state.positionPolicies.set(policyAfter.symbol, policyAfter);
    },
  };
}

/**
 * The chain row after a buy fill.
 *
 * Only a grid parent or a conditional rebuy updates its anchor: the anchor becomes the
 * chain's cumulative unrounded rational VWAP of its positive buy fills. Every other chain
 * is unchanged.
 */
function e3ChainAfterBuy(
  work: E3Working,
  chain: E3Chain | null,
  fill: E3Fill,
  fullyFilled: boolean,
): E3Chain | null {
  if (chain === null) return null;
  const state = fullyFilled ? ('FILLED' as const) : ('OPEN' as const);
  if (chain.kind !== 'parent_buy' && chain.kind !== 'conditional_rebuy') {
    return { ...chain, state };
  }
  let notionalFen = fill.rawNotionalFen;
  let qty = fill.qty;
  for (const candidate of work.fills.values()) {
    if (candidate.side !== 'buy') continue;
    const order = work.orders.get(candidate.orderId);
    if (order === undefined || order.chainId !== chain.chainId) continue;
    notionalFen += candidate.rawNotionalFen;
    qty += candidate.qty;
  }
  if (qty <= 0) return { ...chain, state };
  return { ...chain, state, anchorRawFen: e3RoundHalfUp(notionalFen, qty) };
}

/** The input of the no-fill plan. */
interface E3NoFillInput {
  readonly input: E3ResolveInput;
  readonly resolutionId: string;
  readonly orderBefore: E3Order;
  readonly reservationBefore: E3Reservation | null;
  readonly chainBefore: E3Chain | null;
  readonly policyBefore: E3PositionPolicy;
  readonly persistent: boolean;
  readonly reasonCode: string;
  readonly availableCashBeforeFen: number;
  readonly reservedCashBeforeFen: number;
  readonly unassignedBeforeFen: number;
  readonly cumulativeCostBeforeFen: number;
  readonly fillId: string | null;
}

/**
 * The closed no-fill termination.
 *
 * The order expires, the active reservation is released exactly once and its complete
 * remaining amount moves from the reserved pool to the available pool. No fill, lot, cost,
 * realized P&L, tier, anchor or layer field changes.
 */
function noFillPlan(fields: E3NoFillInput): E3AtomicPlan {
  const { input, orderBefore, reservationBefore, chainBefore, policyBefore } = fields;
  const reservedAvailableFen = reservationBefore?.remainingAmountFen ?? 0;
  const availableCashAfterFen = fields.availableCashBeforeFen + reservedAvailableFen;
  const reservedCashAfterFen = fields.reservedCashBeforeFen - reservedAvailableFen;
  const orderAfter: E3Order = {
    ...orderBefore,
    filledQty: orderBefore.filledQty,
    remainingQty: 0,
    state: 'EXPIRED',
  };
  const reservationAfter: E3Reservation | null =
    reservationBefore === null
      ? null
      : { ...reservationBefore, remainingAmountFen: 0, state: 'RELEASED' };
  const chainAfter: E3Chain | null =
    chainBefore === null ? null : { ...chainBefore, state: 'EXPIRED' };
  const policyAfter: E3PositionPolicy = fields.persistent
    ? { ...policyBefore, liquidationGeneration: policyBefore.liquidationGeneration + 1 }
    : { ...policyBefore };
  const resolution: E3Resolution = {
    resolutionId: fields.resolutionId,
    orderId: orderBefore.orderId,
    attemptNo: 1,
    sessionIndex: input.sessionIndex,
    kind: 'NO_FILL_TERMINATED',
    proposedQty: input.proposedQty,
    rawOpenFen: input.rawOpenFen,
    maxFillQty: input.maxFillQty,
    reasonCode: fields.reasonCode as E3Resolution['reasonCode'],
    fillId: null,
  };
  return {
    kind: 'ORDER_NO_FILL_TERMINATED',
    payload: {
      resolution,
      orderBefore,
      orderAfter,
      expiredOrCancelledQty: orderBefore.remainingQty,
      reservationBefore,
      reservationAfter,
      availableCashBeforeFen: fields.availableCashBeforeFen,
      availableCashAfterFen,
      reservedCashBeforeFen: fields.reservedCashBeforeFen,
      reservedCashAfterFen,
      executionChainBefore: chainBefore === null ? null : chainBefore,
      executionChainAfter: chainAfter === null ? null : chainAfter,
      positionPolicyBefore: policyBefore,
      positionPolicyAfter: policyAfter,
      persistentReissueRequired: fields.persistent,
    },
    apply: (state: E3Working): void => {
      state.orders.set(orderAfter.orderId, orderAfter);
      if (reservationBefore !== null && reservationAfter !== null) {
        state.reservations.set(reservationAfter.reservationId, reservationAfter);
      }
      state.reservedCashFen = reservedCashAfterFen;
      state.availableCashFen = availableCashAfterFen;
      if (chainAfter !== null) state.chains.set(chainAfter.chainId, chainAfter);
      state.attemptResolutions.set(resolution.resolutionId, resolution);
      state.positionPolicies.set(policyAfter.symbol, policyAfter);
    },
  };
}

/** The deterministic chain identifier helper used by the resolution layer. */
export { e3ChainId };

// ===========================================================================================
// The resolution matrix of contract 92 §7
// ===========================================================================================

/** One row of the resolution matrix. */
export interface E3ResolutionMatrixRow {
  readonly caseId: string;
  readonly orderClass: string;
  readonly proposalClass: string;
  readonly fundingClass: string;
  readonly allocationClass: string;
  readonly tier1Before: boolean;
  readonly tier2Before: boolean;
  readonly expectedMember: string;
  readonly expectedOrderState: string | null;
  readonly expectedTier1After: boolean;
  readonly expectedTier2After: boolean;
  readonly expectedReservationDeltaFen: number;
  readonly expectedCashDeltaKind: string;
  readonly persistentReissueRequired: boolean;
}

/** The seven frozen order classes of the resolution matrix. */
const E3_MATRIX_ORDER_CLASSES: readonly string[] = Object.freeze([
  'BUY_ORDINARY',
  'BUY_GRID',
  'SELL_ORDINARY',
  'SELL_GRID',
  'SELL_TIER1',
  'SELL_TIER2',
  'SELL_RISK_LIQUIDATION',
]);

/**
 * The exact 46-case resolution matrix of contract 92 §7.
 *
 * The matrix is a GENERATED contract artifact: the producer seals it and the verifier
 * regenerates it independently. A missing, an extra, a duplicate or a wrong member fails.
 *
 * The expected reservation delta is `-1` when the resolution releases the complete remaining
 * reservation amount out of the reserved pool and `0` when no reservation changes.
 */
export function e3BuildResolutionMatrix(): readonly E3ResolutionMatrixRow[] {
  const rows: E3ResolutionMatrixRow[] = [];
  let counter = 0;
  const push = (row: Omit<E3ResolutionMatrixRow, 'caseId'>): void => {
    counter += 1;
    rows.push({ caseId: `E3-RM-${String(counter).padStart(3, '0')}`, ...row });
  };
  for (const orderClass of E3_MATRIX_ORDER_CLASSES) {
    const isBuy = orderClass === 'BUY_ORDINARY' || orderClass === 'BUY_GRID';
    const isTier1 = orderClass === 'SELL_TIER1';
    const isTier2 = orderClass === 'SELL_TIER2';
    const isLiquidation = orderClass === 'SELL_RISK_LIQUIDATION';
    const tier1Before = isTier2;
    const tier2Before = false;
    // ---- the ZERO proposal ------------------------------------------------------------------
    push({
      orderClass,
      proposalClass: 'ZERO',
      fundingClass: isBuy ? 'NOT_APPLICABLE' : 'NOT_APPLICABLE',
      allocationClass: isBuy ? 'NOT_APPLICABLE' : 'NOT_APPLICABLE',
      tier1Before,
      tier2Before,
      expectedMember: 'ORDER_NO_FILL_TERMINATED',
      expectedOrderState: 'EXPIRED',
      expectedTier1After: tier1Before,
      expectedTier2After: tier2Before,
      expectedReservationDeltaFen: isBuy ? -1 : 0,
      expectedCashDeltaKind: isBuy
        ? 'RESERVATION_RELEASED_TO_AVAILABLE'
        : 'NO_CASH_DELTA',
      persistentReissueRequired: isLiquidation,
    });
    // ---- the positive proposals -------------------------------------------------------------
    for (const proposalClass of ['POSITIVE_PARTIAL', 'POSITIVE_FULL'] as const) {
      for (const sufficient of [true, false] as const) {
        const commits = sufficient;
        const fundingClass = isBuy
          ? sufficient
            ? 'FUNDING_SUFFICIENT'
            : 'FUNDING_INSUFFICIENT'
          : 'NOT_APPLICABLE';
        const allocationClass = isBuy
          ? 'NOT_APPLICABLE'
          : sufficient
            ? 'ALLOCATION_SUFFICIENT'
            : 'ALLOCATION_INSUFFICIENT';
        push({
          orderClass,
          proposalClass,
          fundingClass,
          allocationClass,
          tier1Before,
          tier2Before,
          expectedMember: commits ? 'ORDER_FILL_COMMITTED' : 'ORDER_NO_FILL_TERMINATED',
          expectedOrderState: commits
            ? proposalClass === 'POSITIVE_FULL'
              ? 'FILLED'
              : 'PARTIALLY_FILLED'
            : 'EXPIRED',
          expectedTier1After: commits && isTier1 ? true : tier1Before,
          expectedTier2After: commits && isTier2 ? true : tier2Before,
          expectedReservationDeltaFen: isBuy ? -1 : 0,
          expectedCashDeltaKind: commits
            ? isBuy
              ? 'AVAILABLE_CONSUMED'
              : 'CASH_RECEIVED'
            : isBuy
              ? 'RESERVATION_RELEASED_TO_AVAILABLE'
              : 'NO_CASH_DELTA',
          persistentReissueRequired: isLiquidation && !commits,
        });
      }
    }
  }
  // ---- the eleven invalid cases ---------------------------------------------------------------
  for (const orderClass of E3_MATRIX_ORDER_CLASSES) {
    const isTier1 = orderClass === 'SELL_TIER1';
    const isTier2 = orderClass === 'SELL_TIER2';
    push({
      orderClass,
      proposalClass: 'ZERO',
      fundingClass: 'NOT_APPLICABLE',
      allocationClass: 'NOT_APPLICABLE',
      tier1Before: isTier1 ? true : isTier2,
      tier2Before: false,
      expectedMember: 'INVALID_EVIDENCE',
      expectedOrderState: null,
      expectedTier1After: isTier1 ? true : false,
      expectedTier2After: false,
      expectedReservationDeltaFen: 0,
      expectedCashDeltaKind: 'NO_JOURNAL',
      persistentReissueRequired: false,
    });
  }
  push({
    orderClass: 'SELL_TIER1',
    proposalClass: 'ZERO',
    fundingClass: 'NOT_APPLICABLE',
    allocationClass: 'NOT_APPLICABLE',
    tier1Before: true,
    tier2Before: false,
    expectedMember: 'INVALID_EVIDENCE',
    expectedOrderState: null,
    expectedTier1After: true,
    expectedTier2After: false,
    expectedReservationDeltaFen: 0,
    expectedCashDeltaKind: 'NO_JOURNAL',
    persistentReissueRequired: false,
  });
  for (const [tier1Before, tier2Before] of [
    [false, false],
    [false, true],
    [true, true],
  ] as const) {
    push({
      orderClass: 'SELL_TIER2',
      proposalClass: 'ZERO',
      fundingClass: 'NOT_APPLICABLE',
      allocationClass: 'NOT_APPLICABLE',
      tier1Before,
      tier2Before,
      expectedMember: 'INVALID_EVIDENCE',
      expectedOrderState: null,
      expectedTier1After: tier1Before,
      expectedTier2After: tier2Before,
      expectedReservationDeltaFen: 0,
      expectedCashDeltaKind: 'NO_JOURNAL',
      persistentReissueRequired: false,
    });
  }
  return rows;
}
