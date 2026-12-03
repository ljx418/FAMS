/** PHASE41 independent replay fork. Origin verifier-v3/resolution.ts SHA256 613e2ec6442fb2d798b168b52a5c01a969975213df43614c2f4af8788d67f049.
 * Delta: local path relocation and explicitly dated quantity/tick context only.
 * Original accepted verifier bytes remain unchanged. */
/**
 * ELG-E3 — the VERIFIER's own derivation of the atomic outcome.
 *
 * For one due order the verifier derives the expected outcome from the sealed facts and
 * from its OWN prior state:
 *
 *   - the MARKET PROPOSAL: a non-economic quantity that applies the order's remaining
 *     quantity, the market max-fill and the price and limit facts. It never claims ledger
 *     sellability and it never claims chain allocation;
 *   - the FUNDING CHECK of a buy: the reservation split and the sufficiency of the
 *     available cash;
 *   - the FIFO ALLOCATION CHECK of a sell: the eligible lots, the immutable member
 *     restriction of a child order and the covered quantity;
 *   - the derived BEFORE and AFTER rows of BOTH closed outcomes, exactly as the payload
 *     field lists of contract 92 §5.1 and §5.2 require.
 *
 * The producer's declared after rows are COMPARED with the derived rows. They are never
 * reducer input: the transaction below applies the DERIVED rows only.
 */

import {
  v3CostFen,
  v3DistributeInteger,
  v3FloorToLot,
  v3RoundHalfUp,
} from './economics.js';
import type {
  V3Allocation,
  V3Chain,
  V3Fill,
  V3Fixture,
  V3Lot,
  V3Order,
  V3OwningChainDelta,
  V3PositionPolicy,
  V3ReasonCode,
  V3Reservation,
  V3Resolution,
} from './types.js';
import {
  V3Working,
  v3AllocationId,
  v3CanonicalJson,
  v3FillId,
  v3LotId,
  v3NextCanonicalIndex,
  v3PolicyOf,
  v3ResolutionId,
} from './projector.js';

/** The persistent liquidation reasons of the frozen order reasons. */
const PERSISTENT_LIQUIDATION_REASONS: readonly string[] = Object.freeze([
  'PORTFOLIO_DEPTH_EXIT',
  'PORTFOLIO_DURATION_EXIT',
]);

/** Is the order a persistent risk-liquidation order? */
export function v3IsPersistentLiquidation(reason: string): boolean {
  return PERSISTENT_LIQUIDATION_REASONS.includes(reason);
}

/** The market proposal of one due order. */
export interface V3Proposal {
  readonly proposedQty: number;
  readonly rawOpenFen: number | null;
  readonly maxFillQty: number | null;
  readonly reasonCode: V3ReasonCode;
}

/**
 * Derive the market proposal of one due order.
 *
 * The proposal is NON-ECONOMIC. It applies the remaining quantity, the market max-fill and
 * the price and limit facts of contract 36 §7.4 and it never claims the T+1 sellability or
 * the chain allocation of the ledger: those are validated by the commit.
 *
 * A buy quantity is floored to a whole lot; a final sell may use a permitted odd lot.
 */
export function v3DeriveProposal(input: {
  readonly quantityRule?: import('./types.js').V3QuantityRule;
  readonly side: 'buy' | 'sell';
  readonly orderType: string;
  readonly limitPriceFen: number | null;
  readonly remainingQty: number;
  readonly rawOpenFen: number | null;
  readonly maxFillQty: number | null;
  readonly isSuspended: boolean | null;
  readonly upperLimitFen: number | null;
  readonly lowerLimitFen: number | null;
  readonly grade: string;
  readonly hasReservation: boolean;
}): V3Proposal {
  const blocked = (reasonCode: V3ReasonCode): V3Proposal => ({
    proposedQty: 0,
    rawOpenFen: input.rawOpenFen,
    maxFillQty: input.maxFillQty,
    reasonCode,
  });
  if (input.grade === 'U') return blocked('UNKNOWN_FACT');
  if (input.isSuspended === null) return blocked('UNKNOWN_FACT');
  if (input.isSuspended === true) return blocked('SUSPENDED');
  if (input.rawOpenFen === null) return blocked('NO_MARKET');
  if (input.maxFillQty === null) return blocked('UNKNOWN_FACT');
  if (input.maxFillQty === 0) return blocked('NO_LIQUIDITY');
  if (input.side === 'buy') {
    if (!input.hasReservation) return blocked('NO_RESERVATION');
    if (input.upperLimitFen === null) return blocked('PRICE_LIMIT_UNKNOWN');
    if (input.rawOpenFen >= input.upperLimitFen) return blocked('LIMIT_UP');
    if (input.orderType === 'LIMIT_RAW_OPEN_BUY') {
      if (input.limitPriceFen === null) return blocked('UNKNOWN_FACT');
      if (input.rawOpenFen > input.limitPriceFen) return blocked('ABOVE_LIMIT');
    }
  } else {
    if (input.lowerLimitFen === null) return blocked('PRICE_LIMIT_UNKNOWN');
    if (input.rawOpenFen <= input.lowerLimitFen) return blocked('LIMIT_DOWN');
    if (input.orderType === 'LIMIT_RAW_OPEN_SELL') {
      if (input.limitPriceFen === null) return blocked('UNKNOWN_FACT');
      if (input.rawOpenFen < input.limitPriceFen) return blocked('BELOW_LIMIT');
    }
  }
  const wanted = Math.min(input.remainingQty, input.maxFillQty);
  if (wanted <= 0) return blocked('ZERO_PROPOSAL');
  const rule = input.quantityRule;
  if (rule !== undefined && (input.rawOpenFen % rule.tickSizeFen !== 0
      || (input.limitPriceFen !== null && input.limitPriceFen % rule.tickSizeFen !== 0)
      || rule.priceLimitMode !== 'HAS_PRICE_LIMIT')) {
    throw new Error('PHASE41 independent execution rule/price mismatch');
  }
  const proposedQty = input.side === 'buy'
    ? (rule === undefined ? v3FloorToLot(wanted)
      : wanted < rule.minBuyQty ? 0 : rule.minBuyQty + Math.floor((wanted - rule.minBuyQty) / rule.buyQtyStep) * rule.buyQtyStep)
    : (rule === undefined ? wanted : wanted < rule.minSellQty ? 0
      : rule.oddLotSellPolicy === 'SELL_ODD_LOT_IN_FULL' && wanted % rule.sellQtyStep !== 0
        ? wanted : Math.floor(wanted / rule.sellQtyStep) * rule.sellQtyStep);
  if (proposedQty <= 0) return blocked('ZERO_PROPOSAL');
  return {
    proposedQty,
    rawOpenFen: input.rawOpenFen,
    maxFillQty: input.maxFillQty,
    reasonCode: 'PROPOSAL_ACCEPTED',
  };
}

/** The input of one derived atomic outcome. */
export interface V3OutcomeInput {
  readonly work: V3Working;
  readonly fixture: V3Fixture;
  readonly sessionIndex: number;
  /** the sequence of the resolution event; the fill identifier binds it */
  readonly sequence: number;
  readonly costBps: number;
  readonly order: V3Order;
  readonly proposal: V3Proposal;
}

/** The derived atomic outcome of one due order. */
export interface V3DerivedOutcome {
  readonly kind: 'ORDER_NO_FILL_TERMINATED' | 'ORDER_FILL_COMMITTED';
  /** the DERIVED payload; it is compared with the producer's declared payload */
  readonly payload: Record<string, unknown>;
  /** the single transaction that applies the DERIVED rows to the verifier's own state */
  readonly apply: (work: V3Working) => void;
}

/** The active reservation of one order. */
function activeReservationOf(
  work: V3Working,
  orderId: string,
): V3Reservation | undefined {
  for (const reservation of work.reservations.values()) {
    if (reservation.orderId === orderId && reservation.state === 'ACTIVE') return reservation;
  }
  return undefined;
}

/** The execution chain of one order. */
function executionChainOf(work: V3Working, chainId: string | null): V3Chain | null {
  if (chainId === null) return null;
  return work.chains.get(chainId) ?? null;
}

/** The eligible lots of one sell, in the FIFO order of contract 92 §6.3. */
export function v3EligibleLots(
  work: V3Working,
  order: V3Order,
  chain: V3Chain | null,
): V3Lot[] {
  return [...work.lots.values()]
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
}

/**
 * Derive the expected atomic outcome of one due order.
 *
 * The function never reads a producer-supplied after value. It returns the DERIVED payload
 * and the single transaction that applies the derived rows.
 */
export function v3DeriveOutcome(input: V3OutcomeInput): V3DerivedOutcome {
  const { work, order, proposal } = input;
  const orderBefore = order;
  const reservationBefore = activeReservationOf(work, order.orderId) ?? null;
  const policyBefore = v3PolicyOf(work, order.symbol);
  const chainBefore = executionChainOf(work, order.chainId);
  const persistent = v3IsPersistentLiquidation(order.reason);
  const attemptNo = 1;
  const resolutionId = v3ResolutionId(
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
  if (proposal.proposedQty <= 0) {
    const reasonCode: V3ReasonCode =
      proposal.reasonCode === 'PROPOSAL_ACCEPTED' ? 'ZERO_PROPOSAL' : proposal.reasonCode;
    return deriveNoFill({
      input,
      resolutionId,
      orderBefore,
      reservationBefore,
      chainBefore,
      policyBefore,
      persistent,
      reasonCode,
      availableCashBeforeFen,
      reservedCashBeforeFen,
    });
  }

  // ---- the buy commit ---------------------------------------------------------------------------
  if (order.side === 'buy') {
    const price = proposal.rawOpenFen;
    if (price === null) {
      throw new Error(`the buy ${order.orderId} has no raw open: the proposal is not derivable`);
    }
    const qty = proposal.proposedQty;
    if (qty > orderBefore.remainingQty) {
      throw new Error(
        `the proposal ${qty} exceeds the remaining ${orderBefore.remainingQty} of ${order.orderId}`,
      );
    }
    const notionalFen = price * qty;
    const costFen = v3CostFen(notionalFen, input.costBps);
    const requiredFen = notionalFen + costFen;
    const reservedAvailableFen = reservationBefore?.remainingAmountFen ?? 0;
    const reservedConsumedFen = Math.min(reservedAvailableFen, requiredFen);
    const availableConsumedFen = requiredFen - reservedConsumedFen;
    if (availableCashBeforeFen < availableConsumedFen) {
      return deriveNoFill({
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
      });
    }
    const reservationReleasedFen = reservedAvailableFen - reservedConsumedFen;
    const reservedCashAfterFen = reservedCashBeforeFen - reservedAvailableFen;
    const availableCashAfterFen =
      availableCashBeforeFen - availableConsumedFen + reservationReleasedFen;
    const lot: V3Lot = {
      lotId: v3LotId(input.fixture, order.orderId),
      symbol: order.symbol,
      sleeve: order.sleeve,
      owningChainId: order.chainId,
      acquiredSessionIndex: input.sessionIndex,
      settlesAtSessionIndex: v3NextCanonicalIndex(input.fixture, input.sessionIndex),
      qty,
      settledQty: 0,
      remainingRawBasisFen: notionalFen,
      allocatedBuyCostFen: costFen,
      realizedPnlFen: 0,
    };
    const orderAfter: V3Order = {
      ...orderBefore,
      filledQty: orderBefore.filledQty + qty,
      remainingQty: 0,
      state: qty === orderBefore.remainingQty ? 'FILLED' : 'PARTIALLY_FILLED',
    };
    const expiredRemainderQty = orderBefore.remainingQty - qty;
    const fillId = v3FillId(input.fixture, order.orderId, input.sequence);
    const fill: V3Fill = {
      fillId,
      orderId: order.orderId,
      declaredChainId: order.chainId,
      symbol: order.symbol,
      sleeve: order.sleeve,
      side: 'buy',
      qty,
      rawOpenFen: price,
      rawNotionalFen: notionalFen,
      costBps: input.costBps,
      costFen,
      cashDeltaFen: -(notionalFen + costFen),
      allocationIds: [],
    };
    const resolution: V3Resolution = {
      resolutionId,
      orderId: order.orderId,
      attemptNo,
      sessionIndex: input.sessionIndex,
      kind: 'FILL_COMMITTED',
      proposedQty: qty,
      rawOpenFen: price,
      maxFillQty: proposal.maxFillQty,
      reasonCode: 'PROPOSAL_ACCEPTED',
      fillId,
    };
    const reservationAfter: V3Reservation | null =
      reservationBefore === null
        ? null
        : { ...reservationBefore, remainingAmountFen: 0, state: 'RELEASED' };
    const chainAfter = deriveChainAfterBuy(work, chainBefore, fill, qty === orderBefore.remainingQty);
    const policyAfter: V3PositionPolicy = { ...policyBefore };
    const payload: Record<string, unknown> = {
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
    };
    return {
      kind: 'ORDER_FILL_COMMITTED',
      payload,
      apply: (state: V3Working): void => {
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
  const price = proposal.rawOpenFen;
  if (price === null) {
    throw new Error(`the sell ${order.orderId} has no raw open: the proposal is not derivable`);
  }
  const qty = proposal.proposedQty;
  if (qty > orderBefore.remainingQty) {
    throw new Error(
      `the proposal ${qty} exceeds the remaining ${orderBefore.remainingQty} of ${order.orderId}`,
    );
  }
  const chain = chainBefore;
  const eligible = v3EligibleLots(work, order, chain);
  let remaining = qty;
  const consumed: {
    lot: V3Lot;
    take: number;
    basisFen: number;
    buyCostFen: number;
  }[] = [];
  for (const lot of eligible) {
    if (remaining <= 0) break;
    const take = Math.min(lot.qty, lot.settledQty, remaining);
    if (take <= 0) continue;
    remaining -= take;
    // A whole-lot consumption takes the complete remaining basis and buy cost; a partial
    // consumption takes the rounded half-up share of the pool.
    const basisFen = lot.qty === 0 ? 0 : v3RoundHalfUp(lot.remainingRawBasisFen * take, lot.qty);
    const buyCostFen =
      lot.qty === 0 ? 0 : v3RoundHalfUp(lot.allocatedBuyCostFen * take, lot.qty);
    consumed.push({ lot, take, basisFen, buyCostFen });
  }
  if (remaining > 0) {
    return deriveNoFill({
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
    });
  }

  const notionalFen = price * qty;
  const costFen = v3CostFen(notionalFen, input.costBps);
  const allocatedBasisFen = consumed.reduce((total, entry) => total + entry.basisFen, 0);
  const allocatedBuyCostFen = consumed.reduce((total, entry) => total + entry.buyCostFen, 0);
  const totalRealizedFen = notionalFen - costFen - allocatedBasisFen - allocatedBuyCostFen;
  // The sell cost is distributed by the allocation QUANTITY; the realized P&L is distributed
  // by the weight `rawBasisFen + buyCostFen`. Both use the integer largest remainder and the
  // lexical lot identifier as the tie-break.
  const sellCostShares = v3DistributeInteger(
    costFen,
    consumed.map((entry) => ({ id: entry.lot.lotId, weight: entry.take })),
  );
  const realizedShares = v3DistributeInteger(
    totalRealizedFen,
    consumed.map((entry) => ({ id: entry.lot.lotId, weight: entry.basisFen + entry.buyCostFen })),
  );
  const fillKey = `${input.fixture.fixtureId}|${order.orderId}|${price}`;
  const allocations: V3Allocation[] = [];
  const ownerTotals = new Map<string, V3OwningChainDelta>();
  let unassignedDeltaFen = 0;
  for (let index = 0; index < consumed.length; index += 1) {
    const entry = consumed[index]!;
    const lot = entry.lot;
    const realizedFen = realizedShares.get(lot.lotId) ?? 0;
    const sellCostFen = sellCostShares.get(lot.lotId) ?? 0;
    const allocation: V3Allocation = {
      allocationId: v3AllocationId(fillKey, lot.lotId, index),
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
  const owningChainDeltas: readonly V3OwningChainDelta[] = [...ownerTotals.values()].sort(
    (left, right) =>
      left.owningChainId < right.owningChainId ? -1 : left.owningChainId > right.owningChainId ? 1 : 0,
  );
  const lotsBefore = consumed.map((entry) => entry.lot);
  const lotsAfter = consumed.map((entry) => {
    const lot = entry.lot;
    const allocation = allocations.find((row) => row.lotId === lot.lotId)!;
    return {
      ...lot,
      qty: allocation.lotQtyAfter,
      settledQty: Math.max(0, lot.settledQty - allocation.qty),
      remainingRawBasisFen: allocation.lotBasisAfterFen,
      allocatedBuyCostFen: allocation.lotBuyCostAfterFen,
      realizedPnlFen: lot.realizedPnlFen + allocation.realizedPnlFen,
    } satisfies V3Lot;
  });
  const orderAfter: V3Order = {
    ...orderBefore,
    filledQty: orderBefore.filledQty + qty,
    remainingQty: 0,
    state: qty === orderBefore.remainingQty ? 'FILLED' : 'PARTIALLY_FILLED',
  };
  const expiredRemainderQty = orderBefore.remainingQty - qty;
  const fillId = v3FillId(input.fixture, order.orderId, input.sequence);
  const fill: V3Fill = {
    fillId,
    orderId: order.orderId,
    declaredChainId: order.chainId,
    symbol: order.symbol,
    sleeve: order.sleeve,
    side: 'sell',
    qty,
    rawOpenFen: price,
    rawNotionalFen: notionalFen,
    costBps: input.costBps,
    costFen,
    cashDeltaFen: notionalFen - costFen,
    allocationIds: allocations.map((row) => row.allocationId),
  };
  const resolution: V3Resolution = {
    resolutionId,
    orderId: order.orderId,
    attemptNo,
    sessionIndex: input.sessionIndex,
    kind: 'FILL_COMMITTED',
    proposedQty: qty,
    rawOpenFen: price,
    maxFillQty: proposal.maxFillQty,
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
    .filter((row): row is V3Chain => row !== undefined)
    .sort((left, right) => (left.chainId < right.chainId ? -1 : left.chainId > right.chainId ? 1 : 0));
  const executingState = qty === orderBefore.remainingQty ? ('FILLED' as const) : ('OPEN' as const);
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
    } satisfies V3Chain;
  });

  // The tier transition happens ONLY inside a committed tier fill.
  let policyAfter: V3PositionPolicy = { ...policyBefore };
  if (order.reason === 'PROFIT_TIER_1') {
    if (policyBefore.profitTier1Taken) {
      throw new Error(
        `the tier-1 order ${order.orderId} is illegal because tier1 is already taken`,
      );
    }
    policyAfter = { ...policyAfter, profitTier1Taken: true };
  }
  if (order.reason === 'PROFIT_TIER_2') {
    if (!policyBefore.profitTier1Taken || policyBefore.profitTier2Taken) {
      throw new Error(`the tier-2 order ${order.orderId} is illegal for the before state`);
    }
    policyAfter = { ...policyAfter, profitTier2Taken: true };
  }
  const stillHeldQty = Math.max(0, orderBefore.requestedQty - qty);
  const reissueRequired = persistent && (expiredRemainderQty > 0 || stillHeldQty > 0);
  if (persistent && reissueRequired) {
    policyAfter = {
      ...policyAfter,
      liquidationGeneration: policyBefore.liquidationGeneration + 1,
    };
  }

  const payload: Record<string, unknown> = {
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
  };
  return {
    kind: 'ORDER_FILL_COMMITTED',
    payload,
    apply: (state: V3Working): void => {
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

/** The input of one derived no-fill termination. */
interface V3NoFillInput {
  readonly input: V3OutcomeInput;
  readonly resolutionId: string;
  readonly orderBefore: V3Order;
  readonly reservationBefore: V3Reservation | null;
  readonly chainBefore: V3Chain | null;
  readonly policyBefore: V3PositionPolicy;
  readonly persistent: boolean;
  readonly reasonCode: V3ReasonCode;
  readonly availableCashBeforeFen: number;
  readonly reservedCashBeforeFen: number;
}

/**
 * The derived closed no-fill termination.
 *
 * The order expires, the active reservation is released exactly once and its complete
 * remaining amount moves from the reserved pool to the available pool. No fill, lot, cost,
 * realized P&L, tier, anchor or layer field changes.
 */
function deriveNoFill(fields: V3NoFillInput): V3DerivedOutcome {
  const { input, orderBefore, reservationBefore, chainBefore, policyBefore } = fields;
  const reservedAvailableFen = reservationBefore?.remainingAmountFen ?? 0;
  const availableCashAfterFen = fields.availableCashBeforeFen + reservedAvailableFen;
  const reservedCashAfterFen = fields.reservedCashBeforeFen - reservedAvailableFen;
  const orderAfter: V3Order = {
    ...orderBefore,
    filledQty: orderBefore.filledQty,
    remainingQty: 0,
    state: 'EXPIRED',
  };
  const reservationAfter: V3Reservation | null =
    reservationBefore === null
      ? null
      : { ...reservationBefore, remainingAmountFen: 0, state: 'RELEASED' };
  const chainAfter: V3Chain | null =
    chainBefore === null ? null : { ...chainBefore, state: 'EXPIRED' };
  const policyAfter: V3PositionPolicy = fields.persistent
    ? { ...policyBefore, liquidationGeneration: policyBefore.liquidationGeneration + 1 }
    : { ...policyBefore };
  const resolution: V3Resolution = {
    resolutionId: fields.resolutionId,
    orderId: orderBefore.orderId,
    attemptNo: 1,
    sessionIndex: input.sessionIndex,
    kind: 'NO_FILL_TERMINATED',
    proposedQty: input.proposal.proposedQty,
    rawOpenFen: input.proposal.rawOpenFen,
    maxFillQty: input.proposal.maxFillQty,
    reasonCode: fields.reasonCode,
    fillId: null,
  };
  const payload: Record<string, unknown> = {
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
    executionChainBefore: chainBefore,
    executionChainAfter: chainAfter,
    positionPolicyBefore: policyBefore,
    positionPolicyAfter: policyAfter,
    persistentReissueRequired: fields.persistent,
  };
  return {
    kind: 'ORDER_NO_FILL_TERMINATED',
    payload,
    apply: (state: V3Working): void => {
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

/**
 * The chain row after a buy fill.
 *
 * Only a grid parent or a conditional rebuy updates its anchor: the anchor becomes the
 * chain's cumulative rational VWAP of its positive buy fills. Every other chain is
 * unchanged. The occupied level of the executing chain is FILLED when the order is fully
 * filled and OPEN otherwise.
 */
function deriveChainAfterBuy(
  work: V3Working,
  chain: V3Chain | null,
  fill: V3Fill,
  fullyFilled: boolean,
): V3Chain | null {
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
  return { ...chain, state, anchorRawFen: v3RoundHalfUp(notionalFen, qty) };
}

/** The result of a payload comparison. */
export interface V3PayloadComparison {
  readonly equal: boolean;
  readonly differences: readonly string[];
}

/** The rows whose order is not part of the payload identity. */
const ORDER_INSENSITIVE_ROWS: readonly string[] = Object.freeze([
  'lotsBefore',
  'lotsAfter',
]);

/**
 * Compare the DERIVED payload with the producer's DECLARED payload.
 *
 * Every scalar field must be EXACTLY equal. The affected lot rows are compared by their lot
 * identifier, because the canonical order of the affected lots is checked separately.
 */
export function v3ComparePayload(
  derived: Record<string, unknown>,
  declared: unknown,
): V3PayloadComparison {
  const differences: string[] = [];
  if (typeof declared !== 'object' || declared === null || Array.isArray(declared)) {
    return { equal: false, differences: ['the declared payload is not an object'] };
  }
  const observed = declared as Record<string, unknown>;
  const derivedKeys = Object.keys(derived).sort();
  const observedKeys = Object.keys(observed).sort();
  for (const key of derivedKeys) {
    if (!observedKeys.includes(key)) differences.push(`the declared payload misses ${key}`);
  }
  for (const key of observedKeys) {
    if (!derivedKeys.includes(key)) differences.push(`the declared payload carries the unknown ${key}`);
  }
  for (const key of derivedKeys) {
    if (!observedKeys.includes(key)) continue;
    const left = derived[key];
    const right = observed[key];
    if (ORDER_INSENSITIVE_ROWS.includes(key) && Array.isArray(left) && Array.isArray(right)) {
      differences.push(...compareRowsById(key, left, right));
      continue;
    }
    if (v3CanonicalJson(left) !== v3CanonicalJson(right)) {
      differences.push(
        `the field ${key} is ${v3CanonicalJson(right)} instead of ${v3CanonicalJson(left)}`,
      );
    }
  }
  return { equal: differences.length === 0, differences };
}

/** Compare two row arrays by their primary identifier. */
function compareRowsById(
  key: string,
  derived: readonly unknown[],
  observed: readonly unknown[],
): string[] {
  const differences: string[] = [];
  const idOf = (row: unknown): string => {
    if (typeof row !== 'object' || row === null) return '';
    const record = row as Record<string, unknown>;
    return String(record['lotId'] ?? record['chainId'] ?? record['allocationId'] ?? '');
  };
  const derivedMap = new Map(derived.map((row) => [idOf(row), row]));
  const observedMap = new Map(observed.map((row) => [idOf(row), row]));
  for (const [id, row] of derivedMap) {
    if (!observedMap.has(id)) {
      differences.push(`the declared ${key} misses the row ${id}`);
      continue;
    }
    if (v3CanonicalJson(row) !== v3CanonicalJson(observedMap.get(id))) {
      differences.push(
        `the declared ${key} row ${id} is ${v3CanonicalJson(observedMap.get(id))} instead of ${v3CanonicalJson(row)}`,
      );
    }
  }
  for (const id of observedMap.keys()) {
    if (!derivedMap.has(id)) differences.push(`the declared ${key} carries the extra row ${id}`);
  }
  return differences;
}
