/**
 * ELG-E1 — the D3/D4 grid geometry.
 *
 * D3 and D4 differ ONLY in the spacing multiplier: the seed, the core sizing, the
 * three-level rule, the chain logic, the risk logic, the target and the costs are
 * identical.
 *
 * Every price is an INTEGER number of fen. The spacing is computed with an exact rational
 * and rounded half up: no floating approximation may determine a tick.
 */

import { floorToBuyLot, roundHalfUp, roundPriceDown, roundPriceUp } from './canonical.js';
import { ElgE1ArmId, ElgE1GridLevel } from './types.js';

/** The maximum number of occupied tactical levels. */
export const ELG_E1_MAX_GRID_LEVELS = 3 as const;

/** The spacing multiplier of each grid arm. */
export const ELG_E1_GRID_MULTIPLIER: Readonly<Record<ElgE1ArmId, number | null>> = Object.freeze({
  'ELG-R15-CONTROL': null,
  'ELG-C4-CONTROL': null,
  'ELG-C4-D3-ATR15': 1.5,
  'ELG-C4-D4-ATR20': 2,
});

/** The spacing multiplier of an arm, or null when the arm carries no grid. */
export function gridMultiplierOf(armId: ElgE1ArmId): number | null {
  return ELG_E1_GRID_MULTIPLIER[armId];
}

/** Is this arm a grid arm? */
export function isGridArm(armId: ElgE1ArmId): boolean {
  return ELG_E1_GRID_MULTIPLIER[armId] !== null;
}

/**
 * The RAW grid spacing, in fen.
 *
 * `rawSpacingFen = roundHalfUp(qfqAtr20Fen * rawPriorCloseFen * multiplier /
 * qfqPriorCloseFen)`, with a minimum of one fen.
 *
 * The function returns null when a required input is missing, invalid or mismatched: an
 * invalid factor BLOCKS the new grid orders instead of guessing a spacing.
 */
export function gridSpacingFen(input: {
  readonly qfqAtr20Fen: number | null;
  readonly rawPriorCloseFen: number | null;
  readonly qfqPriorCloseFen: number | null;
  readonly multiplier: number | null;
}): number | null {
  const { qfqAtr20Fen, rawPriorCloseFen, qfqPriorCloseFen, multiplier } = input;
  if (multiplier === null) return null;
  if (qfqAtr20Fen === null || rawPriorCloseFen === null || qfqPriorCloseFen === null) return null;
  if (!Number.isFinite(qfqAtr20Fen) || qfqAtr20Fen <= 0) return null;
  if (!Number.isFinite(rawPriorCloseFen) || rawPriorCloseFen <= 0) return null;
  if (!Number.isFinite(qfqPriorCloseFen) || qfqPriorCloseFen <= 0) return null;
  // The multiplier is 1.5 or 2.0. The rational is built exactly: a multiplier of 1.5 is
  // 3/2, so the whole expression stays in the integer domain.
  const multiplierNumerator = Math.round(multiplier * 2);
  const multiplierDenominator = 2;
  const numerator = qfqAtr20Fen * rawPriorCloseFen * multiplierNumerator;
  const denominator = qfqPriorCloseFen * multiplierDenominator;
  const spacing = roundHalfUp(numerator, denominator);
  return spacing < 1 ? 1 : spacing;
}

/** The quantity of ONE full tactical level, in shares. */
export function gridLevelQuantity(tacticalTargetQty: number, buyLotSize: number): number {
  if (tacticalTargetQty <= 0) return 0;
  return floorToBuyLot(Math.floor(tacticalTargetQty / ELG_E1_MAX_GRID_LEVELS), buyLotSize);
}

/**
 * The lowest numbered FREE grid level.
 *
 * A level is occupied when it holds a filled lot or when it has a pending parent order.
 */
export function lowestFreeLevel(occupied: ElgE1GridLevel[]): ElgE1GridLevel | null {
  for (const level of [0, 1, 2] as const) {
    if (!occupied.includes(level)) return level;
  }
  return null;
}

/**
 * The buy limit of a new lower parent.
 *
 * The limit is EXACTLY `anchorRawFen - rawSpacingFen`, rounded DOWN to the tick.
 */
export function gridParentBuyLimitFen(anchorRawFen: number, rawSpacingFen: number): number {
  return roundPriceDown(anchorRawFen - rawSpacingFen);
}

/**
 * The sell limit of the child of a chain.
 *
 * The limit is the chain's rational raw parent VWAP PLUS the raw spacing, rounded UP to
 * the tick. The VWAP is the cumulative unrounded rational of the chain's raw fills.
 */
export function gridChildSellLimitFen(
  parentNotionalFen: number,
  parentFilledQty: number,
  rawSpacingFen: number,
): number | null {
  if (parentFilledQty <= 0) return null;
  const vwapNumerator = parentNotionalFen;
  const vwapDenominator = parentFilledQty;
  const numerator = vwapNumerator * 1 + rawSpacingFen * vwapDenominator;
  return roundPriceUp(numerator / vwapDenominator);
}

/**
 * Is a new parent or rebuy affordable?
 *
 * The expected space `rawSpacingFen * qty` must be STRICTLY greater than the round-trip
 * cost `roundHalfUp((buyLimitFen + sellLimitFen) * qty * costBps / 10000)`. Equality
 * blocks.
 */
export function gridOrderAffordable(input: {
  readonly rawSpacingFen: number;
  readonly qty: number;
  readonly buyLimitFen: number;
  readonly sellLimitFen: number | null;
  readonly costBps: number;
}): boolean {
  if (input.qty <= 0) return false;
  if (input.sellLimitFen === null) return false;
  const expectedSpaceFen = input.rawSpacingFen * input.qty;
  const roundTripCostFen = roundHalfUp(
    (input.buyLimitFen + input.sellLimitFen) * input.qty * input.costBps,
    10_000,
  );
  return expectedSpaceFen > roundTripCostFen;
}

/**
 * The buy limit of the conditional rebuy of a fully sold child.
 *
 * The limit is EXACTLY the chain's rational raw parent VWAP MINUS the raw spacing,
 * rounded DOWN to the tick. The function returns null when the chain never filled.
 */
export function gridRebuyLimitFen(
  parentNotionalFen: number,
  parentFilledQty: number,
  rawSpacingFen: number,
): number | null {
  if (parentFilledQty <= 0) return null;
  const numerator = parentNotionalFen - rawSpacingFen * parentFilledQty;
  const limit = Math.floor(numerator / parentFilledQty);
  return limit < 1 ? null : limit;
}

/**
 * The raw anchor of a chain after a share action.
 *
 * The anchor is transformed by the INVERSE of the share factor with half-up tick
 * rounding. The QFQ history is never rescaled and the QFQ is never treated as cash.
 */
export function transformAnchorForShareFactor(
  anchorRawFen: number | null,
  factorNumerator: number,
  factorDenominator: number,
): number | null {
  if (anchorRawFen === null) return null;
  if (factorNumerator <= 0 || factorDenominator <= 0) return null;
  return roundHalfUp(anchorRawFen * factorDenominator, factorNumerator);
}

/**
 * The cumulative rational raw VWAP of a chain, as a display value.
 *
 * The value is the quantity-weighted raw fill price of the chain. It is rounded half up
 * and it is a DISPLAY value: the chain keeps the unrounded rational.
 */
export function chainVwapFen(parentNotionalFen: number, parentFilledQty: number): number | null {
  if (parentFilledQty <= 0) return null;
  return roundHalfUp(parentNotionalFen, parentFilledQty);
}
