/**
 * Share lifecycle V2 — the CLI of the stage.
 *
 * The modes are separate on purpose:
 *
 *   unit             the acceptance matrix S01..S13 of contract 965 §5;
 *   fixture          the four real-field fixtures: admission -> session -> held and
 *                    decision -> persistence -> the independent audit, with the sealed
 *                    package written under the native work root;
 *   real-admission   the READ-ONLY projection of the sealed actual sources of 960. It
 *                    never produces an economic output and it never runs a producer;
 *   real-produce     the authorised producer. Without a signed controller receipt it
 *                    refuses BEFORE anything is consumed.
 *
 * Everything is written under the native work root. The repository is never written to.
 */

import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  ARC1_C4_CONFIG,
  ARC1_R15_CONFIG,
  SHARE_LIFECYCLE_BOUND_HASHES,
  SHARE_LIFECYCLE_ATTEMPT,
  SHARE_LIFECYCLE_SOURCE_FILES,
  canonicalJson,
  canonicalSha256,
  sha256Text,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/contracts.js';
import {
  ControllerClaims,
  ControllerReceipt,
  ExpectedControllerContext,
  actualSourceSetSha256,
  admitRealShareProjection,
  admitQualifiedRealShareDataset,
  deserializeShareDataset,
  loadBoundRealShareDataset,
  admitSyntheticShareFixture,
  executeAuthorizedShareArms,
  runtimeJobIdentity,
  validateControllerReceipt,
  shareDatasetCanonicalObject,
  shareDatasetIdentitySha256,
  sharePolicyIdentitySha256,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/admission.js';
import { runShareArms } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/session.js';
import { auditShareCandidate } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/independent-audit.js';
import {
  SELF_FILES,
  buildAllShareFixtures,
  candidatePayloadFiles,
  expectedFixtureContext,
  fixtureCatalogueText,
  fieldSourceMap,
  fixturePolicySha256,
  fixturePolicyText,
  fixtureListingEvidence,
  selfHashes,
  serializeShareDataset,
  sourceSetSha256,
  toPersistedShareArm,
  writeCandidatePackage,
} from './fixtures.js';
import { runAcceptanceMatrix, summarize } from './tests.js';

const REPO_ROOT = '/repo';
const WORK_ROOT = process.env.FAMS_SHARE_LIFECYCLE_WORK ?? '/work';
const INPUT_MANIFEST = path.join(
  REPO_ROOT,
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/966_SHARE_LIFECYCLE_V2_INPUT_MANIFEST.json',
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
  const fixtures = buildAllShareFixtures();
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
      process.stdout.write(`ADMISSION_REFUSED ${fixture.spec.fixtureId} ${JSON.stringify(admission.gaps.map((gap) => gap.id))}\n`);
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
    summaries.push({
      fixtureId: fixture.spec.fixtureId,
      auditOk: audit.ok,
      auditChecks: audit.checks,
      findings: audit.findings.length,
      arms: run.arms.map((arm) => ({
        armId: arm.armId,
        finalEquityFen: arm.report.finalEquityFen,
        fills: arm.report.fillCount,
        orders: arm.report.orderCount,
        feesFen: arm.report.totalFeesFen,
        realizedPnlFen: arm.report.realizedPnlFen,
        shareTaxFen: arm.report.shareTaxRecognizedFen,
        closureResidualFen: arm.report.profitClosure.closureResidualFen,
        finalHoldings: arm.finalState.holdings.map((holding) => `${holding.symbol}:eco=${holding.economicQty},trad=${holding.tradableQty},pend=${holding.pendingListingQty},basis=${holding.basisFen}`),
        entitlements: arm.finalState.entitlements.map((entitlement) => `${entitlement.actionId}:${entitlement.entitledQty}`),
        shareTaxes: arm.finalState.shareTaxes.map((tax) => `${tax.actionId}:${tax.amountFen}:${tax.state}`),
        fillList: run.arms[0].sessions.flatMap((session) => session.fills.map((fill) => `${fill.date}|${fill.side}|${fill.quantity}|${fill.fillPriceFen}`)),
      })),
    });
    if (!audit.ok) {
      allOk = false;
      for (const finding of audit.findings) {
        process.stdout.write(`AUDIT_FINDING ${finding.severity} ${finding.id} ${finding.detail}\n`);
      }
    }
  }

  const realAdmission = admitRealShareProjection({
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
    catalogue: { fieldSourceMap: fieldSourceMap(), fixtures: catalogue },
    boundHashes: SHARE_LIFECYCLE_BOUND_HASHES,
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

function modeRealAdmission(): number {
  if (!fs.existsSync(INPUT_MANIFEST) || !fs.existsSync(SEALED_FACT_ROOT)) {
    process.stdout.write('REAL_ADMISSION_BLOCKED missing_bound_package\n');
    return 2;
  }
  const result = admitRealShareProjection({
    repoRoot: REPO_ROOT,
    inputManifestPath: INPUT_MANIFEST,
    sealedFactRoot: SEALED_FACT_ROOT,
  });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.stdout.write(`REAL_ADMISSION_READY ${result.ready} REAL_PRODUCER_INVOCATIONS ${result.producerInvocations}\n`);
  return 0;
}

/**
 * The frozen expected context of the authorised producer.
 *
 * The economic budget of this stage is ZERO (activation 974): there is no signed
 * receipt, so the gate refuses before any receipt is read or consumed. The context is
 * built from the frozen inputs, never from the caller.
 */
export function frozenExpectedContext(kind: 'SYNTHETIC' | 'SYNTHETIC_WITH_REAL_ACTION_FIELDS' | 'REAL_PROJECTION', fixtureId: string, nonce: string, maxInvocations: number): ExpectedControllerContext {
  return {
    kind,
    fixtureId,
    jobIdentity: runtimeJobIdentity(),
    arms: [
      { armId: ARC1_R15_CONFIG.id, initialCashFen: 10_000_000 },
      { armId: ARC1_C4_CONFIG.id, initialCashFen: 10_000_000 },
    ],
    feeBpsOneWay: 5,
    firstDecision: '2009-05-18',
    lastDecision: '2009-06-16',
    maxInvocations,
    nonce,
    now: process.env.FAMS_SHARE_LIFECYCLE_NOW ?? new Date().toISOString(),
  };
}

function modeRealProduce(receiptPath: string | null, qualifiedPath: string | null): number {
  // Current absence of authority is an early refusal, not a permanent synthetic/null
  // implementation. With authority present, the same actual projection and shared
  // admission used by the read-only CLI feed the guarded execution boundary.
  if (receiptPath === null || !fs.existsSync(receiptPath)) {
    process.stdout.write('REAL_PRODUCE status=REFUSED reason=EXECUTION_RECEIPT_MISSING consumed=false producerEvents=0\n');
    return 3;
  }
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8')) as ControllerReceipt;
  const earlyContext = frozenExpectedContext('REAL_PROJECTION', 'LEADER-SHARE-LIFECYCLE-V2-FIXED-100-20D', receipt.claims?.nonce ?? '', 2);
  const validation = validateControllerReceipt(receipt, earlyContext);
  if (!validation.ok) {
    process.stdout.write(`REAL_PRODUCE status=REFUSED reason=EXECUTION_RECEIPT_INVALID:${validation.reasons.join(',')} consumed=false producerEvents=0\n`);
    return 3;
  }
  const input = { repoRoot: REPO_ROOT, inputManifestPath: INPUT_MANIFEST, sealedFactRoot: SEALED_FACT_ROOT };
  const projection = loadBoundRealShareDataset(input);
  const dataset = qualifiedPath === null ? projection.dataset : deserializeShareDataset(JSON.parse(fs.readFileSync(qualifiedPath, 'utf8')));
  const admission = qualifiedPath === null ? admitRealShareProjection(input) : admitQualifiedRealShareDataset(dataset, input);
  const context = frozenExpectedContext(
    'REAL_PROJECTION',
    dataset.fixtureId,
    receipt.claims?.nonce ?? '',
    2,
  );
  const outcome = executeAuthorizedShareArms({
    receiptPath: receiptPath ?? '',
    expected: context,
    dataset,
    configs: [ARC1_R15_CONFIG, ARC1_C4_CONFIG],
    decisionIndices: dataset.decisionIndices,
    admission,
  });
  process.stdout.write(`REAL_PRODUCE status=${outcome.status} reason=${outcome.refusalReason} consumed=${outcome.consumed} producerEvents=${outcome.arms.length}\n`);
  return outcome.status === 'COMPLETED' ? 0 : outcome.status === 'REFUSED' ? 3 : 5;
}

/**
 * The claims mode: it writes the exact controller claims, the canonical dataset text and
 * the canonical policy text into the native work root and prints their identities.
 *
 * It never signs anything: the root signature is executed by the native controller.
 */
function modeClaims(): number {
  const nonce = randomBytes(16).toString('hex');
  // The ONE dataset that actually enters the authorised runner.
  const fixtureId = 'share-v2-600089-2009';
  const fixture = buildAllShareFixtures().find((entry) => entry.spec.fixtureId === fixtureId);
  if (!fixture) {
    process.stdout.write(`CLAIM_FIXTURE_NOT_FOUND ${fixtureId}\n`);
    return 2;
  }
  const decisionDates = fixture.dataset.decisionIndices.map((index) => fixture.dataset.calendar[index]);
  const claims: ControllerClaims = {
    schemaVersion: 'leader.share-lifecycle.controller-claims.v1',
    stageId: 'LEADER-SHARE-LIFECYCLE-20261114',
    attempt: SHARE_LIFECYCLE_ATTEMPT,
    kind: fixture.dataset.kind,
    fixtureId: fixture.dataset.fixtureId,
    contractSha256: SHARE_LIFECYCLE_BOUND_HASHES.contract,
    inputManifestSha256: SHARE_LIFECYCLE_BOUND_HASHES.inputs,
    sourceSetSha256: actualSourceSetSha256(),
    policySha256: sharePolicyIdentitySha256(),
    datasetSha256: shareDatasetIdentitySha256(fixture.dataset),
    jobIdentity: runtimeJobIdentity(),
    arms: [
      { armId: ARC1_R15_CONFIG.id, initialCashFen: 10_000_000 },
      { armId: ARC1_C4_CONFIG.id, initialCashFen: 10_000_000 },
    ],
    feeBpsOneWay: 5,
    firstDecision: decisionDates[0],
    lastDecision: decisionDates[decisionDates.length - 1],
    maxInvocations: 2,
    nonce,
    expiresAt: '2026-11-16T00:00:00.000Z',
    issuedBy: 'Codex',
  };
  const directory = path.join(WORK_ROOT, 'claims');
  fs.mkdirSync(directory, { recursive: true });
  const claimsText = canonicalJson(claims);
  const datasetText = canonicalJson(shareDatasetCanonicalObject(fixture.dataset));
  const policyText = fixturePolicyText();
  fs.writeFileSync(path.join(directory, 'claims.json'), claimsText);
  fs.writeFileSync(path.join(directory, 'dataset.json'), datasetText);
  fs.writeFileSync(path.join(directory, 'policy.json'), policyText);
  fs.writeFileSync(path.join(directory, 'catalogue.json'), fixtureCatalogueText());
  process.stdout.write(`CLAIMS_PATH ${path.join(directory, 'claims.json')}\n`);
  process.stdout.write(`DATASET_PATH ${path.join(directory, 'dataset.json')}\n`);
  process.stdout.write(`POLICY_PATH ${path.join(directory, 'policy.json')}\n`);
  process.stdout.write(`CATALOGUE_PATH ${path.join(directory, 'catalogue.json')}\n`);
  process.stdout.write(`CLAIMS_SHA256 ${sha256Text(claimsText)}\n`);
  process.stdout.write(`DATASET_SHA256 ${sha256Text(datasetText)}\n`);
  process.stdout.write(`POLICY_SHA256 ${sha256Text(policyText)}\n`);
  process.stdout.write(`CATALOGUE_SHA256 ${sha256Text(fixtureCatalogueText())}\n`);
  process.stdout.write(`JOB_IDENTITY ${runtimeJobIdentity()}\n`);
  process.stdout.write(`CLAIMS_JSON ${claimsText}\n`);
  return 0;
}

function usage(): number {
  process.stdout.write('usage: run.js <unit|fixture|real-admission|real-produce|claims> [--package DIR] [--receipt FILE]\n');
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
      const packageRoot = option('--package') ?? path.join(WORK_ROOT, 'candidate', 'share-lifecycle-v2-c0');
      if (fs.existsSync(packageRoot)) {
        process.stdout.write(`PACKAGE_EXISTS ${packageRoot}\n`);
        return 2;
      }
      return modeFixture(packageRoot);
    }
    case 'real-admission':
      return modeRealAdmission();
    case 'real-produce':
      return modeRealProduce(option('--receipt'), option('--qualified-data'));
    case 'claims':
      return modeClaims();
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

export { ControllerClaims, ControllerReceipt, serializeShareDataset };
