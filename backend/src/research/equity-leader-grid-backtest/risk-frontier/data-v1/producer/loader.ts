/**
 * PHASE31-DATA-ADAPTER — the PRODUCER's bounded loader.
 *
 * The loader reads the sealed raw evidence of one symbol at a time. The total size of the
 * raw evidence of one symbol is checked BEFORE anything is read, so a symbol that would
 * exceed the bound of 32 mebibytes is refused before a buffer is allocated. The buffer of
 * one symbol is released as soon as the symbol is done, so the memory never accumulates
 * across the symbols.
 *
 * The response of every attempt of a logical unit is its own file. The loader takes the
 * FIRST SUCCESS of a logical unit as its fact and it never turns a failed or an incomplete
 * response into an observed fact.
 *
 * The loader owns no data semantics: it hands the envelopes to the producer's own parser.
 */

import { existsSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { phase31OrderResponseFiles } from '../ledger.js';
import { phase31ReadBoundedText } from '../io.js';

import {
  PHASE31_MAX_SYMBOL_CACHE_BYTES,
  Phase31ContractError,
  phase31CanonicalFileDigest,
  phase31LogicalId,
  phase31ValidateEnvelope,
} from '../contracts.js';
import {
  Phase31ActionCandidate,
  Phase31BarRow,
  Phase31ParsedEnvelope,
  phase31ParseActions,
  phase31ParseBars,
  phase31ParseListing,
} from './parse.js';
import { phase31LogicalIdOfFileName } from '../transport.js';

/** The refusal of an exhausted bounded buffer. */
export class Phase31ProducerResourceError extends Error {
  constructor(readonly rule: string, detail: string) {
    super(`BLOCKED_RESOURCE ${rule}: ${detail}`);
    this.name = 'Phase31ProducerResourceError';
  }
}

/** The history fields of the frozen request. */
export const PHASE31_PRODUCER_HISTORY_FIELDS =
  'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST';

/** One loaded symbol. */
export interface Phase31ProducerSymbolBundle {
  readonly symbol: string;
  readonly providerCode: string;
  readonly ipoDate: string | null;
  readonly outDate: string | null;
  /** the completion time of the listing response */
  readonly observationTime: string;
  /** the completion time of the raw history response */
  readonly rawObservationTime: string;
  /** the completion time of the qfq history response */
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
  /** the evidence of this symbol, by its evidence key */
  readonly evidence: ReadonlyMap<string, { readonly path: string; readonly sha256: string }>;
  /** the number of raw bytes that this symbol occupied */
  readonly bytes: number;
}

/** The loader of the producer. */
export interface Phase31ProducerLoader {
  /** load the bundle of one symbol and release the bundle of the previous symbol */
  readonly load: (symbol: string) => Phase31ProducerSymbolBundle;
  /** release the bundle that is currently held */
  readonly release: () => void;
  /** the largest number of raw bytes that one symbol occupied */
  readonly peakBytes: () => number;
}

/** The relative path of the supplementary listing timing table inside the raw evidence. */
export const PHASE31_SUPPLEMENTARY_TIMING_FILE = 'supplementary-listing-timing.json';

/**
 * Read one sealed envelope of the raw evidence.
 */
export function phase31ProducerReadEnvelope(
  rawRoot: string,
  fileName: string,
): { readonly envelope: Phase31ParsedEnvelope; readonly bytes: number } {
  const path = resolve(rawRoot, fileName);
  if (!existsSync(path)) {
    throw new Phase31ContractError('envelope', `the envelope ${fileName} is missing`);
  }
  const bytes = statSync(path).size;
  const raw = JSON.parse(phase31ReadBoundedText(path, PHASE31_MAX_SYMBOL_CACHE_BYTES)) as unknown;
  const failures = phase31ValidateEnvelope(raw);
  if (failures.length > 0) {
    throw new Phase31ContractError('envelope', `${fileName}: ${failures.join('; ')}`);
  }
  const record = raw as {
    logicalId: string;
    method: string;
    args: Record<string, unknown>;
    observationTime: string;
    fields: string[];
    rows: (string[])[];
    status: string;
    errorCode: string;
  };
  // The identity of the envelope is the identity of the request that produced it: a file
  // whose content carries another identity is a refusal and never a fact.
  if (record.logicalId !== phase31LogicalIdOfFileName(fileName)) {
    throw new Phase31ContractError(
      'envelope-identity',
      `the envelope ${fileName} carries the identity ${record.logicalId}`,
    );
  }
  return {
    envelope: {
      logicalId: record.logicalId,
      method: record.method,
      args: record.args,
      observationTime: record.observationTime,
      sourcePath: fileName,
      sourceSha256: phase31CanonicalFileDigest(raw),
      fields: record.fields,
      rows: record.rows,
      status: record.status,
      errorCode: record.errorCode,
    },
    bytes,
  };
}

/**
 * The index of the raw evidence: the response files of every logical unit.
 *
 * The index is built once and it is sorted by the attempt number, so the first success of
 * a logical unit is the first file that carries one.
 */
export function phase31ProducerIndexRawEvidence(
  rawRoot: string,
): ReadonlyMap<string, readonly string[]> {
  const index = new Map<string, string[]>();
  for (const name of phase31OrderResponseFiles(rawRoot, readdirSync(rawRoot))) {
    if (!name.endsWith('.json')) continue;
    if (name === PHASE31_SUPPLEMENTARY_TIMING_FILE) continue;
    const logicalId = phase31LogicalIdOfFileName(name);
    const known = index.get(logicalId) ?? [];
    known.push(name);
    index.set(logicalId, known);
  }
  return index;
}

/**
 * The first successful response of one logical unit.
 */
export function phase31ProducerCanonicalResponse(
  rawRoot: string,
  files: readonly string[],
): { readonly envelope: Phase31ParsedEnvelope; readonly bytes: number } {
  let fallback: { readonly envelope: Phase31ParsedEnvelope; readonly bytes: number } | null = null;
  for (const file of phase31OrderResponseFiles(rawRoot, files)) {
    const read = phase31ProducerReadEnvelope(rawRoot, file);
    if (fallback === null) fallback = read;
    if (read.envelope.status === 'SUCCESS' || read.envelope.status === 'VERIFIED_EMPTY') {
      return read;
    }
  }
  if (fallback === null) {
    throw new Phase31ContractError('envelope', 'the logical unit carries no response');
  }
  return fallback;
}

/**
 * The supplementary listing timing table of the raw evidence.
 */
export function phase31ProducerSupplementaryTiming(
  rawRoot: string,
): {
  readonly rows: ReadonlyMap<
    string,
    { readonly date: string; readonly path: string; readonly sha256: string }
  >;
  readonly path: string;
  readonly sha256: string;
} {
  const rows = new Map<
    string,
    { readonly date: string; readonly path: string; readonly sha256: string }
  >();
  const path = resolve(rawRoot, PHASE31_SUPPLEMENTARY_TIMING_FILE);
  if (!existsSync(path)) {
    return { rows, path: PHASE31_SUPPLEMENTARY_TIMING_FILE, sha256: '' };
  }
  const raw = JSON.parse(phase31ReadBoundedText(path, PHASE31_MAX_SYMBOL_CACHE_BYTES)) as {
    readonly rows?: readonly {
      readonly symbol?: unknown;
      readonly reportYear?: unknown;
      readonly stockMarketDate?: unknown;
    }[];
  };
  const sha256 = phase31CanonicalFileDigest(raw);
  for (const row of raw.rows ?? []) {
    if (
      typeof row.symbol !== 'string' ||
      typeof row.reportYear !== 'number' ||
      typeof row.stockMarketDate !== 'string'
    ) {
      throw new Phase31ContractError(
        'supplementary-timing',
        'the supplementary listing timing carries an unknown shape',
      );
    }
    rows.set(`${row.symbol}|${String(row.reportYear)}`, {
      date: row.stockMarketDate,
      path: PHASE31_SUPPLEMENTARY_TIMING_FILE,
      sha256,
    });
  }
  return { rows, path: PHASE31_SUPPLEMENTARY_TIMING_FILE, sha256 };
}

/**
 * Create the bounded loader of the producer.
 */
export function phase31CreateProducerLoader(input: {
  readonly rawRoot: string;
  readonly evidencePrefix: string;
  readonly maxSymbolBytes?: number;
  readonly firstDividendYear?: number;
  readonly lastDividendYear?: number;
  readonly window?: { readonly start: string; readonly end: string };
  readonly inputObservationTime?: string;
}): Phase31ProducerLoader {
  const maxSymbolBytes = input.maxSymbolBytes ?? PHASE31_MAX_SYMBOL_CACHE_BYTES;
  const firstYear = input.firstDividendYear ?? 2005;
  const lastYear = input.lastDividendYear ?? 2026;
  const window = input.window ?? { start: '2005-11-01', end: '2026-10-28' };
  const index = phase31ProducerIndexRawEvidence(input.rawRoot);
  const absentTime = (): string => {
    const time = input.inputObservationTime;
    if (time === undefined || !Number.isFinite(Date.parse(time))) {
      throw new Phase31ContractError('input-time', 'missing-response rows require the sealed input observation time');
    }
    return time;
  };
  const supplementary = phase31ProducerSupplementaryTiming(input.rawRoot);
  let held: Phase31ProducerSymbolBundle | null = null;
  let peak = 0;

  const release = (): void => {
    held = null;
  };

  const load = (symbol: string): Phase31ProducerSymbolBundle => {
    release();
    const head = symbol.charAt(0);
    if (head !== '6' && head !== '0' && head !== '3') {
      throw new Phase31ContractError(
        'provider-code',
        `the symbol ${symbol} carries the unknown prefix ${head}`,
      );
    }
    const providerCode = head === '6' ? `sh.${symbol}` : `sz.${symbol}`;

    // ---- the files of this symbol ---------------------------------------------------------------
    const filesOf = (logicalId: string): readonly string[] => {
      const known = index.get(logicalId);
      return known ?? [];
    };
    const listingId = phase31LogicalId('query_stock_basic', { code: providerCode });
    const rawId = phase31LogicalId('query_history_k_data_plus', {
      code: providerCode,
      fields: PHASE31_PRODUCER_HISTORY_FIELDS,
      start_date: window.start,
      end_date: window.end,
      frequency: 'd',
      adjustflag: '3',
    });
    const qfqId = phase31LogicalId('query_history_k_data_plus', {
      code: providerCode,
      fields: PHASE31_PRODUCER_HISTORY_FIELDS,
      start_date: window.start,
      end_date: window.end,
      frequency: 'd',
      adjustflag: '2',
    });
    const dividendIds: { readonly year: number; readonly logicalId: string }[] = [];
    for (let year = firstYear; year <= lastYear; year += 1) {
      dividendIds.push({
        year,
        logicalId: phase31LogicalId('query_dividend_data', {
          code: providerCode,
          year: String(year),
          yearType: 'report',
        }),
      });
    }

    // ---- the size check BEFORE any read ------------------------------------------------------------
    let declared = 0;
    for (const logicalId of [listingId, rawId, qfqId, ...dividendIds.map((row) => row.logicalId)]) {
      for (const file of filesOf(logicalId)) {
        declared += statSync(resolve(input.rawRoot, file)).size;
      }
    }
    if (declared > maxSymbolBytes) {
      throw new Phase31ProducerResourceError(
        'symbol-cache',
        `the symbol ${symbol} occupies ${declared} bytes instead of the bound ${maxSymbolBytes}`,
      );
    }

    // ---- the responses ------------------------------------------------------------------------------
    const evidence = new Map<string, { readonly path: string; readonly sha256: string }>();
    const register = (
      key: string,
      read: { readonly envelope: Phase31ParsedEnvelope; readonly bytes: number } | null,
    ): void => {
      if (read === null) return;
      evidence.set(key, {
        path: `${input.evidencePrefix}/${read.envelope.sourcePath}`,
        sha256: read.envelope.sourceSha256,
      });
    };
    const basicFiles = filesOf(listingId);
    const basic = basicFiles.length === 0 ? null : phase31ProducerCanonicalResponse(input.rawRoot, basicFiles);
    const listing = basic?.envelope.status === 'SUCCESS'
      ? phase31ParseListing(basic.envelope, { code: providerCode })
      : { code: providerCode, ipoDate: null, outDate: null };
    register(`${symbol}-listing`, basic);

    const bars = new Map<string, readonly Phase31BarRow[]>();
    const statuses = new Map<string, string>();
    let rawObservationTime = '';
    let qfqObservationTime = '';
    for (const pair of [
      { logicalId: rawId, adjustflag: '3', type: 'raw' },
      { logicalId: qfqId, adjustflag: '2', type: 'qfq' },
    ] as const) {
      const historyFiles = filesOf(pair.logicalId);
      const history = historyFiles.length === 0 ? null : phase31ProducerCanonicalResponse(input.rawRoot, historyFiles);
      statuses.set(pair.type, history?.envelope.status ?? 'MISSING');
      if (
        history !== null && (history.envelope.status === 'SUCCESS' ||
        history.envelope.status === 'VERIFIED_EMPTY')
      ) {
        bars.set(
          pair.type,
          phase31ParseBars(history.envelope, {
            code: providerCode,
            adjustflag: pair.adjustflag,
            window,
          }),
        );
      }
      register(`${symbol}-${pair.type}`, history);
      if (pair.type === 'raw') rawObservationTime = history?.envelope.observationTime ?? absentTime();
      else qfqObservationTime = history?.envelope.observationTime ?? absentTime();
    }

    const actions: {
      year: number;
      observationTime: string;
      status: string;
      candidates: readonly Phase31ActionCandidate[];
    }[] = [];
    for (const row of dividendIds) {
      const dividendFiles = filesOf(row.logicalId);
      const dividend = dividendFiles.length === 0 ? null : phase31ProducerCanonicalResponse(input.rawRoot, dividendFiles);
      const usable =
        dividend !== null && (dividend.envelope.status === 'SUCCESS' || dividend.envelope.status === 'VERIFIED_EMPTY');
      actions.push({
        year: row.year,
        observationTime: dividend?.envelope.observationTime ?? absentTime(),
        status: dividend?.envelope.status ?? 'MISSING',
        candidates: usable ? phase31ParseActions(dividend.envelope, row.year) : [],
      });
      register(`dividend-${symbol}-${String(row.year)}`, dividend);
    }

    const supplementaryTiming = new Map<
      number,
      { readonly date: string; readonly path: string; readonly sha256: string }
    >();
    for (let year = firstYear; year <= lastYear; year += 1) {
      const found = supplementary.rows.get(`${symbol}|${String(year)}`);
      if (found !== undefined) supplementaryTiming.set(year, found);
    }
    // The supplementary table is a traceable evidence file: it is registered under its own
    // key, so a unit that uses it points at the file and not at the physical denominator.
    if (supplementary.sha256 !== '') {
      evidence.set(PHASE31_SUPPLEMENTARY_TIMING_FILE, {
        path: `${input.evidencePrefix}/${PHASE31_SUPPLEMENTARY_TIMING_FILE}`,
        sha256: supplementary.sha256,
      });
    }

    const measured = declared;
    if (measured > peak) peak = measured;
    held = {
      symbol,
      providerCode,
      ipoDate: listing.ipoDate,
      outDate: listing.outDate,
      observationTime: basic?.envelope.observationTime ?? absentTime(),
      listingStatus: basic?.envelope.status ?? 'MISSING',
      rawStatus: statuses.get('raw') ?? 'MISSING',
      qfqStatus: statuses.get('qfq') ?? 'MISSING',
      rawObservationTime,
      qfqObservationTime,
      raw: bars.get('raw') ?? [],
      qfq: bars.get('qfq') ?? [],
      actions,
      supplementaryTiming,
      evidence,
      bytes: measured,
    };
    return held;
  };

  return Object.freeze({ load, release, peakBytes: () => peak });
}
