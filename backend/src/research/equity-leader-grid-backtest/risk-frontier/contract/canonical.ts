/**
 * ELG-ER0 — the canonical serialization of the risk-frontier campaign.
 *
 * Every manifest of this Stage is written with the SAME bytes for the SAME facts: the keys
 * are sorted, the arrays keep their frozen order, and nothing that depends on the wall
 * clock, the run id, the process id, the inode or the absolute path enters a hashed
 * payload.
 *
 * The digest of a manifest is the SHA-256 of its canonical bytes. A manifest produced
 * twice, in two different absolute work roots, has the SAME digest.
 *
 * This module is INDEPENDENT of the rejected `ELG-BTUX-E0` tree. The rejected tree is a
 * read-only audit input; nothing here imports it.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** The canonical JSON of a value: the sorted keys, the arrays in their frozen order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const keys = Object.keys(source)
      .filter((key) => source[key] !== undefined)
      .sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(source[key])}`)
      .join(',')}}`;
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

/** Write a manifest with its canonical bytes and return the digest of the written bytes. */
export function writeCanonicalJson(path: string, value: unknown): string {
  const bytes = `${canonicalJson(value)}\n`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes, 'utf8');
  return createHash('sha256').update(bytes).digest('hex');
}

/** The schema version of every ER0 artifact. */
export const ELG_ER0_SCHEMA_VERSION = 'fams.elg-risk-frontier.er0.v1' as const;

/** The strategy identity of this bounded context. It never borrows another program's identity. */
export const ELG_ER0_STRATEGY_ID = 'equity_leader_grid_backtest_v1' as const;

/** The campaign identity. It is the identity of the frozen contract that authorised this Stage. */
export const ELG_ER0_CAMPAIGN_ID = 'fams.elg-risk-frontier.campaign.v1.2-reviewed' as const;

/** The stage identity of this attempt. */
export const ELG_ER0_STAGE_ID = 'ELG-ER0' as const;

/** The attempt identity of the workflow-owned final candidate after the consumed R1. */
export const ELG_ER0_ATTEMPT = 'CODEX_FIX' as const;

/**
 * The execution permissions of every ER0 artifact.
 *
 * They are all FALSE and they are emitted as false, so a consumer cannot mistake a frozen
 * research contract for a live capability.
 */
export const ELG_ER0_PERMISSIONS = Object.freeze({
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
  performanceCalculationAllowed: false,
  productionAccessAllowed: false,
  deploymentAllowed: false,
} as const);

/** The permission keys, in canonical order. */
export const ELG_ER0_PERMISSION_KEYS = Object.freeze(
  Object.keys(ELG_ER0_PERMISSIONS).sort() as Array<keyof typeof ELG_ER0_PERMISSIONS>,
);

/**
 * The keys that may never appear in an ER0 payload.
 *
 * ER0 is a CONTRACT stage: it freezes facts, denominators and schemas. Any economic result,
 * any ranking, any promotion threshold and any performance row belongs to a later stage.
 */
export const ELG_ER0_FORBIDDEN_RESULT_KEYS = Object.freeze([
  'annualizedReturn',
  'annualizedReturnPercent',
  'cagr',
  'calmar',
  'equityCurve',
  'informationRatio',
  'maxDrawdown',
  'maxDrawdownPercent',
  'navSeries',
  'netValue',
  'pnl',
  'profit',
  'profitFactor',
  'ranking',
  'realizedReturn',
  'score',
  'sharpe',
  'sortino',
  'totalReturn',
  'totalReturnPercent',
  'ulcerIndex',
  'winner',
  'winRate',
]);

/**
 * Does a value carry a forbidden result key?
 *
 * The check is structural: the key is compared case-insensitively after the removal of
 * `_`, `-` and spaces, so `max_drawdown`, `MaxDrawdown` and `maxDrawdown` are the same key.
 *
 * A JSON Schema PROPERTY NAME is not a result. A schema declares `totalReturn` as the
 * NAME of a field, and that declaration carries no economic byte. The scan therefore
 * skips the keys of a `properties` or a `$defs` container and still descends into their
 * values, so a result hidden INSIDE a schema is detected.
 */
export function findForbiddenResultKeys(value: unknown, path = '$'): string[] {
  const found: string[] = [];
  const normalize = (key: string): string => key.replace(/[_\-\s]/gu, '').toLowerCase();
  const forbidden = new Set(ELG_ER0_FORBIDDEN_RESULT_KEYS.map(normalize));
  const walk = (node: unknown, nodePath: string, containerName: string | null): void => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => walk(item, `${nodePath}[${index}]`, null));
      return;
    }
    if (node !== null && typeof node === 'object') {
      const isDeclarationContainer = containerName === 'properties' || containerName === '$defs';
      for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
        if (!isDeclarationContainer && forbidden.has(normalize(key))) found.push(`${nodePath}.${key}`);
        walk(child, `${nodePath}.${key}`, key);
      }
    }
  };
  walk(value, path, null);
  return found;
}
