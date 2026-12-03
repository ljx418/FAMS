/**
 * PHASE31B-PROVIDER-BOUNDARY — the INDEPENDENT VERIFIER's own plan.
 *
 * This module rebuilds the request denominator from its OWN constants and with its OWN
 * reader of the diagnostic universe. It never imports the producer's plan or the
 * producer's universe reader: the two sides must be able to disagree.
 *
 * The verifier compares its own construction with the sealed plan of the run. A removed,
 * an added, a reordered or a modified unit is a refusal.
 */

import { Phase31BError, phase31bCanonicalDigest, phase31bIsPlainObject } from '../contracts.js';
import { phase31bReadBoundedText } from '../io.js';

/** The number of the logical provider units of the denominator. */
export const PHASE31B_VERIFIER_LOGICAL_UNIT_COUNT = 2601;

/** The number of the symbols of the diagnostic universe. */
export const PHASE31B_VERIFIER_SYMBOL_COUNT = 100;

/** The number of the groups of the diagnostic universe. */
export const PHASE31B_VERIFIER_GROUP_COUNT = 13;

/** The fixed target window, as the verifier reads it. */
export const PHASE31B_VERIFIER_TARGET_START = '2005-11-01';

/** The fixed target window, as the verifier reads it. */
export const PHASE31B_VERIFIER_TARGET_END = '2026-10-28';

/** The exact field list of a history request, as the verifier reads it. */
export const PHASE31B_VERIFIER_HISTORY_FIELDS =
  'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST';

/** One unit of the verifier's own construction. */
export interface Phase31BVerifierUnit {
  readonly logicalId: string;
  readonly method: string;
  readonly args: Readonly<Record<string, unknown>>;
}

/** The symbol of the universe, as the verifier reads it. */
export interface Phase31BVerifierSymbol {
  readonly symbol: string;
  readonly groupId: string;
}

/**
 * The verifier's own reader of the diagnostic universe.
 *
 * The reader is a separate implementation: it accepts a different JSON shape than the
 * producer's reader and it refuses a different set of defects.
 */
export function phase31bVerifierReadUniverse(path: string): readonly Phase31BVerifierSymbol[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(phase31bReadBoundedText(path, 1024 * 1024)) as unknown;
  } catch {
    throw new Phase31BError('universe', 'the universe projection is not JSON');
  }
  if (!phase31bIsPlainObject(parsed)) {
    throw new Phase31BError('universe', 'the universe projection is not an object');
  }
  const entries = parsed['symbols'];
  if (!Array.isArray(entries)) {
    throw new Phase31BError('universe', 'the universe projection carries no symbol array');
  }
  const symbols: Phase31BVerifierSymbol[] = [];
  const distinct = new Set<string>();
  const groups = new Set<string>();
  for (const entry of entries) {
    if (!phase31bIsPlainObject(entry)) {
      throw new Phase31BError('universe', 'a symbol of the universe is not an object');
    }
    const symbol = entry['symbol'];
    const groupId = entry['groupId'];
    if (typeof symbol !== 'string' || symbol.length !== 6) {
      throw new Phase31BError('universe', `the symbol ${String(symbol)} is not a six digit code`);
    }
    if (!/^[0-9]{6}$/u.test(symbol)) {
      throw new Phase31BError('universe', `the symbol ${symbol} carries a non numeric code`);
    }
    if (typeof groupId !== 'string' || groupId.length === 0) {
      throw new Phase31BError('universe', `the symbol ${symbol} carries no group`);
    }
    if (distinct.has(symbol)) {
      throw new Phase31BError('universe', `the symbol ${symbol} is listed twice`);
    }
    distinct.add(symbol);
    groups.add(groupId);
    symbols.push({ symbol, groupId });
  }
  if (symbols.length !== PHASE31B_VERIFIER_SYMBOL_COUNT) {
    throw new Phase31BError('universe', `the universe carries ${symbols.length} symbols`);
  }
  if (groups.size !== PHASE31B_VERIFIER_GROUP_COUNT) {
    throw new Phase31BError('universe', `the universe carries ${groups.size} groups`);
  }
  return symbols;
}

/** The provider code of one symbol, as the verifier computes it. */
export function phase31bVerifierProviderCode(symbol: string): string {
  const head = symbol.charAt(0);
  if (head === '6') return `sh.${symbol}`;
  if (head === '0' || head === '3') return `sz.${symbol}`;
  throw new Phase31BError('plan', `the symbol ${symbol} carries an unknown prefix`);
}

/** The logical identity of one unit, as the verifier computes it. */
export function phase31bVerifierLogicalId(method: string, args: Record<string, unknown>): string {
  return phase31bCanonicalDigest({ method, args });
}

/** The window arguments of a history request. */
function windowArguments(): Record<string, unknown> {
  return {
    start_date: PHASE31B_VERIFIER_TARGET_START,
    end_date: PHASE31B_VERIFIER_TARGET_END,
  };
}

/**
 * The verifier's own construction of the request denominator.
 *
 * The construction groups the units by their method and expands the groups, so a different
 * implementation reaches the same set. The order of the result is the canonical order of
 * the logical identities.
 */
export function phase31bVerifierPlanUnits(
  symbols: readonly Phase31BVerifierSymbol[],
): readonly Phase31BVerifierUnit[] {
  if (symbols.length !== PHASE31B_VERIFIER_SYMBOL_COUNT) {
    throw new Phase31BError('plan', `the verifier plan carries ${symbols.length} symbols`);
  }
  const groups: Record<string, { method: string; args: Record<string, unknown> }[]> = {
    basic: [],
    raw: [],
    qfq: [],
    factor: [],
    dividend: [],
    benchmark: [],
  };
  for (const entry of symbols) {
    const code = phase31bVerifierProviderCode(entry.symbol);
    groups['basic']?.push({ method: 'query_stock_basic', args: { code } });
    groups['raw']?.push({
      method: 'query_history_k_data_plus',
      args: {
        code,
        fields: PHASE31B_VERIFIER_HISTORY_FIELDS,
        ...windowArguments(),
        frequency: 'd',
        adjustflag: '3',
      },
    });
    groups['qfq']?.push({
      method: 'query_history_k_data_plus',
      args: {
        code,
        fields: PHASE31B_VERIFIER_HISTORY_FIELDS,
        ...windowArguments(),
        frequency: 'd',
        adjustflag: '2',
      },
    });
    groups['factor']?.push({
      method: 'query_adjust_factor',
      args: { code, ...windowArguments() },
    });
    for (let year = 2005; year <= 2026; year += 1) {
      groups['dividend']?.push({
        method: 'query_dividend_data',
        args: { code, year: String(year), yearType: 'report' },
      });
    }
  }
  groups['benchmark']?.push({
    method: 'query_history_k_data_plus',
    args: {
      code: 'sh.000300',
      fields: PHASE31B_VERIFIER_HISTORY_FIELDS,
      ...windowArguments(),
      frequency: 'd',
      adjustflag: '3',
    },
  });
  const units: Phase31BVerifierUnit[] = [];
  for (const group of Object.values(groups)) {
    for (const entry of group) {
      units.push({
        logicalId: phase31bVerifierLogicalId(entry.method, entry.args),
        method: entry.method,
        args: Object.freeze({ ...entry.args }),
      });
    }
  }
  if (units.length !== PHASE31B_VERIFIER_LOGICAL_UNIT_COUNT) {
    throw new Phase31BError(
      'plan',
      `the verifier plan carries ${units.length} units instead of ${PHASE31B_VERIFIER_LOGICAL_UNIT_COUNT}`,
    );
  }
  const distinct = new Set(units.map((unit) => unit.logicalId));
  if (distinct.size !== units.length) {
    throw new Phase31BError('plan', 'the verifier plan carries a duplicate logical identity');
  }
  return units.slice().sort((left, right) =>
    left.logicalId < right.logicalId ? -1 : left.logicalId > right.logicalId ? 1 : 0,
  );
}

/** The digest of the denominator, as the verifier computes it. */
export function phase31bVerifierDenominatorDigest(
  units: readonly Phase31BVerifierUnit[],
): string {
  return phase31bCanonicalDigest({
    denominatorCount: units.length,
    logicalIds: units.map((unit) => unit.logicalId),
  });
}

/**
 * The protocol probes of the boundary, as the verifier rebuilds them.
 *
 * The verifier builds the probes with its own constants and its own construction. The
 * probes are excluded from the denominator of 2,601 and they are recognised by both
 * sides.
 */
export function phase31bVerifierProbeUnits(): readonly Phase31BVerifierUnit[] {
  const codes: { readonly code: string; readonly adjustflag: string }[] = [
    { code: 'sh.600000', adjustflag: '1' },
    { code: 'sh.900001', adjustflag: '3' },
    { code: 'sh.900002', adjustflag: '3' },
    { code: 'sh.900003', adjustflag: '3' },
    { code: 'sh.900004', adjustflag: '3' },
    { code: 'sh.900005', adjustflag: '3' },
    { code: 'sh.900006', adjustflag: '3' },
    { code: 'sh.900007', adjustflag: '3' },
    { code: 'sh.900008', adjustflag: '3' },
  ];
  const units: Phase31BVerifierUnit[] = [];
  for (const entry of codes) {
    const args = {
      code: entry.code,
      fields: PHASE31B_VERIFIER_HISTORY_FIELDS,
      start_date: PHASE31B_VERIFIER_TARGET_START,
      end_date: PHASE31B_VERIFIER_TARGET_END,
      frequency: 'd',
      adjustflag: entry.adjustflag,
    };
    units.push({
      logicalId: phase31bVerifierLogicalId('query_history_k_data_plus', args),
      method: 'query_history_k_data_plus',
      args: Object.freeze({ ...args }),
    });
  }
  return units;
}
