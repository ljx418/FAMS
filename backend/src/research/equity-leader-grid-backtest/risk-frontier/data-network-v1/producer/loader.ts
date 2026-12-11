/**
 * PHASE31B-PROVIDER-BOUNDARY — the PRODUCER's bounded loader.
 *
 * The loader reads the provider envelopes of the boundary, one symbol at a time, and it
 * hands them to the PRODUCER's own parser. It never reads the verifier, it never reads the
 * third read-back and it never opens a socket.
 *
 * The loader takes the FIRST SUCCESS of a logical unit as its fact. A failed or an
 * incomplete response is never turned into an observed fact, and every attempt of a
 * logical unit is kept: a second, different success is a conflict, not a replacement.
 */

import { existsSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  PHASE31B_MAX_LOGICAL_CACHE_BYTES,
  PHASE31B_MODULE_VERSION,
  PHASE31B_PACKAGE_VERSION,
  PHASE31B_SOFTWARE_MANIFEST_SHA256,
  Phase31BError,
} from '../contracts.js';
import { phase31bEvidencePath, phase31bPhysicalFileSha256, phase31bReadBoundedText } from '../io.js';
import { phase31bValidateLoadedEnvelope } from '../envelope.js';
import { phase31bLogicalId, phase31bProviderCode } from '../plan.js';

import {
  phase31ParseActions,
  phase31ParseBars,
  phase31ParseListing,
} from '../../data-v1/producer/parse.js';
import type {
  Phase31ActionCandidate,
  Phase31BarRow,
  Phase31ParsedEnvelope,
} from '../../data-v1/producer/parse.js';

/** The envelope, as the producer reads it. */
export interface Phase31BProducerEnvelope {
  readonly envelope: Phase31ParsedEnvelope;
  readonly bytes: number;
  readonly attempt: number;
  readonly fileName: string;
}

/** The bundle of one symbol, as the producer loads it. */
export interface Phase31BProducerBundle {
  readonly symbol: string;
  readonly providerCode: string;
  readonly ipoDate: string | null;
  readonly outDate: string | null;
  readonly observationTime: string;
  readonly rawObservationTime: string;
  readonly qfqObservationTime: string;
  readonly listingStatus: string;
  readonly rawStatus: string;
  readonly qfqStatus: string;
  readonly raw: readonly Phase31BarRow[];
  readonly qfq: readonly Phase31BarRow[];
  readonly actions: readonly {
    readonly year: number;
    readonly observationTime: string;
    readonly status: string;
    readonly candidates: readonly Phase31ActionCandidate[];
  }[];
  readonly supplementaryTiming: ReadonlyMap<
    number,
    { readonly date: string; readonly path: string; readonly sha256: string }
  >;
  readonly evidence: ReadonlyMap<string, { readonly path: string; readonly sha256: string }>;
  readonly bytes: number;
}

/** The loader of the producer. */
export interface Phase31BProducerLoader {
  readonly load: (symbol: string) => Phase31BProducerBundle;
  readonly release: () => void;
  readonly peakBytes: () => number;
}

/** The separator between the logical identity and the attempt of a file name. */
export const PHASE31B_ENVELOPE_SEPARATOR = '--';

/**
 * The index of the provider envelopes.
 *
 * The index maps the logical identity to its attempt files, ordered by the attempt number,
 * so the first success of a logical unit is the first file that carries one.
 */
export function phase31bIndexEnvelopes(
  envelopeRoot: string,
): ReadonlyMap<string, readonly string[]> {
  const index = new Map<string, string[]>();
  if (!existsSync(envelopeRoot)) return index;
  for (const name of readdirSync(envelopeRoot).sort()) {
    if (!name.endsWith('.json')) continue;
    const separator = name.lastIndexOf(PHASE31B_ENVELOPE_SEPARATOR);
    if (separator <= 0) continue;
    const logicalId = name.slice(0, separator);
    const known = index.get(logicalId) ?? [];
    known.push(name);
    index.set(logicalId, known);
  }
  return index;
}

/** Read one provider envelope. */
export function phase31bReadEnvelope(
  envelopeRoot: string,
  fileName: string,
): Phase31BProducerEnvelope {
  const path = resolve(envelopeRoot, fileName);
  if (!existsSync(path)) {
    throw new Phase31BError('envelope', `the provider envelope ${fileName} is missing`);
  }
  const bytes = statSync(path).size;
  const raw = JSON.parse(phase31bReadBoundedText(path, PHASE31B_MAX_LOGICAL_CACHE_BYTES)) as unknown;
  // The loader validates the envelope it REALLY reads: the source kind, the software
  // identity, the recomputed content digest and the pages.
  const failures = phase31bValidateLoadedEnvelope(raw as Record<string, unknown>, {
    softwareManifestSha256: PHASE31B_SOFTWARE_MANIFEST_SHA256,
    packageVersion: PHASE31B_PACKAGE_VERSION,
    moduleVersion: PHASE31B_MODULE_VERSION,
    transportDigestOf: (relativePath: string): string | null => {
      const evidence = phase31bEvidencePath(envelopeRoot, relativePath);
      if (!existsSync(evidence)) return null;
      try {
        return phase31bPhysicalFileSha256(evidence, 1024 * 1024);
      } catch {
        return null;
      }
    },
  });
  if (failures.length > 0) {
    throw new Phase31BError('envelope', `${fileName}: ${failures.join('; ')}`);
  }
  const record = raw as {
    logicalId: string;
    method: string;
    args: Record<string, unknown>;
    completedAt: string;
    fields: string[];
    rows: string[][];
    status: string;
    errorCode: string;
  };
  const separator = fileName.lastIndexOf(PHASE31B_ENVELOPE_SEPARATOR);
  if (separator <= 0 || fileName.slice(0, separator) !== record.logicalId) {
    throw new Phase31BError(
      'envelope-identity',
      `the provider envelope ${fileName} carries the identity ${record.logicalId}`,
    );
  }
  const attemptText = fileName.slice(separator + PHASE31B_ENVELOPE_SEPARATOR.length, -'.json'.length);
  const attempt = Number(attemptText);
  if (!Number.isSafeInteger(attempt) || attempt < 0) {
    throw new Phase31BError('envelope', `the provider envelope ${fileName} carries a malformed attempt`);
  }
  return {
    envelope: {
      logicalId: record.logicalId,
      method: record.method,
      args: record.args,
      observationTime: record.completedAt,
      sourcePath: fileName,
      sourceSha256: phase31bPhysicalFileSha256(path, PHASE31B_MAX_LOGICAL_CACHE_BYTES),
      fields: record.fields,
      rows: record.rows,
      status: record.status,
      errorCode: record.errorCode,
    },
    bytes,
    attempt,
    fileName,
  };
}

/**
 * The first successful response of one logical unit.
 *
 * The attempts are kept: a failed attempt never hides a later success and a later success
 * never replaces the first one.
 */
export function phase31bCanonicalResponse(
  envelopeRoot: string,
  files: readonly string[],
): Phase31BProducerEnvelope | null {
  let fallback: Phase31BProducerEnvelope | null = null;
  for (const file of [...files].sort()) {
    const read = phase31bReadEnvelope(envelopeRoot, file);
    if (fallback === null) fallback = read;
    if (read.envelope.status === 'SUCCESS' || read.envelope.status === 'VERIFIED_EMPTY') {
      return read;
    }
  }
  return fallback;
}

/**
 * Create the bounded loader of the producer.
 */
export function phase31bCreateProducerLoader(input: {
  readonly envelopeRoot: string;
  readonly evidencePrefix: string;
  readonly window: { readonly start: string; readonly end: string };
  readonly firstDividendYear: number;
  readonly lastDividendYear: number;
  readonly inputObservationTime: string;
  readonly maxSymbolBytes?: number;
}): Phase31BProducerLoader {
  const maxSymbolBytes = input.maxSymbolBytes ?? PHASE31B_MAX_LOGICAL_CACHE_BYTES;
  const index = phase31bIndexEnvelopes(input.envelopeRoot);
  let held: Phase31BProducerBundle | null = null;
  let peak = 0;

  const release = (): void => { held = null; };

  const load = (symbol: string): Phase31BProducerBundle => {
    release();
    const providerCode = phase31bProviderCode(symbol);
    const filesOf = (logicalId: string): readonly string[] => index.get(logicalId) ?? [];

    const listingId = phase31bLogicalId('query_stock_basic', { code: providerCode });
    const rawId = phase31bLogicalId('query_history_k_data_plus', {
      code: providerCode,
      fields: 'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST',
      start_date: input.window.start,
      end_date: input.window.end,
      frequency: 'd',
      adjustflag: '3',
    });
    const qfqId = phase31bLogicalId('query_history_k_data_plus', {
      code: providerCode,
      fields: 'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST',
      start_date: input.window.start,
      end_date: input.window.end,
      frequency: 'd',
      adjustflag: '2',
    });
    const dividendIds: { readonly year: number; readonly logicalId: string }[] = [];
    for (let year = input.firstDividendYear; year <= input.lastDividendYear; year += 1) {
      dividendIds.push({
        year,
        logicalId: phase31bLogicalId('query_dividend_data', {
          code: providerCode,
          year: String(year),
          yearType: 'report',
        }),
      });
    }

    // The size of the raw evidence of this symbol is checked BEFORE anything is read.
    let declared = 0;
    for (const logicalId of [listingId, rawId, qfqId, ...dividendIds.map((row) => row.logicalId)]) {
      for (const file of filesOf(logicalId)) {
        declared += statSync(resolve(input.envelopeRoot, file)).size;
      }
    }
    if (declared > maxSymbolBytes) {
      throw new Phase31BError(
        'symbol-cache',
        `the symbol ${symbol} occupies ${declared} bytes instead of the bound ${maxSymbolBytes}`,
      );
    }

    const evidence = new Map<string, { readonly path: string; readonly sha256: string }>();
    const register = (
      key: string,
      read: Phase31BProducerEnvelope | null,
    ): void => {
      if (read === null) return;
      evidence.set(key, {
        path: `${input.evidencePrefix}/${read.envelope.sourcePath}`,
        sha256: read.envelope.sourceSha256,
      });
    };

    const basic = phase31bCanonicalResponse(input.envelopeRoot, filesOf(listingId));
    const listing = basic !== null && basic.envelope.status === 'SUCCESS'
      ? phase31ParseListing(basic.envelope, { code: providerCode })
      : { code: providerCode, ipoDate: null, outDate: null };
    register(`${symbol}-listing`, basic);

    const bars = new Map<string, readonly Phase31BarRow[]>();
    const statuses = new Map<string, string>();
    let rawObservationTime = input.inputObservationTime;
    let qfqObservationTime = input.inputObservationTime;
    for (const pair of [
      { logicalId: rawId, adjustflag: '3', type: 'raw' },
      { logicalId: qfqId, adjustflag: '2', type: 'qfq' },
    ] as const) {
      const history = phase31bCanonicalResponse(input.envelopeRoot, filesOf(pair.logicalId));
      statuses.set(pair.type, history?.envelope.status ?? 'MISSING');
      if (
        history !== null &&
        (history.envelope.status === 'SUCCESS' || history.envelope.status === 'VERIFIED_EMPTY')
      ) {
        bars.set(
          pair.type,
          phase31ParseBars(history.envelope, {
            code: providerCode,
            adjustflag: pair.adjustflag,
            window: input.window,
          }),
        );
      }
      register(`${symbol}-${pair.type}`, history);
      if (pair.type === 'raw') rawObservationTime = history?.envelope.observationTime ?? input.inputObservationTime;
      else qfqObservationTime = history?.envelope.observationTime ?? input.inputObservationTime;
    }

    const actions: {
      year: number;
      observationTime: string;
      status: string;
      candidates: readonly Phase31ActionCandidate[];
    }[] = [];
    for (const row of dividendIds) {
      const dividend = phase31bCanonicalResponse(input.envelopeRoot, filesOf(row.logicalId));
      const usable =
        dividend !== null &&
        (dividend.envelope.status === 'SUCCESS' || dividend.envelope.status === 'VERIFIED_EMPTY');
      actions.push({
        year: row.year,
        observationTime: dividend?.envelope.observationTime ?? input.inputObservationTime,
        status: dividend?.envelope.status ?? 'MISSING',
        candidates: usable ? phase31ParseActions(dividend.envelope, row.year) : [],
      });
      register(`dividend-${symbol}-${String(row.year)}`, dividend);
    }

    if (declared > peak) peak = declared;
    held = {
      symbol,
      providerCode,
      ipoDate: listing.ipoDate,
      outDate: listing.outDate,
      observationTime: basic?.envelope.observationTime ?? input.inputObservationTime,
      listingStatus: basic?.envelope.status ?? 'MISSING',
      rawStatus: statuses.get('raw') ?? 'MISSING',
      qfqStatus: statuses.get('qfq') ?? 'MISSING',
      rawObservationTime,
      qfqObservationTime,
      raw: bars.get('raw') ?? [],
      qfq: bars.get('qfq') ?? [],
      actions,
      supplementaryTiming: new Map(),
      evidence,
      bytes: declared,
    };
    return held;
  };

  return Object.freeze({ load, release, peakBytes: () => peak });
}

/** The physical digest of one file of the evidence, used by the reports. */
export function phase31bEvidenceDigest(path: string): string {
  return phase31bPhysicalFileSha256(path, PHASE31B_MAX_LOGICAL_CACHE_BYTES);
}
