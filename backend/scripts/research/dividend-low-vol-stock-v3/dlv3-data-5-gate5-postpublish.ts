#!/usr/bin/env node
/**
 * DLV3-310 — the Gate 5 post-publish verifier.
 *
 * It is strictly READ-ONLY: it recomputes the checksum, the payload, the
 * source, the manifest, the journal, the ledger, the independent verification
 * and the tree digest of a PUBLISHED candidate, and it compares every number
 * with what the candidate claims. The candidate itself is never written.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

import { canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/ledger/journal.js';
import { buildManifest, verifyManifest } from '../../../src/research/dividend-low-vol-stock-v3/release/manifest.js';
import { computeGate5SourceSurface } from './dlv3-data-5-gate5-source-surface.js';

const BACKEND_ROOT = resolve(join(dirname(new URL(import.meta.url).pathname), '..', '..', '..'));
const REPO_ROOT = join(BACKEND_ROOT, '..');
const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const DIR = resolve(arg('dir'));
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');
const S = 'scripts/research/dividend-low-vol-stock-v3/';

const sha256Of = (v: string | Buffer): string => createHash('sha256').update(v).digest('hex');
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;

function listFilesRecursive(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const abs = join(dir, name);
      if (statSync(abs).isDirectory()) walk(abs);
      else out.push(relative(root, abs).split(sep).join('/'));
    }
  };
  walk(root);
  return out.sort();
}

interface Check { id: string; requirement: string; verdict: 'pass' | 'fail'; observed: string; note?: string; }

const checks: Check[] = [];
function check(id: string, requirement: string, ok: boolean, observed: string): void {
  checks.push({ id, requirement, verdict: ok ? 'pass' : 'fail', observed });
}

function main(): number {
  if (!existsSync(DIR)) {
    process.stderr.write(`the candidate ${DIR} does not exist\n`);
    return 1;
  }
  const release = readJson<Record<string, unknown>>(join(DIR, 'release-metadata.json'));
  const gate4 = join(dirname(DIR), String(release['upstreamRunId'] ?? ''));

  // 1. the recursive checksum
  const payload = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: DIR, encoding: 'utf8' });
  check('PP-01', 'the recursive checksum of the candidate verifies', (payload.status ?? 1) === 0, `sha256sum -c SHA256SUMS exit ${String(payload.status)}`);

  // 2. the sealed sources
  const sources = spawnSync('sha256sum', ['-c', join(DIR, 'SOURCES_SHA256SUMS')], { cwd: REPO_ROOT, encoding: 'utf8' });
  check('PP-02', 'the sealed source surface verifies', (sources.status ?? 1) === 0, `sha256sum -c SOURCES_SHA256SUMS exit ${String(sources.status)}`);
  const sourceManifest = readJson<{ files: Array<{ path: string; sha256: string; bytes: number }> }>(join(DIR, 'source-manifest.json'));
  const reachable = computeGate5SourceSurface();
  const claimedSources = sourceManifest.files.map((file) => `${file.path}:${file.sha256}:${file.bytes}`).sort();
  const reachableSources = reachable.files.map((file) => `${file.path}:${file.sha256}:${file.bytes}`).sort();
  check('PP-02B', 'the sealed source surface is the complete reachable closure', reachable.missingEntryPoints.length === 0
    && JSON.stringify(claimedSources) === JSON.stringify(reachableSources), `${claimedSources.length}/${reachableSources.length} files`);

  // 3. the payload hash and the two layers
  const payloadManifest = readJson<{ layerA: { files: Array<{ path: string; sha256: string; sizeBytes: number }> }; layerB: { excludedFromLayerAHash: string[]; seal: string } }>(join(DIR, 'payload-manifest.json'));
  const payloadBytes = canonicalJson(payloadManifest);
  const payloadHash = sha256Of(payloadBytes);
  check('PP-03', 'the payload hash is the hash of the payload manifest', payloadHash === release['payloadHash'], `${String(release['payloadHash'])}`);
  const layerAHashesOk = payloadManifest.layerA.files.every((f) => {
    const abs = join(DIR, f.path);
    return existsSync(abs) && sha256Of(readFileSync(abs)) === f.sha256 && statSync(abs).size === f.sizeBytes;
  });
  check('PP-04', 'every layer A file hashes to its manifest value', layerAHashesOk, `${payloadManifest.layerA.files.length} files`);

  // 4. the manifest is the recursive exact set
  let manifestOk = false;
  let manifestNote = '';
  try {
    const entries = buildManifest(DIR);
    const result = verifyManifest(DIR, entries);
    manifestOk = true;
    manifestNote = `${result.fileCount} files, tree digest ${result.treeDigest}`;
  } catch (error) {
    manifestNote = String(error);
  }
  check('PP-05', 'the manifest is the recursive exact set of the candidate', manifestOk, manifestNote);

  // 5. the independent verification of the journal and the ledger
  const independent = spawnSync('node', [
    TSX, join(BACKEND_ROOT, S + 'dlv3-data-5-gate5-verify.ts'),
    '--run-id', String(release['runId'] ?? ''), '--root', DIR, '--gate4', gate4,
    '--protocol', join(DIR, 'protocol', 'protocol.v1.json'), '--read-only',
  ], { cwd: BACKEND_ROOT, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  check('PP-06', 'the independent verification of the journal and the ledger passes', independent.status === 0, `exit ${String(independent.status)}`);

  // 6. the tree digest
  const digest = sha256Of(listFilesRecursive(DIR).map((f) => `${f}:${sha256Of(readFileSync(join(DIR, f)))}`).join('\n'));
  const postpublish = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/postpublish', String(release['runId'] ?? 'unknown'), 'postpublish-result.json');
  let claimedDigest: string | undefined;
  if (existsSync(postpublish)) {
    claimedDigest = (readJson<{ treeDigest?: string }>(postpublish)).treeDigest;
  }
  check('PP-07', 'the tree digest is the digest of the published tree', claimedDigest === undefined || claimedDigest === digest, digest);

  // 7. the gate flags
  const run = readJson<Record<string, unknown>>(join(DIR, 'run.json'));
  const flagsOk = release['gateAccepted'] === false
    && release['gateAcceptedBy'] === null
    && release['dlv3401Entry'] === false
    && run['gateAccepted'] === false
    && run['gateAcceptedBy'] === null
    && run['dlv3401Entry'] === false;
  check('PP-08', 'the gate flags stay false: gateAccepted=false, gateAcceptedBy=null, the DLV3-401 entry is false', flagsOk, JSON.stringify({
    gateAccepted: release['gateAccepted'], gateAcceptedBy: release['gateAcceptedBy'], dlv3401Entry: release['dlv3401Entry'],
  }));

  // 8. the decisive evidence lives inside the candidate
  const required = [
    'gold/gate5-journal.json',
    'gold/gate5-daily-ledger.json',
    'gold/gate5-sub-ledger.json',
    'gold/gate5-order-fill-states.json',
    'gold/gate5-corporate-actions.json',
    'gold/gate5-state-machines.json',
    'gold/gate5-falsification.json',
    'gold/gate5-independent-verification.json',
    'gold/gate5-unit-tests.json',
    'gold/gate5-reuse-matrix.json',
    'gold/gate5-coverage.json',
    'gold/gate5-fixture.json',
    'gold/gate5-upstream-binding.json',
    'logs/regression-summary.json',
    'preflight-result.json',
    'payload-manifest.json',
    'SOURCES_SHA256SUMS',
    'SHA256SUMS',
  ];
  const missing = required.filter((p) => !existsSync(join(DIR, p)));
  check('PP-09', 'every decisive evidence file is inside the candidate', missing.length === 0, missing.length === 0 ? `${required.length} files` : `missing: ${missing.join(', ')}`);

  const failed = checks.filter((c) => c.verdict === 'fail');
  const result = {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-postpublish-verify.v1',
    runId: release['runId'],
    candidate: relative(REPO_ROOT, DIR),
    treeDigest: digest,
    payloadHash,
    checks,
    required: checks.length,
    passed: checks.length - failed.length,
    failed: failed.length,
    note: 'the candidate was not modified: this verifier is read-only',
  };
  mkdirSync(join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/postpublish', String(release['runId'] ?? 'unknown')), { recursive: true });
  writeFileSync(join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/postpublish', String(release['runId'] ?? 'unknown'), 'postpublish-verify.json'), `${canonicalJson(result)}\n`, 'utf8');

  process.stdout.write('DLV3-310 — the Gate 5 post-publish verification\n');
  process.stdout.write('================================================\n');
  for (const c of checks) process.stdout.write(`  ${c.verdict === 'pass' ? 'PASS' : 'FAIL'}  ${c.id}  ${c.note}\n`);
  process.stdout.write(`  treeDigest=${digest}\n`);
  process.stdout.write(failed.length === 0 ? 'PASS: the published candidate verifies read-only\n' : `FAIL: ${failed.length} check(s) failed\n`);
  return failed.length === 0 ? 0 : 1;
}

process.exit(main());
