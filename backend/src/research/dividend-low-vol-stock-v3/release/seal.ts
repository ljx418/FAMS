/**
 * DLV3-310 — the source seal.
 *
 * The seal binds a candidate to the exact bytes of the sources it was built
 * from. A source that has drifted since the seal was written is a FAILURE,
 * never a warning: the candidate would no longer describe the code that
 * produced it.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const SEAL_ERROR_CODES = Object.freeze([
  'DLV3_RELEASE_SEAL_MISSING_SOURCE',
  'DLV3_RELEASE_SEAL_SOURCE_DRIFT',
  'DLV3_RELEASE_SEAL_MALFORMED',
] as const);
export type SealErrorCode = (typeof SEAL_ERROR_CODES)[number];

export class SealError extends Error {
  readonly code: SealErrorCode;
  readonly details: Record<string, unknown>;
  constructor(code: SealErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(`${code}: ${message}`);
    this.name = 'SealError';
    this.code = code;
    this.details = details;
  }
}

export interface SealEntry {
  path: string;
  sha256: string;
}

export interface SealResult {
  checked: number;
  entries: SealEntry[];
  sealSha256: string;
}

/** Publication is allowed only when every content check and the final seal pass. */
export function canPublishSealedCandidate(failedChecks: number, finalSealExitCode: number | null): boolean {
  return Number.isInteger(failedChecks) && failedChecks === 0 && finalSealExitCode === 0;
}

/** The independent verifier is publishable only when both failure counters are present and zero. */
export function canPublishIndependentVerification(failures: number | undefined, notDetected: number | undefined): boolean {
  return Number.isInteger(failures) && failures === 0
    && Number.isInteger(notDetected) && notDetected === 0;
}

/** Parse a `sha256sum` style seal. */
export function parseSeal(content: string): SealEntry[] {
  const entries: SealEntry[] = [];
  for (const line of content.split('\n')) {
    if (line.trim().length === 0) continue;
    const parts = line.split(/\s+/);
    const sha256 = parts[0] ?? '';
    const path = parts.slice(1).join(' ');
    if (!/^[0-9a-f]{64}$/.test(sha256) || path.length === 0) {
      throw new SealError('DLV3_RELEASE_SEAL_MALFORMED', `the seal line "${line}" is malformed`, { line });
    }
    entries.push({ path, sha256 });
  }
  return entries;
}

/**
 * Verify a seal against the sources on the disk.
 *
 * `root` is the directory the seal's paths are relative to.
 */
export function verifySourceSeal(content: string, root: string): SealResult {
  const entries = parseSeal(content);
  for (const entry of entries) {
    const abs = resolve(root, entry.path);
    if (!existsSync(abs)) {
      throw new SealError('DLV3_RELEASE_SEAL_MISSING_SOURCE', `the sealed source ${entry.path} is missing`, { path: entry.path });
    }
    const actual = createHash('sha256').update(readFileSync(abs)).digest('hex');
    if (actual !== entry.sha256) {
      throw new SealError('DLV3_RELEASE_SEAL_SOURCE_DRIFT', `the sealed source ${entry.path} has drifted`, {
        path: entry.path, expected: entry.sha256, actual,
      });
    }
  }
  return {
    checked: entries.length,
    entries,
    sealSha256: createHash('sha256').update(content).digest('hex'),
  };
}

/** Write a seal for a list of files. */
export function buildSourceSeal(root: string, paths: readonly string[]): string {
  const lines = paths
    .slice()
    .sort()
    .map((path) => `${createHash('sha256').update(readFileSync(resolve(root, path))).digest('hex')}  ${path}`);
  return `${lines.join('\n')}\n`;
}
