/**
 * Daily control V1 — the CLI of the stage.
 *
 * The modes are separate on purpose:
 *
 *   unit             the frozen acceptance matrix A01..A13 of contract 916 §6;
 *   synthetic        the three-decision synthetic slice, persisted for a new-process
 *                    sealed-only readback;
 *   real-admission   the admission of the sealed twenty-day package — READ ONLY, and it
 *                    never produces an economic output;
 *   real-produce     the conditional producer. The frozen economic budget of this stage is
 *                    zero, so the gate refuses BEFORE any receipt is consumed. The gate is
 *                    implemented, not hard coded (finding F09).
 *
 * Everything is written under the native work root. The repository is never written to.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  ARC1_C4_CONFIG,
  ARC1_R15_CONFIG,
  Arc1OriginalConfig,
  DAILY_CONTROL_BOUND_HASHES,
  DAILY_CONTROL_PROFILE_ID,
  DAILY_CONTROL_STAGE_ID,
  DAILY_CONTROL_ATTEMPT,
  canonicalSha256,
  sha256Text,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/contracts.js';
import {
  TrustedExecutionContext,
  admitRealPackage,
  admitSyntheticFixture,
  executeConditionalArms,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/admission.js';
import { runArms } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/session.js';
import { auditCandidate } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/independent-audit.js';
import {
  buildSyntheticDataset,
  candidatePayloadFiles,
  listingEvidenceOf,
  serializeDataset,
  sliceSpec,
  toPersistedArm,
  writeCandidatePackage,
} from './fixtures.js';
import { runAcceptanceMatrix, summarize } from './tests.js';

const REPO_ROOT = '/repo';
const WORK_ROOT = process.env.FAMS_DAILY_CONTROL_WORK ?? '/work';
const SEAL_ROOT = path.join(
  REPO_ROOT,
  'backend/data/research/equity-leader-grid-backtest/accepted/LEADER-SIGNAL-MINIMAL-20261114/CODEX_AUDIT',
  '7af98cce3de881ecbe6461564d5f01ef9dccb673e6327fcf76a3ce275f8371d6',
);
const INPUT_MANIFEST = path.join(
  REPO_ROOT,
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/917_DAILY_CONTROL_INPUT_MANIFEST.json',
);

/** The ten allow-listed source files of this stage. */
export const SELF_FILES: readonly string[] = [
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/contracts.ts',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/admission.ts',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/state.ts',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/decision.ts',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/session.ts',
  'backend/src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v1/independent-audit.ts',
  'backend/scripts/research/equity-leader-grid-backtest/daily-control/fixtures.ts',
  'backend/scripts/research/equity-leader-grid-backtest/daily-control/tests.ts',
  'backend/scripts/research/equity-leader-grid-backtest/daily-control/run.ts',
  'backend/scripts/research/equity-leader-grid-backtest/daily-control/verify.ts',
];

/** The hashes of the ten source files, as they are on disk in this runtime. */
export function selfHashes(): Record<string, string> {
  const hashes: Record<string, string> = {};
  for (const relative of SELF_FILES) {
    const absolute = path.join(REPO_ROOT, relative);
    hashes[relative] = fs.existsSync(absolute) ? sha256Text(fs.readFileSync(absolute, 'utf8')) : 'missing';
  }
  return hashes;
}

async function modeUnit(): Promise<number> {
  const results = await runAcceptanceMatrix();
  const summary = summarize(results);
  for (const result of results) {
    const status = result.blocked ? 'BLOCKED' : result.passed ? 'PASS' : 'FAIL';
    process.stdout.write(`${status} ${result.acceptanceId} ${result.name} :: ${result.detail}\n`);
  }
  const byAcceptance = Object.keys(summary.byAcceptance).sort().map((key) => `${key}=${summary.byAcceptance[key].passed}/${summary.byAcceptance[key].failed}/${summary.byAcceptance[key].blocked}`).join(' ');
  process.stdout.write(`SUMMARY passed=${summary.passed} failed=${summary.failed} blocked=${summary.blocked} ${byAcceptance}\n`);
  return summary.failed === 0 && summary.blocked === 0 ? 0 : 1;
}

function modeSynthetic(packageRoot: string): number {
  const spec = sliceSpec();
  const dataset = buildSyntheticDataset(spec);
  const serialized = serializeDataset(dataset);
  const admission = admitSyntheticFixture({
    dataset,
    configs: [ARC1_R15_CONFIG, ARC1_C4_CONFIG],
    listingEvidence: listingEvidenceOf(serialized),
  });
  if (!admission.ready) {
    process.stdout.write(`ADMISSION_REFUSED ${JSON.stringify(admission.gaps)}\n`);
    return 2;
  }
  const run = runArms(dataset, [ARC1_R15_CONFIG, ARC1_C4_CONFIG], dataset.decisionIndices);
  const persisted = run.arms.map(toPersistedArm);
  if (run.status !== 'COMPLETED') {
    const failedPayload = candidatePayloadFiles({ dataset, configs: [ARC1_R15_CONFIG, ARC1_C4_CONFIG],
      persisted, arms: run.arms, admission: { ready: admission.ready, gaps: admission.gaps, denominators: admission.denominators },
      audit: { ok: false, checks: 0, findings: [], recomputed: null, reason: 'FAILED_RUN_NOT_A_SUCCESS_CANDIDATE' },
      boundHashes: DAILY_CONTROL_BOUND_HASHES, selfFiles: SELF_FILES, selfHashes: selfHashes(), status: run.status, failure: run.failure });
    const written = writeCandidatePackage(packageRoot, failedPayload);
    process.stdout.write(`RUN_FAILED ${JSON.stringify(run.failure)} PARTIAL_PACKAGE ${packageRoot} manifest=${written.manifestSha256}\n`);
    return 3;
  }
  const audit = auditCandidate({ dataset, arms: persisted, expectedArmIds: [ARC1_R15_CONFIG.id, ARC1_C4_CONFIG.id] }, [ARC1_R15_CONFIG, ARC1_C4_CONFIG]);
  const payload = candidatePayloadFiles({
    dataset,
    configs: [ARC1_R15_CONFIG, ARC1_C4_CONFIG],
    persisted,
    arms: run.arms,
    admission: { ready: admission.ready, gaps: admission.gaps, denominators: admission.denominators },
    audit,
    boundHashes: DAILY_CONTROL_BOUND_HASHES,
    selfFiles: SELF_FILES,
    selfHashes: selfHashes(),
    status: run.status,
    failure: run.failure,
  });
  const written = writeCandidatePackage(packageRoot, payload);

  process.stdout.write(`PACKAGE_ROOT ${packageRoot}\n`);
  process.stdout.write(`MANIFEST_SHA256 ${written.manifestSha256}\n`);
  process.stdout.write(`ROOT_SHA256 ${written.manifest.rootSha256}\n`);
  process.stdout.write(`AUDIT_OK ${audit.ok} CHECKS ${audit.checks} FINDINGS ${audit.findings.length}\n`);
  for (const arm of run.arms) {
    process.stdout.write(`ARM ${arm.armId} finalEquityFen=${arm.report.finalEquityFen} fills=${arm.report.fillCount} feesFen=${arm.report.totalFeesFen} reserved=${arm.report.reservedFenAtEnd} closureResidualFen=${arm.report.profitClosure.closureResidualFen}\n`);
  }
  return audit.ok ? 0 : 1;
}

function modeRealAdmission(): number {
  if (!fs.existsSync(SEAL_ROOT) || !fs.existsSync(INPUT_MANIFEST)) {
    process.stdout.write('REAL_ADMISSION_BLOCKED missing_bound_package\n');
    return 2;
  }
  const result = admitRealPackage({
    repoRoot: REPO_ROOT,
    inputManifestPath: INPUT_MANIFEST,
    packageRoot: SEAL_ROOT,
    referenceDir: process.env.FAMS_DAILY_CONTROL_REFERENCE ?? null,
  });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.stdout.write(`REAL_ADMISSION_READY ${result.ready} REAL_PRODUCER_INVOCATIONS ${result.producerInvocations}\n`);
  return 0;
}

/**
 * The frozen trusted context of the real producer.
 *
 * The economic budget of this stage is ZERO (activation 926), so the conditional gate
 * refuses before any receipt is read or consumed. The context is built from the frozen
 * inputs, never from the caller.
 */
export function frozenRealContext(): TrustedExecutionContext {
  return {
    stageId: DAILY_CONTROL_STAGE_ID,
    attempt: DAILY_CONTROL_ATTEMPT,
    profileId: DAILY_CONTROL_PROFILE_ID,
    boundHashes: DAILY_CONTROL_BOUND_HASHES,
    sourceSha256: selfHashes(),
    inputManifestSha256: DAILY_CONTROL_BOUND_HASHES.inputs,
    predecessorSeal: path.relative(REPO_ROOT, SEAL_ROOT),
    firstDecision: '2009-05-18',
    lastDecision: '2009-06-16',
    arms: [
      { armId: ARC1_R15_CONFIG.id, initialCashFen: 10000000 },
      { armId: ARC1_C4_CONFIG.id, initialCashFen: 10000000 },
    ],
    feeBpsOneWay: 5,
    maxEconomicInvocations: 0,
    datasetSha256: null,
    jobId: 'INACTIVE_REAL_EXECUTION_NO_JOB_AUTHORIZED',
    receiptPath: null,
    issuedBy: 'Codex',
  };
}

function modeRealProduce(receiptPath: string | null): number {
  const context = frozenRealContext();
  // This CLI has no admitted real execution input. Never substitute a synthetic dataset.
  // The qualified controller entry is executeConditionalArms, tested with full receipts.
  const outcome = executeConditionalArms({ receiptPath: receiptPath ?? '', expectedContext: context,
    dataset: null, admission: null, configs: [ARC1_R15_CONFIG, ARC1_C4_CONFIG], decisionIndices: [] });
  process.stdout.write(`REAL_PRODUCE status=${outcome.status} reason=${outcome.refusalReason} consumed=${outcome.consumed} producerEvents=${outcome.arms.length}\n`);
  return outcome.status === 'REFUSED' ? 3 : 5;
}

function usage(): number {
  process.stdout.write('usage: run.js <unit|synthetic|real-admission|real-produce> [--package DIR] [--receipt FILE]\n');
  return 2;
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  const mode = argv[0];
  const option = (name: string): string | null => {
    const index = argv.indexOf(name);
    return index >= 0 && index + 1 < argv.length ? argv[index + 1] : null;
  };
  switch (mode) {
    case 'unit':
      return await modeUnit();
    case 'synthetic': {
      const packageRoot = option('--package') ?? path.join(WORK_ROOT, 'candidate', 'daily-control-r1-synthetic-3d');
      if (fs.existsSync(packageRoot)) {
        process.stdout.write(`PACKAGE_EXISTS ${packageRoot}\n`);
        return 2;
      }
      return modeSynthetic(packageRoot);
    }
    case 'real-admission':
      return modeRealAdmission();
    case 'real-produce':
      return modeRealProduce(option('--receipt'));
    default:
      return usage();
  }
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }).catch((error: unknown) => {
    process.stdout.write(`RUN_ERROR ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 5;
  });
}
