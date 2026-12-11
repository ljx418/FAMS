#!/usr/bin/env node
/**
 * DLV3-310 — the Gate 5 candidate publisher.
 *
 * The publication contract:
 *
 *   * everything is completed in the SCRATCH area; the formal directory is
 *     never a debug directory;
 *   * the formal candidate uses a NEW runId and the formal path must NOT
 *     pre-exist;
 *   * the manifest is the RECURSIVE EXACT SET of the candidate, with POSIX
 *     relative paths; an absolute path, a `..` traversal, a duplicate, a
 *     missing file, an extra file and a staging-only entry are all rejected;
 *   * the payload binds ALL the Gate 5 evidence: the gold artefacts, the
 *     regression logs, the falsification, the independent verification and
 *     the source closure. No decisive evidence lives only outside the
 *     candidate;
 *   * every pre-runnable check runs on the STAGING, and then ONE atomic
 *     rename publishes the candidate;
 *   * on the final directory a READ-ONLY recomputation of the checksum, the
 *     payload, the source, the journal, the ledger, the independent
 *     verification and the tree digest is performed;
 *   * the gate flags stay `gateAccepted=false`, `gateAcceptedBy=null` and the
 *     DLV3-401 entry is false. Only Codex may accept Gate 5.
 *
 * If the post-publish verification fails, the failure evidence is KEPT and
 * the publisher stops: it never patches the candidate in place and never
 * publishes a second one.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

import { canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/ledger/journal.js';
import { buildManifest, verifyManifest, type ManifestEntry } from '../../../src/research/dividend-low-vol-stock-v3/release/manifest.js';
import {
  canPublishIndependentVerification,
  canPublishSealedCandidate,
} from '../../../src/research/dividend-low-vol-stock-v3/release/seal.js';
import { computeGate5SourceSurface } from './dlv3-data-5-gate5-source-surface.js';

const BACKEND_ROOT = resolve(join(dirname(new URL(import.meta.url).pathname), '..', '..', '..'));
const REPO_ROOT = join(BACKEND_ROOT, '..');
const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const has = (name: string): boolean => argv.includes(`--${name}`);
const RUN_ID = arg('run-id');
const SCRATCH = resolve(arg('root'));
const STAGED = resolve(arg('staged', join(dirname(SCRATCH), `.staging-${RUN_ID}`)));
const FINAL = resolve(arg('final', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID)));
const GATE4 = resolve(arg('gate4'));
const GATE3 = resolve(arg('gate3'));
const RAW_OHLC_ROOT = resolve(arg('raw-ohlc-root'));
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');
const S = 'scripts/research/dividend-low-vol-stock-v3/';

const sha256Of = (v: string | Buffer): string => createHash('sha256').update(v).digest('hex');
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;
const write = (p: string, value: unknown): void => writeFileSync(p, `${canonicalJson(value)}\n`, 'utf8');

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

// ---------------------------------------------------------------------------
// the source closure of this stage
// ---------------------------------------------------------------------------
function changedSources(): string[] {
  return computeGate5SourceSurface().files.map((file) => file.path);
}

interface Check {
  id: string;
  requirement: string;
  verdict: 'pass' | 'fail';
  observed: string;
  note?: string;
}

const checks: Check[] = [];
function check(id: string, requirement: string, ok: boolean, observed: string): void {
  checks.push({ id, requirement, verdict: ok ? 'pass' : 'fail', observed });
}

function main(): number {
  if (!RUN_ID) { process.stderr.write('--run-id is required\n'); return 2; }

  // ---- the formal path must not pre-exist
  check('M-01', 'the formal candidate path must not pre-exist', !existsSync(FINAL), FINAL);
  if (existsSync(FINAL)) {
    process.stderr.write(`REFUSED: the formal path ${FINAL} already exists; no candidate is published\n`);
    return 1;
  }

  // ---- the staged tree is built from the scratch
  rmSync(STAGED, { recursive: true, force: true });
  mkdirSync(join(STAGED, 'gold'), { recursive: true });
  mkdirSync(join(STAGED, 'logs'), { recursive: true });
  mkdirSync(join(STAGED, 'protocol'), { recursive: true });
  const goldSrc = join(SCRATCH, 'gold');
  for (const name of readdirSync(goldSrc).sort()) {
    copyFileSync(join(goldSrc, name), join(STAGED, 'gold', name));
  }
  cpSync(RAW_OHLC_ROOT, join(STAGED, 'raw-ohlc'), { recursive: true, errorOnExist: true });
  // the frozen protocol of the stage
  const protocolSrc = join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/protocol');
  for (const name of readdirSync(protocolSrc).sort()) {
    copyFileSync(join(protocolSrc, name), join(STAGED, 'protocol', name));
  }

  // ---- the source seal of the stage's own sources
  const sources = changedSources();
  const sourceSurface = computeGate5SourceSurface();
  check('M-SOURCE-00', 'the reachable source surface has no missing entry point', sourceSurface.missingEntryPoints.length === 0,
    sourceSurface.missingEntryPoints.length === 0 ? `${sourceSurface.fileCount} files` : sourceSurface.missingEntryPoints.join(', '));
  const sourceEntries = sources.map((path) => ({
    path: path.split(sep).join('/'),
    sha256: sha256Of(readFileSync(join(REPO_ROOT, path))),
    bytes: statSync(join(REPO_ROOT, path)).size,
  }));
  writeFileSync(join(STAGED, 'SOURCES_SHA256SUMS'), `${sourceEntries.map((s) => `${s.sha256}  ${s.path}`).join('\n')}\n`, 'utf8');
  write(join(STAGED, 'source-manifest.json'), {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-source-manifest.v1',
    runId: RUN_ID,
    sourceCount: sourceEntries.length,
    files: sourceEntries,
    entryPoints: sourceSurface.entryPoints,
    sealedInputs: sourceSurface.sealedInputs,
    outsideGate5Tree: sourceSurface.outsideGate5Tree,
    rule: sourceSurface.rule,
  });

  // ---- the regression battery (the REAL exit codes)
  process.stdout.write('DLV3-310 — the Gate 5 regression battery\n');
  process.stdout.write('=============================================\n');
  const regression = spawnSync('node', [
    TSX, join(BACKEND_ROOT, S + 'dlv3-data-5-gate5-regression.ts'),
    '--run-id', RUN_ID, '--staged', STAGED, '--gate4', GATE4, '--gate3', GATE3, '--raw-ohlc-root', RAW_OHLC_ROOT,
  ], { cwd: BACKEND_ROOT, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  process.stdout.write(regression.stdout ?? '');
  process.stderr.write(regression.stderr ?? '');
  const regressionSummary = readJsonSafe(join(STAGED, 'logs', 'regression-summary.json')) as { total: number; passed: number; failed: number; steps: Array<{ id: string; exitCode: number | null; expected: string }> } | undefined;
  check('M-02', 'every fixed regression command exits as it must', (regression.status ?? 1) === 0, `regression exit ${String(regression.status)}`);

  // ---- the pre-runnable checks on the staging
  const upstreamRelease = readJson<Record<string, string>>(join(GATE4, 'release-metadata.json'));
  check('M-03', 'the accepted Gate 4 candidate is bound by its runId, its payloadHash and its combinedProtocolHash',
    upstreamRelease['runId'] === 'P4-S1R2-CODEX-20261024T062500Z'
    && upstreamRelease['payloadHash'] === 'b58529d133304b6b8c21ad9b6f2705d72be2aa735d5c69f95a97b7fa3b49ee8f'
    && upstreamRelease['combinedProtocolHash'] === '73dabd7a589bd4fb8036354b1f355e4af12a98bdff1e377c058139928e23ef02',
    `runId=${String(upstreamRelease['runId'])}`);

  const unitTests = readJsonSafe(join(STAGED, 'gold', 'gate5-unit-tests.json')) as { total: number; failed: number } | undefined;
  check('M-04', 'the unit and property tests pass', (unitTests?.failed ?? 1) === 0, `failed=${String(unitTests?.failed ?? 'missing')}`);

  const falsification = readJsonSafe(join(STAGED, 'gold', 'gate5-falsification.json')) as { total: number; passed: number; failed: number } | undefined;
  check('M-05', 'every counter-example of the acceptance matrix passes', (falsification?.failed ?? 1) === 0 && (falsification?.total ?? 0) >= 30,
    `cases=${String(falsification?.total ?? 'missing')} failed=${String(falsification?.failed ?? 'missing')}`);

  const independent = readJsonSafe(join(STAGED, 'gold', 'gate5-independent-verification.json')) as {
    failures?: number;
    mutationSuite?: { notDetected?: number };
  } | undefined;
  const undetected = independent?.mutationSuite?.notDetected;
  check('M-06', 'the independent verification finds nothing and its mutation suite detects every mutation',
    canPublishIndependentVerification(independent?.failures, undetected),
    `failures=${String(independent?.failures ?? 'missing')} undetected=${String(undetected ?? 'missing')}`);

  const coverage = readJsonSafe(join(STAGED, 'gold', 'gate5-coverage.json')) as { workPackages: Record<string, string>; profiles?: Record<string, { status: string; blockedReason?: string | null }> } | undefined;
  // A BLOCKED profile may never be published as a passing candidate: the
  // frozen execution timing needs a verified raw open, and a close may not
  // stand in for an open.
  const blockedProfile = Object.entries(coverage?.profiles ?? {}).find(([, profile]) => profile.status === 'blocked');
  check('M-00', 'no profile of the candidate is blocked', blockedProfile === undefined, blockedProfile ? `${blockedProfile[0]}: ${String(blockedProfile[1].blockedReason ?? '')}` : 'none');
  const packages = Object.keys(coverage?.workPackages ?? {});
  check('M-07', 'every work package DLV3-301…310 is covered', packages.length === 10, `packages=${packages.length}`);

  const journal = readJsonSafe(join(STAGED, 'gold', 'gate5-journal.json')) as { fixtures: Array<{ fixture: string; eventCount: number; journalHash: string }> } | undefined;
  check('M-08', 'the journal is not empty', (journal?.fixtures ?? []).every((f) => f.eventCount > 0), JSON.stringify((journal?.fixtures ?? []).map((f) => `${f.fixture}:${f.eventCount}`)));

  const holdout = readJsonSafe(join(STAGED, 'gold', 'gate5-fixture.json')) as { fixtures: Array<{ decisionDates: string[]; bars: Record<string, Array<{ date: string }>> }> } | undefined;
  const holdoutDates = (holdout?.fixtures ?? []).flatMap((f) => f.decisionDates).filter((d) => d >= '2025-10-01');
  const holdoutBars = (holdout?.fixtures ?? []).flatMap((f) => Object.values(f.bars).flat().map((b) => b.date)).filter((d) => d >= '2025-10-01');
  check('M-09', 'the hold-out window was never read', holdoutDates.length === 0 && holdoutBars.length === 0,
    `decisionDates=${holdoutDates.length} bars=${holdoutBars.length}`);

  // the gate flags
  const runMeta = {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-run.v1',
    runId: RUN_ID,
    status: 'P3_LEDGER_EXECUTION_GATE_5_CANDIDATE_AWAITING_CODEX',
    gateAccepted: false,
    gateAcceptedBy: null,
    downstreamEntryAllowed: false,
    dlv3401Entry: false,
    upstreamRunId: 'P4-S1R2-CODEX-20261024T062500Z',
    combinedProtocolHash: upstreamRelease['combinedProtocolHash'],
    baseProtocolHash: upstreamRelease['baseProtocolHash'],
    note: 'Gate 5 is NOT accepted by this candidate; Codex owns the acceptance',
    downstreamLocked: ['DLV3-401', 'performance', 'holdout', 'frontend', 'MCP', 'production DB', 'broker', 'strategy registration'],
  };
  write(join(STAGED, 'run.json'), runMeta);
  write(join(STAGED, 'RUN-META.json'), {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-run-meta.v1',
    runId: RUN_ID,
    stage: 'DLV3-301…310',
    phase: 'P3_LEDGER_EXECUTION',
    gate: 'GATE_5',
    gateAccepted: false,
    gateAcceptedBy: null,
    dlv3401Entry: false,
    createdAt: new Date().toISOString(),
  });
  write(join(STAGED, 'changed-files.json'), {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-changed-files.v1',
    runId: RUN_ID,
    files: sourceEntries,
  });

  // ---- the provisional preflight result (the content checks); the seal
  //      checks are added after the seal and the seal is written again
  const failedChecks = checks.filter((c) => c.verdict === 'fail');
  write(join(STAGED, 'preflight-result.json'), {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-preflight.v1',
    runId: RUN_ID,
    required: checks.length,
    passed: checks.length - failedChecks.length,
    failed: failedChecks.length,
    skipped: 0,
    checks,
  });

  // ---- the candidate packet
  writeFileSync(join(STAGED, 'CANDIDATE_PACKET.md'), [
    '# DLV3-301…310 — the Gate 5 multi-security ledger and execution candidate',
    '',
    `- runId: \`${RUN_ID}\``,
    '- phase: P3_LEDGER_EXECUTION / GATE_5',
    '- gateAccepted: **false** (only Codex may accept Gate 5)',
    '- gateAcceptedBy: **null**',
    '- the DLV3-401 entry: **false**',
    '',
    '## What this candidate contains',
    '',
    '- `gold/gate5-journal.json` — the append-only canonical journal of the synthetic and the real integration fixture;',
    '- `gold/gate5-daily-ledger.json` — the daily equity proof (the cash path and the profit path);',
    '- `gold/gate5-sub-ledger.json` — the core and the satellite sub-ledgers and their closure;',
    '- `gold/gate5-order-fill-states.json` — the order states, the fills and the fill attempts;',
    '- `gold/gate5-corporate-actions.json` — the corporate-action lifecycle and the blocked actions;',
    '- `gold/gate5-state-machines.json` — the 40/30/30 build, the fundamental exit and the 70/30 satellite;',
    '- `gold/gate5-falsification.json` — the counter-example matrix (control → fault → recovery);',
    '- `gold/gate5-independent-verification.json` — the independent recomputation and the mutation suite;',
    '- `gold/gate5-unit-tests.json` — the unit and the property tests;',
    '- `gold/gate5-reuse-matrix.json` — the reuse matrix of the audited v2 and service assets;',
    '- `logs/` — the regression battery with the REAL exit codes;',
    '- `protocol/` — the frozen protocol and its chain;',
    '- `payload-manifest.json` — the recursive exact set of the candidate and the payload hash;',
    '- `SOURCES_SHA256SUMS` — the sealed source closure of this stage.',
    '',
    '## What this candidate does NOT contain',
    '',
    '- no performance run, no three-year or five-year backtest;',
    '- no read of the final twelve-month hold-out;',
    '- no frontend, no MCP, no REST, no production database, no broker, no live trading;',
    '- no DLV3-401 work.',
    '',
  ].join('\n'), 'utf8');

  // ---- the payload manifest (the recursive exact set) and the payload hash
  const layerB = (path: string): boolean => path.startsWith('logs/')
    || path === 'preflight-result.json'
    || path === 'release-metadata.json'
    || path === 'CANDIDATE_PACKET.md'
    || path === 'gold/gate5-falsification.json'
    || path === 'gold/gate5-independent-verification.json'
    || path === 'gold/gate5-unit-tests.json';
  const beforePayload = listFilesRecursive(STAGED).filter((path) => path !== 'SHA256SUMS' && path !== 'payload-manifest.json' && path !== 'release-metadata.json');
  const layerAFiles = beforePayload.filter((path) => !layerB(path)).sort();
  const layerBFiles = beforePayload.filter(layerB).sort();
  const payloadManifest = {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-payload-manifest.v1',
    runId: RUN_ID,
    layerA: { files: layerAFiles.map((path) => ({ path, sizeBytes: statSync(join(STAGED, path)).size, sha256: sha256Of(readFileSync(join(STAGED, path))) })) },
    layerB: { excludedFromLayerAHash: layerBFiles, seal: 'SHA256SUMS' },
  };
  const payloadBytes = canonicalJson(payloadManifest);
  const payloadHash = sha256Of(payloadBytes);
  writeFileSync(join(STAGED, 'payload-manifest.json'), payloadBytes, 'utf8');

  // the release metadata (the payload hash binds it)
  write(join(STAGED, 'release-metadata.json'), {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-release-metadata.v1',
    runId: RUN_ID,
    status: 'P3_LEDGER_EXECUTION_GATE_5_CANDIDATE_AWAITING_CODEX',
    releaseProfile: 'passing',
    gateAccepted: false,
    gateAcceptedBy: null,
    downstreamEntryAllowed: false,
    dlv3401Entry: false,
    payloadHash,
    combinedProtocolHash: upstreamRelease['combinedProtocolHash'],
    baseProtocolHash: upstreamRelease['baseProtocolHash'],
    upstreamRunId: 'P4-S1R2-CODEX-20261024T062500Z',
    note: 'Gate 5 is NOT accepted by this candidate; Codex owns the acceptance',
    totals: {
      regression: regressionSummary ? { total: regressionSummary.total, passed: regressionSummary.passed, failed: regressionSummary.failed } : null,
      falsification: falsification ? { total: falsification.total, passed: falsification.passed, failed: falsification.failed } : null,
      unitTests: unitTests ? { total: unitTests.total, failed: unitTests.failed } : null,
      independentVerification: independent ? { failures: independent.failures } : null,
    },
  });

  // ---- the manifest is the exact set (the production verifier)
  const manifest: ManifestEntry[] = buildManifest(STAGED);
  try {
    verifyManifest(STAGED, manifest);
  } catch (error) {
    process.stderr.write(`REFUSED: the candidate manifest is not the exact set: ${String(error)}\n`);
    return 1;
  }
  check('M-12', 'the manifest is the recursive exact set of the candidate', true, `${manifest.length} files`);

  // ---- the pre-publish checks on the staging: the source surface and the
  //      seal. The seal is written AFTER the last file of the candidate, so
  //      the final preflight result is covered by it.
  const sourceCheck = spawnSync('sha256sum', ['-c', join(STAGED, 'SOURCES_SHA256SUMS')], { cwd: REPO_ROOT, encoding: 'utf8' });
  check('M-11', 'the sealed source surface verifies', (sourceCheck.status ?? 1) === 0, `sha256sum -c SOURCES_SHA256SUMS exit ${String(sourceCheck.status)}`);

  // Exercise the exact post-publish verifier before sealing. It must compare
  // the recomputation with the staged report without writing to the tree.
  const readOnlyIndependent = spawnSync('node', [
    TSX, join(BACKEND_ROOT, S + 'dlv3-data-5-gate5-verify.ts'),
    '--run-id', RUN_ID, '--root', STAGED, '--gate4', GATE4,
    '--protocol', join(STAGED, 'protocol', 'protocol.v1.json'), '--read-only',
  ], { cwd: BACKEND_ROOT, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  check('M-13', 'the independent verifier reproduces its sealed report in read-only mode',
    readOnlyIndependent.status === 0, `read-only independent verification exit ${String(readOnlyIndependent.status)}`);

  // ---- the final preflight result, and THEN the recursive seal
  const preSealFailed = checks.filter((c) => c.verdict === 'fail');
  write(join(STAGED, 'preflight-result.json'), {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-preflight.v1',
    runId: RUN_ID,
    required: checks.length,
    passed: checks.length - preSealFailed.length,
    failed: preSealFailed.length,
    skipped: 0,
    checks,
  });
  const sealFiles = listFilesRecursive(STAGED).filter((path) => path !== 'SHA256SUMS');
  writeFileSync(join(STAGED, 'SHA256SUMS'), `${sealFiles.map((path) => `${sha256Of(readFileSync(join(STAGED, path)))}  ${path}`).join('\n')}\n`, 'utf8');
  const payloadCheck = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: STAGED, encoding: 'utf8' });
  check('M-10', 'the recursive seal of the staged candidate verifies', (payloadCheck.status ?? 1) === 0, `sha256sum -c SHA256SUMS exit ${String(payloadCheck.status)}`);

  const finalFailed = checks.filter((c) => c.verdict === 'fail');
  // Persist the M-10 observation, then rebuild and verify the FINAL seal.  The
  // final verification is deliberately not appended to preflight-result.json:
  // doing that would change a file covered by the seal after it was checked.
  write(join(STAGED, 'preflight-result.json'), {
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-preflight.v1',
    runId: RUN_ID,
    required: checks.length,
    passed: checks.length - finalFailed.length,
    failed: finalFailed.length,
    skipped: 0,
    checks,
  });
  const finalSealFiles = listFilesRecursive(STAGED).filter((path) => path !== 'SHA256SUMS');
  writeFileSync(join(STAGED, 'SHA256SUMS'), `${finalSealFiles.map((path) => `${sha256Of(readFileSync(join(STAGED, path)))}  ${path}`).join('\n')}\n`, 'utf8');
  const finalPayloadCheck = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: STAGED, encoding: 'utf8' });

  if (!canPublishSealedCandidate(finalFailed.length, finalPayloadCheck.status)) {
    writeFileSync(join(SCRATCH, 'publish-failure-receipt.json'), `${canonicalJson({
      schemaVersion: 'dividend_low_vol_stock_v3.gate5-publish-failure.v1',
      runId: RUN_ID,
      failed: finalFailed.map((c) => ({ id: c.id, observed: c.observed })),
      finalSealExitCode: finalPayloadCheck.status,
      note: 'no candidate was published; the staged tree is kept for the repair and no second candidate will be published',
    })}\n`, 'utf8');
    process.stderr.write(`REFUSED: the publication preconditions are not met (failed=${finalFailed.length}, finalSealExit=${String(finalPayloadCheck.status)}); no candidate is published\n`);
    return 1;
  }

  process.stdout.write('DLV3-310 — the Gate 5 publication preflight\n');
  process.stdout.write('=============================================\n');
  for (const c of checks) process.stdout.write(`  ${c.verdict === 'pass' ? 'PASS' : 'FAIL'}  ${c.id}  ${c.note}\n`);
  if (has('no-publish')) {
    process.stdout.write(`  staged at ${relative(REPO_ROOT, STAGED)} (not published)\n`);
    return 0;
  }

  // ------------------------------------------------------------- publish
  renameSync(STAGED, FINAL);
  const digest = sha256Of(listFilesRecursive(FINAL).map((f) => `${f}:${sha256Of(readFileSync(join(FINAL, f)))}`).join('\n'));

  // the read-only post-publish recomputation
  const postPayload = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: FINAL, encoding: 'utf8' });
  const postSources = spawnSync('sha256sum', ['-c', join(FINAL, 'SOURCES_SHA256SUMS')], { cwd: REPO_ROOT, encoding: 'utf8' });
  const postIndependent = spawnSync('node', [
    TSX, join(BACKEND_ROOT, S + 'dlv3-data-5-gate5-verify.ts'),
    '--run-id', RUN_ID, '--root', FINAL, '--gate4', GATE4,
    '--protocol', join(FINAL, 'protocol', 'protocol.v1.json'), '--read-only',
  ], { cwd: BACKEND_ROOT, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  const postManifest = (() => {
    try {
      const entries = buildManifest(FINAL);
      const result = verifyManifest(FINAL, entries);
      return { ok: true, fileCount: result.fileCount };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  })();
  const postFlags = readJsonSafe(join(FINAL, 'release-metadata.json')) as { gateAccepted?: boolean; gateAcceptedBy?: string | null; dlv3401Entry?: boolean } | undefined;
  const flagsOk = postFlags?.gateAccepted === false && postFlags?.gateAcceptedBy === null && postFlags?.dlv3401Entry === false;

  const postChecks = [
    { id: 'PP-01', verdict: existsSync(FINAL) && !existsSync(STAGED) ? 'pass' : 'fail', note: 'the final path exists and the staging path is gone' },
    { id: 'PP-02', verdict: (postPayload.status ?? 1) === 0 ? 'pass' : 'fail', note: `the recursive checksum exit ${String(postPayload.status)}` },
    { id: 'PP-03', verdict: (postSources.status ?? 1) === 0 ? 'pass' : 'fail', note: `the source checksum exit ${String(postSources.status)}` },
    { id: 'PP-04', verdict: postIndependent.status === 0 ? 'pass' : 'fail', note: `the independent verification exit ${String(postIndependent.status)}` },
    { id: 'PP-05', verdict: postManifest.ok ? 'pass' : 'fail', note: `the manifest is the exact set (${String(postManifest.ok)})` },
    { id: 'PP-06', verdict: flagsOk ? 'pass' : 'fail', note: 'gateAccepted=false, gateAcceptedBy=null, the DLV3-401 entry is false' },
  ];
  const postOk = postChecks.every((c) => c.verdict === 'pass');
  const postpublishDir = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/postpublish', RUN_ID);
  mkdirSync(postpublishDir, { recursive: true });
  writeFileSync(join(postpublishDir, 'postpublish-result.json'), `${canonicalJson({
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-postpublish.v1',
    runId: RUN_ID,
    status: 'P3_LEDGER_EXECUTION_GATE_5_CANDIDATE_AWAITING_CODEX',
    treeDigest: digest,
    payloadHash,
    checks: postChecks,
    required: postChecks.length,
    passed: postChecks.filter((c) => c.verdict === 'pass').length,
    failed: postChecks.filter((c) => c.verdict === 'fail').length,
    note: 'the post-publish artefacts live OUTSIDE the candidate directory; the candidate itself is never modified after the atomic rename',
  })}\n`, 'utf8');

  process.stdout.write(`  PUBLISHED atomically: ${relative(REPO_ROOT, FINAL)}\n`);
  process.stdout.write(`  payloadHash=${payloadHash}\n`);
  process.stdout.write(`  treeDigest=${digest}\n`);
  if (!postOk) {
    process.stderr.write('POSTPUBLISH FAILED: the candidate is published but the read-only post-publish verification failed; the evidence is kept, no in-place patch and no second candidate\n');
    return 1;
  }
  return 0;
}

function readJsonSafe(p: string): unknown {
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return undefined; }
}

process.exit(main());
