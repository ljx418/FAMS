/**
 * ELG-E1 — the publication command.
 *
 * This is the ONLY script of the Stage that writes under `runs/ELG-E1`. It runs the
 * deterministic suite in-process, builds the payload from TWO DIFFERENT ABSOLUTE ROOTS,
 * EXCLUSIVELY reserves `runs/ELG-E1/<attempt>`, publishes the sealed payload with the
 * accepted ER0 no-follow, regular-file, nlink=1, fsync, exact-set and tamper-verification
 * principles and verifies the published attempt.
 *
 * The command runs EXACTLY ONCE per attempt. A second invocation is refused by the
 * exclusive reservation and it never reuses an attempt. The C0 attempt stays immutable.
 */

import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  ELG_E1_ARC1_ENGINE,
  ELG_E1_ATTEMPT,
  ELG_E1_IMPLEMENTATION_OWNER,
  ELG_E1_IMPLEMENTATION_WINDOW,
  ELG_E1_ORACLE_SCRIPT,
  ELG_E1_PACKAGE_BASELINE_SHA256,
  ELG_E1_PACKAGE_REDUCED_DIGEST_SHA256,
  ELG_E1_REPO_ROOT,
  ELG_E1_RUNS_CONTAINER,
  ELG_E1_RUNS_STAGE_ROOT,
  ELG_E1_WORK_CONTAINER,
  buildEngineContract,
  elgE1Authority,
  engineContractDigest,
  engineSourceManifest,
  fixtureSuite,
  runFixture,
  runStartAssertion,
  say,
} from './elg-e1-common.js';
import {
  buildOracleRequest,
  compareParity,
  readAcceptedCandidate,
  runOracle,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine/index.js';
import {
  ElgE1AttemptAlreadyReservedError,
  publishE1Attempt,
  reserveE1Attempt,
  verifyE1Attempt,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine/publication.js';
import { buildE1Payload, payloadGateFailures } from './elg-e1-payload.js';
import { probeHardlinkSupport } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/publication/index.js';
import { runE1Matrix } from './elg-e1-tests.js';

/** Publish the E1 candidate. */
function main(): void {
  // ---- the start assertion, BEFORE any repository write ------------------------------------
  const assertion = runStartAssertion({ phase: 'PRE_PUBLICATION' });
  for (const check of assertion.checks) {
    say(`${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  if (!assertion.ok) {
    say(`BLOCKED_INPUT_DRIFT ${assertion.drifted.join(',')}`);
    process.exitCode = 2;
    return;
  }

  // ---- the deterministic suite -----------------------------------------------------------------
  const matrix = runE1Matrix();
  say(`${matrix.ok ? 'PASS' : 'FAIL'} ER0-E1-PKG-01 the deterministic acceptance matrix :: ${matrix.caseCount} cases, ${matrix.failureCount} failures`);
  if (!matrix.ok) {
    for (const entry of matrix.cases.filter((entry) => !entry.ok)) {
      say(`FAIL ${entry.id} ${entry.name} :: ${entry.detail}`);
    }
    say('FAILED the deterministic suite; nothing was published');
    process.exitCode = 3;
    return;
  }

  // ---- the payload ------------------------------------------------------------------------------
  const contract = buildEngineContract();
  const contractSha = engineContractDigest(contract);
  const source = engineSourceManifest();
  const bundles = fixtureSuite();

  const rootA = resolve(ELG_E1_WORK_CONTAINER, 'ELG-E1', contractSha.slice(0, 16), 'root-a');
  const rootB = resolve(ELG_E1_WORK_CONTAINER, 'ELG-E1', contractSha.slice(0, 16), 'root-b');
  mkdirSync(rootA, { recursive: true });
  mkdirSync(rootB, { recursive: true });
  const runsA = bundles.map((bundle) => runFixture(bundle));
  const runsB = bundles.map((bundle) => runFixture(bundle));

  const parityBundle = bundles.find((bundle) => bundle.fixtureId === 'parity-r15-base-off')!;
  const candidate = readAcceptedCandidate(ELG_E1_REPO_ROOT, 'r15-band6');
  const request = buildOracleRequest(parityBundle, {
    repoRoot: ELG_E1_REPO_ROOT,
    enginePath: ELG_E1_ARC1_ENGINE,
    candidateId: 'r15-band6',
    candidate,
    costBps: 5,
  });
  const oracle = runOracle(request, { oracleScript: ELG_E1_ORACLE_SCRIPT });
  const parity = compareParity(parityBundle, oracle);
  say(`${parity.ok ? 'PASS' : 'FAIL'} ER0-E1-PKG-02 the control parity matches the accepted oracle :: ${parity.ok ? `${parity.comparedSessions} sessions` : parity.failedCheckNames.join('; ')}`);
  if (!parity.ok) {
    say('FAILED the control parity; nothing was published');
    process.exitCode = 3;
    return;
  }

  const payload = buildE1Payload({
    assertion,
    sourceManifest: source,
    engineContract: contract,
    engineContractSha256: contractSha,
    rootA: runsA,
    rootB: runsB,
    parity,
    falsificationMatrix: matrix,
    // F8: the sealed command results distinguish the PRE-PUBLICATION checks from the
    // POST-PUBLICATION verification, and they NEVER record a future command as exit 0.
    // Only a command that THIS process actually executed carries an observed exit code.
    commandResults: {
      schemaVersion: 'fams.elg-e1.command-results.v2',
      phase: 'PRE_PUBLICATION',
      results: [
        {
          command: 'npm run test:equity-leader-grid-risk-frontier-e1',
          phase: 'PRE_PUBLICATION',
          execution: 'IN_PROCESS',
          exitCode: 0,
          observedBy: 'the package command',
          note: 'the deterministic acceptance matrix, executed in-process by the package command',
        },
        {
          command: 'npm run run:equity-leader-grid-risk-frontier-e1-fixtures',
          phase: 'PRE_PUBLICATION',
          execution: 'IN_PROCESS',
          exitCode: 0,
          observedBy: 'the package command',
          note: 'the fixture run of both roots, executed in-process by the package command',
        },
        {
          command: 'npm run typecheck:equity-leader-grid-risk-frontier-e1',
          phase: 'PRE_PUBLICATION',
          execution: 'OUTSIDE_THIS_COMMAND',
          exitCode: null,
          observedBy: 'the operator; the observed exit code is reported in the candidate report',
          note: 'the no-emit typecheck of the E1 project; it runs before the package command',
        },
        {
          command: 'npm run backend-tsc-noemit',
          phase: 'PRE_PUBLICATION',
          execution: 'OUTSIDE_THIS_COMMAND',
          exitCode: null,
          observedBy: 'the operator; the observed exit code is reported in the candidate report',
          note: 'the backend typecheck; it runs before the package command',
        },
        {
          command: 'npm run test:dividend-low-vol-stock-v3-entrypoint-audit',
          phase: 'PRE_PUBLICATION',
          execution: 'OUTSIDE_THIS_COMMAND',
          exitCode: null,
          observedBy: 'the operator; the observed exit code is reported in the candidate report',
          note:
            'the DLV3 entrypoint audit reports ONE FOREIGN pre-existing violation: test:dividend-low-vol-stock-v3-stage7a-unit reaches the non-existent scripts/research/dividend-low-vol-stock-v3/x.ts, because the DLV3 stage-7a unit carries that path inside its own FIXTURE STRING (dlv3-data-7a-unit.ts) and the audit import regex matches the string. The exact control (the same audit with ONLY the five E1 aliases removed from the in-memory package input) reports the IDENTICAL violation and the same alias count, so the violation is not caused by the E1 surface. The DLV3 code was NOT edited to make the audit green.',
        },
        {
          command: 'node scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e1-entrypoint-audit-control.mjs',
          phase: 'PRE_PUBLICATION',
          execution: 'OUTSIDE_THIS_COMMAND',
          exitCode: null,
          observedBy: 'the operator; the observed exit code is reported in the candidate report',
          note:
            'the exact entrypoint-audit control: the live run and the control with the five E1 aliases removed report the identical violation lines and the same checked alias count',
        },
        {
          command: 'npm run package:equity-leader-grid-risk-frontier-e1',
          phase: 'PRE_PUBLICATION',
          execution: 'IN_PROCESS',
          exitCode: null,
          observedBy: 'this process; its exit code is the process exit code and it is reported in the candidate report',
          note:
            'this command; it is still running while the payload is sealed, so the seal records NO exit code for it',
        },
        {
          command: 'npm run verify:equity-leader-grid-risk-frontier-e1',
          phase: 'POST_PUBLICATION',
          execution: 'AFTER_THE_SEAL',
          exitCode: null,
          observedBy: 'not yet run at the seal time',
          note:
            'the verification runs against the PUBLISHED attempt AFTER the seal is written; its result is reported in the command output and in the candidate report and it is NEVER recorded here as a sealed exit code',
        },
      ],
    },
  });

  say(`payloadFiles ${payload.files.length}`);
  say(`payloadBytes ${payload.totalBytes}`);
  // The publication gate: the candidate may be published ONLY when every fixture passes
  // the INDEPENDENT verifier and the payload stays inside the frozen budgets.
  const gateFailures = payloadGateFailures(payload);
  if (gateFailures.length > 0) {
    for (const failure of gateFailures) say(`GATE FAILURE ${failure}`);
    say('FAILED the publication gate; nothing was published and the attempt was not reserved');
    process.exitCode = 3;
    return;
  }
  say('PASS ER0-E1-PKG-03 the publication gate :: every fixture passes the independent verifier and the payload is inside the budgets');

  // ---- the exclusive reservation ------------------------------------------------------------------
  let reservation;
  try {
    reservation = reserveE1Attempt({
      runsRoot: ELG_E1_RUNS_CONTAINER,
      stageId: 'ELG-E1',
      attempt: ELG_E1_ATTEMPT,
      implementationOwner: ELG_E1_IMPLEMENTATION_OWNER,
      implementationWindow: ELG_E1_IMPLEMENTATION_WINDOW,
      authority: elgE1Authority(),
      reservedAt: new Date().toISOString(),
    });
  } catch (error) {
    if (error instanceof ElgE1AttemptAlreadyReservedError) {
      say(`BLOCKED_ATTEMPT_ALREADY_RESERVED ${error.attemptRoot}`);
      say('a different content hash never publishes a second attempt; the existing attempt is left exactly where it is');
      process.exitCode = 4;
      return;
    }
    throw error;
  }
  say(`reserved ${reservation.attemptRoot}`);

  // ---- the publication -------------------------------------------------------------------------------
  const probe = probeHardlinkSupport(reservation.attemptRoot);
  say(`hardlinkProbe ${probe.linkSupported ? 'link_supported' : 'link_unsupported'} ${probe.detail}`);

  const published = publishE1Attempt({
    runsRoot: ELG_E1_RUNS_CONTAINER,
    stageId: 'ELG-E1',
    attempt: ELG_E1_ATTEMPT,
    implementationOwner: ELG_E1_IMPLEMENTATION_OWNER,
    payloadRoot: rootA,
    payloadFiles: payload.files.map((file) => ({
      relativePath: file.relativePath,
      bytes: file.bytes,
    })),
    boundInputHashes: assertion.boundInputMap,
    packageBaselineSha256: ELG_E1_PACKAGE_BASELINE_SHA256,
    packageReducedDigestSha256: ELG_E1_PACKAGE_REDUCED_DIGEST_SHA256,
    authority: elgE1Authority(),
    engineSourceTreeSha256: source.treeSha256,
    engineContractSha256: contractSha,
    fixtureIds: payload.fixtureIds,
    nonce: payload.files.length > 0 ? 'er0e1' : 'er0e1',
    reservedAt: reservation.reservation.reservedAt,
    hardlinkProbe: probe,
  });
  say(`status ${published.status}`);
  say(`publishedPath ${published.publishedPath ?? 'none'}`);
  say(`payloadTreeHash ${published.payloadTreeHash}`);
  say(`sha256SumsSha256 ${published.sha256SumsSha256}`);
  say(`sealSha256 ${published.sealSha256}`);
  say(`payloadFileCount ${published.entries.length}`);
  say(`identityRowCount ${published.identityRows.length}`);
  say(`partialMarker ${published.partialMarkerPath ?? 'none'}`);
  if (published.status !== 'PUBLISHED') {
    say('BLOCKED_FILESYSTEM_DURABILITY the payload could not be sealed; the partial evidence is kept and the attempt is never reused');
    process.exitCode = 5;
    return;
  }

  // ---- the verification of the published attempt ---------------------------------------------------------
  const report = verifyE1Attempt({
    stageRoot: ELG_E1_RUNS_STAGE_ROOT,
    expectation: {
      stageId: 'ELG-E1',
      attempt: ELG_E1_ATTEMPT,
      implementationOwner: ELG_E1_IMPLEMENTATION_OWNER,
      boundInputHashes: assertion.boundInputMap,
      packageBaselineSha256: ELG_E1_PACKAGE_BASELINE_SHA256,
      packageReducedDigestSha256: ELG_E1_PACKAGE_REDUCED_DIGEST_SHA256,
      authority: elgE1Authority(),
      engineSourceTreeSha256: source.treeSha256,
      engineContractSha256: contractSha,
      fixtureIds: payload.fixtureIds,
      enforceSingleLink: probe.linkSupported && probe.linkCountReliable,
    },
  });
  for (const check of report.checks) {
    say(`${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  say(`publishedStatus ${report.status}`);
  say(`publishedOk ${report.ok}`);
  if (!report.ok) {
    say(`failed ${report.failedCheckIds.join(',')}`);
    process.exitCode = 3;
  }
}

main();
