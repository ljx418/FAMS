/**
 * ELG-E1V — the audit runner.
 *
 * The runner observes every immutable fixture session by session, replays the lot ledger
 * INDEPENDENTLY and writes the per-fixture root artifacts and the run summary into a
 * DISPOSABLE root. It writes NOTHING under `runs/ELG-E1V`.
 *
 * Usage: `elg-e1v-run.ts --root=<relative-or-absolute-disposable-root>`
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { buildFixtureSuite } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine/fixtures-bundles.js';
import {
  E1V_ARTIFACT_SCHEMA_VERSION,
  E1V_PERMISSIONS,
  E1V_STAGE_ID,
  ElgE1vRootArtifact,
  canonicalDigest,
  observeFixture,
  validateClosedSchema,
  verifyFixture,
  E1V_ROOT_ARTIFACT_SCHEMA,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/audit-v2/index.js';
import {
  E1V_ATTEMPT,
  E1V_CONTRACT_SHA256,
  E1V_E1_ENGINE_CONTRACT_SHA256,
  E1V_E1_SOURCE_TREE_SHA256,
  E1V_REJECTED_E1_PAYLOAD_TREE,
  canonicalBytes,
  e1vSourceManifest,
  runStartAssertion,
  say,
} from './elg-e1v-common.js';

/** The argument of the runner. */
function argumentOf(name: string): string | null {
  for (const argument of process.argv.slice(2)) {
    if (argument.startsWith(`--${name}=`)) return argument.slice(name.length + 3);
  }
  return null;
}

/** Build the root artifact of one fixture. */
function buildArtifact(
  fixtureId: string,
  verification: ReturnType<typeof verifyFixture>,
  fixtureSha256: string,
  auditSourceTreeSha256: string,
): ElgE1vRootArtifact {
  return {
    schemaVersion: E1V_ARTIFACT_SCHEMA_VERSION,
    stageId: E1V_STAGE_ID,
    attempt: E1V_ATTEMPT,
    fixtureId,
    inputIdentity: {
      engineSourceTreeSha256: E1V_E1_SOURCE_TREE_SHA256,
      engineContractSha256: E1V_E1_ENGINE_CONTRACT_SHA256,
      fixtureSha256,
      e1PayloadTreeSha256: E1V_REJECTED_E1_PAYLOAD_TREE,
      auditSourceTreeSha256,
      contractSha256: E1V_CONTRACT_SHA256,
    },
    permissions: E1V_PERMISSIONS,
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
    limitations: [
      'NO_PER_FILL_ENGINE_OBSERVER',
      'CHAIN_MEMBERSHIP_IS_DECLARED_CONTEXT',
    ],
  };
}

/** Run the audit over the whole immutable fixture suite. */
function main(): void {
  const rootArgument = argumentOf('root');
  if (rootArgument === null) {
    say('BLOCKED_ARGUMENTS the runner needs --root=<disposable-root>');
    process.exitCode = 2;
    return;
  }
  const assertion = runStartAssertion();
  for (const check of assertion.checks) {
    say(`${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  if (!assertion.ok) {
    say(`BLOCKED_INPUT_DRIFT ${assertion.drifted.join(',')}`);
    process.exitCode = 2;
    return;
  }
  const root = resolve(rootArgument);
  const artifactsRoot = resolve(root, 'artifacts');
  mkdirSync(artifactsRoot, { recursive: true });
  const source = e1vSourceManifest();
  const bundles = buildFixtureSuite();
  const artifacts: ElgE1vRootArtifact[] = [];
  const failures: string[] = [];
  for (const bundle of bundles) {
    const observation = observeFixture(bundle);
    const verification = verifyFixture(observation);
    const artifact = buildArtifact(
      bundle.fixtureId,
      verification,
      canonicalDigest(bundle),
      source.treeSha256,
    );
    const schema = validateClosedSchema(E1V_ROOT_ARTIFACT_SCHEMA, artifact);
    if (!schema.valid) {
      failures.push(`${bundle.fixtureId}: ${schema.errors.slice(0, 3).join('; ')}`);
    }
    if (!verification.passed) {
      failures.push(
        `${bundle.fixtureId}: the failed checks are ${verification.failedCheckIds.join(',')}`,
      );
    }
    writeFileSync(
      resolve(artifactsRoot, `${bundle.fixtureId}.json`),
      canonicalBytes(artifact),
    );
    artifacts.push(artifact);
    say(
      `${verification.passed ? 'PASS' : 'FAIL'} E1V-RUN-${bundle.fixtureId} the session-boundary replay :: ${
        verification.passed
          ? `${verification.boundaries.length} boundaries, the economic hash ${verification.economicSha256.slice(0, 16)}`
          : `the first divergent session is ${String(verification.firstDivergentSessionIndex)} and the failed checks are ${verification.failedCheckIds.join(',')}`
      }`,
    );
  }
  const summary = {
    schemaVersion: 'fams.elg-e1v.run-summary.v1',
    attempt: E1V_ATTEMPT,
    fixtureCount: artifacts.length,
    fixtures: artifacts.map((artifact) => ({
      fixtureId: artifact.fixtureId,
      sessionBoundaryCount: artifact.sessionBoundaries.length,
      eventCount: artifact.engineEvents.length,
      lotCount: artifact.finalObservedState.lots.length,
      chainCount: artifact.finalObservedState.chains.length,
      sellTransitionCount: artifact.sessionBoundaries.reduce(
        (total, boundary) => total + boundary.predictedSellTransitions.length,
        0,
      ),
      passed: artifact.verification.passed,
      failedCheckIds: artifact.verification.failedCheckIds,
      firstDivergentSessionIndex: artifact.verification.firstDivergentSessionIndex,
      economicSha256: artifact.verification.economicSha256,
      totalFillRealizedPnlFen: artifact.finalObservedState.totalFillRealizedPnlFen,
      totalLotRealizedPnlFen: artifact.finalObservedState.totalLotRealizedPnlFen,
    })),
    auditSourceTreeSha256: source.treeSha256,
    e1SourceTreeSha256: assertion.e1SourceTreeSha256,
    failures,
  };
  writeFileSync(resolve(root, 'run-summary.json'), canonicalBytes(summary));
  say(`root ${root}`);
  say(`artifacts ${artifacts.length}`);
  say(`auditSourceTreeSha256 ${source.treeSha256}`);
  say(`failures ${failures.length}`);
  if (failures.length > 0) {
    for (const failure of failures) say(`FAILURE ${failure}`);
    process.exitCode = 3;
  }
}

main();
