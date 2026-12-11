/**
 * DLV3 P0 run-artifacts verification.
 *
 * Verifies, against an immutable run directory created by the P0 rework
 * pipeline:
 *   1. artifact-manifest.json exists; if it contains any 64-hex sha256
 *      fields, each one must match the actual SHA-256 of the referenced
 *      relative file. The manifest MUST NOT contain a self-referential
 *      sha256 (no field like "sha256": "<self-hash>" pointing at itself).
 *   2. SHA256SUMS exists; running `sha256sum -c SHA256SUMS` from inside
 *      the run directory MUST succeed (exit 0) and every line MUST
 *      report OK.
 *
 * Invocation:
 *   node node_modules/tsx/dist/cli.mjs scripts/research/dividend-low-vol-stock-v3/verify-run-artifacts.ts \
 *     --run-dir backend/data/gpt-audit/dividend-low-vol-stock-v3/runs/P0-final-rework
 *
 * Exits 0 on success, 1 on any failure.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

function parseArgs(argv: string[]): { runDir: string } {
  let runDir = '';
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--run-dir') {
      runDir = argv[++i] ?? '';
    } else if (a.startsWith('--run-dir=')) {
      runDir = a.slice('--run-dir='.length);
    }
  }
  if (!runDir) {
    process.stderr.write('usage: verify-run-artifacts.ts --run-dir <path>\n');
    process.exit(2);
  }
  if (!isAbsolute(runDir)) runDir = resolve(process.cwd(), runDir);
  return { runDir };
}

function sha256OfFile(p: string): string {
  const buf = readFileSync(p);
  return createHash('sha256').update(buf).digest('hex');
}

function fail(msg: string): never {
  process.stderr.write(`FAIL  ${msg}\n`);
  process.exit(1);
}

const { runDir } = parseArgs(process.argv.slice(2));
process.stdout.write(`DLV3 P0 run-artifacts verification\n`);
process.stdout.write(`==================================\n`);
process.stdout.write(`  runDir=${runDir}\n`);
if (!existsSync(runDir)) fail(`runDir does not exist: ${runDir}`);
if (!statSync(runDir).isDirectory()) fail(`runDir is not a directory: ${runDir}`);

// ---- 1. artifact-manifest.json programmatic verification ----------------

const manifestPath = join(runDir, 'artifact-manifest.json');
if (!existsSync(manifestPath)) fail(`missing artifact-manifest.json at ${manifestPath}`);
const manifestRaw = readFileSync(manifestPath, 'utf8');
let manifest: unknown;
try {
  manifest = JSON.parse(manifestRaw);
} catch (e) {
  fail(`artifact-manifest.json is not valid JSON: ${(e as Error).message}`);
}
if (!manifest || typeof manifest !== 'object') fail('artifact-manifest.json must be object');
const m = manifest as Record<string, unknown>;

const artifacts = m['artifacts'];
const sources = m['sourceFilesHashed'];

let checks = 0;
let failures = 0;

function record(label: string, ok: boolean): void {
  checks += 1;
  if (ok) process.stdout.write(`  PASS  ${label}\n`);
  else {
    failures += 1;
    process.stdout.write(`  FAIL  ${label}\n`);
  }
}

record('artifact-manifest.json: no top-level sha256 field (avoids self-reference)', !('sha256' in m));

// Authoritative checksum list is SHA256SUMS, NOT a manifest entry.
let hasSelfHashEntry = false;
if (Array.isArray(artifacts)) {
  for (const a of artifacts as Array<Record<string, unknown>>) {
    if (a['path'] === 'artifact-manifest.json' && typeof a['sha256'] === 'string') {
      hasSelfHashEntry = true;
      break;
    }
  }
}
record(
  'artifact-manifest.json: does NOT include a self-hash entry for artifact-manifest.json',
  !hasSelfHashEntry,
);

if (!Array.isArray(artifacts)) {
  record('artifact-manifest.json: artifacts is array', false);
} else {
  for (const entry of artifacts as Array<Record<string, unknown>>) {
    const path = entry['path'];
    const sha = entry['sha256'];
    if (typeof path !== 'string') {
      record(`artifact entry has string path (${JSON.stringify(entry)})`, false);
      continue;
    }
    if (typeof sha !== 'string') {
      record(`artifact "${path}" has string sha256`, false);
      continue;
    }
    if (!SHA256_HEX_RE.test(sha)) {
      record(`artifact "${path}" sha256 is 64-hex`, false);
      continue;
    }
    if (path === 'artifact-manifest.json') {
      record(`artifact-manifest.json: does NOT self-reference its own sha256`, false);
      continue;
    }
    const fullPath = join(runDir, path);
    if (!existsSync(fullPath)) {
      record(`artifact "${path}" exists`, false);
      continue;
    }
    const actual = sha256OfFile(fullPath);
    record(`artifact "${path}" sha256 matches actual file`, actual === sha);
  }
}

if (!Array.isArray(sources)) {
  record('artifact-manifest.json: sourceFilesHashed is array', false);
} else {
  for (const entry of sources as Array<Record<string, unknown>>) {
    const path = entry['path'];
    const sha = entry['sha256'];
    if (typeof path !== 'string' || typeof sha !== 'string' || !SHA256_HEX_RE.test(sha)) {
      record(`source entry ${JSON.stringify(entry)} has valid path+sha256`, false);
      continue;
    }
    // Resolve paths: absolute as-is; otherwise relative to the project
    // root (6 levels up from the run directory: P0-final-rework/runs/
    // dividend-low-vol-stock-v3/gpt-audit/data/backend) or to cwd.
    let candidate = path;
    if (!existsSync(candidate)) {
      const projectRoot = resolve(runDir, '..', '..', '..', '..', '..', '..');
      candidate = resolve(projectRoot, path);
    }
    if (!existsSync(candidate)) {
      candidate = resolve(process.cwd(), path);
    }
    if (!existsSync(candidate)) {
      record(`source "${path}" exists`, false);
      continue;
    }
    const actual = sha256OfFile(candidate);
    record(`source "${path}" sha256 matches actual file`, actual === sha);
  }
}

// ---- 2. SHA256SUMS -c verification --------------------------------------

const sumsPath = join(runDir, 'SHA256SUMS');
if (!existsSync(sumsPath)) fail(`missing SHA256SUMS at ${sumsPath}`);
const sumsRaw = readFileSync(sumsPath, 'utf8');
const sumLines = sumsRaw.split('\n').filter((l) => l.trim().length > 0);
if (sumLines.length === 0) fail(`SHA256SUMS is empty at ${sumsPath}`);

// Local cross-check first (so we don't depend on `sha256sum` being installed).
let localBad = 0;
for (const line of sumLines) {
  const m = /^([0-9a-f]{64})\s+(.+)$/.exec(line);
  if (!m) {
    localBad += 1;
    process.stdout.write(`  FAIL  SHA256SUMS line malformed: ${line}\n`);
    continue;
  }
  const expected = m[1]!;
  const fname = m[2]!.replace(/^\*?/, '');
  const fullPath = join(runDir, fname);
  if (!existsSync(fullPath)) {
    localBad += 1;
    process.stdout.write(`  FAIL  SHA256SUMS line target missing: ${fname}\n`);
    continue;
  }
  const actual = sha256OfFile(fullPath);
  if (actual !== expected) {
    localBad += 1;
    process.stdout.write(`  FAIL  SHA256SUMS mismatch for ${fname}: expected ${expected}, got ${actual}\n`);
  }
}
checks += sumLines.length;
failures += localBad;
record(`SHA256SUMS local cross-check (${sumLines.length} lines)`, localBad === 0);

// External `sha256sum -c` verification (requires the binary in PATH).
const sha = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], {
  cwd: runDir,
  encoding: 'utf8',
});
record(
  `external sha256sum -c SHA256SUMS exit 0`,
  sha.status === 0 && (sha.stdout ?? '').includes('OK'),
);
if (sha.status !== 0) {
  process.stdout.write(`  INFO  sha256sum stdout:\n${sha.stdout ?? ''}\n`);
  process.stdout.write(`  INFO  sha256sum stderr:\n${sha.stderr ?? ''}\n`);
}

process.stdout.write('==================================\n');
if (failures > 0) {
  process.stdout.write(`FAIL: ${failures}/${checks} check(s) failed\n`);
  process.exit(1);
}
process.stdout.write(`PASS: P0 run-artifacts verification complete (${checks} checks)\n`);
process.exit(0);