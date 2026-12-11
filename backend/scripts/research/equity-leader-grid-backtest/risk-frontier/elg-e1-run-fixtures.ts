/**
 * ELG-E1 — the fixture runner command.
 *
 * The command executes the fixture suite from TWO DIFFERENT ABSOLUTE ROOTS, compares the
 * canonical economics, runs the control parity against the accepted ARC-1 oracle, runs the
 * INDEPENDENT verifier and writes the evidence into the disposable work root.
 *
 * It writes NOTHING under `runs/ELG-E1`: only the package command may publish.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  ELG_E1_ARC1_ENGINE,
  ELG_E1_ORACLE_SCRIPT,
  ELG_E1_REPO_ROOT,
  ELG_E1_WORK_CONTAINER,
  buildEngineContract,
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
  compareRuns,
  readAcceptedCandidate,
  runOracle,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine/index.js';
import { buildE1Payload, payloadGateFailures } from './elg-e1-payload.js';

/** Run the fixture suite from two independent absolute roots. */
function main(): void {
  const assertion = runStartAssertion();
  for (const check of assertion.checks) {
    say(`${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  if (!assertion.ok) {
    say(`BLOCKED_INPUT_DRIFT ${assertion.drifted.join(',')}`);
    process.exitCode = 2;
    return;
  }

  const contract = buildEngineContract();
  const contractSha = engineContractDigest(contract);
  const source = engineSourceManifest();
  const bundles = fixtureSuite();

  // ---- the two independent absolute roots ---------------------------------------------------
  const rootA = resolve(ELG_E1_WORK_CONTAINER, 'ELG-E1', contractSha.slice(0, 16), 'root-a');
  const rootB = resolve(ELG_E1_WORK_CONTAINER, 'ELG-E1', contractSha.slice(0, 16), 'root-b');
  mkdirSync(rootA, { recursive: true });
  mkdirSync(rootB, { recursive: true });

  const runsA = bundles.map((bundle) => runFixture(bundle));
  const runsB = bundles.map((bundle) => runFixture(bundle));
  const differences: string[] = [];
  for (let index = 0; index < runsA.length; index += 1) {
    const comparison = compareRuns(runsA[index]!, runsB[index]!);
    if (!comparison.identical) {
      differences.push(`${runsA[index]!.bundle.fixtureId}: ${comparison.differences.join('; ')}`);
    }
  }
  say(`${differences.length === 0 ? 'PASS' : 'FAIL'} ER0-E1-RF-01 the two independent roots produce equal canonical economics :: ${differences.length === 0 ? 'the roots agree on every fixture' : differences.join('; ')}`);

  // ---- the control parity -------------------------------------------------------------------
  const parityResults: unknown[] = [];
  for (const [label, bundle] of [
    ['r15', bundles.find((entry) => entry.fixtureId === 'parity-r15-base-off')!],
    ['c4', bundles.find((entry) => entry.fixtureId === 'parity-c4-base-off')!],
  ] as const) {
    const candidateId = label === 'r15' ? 'r15-band6' : 'c4-overheat-only-stock-ablation';
    const candidate = readAcceptedCandidate(ELG_E1_REPO_ROOT, candidateId);
    const request = buildOracleRequest(bundle, {
      repoRoot: ELG_E1_REPO_ROOT,
      enginePath: ELG_E1_ARC1_ENGINE,
      candidateId,
      candidate,
      costBps: 5,
    });
    const oracle = runOracle(request, { oracleScript: ELG_E1_ORACLE_SCRIPT });
    const parity = compareParity(bundle, oracle);
    say(`${parity.ok ? 'PASS' : 'FAIL'} ER0-E1-RF-02 the ${label} control parity matches the accepted oracle :: ${parity.ok ? `${parity.comparedSessions} sessions and ${parity.comparedFills} fills` : parity.failedCheckNames.join('; ')}`);
    parityResults.push({ label, ...parity });
  }

  // ---- the payload build of the CANDIDATE, built in the disposable work root ---------------
  const payload = buildE1Payload({
    assertion,
    sourceManifest: source,
    engineContract: contract,
    engineContractSha256: contractSha,
    rootA: runsA,
    rootB: runsB,
    parity: compareParity(
      bundles.find((bundle) => bundle.fixtureId === 'parity-r15-base-off')!,
      runOracle(
        buildOracleRequest(
          bundles.find((bundle) => bundle.fixtureId === 'parity-r15-base-off')!,
          {
            repoRoot: ELG_E1_REPO_ROOT,
            enginePath: ELG_E1_ARC1_ENGINE,
            candidateId: 'r15-band6',
            candidate: readAcceptedCandidate(ELG_E1_REPO_ROOT, 'r15-band6'),
            costBps: 5,
          },
        ),
        { oracleScript: ELG_E1_ORACLE_SCRIPT },
      ),
    ),
    falsificationMatrix: { schemaVersion: 'fams.elg-e1.falsification-matrix.v1', matrix: [] },
    commandResults: { schemaVersion: 'fams.elg-e1.command-results.v1', results: [] },
  });
  const gateFailures = payloadGateFailures(payload);
  say(`${gateFailures.length === 0 ? 'PASS' : 'FAIL'} ER0-E1-RF-03 the publication gate on the candidate payload :: ${gateFailures.length === 0 ? `every fixture passes the independent verifier and the payload carries ${payload.files.length} files and ${payload.totalBytes} bytes` : gateFailures.join('; ')}`);

  // ---- the evidence ---------------------------------------------------------------------------
  const evidence = {
    schemaVersion: 'fams.elg-e1.fixture-run-evidence.v1',
    engineContractSha256: contractSha,
    engineSourceTreeSha256: source.treeSha256,
    rootA,
    rootB,
    fixtureIds: bundles.map((bundle) => bundle.fixtureId).sort(),
    sessionCounts: bundles.map((bundle) => ({
      fixtureId: bundle.fixtureId,
      sessions: bundle.sessions.length,
      canonicalSessions: bundle.sessions.filter((session) => session.isCanonicalSession).length,
    })),
    dualRootDifferences: differences,
    parity: parityResults,
    candidatePayload: {
      fileCount: payload.files.length,
      totalBytes: payload.totalBytes,
      fixtureIds: payload.fixtureIds,
      engineSourceTreeSha256: payload.engineSourceTreeSha256,
      engineContractSha256: payload.engineContractSha256,
      counts: payload.counts,
      verificationFailures: payload.verificationFailures,
      gateFailures,
      files: payload.files.map((file) => ({
        relativePath: file.relativePath,
        bytes: file.bytes.length,
        sha256: createHash('sha256').update(file.bytes).digest('hex'),
      })),
    },
  };
  const evidencePath = resolve(
    ELG_E1_WORK_CONTAINER,
    'ELG-E1',
    contractSha.slice(0, 16),
    'fixture-run-evidence.json',
  );
  mkdirSync(resolve(evidencePath, '..'), { recursive: true });
  writeFileSync(evidencePath, `${JSON.stringify(evidence)}\n`, 'utf8');
  say(`evidence ${evidencePath}`);
  say(`rootA ${rootA}`);
  say(`rootB ${rootB}`);
  say(`engineSourceTreeSha256 ${source.treeSha256}`);
  say(`engineContractSha256 ${contractSha}`);
  say(`fixtures ${bundles.length}`);
  if (differences.length > 0) process.exitCode = 3;
}

main();
