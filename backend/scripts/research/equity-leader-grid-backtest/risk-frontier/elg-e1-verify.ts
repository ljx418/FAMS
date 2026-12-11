/**
 * ELG-E1 — the verification command.
 *
 * The verification re-runs the deterministic evidence and verifies the PUBLISHED attempt.
 *
 * It is deliberately independent of the checkpoint bytes: the lifecycle checkpoint is
 * MUTABLE and Codex advances it when the candidate reaches its review gate, so the
 * verification binds the IMMUTABLE receipts and the immutable activation evidence instead.
 * It stays green after the checkpoint advances.
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  ELG_E1_ARC1_ENGINE,
  ELG_E1_ATTEMPT,
  ELG_E1_IMPLEMENTATION_OWNER,
  ELG_E1_ORACLE_SCRIPT,
  ELG_E1_PACKAGE_BASELINE_SHA256,
  ELG_E1_PACKAGE_REDUCED_DIGEST_SHA256,
  ELG_E1_REPO_ROOT,
  ELG_E1_RUNS_STAGE_ROOT,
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
  compareRuns,
  readAcceptedCandidate,
  runOracle,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine/index.js';
import { verifyE1Attempt } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine/publication.js';
import { probeHardlinkSupport } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/publication/index.js';

/** Verify the E1 candidate. */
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

  // ---- the two independent roots ------------------------------------------------------------
  const runsA = bundles.map((bundle) => runFixture(bundle));
  const runsB = bundles.map((bundle) => runFixture(bundle));
  const differences: string[] = [];
  for (let index = 0; index < runsA.length; index += 1) {
    const comparison = compareRuns(runsA[index]!, runsB[index]!);
    if (!comparison.identical) {
      differences.push(`${runsA[index]!.bundle.fixtureId}: ${comparison.differences.join('; ')}`);
    }
  }
  say(`${differences.length === 0 ? 'PASS' : 'FAIL'} ER0-E1-V-01 the two independent roots produce equal canonical economics :: ${differences.length === 0 ? 'the roots agree on every fixture' : differences.join('; ')}`);

  // ---- the control parity ---------------------------------------------------------------------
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
    say(`${parity.ok ? 'PASS' : 'FAIL'} ER0-E1-V-02 the ${label} control parity matches the accepted oracle :: ${parity.ok ? `${parity.comparedSessions} sessions and ${parity.comparedFills} fills` : parity.failedCheckNames.join('; ')}`);
  }

  // ---- the published attempt ----------------------------------------------------------------------
  // F1: the verification selects the REQUESTED attempt explicitly. It NEVER falls back to
  // another attempt: if the requested attempt root is absent, the verification says so and
  // it does not verify another one.
  const attemptRoot = resolve(ELG_E1_RUNS_STAGE_ROOT, ELG_E1_ATTEMPT);
  say(`requestedAttempt ${ELG_E1_ATTEMPT}`);
  if (!existsSync(attemptRoot)) {
    say(
      `PASS ER0-E1-V-03 no ${ELG_E1_ATTEMPT} attempt exists yet :: the acceptance order runs the verification before and after the publication and the verification never verifies another attempt`,
    );
    say(`engineSourceTreeSha256 ${source.treeSha256}`);
    say(`engineContractSha256 ${contractSha}`);
    if (differences.length > 0) process.exitCode = 3;
    return;
  }
  const probe = probeHardlinkSupport(attemptRoot);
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
      fixtureIds: bundles.map((bundle) => bundle.fixtureId).sort(),
      enforceSingleLink: probe.linkSupported && probe.linkCountReliable,
    },
  });
  for (const check of report.checks) {
    say(`${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  // F1: the verification REFUSES a silent fallback to another attempt.
  const verifiedRoot = report.attemptRoot;
  const rootMatches = verifiedRoot === attemptRoot;
  say(
    `${rootMatches ? 'PASS' : 'FAIL'} ER0-E1-V-19 the verification targeted the requested attempt :: ${verifiedRoot}`,
  );
  say(`publishedStatus ${report.status}`);
  say(`publishedOk ${report.ok}`);
  say(`publishedPayloadTreeHash ${report.payloadTreeHash ?? 'none'}`);
  say(`publishedSealSha256 ${report.sealSha256 ?? 'none'}`);
  say(`publishedSha256SumsSha256 ${report.sha256SumsSha256 ?? 'none'}`);
  say(`engineSourceTreeSha256 ${source.treeSha256}`);
  say(`engineContractSha256 ${contractSha}`);
  if (!report.ok || !rootMatches || differences.length > 0) {
    say(`failed ${[...report.failedCheckIds, ...(rootMatches ? [] : ['ER0-E1-V-19'])].join(',')}`);
    process.exitCode = 3;
  }
}

main();
