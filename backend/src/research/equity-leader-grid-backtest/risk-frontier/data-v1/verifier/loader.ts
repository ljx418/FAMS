/**
 * PHASE31-DATA-ADAPTER — the VERIFIER's bounded loader.
 *
 * The verifier reads the sealed raw evidence again with its own code. It loads one symbol
 * at a time, it checks the total size of the raw evidence of that symbol BEFORE it reads
 * anything and it releases the symbol before the next one is loaded, so the memory of the
 * verifier never accumulates across the symbols.
 *
 * The response of every attempt of a logical unit is its own file: the verifier takes the
 * first success as its fact and it never turns a failed or an incomplete response into an
 * observed fact.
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
  Phase31VerifierAction,
  Phase31VerifierBar,
  Phase31VerifierEnvelope,
  Phase31VerifierListing,
  phase31VerifierActions,
  phase31VerifierBars,
  phase31VerifierColumns,
  phase31VerifierListing,
} from './parse.js';
import { phase31LogicalIdOfFileName } from '../transport.js';

/** The refusal of an exhausted bounded buffer. */
export class Phase31VerifierResourceError extends Error {
  constructor(readonly rule: string, detail: string) {
    super(`BLOCKED_RESOURCE ${rule}: ${detail}`);
    this.name = 'Phase31VerifierResourceError';
  }
}

/** The history fields of the frozen request, as the verifier spells them. */
export const PHASE31_VERIFIER_HISTORY_FIELDS =
  'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST';

/** The relative path of the supplementary listing timing table inside the raw evidence. */
export const PHASE31_VERIFIER_SUPPLEMENTARY_FILE = 'supplementary-listing-timing.json';

/** One symbol, as the verifier loads it. */
export interface Phase31VerifierSymbol {
  readonly symbol: string;
  readonly providerCode: string;
  readonly listing: Phase31VerifierListing;
  /** the completion time of the listing response */
  readonly observationTime: string;
  /** the completion time of the raw history response */
  readonly rawObservationTime: string;
  /** the completion time of the qfq history response */
  readonly qfqObservationTime: string;
  readonly listingStatus: string;
  readonly rawStatus: string;
  readonly qfqStatus: string;
  readonly bars: ReadonlyMap<string, readonly Phase31VerifierBar[]>;
  readonly actions: readonly {
    readonly year: number;
    readonly observationTime: string;
    readonly status: string;
    readonly actions: readonly Phase31VerifierAction[];
  }[];
  readonly supplementaryTiming: ReadonlyMap<
    number,
    { readonly date: string; readonly path: string; readonly sha256: string }
  >;
  /** the evidence of this symbol, by its evidence key */
  readonly evidence: ReadonlyMap<string, { readonly path: string; readonly sha256: string }>;
  readonly bytes: number;
}

/** The loader of the verifier. */
export interface Phase31VerifierLoader {
  readonly load: (symbol: string) => Phase31VerifierSymbol;
  readonly release: () => void;
  readonly peakBytes: () => number;
}

/**
 * Read one sealed envelope with the verifier's own reader.
 */
export function phase31VerifierReadEnvelope(
  rawRoot: string,
  fileName: string,
): { readonly envelope: Phase31VerifierEnvelope; readonly bytes: number } {
  const path = resolve(rawRoot, fileName);
  if (!existsSync(path)) {
    throw new Phase31ContractError('envelope', `the envelope ${fileName} is missing`);
  }
  const size = statSync(path).size;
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
      status: record.status,
      errorCode: record.errorCode,
      columns: phase31VerifierColumns(record.fields),
      rows: record.rows,
    },
    bytes: size,
  };
}

/**
 * The index of the raw evidence, as the verifier builds it.
 */
export function phase31VerifierIndexRaw(
  rawRoot: string,
): ReadonlyMap<string, readonly string[]> {
  const index = new Map<string, string[]>();
  for (const name of phase31OrderResponseFiles(rawRoot, readdirSync(rawRoot))) {
    if (!name.endsWith('.json')) continue;
    if (name === PHASE31_VERIFIER_SUPPLEMENTARY_FILE) continue;
    const logicalId = phase31LogicalIdOfFileName(name);
    const known = index.get(logicalId);
    if (known === undefined) index.set(logicalId, [name]);
    else known.push(name);
  }
  return index;
}

/**
 * The first successful response of one logical unit, as the verifier selects it.
 */
export function phase31VerifierCanonicalResponse(
  rawRoot: string,
  files: readonly string[],
): { readonly envelope: Phase31VerifierEnvelope; readonly bytes: number } {
  let first: { readonly envelope: Phase31VerifierEnvelope; readonly bytes: number } | null = null;
  for (const file of phase31OrderResponseFiles(rawRoot, files)) {
    const read = phase31VerifierReadEnvelope(rawRoot, file);
    if (first === null) first = read;
    if (read.envelope.status === 'SUCCESS' || read.envelope.status === 'VERIFIED_EMPTY') {
      return read;
    }
  }
  if (first === null) {
    throw new Phase31ContractError('envelope', 'the logical unit carries no response');
  }
  return first;
}

/**
 * The supplementary listing timing table, as the verifier reads it.
 */
export function phase31VerifierSupplementaryTiming(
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
  const path = resolve(rawRoot, PHASE31_VERIFIER_SUPPLEMENTARY_FILE);
  if (!existsSync(path)) {
    return { rows, path: PHASE31_VERIFIER_SUPPLEMENTARY_FILE, sha256: '' };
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
      path: PHASE31_VERIFIER_SUPPLEMENTARY_FILE,
      sha256,
    });
  }
  return { rows, path: PHASE31_VERIFIER_SUPPLEMENTARY_FILE, sha256 };
}

/**
 * Create the bounded loader of the verifier.
 */
export function phase31CreateVerifierLoader(input: {
  readonly rawRoot: string;
  readonly evidencePrefix: string;
  readonly maxSymbolBytes?: number;
  readonly firstDividendYear?: number;
  readonly lastDividendYear?: number;
  readonly window?: { readonly start: string; readonly end: string };
  readonly inputObservationTime?: string;
}): Phase31VerifierLoader {
  const bound = input.maxSymbolBytes ?? PHASE31_MAX_SYMBOL_CACHE_BYTES;
  const firstYear = input.firstDividendYear ?? 2005;
  const lastYear = input.lastDividendYear ?? 2026;
  const window = input.window ?? { start: '2005-11-01', end: '2026-10-28' };
  const index = phase31VerifierIndexRaw(input.rawRoot);
  const missingObservation = (): string => {
    const value = input.inputObservationTime;
    if (value === undefined || !Number.isFinite(Date.parse(value))) {
      throw new Phase31ContractError('input-time', 'an absent response requires input-seal observation time');
    }
    return value;
  };
  const supplementary = phase31VerifierSupplementaryTiming(input.rawRoot);
  let peak = 0;

  const filesOf = (logicalId: string): readonly string[] => {
    const known = index.get(logicalId);
    return known ?? [];
  };

  const load = (symbol: string): Phase31VerifierSymbol => {
    const head = symbol.slice(0, 1);
    let providerCode: string;
    if (head === '6') providerCode = `sh.${symbol}`;
    else if (head === '0' || head === '3') providerCode = `sz.${symbol}`;
    else {
      throw new Phase31ContractError(
        'provider-code',
        `the symbol ${symbol} carries the unknown prefix ${head}`,
      );
    }
    const listingId = phase31LogicalId('query_stock_basic', { code: providerCode });
    const rawId = phase31LogicalId('query_history_k_data_plus', {
      code: providerCode,
      fields: PHASE31_VERIFIER_HISTORY_FIELDS,
      start_date: window.start,
      end_date: window.end,
      frequency: 'd',
      adjustflag: '3',
    });
    const qfqId = phase31LogicalId('query_history_k_data_plus', {
      code: providerCode,
      fields: PHASE31_VERIFIER_HISTORY_FIELDS,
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
    if (declared > bound) {
      throw new Phase31VerifierResourceError(
        'symbol-cache',
        `the symbol ${symbol} occupies ${declared} bytes instead of the bound ${bound}`,
      );
    }

    const evidence = new Map<string, { readonly path: string; readonly sha256: string }>();
    const register = (
      key: string,
      read: { readonly envelope: Phase31VerifierEnvelope; readonly bytes: number } | null,
    ): void => {
      if (read === null) return;
      evidence.set(key, {
        path: `${input.evidencePrefix}/${read.envelope.sourcePath}`,
        sha256: read.envelope.sourceSha256,
      });
    };

    const listingFiles = filesOf(listingId);
    const basic = listingFiles.length > 0 ? phase31VerifierCanonicalResponse(input.rawRoot, listingFiles) : null;
    const listing = basic !== null && basic.envelope.status === 'SUCCESS'
      ? phase31VerifierListing(basic.envelope, { code: providerCode })
      : { code: providerCode, ipo: null, out: null };
    register(`${symbol}-listing`, basic);

    const bars = new Map<string, readonly Phase31VerifierBar[]>();
    const statuses: Record<string, string> = {};
    let rawObservationTime = '';
    let qfqObservationTime = '';
    for (const pair of [
      { logicalId: rawId, adjustflag: '3', type: 'raw' },
      { logicalId: qfqId, adjustflag: '2', type: 'qfq' },
    ] as const) {
      const available = filesOf(pair.logicalId);
      const history = available.length === 0 ? null : phase31VerifierCanonicalResponse(input.rawRoot, available);
      statuses[pair.type] = history?.envelope.status ?? 'MISSING';
      const usable =
        history !== null && (history.envelope.status === 'SUCCESS' || history.envelope.status === 'VERIFIED_EMPTY');
      if (usable) {
        bars.set(
          pair.type,
          phase31VerifierBars(history.envelope, {
            code: providerCode,
            adjustflag: pair.adjustflag,
            window,
          }),
        );
      }
      register(`${symbol}-${pair.type}`, history);
      if (pair.type === 'raw') rawObservationTime = history?.envelope.observationTime ?? missingObservation();
      else qfqObservationTime = history?.envelope.observationTime ?? missingObservation();
    }

    const actions: {
      year: number;
      observationTime: string;
      status: string;
      actions: readonly Phase31VerifierAction[];
    }[] = [];
    for (const row of dividendIds) {
      const available = filesOf(row.logicalId);
      const dividend = available.length === 0 ? null : phase31VerifierCanonicalResponse(input.rawRoot, available);
      const usable =
        dividend !== null && (dividend.envelope.status === 'SUCCESS' || dividend.envelope.status === 'VERIFIED_EMPTY');
      actions.push({
        year: row.year,
        observationTime: dividend?.envelope.observationTime ?? missingObservation(),
        status: dividend?.envelope.status ?? 'MISSING',
        actions: usable ? phase31VerifierActions(dividend.envelope, row.year) : [],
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
      evidence.set(PHASE31_VERIFIER_SUPPLEMENTARY_FILE, {
        path: `${input.evidencePrefix}/${PHASE31_VERIFIER_SUPPLEMENTARY_FILE}`,
        sha256: supplementary.sha256,
      });
    }

    if (declared > peak) peak = declared;
    return {
      symbol,
      providerCode,
      listing,
      observationTime: basic?.envelope.observationTime ?? missingObservation(),
      listingStatus: basic?.envelope.status ?? 'MISSING',
      rawStatus: statuses['raw'] ?? 'MISSING',
      qfqStatus: statuses['qfq'] ?? 'MISSING',
      rawObservationTime,
      qfqObservationTime,
      bars,
      actions,
      supplementaryTiming,
      evidence,
      bytes: declared,
    };
  };

  return Object.freeze({
    load,
    release: () => undefined,
    peakBytes: () => peak,
  });
}
