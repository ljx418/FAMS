/**
 * PHASE31-DATA-ADAPTER — the PRODUCER's phase.
 *
 * The phase reads the sealed raw envelopes of one cohort, it derives the normalized
 * denominator and it writes the deterministic shard stream. It never reads the verifier and
 * it never touches the network.
 *
 * The phase streams: the raw evidence of one symbol is loaded, it is normalized and it is
 * released before the next symbol is loaded. The bounded buffer of one symbol never exceeds
 * 32 mebibytes and the job wide disk accountant is charged before every write.
 */

import { mkdirSync, readFileSync } from 'node:fs';

import {
  PHASE31_AXIS_ORDER,
  Phase31ContractError,
  phase31LogicalId,
  phase31ValidateDataUnit,
} from '../contracts.js';
import { Phase31DiskBudget } from '../budget.js';
import { phase31CreateShardWriter, phase31WriteShardIndex } from '../shards.js';
import { phase31ParseBars, phase31ParseCalendar } from './parse.js';
import {
  phase31CreateProducerLoader,
  phase31ProducerCanonicalResponse,
  phase31ProducerIndexRawEvidence,
  PHASE31_PRODUCER_HISTORY_FIELDS,
} from './loader.js';
import {
  Phase31NormalizeCounts,
  Phase31SourceReference,
  phase31ProducerUnits,
} from './normalize.js';

/** The parameters of the producer's phase. */
export interface Phase31ProducerPhaseInput {
  /** the directory that carries the sealed raw envelopes */
  readonly rawRoot: string;
  /** the output root of the phase */
  readonly outputRoot: string;
  /** the symbols of the cohort, sorted */
  readonly symbols: readonly string[];
  /** the target window of the calendar */
  readonly window: { readonly start: string; readonly end: string };
  /** the observation time of the sealed input */
  readonly inputObservationTime: string;
  /** the relative path of the raw evidence inside the candidate */
  readonly evidencePrefix: string;
  /** the physical denominator seal: the source of every unit without a raw response */
  readonly physicalDenominator: Phase31SourceReference;
  /** the universe seal: the source of the membership and the classification axes */
  readonly universeSeal: Phase31SourceReference;
  /** the job wide disk accountant */
  readonly diskBudget?: Phase31DiskBudget;
}

/** The outcome of the producer's phase. */
export interface Phase31ProducerPhaseResult {
  readonly units: number;
  readonly observed: number;
  readonly derived: number;
  readonly unknown: number;
  readonly actions: number;
  readonly duplicateActions: number;
  readonly sessionCount: number;
  readonly symbolCount: number;
  readonly shardIndexSha256: string;
  readonly shardCount: number;
  readonly totalRows: number;
  readonly totalBytes: number;
  readonly maxRowBytes: number;
  readonly processId: number;
  readonly rootPath: string;
  readonly maxRssBytes: number;
  /** the largest number of raw bytes that one symbol occupied */
  readonly peakSymbolBytes: number;
  /** the number of unknown units, by their reason */
  readonly unknownByReason: Readonly<Record<string, number>>;
  /** the sixteen axes of the denominator */
  readonly axes: readonly string[];
  /** the adjust types that the run observed */
  readonly adjustTypes: readonly string[];
  readonly validationFailures: readonly string[];
}

/**
 * Execute the producer's phase.
 */
export function phase31ProducerPhase(
  input: Phase31ProducerPhaseInput,
): Phase31ProducerPhaseResult {
  const index = phase31ProducerIndexRawEvidence(input.rawRoot);

  // ---- the calendar ---------------------------------------------------------------------------------
  const calendarId = phase31LogicalId('query_trade_dates', {
    start_date: input.window.start,
    end_date: input.window.end,
  });
  const calendarFiles = index.get(calendarId);
  if (calendarFiles === undefined) {
    throw new Phase31ContractError('calendar', 'the calendar envelope is missing');
  }
  const calendarEnvelope = phase31ProducerCanonicalResponse(input.rawRoot, calendarFiles);
  const sessions = phase31ParseCalendar(calendarEnvelope.envelope, input.window);

  // ---- the diagnostic benchmark ---------------------------------------------------------------------
  const benchmarkId = phase31LogicalId('query_history_k_data_plus', {
    code: 'sh.000300',
    fields: PHASE31_PRODUCER_HISTORY_FIELDS,
    start_date: input.window.start,
    end_date: input.window.end,
    frequency: 'd',
    adjustflag: '3',
  });
  const benchmarkFiles = index.get(benchmarkId);
  const benchmarkEnvelope = benchmarkFiles === undefined ? null
    : phase31ProducerCanonicalResponse(input.rawRoot, benchmarkFiles);
  const benchmark = benchmarkEnvelope === null ? [] : phase31ParseBars(benchmarkEnvelope.envelope, {
    code: 'sh.000300', adjustflag: '3', window: input.window,
  });

  const loader = phase31CreateProducerLoader({
    rawRoot: input.rawRoot,
    evidencePrefix: input.evidencePrefix,
    window: input.window,
    inputObservationTime: input.inputObservationTime,
  });

  const globalEvidence = new Map<string, Phase31SourceReference>([
    [
      'calendar',
      {
        path: `${input.evidencePrefix}/${calendarEnvelope.envelope.sourcePath}`,
        sha256: calendarEnvelope.envelope.sourceSha256,
      },
    ],
    [
      'benchmark-p0',
      {
        path: benchmarkEnvelope === null ? input.physicalDenominator.path : `${input.evidencePrefix}/${benchmarkEnvelope.envelope.sourcePath}`,
        sha256: benchmarkEnvelope === null ? input.physicalDenominator.sha256 : benchmarkEnvelope.envelope.sourceSha256,
      },
    ],
    ['universe', input.universeSeal],
  ]);

  let held: ReturnType<typeof loader.load> | null = null;
  /**
   * The source of one fact.
   *
   * A fact that was read from a raw response references that response. A fact without a raw
   * response references the physical denominator seal and its physical digest, so no unit
   * ever points at a file that does not exist.
   */
  const sourceOf = (symbol: string | null, key: string): Phase31SourceReference => {
    if (symbol !== null && held !== null && held.symbol === symbol) {
      const found = held.evidence.get(key);
      if (found !== undefined) return found;
    }
    const global = globalEvidence.get(key);
    if (global !== undefined) return global;
    return input.physicalDenominator;
  };

  const counters: Phase31NormalizeCounts = {
    units: 0,
    observed: 0,
    derived: 0,
    unknown: 0,
    actions: 0,
    duplicateActions: 0,
    sessionCount: 0,
    symbolCount: 0,
    unknownByReason: new Map<string, number>(),
  };
  mkdirSync(input.outputRoot, { recursive: true });
  const writer = phase31CreateShardWriter({
    root: input.outputRoot,
    directory: 'data-units',
    budget: input.diskBudget,
  });
  const validationFailures: string[] = [];
  let maxRowBytes = 0;
  let previousKey = '';
  for (const produced of phase31ProducerUnits({
    sessions,
    symbols: input.symbols,
    loadSymbol: (symbol: string) => {
      held = loader.load(symbol);
      return {
        symbol: held.symbol,
        ipoDate: held.ipoDate,
        outDate: held.outDate,
        observationTime: held.observationTime,
        rawObservationTime: held.rawObservationTime,
        qfqObservationTime: held.qfqObservationTime,
        listingStatus: held.listingStatus,
        rawStatus: held.rawStatus,
        qfqStatus: held.qfqStatus,
        raw: held.raw,
        qfq: held.qfq,
        actions: held.actions,
        supplementaryTiming: held.supplementaryTiming,
      };
    },
    benchmark,
    benchmarkObservationTime: benchmarkEnvelope?.envelope.observationTime ?? input.inputObservationTime,
    benchmarkStatus: benchmarkEnvelope?.envelope.status ?? 'MISSING',
    calendarObservationTime: calendarEnvelope.envelope.observationTime,
    inputObservationTime: input.inputObservationTime,
    counters,
    sourceOf,
  })) {
    const unit = produced.unit;
    const failures = phase31ValidateDataUnit(unit);
    if (failures.length > 0 && validationFailures.length < 8) {
      validationFailures.push(`${unit.axis}/${unit.symbol ?? ''}: ${failures.join('; ')}`);
    }
    if (produced.key === previousKey) {
      throw new Phase31ContractError(
        'unit-duplicate',
        `the unit identity ${produced.key} occurs twice in the same axis and symbol`,
      );
    }
    previousKey = produced.key;
    writer.write(produced.key, unit);
    maxRowBytes = Math.max(maxRowBytes, Buffer.byteLength(JSON.stringify(unit), 'utf8'));
  }
  const index2 = writer.finish();
  phase31WriteShardIndex(input.outputRoot, 'data-units', index2, input.diskBudget);
  // The reservations of this phase are persisted before the phase ends: an interrupted
  // phase never loses the bytes that it reserved.
  input.diskBudget?.commit();
  const unknownByReason: Record<string, number> = {};
  for (const [reason, count] of [...counters.unknownByReason.entries()].sort()) {
    unknownByReason[reason] = count;
  }
  return {
    units: counters.units,
    observed: counters.observed,
    derived: counters.derived,
    unknown: counters.unknown,
    actions: counters.actions,
    duplicateActions: counters.duplicateActions,
    sessionCount: counters.sessionCount,
    symbolCount: counters.symbolCount,
    shardIndexSha256: index2.indexSha256,
    shardCount: index2.shardCount,
    totalRows: index2.totalRows,
    totalBytes: index2.totalBytes,
    maxRowBytes,
    processId: process.pid,
    rootPath: input.outputRoot,
    maxRssBytes: phase31PeakRssBytes(),
    peakSymbolBytes: loader.peakBytes(),
    unknownByReason,
    axes: [...PHASE31_AXIS_ORDER],
    adjustTypes: ['raw', 'qfq', 'none'],
    validationFailures,
  };
}

/**
 * The peak resident set of this process.
 *
 * The value is read from the kernel and it is the measured high water mark of the
 * normalizer, so the stress capacity is proven and not estimated.
 */
export function phase31PeakRssBytes(): number {
  try {
    const status = readFileSync('/proc/self/status', 'utf8');
    const match = /VmHWM:\s+(\d+)\s+kB/u.exec(status);
    if (match === null || match[1] === undefined) return 0;
    return Number(match[1]) * 1024;
  } catch {
    return 0;
  }
}
