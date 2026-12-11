/**
 * ELG-BTUX-E0 — verify the R1 package.
 *
 * The verifier reads the manifests BACK FROM DISK and the accepted dataset FRESH, rebuilds
 * the whole package from the accepted bytes and compares the complete canonical bytes. It
 * writes the verification report into both scratch roots; the report is identical in both
 * because it carries no absolute path.
 *
 * A failing check fails the whole verification: the script exits with a non-zero code and
 * names the failed checks.
 */

import { resolve } from 'node:path';

import {
  ELG_E0_FILE_NAMES,
  verifyElgE0Package,
  writeCanonicalJson,
} from '../../../src/research/equity-leader-grid-backtest/contract/index.js';
import {
  ELG_ATTEMPT,
  buildPackage,
  digestMap,
  readPackage,
  resolveRunId,
  say,
  scratchRoot,
} from './elg-e0-common.js';

/** Verify the package of the given run id. */
function main(): void {
  const runId = resolveRunId(process.argv[2]);
  if (runId === null) {
    say('usage: elg-e0-verify <runId>');
    process.exitCode = 64;
    return;
  }
  const runRoot = scratchRoot(runId);
  const rootA = resolve(runRoot, 'root-a');
  const rootB = resolve(runRoot, 'root-b');

  const packageA = readPackage(rootA);
  const { built, facts } = buildPackage();

  const report = verifyElgE0Package(packageA, {
    dataset: facts.dataset,
    acceptedInputChecks: facts.acceptedInputChecks,
    expected: built,
    acceptedReplayIdentities: {
      sourceLockHash: facts.arc1.sourceLockHash,
      factUnitIdSetSha256: facts.arc1.factUnitIdSetSha256,
      evidenceDatasetHash: facts.arc1.evidenceDatasetHash,
      replayLockHash: facts.arc1.replayLockHash,
    },
    campaignId: built.packageManifest.campaignId,
    secondRootDigests: digestMap(rootB, [ELG_E0_FILE_NAMES.verification]),
  });

  writeCanonicalJson(resolve(rootA, ELG_E0_FILE_NAMES.verification), report);
  writeCanonicalJson(resolve(rootB, ELG_E0_FILE_NAMES.verification), report);

  for (const check of report.checks) {
    say(`${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  say(`attempt ${ELG_ATTEMPT}`);
  say(`ok ${report.ok}`);
  say(`packageDigest ${report.packageDigest}`);
  if (!report.ok) {
    say(`failed ${report.failedCheckIds.join(',')}`);
    process.exitCode = 3;
  }
}

main();
