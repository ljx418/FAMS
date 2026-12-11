/**
 * PHASE31-DATA-ADAPTER — the VERIFIER's phase.
 *
 * The phase reads the same sealed raw envelopes as the producer, it rebuilds the request
 * denominator, the calendar, the bars, the listings, the actions and the benchmark with its
 * own code, and it writes its own deterministic shard stream. It never imports the producer.
 *
 * The phase streams: one symbol is loaded, it is reconstructed and it is released before the
 * next symbol is loaded.
 */

import { mkdirSync, readFileSync, readdirSync } from 'node:fs';

import { PHASE31_AXIS_ORDER, Phase31ContractError, phase31LogicalId, phase31ValidateDataUnit } from '../contracts.js';
import { Phase31DiskBudget } from '../budget.js';
import { phase31CreateShardWriter, phase31WriteShardIndex } from '../shards.js';
import { phase31VerifierBars, phase31VerifierCalendar } from './parse.js';
import {
  phase31CreateVerifierLoader,
  phase31VerifierCanonicalResponse,
  phase31VerifierIndexRaw,
  PHASE31_VERIFIER_HISTORY_FIELDS,
} from './loader.js';
import {
  Phase31VerifierCounts,
  Phase31VerifierReference,
  phase31VerifierFill,
  phase31VerifierKey,
  phase31VerifierPlannedUnits,
} from './rebuild.js';
import { phase31VerifierRequests } from './requests.js';
import { phase31LogicalIdOfFileName } from '../transport.js';

/** The parameters of the verifier's phase. */
export interface Phase31VerifierPhaseInput {
  readonly rawRoot: string;
  readonly outputRoot: string;
  readonly symbols: readonly string[];
  readonly window: { readonly start: string; readonly end: string };
  readonly inputObservationTime: string;
  readonly evidencePrefix: string;
  /** the physical denominator seal: the source of every unit without a raw response */
  readonly physicalDenominator: Phase31VerifierReference;
  /** the universe seal: the source of the membership and the classification axes */
  readonly universeSeal: Phase31VerifierReference;
  /** the job wide disk accountant */
  readonly diskBudget?: Phase31DiskBudget;
}

/** The outcome of the verifier's phase. */
export interface Phase31VerifierPhaseResult {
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
  readonly requestFailures: readonly string[];
  readonly logicalUnitCount: number;
}

/**
 * The peak resident set of this process.
 */
export function phase31VerifierPeakRssBytes(): number {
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
export function phase31VerifierPhase(
  input: Phase31VerifierPhaseInput,
): Phase31VerifierPhaseResult {
  const requestFailures: string[] = [];
  const index = phase31VerifierIndexRaw(input.rawRoot);

  // ---- the request denominator -----------------------------------------------------------------------
  const rebuilt = phase31VerifierRequests(input.symbols);
  const calendarId = phase31LogicalId('query_trade_dates', {
    start_date: input.window.start,
    end_date: input.window.end,
  });
  const sealed = new Set(index.keys());
  // The planned denominator never shrinks. Missing responses are represented by
  // UNKNOWN units; only a foreign request is a request-set failure here.
  for (const logicalId of sealed) {
    if (logicalId === calendarId) continue;
    if (!rebuilt.some((request) => request.logicalId === logicalId)) {
      requestFailures.push(`the sealed evidence carries the extra logical unit ${logicalId}`);
    }
  }
  if (sealed.size > rebuilt.length + 1) {
    requestFailures.push(
      `the sealed evidence carries ${String(sealed.size)} logical units instead of ${String(rebuilt.length + 1)}`,
    );
  }
  // The name of every response file must carry the identity of its request.
  for (const name of readdirSync(input.rawRoot).sort()) {
    if (!name.endsWith('.json')) continue;
    if (name === 'supplementary-listing-timing.json') continue;
    if (!index.get(phase31LogicalIdOfFileName(name))?.includes(name)) {
      requestFailures.push(`the sealed evidence carries the foreign response file ${name}`);
    }
  }

  // ---- the calendar -----------------------------------------------------------------------------------
  const calendarFiles = index.get(calendarId);
  if (calendarFiles === undefined) {
    throw new Phase31ContractError('calendar', 'the calendar envelope is missing');
  }
  const calendarEnvelope = phase31VerifierCanonicalResponse(input.rawRoot, calendarFiles);
  const sessions = phase31VerifierCalendar(calendarEnvelope.envelope, input.window);

  // ---- the diagnostic benchmark -----------------------------------------------------------------------
  const benchmarkId = phase31LogicalId('query_history_k_data_plus', {
    code: 'sh.000300',
    fields: PHASE31_VERIFIER_HISTORY_FIELDS,
    start_date: input.window.start,
    end_date: input.window.end,
    frequency: 'd',
    adjustflag: '3',
  });
  const benchmarkFiles = index.get(benchmarkId);
  const benchmarkEnvelope = benchmarkFiles === undefined ? null
    : phase31VerifierCanonicalResponse(input.rawRoot, benchmarkFiles);
  const benchmark = benchmarkEnvelope === null ? [] : phase31VerifierBars(benchmarkEnvelope.envelope, {
    code: 'sh.000300', adjustflag: '3', window: input.window,
  });

  const loader = phase31CreateVerifierLoader({
    rawRoot: input.rawRoot,
    evidencePrefix: input.evidencePrefix,
    window: input.window,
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
      {
        path: benchmarkEnvelope === null ? input.physicalDenominator.path : `${input.evidencePrefix}/${benchmarkEnvelope.envelope.sourcePath}`,
        sha256: benchmarkEnvelope === null ? input.physicalDenominator.sha256 : benchmarkEnvelope.envelope.sourceSha256,
      },
    ],
    ['universe', input.universeSeal],
  ]);

  let held: ReturnType<typeof loader.load> | null = null;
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
  mkdirSync(input.outputRoot, { recursive: true });
  const writer = phase31CreateShardWriter({
    root: input.outputRoot,
    directory: 'verifier-data-units',
    budget: input.diskBudget,
  });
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
      throw new Phase31ContractError(
        'unit-duplicate',
        `the unit identity ${key} occurs twice in the same axis and symbol`,
      );
    }
    previousKey = key;
    writer.write(key, unit);
    maxRowBytes = Math.max(maxRowBytes, Buffer.byteLength(JSON.stringify(unit), 'utf8'));
  }
  const shardIndex = writer.finish();
  phase31WriteShardIndex(input.outputRoot, 'verifier-data-units', shardIndex, input.diskBudget);
  // The reservations of this phase are persisted before the phase ends: an interrupted
  // phase never loses the bytes that it reserved.
  input.diskBudget?.commit();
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
    rootPath: input.outputRoot,
    maxRssBytes: phase31VerifierPeakRssBytes(),
    peakSymbolBytes: loader.peakBytes(),
    unknownByReason,
    axes: [...PHASE31_AXIS_ORDER],
    adjustTypes: ['raw', 'qfq', 'none'],
    validationFailures,
    requestFailures,
    logicalUnitCount: rebuilt.length,
  };
}
