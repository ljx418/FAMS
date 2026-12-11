/**
 * Grid-ablation metrics: descriptive paired diagnostic over an already verified arm.
 *
 * This module is PURE.  It performs no I/O, imports no producer economics, no engine
 * module and does not import `independent-audit.ts`.  Every economic quantity is an exact
 * integer fen or an exact BigInt rational; rounding happens only in explicitly named
 * display fields (`*Display`, `*RatioDisplay`).
 *
 * Contract: docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/844_GRID_ABLATION_FROZEN_CONTRACT.md
 * Stage: FIXED-POOL-GRID-ABLATION-20261113 / attempt C0.
 */
import { createHash } from 'node:crypto';

export const METRICS_SCHEMA_VERSION = 'elg.grid-ablation.metrics.v1';

/* ------------------------------------------------------------------ rationals */

export interface Fraction {
  readonly num: bigint;
  readonly den: bigint;
}

function bigAbs(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function bigGcd(left: bigint, right: bigint): bigint {
  let a = bigAbs(left);
  let b = bigAbs(right);
  while (b !== 0n) {
    const rest = a % b;
    a = b;
    b = rest;
  }
  return a;
}

export function fraction(num: bigint, den: bigint): Fraction {
  if (den === 0n) throw new Error('FRACTION_ZERO_DENOMINATOR');
  let n = num;
  let d = den;
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const divisor = bigGcd(n, d);
  if (divisor > 1n) {
    n /= divisor;
    d /= divisor;
  }
  return { num: n, den: d };
}

export function fractionCompare(left: Fraction, right: Fraction): number {
  const a = left.num * right.den;
  const b = right.num * left.den;
  return a < b ? -1 : a > b ? 1 : 0;
}

export function fractionAdd(left: Fraction, right: Fraction): Fraction {
  return fraction(left.num * right.den + right.num * left.den, left.den * right.den);
}

export function fractionScale(value: Fraction, factor: bigint): Fraction {
  return fraction(value.num * factor, value.den);
}

/** Display-only conversion. Never used for a comparison, a threshold or an identity. */
export function fractionToDisplay(value: Fraction): number {
  return Number((value.num * 1000000000n) / value.den) / 1e9;
}

export function fractionToString(value: Fraction): string {
  return `${value.num}/${value.den}`;
}

/* ---------------------------------------------------------------------- types */

export interface ArmInput {
  readonly fixture: any;
  readonly events: readonly any[];
  readonly state: any;
}

export interface DailyBucket {
  readonly sessionIndex: number;
  readonly sessionDate: string;
  readonly navFen: number;
  readonly availableCashFen: number;
  readonly reservedCashFen: number;
  readonly pendingCashFen: number;
  readonly receivablesFen: number;
  readonly heldCoreFen: number;
  readonly heldTacticalFen: number;
  readonly heldValueFen: number;
  readonly occupancyFen: number;
  readonly occupancyRate: Fraction;
  readonly holdingRate: Fraction;
  readonly cumulativeTradingFeesFen: number;
  readonly cumulativeNetDividendsFen: number;
}

export interface PnlDecomposition {
  readonly corePricePnlFen: number;
  readonly tacticalPricePnlFen: number;
  readonly netDividendsFen: number;
  readonly tradingFeesFen: number;
  readonly identityFen: number;
  readonly identityOk: boolean;
}

export interface OccupancySummary {
  readonly sessionCount: number;
  /** Exact mean of the daily occupancy amounts: sum / sessionCount. Never a float. */
  readonly averageOccupancyFen: Fraction;
  readonly averageOccupancyFenDisplay: number;
  /** Exact mean of the 142 daily occupancy rates (a mean of rates, not a ratio of sums). */
  readonly averageOccupancyRate: Fraction;
  readonly averageOccupancyRateDisplay: number;
  readonly peakOccupancyRate: Fraction;
  readonly peakOccupancyRateDisplay: number;
  readonly peakOccupancySessionIndex: number;
  readonly averageAvailableCashFen: Fraction;
  readonly averageAvailableCashFenDisplay: number;
  readonly averageReservedCashFen: Fraction;
  readonly averageReservedCashFenDisplay: number;
  readonly averageHeldValueFen: Fraction;
  readonly averageHeldValueFenDisplay: number;
  readonly averageHoldingRate: Fraction;
  readonly averageHoldingRateDisplay: number;
  readonly finalAvailableCashFen: number;
  readonly finalReservedCashFen: number;
  readonly finalHeldValueFen: number;
  readonly finalNavFen: number;
  /** Exact sums behind the means, so a reader never has to trust a float sum. */
  readonly occupancySumFen: number;
  readonly availableCashSumFen: number;
  readonly reservedCashSumFen: number;
  readonly heldValueSumFen: number;
}

export interface DrawdownSummary {
  readonly maxDrawdown: Fraction;
  readonly maxDrawdownDisplay: number;
  readonly peakFen: number;
  readonly peakIndex: number;
  readonly troughFen: number;
  readonly troughIndex: number;
  readonly peakIsAnchor: boolean;
}

export interface DrawdownEpisode {
  readonly peakFen: number;
  readonly peakIndex: number;
  readonly peakIsAnchor: boolean;
  readonly firstUnderwaterIndex: number;
  readonly troughFen: number;
  readonly troughIndex: number;
  readonly underwaterSessions: number;
  readonly recoveryIndex: number | null;
  readonly recoveryLagSessions: number | null;
  readonly rightCensored: boolean;
}

export interface UnderwaterSummary {
  readonly longestCompletedUnderwaterSessions: number;
  readonly longestObservedUnderwaterSessions: number;
  readonly currentUnfinishedLowerBound: number | null;
  readonly episodeCount: number;
  readonly censoredEpisodeCount: number;
}

export interface NineGridCell {
  readonly drawdownLimitPpm: number;
  readonly underwaterLimitSessions: number;
  readonly label: 'PASS' | 'FAIL' | 'UNKNOWN';
  readonly reason: string;
}

export interface IdentityChecks {
  readonly pnlIdentityFen: number;
  readonly navConservationMaxErrorFen: number;
  readonly finalCashBucketErrorFen: number;
  readonly finalShareBucketErrorFen: number;
  readonly allOk: boolean;
}

export interface ArmReport {
  readonly schemaVersion: string;
  readonly armId: string;
  readonly fixtureId: string;
  readonly cellId: string;
  readonly sessions: number;
  readonly initialCashFen: number;
  readonly finalNavFen: number;
  readonly netPnlFen: number;
  readonly daily: readonly DailyBucket[];
  readonly decomposition: PnlDecomposition;
  readonly occupancy: OccupancySummary;
  readonly drawdown: DrawdownSummary;
  readonly episodes: readonly DrawdownEpisode[];
  readonly underwater: UnderwaterSummary;
  readonly nineGrid: readonly NineGridCell[];
  readonly identities: IdentityChecks;
}

export interface PairedComponentDelta {
  readonly corePricePnlDeltaFen: number;
  readonly tacticalPricePnlDeltaFen: number;
  readonly netDividendsDeltaFen: number;
  readonly tradingFeesDeltaFen: number;
  readonly identityFen: number;
  readonly identityOk: boolean;
}

export interface PairedReport {
  readonly schemaVersion: string;
  readonly grid: ArmReport;
  readonly control: ArmReport;
  readonly netIncrementFen: number;
  readonly netIncrementRatio: Fraction;
  readonly netIncrementRatioDisplay: number;
  readonly netIncrementPpm: number;
  readonly components: PairedComponentDelta;
  readonly perSession: readonly {
    readonly sessionIndex: number;
    readonly sessionDate: string;
    readonly gridNavFen: number;
    readonly controlNavFen: number;
    readonly deltaFen: number;
  }[];
  readonly identities: IdentityChecks;
}

export const DRAW_DOWN_LIMITS_PPM: readonly number[] = [100000, 200000, 300000];
export const UNDERWATER_LIMIT_SESSIONS: readonly number[] = [30, 60, 90];

/* --------------------------------------------------------------- canonical hash */

function canonicalJson(value: unknown): string {
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const entries = Object.keys(value as Record<string, unknown>)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`);
  return `{${entries.join(',')}}`;
}

export function sha256Of(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

/* ------------------------------------------------------------- daily buckets */

/**
 * Forward replay of the accepted journal into one end-of-session bucket per economic
 * session.  Cash balances are taken from the absolute values carried by fill commits;
 * reservation releases and dividend credits are applied as deltas.
 */
export function computeDailyBuckets(input: ArmInput): DailyBucket[] {
  const fixture = input.fixture;
  const initialCashFen = Number(fixture.initialization.initialCashFen);
  let availableCashFen = initialCashFen;
  let reservedCashFen = 0;
  let pendingCashFen = 0;
  let receivablesFen = 0;
  let cumulativeTradingFeesFen = 0;
  let cumulativeNetDividendsFen = 0;
  const buckets: DailyBucket[] = [];

  for (const event of input.events as readonly any[]) {
    const payload = event.payload ?? {};
    switch (event.kind) {
      case 'RESERVATION_CREATED': {
        const amount = Number(payload.availableCashDecreaseFen ?? 0);
        availableCashFen -= amount;
        reservedCashFen += amount;
        break;
      }
      case 'ORDER_FILL_COMMITTED': {
        const fill = payload.fill ?? {};
        if (typeof payload.availableCashAfterFen === 'number') {
          availableCashFen = Number(payload.availableCashAfterFen);
          reservedCashFen = Number(payload.reservedCashAfterFen ?? reservedCashFen);
        }
        cumulativeTradingFeesFen += Number(fill.costFen ?? 0);
        break;
      }
      case 'ORDER_NO_FILL_TERMINATED': {
        if (typeof payload.availableCashAfterFen === 'number') {
          availableCashFen = Number(payload.availableCashAfterFen);
          reservedCashFen = Number(payload.reservedCashAfterFen ?? reservedCashFen);
        }
        break;
      }
      case 'ORDER_TERMINATED': {
        const released = Number(payload.reservationReleasedFen ?? 0);
        availableCashFen += released;
        reservedCashFen -= released;
        break;
      }
      case 'COMPANY_ACTION_APPLIED': {
        const created = payload.createdReceivable;
        if (created) {
          const net = Number(created.netFen ?? 0);
          receivablesFen += net;
          cumulativeNetDividendsFen += net;
        }
        break;
      }
      case 'RECEIVABLE_TO_PENDING': {
        const net = Number(payload.netFen ?? 0);
        receivablesFen -= net;
        pendingCashFen += net;
        break;
      }
      case 'PENDING_CASH_CREDITED': {
        const net = Number(payload.netFen ?? 0);
        pendingCashFen -= net;
        availableCashFen += net;
        break;
      }
      case 'SESSION_CLOSED': {
        const navFen = Number(payload.navFen);
        const heldCoreFen = Number(payload.markedCoreFen ?? 0);
        const heldTacticalFen = Number(payload.markedTacticalFen ?? 0);
        const heldValueFen = heldCoreFen + heldTacticalFen;
        const occupancyFen = heldValueFen + reservedCashFen;
        buckets.push({
          sessionIndex: Number(payload.sessionIndex),
          sessionDate: String(payload.sessionDate),
          navFen,
          availableCashFen,
          reservedCashFen,
          pendingCashFen,
          receivablesFen,
          heldCoreFen,
          heldTacticalFen,
          heldValueFen,
          occupancyFen,
          occupancyRate: fraction(BigInt(occupancyFen), BigInt(navFen)),
          holdingRate: fraction(BigInt(heldValueFen), BigInt(navFen)),
          cumulativeTradingFeesFen,
          cumulativeNetDividendsFen,
        });
        break;
      }
      default:
        break;
    }
  }
  return buckets;
}

/* --------------------------------------------------------------- price pnl */

interface SleeveFlow {
  buyRawFen: number;
  sellRawFen: number;
  heldQty: Map<string, number>;
}

function emptySleeveFlow(): SleeveFlow {
  return { buyRawFen: 0, sellRawFen: 0, heldQty: new Map<string, number>() };
}

/**
 * Sleeve price PnL: realised raw notional + the raw valuation of the remaining position.
 * Fees are NOT deducted here; they are a separate identity term.
 *
 * The ending valuation is the engine's own end-of-window mark (the same numbers that
 * enter the final NAV), so the arm identity closes to the fen without re-marking.
 */
export function computeSleevePricePnl(input: ArmInput, marked: { coreFen: number; tacticalFen: number }): {
  core: { pricePnlFen: number; buyRawFen: number; sellRawFen: number; heldValueFen: number };
  tactical: { pricePnlFen: number; buyRawFen: number; sellRawFen: number; heldValueFen: number };
} {
  const sleeves: Record<string, SleeveFlow> = { core: emptySleeveFlow(), tactical: emptySleeveFlow() };
  for (const event of input.events as readonly any[]) {
    if (event.kind !== 'ORDER_FILL_COMMITTED') continue;
    const fill = event.payload?.fill ?? {};
    const sleeve = fill.sleeve === 'core' ? 'core' : 'tactical';
    const flow = sleeves[sleeve];
    const notional = Number(fill.rawNotionalFen ?? 0);
    if (fill.side === 'buy') {
      flow.buyRawFen += notional;
      flow.heldQty.set(fill.symbol, (flow.heldQty.get(fill.symbol) ?? 0) + Number(fill.qty ?? 0));
    } else {
      flow.sellRawFen += notional;
      flow.heldQty.set(fill.symbol, (flow.heldQty.get(fill.symbol) ?? 0) - Number(fill.qty ?? 0));
    }
  }
  const coreHeld = marked.coreFen;
  const tacticalHeld = marked.tacticalFen;
  return {
    core: {
      pricePnlFen: sleeves.core.sellRawFen - sleeves.core.buyRawFen + coreHeld,
      buyRawFen: sleeves.core.buyRawFen,
      sellRawFen: sleeves.core.sellRawFen,
      heldValueFen: coreHeld,
    },
    tactical: {
      pricePnlFen: sleeves.tactical.sellRawFen - sleeves.tactical.buyRawFen + tacticalHeld,
      buyRawFen: sleeves.tactical.buyRawFen,
      sellRawFen: sleeves.tactical.sellRawFen,
      heldValueFen: tacticalHeld,
    },
  };
}

/* --------------------------------------------------------------- drawdown */

export function computeDrawdown(
  navSeries: readonly number[],
  initialCashFen: number,
): { summary: DrawdownSummary; episodes: DrawdownEpisode[] } {
  let peakFen = initialCashFen;
  let peakIndex = -1;
  let maxDrawdown = fraction(0n, 1n);
  let bestPeakFen = initialCashFen;
  let bestPeakIndex = -1;
  let bestTroughFen = initialCashFen;
  let bestTroughIndex = -1;
  const episodes: DrawdownEpisode[] = [];
  let open: {
    peakFen: number;
    peakIndex: number;
    firstUnderwaterIndex: number;
    troughFen: number;
    troughIndex: number;
    underwaterSessions: number;
  } | null = null;

  for (let index = 0; index < navSeries.length; index += 1) {
    const nav = navSeries[index];
    if (nav < peakFen) {
      const drawdown = fraction(BigInt(peakFen - nav), BigInt(peakFen));
      if (fractionCompare(drawdown, maxDrawdown) > 0) {
        maxDrawdown = drawdown;
        bestPeakFen = peakFen;
        bestPeakIndex = peakIndex;
        bestTroughFen = nav;
        bestTroughIndex = index;
      }
      if (open === null) {
        open = {
          peakFen,
          peakIndex,
          firstUnderwaterIndex: index,
          troughFen: nav,
          troughIndex: index,
          underwaterSessions: 0,
        };
      }
      open.underwaterSessions += 1;
      if (nav < open.troughFen) {
        open.troughFen = nav;
        open.troughIndex = index;
      }
    } else {
      if (open !== null) {
        episodes.push({
          peakFen: open.peakFen,
          peakIndex: open.peakIndex,
          peakIsAnchor: open.peakIndex < 0,
          firstUnderwaterIndex: open.firstUnderwaterIndex,
          troughFen: open.troughFen,
          troughIndex: open.troughIndex,
          underwaterSessions: open.underwaterSessions,
          recoveryIndex: index,
          recoveryLagSessions: index - open.peakIndex,
          rightCensored: false,
        });
        open = null;
      }
      // An equal peak adopts the most recent session.
      if (nav >= peakFen) {
        peakFen = nav;
        peakIndex = index;
      }
    }
  }
  if (open !== null) {
    episodes.push({
      peakFen: open.peakFen,
      peakIndex: open.peakIndex,
      peakIsAnchor: open.peakIndex < 0,
      firstUnderwaterIndex: open.firstUnderwaterIndex,
      troughFen: open.troughFen,
      troughIndex: open.troughIndex,
      underwaterSessions: open.underwaterSessions,
      recoveryIndex: null,
      recoveryLagSessions: null,
      rightCensored: true,
    });
  }
  return {
    summary: {
      maxDrawdown,
      maxDrawdownDisplay: fractionToDisplay(maxDrawdown),
      peakFen: bestPeakFen,
      peakIndex: bestPeakIndex,
      troughFen: bestTroughFen,
      troughIndex: bestTroughIndex,
      peakIsAnchor: bestPeakIndex < 0,
    },
    episodes,
  };
}

export function computeUnderwaterSummary(episodes: readonly DrawdownEpisode[]): UnderwaterSummary {
  let longestCompleted = 0;
  let longestObserved = 0;
  let censored = 0;
  let currentLowerBound: number | null = null;
  for (const episode of episodes) {
    if (episode.underwaterSessions > longestObserved) longestObserved = episode.underwaterSessions;
    if (episode.rightCensored) {
      censored += 1;
      currentLowerBound = episode.underwaterSessions;
    } else if (episode.underwaterSessions > longestCompleted) {
      longestCompleted = episode.underwaterSessions;
    }
  }
  return {
    longestCompletedUnderwaterSessions: longestCompleted,
    longestObservedUnderwaterSessions: longestObserved,
    currentUnfinishedLowerBound: currentLowerBound,
    episodeCount: episodes.length,
    censoredEpisodeCount: censored,
  };
}

/* ---------------------------------------------------------------- nine grid */

export function computeNineGrid(
  drawdown: DrawdownSummary,
  episodes: readonly DrawdownEpisode[],
): NineGridCell[] {
  const cells: NineGridCell[] = [];
  for (const limitPpm of DRAW_DOWN_LIMITS_PPM) {
    for (const limit of UNDERWATER_LIMIT_SESSIONS) {
      const drawdownExceeded = fractionCompare(drawdown.maxDrawdown, fraction(BigInt(limitPpm), 1000000n)) > 0;
      const underwaterExceeded = episodes.some((episode) => episode.underwaterSessions > limit);
      let label: 'PASS' | 'FAIL' | 'UNKNOWN';
      let reason: string;
      if (drawdownExceeded) {
        label = 'FAIL';
        reason = `MAX_DRAWDOWN_EXCEEDS_${limitPpm}_PPM`;
      } else if (underwaterExceeded) {
        label = 'FAIL';
        reason = `UNDERWATER_SESSIONS_EXCEED_${limit}`;
      } else if (episodes.some((episode) => episode.rightCensored)) {
        label = 'UNKNOWN';
        reason = 'UNFINISHED_EPISODE_OBSERVED';
      } else {
        label = 'PASS';
        reason = 'ALL_EPISODES_COMPLETED_WITHIN_LIMITS';
      }
      cells.push({ drawdownLimitPpm: limitPpm, underwaterLimitSessions: limit, label, reason });
    }
  }
  return cells;
}

/* ------------------------------------------------------------- arm report */

export function computeArmReport(input: ArmInput): ArmReport {
  const fixture = input.fixture;
  const state = input.state;
  const daily = computeDailyBuckets(input);
  const initialCashFen = Number(fixture.initialization.initialCashFen);
  const finalNavFen = Number(state.sessionCloses[state.sessionCloses.length - 1].navFen);
  const netPnlFen = finalNavFen - initialCashFen;

  const finalBucket = daily[daily.length - 1];
  const sleeve = computeSleevePricePnl(input, {
    coreFen: finalBucket.heldCoreFen,
    tacticalFen: finalBucket.heldTacticalFen,
  });
  let tradingFeesFen = 0;
  for (const event of input.events as readonly any[]) {
    if (event.kind !== 'ORDER_FILL_COMMITTED') continue;
    tradingFeesFen += Number(event.payload?.fill?.costFen ?? 0);
  }
  let netDividendsFen = 0;
  for (const receivable of state.receivables as readonly any[]) {
    netDividendsFen += Number(receivable.netFen ?? 0);
  }
  const identityFen =
    sleeve.core.pricePnlFen + sleeve.tactical.pricePnlFen + netDividendsFen - tradingFeesFen - netPnlFen;

  let navConservationMaxErrorFen = 0;
  for (const bucket of daily) {
    const sum =
      bucket.availableCashFen +
      bucket.reservedCashFen +
      bucket.pendingCashFen +
      bucket.receivablesFen +
      bucket.heldValueFen;
    const error = sum - bucket.navFen;
    if (Math.abs(error) > Math.abs(navConservationMaxErrorFen)) navConservationMaxErrorFen = error;
  }
  const finalCashBucketErrorFen =
    finalBucket.availableCashFen +
      finalBucket.reservedCashFen -
      Number(state.availableCashFen) -
      Number(state.reservedCashFen);
  // The final marked holding value must equal the lots re-valued at the engine's own
  // last verified raw close; a tampered holding or mark breaks this identity.
  const marksBySymbol = new Map<string, number>();
  for (const policy of state.positionPolicies as readonly any[]) {
    if (policy.lastVerifiedRawCloseFen !== null && policy.lastVerifiedRawCloseFen !== undefined) {
      marksBySymbol.set(policy.symbol, Number(policy.lastVerifiedRawCloseFen));
    }
  }
  let lotsMarkedFen = 0;
  for (const lot of state.lots as readonly any[]) {
    const qty = Number(lot.qty ?? 0);
    if (qty <= 0) continue;
    lotsMarkedFen += qty * (marksBySymbol.get(lot.symbol) ?? 0);
  }
  const finalShareBucketErrorFen = finalBucket.heldValueFen - lotsMarkedFen;

  const navSeries = daily.map((bucket) => bucket.navFen);
  const drawdown = computeDrawdown(navSeries, initialCashFen);
  const underwater = computeUnderwaterSummary(drawdown.episodes);
  const nineGrid = computeNineGrid(drawdown.summary, drawdown.episodes);

  let rateSum = fraction(0n, 1n);
  let occupancySum = 0;
  let availableSum = 0;
  let reservedSum = 0;
  let heldSum = 0;
  let holdingRateSum = fraction(0n, 1n);
  let peakRate = fraction(-1n, 1n);
  let peakRateIndex = -1;
  for (const bucket of daily) {
    rateSum = fractionAdd(rateSum, bucket.occupancyRate);
    holdingRateSum = fractionAdd(holdingRateSum, bucket.holdingRate);
    occupancySum += bucket.occupancyFen;
    availableSum += bucket.availableCashFen;
    reservedSum += bucket.reservedCashFen;
    heldSum += bucket.heldValueFen;
    if (fractionCompare(bucket.occupancyRate, peakRate) > 0) {
      peakRate = bucket.occupancyRate;
      peakRateIndex = bucket.sessionIndex;
    }
  }
  const sessionCount = daily.length;
  // Equal weight over the observed sessions only.  The initial cash anchor is NOT a
  // session and never enters the denominator.
  const averageOccupancyRate = fraction(rateSum.num, rateSum.den * BigInt(sessionCount));
  const averageHoldingRate = fraction(holdingRateSum.num, holdingRateSum.den * BigInt(sessionCount));

  return {
    schemaVersion: METRICS_SCHEMA_VERSION,
    armId: String(fixture.armId),
    fixtureId: String(fixture.fixtureId),
    cellId: String(fixture.cellId),
    sessions: sessionCount,
    initialCashFen,
    finalNavFen,
    netPnlFen,
    daily,
    decomposition: {
      corePricePnlFen: sleeve.core.pricePnlFen,
      tacticalPricePnlFen: sleeve.tactical.pricePnlFen,
      netDividendsFen,
      tradingFeesFen,
      identityFen,
      identityOk: identityFen === 0,
    },
    occupancy: {
      sessionCount,
      averageOccupancyFen: fraction(BigInt(occupancySum), BigInt(sessionCount)),
      averageOccupancyFenDisplay: fractionToDisplay(fraction(BigInt(occupancySum), BigInt(sessionCount))),
      averageOccupancyRate,
      averageOccupancyRateDisplay: fractionToDisplay(averageOccupancyRate),
      peakOccupancyRate: peakRate,
      peakOccupancyRateDisplay: fractionToDisplay(peakRate),
      peakOccupancySessionIndex: peakRateIndex,
      averageAvailableCashFen: fraction(BigInt(availableSum), BigInt(sessionCount)),
      averageAvailableCashFenDisplay: fractionToDisplay(fraction(BigInt(availableSum), BigInt(sessionCount))),
      averageReservedCashFen: fraction(BigInt(reservedSum), BigInt(sessionCount)),
      averageReservedCashFenDisplay: fractionToDisplay(fraction(BigInt(reservedSum), BigInt(sessionCount))),
      averageHeldValueFen: fraction(BigInt(heldSum), BigInt(sessionCount)),
      averageHeldValueFenDisplay: fractionToDisplay(fraction(BigInt(heldSum), BigInt(sessionCount))),
      averageHoldingRate,
      averageHoldingRateDisplay: fractionToDisplay(averageHoldingRate),
      finalAvailableCashFen: finalBucket.availableCashFen,
      finalReservedCashFen: finalBucket.reservedCashFen,
      finalHeldValueFen: finalBucket.heldValueFen,
      finalNavFen,
      occupancySumFen: occupancySum,
      availableCashSumFen: availableSum,
      reservedCashSumFen: reservedSum,
      heldValueSumFen: heldSum,
    },
    drawdown: drawdown.summary,
    episodes: drawdown.episodes,
    underwater,
    nineGrid,
    identities: {
      pnlIdentityFen: identityFen,
      navConservationMaxErrorFen,
      finalCashBucketErrorFen,
      finalShareBucketErrorFen,
      allOk:
        identityFen === 0 &&
        navConservationMaxErrorFen === 0 &&
        finalCashBucketErrorFen === 0 &&
        finalShareBucketErrorFen === 0,
    },
  };
}

/* ------------------------------------------------------------ paired report */

export function computePairedReport(grid: ArmReport, control: ArmReport): PairedReport {
  const netIncrementFen = grid.finalNavFen - control.finalNavFen;
  const ratio = fraction(BigInt(netIncrementFen), BigInt(grid.initialCashFen));
  if (grid.initialCashFen !== control.initialCashFen) {
    throw new Error('PAIRED_INITIAL_CASH_MISMATCH');
  }
  if(grid.daily.length!==control.daily.length || grid.daily.some((d,i)=>d.sessionIndex!==i || control.daily[i].sessionIndex!==i || d.sessionDate!==control.daily[i].sessionDate)) throw new Error('PAIRED_DATE_INDEX_ALIGNMENT_MISMATCH');
  const gridDates = new Set(grid.daily.map((bucket) => bucket.sessionDate));
  const controlDates = new Set(control.daily.map((bucket) => bucket.sessionDate));
  for (const date of gridDates) {
    if (!controlDates.has(date)) throw new Error(`PAIRED_CONTROL_MISSING_DATE:${date}`);
  }
  for (const date of controlDates) {
    if (!gridDates.has(date)) throw new Error(`PAIRED_GRID_MISSING_DATE:${date}`);
  }
  const perSession: {
    sessionIndex: number;
    sessionDate: string;
    gridNavFen: number;
    controlNavFen: number;
    deltaFen: number;
  }[] = [];
  const gridByIndex = new Map(grid.daily.map((bucket) => [bucket.sessionIndex, bucket]));
  for (const bucket of control.daily) {
    const other = gridByIndex.get(bucket.sessionIndex);
    if (!other || other.sessionDate!==bucket.sessionDate) throw new Error('PAIRED_MISSING_MATCHING_DAY');
    perSession.push({
      sessionIndex: bucket.sessionIndex,
      sessionDate: bucket.sessionDate,
      gridNavFen: other.navFen,
      controlNavFen: bucket.navFen,
      deltaFen: other.navFen - bucket.navFen,
    });
  }
  const coreDelta = grid.decomposition.corePricePnlFen - control.decomposition.corePricePnlFen;
  const tacticalDelta = grid.decomposition.tacticalPricePnlFen - control.decomposition.tacticalPricePnlFen;
  const dividendDelta = grid.decomposition.netDividendsFen - control.decomposition.netDividendsFen;
  const feeDelta = grid.decomposition.tradingFeesFen - control.decomposition.tradingFeesFen;
  const identityFen = coreDelta + tacticalDelta + dividendDelta - feeDelta - netIncrementFen;
  return {
    schemaVersion: 'elg.grid-ablation.paired.v1',
    grid,
    control,
    netIncrementFen,
    netIncrementRatio: ratio,
    netIncrementRatioDisplay: fractionToDisplay(ratio),
    netIncrementPpm: Number((ratio.num * 1000000n) / ratio.den),
    components: {
      corePricePnlDeltaFen: coreDelta,
      tacticalPricePnlDeltaFen: tacticalDelta,
      netDividendsDeltaFen: dividendDelta,
      tradingFeesDeltaFen: feeDelta,
      identityFen,
      identityOk: identityFen === 0,
    },
    perSession,
    identities: {
      pnlIdentityFen: identityFen,
      navConservationMaxErrorFen: 0,
      finalCashBucketErrorFen: 0,
      finalShareBucketErrorFen: 0,
      allOk:
        identityFen === 0 &&
        grid.identities.allOk &&
        control.identities.allOk &&
        grid.sessions === control.sessions,
    },
  };
}
