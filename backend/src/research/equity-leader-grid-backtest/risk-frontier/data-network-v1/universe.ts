/**
 * PHASE31B-PROVIDER-BOUNDARY — the PRODUCER's reader of the diagnostic universe.
 *
 * The universe is a hash-pinned read-only input of the boundary. It is NOT provider
 * evidence, it carries no market value and it never reaches a socket. The reader refuses a
 * universe that does not carry exactly the frozen number of symbols and groups, and it
 * refuses a duplicate symbol.
 *
 * The independent verifier reads the same pinned input with its OWN reader, in
 * verifier/universe.ts.
 */

import { Phase31BError, phase31bIsPlainObject } from './contracts.js';
import { phase31bReadBoundedText } from './io.js';
import { PHASE31B_GROUP_COUNT, PHASE31B_SYMBOL_COUNT } from './plan.js';

/** One symbol of the diagnostic universe. */
export interface Phase31BUniverseSymbol {
  readonly symbol: string;
  readonly name: string;
  readonly groupId: string;
  readonly groupName: string;
}

/** The projection of the diagnostic universe. */
export interface Phase31BUniverse {
  readonly schemaVersion: string;
  readonly sourceSha256: string;
  readonly sourceUniverseVersion: string;
  readonly sourceEffectiveAsOf: string;
  readonly historicalPitMembership: boolean;
  readonly symbols: readonly Phase31BUniverseSymbol[];
}

/** The pinned digest of the universe input. */
export const PHASE31B_UNIVERSE_SHA256 =
  '8f9aae8f9b6e4e4202819f1c92a81042a39758fce7a515ad1e9529816769887d';

/**
 * Read the diagnostic universe.
 *
 * The reader refuses an unknown schema, a wrong symbol count, a wrong group count, a
 * duplicate symbol and a symbol that is not a six digit code.
 */
export function phase31bReadUniverse(path: string): Phase31BUniverse {
  const parsed: unknown = JSON.parse(phase31bReadBoundedText(path, 1024 * 1024));
  if (!phase31bIsPlainObject(parsed)) {
    throw new Phase31BError('universe', 'the universe projection is not an object');
  }
  if (parsed['schemaVersion'] !== 'phase31.diagnostic-registry-projection.v1') {
    throw new Phase31BError('universe', 'the universe projection carries an unknown schema');
  }
  const raw = parsed['symbols'];
  if (!Array.isArray(raw)) {
    throw new Phase31BError('universe', 'the universe projection carries no symbols');
  }
  if (raw.length !== PHASE31B_SYMBOL_COUNT) {
    throw new Phase31BError('universe', `the universe carries ${raw.length} symbols instead of ${PHASE31B_SYMBOL_COUNT}`);
  }
  const symbols: Phase31BUniverseSymbol[] = [];
  const seen = new Set<string>();
  const groups = new Set<string>();
  for (const entry of raw) {
    if (!phase31bIsPlainObject(entry)) {
      throw new Phase31BError('universe', 'a symbol of the universe is not an object');
    }
    const symbol = entry['symbol'];
    const name = entry['name'];
    const groupId = entry['groupId'];
    const groupName = entry['groupName'];
    if (typeof symbol !== 'string' || !/^[0-9]{6}$/u.test(symbol)) {
      throw new Phase31BError('universe', `the symbol ${String(symbol)} is not a six digit code`);
    }
    if (typeof name !== 'string' || name.length === 0) {
      throw new Phase31BError('universe', `the symbol ${symbol} carries no name`);
    }
    if (typeof groupId !== 'string' || groupId.length === 0) {
      throw new Phase31BError('universe', `the symbol ${symbol} carries no group`);
    }
    if (typeof groupName !== 'string' || groupName.length === 0) {
      throw new Phase31BError('universe', `the symbol ${symbol} carries no group name`);
    }
    if (seen.has(symbol)) {
      throw new Phase31BError('universe', `the symbol ${symbol} appears twice`);
    }
    seen.add(symbol);
    groups.add(groupId);
    symbols.push({ symbol, name, groupId, groupName });
  }
  if (groups.size !== PHASE31B_GROUP_COUNT) {
    throw new Phase31BError('universe', `the universe carries ${groups.size} groups instead of ${PHASE31B_GROUP_COUNT}`);
  }
  return {
    schemaVersion: parsed['schemaVersion'] as string,
    sourceSha256: String(parsed['sourceSha256'] ?? ''),
    sourceUniverseVersion: String(parsed['sourceUniverseVersion'] ?? ''),
    sourceEffectiveAsOf: String(parsed['sourceEffectiveAsOf'] ?? ''),
    historicalPitMembership: parsed['historicalPitMembership'] === true,
    symbols,
  };
}

/** The symbols of the universe, in their frozen order. */
export function phase31bUniverseSymbols(universe: Phase31BUniverse): readonly string[] {
  return universe.symbols.map((entry) => entry.symbol);
}
