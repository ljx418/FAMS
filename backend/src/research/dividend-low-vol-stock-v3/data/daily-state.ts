import { createHash } from 'node:crypto';

/**
 * G1-R01 / R2-01 — the single producer of a normalized
 * `SecurityDailyState` fact.
 *
 * Every BaoStock field is decoded through `baostock-semantics`, so the
 * `tradestatus` polarity cannot drift between normalizer, importer,
 * accessor and test.
 *
 * Polarity (BaoStock):
 *   tradestatus = 1 -> trading    -> suspendedState = 'false'
 *   tradestatus = 0 -> suspended  -> suspendedState = 'true'
 *   anything else -> 'unknown'
 *
 * `tradableAtOpenState` is derived from the OPEN price and the suspended
 * state only. Intraday high/low never make a day untradable at the
 * open, which is what the previous implementation got wrong.
 */

import {
  decodeBaostockIsStState,
  decodeBaostockSuspendedState,
  isTradeStateCoherent,
} from './baostock-semantics.js';
import {
  boardLimitRatio,
  isRealIsoDate,
  resolveBoardRule,
  roundToTick,
  type BoardRule,
  type TriState,
} from './contracts.js';

export interface RawDailyBar {
  date: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  preclose: number | null;
  tradestatusRaw: string | number | null | undefined;
  isStRaw: string | number | null | undefined;
}

export interface DailyStateInput {
  symbol: string;
  tradeDate: string;
  bar: RawDailyBar;
  /**
   * MARKET observation time: when the exchange published this bar.
   * A historical bar is knowable at the close of its own trade date.
   * This is what gates PIT visibility.
   */
  observedAt: string;
  /**
   * Provenance: when WE downloaded the payload. This never gates
   * visibility — a bar fetched today is still knowable at its trade date.
   */
  providerFetchedAt: string;
  provider: string;
  sourceRefs: string[];
  payloadHash: string;
  chunkKey: string;
  /** listing state cannot be observed from a daily bar; callers may supply evidence */
  listedState?: TriState;
  delistedState?: TriState;
}

export interface DailyStateFact {
  id: string;
  symbol: string;
  tradeDate: string;
  listedState: TriState;
  delistedState: TriState;
  isStState: TriState;
  suspendedState: TriState;
  touchedLimitUpState: TriState;
  touchedLimitDownState: TriState;
  closedLimitUpState: TriState;
  closedLimitDownState: TriState;
  atOpenLimitUpState: TriState;
  atOpenLimitDownState: TriState;
  tradableAtOpenState: TriState;
  boardRule: BoardRule | 'unknown';
  theoreticalLimitUp: number | null;
  theoreticalLimitDown: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  preclose: number | null;
  observedAt: string;
  provider: string;
  providerFetchedAt: string;
  sourceRefs: string[];
  payloadHash: string;
  chunkKey: string;
}

function num(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function eqTick(a: number | null, target: number): TriState {
  if (a === null) return 'unknown';
  return Math.abs(a - target) < 1e-9 ? 'true' : 'false';
}

export class DailyStateError extends Error {
  public readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'DailyStateError';
    this.code = code;
  }
}

/**
 * Build one normalized daily state. Throws on a contradictory trade
 * state rather than emitting it, so the defect cannot reach disk.
 */
export function buildDailyStateFact(input: DailyStateInput): DailyStateFact {
  const { symbol, bar } = input;
  if (!isRealIsoDate(input.tradeDate)) {
    throw new DailyStateError('DAILY_STATE_BAD_DATE', `tradeDate is not a real ISO date: ${input.tradeDate}`);
  }
  if (bar.date !== input.tradeDate) {
    throw new DailyStateError(
      'DAILY_STATE_DATE_MISMATCH',
      `bar date ${bar.date} does not match tradeDate ${input.tradeDate}`,
    );
  }

  const suspendedState = decodeBaostockSuspendedState(bar.tradestatusRaw);
  const isStState = decodeBaostockIsStState(bar.isStRaw);

  const open = num(bar.open);
  const high = num(bar.high);
  const low = num(bar.low);
  const close = num(bar.close);
  const preclose = num(bar.preclose);

  const boardRule = resolveBoardRule(symbol, input.tradeDate, isStState === 'true');
  const ratio = boardLimitRatio(boardRule);

  let limitUp: number | null = null;
  let limitDown: number | null = null;
  const usablePreclose = preclose !== null && preclose > 0;
  if (ratio !== null && usablePreclose && preclose !== null) {
    limitUp = roundToTick(preclose * (1 + ratio));
    limitDown = roundToTick(preclose * (1 - ratio));
  }

  const unknown = 'unknown' as TriState;
  let touchedLimitUpState: TriState = unknown;
  let touchedLimitDownState: TriState = unknown;
  let closedLimitUpState: TriState = unknown;
  let closedLimitDownState: TriState = unknown;
  let atOpenLimitUpState: TriState = unknown;
  let atOpenLimitDownState: TriState = unknown;
  let tradableAtOpenState: TriState = unknown;

  if (limitUp !== null && limitDown !== null) {
    touchedLimitUpState = eqTick(high, limitUp);
    touchedLimitDownState = eqTick(low, limitDown);
    closedLimitUpState = eqTick(close, limitUp);
    closedLimitDownState = eqTick(close, limitDown);
    atOpenLimitUpState = eqTick(open, limitUp);
    atOpenLimitDownState = eqTick(open, limitDown);
  }

  // Tradability at the open: unknown unless the session is disclosed and
  // an open price exists. Never derived from intraday high/low.
  if (suspendedState === 'true') {
    tradableAtOpenState = 'false';
  } else if (suspendedState === 'false' && open !== null) {
    const atLimit = atOpenLimitUpState === 'true' || atOpenLimitDownState === 'true';
    tradableAtOpenState = atLimit ? 'false' : 'true';
  } else {
    tradableAtOpenState = unknown;
  }

  const fact: DailyStateFact = {
    id: '',
    symbol,
    tradeDate: input.tradeDate,
    // A daily bar cannot observe listing transitions.
    listedState: input.listedState ?? unknown,
    delistedState: input.delistedState ?? unknown,
    isStState,
    suspendedState,
    touchedLimitUpState,
    touchedLimitDownState,
    closedLimitUpState,
    closedLimitDownState,
    atOpenLimitUpState,
    atOpenLimitDownState,
    tradableAtOpenState,
    boardRule,
    theoreticalLimitUp: limitUp,
    theoreticalLimitDown: limitDown,
    open, high, low, close, preclose,
    observedAt: input.observedAt,
    provider: input.provider,
    providerFetchedAt: input.providerFetchedAt,
    sourceRefs: input.sourceRefs,
    payloadHash: input.payloadHash,
    chunkKey: input.chunkKey,
  };

  if (!isTradeStateCoherent(fact)) {
    throw new DailyStateError(
      'DAILY_STATE_INCOHERENT',
      `incoherent trade state for ${symbol}@${input.tradeDate}: ` +
      `suspendedState=${suspendedState} tradableAtOpenState=${tradableAtOpenState}`,
    );
  }
  return fact;
}

/** Stable id so re-normalizing the same bar yields the same identity. */
export function dailyStateId(symbol: string, tradeDate: string, payloadHash: string): string {
  return createHash('sha256').update(`${symbol}|${tradeDate}|raw|${payloadHash}`).digest('hex');
}
