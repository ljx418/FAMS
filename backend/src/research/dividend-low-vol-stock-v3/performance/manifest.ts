/**
 * DLV3-401 — the source closure, the canonical manifest, the payload digest
 * and the safe output guard (pure functions).
 *
 * The manifest is COMPUTED, never declared: the source surface is the
 * REACHABLE import closure of the roots, the canonical manifest is the sorted
 * (path, hash) list, and the hash is PATH INDEPENDENT: it only depends on the
 * relative paths and their content hashes, never on the absolute directory
 * the work happened in.
 *
 * The module is fs-free: the file list, the hashes and the path facts are
 * injected.
 */

import { createHash } from 'node:crypto';
import { dirname } from 'node:path';

import { PerformanceContractError } from './contracts.js';

export interface SourceEntry {
  /** the POSIX path relative to the repository root */
  path: string;
  /** the sha256 of the content */
  sha256: string;
  /** the bytes of the content */
  bytes: number;
  /** the modules this file imports, as repository-relative POSIX paths */
  imports?: readonly string[];
}

/** The canonical serialisation: the sorted keys, the arrays in order. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

/**
 * The reachable import closure of the roots.
 *
 * A reachable file that is missing is an error.
 */
export function computeSourceClosure(entries: readonly SourceEntry[], roots: readonly string[]): SourceEntry[] {
  const byPath = new Map(entries.map((e) => [e.path, e]));
  const reachable = new Set<string>();
  const queue = [...roots];
  const missing: string[] = [];
  while (queue.length > 0) {
    const path = queue.shift()!;
    if (reachable.has(path)) continue;
    const entry = byPath.get(path);
    if (!entry) {
      missing.push(path);
      continue;
    }
    reachable.add(path);
    for (const imported of entry.imports ?? []) {
      if (!reachable.has(imported)) queue.push(imported);
    }
  }
  if (missing.length > 0) {
    throw new PerformanceContractError('SOURCE_CLOSURE_MISMATCH', `the reachable sources are missing: ${missing.sort().join(', ')}`, { missing });
  }
  return entries.filter((e) => reachable.has(e.path)).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/**
 * The source surface check: the closure may neither miss a source nor carry
 * an undeclared one, and no path may traverse out of the tree.
 */
export function assertSourceSurface(
  closure: readonly SourceEntry[],
  declared: readonly string[],
  roots: readonly string[],
): void {
  const declaredSet = new Set(declared);
  const closureSet = new Set(closure.map((e) => e.path));
  const missing = [...declaredSet].filter((p) => !closureSet.has(p)).sort();
  const extra = [...closureSet].filter((p) => !declaredSet.has(p)).sort();
  if (missing.length > 0) {
    throw new PerformanceContractError('SOURCE_CLOSURE_MISMATCH', `the declared sources are not reachable: ${missing.join(', ')}`, { missing, extra });
  }
  if (extra.length > 0) {
    throw new PerformanceContractError('SOURCE_CLOSURE_MISMATCH', `the closure carries undeclared sources: ${extra.join(', ')}`, { missing, extra });
  }
  for (const entry of closure) {
    assertRelativePosixPath(entry.path);
  }
  for (const root of roots) {
    if (!closureSet.has(root)) {
      throw new PerformanceContractError('SOURCE_CLOSURE_MISMATCH', `the root ${root} is not part of the closure`, { root });
    }
  }
}

/** A manifest path must be a relative POSIX path without a traversal. */
export function assertRelativePosixPath(path: string): void {
  if (path.length === 0) throw new PerformanceContractError('MANIFEST_MISMATCH', 'the manifest path is empty', { path });
  if (path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path)) {
    throw new PerformanceContractError('MANIFEST_MISMATCH', `the manifest path ${path} is absolute`, { path });
  }
  if (path.includes('\\')) {
    throw new PerformanceContractError('MANIFEST_MISMATCH', `the manifest path ${path} is not POSIX`, { path });
  }
  if (path.split('/').some((part) => part === '..' || part === '.')) {
    throw new PerformanceContractError('MANIFEST_MISMATCH', `the manifest path ${path} traverses`, { path });
  }
}

/**
 * The PATH INDEPENDENT hash of a manifest.
 *
 * Only the relative paths and the content hashes enter the digest, so the same
 * tree in two different absolute directories yields the same hash.
 */
export function pathIndependentHash(entries: readonly SourceEntry[]): string {
  for (const entry of entries) assertRelativePosixPath(entry.path);
  const lines = [...entries].map((e) => `${e.path} ${e.sha256}`).sort();
  return sha256Hex(lines.join('\n'));
}

/** Refuse a content or exact-set drift against a frozen manifest digest. */
export function assertManifestDigest(expectedDigest: string, entries: readonly SourceEntry[]): void {
  if (!/^[a-f0-9]{64}$/.test(expectedDigest)) {
    throw new PerformanceContractError('MANIFEST_MISMATCH', `the expected manifest digest is invalid: ${expectedDigest}`, { expectedDigest });
  }
  const observedDigest = pathIndependentHash(entries);
  if (observedDigest !== expectedDigest) {
    throw new PerformanceContractError('MANIFEST_MISMATCH', `the manifest digest drifted from ${expectedDigest} to ${observedDigest}`, {
      expectedDigest, observedDigest,
    });
  }
}

/** The canonical manifest: the sorted entries with their content hashes. */
export function canonicalManifest(entries: readonly SourceEntry[]): {
  files: Array<{ path: string; sha256: string; bytes: number }>;
  fileCount: number;
  treeDigest: string;
} {
  const files = [...entries]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((e) => ({ path: e.path, sha256: e.sha256, bytes: e.bytes }));
  return { files, fileCount: files.length, treeDigest: pathIndependentHash(entries) };
}

/**
 * The exact-set check of a manifest: the declared paths and the sealed paths
 * must be identical, with no duplicate.
 */
export function assertExactSet(sealed: readonly string[], present: readonly string[]): void {
  const sealedSet = new Set<string>();
  const duplicates: string[] = [];
  for (const path of sealed) {
    if (sealedSet.has(path)) duplicates.push(path);
    sealedSet.add(path);
  }
  if (duplicates.length > 0) {
    throw new PerformanceContractError('MANIFEST_MISMATCH', `the manifest holds duplicates: ${[...new Set(duplicates)].sort().join(', ')}`, { duplicates });
  }
  const presentSet = new Set(present);
  const missing = [...sealedSet].filter((p) => !presentSet.has(p)).sort();
  const extra = [...presentSet].filter((p) => !sealedSet.has(p)).sort();
  if (missing.length > 0 || extra.length > 0) {
    throw new PerformanceContractError('MANIFEST_MISMATCH', `the manifest is not the exact set: missing ${missing.join(', ') || 'none'}, extra ${extra.join(', ') || 'none'}`, { missing, extra });
  }
}

/** The immutable seal text of a manifest (the `sha256sum` format). */
export function sealText(entries: readonly SourceEntry[]): string {
  return `${[...entries]
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((e) => `${e.sha256}  ${e.path}`)
    .join('\n')}\n`;
}

/** The sha256 of a UTF-8 string. */
export function sha256Hex(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

// ---------------------------------------------------------------------------
// the safe output guard
// ---------------------------------------------------------------------------
/** The modules the production performance layer may never import. */
export const FORBIDDEN_IMPORT_PATTERNS: readonly RegExp[] = Object.freeze([
  /^(node:)?(fs|fs\/promises|http|https|net|tls|dgram|dns|child_process|worker_threads|cluster)$/,
  /^(node:)?(sqlite3|better-sqlite3|mysql|pg|mongodb|redis|prisma|@prisma\/client)$/,
]);

/**
 * Fail closed when a module of the production layer imports a filesystem, a
 * database or a network module.
 */
export function assertNoForbiddenImports(modules: readonly string[]): void {
  const offending = modules.filter((specifier) => FORBIDDEN_IMPORT_PATTERNS.some((pattern) => pattern.test(specifier)));
  if (offending.length > 0) {
    throw new PerformanceContractError('SOURCE_CLOSURE_MISMATCH', `the production performance layer may not import ${[...new Set(offending)].sort().join(', ')}`, {
      offending: [...new Set(offending)].sort(),
    });
  }
}

/** The facts the safe output guard needs; the filesystem facts are injected. */
export interface OutputPathFacts {
  /** the absolute path the caller wants to write */
  requestedPath: string;
  /** the absolute, normalised path */
  resolvedPath: string;
  /** the absolute path after every symlink has been resolved */
  realPath: string;
  /** the basename of the resolved path */
  basename: string;
  /** whether the resolved path (or one of its parents) is a symlink */
  isSymlink: boolean;
  /** the absolute scratch root the candidate must live in */
  scratchRoot: string;
  /** the absolute paths that may never be written */
  forbiddenRoots: readonly string[];
  /** the exact basename prefix a candidate must have */
  requiredBasenamePrefix: string;
  /** the basenames that already exist and may never be overwritten */
  existingCandidateBasenames: readonly string[];
}

/**
 * The safe output guard.
 *
 * BEFORE any deletion or write, it proves that the real path:
 *   * lies inside the exact scratch root;
 *   * has the exact candidate basename prefix;
 *   * is not a symlink;
 *   * is not the scratch root, the workspace, the backend root, the runs
 *     directory, an accepted candidate or an existing candidate.
 */
export function assertSafeOutputPath(facts: OutputPathFacts): void {
  const fail = (reason: string): never => {
    throw new PerformanceContractError('OUTPUT_PATH_UNSAFE', `the output path ${facts.requestedPath} is refused: ${reason}`, {
      requestedPath: facts.requestedPath, resolvedPath: facts.resolvedPath, realPath: facts.realPath, basename: facts.basename,
    });
  };
  const root = facts.scratchRoot.replace(/[/\\]+$/, '');
  const real = facts.realPath.replace(/[/\\]+$/, '');
  if (facts.isSymlink) fail('the path is a symlink');
  if (real === root) fail('the path is the scratch root itself');
  if (dirname(real) !== root || dirname(facts.resolvedPath.replace(/[/\\]+$/, '')) !== root) fail('the path is not a direct child of the exact scratch root');
  if (!facts.basename.startsWith(facts.requiredBasenamePrefix)) fail(`the basename ${facts.basename} does not start with ${facts.requiredBasenamePrefix}`);
  for (const forbidden of facts.forbiddenRoots) {
    const normalised = forbidden.replace(/[/\\]+$/, '');
    // a forbidden root that CONTAINS the scratch root does not forbid it: the
    // scratch root is the more specific rule and it has just been proven
    if (normalised === root || root.startsWith(`${normalised}/`) || root.startsWith(`${normalised}\\`)) continue;
    if (real === normalised || real.startsWith(`${normalised}/`) || real.startsWith(`${normalised}\\`)) {
      fail(`the path is inside the forbidden root ${normalised}`);
    }
  }
  if (facts.existingCandidateBasenames.includes(facts.basename)) {
    fail(`the candidate ${facts.basename} already exists`);
  }
}

/**
 * Fail closed when a source imports a production AGGREGATION module.
 *
 * The independent verifier must re-implement the formulas; it may never
 * call the production aggregation.
 */
export function assertNoProductionAggregationImport(source: string, label: string): void {
  const forbidden = /from '[^']*performance\/(metrics|attribution|benchmark-binding)\.js'/;
  const match = forbidden.exec(source);
  if (match) {
    throw new PerformanceContractError('SOURCE_CLOSURE_MISMATCH', `the ${label} imports the production aggregation ${match[0]}`, { label, forbidden: match[0] });
  }
}
