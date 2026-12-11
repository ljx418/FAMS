/**
 * Independent audit of a grid-ablation arm report.
 *
 * This module deliberately re-derives every number with a DIFFERENT algorithm and a
 * different data source than `metrics.ts`.  It never imports `metrics.ts` and never
 * imports producer economics.  Sources are split on purpose:
 *
 *   - NAV and the end-of-window mark come from the projected state (`sessionCloses`),
 *     not from the journal events;
 *   - cash balances are accumulated as per-event DELTAS, not from the absolute
 *     `availableCashAfterFen` snapshots;
 *   - receivable / pending balances are reconstructed from the receivable life cycle
 *     (created / pending / credited session indices), not from event replay;
 *   - drawdown episodes are segmented as maximal underwater RUNS over a prefix-maximum
 *     array, not as a single-pass state machine.
 *
 * Contract: docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/844_GRID_ABLATION_FROZEN_CONTRACT.md
 */

export const AUDIT_SCHEMA_VERSION = 'elg.grid-ablation.independent-audit.v1';

export interface AuditRatio {
  readonly num: bigint;
  readonly den: bigint;
}

function absBig(value: bigint): bigint {
  return value < 0n ? -value : value;
}

function gcdBig(left: bigint, right: bigint): bigint {
  let a = absBig(left);
  let b = absBig(right);
  while (b !== 0n) {
    const rest = a % b;
    a = b;
    b = rest;
  }
  return a;
}

function makeRatio(num: bigint, den: bigint): AuditRatio {
  if (den === 0n) throw new Error('AUDIT_ZERO_DENOMINATOR');
  let n = num;
  let d = den;
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  const divisor = gcdBig(n, d);
  if (divisor > 1n) {
    n /= divisor;
    d /= divisor;
  }
  return { num: n, den: d };
}

/** Exact comparison by cross multiplication; never by display rounding. */
function ratioGreater(left: AuditRatio, right: AuditRatio): boolean {
  return left.num * right.den > right.num * left.den;
}

function ratioEqual(left: AuditRatio, right: AuditRatio): boolean {
  return left.num * right.den === right.num * left.den;
}

function ratioAdd(left: AuditRatio, right: AuditRatio): AuditRatio {
  return makeRatio(left.num * right.den + right.num * left.den, left.den * right.den);
}

function ratioDisplay(value: AuditRatio): number {
  return Number((value.num * 1000000000n) / value.den) / 1e9;
}

/** Strict persisted-fraction parser: canonical integer strings or BigInt, den > 0, exact. */
export function parsePersistedFraction(value: unknown, where: string): AuditRatio {
  if (value === null || typeof value !== 'object') throw new Error(`PERSISTED_FRACTION_MISSING:${where}`);
  const record = value as Record<string, unknown>;
  const rawNum = record.num;
  const rawDen = record.den;
  let num: bigint;
  let den: bigint;
  if (typeof rawNum === 'bigint' && typeof rawDen === 'bigint') {
    num = rawNum;
    den = rawDen;
  } else if (typeof rawNum === 'string' && typeof rawDen === 'string') {
    if (!/^(0|-[1-9][0-9]*|[1-9][0-9]*)$/.test(rawNum) || !/^[1-9][0-9]*$/.test(rawDen)) {
      throw new Error(`PERSISTED_FRACTION_NOT_INTEGER:${where}`);
    }
    if (/^[0-9]+$/.test(rawNum) && rawNum.length > 1 && rawNum.startsWith('0')) {
      throw new Error(`PERSISTED_FRACTION_NOT_CANONICAL:${where}`);
    }
    if (/^[0-9]+$/.test(rawDen) && rawDen.length > 1 && rawDen.startsWith('0')) {
      throw new Error(`PERSISTED_FRACTION_NOT_CANONICAL:${where}`);
    }
    num = BigInt(rawNum);
    den = BigInt(rawDen);
  } else {
    throw new Error(`PERSISTED_FRACTION_NOT_INTEGER:${where}`);
  }
  if (den === 0n) throw new Error(`PERSISTED_FRACTION_ZERO_DENOMINATOR:${where}`);
  if (den < 0n) throw new Error(`PERSISTED_FRACTION_NEGATIVE_DENOMINATOR:${where}`);
  const ratio = makeRatio(num, den);
  if (ratio.num !== num || ratio.den !== den) {
    throw new Error(`PERSISTED_FRACTION_NOT_REDUCED:${where}`);
  }
  return ratio;
}

export interface AuditDailyRow {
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
  readonly occupancyRate: AuditRatio;
  readonly holdingRate: AuditRatio;
  readonly cumulativeTradingFeesFen: number;
  readonly cumulativeNetDividendsFen: number;
}

export interface AuditEpisode {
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

export interface AuditResult {
  readonly schemaVersion: string;
  readonly armId: string;
  readonly fixtureId: string;
  readonly cellId: string;
  readonly sessions: number;
  readonly initialCashFen: number;
  readonly finalNavFen: number;
  readonly netPnlFen: number;
  readonly daily: readonly AuditDailyRow[];
  readonly corePricePnlFen: number;
  readonly averageOccupancyFen: AuditRatio;
  readonly averageAvailableCashFen: AuditRatio;
  readonly averageReservedCashFen: AuditRatio;
  readonly averageHeldValueFen: AuditRatio;
  readonly averageHoldingRate: AuditRatio;
  readonly occupancySumFen: number;
  readonly availableCashSumFen: number;
  readonly reservedCashSumFen: number;
  readonly heldValueSumFen: number;
  readonly tacticalPricePnlFen: number;
  readonly netDividendsFen: number;
  readonly tradingFeesFen: number;
  readonly identityFen: number;
  readonly feeLedgerMismatchFen: number;
  readonly maxDrawdown: AuditRatio;
  readonly peakFen: number;
  readonly peakIndex: number;
  readonly troughFen: number;
  readonly troughIndex: number;
  readonly episodes: readonly AuditEpisode[];
  readonly longestCompletedUnderwaterSessions: number;
  readonly longestObservedUnderwaterSessions: number;
  readonly currentUnfinishedLowerBound: number | null;
  readonly averageOccupancyRate: AuditRatio;
  readonly peakOccupancyRate: AuditRatio;
  readonly peakOccupancySessionIndex: number;
  readonly finalAvailableCashFen: number;
  readonly finalReservedCashFen: number;
  readonly finalHeldValueFen: number;
  readonly nineGrid: readonly {
    readonly drawdownLimitPpm: number;
    readonly underwaterLimitSessions: number;
    readonly label: 'PASS' | 'FAIL' | 'UNKNOWN';
  }[];
  readonly navConservationMaxErrorFen: number;
  readonly finalCashBucketErrorFen: number;
  readonly lotsMarkedErrorFen: number;
}

/** Rebuild the receivable and pending balances from the receivable life cycle. */
function receivableBalances(
  receivables: readonly any[],
  sessionCount: number,
): { receivables: number[]; pending: number[] } {
  const receivableBySession = new Array<number>(sessionCount).fill(0);
  const pendingBySession = new Array<number>(sessionCount).fill(0);
  for (const receivable of receivables) {
    const net = Number(receivable.netFen ?? 0);
    const created = Number(receivable.createdSessionIndex);
    const pending = receivable.pendingSessionIndex === null || receivable.pendingSessionIndex === undefined
      ? null
      : Number(receivable.pendingSessionIndex);
    const credited = receivable.creditedSessionIndex === null || receivable.creditedSessionIndex === undefined
      ? null
      : Number(receivable.creditedSessionIndex);
    for (let session = 0; session < sessionCount; session += 1) {
      const createdHere = created <= session;
      const stillReceivable = pending === null ? true : pending > session;
      if (createdHere && stillReceivable) receivableBySession[session] += net;
      const pendingHere = pending !== null && pending <= session;
      const stillPending = credited === null ? true : credited > session;
      if (pendingHere && stillPending) pendingBySession[session] += net;
    }
  }
  return { receivables: receivableBySession, pending: pendingBySession };
}

export function auditArm(input: {
  readonly fixture: any;
  readonly events: readonly any[];
  readonly state: any;
}): AuditResult {
  const fixture = input.fixture;
  const state = input.state;
  const closes = state.sessionCloses as readonly any[];
  const sessionCount = closes.length;
  const initialCashFen = Number(fixture.initialization.initialCashFen);

  // ---- cash balances accumulated as deltas -------------------------------------------
  let availableCashFen = initialCashFen;
  let reservedCashFen = 0;
  const availableBySession = new Array<number>(sessionCount).fill(0);
  const reservedBySession = new Array<number>(sessionCount).fill(0);
  const sessionIndexByDate = new Map<string, number>();
  closes.forEach((close, index) => sessionIndexByDate.set(String(close.sessionDate), index));
  let cursor = -1;
  for (const event of input.events as readonly any[]) {
    const payload = event.payload ?? {};
    const index = typeof event.sessionIndex === 'number' ? event.sessionIndex : undefined;
    if (index !== undefined && index >= 0 && index < sessionCount) cursor = index;
    if (event.kind === 'RESERVATION_CREATED') {
      const amount = Number(payload.availableCashDecreaseFen ?? 0);
      availableCashFen -= amount;
      reservedCashFen += amount;
    } else if (event.kind === 'ORDER_FILL_COMMITTED' || event.kind === 'ORDER_NO_FILL_TERMINATED') {
      if (typeof payload.availableCashAfterFen === 'number') {
        availableCashFen += Number(payload.availableCashAfterFen) - Number(payload.availableCashBeforeFen);
        reservedCashFen += Number(payload.reservedCashAfterFen) - Number(payload.reservedCashBeforeFen);
      }
    } else if (event.kind === 'ORDER_TERMINATED') {
      const released = Number(payload.reservationReleasedFen ?? 0);
      availableCashFen += released;
      reservedCashFen -= released;
    } else if (event.kind === 'PENDING_CASH_CREDITED') {
      availableCashFen += Number(payload.netFen ?? 0);
    }
    if (cursor >= 0) {
      availableBySession[cursor] = availableCashFen;
      reservedBySession[cursor] = reservedCashFen;
    }
  }

  const balances = receivableBalances(state.receivables as readonly any[], sessionCount);
  // Cumulative traded fees and cumulative confirmed net dividends, per session.
  const feeBySession = new Array<number>(sessionCount).fill(0);
  const dividendBySession = new Array<number>(sessionCount).fill(0);
  for (const event of input.events as readonly any[]) {
    if (event.kind !== 'ORDER_FILL_COMMITTED') continue;
    const index = typeof event.sessionIndex === 'number' ? event.sessionIndex : -1;
    if (index < 0 || index >= sessionCount) continue;
    feeBySession[index] += Number(event.payload?.fill?.costFen ?? 0);
  }
  {
    let feeRunning = 0;
    for (let index = 0; index < sessionCount; index += 1) {
      feeRunning += feeBySession[index];
      feeBySession[index] = feeRunning;
    }
    let running = 0;
    for (const receivable of state.receivables as readonly any[]) {
      const created = Number(receivable.createdSessionIndex);
      const net = Number(receivable.netFen ?? 0);
      if (created >= 0 && created < sessionCount) dividendBySession[created] += net;
    }
    for (let index = 0; index < sessionCount; index += 1) {
      running += dividendBySession[index];
      dividendBySession[index] = running;
    }
  }

  const daily: AuditDailyRow[] = [];
  let navConservationMaxErrorFen = 0;
  for (let index = 0; index < sessionCount; index += 1) {
    const close = closes[index];
    const heldCoreFen = Number(close.markedCoreFen ?? 0);
    const heldTacticalFen = Number(close.markedTacticalFen ?? 0);
    const heldValueFen = heldCoreFen + heldTacticalFen;
    const occupancyFen = heldValueFen + reservedBySession[index];
    daily.push({
      sessionIndex: index,
      sessionDate: String(close.sessionDate),
      navFen: Number(close.navFen),
      availableCashFen: availableBySession[index],
      reservedCashFen: reservedBySession[index],
      pendingCashFen: balances.pending[index],
      receivablesFen: balances.receivables[index],
      heldCoreFen,
      heldTacticalFen,
      heldValueFen,
      occupancyFen,
      occupancyRate: makeRatio(BigInt(occupancyFen), BigInt(Number(close.navFen))),
      holdingRate: makeRatio(BigInt(heldValueFen), BigInt(Number(close.navFen))),
      cumulativeTradingFeesFen: feeBySession[index],
      cumulativeNetDividendsFen: dividendBySession[index],
    });
    const sum =
      availableBySession[index] +
      reservedBySession[index] +
      balances.pending[index] +
      balances.receivables[index] +
      heldValueFen;
    const error = sum - Number(close.navFen);
    if (Math.abs(error) > Math.abs(navConservationMaxErrorFen)) navConservationMaxErrorFen = error;
  }

  // ---- PnL decomposition from the projected state ------------------------------------
  let coreBuy = 0;
  let coreSell = 0;
  let tacticalBuy = 0;
  let tacticalSell = 0;
  for (const fill of state.fills as readonly any[]) {
    const notional = Number(fill.rawNotionalFen ?? 0);
    if (fill.sleeve === 'core') {
      if (fill.side === 'buy') coreBuy += notional;
      else coreSell += notional;
    } else {
      if (fill.side === 'buy') tacticalBuy += notional;
      else tacticalSell += notional;
    }
  }
  const marksBySymbol = new Map<string, number>();
  for (const policy of state.positionPolicies as readonly any[]) {
    if (policy.lastVerifiedRawCloseFen !== null && policy.lastVerifiedRawCloseFen !== undefined) {
      marksBySymbol.set(policy.symbol, Number(policy.lastVerifiedRawCloseFen));
    }
  }
  let coreHeld = 0;
  let tacticalHeld = 0;
  for (const lot of state.lots as readonly any[]) {
    const qty = Number(lot.qty ?? 0);
    if (qty <= 0) continue;
    const mark = marksBySymbol.get(lot.symbol) ?? 0;
    if (lot.sleeve === 'core') coreHeld += qty * mark;
    else tacticalHeld += qty * mark;
  }
  const corePricePnlFen = coreSell - coreBuy + coreHeld;
  const tacticalPricePnlFen = tacticalSell - tacticalBuy + tacticalHeld;
  const netDividendsFen = (state.receivables as readonly any[]).reduce(
    (total, receivable) => total + Number(receivable.netFen ?? 0),
    0,
  );
  const tradingFeesFen = Number(state.cumulativeCostFen ?? 0);
  // The journal ledger and the projected state must agree on the traded fees.
  let journalFeesFen = 0;
  for (const event of input.events as readonly any[]) {
    if (event.kind !== 'ORDER_FILL_COMMITTED') continue;
    journalFeesFen += Number(event.payload?.fill?.costFen ?? 0);
  }
  const feeLedgerMismatchFen = journalFeesFen - tradingFeesFen;
  const finalNavFen = Number(closes[sessionCount - 1].navFen);
  const netPnlFen = finalNavFen - initialCashFen;
  const identityFen =
    corePricePnlFen + tacticalPricePnlFen + netDividendsFen - tradingFeesFen - netPnlFen + feeLedgerMismatchFen;

  // ---- drawdown by prefix maximum and maximal underwater runs -------------------------
  const navs = daily.map((row) => row.navFen);
  const prefixMax: number[] = new Array<number>(sessionCount).fill(0);
  const prefixPeakIndex: number[] = new Array<number>(sessionCount).fill(-1);
  let runningPeak = initialCashFen;
  let runningPeakIndex = -1;
  for (let index = 0; index < sessionCount; index += 1) {
    if (navs[index] >= runningPeak) {
      runningPeak = navs[index];
      runningPeakIndex = index;
    }
    prefixMax[index] = runningPeak;
    prefixPeakIndex[index] = runningPeakIndex;
  }
  const episodes: AuditEpisode[] = [];
  let maxDrawdown = makeRatio(0n, 1n);
  let bestPeakFen = initialCashFen;
  let bestPeakIndex = -1;
  let bestTroughFen = initialCashFen;
  let bestTroughIndex = -1;
  for (let index = 0; index < sessionCount; index += 1) {
    if (navs[index] < prefixMax[index]) {
      const candidate = makeRatio(BigInt(prefixMax[index] - navs[index]), BigInt(prefixMax[index]));
      if (ratioGreater(candidate, maxDrawdown)) {
        maxDrawdown = candidate;
        bestPeakFen = prefixMax[index];
        bestPeakIndex = prefixPeakIndex[index];
        bestTroughFen = navs[index];
        bestTroughIndex = index;
      }
    }
  }
  let runStart = -1;
  for (let index = 0; index <= sessionCount; index += 1) {
    const underwater = index < sessionCount && navs[index] < prefixMax[index];
    if (underwater && runStart < 0) runStart = index;
    if (!underwater && runStart >= 0) {
      const last = index - 1;
      let troughFen = navs[runStart];
      let troughIndex = runStart;
      for (let cursor = runStart; cursor <= last; cursor += 1) {
        if (navs[cursor] < troughFen) {
          troughFen = navs[cursor];
          troughIndex = cursor;
        }
      }
      const peakFen = prefixMax[runStart];
      const peakIndex = prefixPeakIndex[runStart];
      const recovered = index < sessionCount && navs[index] >= peakFen;
      episodes.push({
        peakFen,
        peakIndex,
        peakIsAnchor: peakIndex < 0,
        firstUnderwaterIndex: runStart,
        troughFen,
        troughIndex,
        underwaterSessions: last - runStart + 1,
        recoveryIndex: recovered ? index : null,
        recoveryLagSessions: recovered ? index - peakIndex : null,
        rightCensored: !recovered,
      });
      runStart = -1;
    }
  }

  let longestCompleted = 0;
  let longestObserved = 0;
  let currentLowerBound: number | null = null;
  for (const episode of episodes) {
    if (episode.underwaterSessions > longestObserved) longestObserved = episode.underwaterSessions;
    if (episode.rightCensored) currentLowerBound = episode.underwaterSessions;
    else if (episode.underwaterSessions > longestCompleted) longestCompleted = episode.underwaterSessions;
  }

  // ---- nine grid, recomputed from the audit's own numbers -----------------------------
  const nineGrid: {
    drawdownLimitPpm: number;
    underwaterLimitSessions: number;
    label: 'PASS' | 'FAIL' | 'UNKNOWN';
  }[] = [];
  for (const limitPpm of [100000, 200000, 300000]) {
    for (const limit of [30, 60, 90]) {
      const limitRatio = makeRatio(BigInt(limitPpm), 1000000n);
      const drawdownExceeded = ratioGreater(maxDrawdown, limitRatio);
      const underwaterExceeded = episodes.some((episode) => episode.underwaterSessions > limit);
      let label: 'PASS' | 'FAIL' | 'UNKNOWN';
      if (drawdownExceeded || underwaterExceeded) label = 'FAIL';
      else if (episodes.some((episode) => episode.rightCensored)) label = 'UNKNOWN';
      else label = 'PASS';
      nineGrid.push({ drawdownLimitPpm: limitPpm, underwaterLimitSessions: limit, label });
    }
  }

  // ---- occupancy summary ---------------------------------------------------------------
  let rateSum = makeRatio(0n, 1n);
  let occupancySum = 0;
  let availableSum = 0;
  let reservedSum = 0;
  let heldSum = 0;
  let peakRate = makeRatio(-1n, 1n);
  let peakRateIndex = -1;
  for (const row of daily) {
    rateSum = ratioAdd(rateSum, row.occupancyRate);
    occupancySum += row.occupancyFen;
    availableSum += row.availableCashFen;
    reservedSum += row.reservedCashFen;
    heldSum += row.heldValueFen;
    if (ratioGreater(row.occupancyRate, peakRate)) {
      peakRate = row.occupancyRate;
      peakRateIndex = row.sessionIndex;
    }
  }
  const averageOccupancyRate = makeRatio(rateSum.num, rateSum.den * BigInt(sessionCount));
  const averageOccupancyFen = makeRatio(BigInt(occupancySum), BigInt(sessionCount));
  const averageAvailableCashFen = makeRatio(BigInt(availableSum), BigInt(sessionCount));
  const averageReservedCashFen = makeRatio(BigInt(reservedSum), BigInt(sessionCount));
  const averageHeldValueFen = makeRatio(BigInt(heldSum), BigInt(sessionCount));
  const holdingRateSum = (() => {
    let total = makeRatio(0n, 1n);
    for (const row of daily) total = ratioAdd(total, row.holdingRate);
    return total;
  })();
  const averageHoldingRate = makeRatio(holdingRateSum.num, holdingRateSum.den * BigInt(sessionCount));

  const finalRow = daily[sessionCount - 1];
  const finalCashBucketErrorFen =
    finalRow.availableCashFen + finalRow.reservedCashFen - Number(state.availableCashFen) - Number(state.reservedCashFen);
  const lotsMarkedErrorFen = finalRow.heldValueFen - (coreHeld + tacticalHeld);

  return {
    schemaVersion: AUDIT_SCHEMA_VERSION,
    armId: String(fixture.armId),
    fixtureId: String(fixture.fixtureId),
    cellId: String(fixture.cellId),
    sessions: sessionCount,
    initialCashFen,
    finalNavFen,
    netPnlFen,
    daily,
    corePricePnlFen,
    tacticalPricePnlFen,
    netDividendsFen,
    tradingFeesFen,
    identityFen,
    feeLedgerMismatchFen,
    maxDrawdown,
    peakFen: bestPeakFen,
    peakIndex: bestPeakIndex,
    troughFen: bestTroughFen,
    troughIndex: bestTroughIndex,
    episodes,
    longestCompletedUnderwaterSessions: longestCompleted,
    longestObservedUnderwaterSessions: longestObserved,
    currentUnfinishedLowerBound: currentLowerBound,
    averageOccupancyRate,
    peakOccupancyRate: peakRate,
    peakOccupancySessionIndex: peakRateIndex,
    averageOccupancyFen,
    averageAvailableCashFen,
    averageReservedCashFen,
    averageHeldValueFen,
    averageHoldingRate,
    occupancySumFen: occupancySum,
    availableCashSumFen: availableSum,
    reservedCashSumFen: reservedSum,
    heldValueSumFen: heldSum,
    finalAvailableCashFen: finalRow.availableCashFen,
    finalReservedCashFen: finalRow.reservedCashFen,
    finalHeldValueFen: finalRow.heldValueFen,
    nineGrid,
    navConservationMaxErrorFen,
    finalCashBucketErrorFen,
    lotsMarkedErrorFen,
  };
}

/* ------------------------------------------------------------------ report audit */

function toRatio(value: { num: bigint; den: bigint }): AuditRatio {
  return parsePersistedFraction(value, 'persistedRatio');
}

export interface AuditFinding {
  readonly field: string;
  readonly expected: string;
  readonly actual: string;
}

/** Compare an independently derived tree, including every persisted fraction and display. */
function compareTree(expected: any, actual: any, field: string, findings: AuditFinding[]): void {
  const push = (e: unknown, a: unknown): void => { findings.push({ field, expected: String(e), actual: String(a) }); };
  if (expected !== null && typeof expected === 'object' && 'num' in expected && 'den' in expected) {
    try {
      const e = parsePersistedFraction(expected, field);
      const a = parsePersistedFraction(actual, field);
      if (!ratioEqual(e, a)) push(`${e.num}/${e.den}`, `${a.num}/${a.den}`);
    } catch (error) { push('canonical exact fraction', error); }
    return;
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) { push(`array length ${expected.length}`, actual?.length); return; }
    expected.forEach((value, index) => compareTree(value, actual[index], `${field}[${index}]`, findings));
    return;
  }
  if (expected !== null && typeof expected === 'object') {
    if (actual === null || typeof actual !== 'object') { push('object', actual); return; }
    for (const key of Object.keys(expected)) compareTree(expected[key], actual[key], field ? `${field}.${key}` : key, findings);
    return;
  }
  if (expected !== actual) push(expected, actual);
}

export function auditReport(
  report: any,
  input: { readonly fixture: any; readonly events: readonly any[]; readonly state: any },
): AuditFinding[] {
  const a = auditArm(input);
  const findings: AuditFinding[] = [];
  // Report construction here uses only the audit's independent cash/state/prefix-max algorithm.
  const expected = {
    schemaVersion: 'elg.grid-ablation.metrics.v1',
    armId:a.armId, fixtureId:a.fixtureId, cellId:a.cellId, sessions:a.sessions,
    initialCashFen:a.initialCashFen, finalNavFen:a.finalNavFen, netPnlFen:a.netPnlFen,
    daily:a.daily,
    decomposition:{corePricePnlFen:a.corePricePnlFen,tacticalPricePnlFen:a.tacticalPricePnlFen,
      netDividendsFen:a.netDividendsFen,tradingFeesFen:a.tradingFeesFen,identityFen:a.identityFen,identityOk:a.identityFen===0},
    occupancy:{sessionCount:a.sessions,averageOccupancyFen:a.averageOccupancyFen,averageOccupancyFenDisplay:ratioDisplay(a.averageOccupancyFen),
      averageOccupancyRate:a.averageOccupancyRate,averageOccupancyRateDisplay:ratioDisplay(a.averageOccupancyRate),
      peakOccupancyRate:a.peakOccupancyRate,peakOccupancyRateDisplay:ratioDisplay(a.peakOccupancyRate),peakOccupancySessionIndex:a.peakOccupancySessionIndex,
      averageAvailableCashFen:a.averageAvailableCashFen,averageAvailableCashFenDisplay:ratioDisplay(a.averageAvailableCashFen),
      averageReservedCashFen:a.averageReservedCashFen,averageReservedCashFenDisplay:ratioDisplay(a.averageReservedCashFen),
      averageHeldValueFen:a.averageHeldValueFen,averageHeldValueFenDisplay:ratioDisplay(a.averageHeldValueFen),
      averageHoldingRate:a.averageHoldingRate,averageHoldingRateDisplay:ratioDisplay(a.averageHoldingRate),
      finalAvailableCashFen:a.finalAvailableCashFen,finalReservedCashFen:a.finalReservedCashFen,finalHeldValueFen:a.finalHeldValueFen,
      finalNavFen:a.finalNavFen,occupancySumFen:a.occupancySumFen,availableCashSumFen:a.availableCashSumFen,
      reservedCashSumFen:a.reservedCashSumFen,heldValueSumFen:a.heldValueSumFen},
    drawdown:{maxDrawdown:a.maxDrawdown,maxDrawdownDisplay:ratioDisplay(a.maxDrawdown),peakFen:a.peakFen,peakIndex:a.peakIndex,
      troughFen:a.troughFen,troughIndex:a.troughIndex,peakIsAnchor:a.peakIndex<0},
    episodes:a.episodes,
    underwater:{longestCompletedUnderwaterSessions:a.longestCompletedUnderwaterSessions,longestObservedUnderwaterSessions:a.longestObservedUnderwaterSessions,
      currentUnfinishedLowerBound:a.currentUnfinishedLowerBound,episodeCount:a.episodes.length,censoredEpisodeCount:a.episodes.filter(e=>e.rightCensored).length},
    nineGrid:a.nineGrid.map(c=>({...c,reason:ratioGreater(a.maxDrawdown,makeRatio(BigInt(c.drawdownLimitPpm),1000000n))
      ? `MAX_DRAWDOWN_EXCEEDS_${c.drawdownLimitPpm}_PPM`
      : a.episodes.some(e=>e.underwaterSessions>c.underwaterLimitSessions) ? `UNDERWATER_SESSIONS_EXCEED_${c.underwaterLimitSessions}`
      : a.episodes.some(e=>e.rightCensored) ? 'UNFINISHED_EPISODE_OBSERVED' : 'ALL_EPISODES_COMPLETED_WITHIN_LIMITS'})),
    identities:{pnlIdentityFen:a.identityFen,navConservationMaxErrorFen:a.navConservationMaxErrorFen,
      finalCashBucketErrorFen:a.finalCashBucketErrorFen,finalShareBucketErrorFen:a.lotsMarkedErrorFen,
      allOk:[a.identityFen,a.navConservationMaxErrorFen,a.finalCashBucketErrorFen,a.lotsMarkedErrorFen,a.feeLedgerMismatchFen].every(n=>n===0)}
  };
  compareTree(expected,report,'',findings);
  for(const [field,error] of Object.entries({pnl:a.identityFen,nav:a.navConservationMaxErrorFen,cash:a.finalCashBucketErrorFen,shares:a.lotsMarkedErrorFen,fees:a.feeLedgerMismatchFen})) {
    if(error!==0) findings.push({field:`mandatoryZero.${field}`,expected:'0',actual:String(error)});
  }
  if(a.sessions!==input.fixture.sessions.length) findings.push({field:'mandatorySessionCount',expected:String(input.fixture.sessions.length),actual:String(a.sessions)});
  a.daily.forEach((row,index)=>{
    if(row.sessionDate!==input.fixture.sessions[index]?.sessionDate || row.sessionIndex!==input.fixture.sessions[index]?.sessionIndex)
      findings.push({field:`mandatorySessionIdentity[${index}]`,expected:String(input.fixture.sessions[index]?.sessionDate),actual:row.sessionDate});
  });
  return findings;
}

/* -------------------------------------------------------------- paired audit */

export interface PairedAuditInput {
  readonly report: any;
  readonly grid: { readonly fixture: any; readonly events: readonly any[]; readonly state: any };
  readonly control: { readonly fixture: any; readonly events: readonly any[]; readonly state: any };
}

/**
 * Independent paired verification.  Both arms are audited on their own, and the paired
 * block is re-derived from the two audited arms.  A missing date or a missing day is a
 * finding; it is never filled with zero.
 */
export function auditPairedReport(input: PairedAuditInput): AuditFinding[] {
  const findings: AuditFinding[] = [];
  const push = (field: string, expected: unknown, actual: unknown): void => {
    findings.push({ field, expected: String(expected), actual: String(actual) });
  };
  const same = (field: string, expected: unknown, actual: unknown): void => {
    if (String(expected) !== String(actual)) push(field, expected, actual);
  };

  const gridReport = input.report?.grid;
  const controlReport = input.report?.control;
  const paired = input.report?.paired;
  if (!gridReport || !controlReport || !paired) {
    push('paired.reportShape', 'grid, control and paired blocks', 'missing');
    return findings;
  }
  findings.push(...auditReport(gridReport, input.grid));
  findings.push(...auditReport(controlReport, input.control));

  same('paired.initialCashFen', gridReport.initialCashFen, controlReport.initialCashFen);
  same('paired.gridSessions', gridReport.sessions, controlReport.sessions);
  same('paired.controlSessions', controlReport.sessions, gridReport.sessions);

  const gridDaily = (gridReport.daily ?? []) as readonly any[];
  const controlDaily = (controlReport.daily ?? []) as readonly any[];
  if (gridDaily.length !== controlDaily.length) {
    push('paired.dayCount', gridDaily.length, controlDaily.length);
  }
  const perSession = (paired.perSession ?? []) as readonly any[];
  if (perSession.length !== gridDaily.length || perSession.length !== controlDaily.length) {
    push('paired.perSessionCount', gridDaily.length, perSession.length);
  }
  const count = Math.min(gridDaily.length, controlDaily.length, perSession.length);
  for (let index = 0; index < count; index += 1) {
    const gridDay = gridDaily[index];
    const controlDay = controlDaily[index];
    const session = perSession[index];
    same(`paired.day[${index}].date`, gridDay.sessionDate, controlDay.sessionDate);
    same(`paired.day[${index}].sessionDate`, gridDay.sessionDate, session.sessionDate);
    same(`paired.day[${index}].sessionIndex`, gridDay.sessionIndex, session.sessionIndex);
    same(`paired.day[${index}].gridNavFen`, gridDay.navFen, session.gridNavFen);
    same(`paired.day[${index}].controlNavFen`, controlDay.navFen, session.controlNavFen);
    same(`paired.day[${index}].deltaFen`, gridDay.navFen - controlDay.navFen, session.deltaFen);
  }

  const netIncrement = gridReport.finalNavFen - controlReport.finalNavFen;
  same('paired.netIncrementFen', netIncrement, paired.netIncrementFen);
  const gridDecomp = gridReport.decomposition ?? {};
  const controlDecomp = controlReport.decomposition ?? {};
  const components = paired.components ?? {};
  same('paired.components.corePricePnlDeltaFen', gridDecomp.corePricePnlFen - controlDecomp.corePricePnlFen, components.corePricePnlDeltaFen);
  same('paired.components.tacticalPricePnlDeltaFen', gridDecomp.tacticalPricePnlFen - controlDecomp.tacticalPricePnlFen, components.tacticalPricePnlDeltaFen);
  same('paired.components.netDividendsDeltaFen', gridDecomp.netDividendsFen - controlDecomp.netDividendsFen, components.netDividendsDeltaFen);
  same('paired.components.tradingFeesDeltaFen', gridDecomp.tradingFeesFen - controlDecomp.tradingFeesFen, components.tradingFeesDeltaFen);
  same(
    'paired.components.identityFen',
    gridDecomp.corePricePnlFen - controlDecomp.corePricePnlFen +
      (gridDecomp.tacticalPricePnlFen - controlDecomp.tacticalPricePnlFen) +
      (gridDecomp.netDividendsFen - controlDecomp.netDividendsFen) -
      (gridDecomp.tradingFeesFen - controlDecomp.tradingFeesFen) -
      netIncrement,
    components.identityFen,
  );
  same('paired.components.identityOk', components.identityFen === 0, components.identityOk);
  if (components.identityOk !== true) push('paired.mandatoryIdentity', 'identityOk true', components.identityOk);

  const independentGrid = auditArm(input.grid);
  const independentControl = auditArm(input.control);
  const ratio = makeRatio(BigInt(independentGrid.finalNavFen-independentControl.finalNavFen),BigInt(independentGrid.initialCashFen));
  compareTree({schemaVersion:'elg.grid-ablation.paired.v1',netIncrementRatio:ratio,
    netIncrementRatioDisplay:ratioDisplay(ratio),netIncrementPpm:Number(ratio.num*1000000n/ratio.den),
    identities:{pnlIdentityFen:0,navConservationMaxErrorFen:0,finalCashBucketErrorFen:0,finalShareBucketErrorFen:0,allOk:true}},paired,'paired',findings);
  compareTree(gridReport,paired.grid,'paired.grid',findings);
  compareTree(controlReport,paired.control,'paired.control',findings);
    // The denominator of every mean is the observed session count of that arm.
  same('paired.gridMeanDenominator', gridReport.occupancy?.sessionCount, gridDaily.length);
  same('paired.controlMeanDenominator', controlReport.occupancy?.sessionCount, controlDaily.length);
  return findings;
}
