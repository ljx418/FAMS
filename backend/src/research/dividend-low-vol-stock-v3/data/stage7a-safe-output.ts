/**
 * DLV3-800 / Stage 7A — the SAFE OUTPUT ROOT GUARD.
 *
 * STAGE7A_R1_CORRECTIVE_PROMPT.md §8:
 *
 *   "Safe-output validation must precede every recursive removal or overwrite
 *    and require a fresh exact R1 basename, realpath containment, non-symlink
 *    path, and explicit refusal of workspace/backend/runs/C0/accepted/
 *    rejected/withdrawn roots."
 *
 * The guard is therefore:
 *
 *   * MANDATORY before any recursive removal or overwrite of a Stage 7A root;
 *   * NAME-BOUND: the basename must be a FRESH exact R1 basename
 *     (`DLV3-STAGE7A-R1-<UTC>-<ROLE>`), never a C0 name and never a guess;
 *   * CONTAINMENT-BOUND: the root must be a direct child of the authorized
 *     backend scratch directory, proven with `realpath`;
 *   * SYMLINK-FREE: neither the root nor its parent may be a symlink;
 *   * EXPLICITLY REFUSING the workspace root, the backend root, the scratch
 *     root itself, every `runs/`, `accepted/`, `rejected/` and `withdrawn/`
 *     directory and every root the caller forbids (the C0 roots, for
 *     example).
 *
 * A refusal raises a stable guard code and NEVER removes anything.
 */

import { existsSync, lstatSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

/** The closed set of stable guard codes of the safe-output guard. */
export const STAGE7A_SAFE_OUTPUT_ERROR_CODES = Object.freeze([
  'STAGE7A_UNSAFE_OUTPUT_ROOT',
  'STAGE7A_UNSAFE_OUTPUT_SYMLINK',
  'STAGE7A_UNSAFE_OUTPUT_CONTAINMENT',
] as const);

export type Stage7aSafeOutputErrorCode = (typeof STAGE7A_SAFE_OUTPUT_ERROR_CODES)[number];

export class Stage7aSafeOutputError extends Error {
  readonly code: Stage7aSafeOutputErrorCode;
  readonly detail: Record<string, unknown>;
  constructor(code: Stage7aSafeOutputErrorCode, message: string, detail: Record<string, unknown> = {}) {
    super(`${code}: ${message}`);
    this.name = 'Stage7aSafeOutputError';
    this.code = code;
    this.detail = detail;
  }
}

/**
 * The exact basename of a fresh Stage 7A R1 root.
 *
 * The timestamp makes the name FRESH: a root of an earlier attempt can never
 * be re-used by accident, and the C0 family (`DLV3-STAGE7A-ACQ-*`,
 * `DLV3-STAGE7A-C0-*`) never matches.
 */
export const STAGE7A_SAFE_OUTPUT_BASENAME_PATTERN = /^DLV3-STAGE7A-R1-\d{8}T\d{6}Z-[A-Z0-9]+$/;

/** The directory names that are NEVER a Stage 7A output root. */
export const STAGE7A_FORBIDDEN_ROOT_NAMES = Object.freeze(['runs', 'accepted', 'rejected', 'withdrawn']);

export interface Stage7aSafeOutputOptions {
  /** the root that shall be written */
  readonly path: string;
  /** the authorized backend scratch directory; the root must be a direct child */
  readonly scratchRoot: string;
  /** the repository root */
  readonly workspaceRoot: string;
  /** the backend root */
  readonly backendRoot: string;
  /** the roots that are explicitly refused, e.g. the C0 roots */
  readonly forbiddenRoots?: readonly string[];
}

export interface Stage7aSafeOutputRoot {
  readonly path: string;
  readonly basename: string;
  readonly scratchRoot: string;
  readonly existedBefore: boolean;
}

/** True when the path contains a forbidden root directory name. */
function hasForbiddenAncestor(absolute: string): string | null {
  const parts = absolute.split(/[\\/]/).filter((part) => part.length > 0);
  for (const part of parts) {
    if (STAGE7A_FORBIDDEN_ROOT_NAMES.includes(part)) return part;
  }
  return null;
}

/**
 * Validate a Stage 7A output root.
 *
 * It throws `Stage7aSafeOutputError` and removes NOTHING when the root is not
 * safe.
 */
export function assertSafeStage7aOutputRoot(options: Stage7aSafeOutputOptions): Stage7aSafeOutputRoot {
  const absolute = resolve(options.path);
  const name = basename(absolute);
  const scratchRoot = resolve(options.scratchRoot);
  const workspaceRoot = resolve(options.workspaceRoot);
  const backendRoot = resolve(options.backendRoot);

  // --- the exact fresh R1 basename -----------------------------------------
  if (!STAGE7A_SAFE_OUTPUT_BASENAME_PATTERN.test(name)) {
    throw new Stage7aSafeOutputError(
      'STAGE7A_UNSAFE_OUTPUT_ROOT',
      `the output root ${name} is not a fresh exact Stage 7A R1 basename (${STAGE7A_SAFE_OUTPUT_BASENAME_PATTERN.source})`,
      { path: absolute, basename: name },
    );
  }

  // --- the explicit refusals -------------------------------------------------
  // A forbidden root is refused ITSELF and every root INSIDE it, unless it is
  // an ANCESTOR of the authorized scratch root: the scratch root lives inside
  // the backend root, so the backend root must not refuse its own subtree.
  const explicitlyForbidden = [workspaceRoot, backendRoot, scratchRoot, ...(options.forbiddenRoots ?? []).map((r) => resolve(r))];
  const isAncestor = (candidate: string, descendant: string): boolean =>
    descendant === candidate || descendant.startsWith(candidate + '/') || descendant.startsWith(candidate + '\\');
  for (const forbidden of explicitlyForbidden) {
    if (absolute === forbidden) {
      throw new Stage7aSafeOutputError(
        'STAGE7A_UNSAFE_OUTPUT_ROOT',
        `the output root ${absolute} is an explicitly forbidden root`,
        { path: absolute, forbidden },
      );
    }
    if (isAncestor(forbidden, absolute) && !isAncestor(forbidden, scratchRoot)) {
      throw new Stage7aSafeOutputError(
        'STAGE7A_UNSAFE_OUTPUT_ROOT',
        `the output root ${absolute} lies inside the explicitly forbidden root ${forbidden}`,
        { path: absolute, forbidden },
      );
    }
  }
  const forbiddenAncestor = hasForbiddenAncestor(absolute);
  if (forbiddenAncestor !== null) {
    throw new Stage7aSafeOutputError(
      'STAGE7A_UNSAFE_OUTPUT_ROOT',
      `the output root ${absolute} lies inside a forbidden ${forbiddenAncestor}/ directory`,
      { path: absolute, forbiddenAncestor },
    );
  }

  // --- the realpath containment ---------------------------------------------
  if (dirname(absolute) !== scratchRoot) {
    throw new Stage7aSafeOutputError(
      'STAGE7A_UNSAFE_OUTPUT_CONTAINMENT',
      `the output root ${absolute} is not a direct child of the authorized scratch root ${scratchRoot}`,
      { path: absolute, scratchRoot },
    );
  }
  const realScratch = realpathSync(scratchRoot);
  if (realScratch !== scratchRoot) {
    throw new Stage7aSafeOutputError(
      'STAGE7A_UNSAFE_OUTPUT_SYMLINK',
      `the authorized scratch root ${scratchRoot} resolves to ${realScratch}; it is a symlink`,
      { scratchRoot, realScratch },
    );
  }

  // --- the non-symlink path --------------------------------------------------
  const existedBefore = existsSync(absolute);
  if (existedBefore) {
    const stat = lstatSync(absolute);
    if (stat.isSymbolicLink()) {
      throw new Stage7aSafeOutputError(
        'STAGE7A_UNSAFE_OUTPUT_SYMLINK',
        `the output root ${absolute} is a symlink`,
        { path: absolute },
      );
    }
    const real = realpathSync(absolute);
    if (real !== absolute) {
      throw new Stage7aSafeOutputError(
        'STAGE7A_UNSAFE_OUTPUT_SYMLINK',
        `the output root ${absolute} resolves to ${real}; it escapes its own path`,
        { path: absolute, real },
      );
    }
  }

  return { path: absolute, basename: name, scratchRoot, existedBefore };
}

/**
 * Remove a Stage 7A output root SAFELY.
 *
 * The validation ALWAYS precedes the recursive removal. A refusal removes
 * nothing.
 */
export function safeRemoveStage7aOutputRoot(options: Stage7aSafeOutputOptions): Stage7aSafeOutputRoot {
  const validated = assertSafeStage7aOutputRoot(options);
  rmSync(validated.path, { recursive: true, force: true });
  return validated;
}

/**
 * Create (or recreate) a Stage 7A output root SAFELY.
 *
 * An existing root is removed only after the validation succeeded.
 */
export function safeResetStage7aOutputRoot(options: Stage7aSafeOutputOptions): Stage7aSafeOutputRoot {
  const validated = assertSafeStage7aOutputRoot(options);
  if (existsSync(validated.path)) {
    rmSync(validated.path, { recursive: true, force: true });
  }
  mkdirSync(validated.path, { recursive: true });
  return validated;
}

/**
 * Create a Stage 7A output root SAFELY without removing anything.
 *
 * It refuses to reuse a root that already exists: a fresh attempt always uses
 * a fresh name.
 */
export function safeCreateStage7aOutputRoot(options: Stage7aSafeOutputOptions): Stage7aSafeOutputRoot {
  const validated = assertSafeStage7aOutputRoot(options);
  if (existsSync(validated.path)) {
    throw new Stage7aSafeOutputError(
      'STAGE7A_UNSAFE_OUTPUT_ROOT',
      `the output root ${validated.path} already exists; a Stage 7A attempt never re-uses a root`,
      { path: validated.path },
    );
  }
  mkdirSync(validated.path, { recursive: true });
  return validated;
}
