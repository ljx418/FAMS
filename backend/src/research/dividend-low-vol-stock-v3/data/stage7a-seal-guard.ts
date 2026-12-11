/**
 * DLV3-800 / Stage 7A — the SEAL GUARD.
 *
 * STAGE7A_R1_CORRECTIVE_PROMPT.md §7:
 *
 *   "Rebuild packaging order. Finish every candidate artifact first, calculate
 *    a clearly defined non-self-referential payload digest, write
 *    candidate/status/package records, and write `SHA256SUMS` last. After
 *    sealing, perform only read-only verification. The seal must cover the
 *    final exact set except `SHA256SUMS` itself; no file may be written
 *    afterward."
 *
 * The guard makes "no file may be written afterward" MECHANICAL: the presence
 * of `SHA256SUMS` IS the seal, so every Stage 7A write path refuses to write
 * into a sealed tree. The guard is deliberately non-circular: the seal marker
 * is never a file that the seal has to cover.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/** The stable guard code of a write into a sealed tree. */
export const STAGE7A_SEALED_TREE_WRITE_FORBIDDEN = 'STAGE7A_SEALED_TREE_WRITE_FORBIDDEN';

export class Stage7aSealError extends Error {
  readonly code: string;
  readonly detail: Record<string, unknown>;
  constructor(code: string, message: string, detail: Record<string, unknown> = {}) {
    super(`${code}: ${message}`);
    this.name = 'Stage7aSealError';
    this.code = code;
    this.detail = detail;
  }
}

/** The name of the seal file. */
export const STAGE7A_SEAL_FILE = 'SHA256SUMS';

/** True when the tree carries a seal. */
export function isStage7aTreeSealed(root: string): boolean {
  return existsSync(join(resolve(root), STAGE7A_SEAL_FILE));
}

/**
 * Refuse a write into a sealed tree.
 *
 * It is called by EVERY Stage 7A write path. It throws when the tree is
 * already sealed.
 */
export function assertStage7aTreeNotSealed(root: string, operation: string): void {
  const absolute = resolve(root);
  if (!isStage7aTreeSealed(absolute)) return;
  throw new Stage7aSealError(
    STAGE7A_SEALED_TREE_WRITE_FORBIDDEN,
    `the tree ${absolute} is sealed; the operation ${operation} may not write into it`,
    { root: absolute, operation, sealFile: STAGE7A_SEAL_FILE },
  );
}

/** The number of entries of a sealed tree. */
export function stage7aSealEntryCount(root: string): number {
  const absolute = resolve(root);
  const sealPath = join(absolute, STAGE7A_SEAL_FILE);
  if (!existsSync(sealPath)) return 0;
  return readFileSync(sealPath, 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0).length;
}
