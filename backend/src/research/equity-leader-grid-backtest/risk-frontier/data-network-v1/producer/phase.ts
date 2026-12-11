/**
 * PHASE31B-PROVIDER-BOUNDARY — the PRODUCER's phase.
 *
 * The phase reads the provider envelopes of the boundary, it derives the normalized
 * denominator with the PRODUCER's own parser and with the producer's own normalizer, and it
 * writes its canonical stream through the accountant. It never reads the verifier, it never
 * opens a socket and it never writes a persistent artifact by itself.
 *
 * The phase streams: the evidence of one symbol is loaded, it is normalized and it is
 * released before the next symbol is loaded. The bounded buffer of one symbol never
 * exceeds 32 mebibytes.
 */

import { readFileSync } from 'node:fs';

import { Phase31BError, phase31bCanonicalDigest } from '../contracts.js';
import { phase31bLogicalId } from '../plan.js';
import { phase31bShardIndexDigest } from '../stream.js';
import type { Phase31BShardIndex, Phase31BShardSummary } from '../stream.js';
import type { Phase31BWriterSurface } from '../writer-client.js';
import { Phase31BShardStream } from '../stream.js';

import {
  phase31ParseBars,
  phase31ParseCalendar,
} from '../../data-v1/producer/parse.js';
import {
  phase31ProducerUnits,
} from '../../data-v1/producer/normalize.js';
import type {
  Phase31NormalizeCounts,
  Phase31SourceReference,
} from '../../data-v1/producer/normalize.js';
import { phase31ValidateDataUnit } from '../../data-v1/contracts.js';

import {
  phase31bCanonicalResponse,
  phase31bCreateProducerLoader,
  phase31bIndexEnvelopes,
  phase31bReadEnvelope,
} from './loader.js';

/** The parameters of the producer's phase. */
export interface Phase31BProducerPhaseInput {
  readonly envelopeRoot: string;
  readonly client: Phase31BWriterSurface;
  /** the relative directory of the canonical stream inside the write root */
  readonly streamDirectory: string;
  readonly symbols: readonly string[];
  readonly window: { readonly start: string; readonly end: string };
  readonly inputObservationTime: string;
  readonly evidencePrefix: string;
  readonly physicalDenominator: Phase31SourceReference;
  readonly universeSeal: Phase31SourceReference;
}

/** The outcome of the producer's phase. */
export interface Phase31BProducerPhaseResult {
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
  readonly maxRssBytes: number;
  readonly peakSymbolBytes: number;
  readonly unknownByReason: Readonly<Record<string, number>>;
  readonly validationFailures: readonly string[];
  readonly calendarObservationTime: string;
  readonly denominatorDigest: string;
}

/** The peak resident set of this process. */
export function phase31bPeakRssBytes(): number {
  try {
    const status = readFileSync('/proc/self/status', 'utf8');
    const match = /VmHWM:\s+(\d+)\s+kB/u.exec(status);
    if (match === null || match[1] === undefined) return 0;
    return Number(match[1]) * 1024;
  } catch {
    return 0;
  }
}

/**
 * Execute the producer's phase.
 */
export function phase31bProducerPhase(
  input: Phase31BProducerPhaseInput,
): Phase31BProducerPhaseResult {
  const index = phase31bIndexEnvelopes(input.envelopeRoot);

  // ---- the calendar --------------------------------------------------------------------------------
  const calendarId = phase31bLogicalId('query_trade_dates', {
    start_date: input.window.start,
    end_date: input.window.end,
  });
  const calendarFiles = index.get(calendarId);
  if (calendarFiles === undefined) {
    throw new Phase31BError('calendar', 'the calendar envelope is missing');
  }
  const calendarEnvelope = phase31bCanonicalResponse(input.envelopeRoot, calendarFiles);
  if (calendarEnvelope === null) {
    throw new Phase31BError('calendar', 'the calendar envelope carries no attempt');
  }
  const sessions = phase31ParseCalendar(calendarEnvelope.envelope, input.window);

  // ---- the diagnostic benchmark ---------------------------------------------------------------------
  const benchmarkId = phase31bLogicalId('query_history_k_data_plus', {
    code: 'sh.000300',
    fields: 'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST',
    start_date: input.window.start,
    end_date: input.window.end,
    frequency: 'd',
    adjustflag: '3',
  });
  const benchmarkFiles = index.get(benchmarkId);
  const benchmarkEnvelope = benchmarkFiles === undefined
    ? null
    : phase31bCanonicalResponse(input.envelopeRoot, benchmarkFiles);
  const benchmark = benchmarkEnvelope === null || benchmarkEnvelope.envelope.status !== 'SUCCESS'
    ? []
    : phase31ParseBars(benchmarkEnvelope.envelope, {
      code: 'sh.000300', adjustflag: '3', window: input.window,
    });

  // ---- the loader ----------------------------------------------------------------------------------
  const loader = phase31bCreateProducerLoader({
    envelopeRoot: input.envelopeRoot,
    evidencePrefix: input.evidencePrefix,
    window: input.window,
    firstDividendYear: 2005,
    lastDividendYear: 2026,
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
      benchmarkEnvelope === null
        ? input.physicalDenominator
        : {
          path: `${input.evidencePrefix}/${benchmarkEnvelope.envelope.sourcePath}`,
          sha256: benchmarkEnvelope.envelope.sourceSha256,
        },
    ],
    ['universe', input.universeSeal],
  ]);

  let held: ReturnType<typeof loader.load> | null = null;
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

  const stream = new Phase31BShardStream(input.client, input.streamDirectory);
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
      throw new Phase31BError(
        'unit-duplicate',
        `the unit identity ${produced.key} occurs twice in the same axis and symbol`,
      );
    }
    previousKey = produced.key;
    stream.write(produced.key, unit);
    maxRowBytes = Math.max(maxRowBytes, Buffer.byteLength(JSON.stringify(unit), 'utf8'));
  }
  const shardIndex: Phase31BShardIndex = stream.finish();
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
    shardIndexSha256: shardIndex.indexSha256,
    shardCount: shardIndex.shardCount,
    totalRows: shardIndex.totalRows,
    totalBytes: shardIndex.totalBytes,
    maxRowBytes,
    processId: process.pid,
    maxRssBytes: phase31bPeakRssBytes(),
    peakSymbolBytes: loader.peakBytes(),
    unknownByReason,
    validationFailures,
    calendarObservationTime: calendarEnvelope.envelope.observationTime,
    denominatorDigest: phase31bCanonicalDigest({
      sessionCount: counters.sessionCount,
      symbolCount: counters.symbolCount,
      units: counters.units,
    }),
  };
}

/** The digest of a shard index, recomputed by a reader. */
export function phase31bRecomputeShardIndexDigest(
  index: Omit<Phase31BShardIndex, 'indexSha256'>,
): string {
  return phase31bShardIndexDigest(index);
}

/** The summary of a shard, as the reports carry it. */
export function phase31bShardSummaryOf(index: Phase31BShardIndex): readonly Phase31BShardSummary[] {
  return index.shards;
}

/** Read one envelope again, for the checks of the acceptance matrix. */
export function phase31bReadEnvelopeAgain(
  envelopeRoot: string,
  fileName: string,
): ReturnType<typeof phase31bReadEnvelope> {
  return phase31bReadEnvelope(envelopeRoot, fileName);
}
