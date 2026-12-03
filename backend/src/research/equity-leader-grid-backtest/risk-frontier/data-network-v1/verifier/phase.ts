/**
 * PHASE31B-PROVIDER-BOUNDARY — the INDEPENDENT VERIFIER's phase.
 *
 * The phase reads the same provider envelopes as the producer, it rebuilds the request
 * denominator with its OWN plan, it reconstructs the calendar, the bars, the listings, the
 * actions and the benchmark with its OWN parser, and it writes its own canonical stream
 * through the accountant. It never imports the producer.
 *
 * The phase streams: one symbol is loaded, it is reconstructed and it is released before
 * the next symbol is loaded.
 */

import { readFileSync } from 'node:fs';

import { Phase31BError, phase31bCanonicalDigest } from '../contracts.js';
import { phase31bVerifierLogicalId } from './plan.js';
import {
  phase31bVerifierDenominatorDigest,
  phase31bVerifierPlanUnits,
  phase31bVerifierProbeUnits,
  phase31bVerifierReadUniverse,
} from './plan.js';
import type { Phase31VerifierSymbol } from '../../data-v1/verifier/loader.js';
import { Phase31BShardStream } from '../stream.js';
import type { Phase31BShardIndex } from '../stream.js';
import type { Phase31BWriterSurface } from '../writer-client.js';

import {
  phase31VerifierBars,
  phase31VerifierCalendar,
} from '../../data-v1/verifier/parse.js';
import {
  phase31VerifierFill,
  phase31VerifierKey,
  phase31VerifierPlannedUnits,
} from '../../data-v1/verifier/rebuild.js';
import type {
  Phase31VerifierCounts,
  Phase31VerifierReference,
} from '../../data-v1/verifier/rebuild.js';
import { phase31ValidateDataUnit } from '../../data-v1/contracts.js';

import {
  phase31bVerifierCanonicalResponse,
  phase31bVerifierIndexEnvelopes,
} from './loader.js';
import { phase31bCreateVerifierLoader } from './loader.js';

/** The parameters of the verifier's phase. */
export interface Phase31BVerifierPhaseInput {
  readonly envelopeRoot: string;
  readonly client: Phase31BWriterSurface;
  readonly streamDirectory: string;
  readonly symbols: readonly string[];
  readonly window: { readonly start: string; readonly end: string };
  readonly inputObservationTime: string;
  readonly evidencePrefix: string;
  readonly physicalDenominator: Phase31VerifierReference;
  readonly universeSeal: Phase31VerifierReference;
  /** the logical identities of the sealed plan, as the producer sealed them */
  readonly sealedLogicalIds: readonly string[];
  /** the path of the pinned universe input */
  readonly universePath: string;
}

/** The outcome of the verifier's phase. */
export interface Phase31BVerifierPhaseResult {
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
  readonly requestFailures: readonly string[];
  readonly logicalUnitCount: number;
  readonly denominatorDigest: string;
  readonly rebuiltDenominatorDigest: string;
}

/** The peak resident set of this process. */
export function phase31bVerifierPeakRssBytes(): number {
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
 * Execute the verifier's phase.
 */
export function phase31bVerifierPhase(
  input: Phase31BVerifierPhaseInput,
): Phase31BVerifierPhaseResult {
  const requestFailures: string[] = [];
  const index = phase31bVerifierIndexEnvelopes(input.envelopeRoot);

  // ---- the request denominator, rebuilt with the verifier's own plan --------------------------------
  const universe = phase31bVerifierReadUniverse(input.universePath);
  const rebuilt = phase31bVerifierPlanUnits(universe);
  const calendarId = phase31bVerifierLogicalId('query_trade_dates', {
    start_date: input.window.start,
    end_date: input.window.end,
  });
  const probes = phase31bVerifierProbeUnits();
  const probeIds = new Set(probes.map((unit) => unit.logicalId));
  const sealed = new Set(index.keys());
  const rebuiltIds = new Set(rebuilt.map((unit) => unit.logicalId));
  for (const logicalId of sealed) {
    if (logicalId === calendarId) continue;
    if (!rebuiltIds.has(logicalId) && !probeIds.has(logicalId)) {
      requestFailures.push(`the sealed evidence carries the extra logical unit ${logicalId}`);
    }
  }
  for (const logicalId of rebuiltIds) {
    if (!sealed.has(logicalId)) {
      requestFailures.push(`the sealed evidence misses the logical unit ${logicalId}`);
    }
  }
  const sealedPlanIds = new Set(input.sealedLogicalIds);
  if (sealedPlanIds.size !== rebuiltIds.size + probeIds.size + 1) {
    requestFailures.push(
      `the sealed plan carries ${sealedPlanIds.size} logical units instead of ${rebuiltIds.size + probeIds.size + 1}`,
    );
  }
  for (const logicalId of sealedPlanIds) {
    if (!rebuiltIds.has(logicalId) && !probeIds.has(logicalId) && logicalId !== calendarId) {
      requestFailures.push(`the sealed plan carries the foreign logical unit ${logicalId}`);
    }
  }

  // ---- the calendar ----------------------------------------------------------------------------------
  const calendarFiles = index.get(calendarId);
  if (calendarFiles === undefined) {
    throw new Phase31BError('calendar', 'the calendar envelope is missing');
  }
  const calendarEnvelope = phase31bVerifierCanonicalResponse(input.envelopeRoot, calendarFiles);
  if (calendarEnvelope === null) {
    throw new Phase31BError('calendar', 'the calendar envelope carries no attempt');
  }
  const sessions = phase31VerifierCalendar(calendarEnvelope.envelope, input.window);

  // ---- the diagnostic benchmark ----------------------------------------------------------------------
  const benchmarkId = phase31bVerifierLogicalId('query_history_k_data_plus', {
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
    : phase31bVerifierCanonicalResponse(input.envelopeRoot, benchmarkFiles);
  const benchmark = benchmarkEnvelope === null || benchmarkEnvelope.envelope.status !== 'SUCCESS'
    ? []
    : phase31VerifierBars(benchmarkEnvelope.envelope, {
      code: 'sh.000300', adjustflag: '3', window: input.window,
    });

  const loader = phase31bCreateVerifierLoader({
    envelopeRoot: input.envelopeRoot,
    evidencePrefix: input.evidencePrefix,
    window: input.window,
    firstDividendYear: 2005,
    lastDividendYear: 2026,
    inputObservationTime: input.inputObservationTime,
  });

  const globalEvidence = new Map<string, Phase31VerifierReference>([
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

  let held: Phase31VerifierSymbol | null = null;
  const sourceOf = (symbol: string | null, key: string): Phase31VerifierReference => {
    if (symbol !== null && held !== null && held.symbol === symbol) {
      const found = held.evidence.get(key);
      if (found !== undefined) return found;
    }
    const global = globalEvidence.get(key);
    if (global !== undefined) return global;
    return input.physicalDenominator;
  };

  const counts: Phase31VerifierCounts = {
    units: 0,
    observed: 0,
    derived: 0,
    unknown: 0,
    actions: 0,
    duplicateActions: 0,
    sessionCount: 0,
    symbolCount: 0,
    plannedStockUnits: 0,
    plannedMarketUnits: 0,
    unknownByReason: new Map<string, number>(),
  };

  const stream = new Phase31BShardStream(input.client, input.streamDirectory);
  const validationFailures: string[] = [];
  let maxRowBytes = 0;
  let previousKey = '';
  for (const entry of phase31VerifierPlannedUnits(
    {
      sessions,
      symbols: input.symbols,
      loadSymbol: (symbol: string) => {
        held = loader.load(symbol);
        return held;
      },
      benchmark,
      inputObservationTime: input.inputObservationTime,
      benchmarkObservationTime: benchmarkEnvelope?.envelope.observationTime ?? input.inputObservationTime,
      benchmarkStatus: benchmarkEnvelope?.envelope.status ?? 'MISSING',
      calendarObservationTime: calendarEnvelope.envelope.observationTime,
      sourceOf,
    },
    counts,
  )) {
    const unit = phase31VerifierFill(
      entry.planned,
      {
        sessions,
        benchmark,
        inputObservationTime: input.inputObservationTime,
        benchmarkObservationTime: benchmarkEnvelope?.envelope.observationTime ?? input.inputObservationTime,
        benchmarkStatus: benchmarkEnvelope?.envelope.status ?? 'MISSING',
        calendarObservationTime: calendarEnvelope.envelope.observationTime,
        sourceOf,
      },
      entry.symbol,
      entry.resolved,
    );
    counts.units += 1;
    if (unit.valueKind === 'OBSERVED') counts.observed += 1;
    if (unit.valueKind === 'DERIVED') counts.derived += 1;
    if (unit.valueKind === 'UNKNOWN') {
      counts.unknown += 1;
      const reason = unit.unknownReason ?? 'unknown_reason_missing';
      counts.unknownByReason.set(reason, (counts.unknownByReason.get(reason) ?? 0) + 1);
    }
    const failures = phase31ValidateDataUnit(unit);
    if (failures.length > 0 && validationFailures.length < 8) {
      validationFailures.push(`${unit.axis}/${unit.symbol ?? ''}: ${failures.join('; ')}`);
    }
    const key = phase31VerifierKey({
      axis: unit.axis,
      symbol: unit.symbol,
      sessionDate: unit.sessionDate,
      adjustType: unit.adjustType,
      actionKey: entry.planned.actionKey,
    });
    if (key === previousKey) {
      throw new Phase31BError(
        'unit-duplicate',
        `the unit identity ${key} occurs twice in the same axis and symbol`,
      );
    }
    previousKey = key;
    stream.write(key, unit);
    maxRowBytes = Math.max(maxRowBytes, Buffer.byteLength(JSON.stringify(unit), 'utf8'));
  }
  const shardIndex: Phase31BShardIndex = stream.finish();
  const unknownByReason: Record<string, number> = {};
  for (const [reason, count] of [...counts.unknownByReason.entries()].sort()) {
    unknownByReason[reason] = count;
  }
  return {
    units: counts.units,
    observed: counts.observed,
    derived: counts.derived,
    unknown: counts.unknown,
    actions: counts.actions,
    duplicateActions: counts.duplicateActions,
    sessionCount: counts.sessionCount,
    symbolCount: counts.symbolCount,
    shardIndexSha256: shardIndex.indexSha256,
    shardCount: shardIndex.shardCount,
    totalRows: shardIndex.totalRows,
    totalBytes: shardIndex.totalBytes,
    maxRowBytes,
    processId: process.pid,
    maxRssBytes: phase31bVerifierPeakRssBytes(),
    peakSymbolBytes: loader.peakBytes(),
    unknownByReason,
    validationFailures,
    requestFailures,
    logicalUnitCount: rebuilt.length,
    denominatorDigest: phase31bCanonicalDigest({
      logicalIds: [...rebuiltIds].sort(),
    }),
    rebuiltDenominatorDigest: phase31bVerifierDenominatorDigest(rebuilt),
  };
}
