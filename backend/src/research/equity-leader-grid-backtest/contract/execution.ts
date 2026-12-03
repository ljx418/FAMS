/**
 * ELG-BTUX-E0 — the frozen execution semantics and the order-chain schema.
 *
 * Everything here is inherited from the FROZEN campaign contract, the FROZEN grid
 * preregistration (D3/D4) and the ACCEPTED ARC-1 execution policy lock. Nothing is a new
 * parameter choice and nothing is an economic result.
 *
 * The order chain is APPEND-ONLY. A chain is created, reserved, submitted and then reaches
 * exactly one terminal state. A cash reservation is created BEFORE an active buy order may
 * compete for cash, and a fill, a cancel and an expiry release it deterministically.
 */

import { canonicalDigest } from './canonical.js';

/** The frozen execution semantics. */
export interface ElgExecutionContract {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly account: {
    readonly initialCapitalCny: number;
    readonly initialPositions: readonly string[];
    readonly sleeveModel: 'core_and_tactical_share_one_cash_account_and_one_symbol_position';
    readonly financingAllowed: false;
    readonly depositsOrWithdrawalsAllowed: false;
  };
  readonly pricePolicy: {
    readonly signalPrice: 'qfq';
    readonly executionPrice: 'raw';
    readonly mixingAllowed: false;
    readonly carriedForwardValueMayBeExecuted: false;
    readonly statement: string;
  };
  readonly timing: {
    readonly signalFactsAvailableBy: 't-1';
    readonly executionAttemptAt: 'next_eligible_raw_open';
    readonly sameBarBuyAndSellAllowed: false;
    readonly twoFillsFromOneUnknownDailyPathAllowed: false;
    readonly anchorUpdatesOnlyAfterRealFill: true;
  };
  readonly grid: {
    readonly coreWeight: number;
    readonly tacticalWeight: number;
    readonly maxOccupiedLevels: number;
    readonly levelTargetFraction: number;
    readonly d3: { readonly atrPeriod: number; readonly atrMultiplier: number };
    readonly d4: { readonly atrPeriod: number; readonly atrMultiplier: number };
    readonly budgetGate: string;
    readonly riskPriority: string;
    readonly averagingDownRule: string;
  };
  readonly constraints: {
    readonly wholeLotRequired: true;
    readonly hardcodedLotSizeAllowed: false;
    readonly tPlus1SellabilityRequired: true;
    readonly sameDaySellAllowed: false;
    readonly cashMayGoNegative: false;
    readonly oversellAllowed: false;
    readonly unknownFactBehaviour: 'fail_closed_and_stay_in_the_denominator';
  };
  readonly costs: {
    readonly source: 'EXECUTION_POLICY_LOCK.json (research assumption)';
    readonly brokerCommissionRate: number;
    readonly minimumCommissionCny: number;
    readonly stampDutyDirection: 'sell_only';
    readonly stampDutySource: 'fee-versions.json';
    readonly additionalOneWayImpactBp: Readonly<Record<string, number>>;
    readonly scenarioImpactBp: Readonly<Record<string, number>>;
    readonly costDeductionRule: string;
    readonly grade: 'research_assumption';
  };
  readonly orderChain: {
    readonly lifecycle: readonly string[];
    readonly reservationRule: string;
    readonly releaseRules: readonly string[];
    readonly appendOnly: true;
    readonly chainIdRule: string;
    readonly states: readonly string[];
  };
  readonly permissions: Readonly<Record<string, boolean>>;
  readonly declaration: string;
}

/** The order-chain lifecycle states, in the only order they may occur. */
export const ELG_ORDER_CHAIN_STATES = Object.freeze([
  'intent',
  'reserved',
  'submitted',
  'filled',
  'cancelled',
  'expired',
  'blocked',
] as const);

/**
 * The grid levels.
 *
 * The frozen contract allows at most THREE occupied levels, so the level index is 0, 1 or 2.
 * The same convention is used by the runtime validation and by every frozen schema.
 */
export const ELG_GRID_LEVELS = Object.freeze([0, 1, 2] as const);

/** The number of occupied grid levels. */
export const ELG_GRID_LEVEL_COUNT = 3;

/** The kinds of order chain and the relations between them. */
export const ELG_ORDER_CHAIN_KINDS = Object.freeze([
  'parent_buy',
  'child_sell',
  'conditional_rebuy',
] as const);

/** One order-chain state. */
export type ElgOrderChainState = (typeof ELG_ORDER_CHAIN_STATES)[number];

/** The legal transitions of the order chain. */
export const ELG_ORDER_CHAIN_TRANSITIONS: Readonly<Record<ElgOrderChainState, readonly ElgOrderChainState[]>> = Object.freeze({
  intent: ['reserved', 'submitted', 'blocked', 'cancelled'],
  reserved: ['submitted', 'cancelled', 'expired', 'blocked'],
  submitted: ['filled', 'cancelled', 'expired', 'blocked'],
  filled: [],
  cancelled: [],
  expired: [],
  blocked: [],
});

/** The order-chain record. */
export interface ElgOrderChainRecord {
  readonly chainId: string;
  readonly armId: string;
  readonly symbol: string;
  readonly sleeve: 'core' | 'tactical';
  readonly kind: 'parent_buy' | 'child_sell' | 'conditional_rebuy';
  readonly gridLevel: number;
  readonly state: ElgOrderChainState;
  /** the chain this chain descends from, when it is a child sell or a conditional rebuy */
  readonly parentChainId: string | null;
  /** the order record this chain descends from */
  readonly parentOrderId: string | null;
  /** the order record this chain produced, when it is a parent buy */
  readonly childOrderId: string | null;
  readonly orders: readonly ElgOrderRecord[];
  readonly attempts: readonly ElgOrderAttempt[];
  readonly reservation: ElgCashReservation | null;
  readonly fills: readonly ElgOrderFill[];
  readonly blockers: readonly ElgOrderBlocker[];
}

/** One explicit order record of a chain. */
export interface ElgOrderRecord {
  readonly orderId: string;
  readonly chainId: string;
  readonly side: 'buy' | 'sell';
  readonly requestedQuantity: number;
  readonly gridLevel: number;
  readonly sessionDate: string;
  readonly state: ElgOrderChainState;
  readonly parentOrderId: string | null;
}

/** One attempt of an order chain. */
export interface ElgOrderAttempt {
  readonly attemptId: string;
  readonly sessionDate: string;
  readonly side: 'buy' | 'sell';
  readonly requestedQuantity: number;
  readonly referencePriceRaw: number;
  readonly effectivePriceRaw: number;
  readonly state: 'submitted' | 'filled' | 'cancelled' | 'expired' | 'blocked';
  readonly reason: string | null;
}

/** One cash reservation. */
export interface ElgCashReservation {
  readonly reservationId: string;
  readonly reservedAmountCny: number;
  readonly createdAtSessionDate: string;
  readonly releasedAtSessionDate: string | null;
  readonly releaseReason: 'fill' | 'cancel' | 'expiry' | null;
}

/** One fill. */
export interface ElgOrderFill {
  readonly fillId: string;
  readonly sessionDate: string;
  readonly quantity: number;
  readonly priceRaw: number;
  readonly grossAmountCny: number;
  readonly commissionCny: number;
  readonly stampDutyCny: number;
  readonly transferFeeCny: number;
  readonly totalCostCny: number;
}

/** One blocker of an order chain. */
export interface ElgOrderBlocker {
  readonly blockerType:
    | 'suspension'
    | 'price_limit'
    | 'st_risk_warning'
    | 't_plus_1'
    | 'insufficient_cash'
    | 'insufficient_lot'
    | 'unknown_fact'
    | 'expiry';
  readonly sessionDate: string;
  readonly reason: string;
}

/** Build the frozen execution contract. */
export function buildExecutionContract(input: {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly initialCapitalCny: number;
  readonly brokerCommissionRate: number;
  readonly minimumCommissionCny: number;
  readonly additionalOneWayImpactBp: Readonly<Record<string, number>>;
  readonly scenarioImpactBp: Readonly<Record<string, number>>;
  readonly permissions: Readonly<Record<string, boolean>>;
}): ElgExecutionContract {
  return {
    schemaVersion: input.schemaVersion,
    strategyId: input.strategyId,
    campaignId: input.campaignId,
    account: {
      initialCapitalCny: input.initialCapitalCny,
      initialPositions: [],
      sleeveModel: 'core_and_tactical_share_one_cash_account_and_one_symbol_position',
      financingAllowed: false,
      depositsOrWithdrawalsAllowed: false,
    },
    pricePolicy: {
      signalPrice: 'qfq',
      executionPrice: 'raw',
      mixingAllowed: false,
      carriedForwardValueMayBeExecuted: false,
      statement:
        'the qfq series is the signal input and the raw series is the execution input; a qfq price may never price an execution and a carried-forward value may never be executed',
    },
    timing: {
      signalFactsAvailableBy: 't-1',
      executionAttemptAt: 'next_eligible_raw_open',
      sameBarBuyAndSellAllowed: false,
      twoFillsFromOneUnknownDailyPathAllowed: false,
      anchorUpdatesOnlyAfterRealFill: true,
    },
    grid: {
      coreWeight: 0.7,
      tacticalWeight: 0.3,
      maxOccupiedLevels: 3,
      levelTargetFraction: 1 / 3,
      d3: { atrPeriod: 20, atrMultiplier: 1.5 },
      d4: { atrPeriod: 20, atrMultiplier: 2 },
      budgetGate: 'a new grid order is submitted only when the expected round-trip space exceeds the round-trip fees and slippage',
      riskPriority: 'the portfolio risk exit, the hard stop and the invalidation take priority over a new grid buy',
      averagingDownRule: 'a falling or invalid trend pauses the tactical rebuy; there is no unlimited averaging down',
    },
    constraints: {
      wholeLotRequired: true,
      hardcodedLotSizeAllowed: false,
      tPlus1SellabilityRequired: true,
      sameDaySellAllowed: false,
      cashMayGoNegative: false,
      oversellAllowed: false,
      unknownFactBehaviour: 'fail_closed_and_stay_in_the_denominator',
    },
    costs: {
      source: 'EXECUTION_POLICY_LOCK.json (research assumption)',
      brokerCommissionRate: input.brokerCommissionRate,
      minimumCommissionCny: input.minimumCommissionCny,
      stampDutyDirection: 'sell_only',
      stampDutySource: 'fee-versions.json',
      additionalOneWayImpactBp: input.additionalOneWayImpactBp,
      scenarioImpactBp: input.scenarioImpactBp,
      costDeductionRule:
        'the canonical cost id is the additional one-way impact only; the dated regulatory and broker fees are booked separately and are never double counted',
      grade: 'research_assumption',
    },
    orderChain: {
      lifecycle: [...ELG_ORDER_CHAIN_STATES],
      reservationRule:
        'a cash reservation is created before an active buy order may compete for cash; a buy without a reservation is refused',
      releaseRules: [
        'a fill releases the reservation on the fill session',
        'a cancel releases the reservation on the cancel session',
        'an expiry releases the reservation on the expiry session',
      ],
      appendOnly: true,
      chainIdRule:
        'the chain id is stable across every attempt of the chain; an attempt never changes the chain id and a chain never changes its kind',
      states: [...ELG_ORDER_CHAIN_STATES],
    },
    permissions: input.permissions,
    declaration:
      'E0 freezes the execution semantics. No order is created, no cash moves and no economic result is produced in this Stage.',
  };
}

/** The digest of the execution contract. */
export function executionContractDigest(contract: ElgExecutionContract): string {
  return canonicalDigest(contract);
}

/** The refusal of an illegal order-chain transition. */
export interface ElgTransitionRefusal {
  readonly accepted: boolean;
  readonly reason: string | null;
}

/**
 * Is this transition legal?
 *
 * The order chain is append-only: a terminal state accepts nothing, and a state may only
 * move to a state the transition table allows.
 */
export function orderChainTransitionAllowed(
  from: ElgOrderChainState,
  to: ElgOrderChainState,
): ElgTransitionRefusal {
  if (from === to) {
    return { accepted: false, reason: `the chain is already in ${from}; a state may not be repeated` };
  }
  const allowed = ELG_ORDER_CHAIN_TRANSITIONS[from] ?? [];
  if (!allowed.includes(to)) {
    return { accepted: false, reason: `the transition ${from} -> ${to} is not allowed` };
  }
  return { accepted: true, reason: null };
}

/**
 * Does this order chain satisfy the frozen lifecycle?
 *
 * The checks are the ones the frozen contract states: the reservation precedes the cash
 * competition, the terminal state is unique, the fills are consistent and the blockers stay
 * in the chain.
 */
export function validateOrderChain(record: ElgOrderChainRecord): {
  ok: boolean;
  failures: readonly string[];
} {
  const failures: string[] = [];

  if (!/^[A-Za-z0-9._:-]+$/.test(record.chainId)) {
    failures.push(`the chain id ${record.chainId} is not a stable identifier`);
  }
  if (!ELG_GRID_LEVELS.includes(record.gridLevel as (typeof ELG_GRID_LEVELS)[number])) {
    failures.push(`the grid level ${record.gridLevel} is outside ${ELG_GRID_LEVELS.join(',')}`);
  }
  if (record.kind === 'parent_buy' && (record.parentChainId !== null || record.parentOrderId !== null)) {
    failures.push('a parent buy chain may not name a parent chain or parent order');
  }
  if (record.kind === 'child_sell' && (record.parentChainId === null || record.parentOrderId === null)) {
    failures.push('a child sell chain must name its parent chain and parent order');
  }
  if (record.kind === 'conditional_rebuy' && (record.parentChainId === null || record.parentOrderId === null)) {
    failures.push('a conditional rebuy chain must name its parent chain and parent order');
  }
  if (record.parentChainId !== null && record.parentChainId === record.chainId) {
    failures.push('a chain may not be its own parent');
  }
  for (const order of record.orders) {
    if (order.chainId !== record.chainId) {
      failures.push(`the order ${order.orderId} belongs to another chain`);
    }
    if (!ELG_GRID_LEVELS.includes(order.gridLevel as (typeof ELG_GRID_LEVELS)[number])) {
      failures.push(`the order ${order.orderId} carries the grid level ${order.gridLevel}, which is outside ${ELG_GRID_LEVELS.join(',')}`);
    }
    if (order.requestedQuantity <= 0) {
      failures.push(`the order ${order.orderId} carries a non-positive requested quantity`);
    }
  }
  if (record.childOrderId !== null && !record.orders.some((order) => order.orderId === record.childOrderId)) {
    failures.push(`the chain names the child order ${record.childOrderId}, which it does not carry`);
  }
  if (
    record.parentOrderId !== null &&
    record.orders.some((order) => order.parentOrderId !== record.parentOrderId)
  ) {
    failures.push(`the child chain carries an order whose parent order does not match ${record.parentOrderId}`);
  }
  if (record.state === 'submitted' && record.reservation === null && record.kind !== 'child_sell') {
    failures.push('an active buy order competes for cash without a cash reservation');
  }
  if (record.state === 'submitted' && record.reservation !== null && record.reservation.releasedAtSessionDate !== null) {
    failures.push('a submitted order holds a released reservation');
  }
  if (record.state === 'filled') {
    if (record.fills.length === 0) failures.push('a filled chain carries no fill');
    if (record.reservation !== null && record.reservation.releasedAtSessionDate === null) {
      failures.push('a filled chain holds a reservation that was never released');
    }
    if (record.reservation !== null && record.reservation.releaseReason !== 'fill') {
      failures.push('a filled chain releases its reservation with a reason other than fill');
    }
  }
  if (record.state === 'cancelled' || record.state === 'expired' || record.state === 'blocked') {
    if (record.reservation !== null && record.reservation.releasedAtSessionDate === null) {
      failures.push(`a ${record.state} chain holds a reservation that was never released`);
    }
  }
  if (record.fills.some((fill) => fill.quantity <= 0)) {
    failures.push('a fill carries a non-positive quantity');
  }
  if (record.attempts.some((attempt) => attempt.requestedQuantity <= 0)) {
    failures.push('an attempt carries a non-positive requested quantity');
  }
  for (const attempt of record.attempts) {
    if (attempt.state === 'blocked' && record.blockers.length === 0) {
      failures.push(`the blocked attempt ${attempt.attemptId} carries no blocker`);
    }
  }
  return { ok: failures.length === 0, failures };
}
