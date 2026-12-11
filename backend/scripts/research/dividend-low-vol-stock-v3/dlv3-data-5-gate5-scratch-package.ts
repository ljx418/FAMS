#!/usr/bin/env node
/**
 * DLV3-310 — the Gate 5 corrective R1 SCRATCH package.
 *
 * The package is NOT a formal candidate: the checkpoint grants no formal
 * candidate budget in this round, and the real-integration profile is blocked
 * because the accepted Gate 3 sealed surface carries no verified raw OPEN.
 *
 * The package is nevertheless complete and sealed:
 *   * the gold evidence of the synthetic profile (the frozen capital, the dual
 *     sleeves, the 40/70/100 build, the real exit chain);
 *   * the upstream gate derivation from the accepted Gate 4 bytes;
 *   * the raw-open lineage and the exact data ask;
 *   * the regression battery with the REAL exit codes;
 *   * the falsification matrix and the independent verification;
 *   * the recursive exact-set manifest and the full source surface.
 *
 * NOTHING in `runs/` is touched: the package lives under `scratch/`.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

import { canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/ledger/journal.js';
import { buildManifest, verifyManifest } from '../../../src/research/dividend-low-vol-stock-v3/release/manifest.js';

const BACKEND_ROOT = resolve(join(dirname(new URL(import.meta.url).pathname), '..', '..', '..'));
const REPO_ROOT = join(BACKEND_ROOT, '..');
const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const SCRATCH = resolve(arg('root'));
const OUT = resolve(arg('out', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch', RUN_ID)));
const GATE4 = resolve(arg('gate4'));
const GATE3 = resolve(arg('gate3'));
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

/** The source surface of this corrective: the files the package depends on. */
function sourceSurface(): string[] {
  const files: string[] = [];
  const ledgerDir = join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/ledger');
  for (const name of readdirSync(ledgerDir).sort()) if (name.endsWith('.ts')) files.push(relative(REPO_ROOT, join(ledgerDir, name)));
  const dataDir = join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/data');
  for (const name of readdirSync(dataDir).sort()) if (name === 'raw-ohlc-acquisition.ts') files.push(relative(REPO_ROOT, join(dataDir, name)));
  const releaseDir = join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/release');
  for (const name of readdirSync(releaseDir).sort()) if (name.endsWith('.ts')) files.push(relative(REPO_ROOT, join(releaseDir, name)));
  const scriptDir = join(BACKEND_ROOT, S);
  for (const name of readdirSync(scriptDir).sort()) if (name.startsWith('dlv3-data-5-gate5-') && name.endsWith('.ts')) files.push(relative(REPO_ROOT, join(scriptDir, name)));
  files.push(relative(REPO_ROOT, join(BACKEND_ROOT, 'package.json')));
  files.push(relative(REPO_ROOT, join(BACKEND_ROOT, 'tsconfig.dlv3-scripts.json')));
  files.push(relative(REPO_ROOT, join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/selection/scoring.ts')));
  files.push(relative(REPO_ROOT, join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/protocol/protocol.v1.json')));
  return files.sort();
}

function main(): number {
  if (!RUN_ID) { process.stderr.write('--run-id is required\n'); return 2; }
  mkdirSync(join(OUT, 'gold'), { recursive: true });
  mkdirSync(join(OUT, 'logs'), { recursive: true });
  mkdirSync(join(OUT, 'protocol'), { recursive: true });

  // the gold evidence of the scratch
  for (const name of readdirSync(join(SCRATCH, 'gold')).sort()) {
    copyFileSync(join(SCRATCH, 'gold', name), join(OUT, 'gold', name));
  }
  // the frozen protocol
  const protocolSrc = join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/protocol');
  for (const name of readdirSync(protocolSrc).sort()) copyFileSync(join(protocolSrc, name), join(OUT, 'protocol', name));

  // the regression battery: the REAL exit codes
  process.stdout.write('DLV3-311 — the Gate 5 corrective R2 regression battery\n');
  process.stdout.write('====================================================\n');
  const regression = spawnSync('node', [
    TSX, join(BACKEND_ROOT, S + 'dlv3-data-5-gate5-regression.ts'),
    '--run-id', RUN_ID, '--staged', OUT, '--gate4', GATE4, '--gate3', GATE3,
  ], { cwd: BACKEND_ROOT, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  process.stdout.write(regression.stdout ?? '');
  process.stderr.write(regression.stderr ?? '');

  // the status of the profiles
  const coverage = readJson<{ profiles: Record<string, { status: string; blockedReason?: string | null; requiredData?: string }> }>(join(OUT, 'gold', 'gate5-coverage.json'));
  const blocked = Object.entries(coverage.profiles).filter(([, profile]) => profile.status === 'blocked');
  const status = blocked.length > 0 ? 'P3_GATE5_R2_BLOCKED_RAW_OPEN_AUTHORIZATION_MISSING' : 'P3_GATE5_R2_SCRATCH_READY';
  writeFileSync(join(OUT, 'STATUS.json'), `${canonicalJson({
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-r1-scratch-status.v1',
    runId: RUN_ID,
    status,
    formalCandidatePublished: false,
    formalCandidateBudgetInCheckpoint: 0,
    formalPublicationReason: 'the checkpoint grants no formal candidate budget for this round, and the real-integration profile is blocked because the accepted Gate 3 sealed surface carries no verified raw open',
    profiles: coverage.profiles,
    blockedProfiles: blocked.map(([id, profile]) => ({ id, reason: profile.blockedReason ?? null, requiredData: profile.requiredData ?? null })),
    downstreamLocked: ['DLV3-401', 'performance', 'holdout', 'frontend', 'MCP', 'production DB', 'broker', 'strategy registration'],
  })}\n`, 'utf8');

  // the source surface
  const sources = sourceSurface();
  const sourceEntries = sources.map((path) => ({ path, sha256: sha256Of(readFileSync(join(REPO_ROOT, path))), bytes: statSync(join(REPO_ROOT, path)).size }));
  writeFileSync(join(OUT, 'SOURCES_SHA256SUMS'), `${sourceEntries.map((s) => `${s.sha256}  ${s.path}`).join('\n')}\n`, 'utf8');
  writeFileSync(join(OUT, 'source-manifest.json'), `${canonicalJson({
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-r1-source-manifest.v1',
    runId: RUN_ID,
    sourceCount: sourceEntries.length,
    files: sourceEntries,
  })}\n`, 'utf8');

  // the recursive exact set
  const manifest = buildManifest(OUT);
  const verification = verifyManifest(OUT, manifest);
  writeFileSync(join(OUT, 'payload-manifest.json'), `${canonicalJson({
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-r1-payload-manifest.v1',
    runId: RUN_ID,
    files: manifest,
    fileCount: manifest.length,
    treeDigest: verification.treeDigest,
  })}\n`, 'utf8');

  // the seal (the manifest itself is not part of the seal)
  const sealFiles = listFilesRecursive(OUT).filter((path) => path !== 'SHA256SUMS');
  writeFileSync(join(OUT, 'SHA256SUMS'), `${sealFiles.map((path) => `${sha256Of(readFileSync(join(OUT, path)))}  ${path}`).join('\n')}\n`, 'utf8');

  // the read-only verification of the package
  const sealCheck = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: OUT, encoding: 'utf8' });
  const sourceCheck = spawnSync('sha256sum', ['-c', join(OUT, 'SOURCES_SHA256SUMS')], { cwd: REPO_ROOT, encoding: 'utf8' });
  const treeDigest = sha256Of(listFilesRecursive(OUT).map((f) => `${f}:${sha256Of(readFileSync(join(OUT, f)))}`).join('\n'));

  process.stdout.write('DLV3-311 — the Gate 5 corrective R2 scratch package\n');
  process.stdout.write('====================================================\n');
  process.stdout.write(`  package: ${relative(REPO_ROOT, OUT)}\n`);
  process.stdout.write(`  status: ${status}\n`);
  process.stdout.write(`  files: ${manifest.length}  seal exit: ${String(sealCheck.status)}  source seal exit: ${String(sourceCheck.status)}\n`);
  process.stdout.write(`  treeDigest=${treeDigest}\n`);
  process.stdout.write(`  the formal candidate budget of the checkpoint is 0: NO formal candidate is published by this script\n`);
  const ok = sealCheck.status === 0 && sourceCheck.status === 0 && regression.status === 0;
  if (regression.status !== 0) {
    process.stderr.write(`the regression battery failed (exit ${String(regression.status)}): the package keeps the failure evidence\n`);
  }
  return ok ? 0 : 1;
}

process.exit(main());
