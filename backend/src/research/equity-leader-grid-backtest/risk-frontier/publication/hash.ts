/**
 * ELG-ER0 — the content hash of the payload and the canonical `SHA256SUMS` format.
 *
 * The payload tree hash is NON-SELF-REFERENTIAL: it covers the PAYLOAD FILES only and
 * excludes the attempt reservation, `SHA256SUMS`, `candidate-seal.json` and every partial
 * metadata file. The seal therefore never hashes itself.
 *
 * The R1 amendment §1 freezes the `SHA256SUMS` rules: the file must be canonical, sorted,
 * unique, relative, traversal-free and exactly equal to the observed payload set. An extra,
 * a missing, a duplicate, a reordered or a malformed line fails closed.
 */

import { createHash } from 'node:crypto';

import { canonicalJson } from '../contract/canonical.js';

/** One entry of the payload tree. */
export interface ElgEr0PayloadEntry {
  readonly relativePath: string;
  readonly byteLength: number;
  readonly fileSha256: string;
}

/** The file names that are NOT payload files. */
export const ELG_ER0_NON_PAYLOAD_FILE_NAMES = Object.freeze([
  'ATTEMPT_RESERVATION.json',
  'SHA256SUMS',
  'candidate-seal.json',
  'PARTIAL_PUBLISH.json',
] as const);

/** Is this file name a payload file? */
export function isPayloadFileName(fileName: string): boolean {
  return !(ELG_ER0_NON_PAYLOAD_FILE_NAMES as readonly string[]).includes(fileName);
}

/** Sort the entries by their relative path. */
export function sortPayloadEntries(entries: readonly ElgEr0PayloadEntry[]): ElgEr0PayloadEntry[] {
  return [...entries].sort((left, right) => left.relativePath.localeCompare(right.relativePath));
}

/** The canonical bytes of the payload tree hash. */
export function payloadTreeHashBytes(entries: readonly ElgEr0PayloadEntry[]): string {
  return canonicalJson(sortPayloadEntries(entries));
}

/** The payload tree hash of a set of payload entries. */
export function payloadTreeHash(entries: readonly ElgEr0PayloadEntry[]): string {
  return createHash('sha256').update(payloadTreeHashBytes(entries)).digest('hex');
}

/**
 * The canonical `SHA256SUMS` bytes of a set of payload entries.
 *
 * The file lists EXACTLY the payload files, sorted by their relative path, in the
 * `sha256sum` format: the digest, two spaces and the relative path.
 */
export function sha256SumsBytes(entries: readonly ElgEr0PayloadEntry[]): string {
  const lines = sortPayloadEntries(entries).map(
    (entry) => `${entry.fileSha256}  ${entry.relativePath}`,
  );
  return `${lines.join('\n')}\n`;
}

/** The refusal of a malformed, unsorted, duplicated or traversing sums file. */
export interface ElgEr0SumsParseResult {
  readonly entries: readonly ElgEr0PayloadEntry[];
  readonly failures: readonly string[];
  readonly ok: boolean;
}

/**
 * Is this relative path safe?
 *
 * A sums line may only name a RELATIVE path inside the payload: no absolute path, no
 * `..` segment, no backslash and no empty segment.
 */
export function isSafeRelativePath(relativePath: string): boolean {
  if (relativePath.length === 0) return false;
  if (relativePath.startsWith('/')) return false;
  if (relativePath.includes('\\')) return false;
  const segments = relativePath.split('/');
  if (segments.some((segment) => segment.length === 0)) return false;
  if (segments.some((segment) => segment === '.' || segment === '..')) return false;
  return true;
}

/**
 * Parse a `SHA256SUMS` file STRICTLY.
 *
 * Every deviation from the canonical form is a failure: a malformed line, a duplicate
 * path, an unsorted file, a traversing path, an absolute path or a missing final newline.
 */
export function parseSha256SumsStrict(content: string): ElgEr0SumsParseResult {
  const failures: string[] = [];
  const entries: ElgEr0PayloadEntry[] = [];
  if (content.length === 0) {
    return { entries, failures: ['the SHA256SUMS file is empty'], ok: false };
  }
  if (!content.endsWith('\n')) {
    failures.push('the SHA256SUMS file does not end with a newline');
  }
  const lines = content.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  const seen = new Set<string>();
  let previousPath: string | null = null;
  lines.forEach((line, index) => {
    const match = /^([0-9a-f]{64})  (.+)$/u.exec(line);
    if (match === null) {
      failures.push(`line ${index + 1} is malformed`);
      return;
    }
    const fileSha256 = match[1]!;
    const relativePath = match[2]!;
    if (!isSafeRelativePath(relativePath)) {
      failures.push(`line ${index + 1} names the unsafe path ${relativePath}`);
      return;
    }
    if (seen.has(relativePath)) {
      failures.push(`the path ${relativePath} is listed more than once`);
      return;
    }
    if (previousPath !== null && relativePath.localeCompare(previousPath) <= 0) {
      failures.push(`the path ${relativePath} is out of the canonical sorted order`);
      return;
    }
    seen.add(relativePath);
    previousPath = relativePath;
    entries.push({ relativePath, fileSha256, byteLength: -1 });
  });
  return { entries, failures, ok: failures.length === 0 };
}

/**
 * Compare a parsed sums file with the observed payload set.
 *
 * The comparison is BIDIRECTIONAL: an undeclared observed file and a declared but absent
 * file are both a failure.
 */
export function compareSumsWithObserved(
  declared: readonly ElgEr0PayloadEntry[],
  observed: readonly ElgEr0PayloadEntry[],
): string[] {
  const declaredMap = new Map(declared.map((entry) => [entry.relativePath, entry.fileSha256]));
  const observedMap = new Map(observed.map((entry) => [entry.relativePath, entry.fileSha256]));
  const failures: string[] = [];
  for (const [path, digest] of declaredMap) {
    const observedDigest = observedMap.get(path);
    if (observedDigest === undefined) {
      failures.push(`the declared payload file ${path} is missing`);
    } else if (observedDigest !== digest) {
      failures.push(`the payload file ${path} has the digest ${observedDigest} instead of ${digest}`);
    }
  }
  for (const path of observedMap.keys()) {
    if (!declaredMap.has(path)) {
      failures.push(`the payload file ${path} is not declared in SHA256SUMS`);
    }
  }
  return failures;
}
