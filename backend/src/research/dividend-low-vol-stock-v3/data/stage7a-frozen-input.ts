/**
 * DLV3-800 / Stage 7A — the FROZEN ACQUISITION INPUT MANIFEST.
 *
 * STAGE7A_R1_CORRECTIVE_PROMPT.md §4:
 *
 *   "Before build, close every acquisition child, release the writer phase,
 *    create an exact sorted acquisition-file manifest with SHA-256/bytes, and
 *    atomically freeze it. The builder must acquire a read/freeze lock, prove
 *    zero writers, verify the exact set and digest before the first value read
 *    and again after the last read. Any drift must fail nonzero."
 *
 * The manifest is the exact set of files of the acquisition root at the moment
 * the writer phase ended, every file with its SHA-256 and its byte count, in
 * ascending path order. It is frozen ATOMICALLY: it is written to a temporary
 * file and renamed, so a reader never observes a half-written manifest.
 *
 * The verification recomputes the set and the digests from the disk and
 * compares them with the frozen manifest. An added, a deleted and a modified
 * file are three DIFFERENT kinds of drift and all of them fail nonzero.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/** The stable guard code of a frozen-input drift. */
export const STAGE7A_FROZEN_INPUT_DRIFT = 'STAGE7A_FROZEN_INPUT_DRIFT';

export class Stage7aFrozenInputError extends Error {
  readonly code: string;
  readonly detail: Record<string, unknown>;
  constructor(code: string, message: string, detail: Record<string, unknown> = {}) {
    super(`${code}: ${message}`);
    this.name = 'Stage7aFrozenInputError';
    this.code = code;
    this.detail = detail;
  }
}

/**
 * The transient files that are NOT part of the frozen input set.
 *
 * They are the lock files and their evidence-preserving stale archives: their
 * content changes with every lock transition and they are never a value.
 */
export const STAGE7A_FROZEN_EXCLUDED_BASENAMES = Object.freeze([
  '.stage7a-writer-lock.json',
  '.stage7a-freeze-lock.json',
]);

function isStage7aControlPlaneLock(entry: string): boolean {
  return STAGE7A_FROZEN_EXCLUDED_BASENAMES.some(
    (basename) => entry === basename || entry.startsWith(`${basename}.stale-`),
  );
}

export interface Stage7aFrozenFile {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
}

export interface Stage7aFrozenManifest {
  readonly schemaVersion: 'dlv3.stage7a.frozen-input-manifest.v1';
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  /** the absolute acquisition root the manifest freezes */
  readonly acquisitionRoot: string;
  readonly createdAt: string;
  readonly excludedBasenames: readonly string[];
  readonly fileCount: number;
  readonly totalBytes: number;
  /** the exact file set, ascending by path */
  readonly files: readonly Stage7aFrozenFile[];
  /** the digest of the file set; it is NOT self-referential */
  readonly manifestDigest: string;
}

/** The digest of a frozen file set. */
export function stage7aFrozenDigest(files: readonly Stage7aFrozenFile[]): string {
  const hash = createHash('sha256');
  for (const file of [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    hash.update(`${file.sha256}  ${file.path}\n`);
  }
  return hash.digest('hex');
}

/** The exact file set of a directory tree, ascending by relative path. */
export function listStage7aAcquisitionFiles(root: string): Stage7aFrozenFile[] {
  const absoluteRoot = resolve(root);
  const out: Stage7aFrozenFile[] = [];
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory).sort()) {
      const full = join(directory, entry);
      const stat = statSync(full);
      if (stat.isDirectory()) {
        walk(full);
        continue;
      }
      if (!stat.isFile()) continue;
      if (isStage7aControlPlaneLock(entry)) continue;
      const relativePath = relative(absoluteRoot, full).split('\\').join('/');
      out.push({
        path: relativePath,
        sha256: createHash('sha256').update(readFileSync(full)).digest('hex'),
        bytes: stat.size,
      });
    }
  };
  walk(absoluteRoot);
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/**
 * Freeze the acquisition root.
 *
 * The manifest is written atomically: a temporary file plus a rename.
 */
export function freezeStage7aAcquisition(options: {
  readonly acquisitionRoot: string;
  readonly manifestPath: string;
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
}): Stage7aFrozenManifest {
  const acquisitionRoot = resolve(options.acquisitionRoot);
  const files = listStage7aAcquisitionFiles(acquisitionRoot);
  const manifest: Stage7aFrozenManifest = {
    schemaVersion: 'dlv3.stage7a.frozen-input-manifest.v1',
    campaignId: options.campaignId,
    stageId: options.stageId,
    attempt: options.attempt,
    acquisitionRoot,
    createdAt: new Date().toISOString(),
    excludedBasenames: [...STAGE7A_FROZEN_EXCLUDED_BASENAMES],
    fileCount: files.length,
    totalBytes: files.reduce((sum, file) => sum + file.bytes, 0),
    files,
    manifestDigest: stage7aFrozenDigest(files),
  };
  const manifestPath = resolve(options.manifestPath);
  mkdirSync(join(manifestPath, '..'), { recursive: true });
  const temporary = `${manifestPath}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  renameSync(temporary, manifestPath);
  return manifest;
}

/** Read a frozen manifest from the disk. */
export function readStage7aFrozenManifest(manifestPath: string): Stage7aFrozenManifest {
  const absolute = resolve(manifestPath);
  if (!existsSync(absolute)) {
    throw new Stage7aFrozenInputError(STAGE7A_FROZEN_INPUT_DRIFT, `the frozen input manifest ${absolute} does not exist`, {
      manifestPath: absolute,
    });
  }
  const parsed = JSON.parse(readFileSync(absolute, 'utf8')) as Stage7aFrozenManifest;
  if (parsed.schemaVersion !== 'dlv3.stage7a.frozen-input-manifest.v1' || !Array.isArray(parsed.files)) {
    throw new Stage7aFrozenInputError(STAGE7A_FROZEN_INPUT_DRIFT, `the frozen input manifest ${absolute} is malformed`, {
      manifestPath: absolute,
    });
  }
  return parsed;
}

export interface Stage7aFrozenDrift {
  readonly kind: 'added' | 'deleted' | 'modified';
  readonly path: string;
  readonly expectedSha256: string | null;
  readonly observedSha256: string | null;
  readonly expectedBytes: number | null;
  readonly observedBytes: number | null;
}

export interface Stage7aFrozenVerification {
  readonly phase: string;
  readonly checkedAt: string;
  readonly fileCount: number;
  readonly totalBytes: number;
  readonly manifestDigest: string;
  readonly observedDigest: string;
  readonly drift: readonly Stage7aFrozenDrift[];
  readonly intact: boolean;
}

/**
 * Verify the acquisition root against the frozen manifest.
 *
 * It returns the drift; the caller decides whether to fail. `assertFrozen...`
 * fails nonzero.
 */
export function verifyStage7aFrozenAcquisition(options: {
  readonly acquisitionRoot: string;
  readonly manifest: Stage7aFrozenManifest;
  readonly phase: string;
}): Stage7aFrozenVerification {
  const observed = listStage7aAcquisitionFiles(resolve(options.acquisitionRoot));
  const expectedByPath = new Map(options.manifest.files.map((file) => [file.path, file]));
  const observedByPath = new Map(observed.map((file) => [file.path, file]));
  const drift: Stage7aFrozenDrift[] = [];

  for (const file of options.manifest.files) {
    const seen = observedByPath.get(file.path);
    if (!seen) {
      drift.push({
        kind: 'deleted',
        path: file.path,
        expectedSha256: file.sha256,
        observedSha256: null,
        expectedBytes: file.bytes,
        observedBytes: null,
      });
      continue;
    }
    if (seen.sha256 !== file.sha256 || seen.bytes !== file.bytes) {
      drift.push({
        kind: 'modified',
        path: file.path,
        expectedSha256: file.sha256,
        observedSha256: seen.sha256,
        expectedBytes: file.bytes,
        observedBytes: seen.bytes,
      });
    }
  }
  for (const file of observed) {
    if (!expectedByPath.has(file.path)) {
      drift.push({
        kind: 'added',
        path: file.path,
        expectedSha256: null,
        observedSha256: file.sha256,
        expectedBytes: null,
        observedBytes: file.bytes,
      });
    }
  }
  drift.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const observedDigest = stage7aFrozenDigest(observed);
  return {
    phase: options.phase,
    checkedAt: new Date().toISOString(),
    fileCount: observed.length,
    totalBytes: observed.reduce((sum, file) => sum + file.bytes, 0),
    manifestDigest: options.manifest.manifestDigest,
    observedDigest,
    drift,
    intact: drift.length === 0 && observedDigest === options.manifest.manifestDigest,
  };
}

/** Verify the frozen acquisition and fail nonzero on any drift. */
export function assertStage7aFrozenAcquisition(options: {
  readonly acquisitionRoot: string;
  readonly manifest: Stage7aFrozenManifest;
  readonly phase: string;
}): Stage7aFrozenVerification {
  const verification = verifyStage7aFrozenAcquisition(options);
  if (!verification.intact) {
    throw new Stage7aFrozenInputError(
      STAGE7A_FROZEN_INPUT_DRIFT,
      `the frozen acquisition input drifted during the ${options.phase} phase (${verification.drift.length} drifted files)`,
      {
        phase: options.phase,
        expectedDigest: verification.manifestDigest,
        observedDigest: verification.observedDigest,
        drift: verification.drift.slice(0, 50),
        driftCount: verification.drift.length,
      },
    );
  }
  return verification;
}
