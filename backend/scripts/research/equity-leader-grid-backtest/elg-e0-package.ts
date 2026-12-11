/**
 * ELG-BTUX-E0 — package the R1 candidate.
 *
 * The packaging step runs the whole chain in one place: the build into two independent
 * scratch roots, the verification of both roots against a rebuild from the accepted bytes,
 * and the two machine-readable evidence files (the dual-root comparison and the acceptance
 * matrix).
 *
 * It writes nothing outside the scratch root.
 */

import { rmSync } from 'node:fs';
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
  say,
  scratchRoot,
  writePackage,
} from './elg-e0-common.js';

/** The dual-root comparison and the acceptance matrix. */
function main(): void {
  const { built, facts } = buildPackage();
  const runRoot = scratchRoot(built.runId);
  const rootA = resolve(runRoot, 'root-a');
  const rootB = resolve(runRoot, 'root-b');

  rmSync(resolve(rootA, ELG_E0_FILE_NAMES.verification), { force: true });
  rmSync(resolve(rootB, ELG_E0_FILE_NAMES.verification), { force: true });
  writePackage(rootA, built);
  writePackage(rootB, built);

  const digestsA = digestMap(rootA, [ELG_E0_FILE_NAMES.verification]);
  const digestsB = digestMap(rootB, [ELG_E0_FILE_NAMES.verification]);
  const pathsA = Object.keys(digestsA).sort();
  const pathsB = Object.keys(digestsB).sort();
  const differing = pathsA.filter((path) => digestsB[path] !== digestsA[path]);
  const onlyA = pathsA.filter((path) => !(path in digestsB));
  const onlyB = pathsB.filter((path) => !(path in digestsA));

  const dualRoot = {
    schemaVersion: built.packageManifest.schemaVersion,
    strategyId: built.packageManifest.strategyId,
    campaignId: built.packageManifest.campaignId,
    attempt: ELG_ATTEMPT,
    runId: built.runId,
    rootA: 'root-a',
    rootB: 'root-b',
    fileCount: pathsA.length,
    identical: differing.length === 0 && onlyA.length === 0 && onlyB.length === 0,
    differingFiles: differing,
    onlyInRootA: onlyA,
    onlyInRootB: onlyB,
    files: pathsA.map((path) => ({ path, sha256: digestsA[path]! })),
    statement:
      'the two roots are independent absolute directories; the same accepted bytes produced the same file digests in both',
  };
  writeCanonicalJson(resolve(runRoot, 'dual-root.json'), dualRoot);

  const packageA = readPackage(rootA);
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
    secondRootDigests: digestsB,
  });
  writeCanonicalJson(resolve(rootA, ELG_E0_FILE_NAMES.verification), report);
  writeCanonicalJson(resolve(rootB, ELG_E0_FILE_NAMES.verification), report);

  const acceptanceMatrix = {
    schemaVersion: built.packageManifest.schemaVersion,
    strategyId: built.packageManifest.strategyId,
    campaignId: built.packageManifest.campaignId,
    attempt: ELG_ATTEMPT,
    runId: built.runId,
    checks: report.checks.map((check) => ({ checkId: check.checkId, name: check.name, ok: check.ok, detail: check.detail })),
    failedCheckIds: report.failedCheckIds,
    ok: report.ok,
    packageDigest: report.packageDigest,
    blockers: built.coverage.blockers.map((blocker) => ({
      blockerId: blocker.blockerId,
      status: blocker.status,
      axis: blocker.axis,
      reason: blocker.reason,
      consequence: blocker.consequence,
    })),
    provenanceBlockers: built.provenance.blockers.map((blocker) => ({
      blockerId: blocker.blockerId,
      status: blocker.status,
      dimension: blocker.dimension,
      reason: blocker.reason,
      consequence: blocker.consequence,
    })),
    dualRootIdentical: dualRoot.identical,
    counts: {
      arms: built.arms.armCount,
      calendarSessions: built.denominators.calendar.sessionCount,
      symbols: built.denominators.symbols.symbolCount,
      groups: built.denominators.symbols.groupCount,
      factUnits: built.denominators.factUnits.factUnitCount,
      unknownFactUnits: built.denominators.factUnits.unknownFactUnitCount,
      monthlyDecisionDates: built.denominators.decisionDateDenominator.monthlyDecisionDates.length,
      rawSeries: built.coverage.raw.seriesCount,
      qfqSeries: built.coverage.qfq.seriesCount,
      priceRows: built.coverage.tradeStatus.rowCount,
      companyActionIntervals: built.coverage.companyActions.intervalCount,
      companyActionEvents: built.coverage.companyActions.eventCount,
      missingUnitClasses: built.denominators.missingUnitClasses.length,
      provenanceRows: built.provenance.rows.length,
      provenanceResolvedRows: built.provenance.resolvedRowCount,
      provenanceBlockedRows: built.provenance.blockedRowCount,
      acquisitionRequests: built.provenance.requestLevel.entryCount,
      acquisitionRawPayloads: built.provenance.requestLevel.rawEvidenceRecomputedCount,
      datasetMembers: built.allowlist.fileCount,
      blockers: built.coverage.blockers.length + built.coverage.provenanceBlockers.length,
    },
  };
  writeCanonicalJson(resolve(runRoot, 'acceptance-matrix.json'), acceptanceMatrix);

  say(`attempt ${ELG_ATTEMPT}`);
  say(`runId ${built.runId}`);
  say(`rootA ${rootA}`);
  say(`rootB ${rootB}`);
  say(`dualRootIdentical ${dualRoot.identical}`);
  say(`verificationOk ${report.ok}`);
  if (report.failedCheckIds.length > 0) say(`failed ${report.failedCheckIds.join(',')}`);
  say(`packageDigest ${report.packageDigest}`);
  for (const check of report.checks) {
    say(`  ${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  if (!report.ok || !dualRoot.identical) process.exitCode = 3;
}

main();
