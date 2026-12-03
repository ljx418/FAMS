/**
 * Actual account performance — pure read model.
 *
 * Contract: FAMS mainline integration contract v1.1 section 6 (实仓投影与指标方法 v1) and
 * the R1 addendum sections 3 and 4.
 *
 * This module is a pure function over already-confirmed facts. It never reads a database,
 * never calls a market data provider, never rebuilds a history and never modifies the facts
 * it consumes. Every metric is either available with a value, or it carries a status and a
 * reason; `null` is never used to mean "missing" and `0` is never used to mean "unknown".
 *
 * Method summary (frozen):
 *  - The interval is [start, end] in Asia/Shanghai. The endpoints are the post valuations
 *    at the boundary instants. A source declares which exact post fact each boundary uses
 *    (`endpointMapping`); the model never rewrites a fact timestamp and never substitutes a
 *    neighbouring day. Without a declared mapping the date labels are used and the coverage
 *    note says so.
 *  - External flows are counted over (start, end].
 *  - The time-weighted return uses every real observation: each segment runs from the
 *    previous post value to the next post value, and a flow inserts a cut point whose
 *    segment runs to the pre value at the flow instant. At a cut point the identity
 *    post = pre + signed flow must hold within the amount tolerance.
 *  - A segment whose base is <= 0 is insufficient. The interval return is only reported
 *    when every segment of the interval is verifiable; a missing segment is never bridged.
 *  - The net value curve starts at 1 and multiplies over the verifiable segments only. A
 *    missing segment breaks the curve; it is never interpolated. The maximum drawdown is
 *    computed over that whole series, so an intermediate observation is never dropped.
 *  - Contributions are attributed by the effective attribution of the interval
 *    (effectiveFrom / effectiveTo / share), and a basket without an effective attribution
 *    has no contribution value at all.
 *  - A basket result subtracts the account external flow and the net basket transfer: a
 *    transfer between baskets is not an account external flow and never becomes a return.
 *  - Only the granted detail scopes are serialized. A subset of the baskets never
 *    masquerades as the full account reconciliation.
 */

import {
  ACTUAL_AMOUNT_TOLERANCE,
  ACTUAL_PERFORMANCE_CONTRACT_VERSION,
  ACTUAL_PERFORMANCE_EXECUTION_BOUNDARY,
  ACTUAL_PERFORMANCE_METHOD_VERSION,
  ACTUAL_PERFORMANCE_SCHEMA_VERSION,
  ACTUAL_PERFORMANCE_STAGE_ID,
  ACTUAL_PERFORMANCE_TIMEZONE,
  ACTUAL_QUANTITY_TOLERANCE,
  ActualPerformanceError,
  type ActualAccountPerformance,
  type ActualAttribution,
  type ActualBasketFlow,
  type ActualBasketValuation,
  type ActualContributionRow,
  type ActualDetailScope,
  type ActualEvent,
  type ActualEventRow,
  type ActualExternalFlow,
  type ActualFactsBundle,
  type ActualHolding,
  type ActualHoldingRow,
  type ActualMetric,
  type ActualMetricStatus,
  type ActualNavPoint,
  type ActualSeriesResult,
  type ActualSeriesSegment,
  type ActualValuation,
  type ActualValuationKind,
} from './actualPerformanceContracts.js';

/* ------------------------------------------------------------------ helpers */

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const OFFSET_PATTERN = /(Z|[+-]\d{2}:\d{2})$/;

type IntervalBounds = {
  startMs: number;
  endMs: number;
  startIso: string;
  endIso: string;
  /** True when the source declared the exact post facts of the two boundaries. */
  declared: boolean;
  startFactId: string | null;
  endFactId: string | null;
};

/**
 * The interval boundaries.
 *
 * A source that declares its endpoint mapping wins: the model then uses exactly the post
 * facts the source named. Otherwise the date labels are interpreted in the method timezone
 * and the coverage note states that the mapping was not declared.
 */
export function actualIntervalBounds(start: string, end: string, mapping?: { start: { instant: string; factId: string } | null; end: { instant: string; factId: string } | null } | null): IntervalBounds {
  if (!DATE_PATTERN.test(start) || !DATE_PATTERN.test(end)) {
    throw new ActualPerformanceError('INVALID_RANGE', 400, 'start and end must be calendar dates in YYYY-MM-DD form');
  }
  const labelStartMs = Date.parse(`${start}T00:00:00.000+08:00`);
  const labelEndMs = Date.parse(`${end}T23:59:59.999+08:00`);
  if (!Number.isFinite(labelStartMs) || !Number.isFinite(labelEndMs)) {
    throw new ActualPerformanceError('INVALID_RANGE', 400, 'start or end is not a valid calendar date');
  }
  if (labelStartMs > labelEndMs) {
    throw new ActualPerformanceError('INVALID_RANGE', 400, 'the requested interval ends before it starts');
  }
  if (mapping) {
    const startMs = mapping.start ? Date.parse(mapping.start.instant) : Number.NaN;
    const endMs = mapping.end ? Date.parse(mapping.end.instant) : Number.NaN;
    if (!mapping.start || !mapping.end) {
      // The source declares that it has no post fact at one of the boundaries. The model
      // does not substitute a neighbouring day.
      return {
        startMs: mapping.start ? startMs : labelStartMs,
        endMs: mapping.end ? endMs : labelEndMs,
        startIso: mapping.start ? new Date(startMs).toISOString() : new Date(labelStartMs).toISOString(),
        endIso: mapping.end ? new Date(endMs).toISOString() : new Date(labelEndMs).toISOString(),
        declared: true,
        startFactId: mapping.start?.factId ?? null,
        endFactId: mapping.end?.factId ?? null,
      };
    }
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
      throw new ActualPerformanceError('FACT_CONFLICT', 409, 'the declared endpoint mapping does not carry a parseable instant');
    }
    if (startMs > endMs) {
      throw new ActualPerformanceError('INVALID_RANGE', 400, 'the declared endpoints end before they start');
    }
    return {
      startMs,
      endMs,
      startIso: new Date(startMs).toISOString(),
      endIso: new Date(endMs).toISOString(),
      declared: true,
      startFactId: mapping.start.factId,
      endFactId: mapping.end.factId,
    };
  }
  return {
    startMs: labelStartMs,
    endMs: labelEndMs,
    startIso: new Date(labelStartMs).toISOString(),
    endIso: new Date(labelEndMs).toISOString(),
    declared: false,
    startFactId: null,
    endFactId: null,
  };
}

/**
 * Parses an ISO instant that carries an explicit offset. An instant without an offset is
 * refused: the method never guesses a local time.
 */
export function actualInstantMs(value: string, label: string): number {
  if (typeof value !== 'string' || !OFFSET_PATTERN.test(value)) {
    throw new ActualPerformanceError('FACT_CONFLICT', 409, `${label} must be an ISO instant with an explicit UTC offset`);
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) {
    throw new ActualPerformanceError('FACT_CONFLICT', 409, `${label} is not a parseable ISO instant`);
  }
  return parsed;
}

/** A metric that carries a value. */
function available<T>(value: T, unit: string): ActualMetric<T> {
  return { value, unit, status: 'available', reason: null };
}

/** A metric that is explicitly not computable, with the reason why. */
function insufficient<T>(unit: string, reason: string): ActualMetric<T> {
  return { value: null, unit, status: 'insufficient', reason };
}

function notApplicable<T>(unit: string, reason: string): ActualMetric<T> {
  return { value: null, unit, status: 'not_applicable', reason };
}

function metricStatus(metric: ActualMetric): ActualMetricStatus {
  return metric.status;
}

/** Every amount of the projection has to be a finite number. */
function assertFiniteAmount(value: number, label: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new ActualPerformanceError('FACT_CONFLICT', 409, `${label} is not a finite amount`);
  }
}

/* --------------------------------------------------------------- dedup logic */

function stableContent(value: unknown): string {
  return JSON.stringify(value, (_key, item) => {
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      return Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)));
    }
    return item;
  });
}

/**
 * Removes duplicated records. Two records with the same stable id and the same content are
 * counted once; two records with the same id and a different content are a conflict and
 * are refused instead of being silently resolved.
 */
function dedupeById<T extends { id: string }>(rows: readonly T[], label: string): T[] {
  const byId = new Map<string, T>();
  for (const row of rows) {
    if (typeof row?.id !== 'string' || row.id.length === 0) {
      throw new ActualPerformanceError('FACT_CONFLICT', 409, `${label} contains a record without a stable id`);
    }
    const existing = byId.get(row.id);
    if (!existing) {
      byId.set(row.id, row);
      continue;
    }
    if (stableContent(existing) !== stableContent(row)) {
      throw new ActualPerformanceError('FACT_CONFLICT', 409, `${label} contains two different records with the id ${row.id}`);
    }
  }
  return [...byId.values()];
}

function assertCurrency(currency: string, expected: string, label: string): void {
  if (currency !== expected) {
    throw new ActualPerformanceError(
      'CURRENCY_MISMATCH',
      409,
      `${label} is denominated in ${currency}; the account is denominated in ${expected}. Currencies are never merged.`,
    );
  }
}

/* -------------------------------------------------------------- series model */

type SeriesPoint = {
  id: string;
  t: number;
  sequence: number;
  value: number;
};

type SeriesFlow = {
  id: string;
  t: number;
  sequence: number;
  amount: number;
};

type NormalisedSeries = {
  pre: Map<number, SeriesPoint[]>;
  post: Map<number, SeriesPoint[]>;
  flows: SeriesFlow[];
};

/**
 * The structural shape every valuation row shares. The account level rows and the basket
 * level rows are different contracts, but they are ordered and read the same way, so the
 * projection never has to cast one into the other.
 */
type ValuationLike = {
  id: string;
  kind: ActualValuationKind;
  timestamp: string;
  sequence?: number;
  value: number;
};

function toPoints(rows: readonly ValuationLike[], label: string): Map<number, SeriesPoint[]> {
  const grouped = new Map<number, SeriesPoint[]>();
  for (const row of rows) {
    const t = actualInstantMs(row.timestamp, `${label} ${row.id}`);
    assertFiniteAmount(row.value, `${label} ${row.id}`);
    const bucket = grouped.get(t) ?? [];
    bucket.push({ id: row.id, t, sequence: row.sequence ?? 0, value: row.value });
    grouped.set(t, bucket);
  }
  return grouped;
}

function uniquePointAt(points: Map<number, SeriesPoint[]>, t: number): { point: SeriesPoint } | { ambiguous: true } | null {
  const bucket = points.get(t);
  if (!bucket || bucket.length === 0) return null;
  if (bucket.length > 1) {
    // Two records at the same instant with the same sequence are ambiguous; a later record
    // with a strictly higher sequence is a later observation of the same instant.
    const ordered = [...bucket].sort((a, b) => a.sequence - b.sequence);
    const last = ordered[ordered.length - 1];
    const contenders = ordered.filter((item) => item.sequence === last.sequence);
    if (contenders.length > 1) return { ambiguous: true };
    return { point: last };
  }
  return { point: bucket[0] };
}

type SeriesComputation = {
  result: ActualSeriesResult;
  /** True when the endpoint valuations themselves were missing. */
  endpointMissing: boolean;
};

function computeSeries(
  series: NormalisedSeries,
  bounds: IntervalBounds,
  currency: string,
  options: {
    requireFlowCompleteness: boolean;
    flowSignKnown: boolean;
    /** False when the source declares that its valuation observations are incomplete. */
    observationComplete?: boolean;
    sourceIssue?: string | null;
  },
): SeriesComputation {
  const unit = currency;
  const startPoint = uniquePointAt(series.post, bounds.startMs);
  const endPoint = uniquePointAt(series.post, bounds.endMs);

  const missingEndpointReason = !startPoint
    ? 'the source has no post valuation at the interval start instant; no neighbouring day is substituted'
    : !endPoint
      ? 'the source has no post valuation at the interval end instant; no neighbouring day is substituted'
      : null;

  const startAmbiguous = startPoint && 'ambiguous' in startPoint;
  const endAmbiguous = endPoint && 'ambiguous' in endPoint;
  const ambiguousReason = startAmbiguous
    ? 'several post valuations share the interval start instant; the ordering is ambiguous'
    : endAmbiguous
      ? 'several post valuations share the interval end instant; the ordering is ambiguous'
      : null;

  const flowsInScope = series.flows
    .filter((flow) => flow.t > bounds.startMs && flow.t <= bounds.endMs)
    .sort((a, b) => (a.t === b.t ? a.sequence - b.sequence : a.t - b.t));

  const ambiguousFlow = flowsInScope.some(
    (flow, index) => index > 0 && flow.t === flowsInScope[index - 1].t && flow.sequence === flowsInScope[index - 1].sequence,
  );

  const netExternalFlow = flowsInScope.reduce((sum, flow) => sum + flow.amount, 0);

  const segments: ActualSeriesSegment[] = [];
  let navPoints: ActualNavPoint[] = [];
  let coverageComplete = false;
  let observedStart: string | null = null;
  let observedEnd: string | null = null;
  let hardReason: string | null = null;

  const startValue = startPoint && 'point' in startPoint ? startPoint.point.value : null;
  const endValue = endPoint && 'point' in endPoint ? endPoint.point.value : null;

  if (missingEndpointReason || ambiguousReason) {
    hardReason = ambiguousReason ?? missingEndpointReason;
  } else if (ambiguousFlow) {
    hardReason = 'two external flows share the same instant and the same sequence; the ordering is ambiguous';
  } else if (!options.flowSignKnown) {
    hardReason = 'the source cannot prove that every external flow is settled; an unsettled flow is a receivable, not a cash flow';
  } else if (options.sourceIssue) {
    hardReason = options.sourceIssue;
  } else if (!bounds.declared) {
    hardReason = 'the source does not declare which post facts its date boundaries use; the endpoints are not guessed';
  }

  if (hardReason === null && startValue !== null && endValue !== null) {
    // Every real observation of the interval takes part in the time-weighted return.
    const instants = new Set<number>();
    for (const [t] of series.post) {
      if (t > bounds.startMs && t <= bounds.endMs) instants.add(t);
    }
    for (const flow of flowsInScope) instants.add(flow.t);
    instants.add(bounds.endMs);

    const ordered = [...instants].sort((a, b) => a - b);

    let base = startValue;
    let baseIso = bounds.startIso;
    let nav = 1;
    let broken = false;
    navPoints = [{ timestamp: bounds.startIso, value: 1, breakBefore: false }];
    observedStart = bounds.startIso;

    for (const instant of ordered) {
      const flows = flowsInScope.filter((flow) => flow.t === instant);
      const flowAmount = flows.reduce((sum, flow) => sum + flow.amount, 0);
      const pre = uniquePointAt(series.pre, instant);
      const post = uniquePointAt(series.post, instant);
      const prePoint = pre && 'point' in pre ? pre.point : null;
      const postPoint = post && 'point' in post ? post.point : null;

      let reason: string | null = null;
      if (pre && 'ambiguous' in pre) reason = 'several pre valuations share the instant; the ordering is ambiguous';
      else if (post && 'ambiguous' in post) reason = 'several post valuations share the instant; the ordering is ambiguous';

      if (flows.length > 0) {
        // A cut point: the segment runs to the pre value, the flow is applied and the post
        // value becomes the base of the next segment.
        if (reason === null && !prePoint) reason = 'the source has no pre valuation at the external flow instant';
        else if (reason === null && !postPoint) reason = 'the source has no post valuation at the external flow instant';
        else if (reason === null && Math.abs((postPoint!.value - prePoint!.value) - flowAmount) > ACTUAL_AMOUNT_TOLERANCE) {
          reason = 'the post valuation minus the pre valuation does not equal the signed external flow at this instant';
        } else if (reason === null && base <= 0) {
          reason = 'the post valuation base of this segment is not positive; the segment return cannot be computed';
        } else if (reason === null && prePoint!.value <= 0) {
          reason = 'the pre valuation of this segment is not positive; the segment return cannot be computed';
        }
        if (reason === null) {
          const r = prePoint!.value / base - 1;
          segments.push({
            from: baseIso,
            to: new Date(instant).toISOString(),
            r,
            status: 'available',
            reason: null,
            flowAmount,
          });
          if (!broken) {
            nav *= 1 + r;
            navPoints.push({ timestamp: new Date(instant).toISOString(), value: nav, breakBefore: false });
          }
          base = postPoint!.value;
          baseIso = new Date(instant).toISOString();
        } else {
          segments.push({
            from: baseIso,
            to: new Date(instant).toISOString(),
            r: null,
            status: 'insufficient',
            reason,
            flowAmount,
          });
          broken = true;
          if (postPoint) {
            base = postPoint.value;
            baseIso = new Date(instant).toISOString();
          }
        }
        continue;
      }

      if (!postPoint) {
        if (pre && 'ambiguous' in pre) {
          segments.push({
            from: baseIso,
            to: new Date(instant).toISOString(),
            r: null,
            status: 'insufficient',
            reason: 'several pre valuations share the instant; the ordering is ambiguous',
            flowAmount: null,
          });
          broken = true;
        }
        continue;
      }

      if (reason === null && base <= 0) {
        reason = 'the post valuation base of this segment is not positive; the segment return cannot be computed';
      } else if (reason === null && postPoint.value <= 0) {
        reason = 'the post valuation of this segment is not positive; the segment return cannot be computed';
      }
      if (reason === null) {
        const r = postPoint.value / base - 1;
        segments.push({
          from: baseIso,
          to: new Date(instant).toISOString(),
          r,
          status: 'available',
          reason: null,
          flowAmount: null,
        });
        if (!broken) {
          nav *= 1 + r;
          navPoints.push({ timestamp: new Date(instant).toISOString(), value: nav, breakBefore: false });
        }
        base = postPoint.value;
        baseIso = new Date(instant).toISOString();
      } else {
        segments.push({
          from: baseIso,
          to: new Date(instant).toISOString(),
          r: null,
          status: 'insufficient',
          reason,
          flowAmount: null,
        });
        broken = true;
        base = postPoint.value;
        baseIso = new Date(instant).toISOString();
      }
    }

    coverageComplete = !broken && segments.every((segment) => segment.status === 'available');
    observedEnd = coverageComplete ? bounds.endIso : (navPoints[navPoints.length - 1]?.timestamp ?? null);
  }

  const allSegmentsAvailable = segments.length > 0 && segments.every((segment) => segment.status === 'available');

  const flowIncomplete = options.requireFlowCompleteness
    ? 'the external flow set is not declared complete by the source'
    : null;
  /**
   * The observations are incomplete.
   *
   * The period result and the external flow stay available: they only need the endpoints
   * and the flows. The time weighted return and the drawdown need the whole observation
   * set and are therefore not given.
   */
  const observationIncomplete = options.observationComplete === false
    ? 'the source declares that its valuation observations are incomplete'
    : null;

  let periodPnl: ActualMetric<number>;
  let periodReturn: ActualMetric<number>;
  let netFlowMetric: ActualMetric<number>;

  if (hardReason) {
    periodPnl = insufficient(unit, hardReason);
    periodReturn = insufficient(unit, hardReason);
    netFlowMetric = insufficient(unit, hardReason);
  } else if (startValue === null || endValue === null) {
    const reason = 'the interval endpoints are missing; no neighbouring day is substituted';
    periodPnl = insufficient(unit, reason);
    periodReturn = insufficient(unit, reason);
    netFlowMetric = insufficient(unit, reason);
  } else if (flowIncomplete) {
    periodPnl = insufficient(unit, flowIncomplete);
    periodReturn = insufficient(unit, flowIncomplete);
    netFlowMetric = insufficient(unit, flowIncomplete);
  } else if (observationIncomplete) {
    periodPnl = available(endValue - startValue - netExternalFlow, unit);
    netFlowMetric = available(netExternalFlow, unit);
    periodReturn = insufficient('ratio', `${observationIncomplete}; the time weighted return would bridge missing observations`);
  } else {
    periodPnl = available(endValue - startValue - netExternalFlow, unit);
    netFlowMetric = available(netExternalFlow, unit);
    if (allSegmentsAvailable) {
      const factor = segments.reduce((product, segment) => product * (1 + (segment.r ?? 0)), 1);
      periodReturn = available(factor - 1, 'ratio');
    } else {
      const failed = segments.find((segment) => segment.status !== 'available');
      periodReturn = insufficient('ratio', `the interval return is not verifiable: ${failed?.reason ?? 'a segment of the interval is missing'}. A missing segment is never bridged.`);
    }
  }

  let maxDrawdown: ActualMetric<number>;
  const observed = observedDrawdown(navPoints);
  if (!coverageComplete || flowIncomplete || observationIncomplete) {
    maxDrawdown = insufficient(
      'ratio',
      `the verifiable net value series does not cover the whole declared interval (${observedStart ?? 'unknown'} → ${observedEnd ?? 'unknown'}). `
      + `The observed drawdown over the covered part is ${observed === null ? 'not available' : `${observed}`}. `
      + 'A complete drawdown is not claimed.',
    );
  } else {
    maxDrawdown = observed === null
      ? insufficient('ratio', 'the net value series has no comparable points')
      : available(observed, 'ratio');
  }

  const completeCoverage = coverageComplete && !observationIncomplete;
  const result: ActualSeriesResult = {
    metrics: { periodPnl, periodReturn, maxDrawdown, netExternalFlow: netFlowMetric },
    segments,
    navPoints,
    coverage: {
      declaredStart: bounds.startIso,
      declaredEnd: bounds.endIso,
      complete: completeCoverage,
      observedStart,
      observedEnd,
      note: completeCoverage
        ? `the interval is covered by ${navPoints.length} verifiable valuation instants`
        : 'the covered part is shown; the missing part is not interpolated and is not bridged',
    },
  };

  return { result, endpointMissing: Boolean(missingEndpointReason) };
}

function observedDrawdown(points: readonly ActualNavPoint[]): number | null {
  if (points.length === 0) return null;
  let peak = points[0].value;
  let worst = 0;
  for (const point of points) {
    if (point.value > peak) peak = point.value;
    if (peak > 0) {
      const drawdown = point.value / peak - 1;
      if (drawdown < worst) worst = drawdown;
    }
  }
  return worst;
}

/* -------------------------------------------------------- transfer validation */

type TransferLeg = {
  id: string;
  basketId: string;
  t: number;
  sequence: number;
  amount: number;
  currency: string;
  direction: 'in' | 'out';
  counterpartyBasketId: string | null;
  quantity: number | null;
  symbol: string | null;
};

/**
 * The transfer validation.
 *
 * A transfer is only a transfer when the two legs point in opposite directions, move the
 * same instrument, use the same currency, happen at the same instant, are paired by one
 * transfer id and conserve the moved quantity. The moved quantity is checked as the
 * cumulative sum of one instant, not per transfer: two transfers of the same size are not
 * two times the size of the holding.
 */
function validateTransfers(flows: readonly ActualBasketFlow[], holdings: readonly ActualHolding[]): void {
  const groups = new Map<string, TransferLeg[]>();
  for (const flow of flows) {
    if (flow.kind !== 'transfer') continue;
    if (!flow.transferId) {
      throw new ActualPerformanceError('TRANSFER_UNPAIRED', 409, 'a basket transfer is missing its transfer id');
    }
    const t = actualInstantMs(flow.timestamp, `basket flow ${flow.id}`);
    assertFiniteAmount(flow.amount, `basket flow ${flow.id}`);
    const leg: TransferLeg = {
      id: flow.id,
      basketId: flow.basketId,
      t,
      sequence: flow.sequence ?? 0,
      amount: flow.amount,
      currency: flow.currency,
      direction: flow.direction ?? (flow.amount >= 0 ? 'in' : 'out'),
      counterpartyBasketId: flow.counterpartyBasketId,
      quantity: typeof flow.quantity === 'number' ? flow.quantity : null,
      symbol: flow.symbol ?? null,
    };
    const bucket = groups.get(flow.transferId) ?? [];
    bucket.push(leg);
    groups.set(flow.transferId, bucket);
  }

  for (const [transferId, legs] of groups) {
    if (legs.length !== 2) {
      throw new ActualPerformanceError(
        'TRANSFER_UNPAIRED',
        409,
        `the basket transfer ${transferId} does not have exactly one out leg and one in leg`,
      );
    }
    const out = legs.find((leg) => leg.direction === 'out');
    const inLeg = legs.find((leg) => leg.direction === 'in');
    if (!out || !inLeg) {
      throw new ActualPerformanceError('TRANSFER_UNPAIRED', 409, `the basket transfer ${transferId} is not paired as an out leg and an in leg`);
    }
    if (out.basketId === inLeg.basketId) {
      throw new ActualPerformanceError('TRANSFER_UNPAIRED', 409, `the basket transfer ${transferId} moves value inside one basket`);
    }
    if (out.t !== inLeg.t) {
      throw new ActualPerformanceError('TRANSFER_UNPAIRED', 409, `the basket transfer ${transferId} has legs at different instants`);
    }
    if (out.currency !== inLeg.currency) {
      throw new ActualPerformanceError('TRANSFER_UNPAIRED', 409, `the basket transfer ${transferId} has legs in different currencies`);
    }
    if (out.symbol !== inLeg.symbol) {
      throw new ActualPerformanceError('TRANSFER_UNPAIRED', 409, `the basket transfer ${transferId} moves two different instruments`);
    }
    if (Math.abs(Math.abs(out.amount) - Math.abs(inLeg.amount)) > ACTUAL_AMOUNT_TOLERANCE) {
      throw new ActualPerformanceError('TRANSFER_UNPAIRED', 409, `the basket transfer ${transferId} has legs with a different amount`);
    }
    if (out.quantity !== null && inLeg.quantity !== null && Math.abs(out.quantity - inLeg.quantity) > ACTUAL_QUANTITY_TOLERANCE) {
      throw new ActualPerformanceError('TRANSFER_UNPAIRED', 409, `the basket transfer ${transferId} moves a different quantity on its two legs`);
    }
  }

  // The cumulative moved quantity of one basket at one instant may never exceed what the
  // basket holds at that instant. The check is cumulative, and it never adds the
  // quantities of different instruments together.
  const byBasketInstant = new Map<string, TransferLeg[]>();
  for (const leg of groups.values()) {
    for (const row of leg) {
      if (row.direction !== 'out' || row.quantity === null) continue;
      const key = `${row.basketId}|${row.t}|${row.symbol ?? ''}`;
      const bucket = byBasketInstant.get(key) ?? [];
      bucket.push(row);
      byBasketInstant.set(key, bucket);
    }
  }
  for (const [key, legs] of byBasketInstant) {
    const [basketId, instantText, symbol] = key.split('|');
    const instant = Number(instantText);
    const moved = legs.reduce((sum, leg) => sum + (leg.quantity ?? 0), 0);
    const heldAtInstant = holdings
      .filter((holding) => holding.basketId === basketId
        && actualInstantMs(holding.timestamp, `holding ${holding.id}`) === instant
        && (symbol.length === 0 || holding.symbol === symbol))
      .reduce((sum, holding) => sum + Math.abs(holding.quantity), 0);
    if (moved > heldAtInstant + ACTUAL_QUANTITY_TOLERANCE) {
      throw new ActualPerformanceError(
        'TRANSFER_UNPAIRED',
        409,
        `the basket transfers of ${basketId} at that instant move more ${symbol || 'quantity'} than the basket holds`,
      );
    }
  }
}

/* ------------------------------------------------------------ attribution */

/**
 * The effective attribution of a basket at an instant.
 *
 * The attribution is applied, not only checked for overlaps: the effective share of the
 * basket value belongs to the strategy that was effective at that time.
 */
function attributionAt(attributions: readonly ActualAttribution[], basketId: string, atMs: number): ActualAttribution | null {
  const candidates = attributions.filter((row) => {
    if (row.basketId !== basketId) return false;
    const from = actualInstantMs(row.effectiveFrom, `attribution ${row.id}`);
    const to = row.effectiveTo ? actualInstantMs(row.effectiveTo, `attribution ${row.id}`) : Number.POSITIVE_INFINITY;
    return from <= atMs && atMs < to;
  });
  if (candidates.length === 0) return null;
  if (candidates.length > 1) {
    throw new ActualPerformanceError(
      'DOUBLE_ATTRIBUTION',
      409,
      `the basket ${basketId} is attributed to more than one strategy over the same time`,
    );
  }
  return candidates[0];
}

/**
 * Two attributions of the same basket may not overlap in time.
 *
 * The attribution is applied by `attributionAt`; this check makes an overlap visible even
 * when it does not touch the two interval boundaries.
 */
function validateAttributions(attributions: readonly ActualAttribution[]): void {
  const byBasket = new Map<string, ActualAttribution[]>();
  for (const attribution of attributions) {
    const bucket = byBasket.get(attribution.basketId) ?? [];
    bucket.push(attribution);
    byBasket.set(attribution.basketId, bucket);
  }
  for (const [basketId, rows] of byBasket) {
    const ordered = [...rows].sort((a, b) => actualInstantMs(a.effectiveFrom, `attribution ${a.id}`) - actualInstantMs(b.effectiveFrom, `attribution ${b.id}`));
    for (let index = 1; index < ordered.length; index += 1) {
      const previous = ordered[index - 1];
      const current = ordered[index];
      const previousEnd = previous.effectiveTo ? actualInstantMs(previous.effectiveTo, `attribution ${previous.id}`) : Number.POSITIVE_INFINITY;
      const currentStart = actualInstantMs(current.effectiveFrom, `attribution ${current.id}`);
      if (currentStart < previousEnd) {
        throw new ActualPerformanceError(
          'DOUBLE_ATTRIBUTION',
          409,
          `the basket ${basketId} is attributed to more than one strategy over the same time`,
        );
      }
    }
  }
}

/* --------------------------------------------------------------- entry point */

export type ActualPerformanceScope = {
  accountId: string;
  currency: string;
  start: string;
  end: string;
  basketId: string | null;
  strategyKey: string | null;
};

export type BuildActualPerformanceOptions = {
  facts: ActualFactsBundle;
  scope: ActualPerformanceScope;
  now?: () => Date;
  /**
   * The granted detail scopes. Only these baskets are serialized. When the list does not
   * cover the whole account, the result states that it is a subset and the account
   * reconciliation is not claimed.
   */
  detailScopes?: readonly ActualDetailScope[];
};

export function buildActualPerformance(options: BuildActualPerformanceOptions): ActualAccountPerformance {
  const { facts, scope } = options;
  const now = options.now ?? (() => new Date());
  const bounds = actualIntervalBounds(scope.start, scope.end, facts.endpointMapping ?? null);

  if (facts.source.accountId !== scope.accountId) {
    throw new ActualPerformanceError('SOURCE_UNAVAILABLE', 404, 'the source does not describe the requested account');
  }
  if (facts.source.currency !== scope.currency) {
    throw new ActualPerformanceError('CURRENCY_MISMATCH', 409, 'the source currency differs from the requested currency');
  }

  const valuations: ActualValuation[] = dedupeById(facts.valuations ?? [], 'account valuation');
  const externalFlows: ActualExternalFlow[] = dedupeById(facts.externalFlows ?? [], 'external flow');
  const basketValuations: ActualBasketValuation[] = dedupeById(facts.basketValuations ?? [], 'basket valuation');
  const basketFlows: ActualBasketFlow[] = dedupeById(facts.basketFlows ?? [], 'basket flow');
  const holdings: ActualHolding[] = dedupeById(facts.holdings ?? [], 'holding');
  const attributions: ActualAttribution[] = dedupeById(facts.attributions ?? [], 'attribution');
  const events: ActualEvent[] = dedupeById(facts.events ?? [], 'event');

  for (const row of valuations) assertCurrency(row.currency, scope.currency, `the account valuation ${row.id}`);
  for (const row of externalFlows) assertCurrency(row.currency, scope.currency, `the external flow ${row.id}`);
  for (const row of basketValuations) assertCurrency(row.currency, scope.currency, `the basket valuation ${row.id}`);
  for (const row of basketFlows) assertCurrency(row.currency, scope.currency, `the basket flow ${row.id}`);
  for (const row of holdings) assertCurrency(row.currency, scope.currency, `the holding ${row.id}`);

  // The sign of a flow has to agree with its kind. A deposit that subtracts money is a
  // contradiction and is refused instead of being reinterpreted.
  for (const row of externalFlows) {
    assertFiniteAmount(row.amount, `the external flow ${row.id}`);
    if (row.kind === 'deposit' && row.amount < 0) {
      throw new ActualPerformanceError('FACT_CONFLICT', 409, `the deposit ${row.id} carries a negative amount`);
    }
    if (row.kind === 'withdrawal' && row.amount > 0) {
      throw new ActualPerformanceError('FACT_CONFLICT', 409, `the withdrawal ${row.id} carries a positive amount`);
    }
  }

  let contributionIntegrityIssue: string | null = null;
  try { validateTransfers(basketFlows, holdings); }
  catch (error) {
    if (!(error instanceof ActualPerformanceError)) throw error;
    contributionIntegrityIssue = '策略仓划转的配对或数量不一致，贡献不可计算；账户独立指标不受此明细缺陷影响';
  }
  try { validateAttributions(attributions); }
  catch (error) {
    if (!(error instanceof ActualPerformanceError)) throw error;
    contributionIntegrityIssue = '策略仓归属存在冲突，贡献不可计算；账户独立指标不受此明细缺陷影响';
  }

  const limitations: string[] = [];
  if (contributionIntegrityIssue) limitations.push(contributionIntegrityIssue);
  const blockers: string[] = [];
  const notices: string[] = [
    '实仓只读投影：区间盈亏、外部资金流、时间加权收益与最大回撤由后端计算，前端不重算。',
    '账户内买卖与策略仓划转不是账户外部资金流；分红与费用按源计一次，不重复加减。',
    '多币种不合并；没有同一方法与时点的汇率链时不输出统一币种总收益。',
  ];

  /* ------------------------------------------------------- the source proof */

  const completeness = facts.source.completeness ?? { status: 'insufficient' as const, missing: [] };
  const proof = completeness.proof ?? null;
  const proofComplete = proof !== null
    && proof.perItemSourceIdentity
    && proof.confirmed
    && proof.settled
    && proof.completeCoverage;
  if (!proofComplete) {
    const reason = proof === null
      ? '来源没有给出可核的入口证明；模型不据此给出有效的账户指标'
      : '来源的入口证明不完整（逐项来源 / 确认 / 结算 / 覆盖）；模型不据此给出完整的账户指标';
    limitations.push(reason);
    blockers.push('SOURCE_PROOF_INCOMPLETE');
  }
  if (!bounds.declared) {
    limitations.push('来源没有声明日期端点到真实post事实的映射；模型不猜午夜端点，相应指标不给出结论。');
  }
  const missing = completeness.missing ?? [];
  /**
   * The facts of the source are degraded per domain.
   *
   * `external_flows` concerns the cash flows, `valuations` the observations and
   * `attribution` the strategy attribution. A source that is only partial in the
   * attribution keeps its independently proven account result.
   */
  const flowCompletenessMissing = missing.includes('external_flows');
  const sourceInsufficient = completeness.status === 'insufficient';
  if (completeness.status !== 'complete') {
    limitations.push('来源声明自身不完整；缺失部分不会自动变成零。');
  }
  if (missing.includes('valuations')) {
    limitations.push('来源声明估值观察不完整，账户区间指标按实际可得观察计算。');
  }
  if (missing.includes('external_flows')) {
    limitations.push('来源声明外部资金流不完整，区间盈亏与时间加权收益不给出结论。');
  }
  if (missing.includes('attribution')) {
    limitations.push('来源声明当时的策略归属不完整，策略贡献不给出结论。');
  }

  /* --------------------------------------------------- the as-of boundary */

  const asOfMs = actualInstantMs(facts.source.asOf, 'the source as-of instant');
  const withinAsOf = <T extends { id: string; timestamp: string }>(rows: readonly T[]): T[] => rows.filter((row) => {
    const t = actualInstantMs(row.timestamp, `a source fact ${row.id}`);
    return t <= asOfMs;
  });

  const valuedValuations = withinAsOf(valuations);
  const valuedFlows = withinAsOf(externalFlows);
  const valuedEvents = withinAsOf(events);

  const latestFactMs = [
    ...valuedValuations.map((row) => actualInstantMs(row.timestamp, `valuation ${row.id}`)),
    ...valuedFlows.map((row) => actualInstantMs(row.timestamp, `flow ${row.id}`)),
  ].reduce((max, value) => Math.max(max, value), Number.NEGATIVE_INFINITY);
  const asOfAfterFacts = Number.isFinite(latestFactMs) && asOfMs > latestFactMs;
  if (asOfAfterFacts) {
    blockers.push('SOURCE_ASOF_AFTER_FACTS');
    limitations.push('来源asOf晚于最后一条已确认事实时点，数据一致性存疑，指标不给出结论。');
  }

  /* ------------------------------------------------------------ the series */

  const series: NormalisedSeries = {
    pre: toPoints(valuedValuations.filter((row) => row.kind === 'pre'), 'account valuation'),
    post: toPoints(valuedValuations.filter((row) => row.kind === 'post'), 'account valuation'),
    flows: valuedFlows.map((row) => ({
      id: row.id,
      t: actualInstantMs(row.timestamp, `external flow ${row.id}`),
      sequence: row.sequence ?? 0,
      amount: row.amount,
    })),
  };

  const computation = computeSeries(series, bounds, scope.currency, {
    // The degradation follows the factual domain. A source that is only partial in the
    // attribution does not make its independently proven flows and endpoints uncertain.
    requireFlowCompleteness: flowCompletenessMissing || sourceInsufficient,
    flowSignKnown: proof === null ? false : proof.settled,
    observationComplete: !missing.includes('valuations') && !sourceInsufficient,
    sourceIssue: asOfAfterFacts
      ? 'the source as-of instant is later than the last confirmed fact; the account result is not verifiable'
      : null,
  });

  /* ---------------------------------------------------------- contributions */

  const detailScopes = options.detailScopes;
  const pairAllowed = (basketId: string, strategyKey: string | null) =>
    detailScopes === undefined || detailScopes.some(entry => entry.basketId === basketId && entry.strategyKey === strategyKey);
  const allBasketIds = [...new Set(basketValuations.map((row) => row.basketId))].sort();

  const scopedBaskets = allBasketIds.filter((basketId) => {
    if (!basketValuations.some(row => row.basketId === basketId && pairAllowed(basketId, row.strategyKey))) return false;
    if (scope.basketId && basketId !== scope.basketId) return false;
    if (!scope.basketId && !scope.strategyKey) return true;
    return basketValuations.some((row) => row.basketId === basketId && row.strategyKey === scope.strategyKey);
  });

  /** True when the contributions do not cover every basket of the account. */
  const detailSubset = detailScopes !== undefined && (detailScopes.length === 0 || scopedBaskets.length < allBasketIds.length
    || basketValuations.some(row => !pairAllowed(row.basketId, row.strategyKey)));
  if (detailSubset) {
    limitations.push('只返回了获准明细的子集；策略仓贡献合计不代表全账户贡献核对。');
  }

  const contributions: ActualContributionRow[] = [];
  let contributionSum = 0;
  let contributionSumComplete = true;

  for (const basketId of scopedBaskets) {
    const rawRows = basketValuations.filter(row => row.basketId === basketId);
    const rows = rawRows.filter(row => pairAllowed(row.basketId, row.strategyKey));
    const detailAccessIncomplete = rows.length !== rawRows.length
      || holdings.some(row => row.basketId === basketId && !pairAllowed(basketId, row.strategyKey))
      || valuedEvents.some(row => row.basketId === basketId && !pairAllowed(basketId, row.strategyKey));
    const permittedAttributions = attributions.filter(row => pairAllowed(row.basketId, row.strategyKey));
    const startAttribution = contributionIntegrityIssue ? null : attributionAt(permittedAttributions, basketId, bounds.startMs);
    const endAttribution = contributionIntegrityIssue ? null : attributionAt(permittedAttributions, basketId, bounds.endMs);

    const basketSeries: NormalisedSeries = {
      pre: toPoints(rows.filter((row) => row.kind === 'pre'), 'basket valuation'),
      post: toPoints(rows.filter((row) => row.kind === 'post'), 'basket valuation'),
      flows: basketFlows
        .filter((row) => row.basketId === basketId)
        .map((row) => ({
          id: row.id,
          t: actualInstantMs(row.timestamp, `basket flow ${row.id}`),
          sequence: row.sequence ?? 0,
          amount: row.amount,
        })),
    };
    const basketComputation = computeSeries(basketSeries, bounds, scope.currency, {
      requireFlowCompleteness: flowCompletenessMissing || sourceInsufficient,
      flowSignKnown: proof === null ? false : proof.settled,
      observationComplete: !missing.includes('valuations') && !sourceInsufficient,
      sourceIssue: asOfAfterFacts
        ? 'the source as-of instant is later than the last confirmed fact; the basket result is not verifiable'
        : null,
    });
    const basketMetrics = basketComputation.result.metrics;

    // The flows of the basket are clipped to the requested interval.
    const basketFlowsInScope = basketFlows.filter((row) => {
      if (row.basketId !== basketId) return false;
      const t = actualInstantMs(row.timestamp, `basket flow ${row.id}`);
      return t > bounds.startMs && t <= bounds.endMs;
    });
    const netExternal = basketFlowsInScope
      .filter((row) => row.kind === 'external')
      .reduce((sum, row) => sum + row.amount, 0);
    const netTransfer = basketFlowsInScope
      .filter((row) => row.kind === 'transfer')
      .reduce((sum, row) => sum + row.amount, 0);

    const basketHoldings: ActualHoldingRow[] = holdings
      .filter((holding) => holding.basketId === basketId && pairAllowed(holding.basketId, holding.strategyKey))
      .filter((holding) => {
        const t = actualInstantMs(holding.timestamp, `holding ${holding.id}`);
        return t >= bounds.startMs && t <= bounds.endMs;
      })
      .map((holding) => ({
        holdingId: holding.id,
        basketId: holding.basketId,
        strategyKey: holding.strategyKey,
        symbol: holding.symbol,
        quantity: holding.quantity,
        timestamp: holding.timestamp,
      }));
    const basketEvents: ActualEventRow[] = valuedEvents
      .filter((event) => event.basketId === basketId && pairAllowed(basketId, event.strategyKey))
      .filter((event) => {
        const t = actualInstantMs(event.timestamp, `event ${event.id}`);
        return t >= bounds.startMs && t <= bounds.endMs;
      })
      .map((event) => ({
        eventId: event.id,
        kind: event.kind,
        timestamp: event.timestamp,
        basketId: event.basketId,
        strategyKey: event.strategyKey,
        accounting: event.accounting,
        description: event.description,
        details: event.details,
      }));

    /* ------------------------------------------------ the effective attribution */

    const attributionMissing = startAttribution === null || endAttribution === null || detailAccessIncomplete;
    const attributionChanged = !attributionMissing
      && (startAttribution!.strategyKey !== endAttribution!.strategyKey
        || Math.abs(startAttribution!.share - endAttribution!.share) > ACTUAL_QUANTITY_TOLERANCE);
    const effectiveShare = attributionMissing ? null : startAttribution!.share;
    const effectiveStrategy = attributionMissing ? null : startAttribution!.strategyKey;

    const rawStart = basketStartValue(basketSeries, bounds);
    const rawEnd = basketEndValue(basketSeries, bounds);
    const attributedStart = rawStart === null ? null : rawStart * (effectiveShare ?? 1);
    const attributedEnd = rawEnd === null ? null : rawEnd * (effectiveShare ?? 1);

    const contributionStatus: ActualMetricStatus = attributionMissing || attributionChanged
      ? 'insufficient'
      : metricStatus(basketMetrics.periodPnl);
    const contributionReason = contributionIntegrityIssue ?? (attributionMissing
      ? '该策略仓在区间内没有生效的归属；贡献不给出结论'
      : attributionChanged
        ? '该策略仓的归属或份额在区间内发生变化；无法按单一份额拆分贡献'
        : missing.includes('attribution')
          ? '来源声明当时的策略归属不完整，策略贡献不给出结论'
          : basketMetrics.periodPnl.reason);

    // The basket result already excludes its own flows, including the transfers. Only the
    // effective share is applied here.
    const attributedPnl = contributionStatus === 'available' && basketMetrics.periodPnl.value !== null
      ? basketMetrics.periodPnl.value * (effectiveShare ?? 1)
      : null;
    const attributedReturn = contributionStatus === 'available' && basketMetrics.periodReturn.value !== null
      ? basketMetrics.periodReturn.value
      : null;
    const attributedFlow = attributionMissing || attributionChanged ? null : netExternal * (effectiveShare ?? 1);

    if (contributionStatus === 'available' && attributedPnl !== null) {
      contributionSum += attributedPnl;
    } else {
      contributionSumComplete = false;
    }

    contributions.push({
      basketId,
      strategyKey: effectiveStrategy,
      status: contributionStatus,
      reason: contributionReason,
      startValue: contributionStatus === 'available' ? attributedStart : null,
      endValue: contributionStatus === 'available' ? attributedEnd : null,
      periodPnl: contributionStatus === 'available' && attributedPnl !== null
        ? available(attributedPnl, scope.currency)
        : insufficient(scope.currency, contributionReason ?? '该策略仓的贡献不可计算'),
      periodReturn: contributionStatus === 'available' && attributedReturn !== null
        ? available(attributedReturn, 'ratio')
        : insufficient('ratio', contributionReason ?? '该策略仓的收益不可计算'),
      netExternalFlow: attributedFlow,
      netTransfer: attributionMissing || attributionChanged ? null : netTransfer * (effectiveShare ?? 1),
      holdings: basketHoldings,
      events: basketEvents,
    });
  }

  const accountPnl = computation.result.metrics.periodPnl.value;
  const residual = accountPnl !== null && contributionSumComplete && !detailSubset ? accountPnl - contributionSum : null;
  const reconciliationOk = residual !== null && Math.abs(residual) <= ACTUAL_AMOUNT_TOLERANCE;
  const reconciliationStatus: ActualMetricStatus = accountPnl === null
    ? 'insufficient'
    : detailSubset
      ? 'insufficient'
      : !contributionSumComplete
        ? 'insufficient'
        : reconciliationOk
          ? 'available'
          : 'insufficient';

  const reconciliation = {
    accountPeriodPnl: accountPnl,
    contributionSum: contributionSumComplete ? contributionSum : null,
    residual,
    status: reconciliationStatus,
    reason: accountPnl === null
      ? '账户区间盈亏本身不可计算，贡献无法核对'
      : detailSubset
        ? '只返回了获准明细的子集；子集合计不冒充全账户贡献核对'
        : !contributionSumComplete
          ? missing.includes('attribution')
            ? '来源声明当时的策略归属不完整，策略仓贡献不给出结论，贡献合计无法核对；账户总结果仍然有效'
            : '至少一个策略仓的贡献不可计算，贡献合计无法核对；账户总结果仍然有效'
          : reconciliationOk
            ? '策略仓贡献合计与账户盈亏的差额在金额容差内'
            : `策略仓贡献合计与账户盈亏的差额为 ${residual}，超出金额容差 ${ACTUAL_AMOUNT_TOLERANCE}；贡献降级，账户结果不受影响`,
    tolerance: ACTUAL_AMOUNT_TOLERANCE,
  };

  if (!reconciliationOk && accountPnl !== null && contributionSumComplete) {
    limitations.push('策略仓贡献与账户盈亏的核差超出金额容差，贡献按不可计算处理；账户总结果仍然有效。');
  }

  return {
    schemaVersion: ACTUAL_PERFORMANCE_SCHEMA_VERSION,
    contractVersion: ACTUAL_PERFORMANCE_CONTRACT_VERSION,
    methodVersion: ACTUAL_PERFORMANCE_METHOD_VERSION,
    stageId: ACTUAL_PERFORMANCE_STAGE_ID,
    generatedAt: now().toISOString(),
    source: {
      type: 'actual',
      accountId: facts.source.accountId,
      currency: facts.source.currency,
      asOf: facts.source.asOf,
      sourceVersion: facts.source.sourceVersion,
      immutableSourceIdentity: facts.source.immutableSourceIdentity,
      completeness: facts.source.completeness,
    },
    scope: {
      accountId: scope.accountId,
      currency: scope.currency,
      start: scope.start,
      end: scope.end,
      basketId: scope.basketId,
      strategyKey: scope.strategyKey,
      timezone: ACTUAL_PERFORMANCE_TIMEZONE,
    },
    series: computation.result,
    contributions,
    reconciliation,
    limitations,
    blockers,
    notices,
    executionEligible: false,
    boundary: ACTUAL_PERFORMANCE_EXECUTION_BOUNDARY,
  };
}

function basketStartValue(series: NormalisedSeries, bounds: { startMs: number }): number | null {
  const point = uniquePointAt(series.post, bounds.startMs);
  return point && 'point' in point ? point.point.value : null;
}

function basketEndValue(series: NormalisedSeries, bounds: { endMs: number }): number | null {
  const point = uniquePointAt(series.post, bounds.endMs);
  return point && 'point' in point ? point.point.value : null;
}

export { notApplicable };
