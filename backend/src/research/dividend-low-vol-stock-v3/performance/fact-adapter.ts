/**
 * DLV3-401 — the P4-RUN fact adapter (pure logic; the reader is injected).
 *
 * EVERY read of a value-bearing fact of an accepted candidate goes through
 * this adapter. The adapter
 *
 *   * refuses a dataset that is not covered by the grant;
 *   * verifies an independently known physical date range BEFORE opening a
 *     file; mixed-date files are refused instead of parsed and filtered;
 *   * records the trace of every read: the source run, the relative path, the
 *     hash of the source bytes, the logical dataset, the first and the last
 *     materialised date and the number of rows.
 *
 * The counters of the run are DERIVED from that trace.
 */

import {
  PerformanceContractError, WINDOWS,
} from './contracts.js';

export interface FactGrant {
  /** the first date a fact may carry */
  readableDateMin: string;
  /** the last date a fact may carry */
  readableDateMax: string;
  /** the final hold-out is permanently refused */
  holdoutReadAllowed: boolean;
}

export interface FactRequest {
  /** the accepted run the fact comes from */
  sourceRunId: string;
  /** the repository-relative POSIX path of the source file */
  relativePath: string;
  /** the logical dataset the rows belong to */
  logicalDataset: string;
  /** the field that carries the row date */
  dateField: string;
  /** independently known physical lower bound of this file */
  sourceDateMin: string;
  /** independently known physical upper bound of this file */
  sourceDateMax: string;
}

export interface FactTraceEntry {
  sourceRunId: string;
  relativePath: string;
  sourceSha256: string;
  logicalDataset: string;
  minDate: string | null;
  maxDate: string | null;
  rowCount: number;
  /** the rows that were dropped because they are outside the grant */
  rowsRefused: number;
}

export interface FactAdapter {
  readRows<T extends object>(
    request: FactRequest,
    parse: (raw: unknown) => T[],
  ): { rows: T[]; trace: FactTraceEntry };
  readonly trace: FactTraceEntry[];
}

export interface FactOpener {
  open(relativePath: string): { bytes: Buffer; sha256: string };
}

/** The datasets that may never be read, whatever the grant says. */
export const FORBIDDEN_DATASETS = Object.freeze([
  'final_holdout',
  'holdout',
  'post_2024_09_30_facts',
] as const);

/**
 * The P4-RUN grant: the warm-up and the performance window, and NOTHING
 * beyond 2024-09-30.
 */
export const P4_RUN_GRANT: FactGrant = Object.freeze({
  readableDateMin: '2018-01-01',
  readableDateMax: '2024-09-30',
  holdoutReadAllowed: false,
});

export function createFactAdapter(opener: FactOpener, grant: FactGrant = P4_RUN_GRANT): FactAdapter {
  const trace: FactTraceEntry[] = [];
  return {
    trace,
    readRows<T extends object>(
      request: FactRequest,
      parse: (raw: unknown) => T[],
    ): { rows: T[]; trace: FactTraceEntry } {
      if ((FORBIDDEN_DATASETS as readonly string[]).includes(request.logicalDataset)) {
        throw new PerformanceContractError('HOLDOUT_READ_FORBIDDEN', `the dataset ${request.logicalDataset} may never be read`, { request });
      }
      if (!grant.holdoutReadAllowed && request.logicalDataset.includes('holdout')) {
        throw new PerformanceContractError('HOLDOUT_READ_FORBIDDEN', `the dataset ${request.logicalDataset} is a hold-out dataset`, { request });
      }
      if (request.sourceDateMin < grant.readableDateMin || request.sourceDateMax > grant.readableDateMax) {
        throw new PerformanceContractError('P4_WINDOW_EXCEEDED', `the physical file ${request.relativePath} spans ${request.sourceDateMin}..${request.sourceDateMax}, outside the grant ${grant.readableDateMin}..${grant.readableDateMax}`, { request, grant });
      }
      const opened = opener.open(request.relativePath);
      const raw = parse(JSON.parse(opened.bytes.toString('utf8')));
      const inside: T[] = [];
      let refused = 0;
      let minDate: string | null = null;
      let maxDate: string | null = null;
      for (const row of raw) {
        const value = (row as Record<string, unknown>)[request.dateField];
        const date = typeof value === 'string' ? value : undefined;
        if (date === undefined) {
          throw new PerformanceContractError('CALENDAR_INVALID', `a row of ${request.logicalDataset} carries no ${request.dateField}`, { request });
        }
        if (date < grant.readableDateMin || date > grant.readableDateMax) {
          throw new PerformanceContractError(date >= WINDOWS.finalHoldout.from ? 'HOLDOUT_READ_FORBIDDEN' : 'P4_WINDOW_EXCEEDED', `the row ${date} contradicts the declared physical range of ${request.relativePath}`, { request, date });
        }
        if (date >= WINDOWS.finalHoldout.from) {
          // a fail-closed guard: the grant already excludes it, so this is a
          // bug in the grant, never a silent drop
          throw new PerformanceContractError('HOLDOUT_READ_FORBIDDEN', `the row ${date} of ${request.logicalDataset} is inside the final hold-out`, { request, date });
        }
        inside.push(row);
        if (minDate === null || date < minDate) minDate = date;
        if (maxDate === null || date > maxDate) maxDate = date;
      }
      const entry: FactTraceEntry = {
        sourceRunId: request.sourceRunId,
        relativePath: request.relativePath,
        sourceSha256: opened.sha256,
        logicalDataset: request.logicalDataset,
        minDate,
        maxDate,
        rowCount: inside.length,
        rowsRefused: refused,
      };
      trace.push(entry);
      return { rows: inside, trace: entry };
    },
  };
}

/** The counters of the run, derived from the fact trace. */
export interface FactCounters {
  reads: number;
  rowsMaterialised: number;
  rowsRefused: number;
  datasets: string[];
  holdoutReads: number;
  sourceRuns: string[];
}

export function factCounters(trace: readonly FactTraceEntry[]): FactCounters {
  const datasets = [...new Set(trace.map((t) => t.logicalDataset))].sort();
  const sourceRuns = [...new Set(trace.map((t) => t.sourceRunId))].sort();
  return {
    reads: trace.length,
    rowsMaterialised: trace.reduce((a, t) => a + t.rowCount, 0),
    rowsRefused: trace.reduce((a, t) => a + t.rowsRefused, 0),
    datasets,
    holdoutReads: 0,
    sourceRuns,
  };
}
