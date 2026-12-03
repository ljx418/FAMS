/**
 * ELG-BTUX-E0 — the canonical serialization.
 *
 * Every manifest of this Stage is written with the SAME bytes for the SAME facts: the keys
 * are sorted, the arrays keep their frozen order, and nothing that depends on the wall
 * clock, the run id or the absolute path enters a hashed manifest.
 *
 * The digest of a manifest is the SHA-256 of its canonical bytes. A manifest that is
 * produced twice, in two different absolute scratch roots, has the SAME digest.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** The canonical JSON of a value: the sorted keys, the arrays in their frozen order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const keys = Object.keys(source).filter((key) => source[key] !== undefined).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(source[key])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

/** The SHA-256 of the canonical bytes of a value. */
export function canonicalDigest(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}

/** The SHA-256 of the canonical FILE bytes of a value: the canonical JSON and a final newline. */
export function canonicalFileDigest(value: unknown): string {
  return createHash('sha256').update(`${canonicalJson(value)}\n`).digest('hex');
}

/** The SHA-256 of a sorted list of lines. */
export function sortedDigest(lines: readonly string[]): string {
  return createHash('sha256').update(`${[...lines].sort().join('\n')}\n`).digest('hex');
}

/** The SHA-256 of the bytes of a file. */
export function fileDigest(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** Write a manifest with its canonical bytes. */
export function writeCanonicalJson(path: string, value: unknown): string {
  const bytes = `${canonicalJson(value)}\n`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes, 'utf8');
  return createHash('sha256').update(bytes).digest('hex');
}

/** The schema version of every E0 artifact. */
export const ELG_E0_SCHEMA_VERSION = 'fams.elg-btux.e0.v1' as const;

/** The strategy identity of this bounded context. It never borrows another program's identity. */
export const ELG_E0_STRATEGY_ID = 'equity_leader_grid_backtest_v1' as const;

/**
 * The execution permissions of every E0 artifact.
 *
 * They are all FALSE and they are emitted as false, so a consumer cannot mistake a
 * research denominator for a live capability.
 */
export const ELG_E0_PERMISSIONS = Object.freeze({
  canCreateOrder: false,
  orderCreateAllowed: false,
  autoTradeUnlocked: false,
  formalTradingUnlocked: false,
  liveStrategyActivated: false,
  manualPlanningEligibility: false,
  frontendIntegrated: false,
  mcpIntegrated: false,
  schedulerAllowed: false,
  capitalDeploymentAllowed: false,
  networkAcquisitionAllowed: false,
} as const);

/**
 * The keys that may never appear in an E0 artifact.
 *
 * E0 is a DENOMINATOR stage: it freezes facts, arms and schemas. Any economic result, any
 * ranking and any promotion threshold belongs to a later stage.
 */
export const ELG_E0_FORBIDDEN_RESULT_KEYS = Object.freeze([
  'totalReturn',
  'annualizedReturn',
  'annualizedReturnPercent',
  'sharpe',
  'sortino',
  'maxDrawdown',
  'maxDrawdownPercent',
  'netValue',
  'navSeries',
  'equityCurve',
  'profit',
  'pnl',
  'ranking',
  'winner',
  'promoted',
  'cagr',
  'alpha',
  'informationRatio',
  'winRate',
  'rank',
  'score',
]);
