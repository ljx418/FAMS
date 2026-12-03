/**
 * DLV3-301…309 — the Gate 5 ledger contracts.
 *
 * ONE event source, ONE state derivation. Everything the stage knows about the
 * portfolio is an append-only journal; the order, fill, position, cash,
 * receivable, fee, corporate-action and core/satellite views are all REPLAYED
 * from it. There is deliberately no second "current state" that could drift.
 *
 * The order and fill states are CLOSED SETS. An illegal transition is a hard
 * failure, never a silent repair.
 */

export type Side = 'buy' | 'sell';

/** The closed order-state set. */
export const ORDER_STATES = Object.freeze([
  'pending',
  'filled',
  'expired',
  'blocked',
  'cancelled',
] as const);
export type OrderState = (typeof ORDER_STATES)[number];

/** The legal order transitions. Anything else fails closed. */
export const ORDER_TRANSITIONS: Readonly<Record<OrderState, readonly OrderState[]>> = Object.freeze({
  pending: Object.freeze<OrderState[]>(['filled', 'expired', 'blocked', 'cancelled']),
  filled: Object.freeze<OrderState[]>([]),
  expired: Object.freeze<OrderState[]>([]),
  blocked: Object.freeze<OrderState[]>([]),
  cancelled: Object.freeze<OrderState[]>([]),
});

/** The closed fill-state set. */
export const FILL_STATES = Object.freeze(['filled', 'not_filled'] as const);
export type FillState = (typeof FILL_STATES)[number];

/** The closed sub-ledger buckets. */
export const LEDGER_BUCKETS = Object.freeze(['core', 'satellite'] as const);
export type LedgerBucket = (typeof LEDGER_BUCKETS)[number];

/** The closed event-type set. */
export const EVENT_TYPES = Object.freeze([
  'capital_contributed',
  'order_submitted',
  'order_terminal',
  'fill_executed',
  'fee_charged',
  'dividend_receivable_accrued',
  'dividend_receivable_settled',
  'stock_dividend_applied',
  'position_assigned',
  'mark_to_market',
  'build_phase_completed',
  'fundamental_exit_signal',
] as const);
export type EventType = (typeof EVENT_TYPES)[number];

/**
 * The identity of a POSITION.
 *
 * A position is identified by (symbol, bucket): the same security may hold a
 * CORE quantity and a SATELLITE quantity at the same time, so the symbol
 * alone is NOT a position key.
 */
export function positionKey(symbol: string, bucket: LedgerBucket): string {
  return `${symbol}|${bucket}`;
}

/** The symbol and the bucket of a position key. */
export function parsePositionKey(key: string): { symbol: string; bucket: LedgerBucket } {
  const index = key.lastIndexOf('|');
  if (index <= 0) throw new LedgerError('DLV3_LEDGER_POSITION_KEY', `the position key ${key} has no bucket`, { key });
  const bucket = key.slice(index + 1);
  if (bucket !== 'core' && bucket !== 'satellite') {
    throw new LedgerError('DLV3_LEDGER_POSITION_KEY', `the position key ${key} has an unknown bucket`, { key, bucket });
  }
  return { symbol: key.slice(0, index), bucket };
}

/**
 * The canonical rank of the event types.
 *
 * The journal is sorted by (date, rank, eventId), so the order of the input
 * never changes the journal AND the causal order survives: an order is
 * submitted before it is filled, a fill before its terminal state, and the
 * mark of a session comes after the trades of that session.
 */
export const EVENT_ORDER_RANK: Readonly<Record<EventType, number>> = Object.freeze({
  capital_contributed: 0,
  order_submitted: 1,
  fill_executed: 2,
  order_terminal: 3,
  fee_charged: 4,
  dividend_receivable_accrued: 5,
  dividend_receivable_settled: 6,
  stock_dividend_applied: 7,
  position_assigned: 8,
  mark_to_market: 9,
  build_phase_completed: 10,
  fundamental_exit_signal: 11,
});

/** The closed error codes of this stage. */
export const LEDGER_ERROR_CODES = Object.freeze([
  'DLV3_LEDGER_DUPLICATE_EVENT',
  'DLV3_LEDGER_ILLEGAL_TRANSITION',
  'DLV3_LEDGER_FILL_BEFORE_ORDER',
  'DLV3_LEDGER_SELL_BEFORE_SELLABLE',
  'DLV3_LEDGER_NEGATIVE_CASH',
  'DLV3_LEDGER_OVERSELL',
  'DLV3_LEDGER_LOT_SIZE',
  'DLV3_LEDGER_INSUFFICIENT_CASH',
  'DLV3_LEDGER_NOT_TRADABLE',
  'DLV3_LEDGER_ORDER_EXPIRED',
  'DLV3_LEDGER_SAME_BAR_EXECUTION',
  'DLV3_LEDGER_FUTURE_READ',
  'DLV3_LEDGER_HOLDOUT_READ',
  'DLV3_LEDGER_UNVERIFIED_CORPORATE_ACTION',
  'DLV3_LEDGER_CONFLICTING_CORPORATE_ACTION',
  'DLV3_LEDGER_CONSERVATION_MISMATCH',
  'DLV3_LEDGER_SUB_LEDGER_MISMATCH',
  'DLV3_LEDGER_CORRECTION_MISMATCH',
  'DLV3_LEDGER_EQUITY_MISMATCH',
  'DLV3_LEDGER_QUANTITY_MISMATCH',
  'DLV3_LEDGER_STAMP_DUTY_ON_BUY',
  'DLV3_LEDGER_COMMISSION_MISMATCH',
  'DLV3_LEDGER_COST_MISMATCH',
  'DLV3_LEDGER_SLIPPAGE_DIRECTION',
  'DLV3_LEDGER_ADJUSTED_PRICE_DOUBLE_COUNT',
  'DLV3_LEDGER_BUCKET_MISMATCH',
  'DLV3_LEDGER_CORE_BORROWING',
  'DLV3_LEDGER_POSITION_KEY',
  'DLV3_LEDGER_EXIT_NOT_DERIVED',
  'DLV3_LEDGER_EXIT_REBUY',
  'DLV3_LEDGER_CASH_RESERVATION',
  'DLV3_LEDGER_GATE_SOURCE_MISSING',
  'DLV3_LEDGER_SYMBOL_SET_BISECTION',
  'DLV3_LEDGER_RAW_OPEN_UNAVAILABLE',
  'DLV3_LEDGER_BUILD_TARGET_FRACTION',
  'DLV3_LEDGER_CAPITAL_MISMATCH',
  'DLV3_LEDGER_PROTOCOL_MISMATCH',
  'DLV3_LEDGER_ACQUISITION_SCOPE_EMPTY',
  'DLV3_LEDGER_ACQUISITION_UNAUTHORIZED',
  'DLV3_LEDGER_LIFECYCLE_DENOMINATOR',
] as const);
export type LedgerErrorCode = (typeof LEDGER_ERROR_CODES)[number];

export class LedgerError extends Error {
  readonly code: LedgerErrorCode;
  readonly details: Record<string, unknown>;
  constructor(code: LedgerErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(`${code}: ${message}`);
    this.name = 'LedgerError';
    this.code = code;
    this.details = details;
  }
}

/** The single money rule of the stage: every cash amount is fen-exact. */
export const MONEY_SCALE = 100;
export function roundCny(value: number): number {
  if (!Number.isFinite(value)) throw new LedgerError('DLV3_LEDGER_CONSERVATION_MISMATCH', `a non-finite money amount: ${String(value)}`);
  // Half-up on the absolute value, so a negative amount rounds symmetrically.
  const scaled = value * MONEY_SCALE;
  const rounded = Math.sign(scaled) * Math.round(Math.abs(scaled) + Number.EPSILON);
  return rounded / MONEY_SCALE;
}

/** The frozen daily tolerance of the protocol. */
export const DAILY_TOLERANCE_CNY = 0.01;

/** A raw, unadjusted daily bar. */
export interface RawBar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
  amount: number;
}

/** The trade state of a session. `unknown` is a first-class, blocking state. */
export type TradeState =
  | 'normal'
  | 'suspended'
  | 'limit_up_locked'
  | 'limit_down_locked'
  | 'unknown';

export interface TradingSession {
  date: string;
  isTradingDay: boolean;
  tradeState: TradeState;
}

export interface CorporateAction {
  /** the stable identity of the action: symbol + ex-date + kind + amount */
  eventKey: string;
  symbol: string;
  kind: 'cash_dividend' | 'stock_dividend';
  exDate: string;
  payDate: string;
  /**
   * The record date (股权登记日): the entitlement belongs to the holder at the
   * close of this day. When it is unknown the ex-date is used.
   */
  recordDate?: string;
  /** CNY per share for a cash dividend */
  cashPerShare: number;
  /** bonus shares per share for a stock dividend */
  bonusSharesPerShare: number;
  /** the primary-source notice date, when known */
  noticeDate?: string | null;
  /** the source reference of the action */
  sourceRef?: string | null;
}

export interface OrderRequest {
  orderId: string;
  symbol: string;
  side: Side;
  requestedQuantity: number;
  /** the decision date that produced the order */
  decisionDate: string;
  /** the reason the order exists */
  intent: string;
  /** the sub-ledger the order belongs to */
  bucket: LedgerBucket;
}

export type OrderTerminalReason =
  | 'filled'
  | 'expired_after_max_delay'
  | 'blocked_not_tradable'
  | 'cancelled';

export interface FillExecution {
  orderId: string;
  symbol: string;
  side: Side;
  quantity: number;
  /** the raw open of the execution bar */
  price: number;
  grossCny: number;
  commissionCny: number;
  stampDutyCny: number;
  slippageBps: number;
  bucket: LedgerBucket;
  /** the date the fill happened */
  executionDate: string;
  /** the decision date that produced the order */
  decisionDate: string;
}

export interface JournalEvent {
  /** the unique, stable identity of the event */
  eventId: string;
  /** the monotonic sequence number of the journal */
  seq: number;
  date: string;
  type: EventType;
  symbol?: string;
  payload: Record<string, unknown>;
}
