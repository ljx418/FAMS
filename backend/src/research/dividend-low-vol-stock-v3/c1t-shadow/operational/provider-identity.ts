/**
 * DLV3 C1-T provider boundary — the EXACT provider identity.
 *
 * The installed `baostock` distribution is verified against an INDEPENDENT observation
 * (115A) before any DNS, socket, child query or HTTP request may exist.
 *
 * The rules are mechanical:
 *
 *   - the distribution root is RESOLVED FROM THE PINNED INTERPRETER, never taken from the
 *     caller's observation;
 *   - every `dist-info/RECORD` row is parsed with the CSV rules (RFC 4180: quoted fields,
 *     doubled quotes, embedded separators) and each row must carry
 *     `sha256=<URL-safe base64 without the required padding>` decoding to EXACTLY 32 bytes;
 *   - every path is a POSIX relative path that resolves beneath the installation root
 *     without traversal;
 *   - duplicate paths, case-fold collisions, symbolic links and non-regular files are
 *     refused;
 *   - the declared size and digest must match the file on disk; the RECORD row of RECORD
 *     itself may be empty and is handled only by the separately pinned physical RECORD hash;
 *   - the package file set must be EXACTLY the observed set: no missing file, no extra
 *     file, except the excluded `__pycache__` and `.pyc`;
 *   - ALL FIVE pinned dist-info files are compared by digest, not by presence;
 *   - the aggregate manifest digest is recomputed with the observed algorithm;
 *   - the pip and module versions, the endpoint, the interpreter and the HELPER are exact.
 *
 * A read error or a mismatch is `BLOCKED_EXTERNAL_IDENTITY`. Nothing is ever repaired,
 * installed or rewritten: the observation is evidence, never a repair instruction.
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { C1TShadowError } from './contracts.js';
import { canonicalJson } from './identity.js';

/** One file of the observed manifest. */
export interface ProviderFileEntry {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

/** The read-only observation of the installed distribution. */
export interface ProviderObservation {
  readonly schemaVersion: string;
  readonly distribution: string;
  readonly pipVersion: string;
  readonly moduleVersion: string;
  readonly host: string;
  readonly port: number;
  readonly fileCount: number;
  readonly sourceTreeSha256: string;
  readonly sourceTreeDigestAlgorithm: string;
  readonly packageRoot: string;
  readonly distInfoRoot: string;
  readonly distInfo: Readonly<Record<string, { readonly bytes: number; readonly sha256: string }>>;
  readonly pythonExecutable: { readonly path: string; readonly sha256: string };
  readonly files: readonly ProviderFileEntry[];
  readonly recordVerification?: { readonly checked: number; readonly mismatches: readonly unknown[] };
}

/** The EXPECTED provider identity. It comes from the authorization receipt, never from a constant. */
export interface ProviderIdentityExpectation {
  readonly distribution: string;
  readonly pipVersion: string;
  readonly moduleVersion: string;
  readonly host: string;
  readonly port: number;
  readonly sourceFileCount: number;
  readonly sourceTreeSha256: string;
  readonly recordSha256: string;
  readonly metadataSha256: string;
  readonly wheelSha256: string;
  readonly pythonExecutableSha256: string;
  /** the digest of the accepted BaoStock helper, from the hash-pinned contract */
  readonly helperSha256: string;
  /** the FIVE pinned dist-info digests */
  readonly distInfoHashes: Readonly<Record<string, string>>;
}

/** The identity of the pinned interpreter. */
export interface InterpreterIdentity {
  readonly path: string;
  readonly realpath: string;
  readonly sha256: string;
  readonly bytes: number;
}

/** The result of the identity verification. */
export interface ProviderIdentityReport {
  readonly ok: boolean;
  readonly distribution: string;
  readonly packageRoot: string;
  readonly distInfoRoot: string;
  readonly fileCount: number;
  readonly recordRows: number;
  readonly recordChecked: number;
  readonly recordMismatches: readonly string[];
  readonly aggregateSha256: string;
  readonly observedPythonSha256: string;
  readonly observedHelperSha256: string | null;
  readonly distInfoChecked: readonly string[];
  readonly failures: readonly string[];
}

/** The digest of a file. */
export function fileDigest(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** The BLOCKED_EXTERNAL_IDENTITY refusal. */
export function identityFailure(reason: string, detail: Record<string, unknown> = {}): C1TShadowError {
  return new C1TShadowError('C1T_SHADOW_NETWORK_IDENTITY_DRIFT', reason, detail);
}

/**
 * Decode a RECORD digest field.
 *
 * The encoding is URL-safe base64 without the required padding. It must decode to exactly
 * 32 bytes: a shorter or a longer digest is a malformed RECORD, not a match.
 */
export function decodeRecordDigest(field: string): Buffer {
  const match = /^sha256=([A-Za-z0-9_-]*)$/u.exec(field);
  if (!match) {
    throw identityFailure('the RECORD digest field is not a sha256 URL-safe base64 value', { field });
  }
  const encoded = match[1]!;
  if (encoded.length % 4 === 1) {
    throw identityFailure('the RECORD digest field has an impossible length', { length: encoded.length });
  }
  const padding = '='.repeat((4 - (encoded.length % 4)) % 4);
  let decoded: Buffer;
  try {
    decoded = Buffer.from(encoded.replace(/-/gu, '+').replace(/_/gu, '/') + padding, 'base64');
  } catch (error) {
    throw identityFailure('the RECORD digest field is not decodable', { reason: String(error).slice(0, 120) });
  }
  if (decoded.length !== 32) {
    throw identityFailure('the RECORD digest does not decode to exactly 32 bytes', { bytes: decoded.length });
  }
  return decoded;
}

/**
 * Parse ONE CSV line with the RFC 4180 rules.
 *
 * A field may be quoted; a doubled quote inside a quoted field is one quote; a quoted
 * field may contain a separator. The RECORD is a CSV file, not a `split(',')`.
 */
export function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index]!;
    if (quoted) {
      if (character === '"') {
        if (line[index + 1] === '"') {
          field += '"';
          index += 1;
          continue;
        }
        quoted = false;
        continue;
      }
      field += character;
      continue;
    }
    if (character === '"' && field === '') {
      quoted = true;
      continue;
    }
    if (character === ',') {
      fields.push(field);
      field = '';
      continue;
    }
    field += character;
  }
  fields.push(field);
  return fields;
}

/** Parse the whole RECORD as CSV. */
export function parseRecordCsv(text: string): string[][] {
  const rows: string[][] = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    if (quoted) {
      current += character;
      if (character === '"' && text[index + 1] === '"') {
        current += '"';
        index += 1;
        continue;
      }
      if (character === '"') quoted = false;
      continue;
    }
    if (character === '"') {
      quoted = true;
      current += character;
      continue;
    }
    if (character === '\n') {
      rows.push(parseCsvLine(current.endsWith('\r') ? current.slice(0, -1) : current));
      current = '';
      continue;
    }
    current += character;
  }
  if (current !== '') rows.push(parseCsvLine(current.endsWith('\r') ? current.slice(0, -1) : current));
  return rows.filter((row) => row.length > 1 || (row[0] ?? '') !== '');
}

/**
 * Resolve the installed distribution root FROM THE PINNED INTERPRETER.
 *
 * The caller's observation root is never trusted: the interpreter itself reports where the
 * distribution is installed. The child opens NO socket: it only prints two paths.
 */
export function resolveDistributionRootFromInterpreter(
  interpreter: InterpreterIdentity,
  expectation: ProviderIdentityExpectation,
): { packageRoot: string; distInfoRoot: string; installationRoot: string } {
  if (interpreter.sha256 !== expectation.pythonExecutableSha256) {
    throw identityFailure('the pinned interpreter does not match the authorized digest', {
      expected: expectation.pythonExecutableSha256, observed: interpreter.sha256,
    });
  }
  const script = [
    'import os, sys, json',
    'import importlib.util',
    'spec = importlib.util.find_spec("baostock")',
    'if spec is None or spec.origin is None:',
    '    print(json.dumps({"error": "the distribution is not importable"})); sys.exit(3)',
    'package = os.path.dirname(os.path.abspath(spec.origin))',
    'print(json.dumps({"package": package, "site": os.path.dirname(package)}))',
  ].join('\n');
  let stdout: string;
  try {
    stdout = execFileSync(interpreter.path, ['-c', script], {
      encoding: 'utf8', timeout: 60_000, maxBuffer: 4 * 1024 * 1024,
    });
  } catch (error) {
    throw identityFailure('the pinned interpreter cannot resolve the distribution root', {
      reason: String(error).slice(0, 200),
    });
  }
  const last = stdout.trim().split('\n').at(-1) ?? '{}';
  let resolved: { package?: string; site?: string; error?: string };
  try {
    resolved = JSON.parse(last) as { package?: string; site?: string; error?: string };
  } catch {
    throw identityFailure('the pinned interpreter did not answer with a distribution root', {});
  }
  if (resolved.error || !resolved.package || !resolved.site) {
    throw identityFailure('the pinned interpreter did not resolve the distribution', { error: resolved.error ?? null });
  }
  const packageRoot = resolve(resolved.package);
  const installationRoot = resolve(resolved.site);
  const entries = readdirSync(installationRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith(`${expectation.distribution}-`) && entry.name.endsWith('.dist-info'))
    .map((entry) => entry.name)
    .sort();
  if (entries.length !== 1) {
    throw identityFailure('the installation does not carry exactly one dist-info of the distribution', {
      installationRoot, entries,
    });
  }
  const distInfoRoot = resolve(installationRoot, entries[0]!);
  const link = lstatSync(packageRoot);
  if (link.isSymbolicLink() || !link.isDirectory()) {
    throw identityFailure('the resolved distribution root is not a regular directory', { packageRoot });
  }
  return { packageRoot, distInfoRoot, installationRoot };
}

/**
 * Verify an INSTALLED TREE against the observation and the expectation.
 *
 * The roots are given explicitly: the production path resolves them from the PINNED
 * INTERPRETER, and the acceptance path verifies a disposable copy. The rules are the same.
 */
export function verifyDistributionTree(
  roots: { packageRoot: string; distInfoRoot: string; installationRoot: string },
  observation: ProviderObservation,
  expectation: ProviderIdentityExpectation,
): ProviderIdentityReport {
  const failures: string[] = [];
  const recordMismatches: string[] = [];
  const distInfoChecked: string[] = [];

  if (observation.distribution !== expectation.distribution) failures.push('distribution');
  if (observation.pipVersion !== expectation.pipVersion) failures.push('pipVersion');
  if (observation.moduleVersion !== expectation.moduleVersion) failures.push('moduleVersion');
  if (observation.host !== expectation.host) failures.push('host');
  if (Number(observation.port) !== Number(expectation.port)) failures.push('port');
  if (Number(observation.fileCount) !== Number(expectation.sourceFileCount)) failures.push('fileCount');
  if (observation.sourceTreeSha256 !== expectation.sourceTreeSha256) failures.push('sourceTreeSha256');

  let packageRoot = '';
  let distInfoRoot = '';
  let recordRows = 0;
  let recordChecked = 0;
  let aggregateSha256 = '';

  try {
    packageRoot = roots.packageRoot;
    distInfoRoot = roots.distInfoRoot;

    // ---- the receipt's own dist-info pins are enforced as well
    const receiptPins: Array<[string, string]> = [
      ['METADATA', expectation.metadataSha256],
      ['WHEEL', expectation.wheelSha256],
      ['RECORD', expectation.recordSha256],
    ];
    for (const [name, expectedDigest] of receiptPins) {
      const observed = fileDigest(join(distInfoRoot, name));
      if (observed !== expectedDigest) {
        failures.push(`dist_info_digest:${name}`);
        recordMismatches.push(`dist_info_digest:${name}`);
      }
    }

    // ---- the FIVE pinned dist-info files, compared by DIGEST
    for (const [name, expectedDigest] of Object.entries(expectation.distInfoHashes)) {
      const path = join(distInfoRoot, name);
      let observedDigest: string;
      try {
        observedDigest = fileDigest(path);
      } catch {
        failures.push(`dist_info_missing:${name}`);
        recordMismatches.push(`missing_dist_info_file:${name}`);
        continue;
      }
      if (observedDigest !== expectedDigest) {
        failures.push(`dist_info_digest:${name}`);
        recordMismatches.push(`dist_info_digest:${name}`);
        continue;
      }
      distInfoChecked.push(name);
    }

    // ---- the RECORD, physically and as CSV
    const recordPath = join(distInfoRoot, 'RECORD');
    const recordSha256 = fileDigest(recordPath);
    if (recordSha256 !== expectation.recordSha256) {
      failures.push('RECORD');
      recordMismatches.push(`RECORD:${recordSha256}`);
    }
    const recordText = readFileSync(recordPath, 'utf8');

    // ---- the files of the DISTRIBUTION only
    const installed = new Map<string, { path: string; bytes: number; sha256: string }>();
    const collect = (root: string, prefix: string): void => {
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        const path = join(root, entry.name);
        const rel = `${prefix}${entry.name}`;
        const stat = lstatSync(path);
        if (stat.isSymbolicLink()) {
          recordMismatches.push(`symlink:${rel}`);
          continue;
        }
        if (stat.isDirectory()) {
          collect(path, `${rel}/`);
          continue;
        }
        if (!stat.isFile()) {
          recordMismatches.push(`not_regular:${rel}`);
          continue;
        }
        installed.set(rel, { path, bytes: stat.size, sha256: fileDigest(path) });
      }
    };
    collect(packageRoot, `${expectation.distribution}/`);
    const distInfoName = distInfoRoot.split('/').at(-1) ?? '';
    collect(distInfoRoot, `${distInfoName}/`);

    // ---- every RECORD row, decoded exactly
    const seen = new Set<string>();
    const folded = new Set<string>();
    for (const fields of parseRecordCsv(recordText)) {
      recordRows += 1;
      const rel = fields[0] ?? '';
      const digestField = fields[1] ?? '';
      const sizeField = fields[2] ?? '';
      if (rel === '' || rel.startsWith('/') || rel.includes('\\') || rel.split('/').includes('..')) {
        recordMismatches.push(`traversal:${rel}`);
        continue;
      }
      if (seen.has(rel)) {
        recordMismatches.push(`duplicate:${rel}`);
        continue;
      }
      seen.add(rel);
      const foldedKey = rel.toLowerCase();
      if (folded.has(foldedKey)) {
        recordMismatches.push(`case_collision:${rel}`);
        continue;
      }
      folded.add(foldedKey);
      const installedFile = installed.get(rel);
      if (!installedFile) {
        recordMismatches.push(`missing:${rel}`);
        continue;
      }
      if (digestField === '') {
        // An empty digest is allowed in exactly two cases: the RECORD row of RECORD itself
        // (its digest is covered by the separately pinned physical RECORD hash) and the
        // EXCLUDED `__pycache__`/`.pyc` class, which pip records without a hash.
        const excluded = rel.includes('/__pycache__/') || rel.endsWith('.pyc');
        if (!excluded && !rel.endsWith('/RECORD')) {
          recordMismatches.push(`empty_digest:${rel}`);
        }
        continue;
      }
      const expectedDigest = decodeRecordDigest(digestField);
      if (!expectedDigest.equals(Buffer.from(installedFile.sha256, 'hex'))) {
        recordMismatches.push(`digest:${rel}`);
        continue;
      }
      if (sizeField !== '' && Number(sizeField) !== installedFile.bytes) {
        recordMismatches.push(`size:${rel}`);
        continue;
      }
      recordChecked += 1;
    }

    // ---- the EXACT package file set
    const observedPackage = new Map<string, { bytes: number; sha256: string }>();
    for (const [rel, file] of installed) {
      if (!rel.startsWith(`${expectation.distribution}/`)) continue;
      const inside = rel.slice(expectation.distribution.length + 1);
      if (inside.includes('__pycache__/') || inside.endsWith('.pyc')) continue;
      observedPackage.set(inside, { bytes: file.bytes, sha256: file.sha256 });
    }
    const expectedPackage = new Map<string, { bytes: number; sha256: string }>();
    for (const file of observation.files) expectedPackage.set(file.path, { bytes: file.bytes, sha256: file.sha256 });
    for (const [path, expected] of expectedPackage) {
      const observed = observedPackage.get(path);
      if (!observed) {
        recordMismatches.push(`missing_package_file:${path}`);
        continue;
      }
      if (observed.bytes !== expected.bytes || observed.sha256 !== expected.sha256) {
        recordMismatches.push(`package_file_mismatch:${path}`);
      }
    }
    for (const path of observedPackage.keys()) {
      if (!expectedPackage.has(path)) recordMismatches.push(`extra_package_file:${path}`);
    }
    if (observedPackage.size !== expectation.sourceFileCount) {
      recordMismatches.push(`package_file_count:${observedPackage.size}`);
    }

    // ---- the dist-info exact set: every file of the dist-info must be listed by the RECORD
    for (const rel of installed.keys()) {
      if (!rel.startsWith(`${distInfoName}/`)) continue;
      const name = rel.slice(distInfoName.length + 1);
      if (!seen.has(rel)) recordMismatches.push(`extra_dist_info_file:${name}`);
    }

    // ---- the aggregate manifest digest, recomputed with the OBSERVED algorithm
    const manifest: Record<string, string> = {};
    for (const path of [...observedPackage.keys()].sort()) {
      manifest[path] = observedPackage.get(path)!.sha256;
    }
    aggregateSha256 = createHash('sha256').update(canonicalJson(manifest)).digest('hex');
    if (aggregateSha256 !== expectation.sourceTreeSha256) {
      recordMismatches.push(`aggregate:${aggregateSha256}`);
    }
  } catch (error) {
    failures.push(`read_error:${String((error as Error).message).slice(0, 160)}`);
  }

  const ok = failures.length === 0 && recordMismatches.length === 0;
  return {
    ok,
    distribution: observation.distribution,
    packageRoot,
    distInfoRoot,
    fileCount: observation.fileCount,
    recordRows,
    recordChecked,
    recordMismatches,
    aggregateSha256,
    observedPythonSha256: '',
    observedHelperSha256: null,
    distInfoChecked,
    failures,
  };
}

/**
 * Verify the installed distribution against the observation and the expectation.
 *
 * The root is resolved from the PINNED INTERPRETER and the tree is then verified. Every
 * mismatch is collected; the caller decides the terminal state. The function never repairs,
 * installs or rewrites anything.
 */
export function verifyProviderIdentity(
  observation: ProviderObservation,
  expectation: ProviderIdentityExpectation,
  interpreter: InterpreterIdentity,
  helperSha256: string | null,
): ProviderIdentityReport {
  const failures: string[] = [];
  if (interpreter.sha256 !== expectation.pythonExecutableSha256) failures.push('pythonExecutableSha256');
  if (helperSha256 === null || helperSha256 !== expectation.helperSha256) failures.push('helperSha256');
  let resolved: { packageRoot: string; distInfoRoot: string; installationRoot: string };
  try {
    resolved = resolveDistributionRootFromInterpreter(interpreter, expectation);
  } catch (error) {
    return {
      ok: false,
      distribution: observation.distribution,
      packageRoot: '',
      distInfoRoot: '',
      fileCount: observation.fileCount,
      recordRows: 0,
      recordChecked: 0,
      recordMismatches: [],
      aggregateSha256: '',
      observedPythonSha256: interpreter.sha256,
      observedHelperSha256: helperSha256,
      distInfoChecked: [],
      failures: [...failures, `resolution:${String((error as Error).message).slice(0, 120)}`],
    };
  }
  const report = verifyDistributionTree(resolved, observation, expectation);
  const merged = [...failures, ...report.failures];
  return {
    ...report,
    ok: report.ok && merged.length === 0,
    observedPythonSha256: interpreter.sha256,
    observedHelperSha256: helperSha256,
    failures: merged,
  };
}

/** The size and digest of a file, for the dist-info comparison. */
export function fileIdentity(path: string): { bytes: number; sha256: string } {
  const stat = statSync(path);
  return { bytes: stat.size, sha256: fileDigest(path) };
}

/** The directory of a path. */
export { dirname };
