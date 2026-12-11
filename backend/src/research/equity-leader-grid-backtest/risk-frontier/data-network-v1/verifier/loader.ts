/**
 * PHASE31B-PROVIDER-BOUNDARY — the INDEPENDENT VERIFIER's bounded loader.
 *
 * The verifier reads the provider envelopes again and it derives the facts with its OWN
 * code: it addresses the columns through its own name map, it validates the values with
 * its own predicates and it keeps its own row model. It never imports the producer's
 * loader, its parser or its normalizer.
 *
 * The loader takes the first success of a logical unit, exactly like the producer, and it
 * keeps every attempt of a logical unit.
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
import { phase31bVerifierLogicalId, phase31bVerifierProviderCode } from './plan.js';

import {
  phase31VerifierActions,
  phase31VerifierBars,
  phase31VerifierColumns,
  phase31VerifierListing,
} from '../../data-v1/verifier/parse.js';
import type {
  Phase31VerifierAction,
  Phase31VerifierBar,
  Phase31VerifierEnvelope,
  Phase31VerifierListing,
} from '../../data-v1/verifier/parse.js';
import type { Phase31VerifierSymbol } from '../../data-v1/verifier/loader.js';

/** The envelope, as the verifier reads it. */
export interface Phase31BVerifierRead {
  readonly envelope: Phase31VerifierEnvelope;
  readonly bytes: number;
  readonly attempt: number;
  readonly fileName: string;
}

/** The index of the provider envelopes, as the verifier reads it. */
export function phase31bVerifierIndexEnvelopes(
  envelopeRoot: string,
): ReadonlyMap<string, readonly string[]> {
  const index = new Map<string, string[]>();
  if (!existsSync(envelopeRoot)) return index;
  for (const name of readdirSync(envelopeRoot).sort()) {
    if (!name.endsWith('.json')) continue;
    const separator = name.lastIndexOf('--');
    if (separator <= 0) continue;
    const known = index.get(name.slice(0, separator)) ?? [];
    known.push(name);
    index.set(name.slice(0, separator), known);
  }
  return index;
}

/** Read one provider envelope with the verifier's own reader. */
export function phase31bVerifierReadEnvelope(
  envelopeRoot: string,
  fileName: string,
): Phase31BVerifierRead {
  const path = resolve(envelopeRoot, fileName);
  if (!existsSync(path)) {
    throw new Phase31BError('envelope', `the provider envelope ${fileName} is missing`);
  }
  const bytes = statSync(path).size;
  const raw = JSON.parse(phase31bReadBoundedText(path, PHASE31B_MAX_LOGICAL_CACHE_BYTES)) as unknown;
  // The verifier validates the envelope it REALLY reads, with its own reader: the source
  // kind, the software identity, the recomputed content digest and the pages.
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
  const separator = fileName.lastIndexOf('--');
  if (separator <= 0 || fileName.slice(0, separator) !== record.logicalId) {
    throw new Phase31BError(
      'envelope-identity',
      `the provider envelope ${fileName} carries the identity ${record.logicalId}`,
    );
  }
  const attempt = Number(fileName.slice(separator + 2, -'.json'.length));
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
      status: record.status,
      errorCode: record.errorCode,
      columns: phase31VerifierColumns(record.fields),
      rows: record.rows,
    },
    bytes,
    attempt,
    fileName,
  };
}

/** The first successful response of one logical unit, as the verifier reads it. */
export function phase31bVerifierCanonicalResponse(
  envelopeRoot: string,
  files: readonly string[],
): Phase31BVerifierRead | null {
  let fallback: Phase31BVerifierRead | null = null;
  for (const file of [...files].sort()) {
    const read = phase31bVerifierReadEnvelope(envelopeRoot, file);
    if (fallback === null) fallback = read;
    if (read.envelope.status === 'SUCCESS' || read.envelope.status === 'VERIFIED_EMPTY') {
      return read;
    }
  }
  return fallback;
}

/** The loader of the verifier. */
export interface Phase31BVerifierLoader {
  readonly load: (symbol: string) => Phase31VerifierSymbol;
  readonly release: () => void;
  readonly peakBytes: () => number;
}

/**
 * Create the bounded loader of the verifier.
 */
export function phase31bCreateVerifierLoader(input: {
  readonly envelopeRoot: string;
  readonly evidencePrefix: string;
  readonly window: { readonly start: string; readonly end: string };
  readonly firstDividendYear: number;
  readonly lastDividendYear: number;
  readonly inputObservationTime: string;
  readonly maxSymbolBytes?: number;
}): Phase31BVerifierLoader {
  const maxSymbolBytes = input.maxSymbolBytes ?? PHASE31B_MAX_LOGICAL_CACHE_BYTES;
  const index = phase31bVerifierIndexEnvelopes(input.envelopeRoot);
  let held: Phase31VerifierSymbol | null = null;
  let peak = 0;

  const release = (): void => { held = null; };

  const load = (symbol: string): Phase31VerifierSymbol => {
    release();
    const providerCode = phase31bVerifierProviderCode(symbol);
    const filesOf = (logicalId: string): readonly string[] => index.get(logicalId) ?? [];
    const listingId = phase31bVerifierLogicalId('query_stock_basic', { code: providerCode });
    const rawId = phase31bVerifierLogicalId('query_history_k_data_plus', {
      code: providerCode,
      fields: 'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST',
      start_date: input.window.start,
      end_date: input.window.end,
      frequency: 'd',
      adjustflag: '3',
    });
    const qfqId = phase31bVerifierLogicalId('query_history_k_data_plus', {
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
        logicalId: phase31bVerifierLogicalId('query_dividend_data', {
          code: providerCode,
          year: String(year),
          yearType: 'report',
        }),
      });
    }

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
    const register = (key: string, read: Phase31BVerifierRead | null): void => {
      if (read === null) return;
      evidence.set(key, {
        path: `${input.evidencePrefix}/${read.envelope.sourcePath}`,
        sha256: read.envelope.sourceSha256,
      });
    };

    const basic = phase31bVerifierCanonicalResponse(input.envelopeRoot, filesOf(listingId));
    const listing: Phase31VerifierListing = basic !== null && basic.envelope.status === 'SUCCESS'
      ? phase31VerifierListing(basic.envelope, { code: providerCode })
      : { code: providerCode, ipo: null, out: null };
    register(`${symbol}-listing`, basic);

    const bars = new Map<string, readonly Phase31VerifierBar[]>();
    const statuses = new Map<string, string>();
    let rawObservationTime = input.inputObservationTime;
    let qfqObservationTime = input.inputObservationTime;
    for (const pair of [
      { logicalId: rawId, adjustflag: '3', type: 'raw' },
      { logicalId: qfqId, adjustflag: '2', type: 'qfq' },
    ] as const) {
      const history = phase31bVerifierCanonicalResponse(input.envelopeRoot, filesOf(pair.logicalId));
      statuses.set(pair.type, history?.envelope.status ?? 'MISSING');
      if (
        history !== null &&
        (history.envelope.status === 'SUCCESS' || history.envelope.status === 'VERIFIED_EMPTY')
      ) {
        bars.set(
          pair.type,
          phase31VerifierBars(history.envelope, {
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
      actions: readonly Phase31VerifierAction[];
    }[] = [];
    for (const row of dividendIds) {
      const dividend = phase31bVerifierCanonicalResponse(input.envelopeRoot, filesOf(row.logicalId));
      const usable =
        dividend !== null &&
        (dividend.envelope.status === 'SUCCESS' || dividend.envelope.status === 'VERIFIED_EMPTY');
      actions.push({
        year: row.year,
        observationTime: dividend?.envelope.observationTime ?? input.inputObservationTime,
        status: dividend?.envelope.status ?? 'MISSING',
        actions: usable ? phase31VerifierActions(dividend.envelope, row.year) : [],
      });
      register(`dividend-${symbol}-${String(row.year)}`, dividend);
    }

    if (declared > peak) peak = declared;
    held = {
      symbol,
      providerCode,
      listing,
      observationTime: basic?.envelope.observationTime ?? input.inputObservationTime,
      rawObservationTime,
      qfqObservationTime,
      listingStatus: basic?.envelope.status ?? 'MISSING',
      rawStatus: statuses.get('raw') ?? 'MISSING',
      qfqStatus: statuses.get('qfq') ?? 'MISSING',
      bars,
      actions,
      supplementaryTiming: new Map(),
      evidence,
      bytes: declared,
    };
    return held;
  };

  return Object.freeze({ load, release, peakBytes: () => peak });
}
