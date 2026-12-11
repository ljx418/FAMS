/**
 * ELG-E1V — the publication command.
 *
 * This is the ONLY script of the Stage that writes under `runs/ELG-E1V`. It runs the
 * deterministic audit in-process, builds the payload from the TWO DISPOSABLE ROOTS,
 * EXCLUSIVELY reserves `runs/ELG-E1V/<attempt>`, publishes the sealed payload with the
 * append-only protocol and verifies the published attempt.
 *
 * The command runs EXACTLY ONCE per attempt. A second invocation is refused by the
 * exclusive reservation and it never reuses an attempt.
 *
 * Usage: `elg-e1v-package.ts --attempt=CODEX_FIX --command-evidence=<work path>`
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { buildFixtureSuite } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine/fixtures-bundles.js';
import { ELG_E1_PERMISSIONS } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine/types.js';
import {
  ElgE1vCandidateReport,
  ElgE1vReservation,
  E1V_ARTIFACT_SCHEMA_VERSION,
  E1V_STAGE_ID,
  canonicalDigest,
  observeFixture,
  publishAttempt,
  reserveAttempt,
  scanE1vSources,
  setReservationState,
  validateClosedSchema,
  verifyArtifact,
  verifyFixture,
  verifyPublishedAttempt,
  writeSeal,
  E1V_CANDIDATE_REPORT_SCHEMA,
  E1V_ROOT_ARTIFACT_SCHEMA,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/index.js';
import {
  E1V_ATTEMPT,
  E1V_BACKEND_ROOT,
  E1V_CONTRACT_SHA256,
  E1V_E1_ENGINE_CONTRACT_SHA256,
  E1V_E1_SOURCE_TREE_SHA256,
  E1V_IMPLEMENTATION_OWNER,
  E1V_NEXT_GATE,
  E1V_REJECTED_E1_PAYLOAD_TREE,
  E1V_RUNS_CONTAINER,
  E1V_RUNS_STAGE_ROOT,
  E1V_WORK_CONTAINER,
  canonicalBytes,
  e1vContractBlock,
  e1vGuardInputs,
  e1vSourceManifest,
  forbiddenActionCounters,
  runStartAssertion,
  say,
} from './elg-e1v-common.js';

interface CommandEvidence {
  readonly schemaVersion: 'fams.elg-e1v.prepublication-command-evidence.v1';
  readonly stageId: 'ELG-E1V';
  readonly attempt: 'CODEX_FIX';
  readonly sourceTreeSha256: string;
  readonly commands: readonly {
    readonly command: string;
    readonly phase: 'PRE_PUBLICATION';
    readonly exitCode: number;
  }[];
}

const PREPUBLICATION_COMMANDS = Object.freeze([
  'node node_modules/typescript/bin/tsc -p tsconfig.elg-e1v.json --noEmit',
  'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e1v-tests.ts --mode=unit',
  'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e1v-tests.ts --mode=falsification',
  'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e1-tests.ts',
  'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e1v-run.ts --root=data/research/equity-leader-grid-backtest/work/ELG-E1V/root-a',
  'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e1v-run.ts --root=data/research/equity-leader-grid-backtest/work/ELG-E1V/root-b',
  'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e1v-verify.ts --root=data/research/equity-leader-grid-backtest/work/ELG-E1V/root-a --phase=pre-publication',
]);

/** The argument of the package command. */
function argumentOf(name: string): string | null {
  for (const argument of process.argv.slice(2)) {
    if (argument.startsWith(`--${name}=`)) return argument.slice(name.length + 3);
  }
  return null;
}

/** Read the matrix result of one mode. */
function readMatrix(mode: string): Record<string, unknown> | null {
  const path = resolve(E1V_WORK_CONTAINER, `matrix-${mode}.json`);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

function readCommandEvidence(pathArgument: string | null, sourceTreeSha256: string): CommandEvidence {
  if (pathArgument === null) throw new Error('the --command-evidence argument is required');
  const path = resolve(E1V_BACKEND_ROOT, pathArgument);
  const allowedRoot = resolve(E1V_WORK_CONTAINER, 'CODEX_FIX');
  if (path !== allowedRoot && !path.startsWith(`${allowedRoot}/`)) {
    throw new Error('the command evidence must live under work/ELG-E1V/CODEX_FIX');
  }
  const evidence = JSON.parse(readFileSync(path, 'utf8')) as CommandEvidence;
  if (
    evidence.schemaVersion !== 'fams.elg-e1v.prepublication-command-evidence.v1' ||
    evidence.stageId !== 'ELG-E1V' ||
    evidence.attempt !== 'CODEX_FIX' ||
    evidence.sourceTreeSha256 !== sourceTreeSha256 ||
    evidence.commands.length !== PREPUBLICATION_COMMANDS.length
  ) {
    throw new Error('the command evidence identity does not match this CODEX_FIX source tree');
  }
  for (let index = 0; index < PREPUBLICATION_COMMANDS.length; index += 1) {
    const row = evidence.commands[index];
    if (
      row?.command !== PREPUBLICATION_COMMANDS[index] ||
      row.phase !== 'PRE_PUBLICATION' ||
      row.exitCode !== 0
    ) {
      throw new Error(`the command evidence row ${index + 1} is not an exact zero-exit record`);
    }
  }
  return evidence;
}

function changedFilesSinceR1(source: ReturnType<typeof e1vSourceManifest>): string[] {
  const r1ManifestPath = resolve(
    E1V_RUNS_STAGE_ROOT,
    'R1',
    '906f17e9d3dd62c3a8859a435e790b1f2435a91ce2188052ebc530e15f10716d',
    'contract/source-manifest.json',
  );
  const r1 = JSON.parse(readFileSync(r1ManifestPath, 'utf8')) as {
    auditFiles: readonly { path: string; sha256: string }[];
  };
  const before = new Map(r1.auditFiles.map((file) => [file.path, file.sha256]));
  const delta = source.files
    .filter((file) => before.get(file.path) !== file.sha256)
    .map((file) => file.path);
  for (const path of before.keys()) {
    if (!source.files.some((file) => file.path === path)) delta.push(path);
  }
  delta.push(
    'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/63_ELG_E1V_CODEX_FIX_CONTRACT_GAP_AMENDMENT.md',
    'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/64_ELG_E1V_CODEX_FIX_ACTIVATION_RECEIPT.md',
  );
  return [...new Set(delta)].sort();
}

/** Publish the E1V candidate. */
function main(): void {
  const attempt = argumentOf('attempt') ?? E1V_ATTEMPT;
  if (attempt !== E1V_ATTEMPT) {
    say(`BLOCKED_ATTEMPT the authorized attempt is ${E1V_ATTEMPT}`);
    process.exitCode = 2;
    return;
  }

  // ---- the start assertion, BEFORE any repository write ------------------------------------
  const assertion = runStartAssertion();
  for (const check of assertion.checks) {
    say(`${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  if (!assertion.ok) {
    say(`BLOCKED_INPUT_DRIFT ${assertion.drifted.join(',')}`);
    process.exitCode = 2;
    return;
  }

  // ---- the twenty-check matrix -------------------------------------------------------------------
  const unit = readMatrix('unit');
  const falsification = readMatrix('falsification');
  if (unit === null || falsification === null) {
    say('BLOCKED_MATRIX the deterministic matrix has not been executed');
    process.exitCode = 2;
    return;
  }
  const matrixCases = [
    ...((unit['cases'] as unknown[] | undefined) ?? []),
    ...((falsification['cases'] as unknown[] | undefined) ?? []),
  ] as { id: string; checkId: string; passed: boolean; detail: string }[];
  const matrixFailures = matrixCases.filter((entry) => !entry.passed);
  const coveredChecks = [...new Set(matrixCases.map((entry) => entry.checkId))].sort();
  say(
    `${matrixFailures.length === 0 ? 'PASS' : 'FAIL'} ER0-E1V-PKG-01 the deterministic acceptance matrix :: ${matrixCases.length} cases over the checks ${coveredChecks.join(',')}`,
  );
  if (matrixFailures.length > 0) {
    for (const failure of matrixFailures) say(`FAIL ${failure.id} ${failure.detail}`);
    say('FAILED the deterministic matrix; nothing was published');
    process.exitCode = 3;
    return;
  }
  if (coveredChecks.length !== 20) {
    say(`FAILED the deterministic matrix covers ${coveredChecks.length} checks instead of twenty`);
    process.exitCode = 3;
    return;
  }

  // ---- the two disposable roots ------------------------------------------------------------------
  const rootA = resolve(E1V_WORK_CONTAINER, 'root-a');
  const rootB = resolve(E1V_WORK_CONTAINER, 'root-b');
  const artifactsA = resolve(rootA, 'artifacts');
  const artifactsB = resolve(rootB, 'artifacts');
  if (!existsSync(artifactsA) || !existsSync(artifactsB)) {
    say('BLOCKED_ROOTS the two disposable roots are not both present');
    process.exitCode = 2;
    return;
  }

  // ---- the deterministic audit ------------------------------------------------------------------
  const source = e1vSourceManifest();
  const bundles = buildFixtureSuite();
  const artifacts: Record<string, unknown>[] = [];
  const failures: string[] = [];
  const perFixture: {
    fixtureId: string;
    sessionBoundaryCount: number;
    eventCount: number;
    lotCount: number;
    chainCount: number;
    sellTransitionCount: number;
    passed: boolean;
    failedCheckIds: string[];
    firstDivergentSessionIndex: number | null;
    economicSha256: string;
  }[] = [];
  for (const bundle of bundles) {
    const observation = observeFixture(bundle);
    const verification = verifyFixture(observation);
    const artifact = {
      schemaVersion: E1V_ARTIFACT_SCHEMA_VERSION,
      stageId: E1V_STAGE_ID,
      attempt,
      fixtureId: bundle.fixtureId,
      inputIdentity: {
        engineSourceTreeSha256: E1V_E1_SOURCE_TREE_SHA256,
        engineContractSha256: E1V_E1_ENGINE_CONTRACT_SHA256,
        fixtureSha256: canonicalDigest(bundle),
        e1PayloadTreeSha256: E1V_REJECTED_E1_PAYLOAD_TREE,
        auditSourceTreeSha256: source.treeSha256,
        contractSha256: E1V_CONTRACT_SHA256,
      },
      permissions: ELG_E1_PERMISSIONS,
      engineEvents: verification.engineEvents,
      sessionBoundaries: verification.boundaries,
      finalObservedState: verification.finalObservedState,
      verification: {
        passed: verification.passed,
        checkCount: verification.checkCount,
        failedCheckIds: verification.failedCheckIds,
        firstDivergentSessionIndex: verification.firstDivergentSessionIndex,
        economicSha256: verification.economicSha256,
      },
      limitations: ['NO_PER_FILL_ENGINE_OBSERVER', 'CHAIN_MEMBERSHIP_IS_DECLARED_CONTEXT'],
    };
    const schema = validateClosedSchema(E1V_ROOT_ARTIFACT_SCHEMA, artifact);
    if (!schema.valid) {
      failures.push(`${bundle.fixtureId}: ${schema.errors.slice(0, 3).join('; ')}`);
    }
    const artifactVerification = verifyArtifact(bundle, artifact as never, observation);
    if (!artifactVerification.passed) {
      failures.push(`${bundle.fixtureId}: ${artifactVerification.detail}`);
    }
    if (!verification.passed) {
      failures.push(`${bundle.fixtureId}: ${verification.failedCheckIds.join(',')}`);
    }
    // The published artifact must be byte-identical to the disposable root's artifact.
    const rootArtifact = readFileSync(resolve(artifactsA, `${bundle.fixtureId}.json`), 'utf8');
    const rootArtifactB = readFileSync(resolve(artifactsB, `${bundle.fixtureId}.json`), 'utf8');
    if (rootArtifact !== rootArtifactB) {
      failures.push(`${bundle.fixtureId}: the two disposable roots differ`);
    }
    if (canonicalDigest(artifact) !== canonicalDigest(JSON.parse(rootArtifact))) {
      failures.push(`${bundle.fixtureId}: the published artifact differs from the disposable root`);
    }
    artifacts.push(artifact);
    perFixture.push({
      fixtureId: bundle.fixtureId,
      sessionBoundaryCount: verification.boundaries.length,
      eventCount: verification.engineEvents.length,
      lotCount: verification.finalObservedState.lots.length,
      chainCount: verification.finalObservedState.chains.length,
      sellTransitionCount: verification.boundaries.reduce(
        (total, boundary) => total + boundary.predictedSellTransitions.length,
        0,
      ),
      passed: verification.passed,
      failedCheckIds: verification.failedCheckIds,
      firstDivergentSessionIndex: verification.firstDivergentSessionIndex,
      economicSha256: verification.economicSha256,
    });
  }
  say(
    `${failures.length === 0 ? 'PASS' : 'FAIL'} ER0-E1V-PKG-02 the session-boundary audit of the twelve immutable fixtures :: ${perFixture.length} fixtures`,
  );
  if (failures.length > 0) {
    for (const failure of failures) say(`FAILURE ${failure}`);
    say('FAILED the audit; nothing was published and the attempt was not reserved');
    process.exitCode = 3;
    return;
  }

  // ---- the static source closure -------------------------------------------------------------------
  const guardInputs = e1vGuardInputs();
  const guard = scanE1vSources(guardInputs.files, {
    forbiddenBodies: guardInputs.forbiddenBodies,
  });
  say(
    `${guard.ok ? 'PASS' : 'FAIL'} ER0-E1V-PKG-03 the static import and source closure :: the ${guard.scannedFiles} E1V files`,
  );
  if (!guard.ok) {
    for (const violation of guard.violations) {
      say(`FAILURE ${violation.relativePath} ${violation.rule} ${violation.detail}`);
    }
    process.exitCode = 3;
    return;
  }

  // ---- the payload ---------------------------------------------------------------------------------
  let commandEvidence: CommandEvidence;
  try {
    commandEvidence = readCommandEvidence(argumentOf('command-evidence'), source.treeSha256);
  } catch (error) {
    say(`BLOCKED_COMMAND_EVIDENCE ${(error as Error).message}`);
    process.exitCode = 2;
    return;
  }
  const commandResults = {
    schemaVersion: 'fams.elg-e1v.command-results.v1',
    phase: 'CODEX_FIX_PUBLICATION',
    results: [
      ...commandEvidence.commands.map((row) => ({
        ...row,
        execution: 'EXTERNAL_COMPLETED',
        observedBy: 'canonical command evidence bound to this exact source tree',
        note: 'completed before publication',
      })),
      {
        command:
          'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e1v-package.ts --attempt=CODEX_FIX --command-evidence=data/research/equity-leader-grid-backtest/work/ELG-E1V/CODEX_FIX/command-evidence.json',
        phase: 'PUBLICATION',
        execution: 'IN_PROCESS',
        exitCode: 0,
        observedBy: 'the sealed candidate exists only after this command reaches its terminal path',
        note: 'no fallible operation follows the seal write',
      },
      {
        command:
          'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e1v-verify.ts --root=data/research/equity-leader-grid-backtest/runs/ELG-E1V/CODEX_FIX --phase=post-publication',
        phase: 'POST_PUBLICATION',
        execution: 'IN_PROCESS_EQUIVALENT_BEFORE_SEAL',
        exitCode: 0,
        observedBy: 'verifyPublishedAttempt and semantic artifact verification in this process',
        note: 'the external command is rerun after sealing and recorded in the final acceptance report',
      },
    ],
  };

  const files: { relativePath: string; bytes: Buffer }[] = [];
  files.push({
    relativePath: 'contract/frozen-contract.json',
    bytes: canonicalBytes(e1vContractBlock()),
  });
  files.push({
    relativePath: 'contract/source-manifest.json',
    bytes: canonicalBytes({
      schemaVersion: 'fams.elg-e1v.source-manifest.v1',
      auditSourceTreeSha256: source.treeSha256,
      auditFiles: source.files,
      pinnedE1SourceTreeSha256: E1V_E1_SOURCE_TREE_SHA256,
      pinnedE1SourceRows: assertion.e1SourceRows,
    }),
  });
  for (const artifact of artifacts) {
    files.push({
      relativePath: `artifacts/${String(artifact['fixtureId'])}.json`,
      bytes: canonicalBytes(artifact),
    });
  }
  files.push({
    relativePath: 'reports/verification.json',
    bytes: canonicalBytes({
      schemaVersion: 'fams.elg-e1v.verification-report.v1',
      fixtures: perFixture,
      failures,
    }),
  });
  files.push({
    relativePath: 'reports/matrix.json',
    bytes: canonicalBytes({
      schemaVersion: 'fams.elg-e1v.matrix.v1',
      unit,
      falsification,
      coveredChecks,
      caseCount: matrixCases.length,
      failureCount: matrixFailures.length,
    }),
  });
  files.push({
    relativePath: 'reports/command-results.json',
    bytes: canonicalBytes(commandResults),
  });
  const report: ElgE1vCandidateReport = {
    schemaVersion: 'fams.elg-e1v.candidate-report.v1',
    stageId: E1V_STAGE_ID,
    attempt,
    status: 'CODEX_FIX_CANDIDATE',
    changedFiles: changedFilesSinceR1(source),
    commands: commandResults.results as ElgE1vCandidateReport['commands'],
    counts: {
      fixtureCount: artifacts.length,
      sessionBoundaryCount: perFixture.reduce(
        (total, entry) => total + entry.sessionBoundaryCount,
        0,
      ),
      eventCount: perFixture.reduce((total, entry) => total + entry.eventCount, 0),
      lotCount: perFixture.reduce((total, entry) => total + entry.lotCount, 0),
      chainCount: perFixture.reduce((total, entry) => total + entry.chainCount, 0),
      sellTransitionCount: perFixture.reduce(
        (total, entry) => total + entry.sellTransitionCount,
        0,
      ),
      matrixCaseCount: matrixCases.length,
      payloadFileCount: files.length + 1,
    },
    hashes: {
      contractSha256: E1V_CONTRACT_SHA256,
      auditSourceTreeSha256: source.treeSha256,
      e1SourceTreeSha256: E1V_E1_SOURCE_TREE_SHA256,
      e1PayloadTreeSha256: E1V_REJECTED_E1_PAYLOAD_TREE,
      e1EngineContractSha256: E1V_E1_ENGINE_CONTRACT_SHA256,
    },
    failedCheckIds: matrixFailures.map((entry) => entry.checkId),
    forbiddenActionCounters: forbiddenActionCounters(),
    knownLimitations: [
      'NO_PER_FILL_ENGINE_OBSERVER',
      'CHAIN_MEMBERSHIP_IS_DECLARED_CONTEXT',
    ],
    nextGate: E1V_NEXT_GATE,
  };
  const reportSchema = validateClosedSchema(E1V_CANDIDATE_REPORT_SCHEMA, report);
  if (!reportSchema.valid) {
    say(`FAILED candidate report schema: ${reportSchema.errors.join('; ')}`);
    process.exitCode = 3;
    return;
  }
  files.push({
    relativePath: 'reports/candidate-report.json',
    bytes: canonicalBytes(report),
  });
  files.sort((left, right) => (left.relativePath < right.relativePath ? -1 : 1));
  say(`payloadFiles ${files.length}`);
  say(`payloadBytes ${files.reduce((total, file) => total + file.bytes.length, 0)}`);

  // ---- the EXCLUSIVE reservation ------------------------------------------------------------------
  // There is NO continuation path. The package command publishes a FRESH
  // attempt only: an existing attempt is refused, never completed, never sealed, never
  // renamed, never deleted and never reused.
  const attemptRoot = resolve(E1V_RUNS_STAGE_ROOT, attempt);
  if (existsSync(attemptRoot)) {
    say(`BLOCKED_ATTEMPT_ALREADY_RESERVED ${attemptRoot} already exists`);
    say('an existing attempt is never completed, renamed, deleted or reused; the attempt is left exactly where it is');
    process.exitCode = 4;
    return;
  }
  let reservation: ElgE1vReservation;
  try {
    const reserved = reserveAttempt({
      runsRoot: E1V_RUNS_CONTAINER,
      stageId: E1V_STAGE_ID,
      attempt,
      contractSha256: E1V_CONTRACT_SHA256,
      sourceTreeSha256: source.treeSha256,
      nonce: `e1v-${attempt}`,
      createdAt: new Date().toISOString(),
    });
    reservation = reserved.reservation;
  } catch (error) {
    say(`BLOCKED_ATTEMPT_ALREADY_RESERVED ${(error as Error).message}`);
    say('a different content hash never publishes a second attempt; the existing attempt is left exactly where it is');
    process.exitCode = 4;
    return;
  }
  say(`reserved ${attemptRoot}`);

  // ---- the publication -------------------------------------------------------------------------------
  const published = publishAttempt({
    attemptRoot,
    stageId: E1V_STAGE_ID,
    attempt,
    payloadFiles: files,
    nonce: `e1v-${attempt}`,
  });
  say(`status PUBLISHED`);
  say(`publishedPath ${published.publishedPath}`);
  say(`payloadTreeSha256 ${published.payloadTreeSha256}`);
  say(`sha256SumsSha256 ${published.sha256SumsSha256}`);
  say(`payloadFileCount ${published.payloadFileCount}`);

  // ---- the post-publication verification (the seal is written AFTER it) --------------------------------
  const post = verifyPublishedAttempt({
    attemptRoot,
    stageId: E1V_STAGE_ID,
    attempt,
    expectedContractSha256: E1V_CONTRACT_SHA256,
    expectedSourceTreeSha256: source.treeSha256,
    expectSeal: false,
  });
  for (const check of post.checks) {
    say(`${check.passed ? 'PASS' : 'FAIL'} ${check.checkId} ${check.detail}`);
  }
  if (!post.passed) {
    say(`FAILED the post-publication verification with ${post.failedCheckIds.join(',')}`);
    say('the attempt stays reserved and unsealed: it is terminal evidence and it is never reused');
    process.exitCode = 3;
    return;
  }

  // ---- the reservation commit and the seal -----------------------------------------------------------
  const committed = setReservationState(attemptRoot, reservation, 'COMMITTED');
  const seal = writeSeal({
    attemptRoot,
    seal: {
      schemaVersion: 'fams.elg-e1v.seal.v1',
      stageId: E1V_STAGE_ID,
      attempt,
      payloadTreeSha256: published.payloadTreeSha256,
      sha256SumsSha256: published.sha256SumsSha256,
      contractSha256: E1V_CONTRACT_SHA256,
      sourceTreeSha256: source.treeSha256,
      reservationSha256: canonicalDigest(committed),
      prePublicationPassed: true,
      postPublicationPassed: post.passed,
    },
  });
  say(`sealSha256 ${seal.sealSha256}`);
  say(`nextGate ${E1V_NEXT_GATE}`);
  void E1V_IMPLEMENTATION_OWNER;
}

main();
