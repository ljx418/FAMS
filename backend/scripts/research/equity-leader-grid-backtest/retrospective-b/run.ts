/**
 * Retrospective B — the CLI of the stage.
 *
 * PRIVATE PORT of the accepted daily-control V2 `run.ts`
 * (sha256 e7dd50c01ba6101b0d856ac3a5b5dd1a3ca1bced6d5684ace56c50f565b24a19).
 * The origin SHA is preserved in this header and the per-file delta is listed in the
 * candidate report.
 *
 * The modes are separate on purpose:
 *
 *   unit        the acceptance matrix B01..B09 of contract 1077 §5;
 *   fixture     the synthetic engineering fixtures: admission -> session -> the actual
 *                held re-decision -> persistence -> the independent audit, with the
 *                sealed package written under the native work root;
 *   prepare     the READ-ONLY retrospective prepare of the sealed actual sources. It
 *                produces the canonical scenario, the source/overlay/policy hashes and
 *                the UNKNOWN ledger. It NEVER runs a producer and it NEVER produces an
 *                economic metric;
 *   claims      the exact per-arm claims for the native controller. It NEVER signs:
 *                the root signature is executed by the native controller only;
 *   produce     the authorised producer of ONE arm. Without a signed per-arm receipt it
 *                refuses BEFORE anything is consumed and it produces ZERO events.
 *
 * Everything is written under the native work root. The repository is never written to.
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  ARC1_C4_CONFIG,
  ARC1_R15_CONFIG,
  ArmExecutionClaims,
  ArmExecutionReceipt,
  ArmVerificationResult,
  ExpectedArmContext,
  FailureTerminal,
  RETROSPECTIVE_B_ATTEMPT,
  RETROSPECTIVE_B_BOUND_HASHES,
  RETROSPECTIVE_B_MODE,
  RETROSPECTIVE_B_SOURCE_FILES,
  ShareDataset,
  canonicalJson,
  canonicalSha256,
  retrospectivePolicyIdentitySha256,
  sha256Text,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/contracts.js';
import {
  actualSourceSetSha256,
  admitRetrospectiveRealProjection,
  admitSyntheticShareFixture,
  armPackageRoot,
  armVerificationPath,
  comparisonPackageRoot,
  deserializeShareDataset,
  executeAuthorizedArm,
  loadBoundRealShareDataset,
  runtimeJobIdentity,
  validateArmReceipt,
  verifySealedArmPackage,
  shareDatasetCanonicalObject,
  shareDatasetIdentitySha256,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/admission.js';
import { runShareArms } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/session.js';
import { compareArmScreens } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/decision.js';
import { auditShareCandidate } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/retrospective-b/independent-audit.js';
import {
  SELF_FILES,
  buildEveryFixture,
  candidatePayloadFiles,
  expectedArmContext,
  fieldSourceMap,
  fixtureListingEvidence,
  fixturePolicyText,
  readPersistedArmsFromSealedPackage,
  selfHashes,
  serializeShareDataset,
  sourceSetSha256,
  toPersistedShareArm,
  writeCandidatePackage,
  writeSealedArmPackage,
} from './fixtures.js';
import { runAcceptanceMatrix, summarize } from './tests.js';

const REPO_ROOT = '/repo';
const WORK_ROOT = process.env.FAMS_RETROSPECTIVE_B_WORK ?? '/work';
const INPUT_MANIFEST = path.join(
  REPO_ROOT,
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/1078_RETROSPECTIVE_B_PINNED_INPUTS.json',
);
const SEALED_FACT_ROOT = path.join(
  REPO_ROOT,
  'backend/data/research/equity-leader-grid-backtest/accepted/LEADER-FACT-CLOSURE-20261114/CODEX_AUDIT/64d44c5a94afb78a205fca40a30e52838db1bfc784de58c5c237a737c0353749',
);

/** The eleven allow-listed source files of this stage. */
export { SELF_FILES, selfHashes, sourceSetSha256 };

/** The snapshots of the eleven source files, for the sealed package. */
export function sourceSnapshots(): Record<string, string> {
  const snapshots: Record<string, string> = {};
  for (const relative of SELF_FILES) {
    const absolute = path.join(REPO_ROOT, relative);
    snapshots[relative] = fs.existsSync(absolute) ? fs.readFileSync(absolute, 'utf8') : '';
  }
  return snapshots;
}

async function modeUnit(): Promise<number> {
  const results = await runAcceptanceMatrix();
  const summary = summarize(results);
  for (const result of results) {
    const status = result.blocked ? 'BLOCKED' : result.passed ? 'PASS' : 'FAIL';
    process.stdout.write(`${status} ${result.acceptanceId} ${result.name} :: ${result.detail}\n`);
  }
  const byAcceptance = Object.keys(summary.byAcceptance).sort()
    .map((key) => `${key}=${summary.byAcceptance[key].passed}/${summary.byAcceptance[key].failed}/${summary.byAcceptance[key].blocked}`)
    .join(' ');
  process.stdout.write(`SUMMARY passed=${summary.passed} failed=${summary.failed} blocked=${summary.blocked} ${byAcceptance}\n`);
  return summary.failed === 0 && summary.blocked === 0 ? 0 : 1;
}

function modeFixture(packageRoot: string): number {
  const fixtures = buildEveryFixture();
  const configs = [ARC1_R15_CONFIG, ARC1_C4_CONFIG];
  const summaries: unknown[] = [];
  let allOk = true;
  const catalogue: unknown[] = [];
  const allPersisted: ReturnType<typeof toPersistedShareArm>[] = [];
  const allArms: ReturnType<typeof runShareArms>['arms'][number][] = [];
  const audits: unknown[] = [];
  for (const fixture of fixtures) {
    const dataset = fixture.dataset;
    const admission = admitSyntheticShareFixture({
      dataset,
      configs,
      listingEvidence: fixtureListingEvidence(dataset),
    });
    if (!admission.ready) {
      process.stdout.write(`ADMISSION_REFUSED ${fixture.spec.fixtureId} ${JSON.stringify(admission.gaps.map((gap) => ({ id: gap.id, detail: gap.detail })))}\n`);
      allOk = false;
      continue;
    }
    const run = runShareArms(dataset, configs, dataset.decisionIndices);
    const persisted = run.arms.map((arm) => toPersistedShareArm(arm, fixture.spec.fixtureId));
    if (run.status !== 'COMPLETED') {
      process.stdout.write(`RUN_FAILED ${fixture.spec.fixtureId} ${JSON.stringify(run.failure)}\n`);
      allOk = false;
      continue;
    }
    const audit = auditShareCandidate(
      { dataset, arms: persisted, expectedArmIds: configs.map((config) => config.id), expectations: [fixture.expectation] },
      configs,
    );
    audits.push(audit);
    allPersisted.push(...persisted);
    allArms.push(...run.arms);
    catalogue.push({
      fixtureId: fixture.spec.fixtureId,
      kind: fixture.spec.kind,
      generator: fixture.generator,
      dataset: serializeShareDataset(dataset),
      expectation: fixture.expectation,
      admission: { ready: admission.ready, gaps: admission.gaps.map((gap) => gap.id) },
      auditOk: audit.ok,
      auditChecks: audit.checks,
      auditFindings: audit.findings,
    });
    const r15 = run.arms.find((arm) => arm.armId === ARC1_R15_CONFIG.id);
    const c4 = run.arms.find((arm) => arm.armId === ARC1_C4_CONFIG.id);
    summaries.push({
      fixtureId: fixture.spec.fixtureId,
      mode: dataset.mode,
      auditOk: audit.ok,
      auditChecks: audit.checks,
      findings: audit.findings.length,
      screen: compareArmScreens(r15?.report.screen ?? null, c4?.report.screen ?? null),
      arms: run.arms.map((arm) => ({
        armId: arm.armId,
        mode: arm.report.mode,
        finalEquityFen: arm.report.finalEquityFen,
        shareTaxActualFen: arm.report.shareTaxActualFen,
        shareTaxExcludedReason: arm.report.shareTaxExcludedReason,
        shareTaxScenarioNotDeductedFen: arm.report.shareTaxScenarioNotDeductedFen,
        screenStatus: arm.report.screen.status,
        screenReason: arm.report.screen.reason,
        fills: arm.report.fillCount,
        orders: arm.report.orderCount,
        feesFen: arm.report.totalFeesFen,
        realizedPnlFen: arm.report.realizedPnlFen,
        closureResidualFen: arm.report.profitClosure.closureResidualFen,
        finalHoldings: arm.finalState.holdings.map((holding) => `${holding.symbol}:eco=${holding.economicQty},trad=${holding.tradableQty},pend=${holding.pendingListingQty},basis=${holding.basisFen}`),
      })),
    });
    if (!audit.ok) {
      allOk = false;
      for (const finding of audit.findings) {
        process.stdout.write(`AUDIT_FINDING ${finding.severity} ${finding.id} ${finding.detail}\n`);
      }
    }
  }

  const realAdmission = admitRetrospectiveRealProjection({
    repoRoot: REPO_ROOT,
    inputManifestPath: INPUT_MANIFEST,
    sealedFactRoot: SEALED_FACT_ROOT,
  });

  const primary = fixtures[0];
  const payload = candidatePayloadFiles({
    dataset: primary.dataset,
    datasets: fixtures.map((fixture) => fixture.dataset),
    persisted: allPersisted,
    arms: allArms,
    admission: { fixtures: catalogue.map((entry) => ({ fixtureId: (entry as { fixtureId: string }).fixtureId, ready: (entry as { admission: { ready: boolean } }).admission.ready })) },
    audit: { ok: allOk, arms: audits },
    realAdmission,
    screen: { note: 'the screen of the synthetic fixtures is descriptive only; the real scenario was NOT executed during C0' },
    catalogue: { fieldSourceMap: fieldSourceMap(), fixtures: catalogue },
    boundHashes: RETROSPECTIVE_B_BOUND_HASHES,
    selfFiles: SELF_FILES,
    selfHashes: selfHashes(),
    status: allOk ? 'COMPLETED' : 'FAILED',
    failure: allOk ? null : 'FIXTURE_ADMISSION_EXECUTION_OR_AUDIT_FAILED',
    sourceSnapshots: sourceSnapshots(),
  });
  const written = writeCandidatePackage(packageRoot, payload);
  process.stdout.write(`PACKAGE_ROOT ${packageRoot}\n`);
  process.stdout.write(`MANIFEST_SHA256 ${written.manifestSha256}\n`);
  process.stdout.write(`ROOT_SHA256 ${written.manifest.rootSha256}\n`);
  process.stdout.write(`REAL_ADMISSION_READY ${realAdmission.ready} REAL_PRODUCER_INVOCATIONS ${realAdmission.producerInvocations}\n`);
  process.stdout.write(`${JSON.stringify(summaries, null, 2)}\n`);
  return allOk ? 0 : 1;
}

/**
 * The READ-ONLY retrospective prepare.
 *
 * It produces the canonical scenario dataset, the source/overlay/policy hashes and the
 * UNKNOWN ledger. It NEVER runs a producer and it NEVER produces an economic metric.
 */
function modePrepare(outputDirectory: string): number {
  if (!fs.existsSync(INPUT_MANIFEST) || !fs.existsSync(SEALED_FACT_ROOT)) {
    process.stdout.write('PREPARE_BLOCKED missing_bound_package\n');
    return 2;
  }
  const input = { repoRoot: REPO_ROOT, inputManifestPath: INPUT_MANIFEST, sealedFactRoot: SEALED_FACT_ROOT };
  const admission = admitRetrospectiveRealProjection(input);
  const projection = loadBoundRealShareDataset(input);
  const dataset = projection.dataset;
  const datasetText = canonicalJson(shareDatasetCanonicalObject(dataset));
  const policyText = fixturePolicyText();
  fs.mkdirSync(outputDirectory, { recursive: true });
  const datasetPath = path.join(outputDirectory, 'retrospective-b-scenario.json');
  const policyPath = path.join(outputDirectory, 'policy.json');
  const unknownPath = path.join(outputDirectory, 'unknown-ledger.json');
  const overlayPath = path.join(outputDirectory, 'model-overlays.json');
  const admissionPath = path.join(outputDirectory, 'prepare-admission.json');
  fs.writeFileSync(datasetPath, datasetText);
  fs.writeFileSync(policyPath, policyText);
  fs.writeFileSync(unknownPath, `${JSON.stringify(projection.unknownLedger, null, 2)}\n`);
  fs.writeFileSync(overlayPath, `${JSON.stringify(projection.modelOverlays, null, 2)}\n`);
  fs.writeFileSync(admissionPath, `${JSON.stringify(admission, null, 2)}\n`);
  process.stdout.write(`PREPARE_DATASET_PATH ${datasetPath}\n`);
  process.stdout.write(`PREPARE_DATASET_SHA256 ${sha256Text(datasetText)}\n`);
  process.stdout.write(`PREPARE_POLICY_PATH ${policyPath}\n`);
  process.stdout.write(`PREPARE_POLICY_SHA256 ${sha256Text(policyText)}\n`);
  process.stdout.write(`PREPARE_UNKNOWN_LEDGER_PATH ${unknownPath}\n`);
  process.stdout.write(`PREPARE_UNKNOWN_LEDGER_SHA256 ${sha256Text(fs.readFileSync(unknownPath, 'utf8'))}\n`);
  process.stdout.write(`PREPARE_MODEL_OVERLAYS_PATH ${overlayPath}\n`);
  process.stdout.write(`PREPARE_MODEL_OVERLAYS_SHA256 ${sha256Text(fs.readFileSync(overlayPath, 'utf8'))}\n`);
  process.stdout.write(`PREPARE_ADMISSION_PATH ${admissionPath}\n`);
  process.stdout.write(`PREPARE_SOURCE_SET_SHA256 ${actualSourceSetSha256()}\n`);
  process.stdout.write(`PREPARE_SOURCE_FACTS_SHA256 ${admission.projection?.sourceFactsSha256 ?? 'none'}\n`);
  process.stdout.write(`PREPARE_MODEL_OVERLAYS_IDENTITY ${admission.projection?.modelOverlaysSha256 ?? 'none'}\n`);
  process.stdout.write(`PREPARE_UNKNOWN_LEDGER_IDENTITY ${admission.projection?.unknownLedgerSha256 ?? 'none'}\n`);
  process.stdout.write(`PREPARE_POLICY_IDENTITY ${admission.projection?.policySha256 ?? 'none'}\n`);
  process.stdout.write(`PREPARE_DATASET_IDENTITY ${admission.projection?.datasetSha256 ?? 'none'}\n`);
  process.stdout.write(`PREPARE_READY ${admission.ready} PRODUCER_INVOCATIONS ${admission.producerInvocations}\n`);
  process.stdout.write(`PREPARE_STRICT_REAL_GATE ${JSON.stringify(admission.strictRealGate)}\n`);
  return 0;
}

/**
 * The claims mode: it writes the exact per-arm claims, the canonical dataset text and
 * the canonical policy text into the native work root and prints their identities.
 *
 * It NEVER signs anything: the root signature is executed by the native controller only.
 * It may prepare the claims of the READ-ONLY prepared real dataset; it never runs it.
 */
function modeClaims(armId: string, fixtureId: string, directory: string, datasetPath: string | null, purpose: string): number {
  const nonce = randomBytes(16).toString('hex');
  let dataset: ShareDataset;
  let datasetKind: 'SYNTHETIC' | 'SYNTHETIC_WITH_REAL_ACTION_FIELDS' | 'RETROSPECTIVE_OBSERVED_ACTIONS';
  let decisionDates: string[];
  if (datasetPath !== null) {
    // The READ-ONLY prepared real scenario. It is prepared, never run.
    dataset = deserializeShareDataset(JSON.parse(fs.readFileSync(datasetPath, 'utf8')));
    datasetKind = dataset.kind;
    decisionDates = dataset.decisionIndices.map((index) => dataset.calendar[index]);
  } else {
    const fixture = buildEveryFixture().find((entry) => entry.spec.fixtureId === fixtureId);
    if (!fixture) {
      process.stdout.write(`CLAIM_FIXTURE_NOT_FOUND ${fixtureId}\n`);
      return 2;
    }
    dataset = fixture.dataset;
    datasetKind = fixture.dataset.kind;
    decisionDates = fixture.dataset.decisionIndices.map((index) => fixture.dataset.calendar[index]);
  }
  const claims: ArmExecutionClaims = {
    schemaVersion: 'leader.retrospective-b.arm-claims.v1',
    stageId: 'LEADER-RETROSPECTIVE-B-20261115',
    attempt: RETROSPECTIVE_B_ATTEMPT,
    armId,
    mode: RETROSPECTIVE_B_MODE,
    kind: datasetKind,
    fixtureId: dataset.fixtureId,
    contractSha256: RETROSPECTIVE_B_BOUND_HASHES.contract,
    inputManifestSha256: RETROSPECTIVE_B_BOUND_HASHES.inputs,
    sourceSetSha256: actualSourceSetSha256(),
    policySha256: retrospectivePolicyIdentitySha256(),
    datasetSha256: shareDatasetIdentitySha256(dataset),
    jobIdentity: runtimeJobIdentity(),
    initialCashFen: 10_000_000,
    feeBpsOneWay: 5,
    firstDecision: decisionDates[0],
    lastDecision: decisionDates[decisionDates.length - 1],
    maxInvocations: 1,
    nonce,
    expiresAt: '2026-11-18T00:00:00.000Z',
    r15OutputManifestSha256: null,
    r15VerificationSha256: null,
    issuedBy: 'Codex',
  };
  fs.mkdirSync(directory, { recursive: true });
  const claimsText = canonicalJson(claims);
  const datasetText = canonicalJson(shareDatasetCanonicalObject(dataset));
  const policyText = fixturePolicyText();
  const claimsPath = path.join(directory, `claims-${purpose}.json`);
  fs.writeFileSync(claimsPath, claimsText);
  fs.writeFileSync(path.join(directory, `dataset-${purpose}.json`), datasetText);
  fs.writeFileSync(path.join(directory, 'policy.json'), policyText);
  process.stdout.write(`CLAIMS_PATH ${claimsPath}\n`);
  process.stdout.write(`CLAIMS_SHA256 ${sha256Text(claimsText)}\n`);
  process.stdout.write(`DATASET_PATH ${path.join(directory, `dataset-${purpose}.json`)}\n`);
  process.stdout.write(`DATASET_SHA256 ${sha256Text(datasetText)}\n`);
  process.stdout.write(`POLICY_PATH ${path.join(directory, 'policy.json')}\n`);
  process.stdout.write(`POLICY_SHA256 ${sha256Text(policyText)}\n`);
  process.stdout.write(`JOB_IDENTITY ${runtimeJobIdentity()}\n`);
  process.stdout.write(`SOURCE_SET_SHA256 ${actualSourceSetSha256()}\n`);
  process.stdout.write(`CLAIMS_JSON ${claimsText}\n`);
  return 0;
}

/**
 * The claims mode of the SECOND arm: it binds the ACTUAL manifest and verification
 * hashes of the sealed R15 package at the fixed protocol path.
 */
function modeC4Claims(armId: string, directory: string, datasetPath: string | null, purpose: string): number {
  if (armId !== ARC1_C4_CONFIG.id) {
    process.stdout.write('CLAIM_ARM_MUST_BE_C4\n');
    return 2;
  }
  const r15Root = armPackageRoot(ARC1_R15_CONFIG.id);
  const manifestPath = path.join(r15Root, 'manifest.json');
  const verificationPath = armVerificationPath(ARC1_R15_CONFIG.id);
  if (!fs.existsSync(manifestPath) || !fs.existsSync(verificationPath)) {
    process.stdout.write(`CLAIM_R15_ARTIFACT_ABSENT ${r15Root}\n`);
    return 2;
  }
  const claims = JSON.parse(fs.readFileSync(path.join(directory, `claims-${purpose}.json`), 'utf8')) as ArmExecutionClaims;
  const bound: ArmExecutionClaims = {
    ...claims,
    r15OutputManifestSha256: sha256Text(fs.readFileSync(manifestPath, 'utf8')),
    r15VerificationSha256: sha256Text(fs.readFileSync(verificationPath, 'utf8')),
  };
  const claimsText = canonicalJson(bound);
  fs.writeFileSync(path.join(directory, `claims-${purpose}.json`), claimsText);
  process.stdout.write(`CLAIMS_PATH ${path.join(directory, `claims-${purpose}.json`)}\n`);
  process.stdout.write(`CLAIMS_SHA256 ${sha256Text(claimsText)}\n`);
  process.stdout.write(`R15_OUTPUT_MANIFEST_SHA256 ${bound.r15OutputManifestSha256}\n`);
  process.stdout.write(`R15_VERIFICATION_SHA256 ${bound.r15VerificationSha256}\n`);
  process.stdout.write(`CLAIMS_JSON ${claimsText}\n`);
  return 0;
}

/**
 * Resolve the dataset that the signed receipt actually authorises.
 *
 * A SYNTHETIC receipt resolves to the synthetic engineering fixture; a receipt of the
 * retrospective scenario resolves to the READ-ONLY prepared dataset. The two kinds never
 * substitute each other.
 */
function resolveDatasetForReceipt(
  receipt: ArmExecutionReceipt,
  datasetPath: string | null,
): { dataset: ReturnType<typeof deserializeShareDataset>; synthetic: boolean } {
  const kind = receipt.claims?.kind;
  if (kind === 'SYNTHETIC' || kind === 'SYNTHETIC_WITH_REAL_ACTION_FIELDS') {
    const fixture = buildEveryFixture().find((entry) => entry.spec.fixtureId === receipt.claims.fixtureId);
    if (!fixture) throw new Error(`RECEIPT_FIXTURE_NOT_FOUND:${receipt.claims.fixtureId}`);
    return { dataset: fixture.dataset as unknown as ReturnType<typeof deserializeShareDataset>, synthetic: true };
  }
  if (datasetPath !== null && fs.existsSync(datasetPath)) {
    return { dataset: deserializeShareDataset(JSON.parse(fs.readFileSync(datasetPath, 'utf8'))), synthetic: false };
  }
  const projection = loadBoundRealShareDataset({
    repoRoot: REPO_ROOT, inputManifestPath: INPUT_MANIFEST, sealedFactRoot: SEALED_FACT_ROOT,
  });
  return { dataset: projection.dataset as unknown as ReturnType<typeof deserializeShareDataset>, synthetic: false };
}

/** The admission of the dataset that the receipt authorises. */
function admissionForDataset(dataset: ReturnType<typeof deserializeShareDataset>, synthetic: boolean) {
  if (synthetic) {
    return admitSyntheticShareFixture({
      dataset,
      configs: [ARC1_R15_CONFIG, ARC1_C4_CONFIG],
      listingEvidence: fixtureListingEvidence(dataset as never),
    });
  }
  return admitRetrospectiveRealProjection({
    repoRoot: REPO_ROOT, inputManifestPath: INPUT_MANIFEST, sealedFactRoot: SEALED_FACT_ROOT,
  });
}

/**
 * The authorised producer of ONE arm.
 *
 * Without a signed per-arm receipt it refuses BEFORE anything is read or consumed and
 * it produces ZERO events. After a successful arm it seals the COMPLETE immutable
 * artifact of that arm at the FIXED protocol path, verifies it independently and
 * publishes the pinned manifest hash and the verification hash for the next arm.
 */
function modeProduce(receiptPath: string | null, armId: string, datasetPath: string | null): number {
  if (receiptPath === null || !fs.existsSync(receiptPath)) {
    process.stdout.write('PRODUCE status=REFUSED reason=EXECUTION_RECEIPT_MISSING consumed=false producerEvents=0\n');
    return 3;
  }
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as ArmExecutionReceipt;
  const nonce = receipt.claims?.nonce ?? '';
  let resolved: { dataset: ReturnType<typeof deserializeShareDataset>; synthetic: boolean };
  try {
    resolved = resolveDatasetForReceipt(receipt, datasetPath);
  } catch (error) {
    process.stdout.write(`PRODUCE status=REFUSED reason=DATASET_RESOLUTION_FAILED:${error instanceof Error ? error.message : String(error)} consumed=false producerEvents=0\n`);
    return 3;
  }
  const dataset = resolved.dataset;
  const decisionDates = dataset.decisionIndices.map((index) => dataset.calendar[index]);
  const context: ExpectedArmContext = {
    armId, kind: dataset.kind, fixtureId: dataset.fixtureId, jobIdentity: runtimeJobIdentity(),
    initialCashFen: 10_000_000, feeBpsOneWay: 5,
    firstDecision: decisionDates[0] ?? '', lastDecision: decisionDates[decisionDates.length - 1] ?? '',
    maxInvocations: 1, nonce, now: new Date().toISOString(),
  };
  const validation = validateArmReceipt(receipt, context);
  if (!validation.ok) {
    process.stdout.write(`PRODUCE status=REFUSED reason=EXECUTION_RECEIPT_INVALID:${validation.reasons.join(',')} consumed=false producerEvents=0\n`);
    return 3;
  }
  const admission = admissionForDataset(dataset, resolved.synthetic);
  const config = armId === ARC1_C4_CONFIG.id ? ARC1_C4_CONFIG : ARC1_R15_CONFIG;
  const outcome = executeAuthorizedArm({
    receiptPath, expected: context, dataset, config,
    decisionIndices: dataset.decisionIndices, admission,
  });
  if (outcome.status !== 'COMPLETED' || outcome.arm === null) {
    process.stdout.write(`PRODUCE status=${outcome.status} reason=${outcome.refusalReason} consumed=${outcome.consumed} producerEvents=${outcome.producerInvocations}\n`);
    if (outcome.failureTerminal !== null) {
      const terminalPath = path.join(WORK_ROOT, 'arms', `${armId}-failure-terminal.json`);
      fs.mkdirSync(path.dirname(terminalPath), { recursive: true });
      fs.writeFileSync(terminalPath, `${JSON.stringify(outcome.failureTerminal, null, 2)}\n`);
      process.stdout.write(`FAILURE_TERMINAL ${terminalPath}\n`);
    }
    return outcome.status === 'REFUSED' ? 3 : 5;
  }
  // ---- seal the immutable artifact of THIS arm ----
  const packageRoot = armPackageRoot(armId);
  const expectations = resolved.synthetic
    ? buildEveryFixture().find((entry) => entry.spec.fixtureId === receipt.claims.fixtureId)?.expectation
    : undefined;
  const written = writeSealedArmPackage({
    packageRoot,
    packageKind: 'ONE_ARM',
    dataset: dataset as never,
    persisted: [toPersistedShareArm(outcome.arm, receipt.claims.fixtureId)],
    jobIdentity: runtimeJobIdentity(),
    receiptSha256: sha256Text(fs.readFileSync(receiptPath, 'utf8')),
    expectations: expectations === undefined ? [] : [expectations],
    producerInvocations: outcome.producerInvocations,
  });
  // ---- verify it INDEPENDENTLY, in this process, against the pinned manifest ----
  const verification: ArmVerificationResult = verifySealedArmPackage({
    packageRoot,
    expectedManifestSha256: written.manifestSha256,
    expectedPackageKind: 'ONE_ARM',
    expectedArmIds: [armId],
    expectedJobIdentity: runtimeJobIdentity(),
    expectedDatasetSha256: shareDatasetIdentitySha256(dataset),
    expectedSourceSetSha256: actualSourceSetSha256(),
    expectedPolicySha256: retrospectivePolicyIdentitySha256(),
  });
  const verificationPath = armVerificationPath(armId);
  fs.writeFileSync(verificationPath, `${JSON.stringify(verification, null, 2)}\n`);
  process.stdout.write(`PRODUCE status=COMPLETED consumed=${outcome.consumed} producerEvents=${outcome.producerInvocations}\n`);
  process.stdout.write(`PACKAGE_ROOT ${packageRoot}\n`);
  process.stdout.write(`MANIFEST_SHA256 ${written.manifestSha256}\n`);
  process.stdout.write(`ROOT_SHA256 ${written.rootSha256}\n`);
  process.stdout.write(`VERIFY_OK ${verification.ok} CHECKS ${verification.checks} FINDINGS ${verification.findings.length}\n`);
  process.stdout.write(`VERIFICATION_PATH ${verificationPath}\n`);
  process.stdout.write(`VERIFICATION_SHA256 ${sha256Text(fs.readFileSync(verificationPath, 'utf8'))}\n`);
  if (!verification.ok) return 5;
  // ---- after the C4 arm the FIXED comparison is written ----
  if (armId === ARC1_C4_CONFIG.id) {
    const r15Root = armPackageRoot(ARC1_R15_CONFIG.id);
    const r15 = readPersistedArmsFromSealedPackage(r15Root, [ARC1_R15_CONFIG.id]);
    const c4 = readPersistedArmsFromSealedPackage(packageRoot, [ARC1_C4_CONFIG.id]);
    const r15Screen = r15.persisted[0].report.screen ?? null;
    const c4Screen = c4.persisted[0].report.screen ?? null;
    const comparison = compareArmScreens(r15Screen as never, c4Screen as never);
    const comparisonRoot = comparisonPackageRoot();
    const dualWritten = writeSealedArmPackage({
      packageRoot: comparisonRoot,
      packageKind: 'DUAL_ARM',
      dataset: dataset as never,
      persisted: [...r15.persisted, ...c4.persisted],
      jobIdentity: runtimeJobIdentity(),
      receiptSha256: null,
      expectations: expectations === undefined ? [] : [expectations],
      producerInvocations: r15.persisted.length + c4.persisted.length,
      comparison,
    });
    process.stdout.write(`COMPARISON_ROOT ${comparisonRoot}\n`);
    process.stdout.write(`COMPARISON_MANIFEST_SHA256 ${dualWritten.manifestSha256}\n`);
    process.stdout.write(`COMPARISON_DECISION ${comparison.decision}\n`);
  }
  return 0;
}

/**
 * The concurrency child (R1 IR07).
 *
 * Two of these run at the same time against the SAME fresh signed synthetic receipt.
 * Exactly one of them consumes the receipt and enters the runner; the other one is
 * refused by the create-only marker. The child never writes a sealed package.
 */
function modeConsumeRace(receiptPath: string | null, armId: string, resultPath: string | null, readyPath: string | null, releasePath: string | null): number {
  if (receiptPath === null || !fs.existsSync(receiptPath)) {
    process.stdout.write('RACE status=REFUSED reason=EXECUTION_RECEIPT_MISSING consumed=false producerEvents=0\n');
    return 3;
  }
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as ArmExecutionReceipt;
  if (receipt.claims?.kind !== 'SYNTHETIC' && receipt.claims?.kind !== 'SYNTHETIC_WITH_REAL_ACTION_FIELDS') {
    process.stdout.write('RACE status=REFUSED reason=RACE_IS_SYNTHETIC_ONLY consumed=false producerEvents=0\n');
    return 3;
  }
  const fixture = buildEveryFixture().find((entry) => entry.spec.fixtureId === receipt.claims.fixtureId);
  if (!fixture) {
    process.stdout.write('RACE status=REFUSED reason=RECEIPT_FIXTURE_NOT_FOUND consumed=false producerEvents=0\n');
    return 3;
  }
  const dataset = fixture.dataset;
  const decisionDates = dataset.decisionIndices.map((index) => dataset.calendar[index]);
  const context: ExpectedArmContext = {
    armId, kind: dataset.kind, fixtureId: dataset.fixtureId, jobIdentity: runtimeJobIdentity(),
    initialCashFen: 10_000_000, feeBpsOneWay: 5,
    firstDecision: decisionDates[0] ?? '', lastDecision: decisionDates[decisionDates.length - 1] ?? '',
    maxInvocations: 1, nonce: receipt.claims.nonce, now: new Date().toISOString(),
  };
  const validation = validateArmReceipt(receipt, context);
  if (!validation.ok) {
    process.stdout.write(`RACE status=REFUSED reason=EXECUTION_RECEIPT_INVALID:${validation.reasons.join(',')} consumed=false producerEvents=0\n`);
    return 3;
  }
  const admission = admitSyntheticShareFixture({
    dataset, configs: [ARC1_R15_CONFIG, ARC1_C4_CONFIG], listingEvidence: fixtureListingEvidence(dataset),
  });
  // Test-only barrier, AFTER synthetic receipt validation and BEFORE consumption.
  // Both independently alive consumers announce readiness before the parent releases them.
  if (readyPath !== null || releasePath !== null) {
    const inWork = (name: string | null): name is string => name !== null
      && path.resolve(name).startsWith(`${WORK_ROOT}/`);
    if (!inWork(readyPath) || !inWork(releasePath)) return 3;
    fs.writeFileSync(readyPath, JSON.stringify({ pid: process.pid, readyAt: Date.now() }), { flag: 'wx' });
    const deadline = Date.now() + 20_000;
    while (!fs.existsSync(releasePath)) {
      if (Date.now() >= deadline) throw new Error('RACE_BARRIER_TIMEOUT');
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
    }
  }
  const runner = (): never => {
    const marker = path.join(WORK_ROOT, 'race-entered', `${process.pid}`);
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, `${Date.now()}\n`, { flag: 'wx' });
    process.stdout.write('RACE_CONSUMED\n');
    if (resultPath !== null) fs.writeFileSync(resultPath, `${process.pid}\n`);
    throw new Error('RACE_RUNNER_COMPLETED');
  };
  const outcome = executeAuthorizedArm({
    receiptPath, expected: context, dataset, config: ARC1_R15_CONFIG,
    decisionIndices: dataset.decisionIndices, admission, runner: runner as never,
  });
  if (outcome.consumed && outcome.producerInvocations === 1) {
    process.stdout.write(`RACE status=ENTERED consumed=true producerEvents=${outcome.producerInvocations}\n`);
    return 0;
  }
  process.stdout.write(`RACE_ALREADY_CONSUMED reason=${outcome.refusalReason}\n`);
  return 4;
}

/**
 * The SYNTHETIC hard-kill child (R1 IR05).
 *
 * It is a TEST-ONLY driver: it refuses any receipt whose kind is not SYNTHETIC, it can
 * never be reached with a real dataset and it never falls back to the real path. After
 * the create-only consumption marker exists it enters a controllable blocking state, so
 * that the native supervisor can terminate the child from the outside and record the
 * frozen failure terminal.
 */
function modeHardkill(receiptPath: string | null, armId: string, blockMs: number): number {
  if (receiptPath === null || !fs.existsSync(receiptPath)) {
    process.stdout.write('HARDKILL status=REFUSED reason=EXECUTION_RECEIPT_MISSING consumed=false producerEvents=0\n');
    return 3;
  }
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as ArmExecutionReceipt;
  if (receipt.claims?.kind !== 'SYNTHETIC' && receipt.claims?.kind !== 'SYNTHETIC_WITH_REAL_ACTION_FIELDS') {
    process.stdout.write('HARDKILL status=REFUSED reason=HARDKILL_IS_SYNTHETIC_ONLY consumed=false producerEvents=0\n');
    return 3;
  }
  let resolved: { dataset: ReturnType<typeof deserializeShareDataset>; synthetic: boolean };
  try {
    resolved = resolveDatasetForReceipt(receipt, null);
  } catch (error) {
    process.stdout.write(`HARDKILL status=REFUSED reason=DATASET_RESOLUTION_FAILED:${error instanceof Error ? error.message : String(error)}\n`);
    return 3;
  }
  if (!resolved.synthetic) {
    process.stdout.write('HARDKILL status=REFUSED reason=HARDKILL_IS_SYNTHETIC_ONLY consumed=false producerEvents=0\n');
    return 3;
  }
  const dataset = resolved.dataset;
  const decisionDates = dataset.decisionIndices.map((index) => dataset.calendar[index]);
  const context: ExpectedArmContext = {
    armId, kind: dataset.kind, fixtureId: dataset.fixtureId, jobIdentity: runtimeJobIdentity(),
    initialCashFen: 10_000_000, feeBpsOneWay: 5,
    firstDecision: decisionDates[0] ?? '', lastDecision: decisionDates[decisionDates.length - 1] ?? '',
    maxInvocations: 1, nonce: receipt.claims.nonce, now: new Date().toISOString(),
  };
  const validation = validateArmReceipt(receipt, context);
  if (!validation.ok) {
    process.stdout.write(`HARDKILL status=REFUSED reason=EXECUTION_RECEIPT_INVALID:${validation.reasons.join(',')} consumed=false producerEvents=0\n`);
    return 3;
  }
  const admission = admissionForDataset(dataset, true);
  // The blocking runner: the marker already exists when it is entered.
  const blockingRunner = (): never => {
    process.stdout.write(`HARDKILL BLOCKING_AFTER_MARKER arm=${armId} blockMs=${blockMs}\n`);
    const shared = new Int32Array(new SharedArrayBuffer(4));
    Atomics.wait(shared, 0, 0, blockMs);
    throw new Error('HARDKILL_BLOCK_EXPIRED');
  };
  const outcome = executeAuthorizedArm({
    receiptPath, expected: context, dataset, config: ARC1_R15_CONFIG,
    decisionIndices: dataset.decisionIndices, admission,
    runner: blockingRunner as never,
  });
  process.stdout.write(`HARDKILL status=${outcome.status} consumed=${outcome.consumed} producerEvents=${outcome.producerInvocations}\n`);
  return outcome.status === 'COMPLETED' ? 0 : 5;
}

function usage(): number {
  process.stdout.write('usage: run.js <unit|fixture|prepare|claims|c4-claims|produce|hardkill|consume-race> [--package DIR] [--out DIR] [--arm ARM] [--fixture ID] [--receipt FILE] [--dataset FILE] [--block-ms MS]\n');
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
    case 'fixture': {
      const packageRoot = option('--package') ?? path.join(WORK_ROOT, 'candidate', 'retrospective-b-c0');
      if (fs.existsSync(packageRoot)) {
        process.stdout.write(`PACKAGE_EXISTS ${packageRoot}\n`);
        return 2;
      }
      return modeFixture(packageRoot);
    }
    case 'prepare':
      return modePrepare(option('--out') ?? path.join(WORK_ROOT, 'prepare', 'retrospective-b'));
    case 'claims':
      return modeClaims(option('--arm') ?? ARC1_R15_CONFIG.id, option('--fixture') ?? 'retrospective-b-minimal-3session', option('--out') ?? path.join(WORK_ROOT, 'claims'), option('--dataset'), option('--purpose') ?? 'default');
    case 'c4-claims':
      return modeC4Claims(option('--arm') ?? ARC1_C4_CONFIG.id, option('--out') ?? path.join(WORK_ROOT, 'claims'), option('--dataset'), option('--purpose') ?? 'c4-link');
    case 'produce':
      return modeProduce(option('--receipt'), option('--arm') ?? ARC1_R15_CONFIG.id, option('--dataset'));
    case 'consume-race':
      return modeConsumeRace(option('--receipt'), option('--arm') ?? ARC1_R15_CONFIG.id, option('--result'), option('--ready'), option('--release'));
    case 'hardkill':
      return modeHardkill(option('--receipt'), option('--arm') ?? ARC1_R15_CONFIG.id, Number(option('--block-ms') ?? '600000'));
    default:
      return usage();
  }
}

if (require.main === module) {
  main().then((code) => { process.exitCode = code; }).catch((error: unknown) => {
    process.stdout.write(`RUN_ERROR ${error instanceof Error ? error.message : String(error)}\n`);
    if (error instanceof Error && error.stack) process.stdout.write(`RUN_STACK ${error.stack}\n`);
    process.exitCode = 5;
  });
}

export { ArmExecutionClaims, ArmExecutionReceipt, serializeShareDataset, expectedArmContext, canonicalSha256 };
