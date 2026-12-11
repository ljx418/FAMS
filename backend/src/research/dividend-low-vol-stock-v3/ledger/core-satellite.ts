/**
 * DLV3-309 — the 70/30 core / satellite state machine.
 *
 * The completed target is split 70 % core and 30 % satellite.
 *
 * The satellite trades on the Bollinger %B signal of the frozen protocol:
 * lookback 20 sessions, two standard deviations, buy at %B <= 0.05 and sell at
 * %B >= 0.55, and every signal is executed at the NEXT open (never on the same
 * bar).
 *
 * The three separations the protocol demands:
 *   * the CORE never sells on a Bollinger signal;
 *   * the SATELLITE owns no separate cash and may never borrow the core
 *     quantity;
 *   * an empty satellite sell and a full satellite buy produce NO trade.
 */

import { LedgerError, type LedgerBucket } from './contracts.js';
import { canonicalJson } from './journal.js';

/** The frozen Bollinger parameters. */
export interface BollingerParameters {
  lookback: number;
  standardDeviations: number;
  buyPercentBThreshold: number;
  sellPercentBThreshold: number;
}

export const BOLLINGER: Readonly<BollingerParameters> = Object.freeze({
  lookback: 20,
  standardDeviations: 2,
  buyPercentBThreshold: 0.05,
  sellPercentBThreshold: 0.55,
});

export const CORE_WEIGHT = 0.7;
export const SATELLITE_WEIGHT = 0.3;

export interface BollingerBands {
  middle: number;
  upper: number;
  lower: number;
  /** %B of the last close */
  percentB: number;
  lookback: number;
}

/**
 * The Bollinger bands of a close series.
 *
 * The lookback is the frozen 20 sessions; the bands use the sample standard
 * deviation over that window, as the v2 engine does.
 */
export function bollingerBands(closes: readonly number[], lookback = BOLLINGER.lookback, deviations = BOLLINGER.standardDeviations): BollingerBands | undefined {
  if (closes.length < lookback) return undefined;
  const window = closes.slice(-lookback);
  const mean = window.reduce((a, b) => a + b, 0) / window.length;
  const variance = window.reduce((a, v) => a + (v - mean) ** 2, 0) / (window.length - 1);
  const std = Math.sqrt(variance);
  const upper = mean + deviations * std;
  const lower = mean - deviations * std;
  const last = window[window.length - 1]!;
  const percentB = upper === lower ? 0 : (last - lower) / (upper - lower);
  return { middle: mean, upper, lower, percentB, lookback };
}

export type SatelliteSignal = 'buy' | 'sell' | 'none';

/**
 * The Bollinger signal of a satellite name.
 *
 * The thresholds are the frozen ones; a caller may pass other thresholds only
 * to let the falsification suite inject exactly one fault, and the guard
 * `assertBollingerParameters` rejects any drift.
 */
export function satelliteSignal(
  percentB: number,
  thresholds?: { buyPercentBThreshold?: number; sellPercentBThreshold?: number },
): SatelliteSignal {
  const buy = thresholds?.buyPercentBThreshold ?? BOLLINGER.buyPercentBThreshold;
  const sell = thresholds?.sellPercentBThreshold ?? BOLLINGER.sellPercentBThreshold;
  if (percentB <= buy) return 'buy';
  if (percentB >= sell) return 'sell';
  return 'none';
}

export interface CoreSatelliteState {
  /** the target weight of the core bucket */
  coreTargetWeight: number;
  /** the target weight of the satellite bucket */
  satelliteTargetWeight: number;
  /** the current core quantity of a symbol */
  coreQuantity: number;
  /** the current satellite quantity of a symbol */
  satelliteQuantity: number;
  /** the target quantity of the SATELLITE sleeve of the symbol */
  satelliteTargetQuantity: number;
  /** the cash of the portfolio: shared, never split */
  sharedCashCny: number;
}

export interface SatelliteOrderDecision {
  /** the bucket the order belongs to */
  bucket: LedgerBucket;
  side: 'buy' | 'sell';
  /** the quantity the order may carry */
  quantity: number;
  /** the reason no trade was produced */
  noTradeReason?: 'empty_satellite' | 'full_satellite' | 'core_bucket' | 'no_signal';
}

/**
 * Turn a satellite signal into an order decision.
 *
 * The separations are enforced here, not by the caller:
 *   * a CORE name never produces a Bollinger sell;
 *   * an empty satellite produces no sell;
 *   * a full satellite produces no buy;
 *   * the satellite never borrows the core quantity.
 */
export function decideSatelliteOrder(
  state: CoreSatelliteState,
  signal: SatelliteSignal,
  requestedQuantity: number,
): SatelliteOrderDecision {
  if (signal === 'none') {
    return { bucket: 'satellite', side: 'buy', quantity: 0, noTradeReason: 'no_signal' };
  }
  if (signal === 'sell') {
    // the satellite may only sell ITS OWN sleeve: the core quantity is never
    // touched, and an empty satellite produces no trade at all
    if (state.satelliteQuantity <= 0) {
      return { bucket: 'satellite', side: 'sell', quantity: 0, noTradeReason: 'empty_satellite' };
    }
    const quantity = Math.min(requestedQuantity, state.satelliteQuantity);
    if (quantity <= 0) {
      return { bucket: 'satellite', side: 'sell', quantity: 0, noTradeReason: 'empty_satellite' };
    }
    return { bucket: 'satellite', side: 'sell', quantity };
  }
  // buy: the satellite may not exceed its own target
  const room = Math.max(0, state.satelliteTargetQuantity - state.satelliteQuantity);
  if (room <= 0) {
    return { bucket: 'satellite', side: 'buy', quantity: 0, noTradeReason: 'full_satellite' };
  }
  if (requestedQuantity <= 0) {
    return { bucket: 'satellite', side: 'buy', quantity: 0, noTradeReason: 'no_signal' };
  }
  return { bucket: 'satellite', side: 'buy', quantity: Math.min(requestedQuantity, room) };
}

/**
 * Fail closed when the Bollinger parameters are not the frozen ones.
 *
 * The override exists so that the falsification suite can inject exactly one
 * fault: the guard has to notice a parameter that drifted.
 */
export function assertBollingerParameters(override?: { lookback?: number; standardDeviations?: number; buyPercentBThreshold?: number; sellPercentBThreshold?: number }): void {
  const effective = { ...BOLLINGER, ...(override ?? {}) };
  if (
    effective.lookback !== BOLLINGER.lookback
    || effective.standardDeviations !== BOLLINGER.standardDeviations
    || effective.buyPercentBThreshold !== BOLLINGER.buyPercentBThreshold
    || effective.sellPercentBThreshold !== BOLLINGER.sellPercentBThreshold
  ) {
    throw new LedgerError('DLV3_LEDGER_PROTOCOL_MISMATCH', `the Bollinger parameters drifted: ${canonicalJson(effective)}`, { effective, frozen: BOLLINGER });
  }
}

/**
 * Fail closed when the selected names are PARTITIONED into a core group and a
 * satellite group.
 *
 * The frozen protocol splits the COMPLETED TARGET of every selected symbol
 * into a core sleeve (70 %) and a satellite sleeve (30 %): the sleeves of a
 * symbol coexist. A partition of the selected names is a different strategy.
 */
export function assertSymbolSetNotBisected(
  selectedSymbols: readonly string[],
  coreSymbols: readonly string[],
): void {
  for (const symbol of selectedSymbols) {
    if (!coreSymbols.includes(symbol)) {
      throw new LedgerError(
        'DLV3_LEDGER_SYMBOL_SET_BISECTION',
        `the selected symbol ${symbol} has no core sleeve: the completed target of every symbol splits into a core and a satellite sleeve, the selected names may not be partitioned`,
        { symbol, selected: selectedSymbols.length, core: coreSymbols.length },
      );
    }
  }
}

/**
 * Fail closed when the core / satellite weights are not the frozen ones.
 */
export function assertCoreSatelliteWeights(override?: { core?: number; satellite?: number }): void {
  const core = override?.core ?? CORE_WEIGHT;
  const satellite = override?.satellite ?? SATELLITE_WEIGHT;
  if (core !== CORE_WEIGHT || satellite !== SATELLITE_WEIGHT) {
    throw new LedgerError('DLV3_LEDGER_PROTOCOL_MISMATCH', `the core/satellite weights drifted: ${core}/${satellite}`, { core, satellite, frozen: { core: CORE_WEIGHT, satellite: SATELLITE_WEIGHT } });
  }
}

/**
 * The 70/30 split of the COMPLETED TARGET of ONE symbol.
 *
 * The frozen protocol splits the completed target of every selected symbol
 * into a CORE sleeve (70 %) and a SATELLITE sleeve (30 %): the sleeves of a
 * symbol coexist, they are not a partition of the selected names.
 */
export function splitTarget(completedTargetCny: number): { coreCny: number; satelliteCny: number } {
  return {
    coreCny: Math.round(completedTargetCny * CORE_WEIGHT * 100) / 100,
    satelliteCny: Math.round(completedTargetCny * SATELLITE_WEIGHT * 100) / 100,
  };
}

/** Fail closed when a satellite order would touch the core's quantity. */
export function assertNoCoreBorrowing(
  bucket: LedgerBucket,
  side: 'buy' | 'sell',
  quantity: number,
  coreQuantity: number,
  satelliteQuantity: number,
): void {
  if (bucket !== 'satellite') return;
  if (side === 'sell' && quantity > satelliteQuantity) {
    throw new LedgerError('DLV3_LEDGER_CORE_BORROWING', `the satellite sold ${quantity} but holds ${satelliteQuantity} and may not borrow the core's ${coreQuantity}`, { quantity, satelliteQuantity, coreQuantity });
  }
}
