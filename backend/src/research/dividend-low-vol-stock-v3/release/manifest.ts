/**
 * DLV3-310 — the candidate manifest.
 *
 * The manifest is the EXACT SET of the files of a candidate. The rules are
 * closed and fail-closed:
 *
 *   * the paths are POSIX and RELATIVE to the candidate root;
 *   * an absolute path, a path that escapes the root with `..`, a path with a
 *     backslash and a duplicate path are all rejected;
 *   * a file that is in the manifest but not on the disk is MISSING;
 *   * a file that is on the disk but not in the manifest is EXTRA;
 *   * a path that belongs to the staging area is rejected: a staging-only
 *     entry never reaches the formal candidate.
 */

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';

export const MANIFEST_ERROR_CODES = Object.freeze([
  'DLV3_RELEASE_MANIFEST_ABSOLUTE_PATH',
  'DLV3_RELEASE_MANIFEST_TRAVERSAL',
  'DLV3_RELEASE_MANIFEST_DUPLICATE',
  'DLV3_RELEASE_MANIFEST_MISSING',
  'DLV3_RELEASE_MANIFEST_EXTRA',
  'DLV3_RELEASE_MANIFEST_STAGING_ONLY',
  'DLV3_RELEASE_MANIFEST_HASH_MISMATCH',
] as const);
export type ManifestErrorCode = (typeof MANIFEST_ERROR_CODES)[number];

export class ReleaseError extends Error {
  readonly code: ManifestErrorCode;
  readonly details: Record<string, unknown>;
  constructor(code: ManifestErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(`${code}: ${message}`);
    this.name = 'ReleaseError';
    this.code = code;
    this.details = details;
  }
}

export interface ManifestEntry {
  /** the POSIX relative path inside the candidate */
  path: string;
  sha256: string;
  bytes: number;
}

/** The staging marker: a path that belongs to the staging area. */
export const STAGING_MARKERS: readonly string[] = Object.freeze(['.staging/', 'staging/', '.scratch/', 'scratch/']);

const sha256Of = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex');

/** Validate one manifest path. */
export function assertManifestPath(path: string): void {
  if (path.length === 0) throw new ReleaseError('DLV3_RELEASE_MANIFEST_ABSOLUTE_PATH', 'the manifest path is empty', { path });
  if (path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path)) {
    throw new ReleaseError('DLV3_RELEASE_MANIFEST_ABSOLUTE_PATH', `the manifest path ${path} is absolute`, { path });
  }
  if (path.includes('\\')) {
    throw new ReleaseError('DLV3_RELEASE_MANIFEST_TRAVERSAL', `the manifest path ${path} is not POSIX`, { path });
  }
  const parts = path.split('/');
  if (parts.some((p) => p === '..' || p === '.')) {
    throw new ReleaseError('DLV3_RELEASE_MANIFEST_TRAVERSAL', `the manifest path ${path} escapes the candidate root`, { path });
  }
  for (const marker of STAGING_MARKERS) {
    if (path.startsWith(marker) || path.includes(`/${marker}`)) {
      throw new ReleaseError('DLV3_RELEASE_MANIFEST_STAGING_ONLY', `the manifest path ${path} belongs to the staging area`, { path });
    }
  }
}

/** Every file of a directory tree, as POSIX relative paths. */
export function listFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const abs = join(dir, name);
      const st = statSync(abs);
      if (st.isDirectory()) walk(abs);
      else out.push(relative(root, abs).split(sep).join('/'));
    }
  };
  walk(root);
  return out.sort();
}

/** The manifest of a directory tree. */
export function buildManifest(root: string, files?: string[]): ManifestEntry[] {
  const paths = files ?? listFiles(root);
  const seen = new Set<string>();
  const entries: ManifestEntry[] = [];
  for (const path of paths) {
    assertManifestPath(path);
    if (seen.has(path)) {
      throw new ReleaseError('DLV3_RELEASE_MANIFEST_DUPLICATE', `the manifest path ${path} appears twice`, { path });
    }
    seen.add(path);
    const abs = resolve(root, path);
    if (!abs.startsWith(resolve(root))) {
      throw new ReleaseError('DLV3_RELEASE_MANIFEST_TRAVERSAL', `the manifest path ${path} escapes the candidate root`, { path });
    }
    const data = readFileSync(abs);
    entries.push({ path, sha256: sha256Of(data), bytes: data.length });
  }
  return entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/**
 * Verify a manifest against the tree it describes.
 *
 * The comparison is EXACT: a missing file, an extra file, a duplicate, an
 * absolute path, a traversal and a staging-only entry are all rejected.
 */
export function verifyManifest(
  root: string,
  manifest: readonly ManifestEntry[],
  expectedPaths?: readonly string[],
): { fileCount: number; treeDigest: string } {
  const paths: string[] = [];
  const seen = new Set<string>();
  for (const entry of manifest) {
    assertManifestPath(entry.path);
    if (seen.has(entry.path)) {
      throw new ReleaseError('DLV3_RELEASE_MANIFEST_DUPLICATE', `the manifest path ${entry.path} appears twice`, { path: entry.path });
    }
    seen.add(entry.path);
    paths.push(entry.path);
  }
  const onDisk = listFiles(root);
  const expected = expectedPaths ? [...expectedPaths].sort() : onDisk;
  const manifestPaths = [...paths].sort();
  for (const path of manifestPaths) {
    if (!expected.includes(path)) {
      throw new ReleaseError('DLV3_RELEASE_MANIFEST_EXTRA', `the manifest holds ${path}, which is not part of the candidate`, { path });
    }
  }
  for (const path of expected) {
    if (!manifestPaths.includes(path)) {
      throw new ReleaseError('DLV3_RELEASE_MANIFEST_MISSING', `the candidate holds ${path}, which the manifest does not list`, { path });
    }
  }
  for (const entry of manifest) {
    const abs = join(root, entry.path);
    const data = readFileSync(abs);
    if (sha256Of(data) !== entry.sha256) {
      throw new ReleaseError('DLV3_RELEASE_MANIFEST_HASH_MISMATCH', `the file ${entry.path} does not hash to its manifest value`, { path: entry.path });
    }
  }
  return { fileCount: manifest.length, treeDigest: sha256Of(manifestPaths.map((p) => `${p}:${manifest.find((e) => e.path === p)!.sha256}`).join('\n')) };
}
