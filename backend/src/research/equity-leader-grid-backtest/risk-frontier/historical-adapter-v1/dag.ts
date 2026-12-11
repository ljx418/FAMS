/**
 * ELG-PHASE41 — the formula DAG of the new model.
 *
 * The DAG is the explicit dependency graph of every formula the adapter consumes. Every
 * node names the EXACT session offsets it consumes, relative to the decision session.
 *
 * The offsets are the frozen ARC-1 consumption, not an approximation:
 *
 *   - a RETURN at the decision session consumes the close at `d - length` and the close at
 *     `d`; the R120 return therefore consumes the 121st close, at `d - 120`;
 *   - a moving average that ends at the execution index consumes the closes
 *     `[executionIndex - length, executionIndex - 1]`, which is `[d - length + 1, d]`;
 *   - a moving average that lags by five sessions ends at `d - 4` and therefore consumes
 *     `[d - length - 4, d - 5]`;
 *   - the 40-session volatility consumes the closes `[d - 39, d]`;
 *   - the decision-close ATR consumes twenty true ranges `[d - 19, d]` and the
 *     preceding close at `d - 20`; it is used for the next-session order.
 *
 * The DAG never compresses a calendar: when the confirmed calendar cannot satisfy a node,
 * the node reports the shortfall and the boundary is refused.
 */

/** The kind of a formula node. */
export type Phase41FormulaKind = 'AVERAGE' | 'RETURN' | 'SAMPLE_STD' | 'ATR' | 'VOLUME_AVERAGE';

/** The field a formula node consumes. */
export type Phase41FormulaField =
  | 'QFQ_CLOSE'
  | 'RAW_CLOSE'
  | 'RAW_HIGH'
  | 'RAW_LOW'
  | 'RAW_VOLUME'
  | 'QFQ_HIGH'
  | 'QFQ_LOW'
  | 'QFQ_VOLUME';

/** One node of the formula DAG. */
export interface Phase41FormulaNode {
  readonly nodeId: string;
  readonly kind: Phase41FormulaKind;
  readonly field: Phase41FormulaField;
  readonly fields?: readonly Phase41FormulaField[];
  /** the number of observations the window covers */
  readonly windowLength: number;
  /** the FIRST consumed session, relative to the decision session */
  readonly firstInputOffset: number;
  /** the LAST consumed session, relative to the decision session */
  readonly lastInputOffset: number;
  /** the node also needs the close of the session before its first input */
  readonly needsPreviousClose: boolean;
}

/**
 * The formula DAG of the new model.
 *
 * The ARC-1 signal consumes, at the decision close:
 *
 *   - the 20, 60 and 120 session returns of the benchmark and of every stock;
 *   - the 20, 60 and 120 session simple averages of the close, the 20 and 60 session
 *     averages lagged by five sessions;
 *   - the 20 and 60 session averages of the volume;
 *   - the sample standard deviation of the last 40 daily returns;
 *   - the ATR of 20 sessions of the PREVIOUS session, which the grid spacing consumes.
 */
export const PHASE41_FORMULA_DAG: readonly Phase41FormulaNode[] = Object.freeze([
  {
    nodeId: 'BENCHMARK_R20',
    kind: 'RETURN',
    field: 'QFQ_CLOSE',
    windowLength: 20,
    firstInputOffset: -20,
    lastInputOffset: 0,
    needsPreviousClose: false,
  },
  {
    nodeId: 'BENCHMARK_R60',
    kind: 'RETURN',
    field: 'QFQ_CLOSE',
    windowLength: 60,
    firstInputOffset: -60,
    lastInputOffset: 0,
    needsPreviousClose: false,
  },
  {
    nodeId: 'BENCHMARK_R120',
    kind: 'RETURN',
    field: 'QFQ_CLOSE',
    windowLength: 120,
    firstInputOffset: -120,
    lastInputOffset: 0,
    needsPreviousClose: false,
  },
  {
    nodeId: 'BENCHMARK_MA20',
    kind: 'AVERAGE',
    field: 'QFQ_CLOSE',
    windowLength: 20,
    firstInputOffset: -19,
    lastInputOffset: 0,
    needsPreviousClose: false,
  },
  {
    nodeId: 'BENCHMARK_MA60',
    kind: 'AVERAGE',
    field: 'QFQ_CLOSE',
    windowLength: 60,
    firstInputOffset: -59,
    lastInputOffset: 0,
    needsPreviousClose: false,
  },
  {
    nodeId: 'BENCHMARK_MA120',
    kind: 'AVERAGE',
    field: 'QFQ_CLOSE',
    windowLength: 120,
    firstInputOffset: -119,
    lastInputOffset: 0,
    needsPreviousClose: false,
  },
  {
    nodeId: 'BENCHMARK_MA20_LAG5',
    kind: 'AVERAGE',
    field: 'QFQ_CLOSE',
    windowLength: 20,
    firstInputOffset: -24,
    lastInputOffset: -5,
    needsPreviousClose: false,
  },
  {
    nodeId: 'BENCHMARK_MA60_LAG5',
    kind: 'AVERAGE',
    field: 'QFQ_CLOSE',
    windowLength: 60,
    firstInputOffset: -64,
    lastInputOffset: -5,
    needsPreviousClose: false,
  },
  {
    nodeId: 'STOCK_R20',
    kind: 'RETURN',
    field: 'QFQ_CLOSE',
    windowLength: 20,
    firstInputOffset: -20,
    lastInputOffset: 0,
    needsPreviousClose: false,
  },
  {
    nodeId: 'STOCK_R60',
    kind: 'RETURN',
    field: 'QFQ_CLOSE',
    windowLength: 60,
    firstInputOffset: -60,
    lastInputOffset: 0,
    needsPreviousClose: false,
  },
  {
    nodeId: 'STOCK_R120',
    kind: 'RETURN',
    field: 'QFQ_CLOSE',
    windowLength: 120,
    firstInputOffset: -120,
    lastInputOffset: 0,
    needsPreviousClose: false,
  },
  {
    nodeId: 'STOCK_MA20',
    kind: 'AVERAGE',
    field: 'QFQ_CLOSE',
    windowLength: 20,
    firstInputOffset: -19,
    lastInputOffset: 0,
    needsPreviousClose: false,
  },
  {
    nodeId: 'STOCK_MA60',
    kind: 'AVERAGE',
    field: 'QFQ_CLOSE',
    windowLength: 60,
    firstInputOffset: -59,
    lastInputOffset: 0,
    needsPreviousClose: false,
  },
  {
    nodeId: 'STOCK_MA20_LAG5',
    kind: 'AVERAGE',
    field: 'QFQ_CLOSE',
    windowLength: 20,
    firstInputOffset: -24,
    lastInputOffset: -5,
    needsPreviousClose: false,
  },
  {
    nodeId: 'STOCK_VOL20',
    kind: 'VOLUME_AVERAGE',
    field: 'RAW_VOLUME',
    windowLength: 20,
    firstInputOffset: -19,
    lastInputOffset: 0,
    needsPreviousClose: false,
  },
  {
    nodeId: 'STOCK_VOL60',
    kind: 'VOLUME_AVERAGE',
    field: 'RAW_VOLUME',
    windowLength: 60,
    firstInputOffset: -59,
    lastInputOffset: 0,
    needsPreviousClose: false,
  },
  {
    nodeId: 'STOCK_CLOSE40_SAMPLE_STD',
    kind: 'SAMPLE_STD',
    field: 'QFQ_CLOSE',
    windowLength: 40,
    firstInputOffset: -39,
    lastInputOffset: 0,
    needsPreviousClose: false,
  },
  {
    nodeId: 'STOCK_ATR20',
    kind: 'ATR',
    field: 'QFQ_HIGH',
    fields: ['QFQ_HIGH', 'QFQ_LOW', 'QFQ_CLOSE'],
    windowLength: 20,
    firstInputOffset: -19,
    lastInputOffset: 0,
    needsPreviousClose: true,
  },
]);

/** The resolution of one DAG node against one calendar. */
export interface Phase41NodeResolution {
  readonly nodeId: string;
  readonly windowStartIndex: number;
  readonly windowEndIndex: number;
  readonly earliestInputIndex: number;
  readonly earliestInputSession: string | null;
  readonly satisfied: boolean;
  readonly shortfallSessions: number;
}

/**
 * Resolve every DAG node against a confirmed calendar and a decision index.
 *
 * A node whose window reaches before the first session of the calendar is NOT satisfied and
 * reports the shortfall.
 */
export function resolvePhase41FormulaDag(
  sessions: readonly string[],
  decisionIndex: number,
): Phase41NodeResolution[] {
  return PHASE41_FORMULA_DAG.map((node) => {
    const windowStartIndex = decisionIndex + node.firstInputOffset;
    const windowEndIndex = decisionIndex + node.lastInputOffset;
    const earliestInputIndex = node.needsPreviousClose
      ? windowStartIndex - 1
      : windowStartIndex;
    const satisfied =
      earliestInputIndex >= 0 &&
      windowEndIndex < sessions.length &&
      windowStartIndex <= windowEndIndex;
    const shortfallSessions = satisfied ? 0 : Math.max(0, 1 - earliestInputIndex);
    return {
      nodeId: node.nodeId,
      windowStartIndex,
      windowEndIndex,
      earliestInputIndex,
      earliestInputSession: earliestInputIndex >= 0 ? (sessions[earliestInputIndex] ?? null) : null,
      satisfied,
      shortfallSessions,
    };
  });
}

/**
 * The first session index on which EVERY node of the DAG is satisfied.
 *
 * The value is the warm-up boundary of the confirmed calendar. A session before the
 * boundary carries an incomplete signal window and is a WARMUP_INSUFFICIENT session, not a
 * missing fact.
 */
export function phase41WarmupBoundary(sessions: readonly string[]): number {
  for (let index = 0; index < sessions.length; index += 1) {
    const resolutions = resolvePhase41FormulaDag(sessions, index);
    if (resolutions.every((resolution) => resolution.satisfied)) return index;
  }
  return sessions.length;
}

/**
 * The earliest session that a decision date needs.
 *
 * The function returns the earliest input session of the DAG at the decision date and
 * refuses when the calendar cannot satisfy the DAG.
 */
export function phase41EarliestRequiredInput(
  sessions: readonly string[],
  decisionIndex: number,
): { readonly ok: true; readonly earliestSession: string; readonly resolutions: readonly Phase41NodeResolution[] } | {
  readonly ok: false;
  readonly reasonCode: string;
  readonly detail: string;
  readonly resolutions: readonly Phase41NodeResolution[];
} {
  const resolutions = resolvePhase41FormulaDag(sessions, decisionIndex);
  const unsatisfied = resolutions.filter((resolution) => !resolution.satisfied);
  if (unsatisfied.length > 0) {
    const first = unsatisfied[0]!;
    return {
      ok: false,
      reasonCode: 'FORMULA_WINDOW_SHORT',
      detail: `the node ${first.nodeId} needs ${first.shortfallSessions} more session(s) before the calendar starts`,
      resolutions,
    };
  }
  let earliest = sessions.length - 1;
  for (const resolution of resolutions) {
    if (resolution.earliestInputIndex < earliest) earliest = resolution.earliestInputIndex;
  }
  return { ok: true, earliestSession: sessions[earliest] as string, resolutions };
}
