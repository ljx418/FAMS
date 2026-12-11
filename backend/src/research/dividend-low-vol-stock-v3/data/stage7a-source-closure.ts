/**
 * DLV3-800 / Stage 7A — the SOURCE CLOSURE.
 *
 * STAGE7A_R1_CORRECTIVE_PROMPT.md §10:
 *
 *   "Seal the exact reachable source surface, including `backend/package.json`
 *    and `backend/tsconfig.dlv3-scripts.json`, and report only Stage 7A-owned
 *    deltas relative to the recorded campaign baseline. Preserve unrelated
 *    dirty changes."
 *
 * The closure therefore:
 *
 *   * starts at the Stage 7A package aliases and follows every RELATIVE import
 *     transitively, so the sealed set is the exact code that can influence a
 *     Stage 7A run;
 *   * adds the two files that decide the entry points and the type-check
 *     surface (`backend/package.json` and `backend/tsconfig.dlv3-scripts.json`);
 *   * records the SHA-256 of every file of the set;
 *   * reports the DELTA against the recorded campaign baseline and NOTHING
 *     else: an unrelated dirty file is never part of the report and is never
 *     touched.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

/** One file of the sealed source surface. */
export interface Stage7aSourceFile {
  /** the repository-relative path */
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
  /** true when the file was reached through an import */
  readonly reachable: boolean;
}

export interface Stage7aSourceClosure {
  readonly schemaVersion: 'dlv3.stage7a.source-closure.v1';
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly sealedAt: string;
  readonly backendRoot: string;
  /** the entry scripts the closure started from */
  readonly entrypoints: readonly string[];
  readonly files: readonly Stage7aSourceFile[];
  readonly fileCount: number;
  /** the digest of the sealed set */
  readonly closureDigest: string;
}

/** The recorded campaign baseline of the Stage 7A-owned source surface. */
export interface Stage7aSourceBaseline {
  readonly schemaVersion: string;
  readonly baselineCommit?: string;
  /**
   * the baseline surface.
   *
   * A `sha256` of null means: the file existed at the baseline, but its
   * pre-attempt digest was not recoverable. The delta then reports the file
   * as modified WITHOUT claiming a baseline digest it does not have.
   */
  readonly files: readonly { readonly path: string; readonly sha256: string | null; readonly bytes: number | null }[];
}

export interface Stage7aSourceDelta {
  readonly schemaVersion: 'dlv3.stage7a.source-delta.v1';
  readonly baselineCommit: string | null;
  readonly baselineFileCount: number;
  readonly added: readonly { path: string; sha256: string; bytes: number }[];
  readonly modified: readonly { path: string; baselineSha256: string | null; observedSha256: string; baselineKnown: boolean }[];
  readonly deleted: readonly { path: string; baselineSha256: string | null }[];
  readonly unchangedCount: number;
  /** only the Stage 7A-owned paths are ever reported */
  readonly scope: readonly string[];
}

const IMPORT_PATTERNS = [
  /\bfrom\s+['"]([^'"]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  /\bimport\s+['"]([^'"]+)['"]/g,
  /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
];

/** The relative import specifiers of a TypeScript source file. */
export function stage7aRelativeImports(source: string): string[] {
  const out = new Set<string>();
  for (const pattern of IMPORT_PATTERNS) {
    pattern.lastIndex = 0;
    let match = pattern.exec(source);
    while (match !== null) {
      const specifier = match[1];
      if (specifier && specifier.startsWith('.')) out.add(specifier);
      match = pattern.exec(source);
    }
  }
  return [...out].sort();
}

/** Resolve a relative import specifier to a file of the repository. */
export function stage7aResolveImport(importerPath: string, specifier: string): string | null {
  const base = resolve(dirname(importerPath), specifier);
  const candidates = [
    base,
    base.replace(/\.js$/, '.ts'),
    `${base}.ts`,
    `${base.replace(/\.js$/, '')}.ts`,
    resolve(base, 'index.ts'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/**
 * Compute the exact reachable source surface of a set of entry scripts.
 */
export function computeStage7aSourceClosure(options: {
  readonly backendRoot: string;
  readonly workspaceRoot: string;
  readonly entrypoints: readonly string[];
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  /** the files that are always part of the surface */
  readonly mandatory?: readonly string[];
}): Stage7aSourceClosure {
  const backendRoot = resolve(options.backendRoot);
  const workspaceRoot = resolve(options.workspaceRoot);
  const reachable = new Set<string>();
  const queue: string[] = [];

  for (const entry of options.entrypoints) {
    const absolute = resolve(backendRoot, entry);
    if (!existsSync(absolute)) {
      throw new Error(`STAGE7A_SOURCE_ENTRYPOINT_MISSING: the entry point ${entry} does not exist`);
    }
    queue.push(absolute);
  }
  while (queue.length > 0) {
    const current = queue.pop()!;
    if (reachable.has(current)) continue;
    reachable.add(current);
    const source = readFileSync(current, 'utf8');
    for (const specifier of stage7aRelativeImports(source)) {
      const resolved = stage7aResolveImport(current, specifier);
      if (resolved && !reachable.has(resolved)) queue.push(resolved);
    }
  }

  const files = new Map<string, Stage7aSourceFile>();
  const add = (absolute: string, isReachable: boolean): void => {
    const key = relative(workspaceRoot, absolute).split('\\').join('/');
    if (files.has(key)) return;
    const bytes = readFileSync(absolute);
    files.set(key, {
      path: key,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      bytes: bytes.length,
      reachable: isReachable,
    });
  };
  for (const absolute of reachable) add(absolute, true);
  for (const mandatory of options.mandatory ?? []) {
    const absolute = resolve(workspaceRoot, mandatory);
    if (!existsSync(absolute)) {
      throw new Error(`STAGE7A_SOURCE_MANDATORY_MISSING: the mandatory surface file ${mandatory} does not exist`);
    }
    add(absolute, false);
  }

  const list = [...files.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const hash = createHash('sha256');
  for (const file of list) hash.update(`${file.sha256}  ${file.path}\n`);

  return {
    schemaVersion: 'dlv3.stage7a.source-closure.v1',
    campaignId: options.campaignId,
    stageId: options.stageId,
    attempt: options.attempt,
    sealedAt: new Date().toISOString(),
    backendRoot,
    entrypoints: [...options.entrypoints],
    files: list,
    fileCount: list.length,
    closureDigest: hash.digest('hex'),
  };
}

/**
 * The Stage 7A-owned delta against the recorded campaign baseline.
 *
 * Only the baseline paths and the currently present Stage 7A-owned paths are
 * ever reported; an unrelated dirty file outside the scope is invisible here.
 */
export function computeStage7aSourceDelta(options: {
  readonly baseline: Stage7aSourceBaseline;
  readonly current: readonly { path: string; sha256: string; bytes: number }[];
  readonly scope: readonly string[];
}): Stage7aSourceDelta {
  const baselineByPath = new Map(options.baseline.files.map((file) => [file.path, file]));
  const currentByPath = new Map(options.current.map((file) => [file.path, file]));
  const inScope = (path: string): boolean =>
    options.scope.some((prefix) => path === prefix || path.startsWith(prefix));

  const added: Array<{ path: string; sha256: string; bytes: number }> = [];
  const modified: Array<{ path: string; baselineSha256: string | null; observedSha256: string; baselineKnown: boolean }> = [];
  const deleted: Array<{ path: string; baselineSha256: string | null }> = [];
  let unchangedCount = 0;

  for (const [path, file] of currentByPath) {
    if (!inScope(path)) continue;
    const base = baselineByPath.get(path);
    if (!base) {
      added.push({ path, sha256: file.sha256, bytes: file.bytes });
      continue;
    }
    if (base.sha256 !== file.sha256) {
      modified.push({
        path,
        baselineSha256: base.sha256,
        observedSha256: file.sha256,
        baselineKnown: base.sha256 !== null,
      });
      continue;
    }
    unchangedCount += 1;
  }
  for (const [path, file] of baselineByPath) {
    if (!inScope(path)) continue;
    if (!currentByPath.has(path)) deleted.push({ path, baselineSha256: file.sha256 });
  }
  added.sort((a, b) => (a.path < b.path ? -1 : 1));
  modified.sort((a, b) => (a.path < b.path ? -1 : 1));
  deleted.sort((a, b) => (a.path < b.path ? -1 : 1));

  return {
    schemaVersion: 'dlv3.stage7a.source-delta.v1',
    baselineCommit: options.baseline.baselineCommit ?? null,
    baselineFileCount: options.baseline.files.length,
    added,
    modified,
    deleted,
    unchangedCount,
    scope: [...options.scope],
  };
}
