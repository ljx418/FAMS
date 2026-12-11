/**
 * ELG-BTUX-E0 — the deterministic verifier.
 *
 * The verifier reads the manifests BACK FROM DISK and the accepted dataset FRESH, and it
 * compares the two. It never trusts a self-reported digest and it never trusts a
 * self-reported count.
 *
 * R1 (finding F2): the verifier REBUILDS the whole package from the accepted bytes and
 * compares the COMPLETE canonical bytes of every manifest, every schema and the package
 * manifest. A mutation applied identically to both roots therefore fails, because the
 * rebuild comes from the accepted inputs and not from the roots.
 *
 * R1 (finding F1): the accepted dataset is bound as the exact 208-file set, with the
 * aggregate hash recomputed from the observed bytes and the manifest bound to the accepted
 * replay identities.
 *
 * R1 (finding F7): every digest that appears in a manifest must be an accepted byte. A
 * renamed foreign artifact keeps its own digest, and that digest is not accepted.
 */

import { canonicalDigest } from './canonical.js';
import { ELG_E0_FORBIDDEN_RESULT_KEYS, ELG_E0_SCHEMA_VERSION, ELG_E0_STRATEGY_ID } from './canonical.js';
import {
  ElgArmDefinition,
  ElgArmManifest,
  ELG_CONTROL_CANDIDATE_IDS,
  ELG_D3_GRID,
  ELG_D4_GRID,
  ELG_FROZEN_ARM_IDS,
  gridMutationIsIsolated,
} from './arms.js';
import { ElgCoverageManifest } from './coverage.js';
import { ElgDatasetFacts } from './dataset.js';
import { ElgDenominators, currentListBackfillRefused, deriveMonthlyDecisionDates } from './denominators.js';
import { ElgExecutionContract, ELG_GRID_LEVELS, ELG_ORDER_CHAIN_TRANSITIONS } from './execution.js';
import { ElgFrozenSchema, ELG_E0_PERMISSION_KEYS, validateResponseEnvelope } from './schemas.js';
import { ElgProvenanceManifest, ELG_PROVENANCE_DIMENSIONS } from './provenance.js';
import { ElgE0BuiltPackage, ElgE0PackageManifest } from './package.js';
import { findForeignDigests, isExcludedSource } from './identity.js';
import { validateAgainstSchema } from './json-schema.js';

/** The manifests of one E0 package, as they were read back from disk. */
export interface ElgE0Package {
  readonly arms: ElgArmManifest;
  readonly denominators: ElgDenominators;
  readonly coverage: ElgCoverageManifest;
  readonly execution: ElgExecutionContract;
  readonly provenance: ElgProvenanceManifest;
  readonly schemas: readonly ElgFrozenSchema[];
  readonly packageManifest: ElgE0PackageManifest;
  /** the digest of every file of the package, relative path to digest */
  readonly fileDigests: Readonly<Record<string, string>>;
}

/** The context of a verification. */
export interface ElgE0VerificationContext {
  readonly dataset: ElgDatasetFacts;
  readonly acceptedInputChecks: readonly { readonly key: string; readonly path: string; readonly ok: boolean }[];
  /** the package REBUILT from the accepted bytes */
  readonly expected: ElgE0BuiltPackage;
  /** the accepted replay identities */
  readonly acceptedReplayIdentities: {
    readonly sourceLockHash: string;
    readonly factUnitIdSetSha256: string;
    readonly evidenceDatasetHash: string;
    readonly replayLockHash: string;
  };
  readonly campaignId: string;
  /** the file digests of a SECOND, independent scratch root */
  readonly secondRootDigests?: Readonly<Record<string, string>>;
  /** the exact file set of the second root */
  readonly secondRootPaths?: readonly string[];
}

/** One check. */
export interface ElgE0Check {
  readonly checkId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** The verification report. */
export interface ElgE0VerificationReport {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly ok: boolean;
  readonly checks: readonly ElgE0Check[];
  readonly failedCheckIds: readonly string[];
  readonly packageDigest: string;
}

/** Collect every string of a value, with its key path. */
function collectStrings(value: unknown, path = '$', out: Array<{ path: string; value: string }> = []): Array<{ path: string; value: string }> {
  if (typeof value === 'string') {
    out.push({ path, value });
    return out;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectStrings(item, `${path}[${index}]`, out));
    return out;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      collectStrings(child, `${path}.${key}`, out);
    }
  }
  return out;
}

/** Collect every key of a value. */
function collectKeys(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) {
    value.forEach((item) => collectKeys(item, out));
    return out;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      out.add(key);
      collectKeys(child, out);
    }
  }
  return out;
}

/** Compare an emitted manifest with the rebuilt expected value. */
function compareCanonical(expected: unknown, emitted: unknown, label: string): { ok: boolean; detail: string } {
  const expectedDigest = canonicalDigest(expected);
  const emittedDigest = canonicalDigest(emitted);
  return {
    ok: expectedDigest === emittedDigest,
    detail: `${label}: expected=${expectedDigest.slice(0, 16)} emitted=${emittedDigest.slice(0, 16)}`,
  };
}

/**
 * Verify the E0 package.
 *
 * Every check is independent: one failing check does not hide the others.
 */
export function verifyElgE0Package(pkg: ElgE0Package, context: ElgE0VerificationContext): ElgE0VerificationReport {
  const checks: ElgE0Check[] = [];
  const push = (checkId: string, name: string, ok: boolean, detail: string): void => {
    checks.push({ checkId, name, ok, detail });
  };
  const expected = context.expected;

  // ---- R1-F1: the accepted identities -------------------------------------------------
  const driftedInputs = context.acceptedInputChecks.filter((entry) => !entry.ok);
  push(
    'E0-R1-01',
    'the accepted input identities are recomputed and unchanged',
    driftedInputs.length === 0,
    driftedInputs.length === 0
      ? `all ${context.acceptedInputChecks.length} accepted inputs match their pinned digest`
      : `drifted: ${driftedInputs.map((entry) => entry.key).join(', ')}`,
  );

  const dataset = context.dataset;
  const datasetMemberChecks = dataset.identityChecks.filter((check) => check.source === 'dataset_manifest');
  const sha256sumChecks = dataset.identityChecks.filter((check) => check.source === 'sha256sums');
  const pinnedChecks = dataset.identityChecks.filter((check) => check.source === 'pinned_input');
  const datasetDrift = dataset.identityChecks.filter((check) => !check.ok);
  push(
    'E0-R1-02',
    'every accepted dataset member is hashed from the observed bytes and matches two accepted sources',
    datasetDrift.length === 0 && datasetMemberChecks.length === 208 && sha256sumChecks.length === 208,
    `${datasetMemberChecks.length} members checked against the dataset manifest, ${sha256sumChecks.length} against SHA256SUMS, ${pinnedChecks.length} pinned acquisition payloads, ${datasetDrift.length} drifted`,
  );

  const exactSet = dataset.exactSet;
  push(
    'E0-R1-03',
    'the observed dataset file set is exactly the accepted 208-file set',
    exactSet.ok,
    `expected=${exactSet.expectedCount} observed=${exactSet.observedCount} missing=${exactSet.missing.length} extra=${exactSet.extra.length} duplicates=${exactSet.duplicates.length} nonRegular=${exactSet.nonRegular.length}`,
  );

  push(
    'E0-R1-04',
    'the aggregate evidence dataset hash is recomputed from the observed bytes',
    dataset.aggregate.ok,
    `recomputed=${dataset.aggregate.recomputedEvidenceDatasetHash.slice(0, 16)} declared=${dataset.aggregate.declaredEvidenceDatasetHash.slice(0, 16)}`,
  );

  const bindingOk =
    dataset.manifest.sourceLockHash === context.acceptedReplayIdentities.sourceLockHash &&
    dataset.manifest.factUnitIdSetSha256 === context.acceptedReplayIdentities.factUnitIdSetSha256 &&
    dataset.manifest.evidenceDatasetHash === context.acceptedReplayIdentities.evidenceDatasetHash;
  push(
    'E0-R1-05',
    'the dataset manifest is bound to the accepted replay identities',
    bindingOk,
    `sourceLock=${dataset.manifest.sourceLockHash === context.acceptedReplayIdentities.sourceLockHash} factUnitIdSet=${dataset.manifest.factUnitIdSetSha256 === context.acceptedReplayIdentities.factUnitIdSetSha256} evidenceDataset=${dataset.manifest.evidenceDatasetHash === context.acceptedReplayIdentities.evidenceDatasetHash}`,
  );

  push(
    'E0-R1-06',
    'the acquisition evidence is present and every raw-response payload is re-hashed',
    dataset.acquisition.ok,
    `${dataset.acquisition.rawEvidenceRecomputedCount}/${dataset.acquisition.rawEvidenceFileCount} raw payloads re-hashed, ${dataset.acquisition.entryCount} requests, ${dataset.acquisition.firstStartedAt}..${dataset.acquisition.lastCompletedAt}`,
  );

  // ---- R1-F2: the rebuild and the package binding -----------------------------------------
  const rebuildChecks: { label: string; result: { ok: boolean; detail: string } }[] = [
    { label: 'arms', result: compareCanonical(expected.arms, pkg.arms, 'arms') },
    { label: 'denominators', result: compareCanonical(expected.denominators, pkg.denominators, 'denominators') },
    { label: 'coverage', result: compareCanonical(expected.coverage, pkg.coverage, 'coverage') },
    { label: 'execution', result: compareCanonical(expected.execution, pkg.execution, 'execution') },
    { label: 'provenance', result: compareCanonical(expected.provenance, pkg.provenance, 'provenance') },
    {
      label: 'schemas',
      result: compareCanonical(
        [...expected.schemas]
          .map((schema) => ({ schemaName: schema.schemaName, schema: schema.schema }))
          .sort((left, right) => left.schemaName.localeCompare(right.schemaName)),
        [...pkg.schemas]
          .map((schema) => ({ schemaName: schema.schemaName, schema: schema.schema }))
          .sort((left, right) => left.schemaName.localeCompare(right.schemaName)),
        'schemas',
      ),
    },
    { label: 'packageManifest', result: compareCanonical(expected.packageManifest, pkg.packageManifest, 'packageManifest') },
  ];
  const rebuildFailures = rebuildChecks.filter((entry) => !entry.result.ok);
  push(
    'E0-R1-07',
    'every emitted manifest and schema equals the canonical rebuild from the accepted bytes',
    rebuildFailures.length === 0,
    rebuildFailures.length === 0
      ? `${rebuildChecks.length} canonical comparisons match the rebuild`
      : rebuildFailures.map((entry) => entry.result.detail).join(' | '),
  );

  const expectedFilePaths = [...expected.contentFiles.map((entry) => entry.path), 'package-manifest.json'].sort();
  const emittedFilePaths = Object.keys(pkg.fileDigests)
    .filter((path) => path !== 'verification.json')
    .sort();
  const missingFiles = expectedFilePaths.filter((path) => !emittedFilePaths.includes(path));
  const extraFiles = emittedFilePaths.filter((path) => !expectedFilePaths.includes(path));
  const contentDigestFailures = expected.contentFiles.filter(
    (entry) => pkg.fileDigests[entry.path] !== entry.sha256,
  );
  push(
    'E0-R1-08',
    'the package file set and every content digest match the rebuild',
    missingFiles.length === 0 && extraFiles.length === 0 && contentDigestFailures.length === 0,
    `expectedFiles=${expectedFilePaths.length} emittedFiles=${emittedFilePaths.length} missing=${missingFiles.join(',')} extra=${extraFiles.join(',')} digestMismatch=${contentDigestFailures.map((entry) => entry.path).join(',')}`,
  );

  push(
    'E0-R1-09',
    'the package manifest carries the run identity, the content set and the aggregate digest',
    pkg.packageManifest.runId === expected.packageManifest.runId &&
      pkg.packageManifest.attempt === expected.packageManifest.attempt &&
      pkg.packageManifest.packageDigest === canonicalDigest(pkg.packageManifest.contentFiles) &&
      pkg.packageManifest.contentFiles.length === expected.contentFiles.length,
    `runId=${pkg.packageManifest.runId} attempt=${pkg.packageManifest.attempt} files=${pkg.packageManifest.contentFiles.length} digest=${pkg.packageManifest.packageDigest.slice(0, 16)}`,
  );

  // ---- the semantic checks (carried from C0, tightened) -------------------------------------
  const armIds = pkg.arms.arms.map((arm) => arm.armId);
  const controlsHaveNoOverlay = pkg.arms.arms
    .filter((arm) => arm.armId === 'ELG-R15-CONTROL' || arm.armId === 'ELG-C4-CONTROL')
    .every((arm) => arm.gridOverlay === null);
  const gridOverlays = pkg.arms.arms
    .filter((arm) => arm.gridOverlay !== null)
    .map((arm) => `${arm.gridOverlay!.overlayId}@${arm.gridOverlay!.atrMultiplier}`);
  const inheritedOk = pkg.arms.arms.every((arm) => {
    const accepted = expected.arms.arms.find((entry) => entry.armId === arm.armId);
    return accepted !== undefined && accepted.inheritedConfigSha256 === arm.inheritedConfigSha256;
  });
  const armsOk =
    armIds.length === 4 &&
    JSON.stringify(armIds) === JSON.stringify([...ELG_FROZEN_ARM_IDS]) &&
    controlsHaveNoOverlay &&
    JSON.stringify(gridOverlays) === JSON.stringify(['D3@1.5', 'D4@2']) &&
    inheritedOk &&
    pkg.arms.armCount === 4;
  push(
    'E0-R1-10',
    'the arm manifest carries exactly the four frozen arms with the accepted inherited configurations',
    armsOk,
    `arms=${armIds.join(',')} overlays=${gridOverlays.join(',')} inherited=${inheritedOk ? 'ok' : 'MISMATCH'}`,
  );

  const before = pkg.arms.arms.map((arm) => ({ ...arm, gridOverlay: null }));
  const isolation = gridMutationIsIsolated(before as ElgArmDefinition[], pkg.arms.arms);
  const overlayFrozen = pkg.arms.arms
    .filter((arm) => arm.gridOverlay !== null)
    .every((arm) => {
      const overlay = arm.gridOverlay!;
      const frozen = overlay.overlayId === 'D3' ? ELG_D3_GRID : overlay.overlayId === 'D4' ? ELG_D4_GRID : null;
      return frozen !== null && canonicalDigest(overlay) === canonicalDigest(frozen);
    });
  push(
    'E0-R1-11',
    'a grid mutation changes only the frozen grid fields',
    isolation.isolated && overlayFrozen,
    isolation.isolated && overlayFrozen
      ? 'the inherited configuration and the controls are unchanged by the overlay and every overlay field is the frozen one'
      : (isolation.reason ?? 'an overlay field differs from the frozen grid definition'),
  );

  const acceptedDates = [...dataset.calendar.dates].sort();
  const calendarOk =
    pkg.denominators.calendar.sessionCount === acceptedDates.length &&
    pkg.denominators.calendar.dates.length === acceptedDates.length &&
    pkg.denominators.calendar.dates.every((date, index) => date === acceptedDates[index]) &&
    pkg.denominators.calendar.sessionDatesSha256 === expected.denominators.calendar.sessionDatesSha256;
  push(
    'E0-R1-12',
    'the calendar denominator carries the exact sorted session set',
    calendarOk,
    `manifest=${pkg.denominators.calendar.dates.length} sessions accepted=${acceptedDates.length}`,
  );

  const acceptedSymbols = [...Object.keys(dataset.membership.groupOf)].sort();
  const manifestSymbols = [...pkg.denominators.symbols.symbols];
  const missingSymbols = acceptedSymbols.filter((symbol) => !manifestSymbols.includes(symbol));
  const extraSymbols = manifestSymbols.filter((symbol) => !acceptedSymbols.includes(symbol));
  push(
    'E0-R1-13',
    'the symbol denominator carries every accepted symbol',
    missingSymbols.length === 0 && extraSymbols.length === 0 && pkg.denominators.symbols.symbolCount === acceptedSymbols.length,
    `accepted=${acceptedSymbols.length} manifest=${manifestSymbols.length} missing=${missingSymbols.slice(0, 5).join(',')} extra=${extraSymbols.slice(0, 5).join(',')}`,
  );

  const factUnitPath = `${dataset.datasetRoot}/fact-units.json`;
  const factUnitsOk =
    pkg.denominators.factUnits.factUnitIdSetSha256 === dataset.manifest.factUnitIdSetSha256 &&
    pkg.denominators.factUnits.factUnitSet.sha256 === dataset.observedFileDigests[factUnitPath] &&
    pkg.denominators.factUnits.factUnitSet.bytes === dataset.observedFileBytes[factUnitPath] &&
    pkg.denominators.factUnits.factUnitCount ===
      Object.values(dataset.manifest.gradeCounts).reduce((total, value) => total + value, 0);
  push(
    'E0-R1-14',
    'the fact-unit denominator carries an immutable exact reference to the accepted fact-unit set',
    factUnitsOk,
    `reference=${pkg.denominators.factUnits.factUnitSet.path} sha256=${pkg.denominators.factUnits.factUnitSet.sha256.slice(0, 16)} count=${pkg.denominators.factUnits.factUnitCount}`,
  );

  const acceptedAxes = Object.keys(dataset.manifest.perAxis).sort();
  const manifestAxes = pkg.denominators.missingUnitClasses.map((row) => row.axis).sort();
  const omittedAxes = acceptedAxes.filter((axis) => !manifestAxes.includes(axis));
  const unknownPreserved = Object.entries(dataset.manifest.perAxis).every(([axis, coverage]) => {
    const unknown = coverage.denominator - coverage.numerator;
    if (unknown <= 0) return true;
    const row = pkg.denominators.missingUnitClasses.find((entry) => entry.axis === axis);
    return row !== undefined && row.unknown === unknown && row.denominator === coverage.denominator;
  });
  push(
    'E0-R1-15',
    'every axis stays in the denominator and every unknown fact is kept',
    omittedAxes.length === 0 && unknownPreserved,
    omittedAxes.length === 0 && unknownPreserved
      ? `${acceptedAxes.length} axes are covered and every unknown count is preserved`
      : `omitted=${omittedAxes.join(',')} unknownNotPreserved=${!unknownPreserved}`,
  );

  const expectedDecisionDates = deriveMonthlyDecisionDates(dataset.calendar.dates);
  const emittedDecisionDates = pkg.denominators.decisionDateDenominator.monthlyDecisionDates;
  const decisionDatesOk =
    emittedDecisionDates.length === expectedDecisionDates.length &&
    emittedDecisionDates.every((entry, index) => entry.decisionDate === expectedDecisionDates[index]) &&
    emittedDecisionDates.every(
      (entry) => entry.pitMembershipStatus === 'UNKNOWN' && entry.pitMembershipEvidence === null && entry.reason.length > 0,
    );
  push(
    'E0-R1-16',
    'every monthly decision date is emitted with its PIT membership status',
    decisionDatesOk,
    `emitted=${emittedDecisionDates.length} expected=${expectedDecisionDates.length} allUnknown=${emittedDecisionDates.every((entry) => entry.pitMembershipStatus === 'UNKNOWN')}`,
  );

  const backfill = currentListBackfillRefused({
    membershipBasis: pkg.denominators.symbols.membershipBasis.basis,
    pitCoveredDecisionDates: pkg.denominators.symbols.membershipBasis.pitCoveredDecisionDates,
    historicalProjectionAllowed: pkg.denominators.symbols.membershipBasis.historicalProjectionAllowed,
  });
  push(
    'E0-R1-17',
    'the current-list universe is never projected backwards into history',
    !backfill.refused,
    backfill.refused
      ? `the manifest claims a projected membership: ${backfill.reason}`
      : `membership basis=${pkg.denominators.symbols.membershipBasis.basis}, PIT-covered decision dates=${pkg.denominators.symbols.membershipBasis.pitCoveredDecisionDates}`,
  );

  // ---- R1-F7: the excluded-program boundary --------------------------------------------------
  const manifests: [string, unknown][] = [
    ['arms', pkg.arms],
    ['denominators', pkg.denominators],
    ['coverage', pkg.coverage],
    ['execution', pkg.execution],
    ['provenance', pkg.provenance],
    ['schemas', pkg.schemas],
    ['packageManifest', pkg.packageManifest],
  ];
  const allowedSelfDigests = expected.contentFiles.map((entry) => entry.sha256);
  const foreignDigests = manifests.flatMap(([label, value]) =>
    findForeignDigests(value, expected.allowlist, allowedSelfDigests).map((hit) => ({ label, hit })),
  );
  const excludedPaths = manifests
    .flatMap(([label, value]) =>
      collectStrings(value)
        .filter((entry) => entry.value.includes('/'))
        .map((entry) => ({ label, entry, refusal: isExcludedSource(entry.value) })),
    )
    .filter((candidate) => candidate.refusal.excluded);
  push(
    'E0-R1-18',
    'no byte outside the accepted allowlist can enter a manifest',
    foreignDigests.length === 0 && excludedPaths.length === 0,
    foreignDigests.length === 0 && excludedPaths.length === 0
      ? `no foreign digest and no excluded path in ${manifests.length} manifests (allowlist: ${expected.allowlist.fileCount} files, ${expected.allowlist.declaredCount} declared identities)`
      : `foreign=${foreignDigests.map((entry) => `${entry.label}${entry.hit.path}`).join(',')} excluded=${excludedPaths.map((entry) => entry.entry.path).join(',')}`,
  );

  // ---- the benchmark ----------------------------------------------------------------------------
  const benchmark = pkg.coverage.benchmark;
  const benchmarkOk =
    benchmark.p0.diagnosticOnly === true &&
    benchmark.p0.maySatisfyB0 === false &&
    benchmark.p0.maySatisfyB1 === false &&
    benchmark.b0.status === 'BLOCKED_EXTERNAL' &&
    benchmark.b0.identity === null &&
    benchmark.b1.status === 'BLOCKED_EXTERNAL' &&
    benchmark.b1.identity === null;
  push(
    'E0-R1-19',
    'the diagnostic price series may not satisfy an official benchmark role',
    benchmarkOk,
    benchmarkOk ? 'P0 is diagnostic only and B0/B1 are BLOCKED_EXTERNAL' : 'the benchmark roles are not refused',
  );

  // ---- no performance, no permission -------------------------------------------------------------
  const keys = new Set<string>();
  for (const manifest of [pkg.arms, pkg.denominators, pkg.coverage, pkg.execution, pkg.provenance]) collectKeys(manifest, keys);
  const forbiddenHits = ELG_E0_FORBIDDEN_RESULT_KEYS.filter((key) => keys.has(key));
  const permissionBlocks: Record<string, unknown>[] = [];
  const collectPermissionBlocks = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(collectPermissionBlocks);
      return;
    }
    if (value !== null && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      if ('permissions' in record) permissionBlocks.push(record['permissions'] as Record<string, unknown>);
      for (const child of Object.values(record)) collectPermissionBlocks(child);
    }
  };
  collectPermissionBlocks([pkg.arms, pkg.denominators, pkg.coverage, pkg.execution, pkg.provenance]);
  const permissionFailures = permissionBlocks.flatMap((block) =>
    ELG_E0_PERMISSION_KEYS.filter((key) => block?.[key] !== false).map((key) => key),
  );
  push(
    'E0-R1-20',
    'no economic metric and no execution permission is emitted',
    forbiddenHits.length === 0 && permissionFailures.length === 0,
    forbiddenHits.length === 0 && permissionFailures.length === 0
      ? `no forbidden result key and ${permissionBlocks.length} permission blocks are all false`
      : `forbidden=${forbiddenHits.join(',')} permissionsNotFalse=${[...new Set(permissionFailures)].join(',')}`,
  );

  // ---- the schemas -----------------------------------------------------------------------------------
  const schemaNames = pkg.schemas.map((schema) => schema.schemaName).sort();
  const expectedNames = ['cohort', 'dashboard', 'instrument', 'order-chain'];
  const schemaEnvelopeOk = pkg.schemas.every((schema) => {
    const properties = (schema.schema as { properties?: Record<string, unknown> }).properties ?? {};
    const required = (schema.schema as { required?: readonly string[] }).required ?? [];
    const hasEnvelope =
      required.includes('schemaVersion') &&
      required.includes('strategyId') &&
      required.includes('artifactSha256') &&
      required.includes('sourceIdentity') &&
      required.includes('generatedAt') &&
      required.includes('limitations') &&
      required.includes('permissions');
    const permissionSchema = properties['permissions'] as { properties?: Record<string, { const?: unknown }> } | undefined;
    const permissionsFalse =
      permissionSchema !== undefined &&
      ELG_E0_PERMISSION_KEYS.every((key) => permissionSchema.properties?.[key]?.const === false);
    return hasEnvelope && permissionsFalse;
  });
  const schemasOk =
    JSON.stringify(schemaNames) === JSON.stringify(expectedNames) &&
    schemaEnvelopeOk &&
    pkg.schemas.length === 4 &&
    pkg.schemas.every((schema) => schema.schema['$schema'] === 'https://json-schema.org/draft/2020-12/schema');
  push(
    'E0-R1-21',
    'the four response schemas are frozen with the identity envelope and false permissions',
    schemasOk,
    schemasOk ? `schemas=${schemaNames.join(',')}` : `schemas=${schemaNames.join(',')} envelopeOk=${schemaEnvelopeOk}`,
  );

  // ---- R1-F4: the order-chain graph --------------------------------------------------------------------
  const orderChainSchema = pkg.schemas.find((schema) => schema.schemaName === 'order-chain');
  const orderChainProperties = (orderChainSchema?.schema as { properties?: Record<string, unknown> })?.properties ?? {};
  const orderChainRequired = (orderChainSchema?.schema as { required?: readonly string[] })?.required ?? [];
  const graphFields = ['parentChainId', 'parentOrderId', 'childOrderId', 'gridLevel', 'orders'];
  const graphOk =
    graphFields.every((field) => orderChainRequired.includes(field)) &&
    Object.keys(orderChainProperties).includes('orders') &&
    JSON.stringify((orderChainProperties['gridLevel'] as { enum?: unknown[] })?.enum) ===
      JSON.stringify([...ELG_GRID_LEVELS]);
  push(
    'E0-R1-22',
    'the order-chain schema carries the parent/child/rebuy graph with one three-level convention',
    graphOk,
    `graphFields=${graphFields.filter((field) => orderChainRequired.includes(field)).join(',')} gridLevels=${JSON.stringify((orderChainProperties['gridLevel'] as { enum?: unknown[] })?.enum)}`,
  );

  const lifecycleOk =
    JSON.stringify(pkg.execution.orderChain.lifecycle) ===
      JSON.stringify(['intent', 'reserved', 'submitted', 'filled', 'cancelled', 'expired', 'blocked']) &&
    ELG_ORDER_CHAIN_TRANSITIONS.filled.length === 0 &&
    ELG_ORDER_CHAIN_TRANSITIONS.submitted.includes('filled') &&
    ELG_ORDER_CHAIN_TRANSITIONS.submitted.includes('expired') &&
    pkg.execution.orderChain.appendOnly === true;
  push(
    'E0-R1-23',
    'the order-chain lifecycle is append-only with the frozen terminal states',
    lifecycleOk,
    lifecycleOk ? `lifecycle=${pkg.execution.orderChain.lifecycle.join('>')}` : 'the lifecycle differs from the frozen one',
  );

  // ---- R1-F5: the strict envelope -----------------------------------------------------------------------
  const compliantEnvelope = {
    schemaVersion: ELG_E0_SCHEMA_VERSION,
    strategyId: ELG_E0_STRATEGY_ID,
    artifactSha256: 'a'.repeat(64),
    sourceIdentity: {
      datasetHash: 'b'.repeat(64),
      replayLockHash: 'c'.repeat(64),
      executionPolicyHash: 'd'.repeat(64),
      sourceLockHash: 'e'.repeat(64),
      universeVersion: 'universe-version',
    },
    generatedAt: '2026-11-01T00:00:00.000Z',
    limitations: ['the accepted target facts'],
    permissions: Object.fromEntries(ELG_E0_PERMISSION_KEYS.map((key) => [key, false])),
  };
  const envelopeCases: { name: string; instance: unknown }[] = [
    { name: 'compliant', instance: compliantEnvelope },
    { name: 'wrong schema version', instance: { ...compliantEnvelope, schemaVersion: 'fams.elg-btux.e0.v0' } },
    { name: 'wrong strategy id', instance: { ...compliantEnvelope, strategyId: 'dividend_low_vol_v3' } },
    { name: 'empty source identity', instance: { ...compliantEnvelope, sourceIdentity: {} } },
    { name: 'invalid generated at', instance: { ...compliantEnvelope, generatedAt: 'not-a-date' } },
    { name: 'numeric limitation', instance: { ...compliantEnvelope, limitations: [42] } },
    { name: 'invalid artifact digest', instance: { ...compliantEnvelope, artifactSha256: 'zz' } },
    { name: 'live permission', instance: { ...compliantEnvelope, permissions: { ...compliantEnvelope.permissions, canCreateOrder: true } } },
    { name: 'extra permission', instance: { ...compliantEnvelope, permissions: { ...compliantEnvelope.permissions, extraPermission: false } } },
  ];
  const envelopeResults = envelopeCases.map((entry) => ({ name: entry.name, result: validateResponseEnvelope(entry.instance) }));
  const envelopeOk =
    envelopeResults[0]!.result.ok &&
    envelopeResults.slice(1).every((entry) => !entry.result.ok);
  push(
    'E0-R1-24',
    'the response envelope validation enforces the exact constants, the identity and the closed permission set',
    envelopeOk,
    envelopeOk
      ? `the compliant envelope passes and ${envelopeResults.length - 1} falsifying envelopes are refused`
      : `envelope=${envelopeResults.map((entry) => `${entry.name}:${entry.result.ok}`).join(',')}`,
  );

  // ---- R1-F6: the four-arm closure -------------------------------------------------------------------------
  const dashboardSchema = pkg.schemas.find((schema) => schema.schemaName === 'dashboard');
  const dashboardInstances = buildDashboardInstances(pkg);
  const dashboardResults = dashboardInstances.map((entry) => ({
    name: entry.name,
    result: validateAgainstSchema(dashboardSchema?.schema, entry.instance),
  }));
  const dashboardOk =
    dashboardResults[0]!.result.valid &&
    dashboardResults.slice(1).every((entry) => !entry.result.valid);
  push(
    'E0-R1-25',
    'the dashboard schema closes the four-arm set and refuses a duplicate, a missing, a fifth and an invalid combination',
    dashboardOk,
    dashboardOk
      ? `the compliant dashboard passes and ${dashboardResults.length - 1} falsifying dashboards are refused`
      : `dashboard=${dashboardResults.map((entry) => `${entry.name}:${entry.result.valid}`).join(',')}`,
  );

  const armIdEnumOk = ['cohort', 'instrument', 'order-chain'].every((name) => {
    const schema = pkg.schemas.find((entry) => entry.schemaName === name);
    const properties = (schema?.schema as { properties?: Record<string, unknown> })?.properties ?? {};
    const armId = properties['armId'] as { enum?: unknown[] } | undefined;
    return JSON.stringify(armId?.enum) === JSON.stringify([...ELG_FROZEN_ARM_IDS]);
  });
  push(
    'E0-R1-26',
    'every response schema accepts only the four frozen arm ids',
    armIdEnumOk,
    armIdEnumOk ? `armId enum = ${ELG_FROZEN_ARM_IDS.join(',')}` : 'an arm id enum is not closed',
  );

  // ---- the coverage ----------------------------------------------------------------------------------------------
  const rawDigests = new Set(pkg.coverage.raw.series.map((series) => series.sha256));
  const shared = pkg.coverage.qfq.series.filter((series) => rawDigests.has(series.sha256));
  push(
    'E0-R1-27',
    'the raw execution series and the qfq signal series carry independent identities',
    shared.length === 0 && pkg.coverage.raw.series.length === 100 && pkg.coverage.qfq.series.length === 100,
    `${pkg.coverage.raw.series.length} raw and ${pkg.coverage.qfq.series.length} qfq series share ${shared.length} digests`,
  );

  const coverageCountsOk =
    pkg.coverage.raw.totalRowCount + pkg.coverage.qfq.totalRowCount === dataset.tradeStatusCounts.rowCount &&
    pkg.coverage.tradeStatus.rowCount === dataset.tradeStatusCounts.rowCount &&
    pkg.coverage.tradeStatus.tradableTrueCount === dataset.tradeStatusCounts.tradableTrueCount &&
    pkg.coverage.companyActions.eventCount === dataset.companyActionCounts.eventCount &&
    pkg.coverage.companyActions.intervalCount === dataset.companyActionCounts.intervalCount &&
    pkg.coverage.benchmark.p0.sha256 === dataset.benchmarkP0.sha256;
  push(
    'E0-R1-28',
    'the coverage counts are the recomputed counts of the accepted dataset',
    coverageCountsOk,
    `rows=${pkg.coverage.tradeStatus.rowCount} events=${pkg.coverage.companyActions.eventCount} intervals=${pkg.coverage.companyActions.intervalCount} benchmarkSha=${pkg.coverage.benchmark.p0.sha256.slice(0, 12)}`,
  );

  push(
    'E0-R1-29',
    'the trade-status verdict is honest: no accepted row is execution-eligible',
    pkg.coverage.tradeStatus.executionEligibleRowCount === 0,
    `execution-eligible rows=${pkg.coverage.tradeStatus.executionEligibleRowCount} of ${pkg.coverage.tradeStatus.rowCount}`,
  );

  const acceptedUnknownIntervals = new Set([
    ...dataset.feeVersions.uIntervals,
    ...dataset.ruleVersions.uIntervals,
  ]);
  const rulesUnknown =
    pkg.coverage.marketRules.orderLotRule.versionCount === 0 &&
    pkg.coverage.marketRules.priceLimitRule.versionCount === 0 &&
    pkg.coverage.marketRules.regulatoryFeeSchedule.versionCount === 0 &&
    pkg.coverage.marketRules.unknownIntervalKeys.length === acceptedUnknownIntervals.size;
  push(
    'E0-R1-30',
    'the market-rule axes stay unknown and are never projected',
    rulesUnknown,
    `lot=${pkg.coverage.marketRules.orderLotRule.versionCount} limit=${pkg.coverage.marketRules.priceLimitRule.versionCount} fee=${pkg.coverage.marketRules.regulatoryFeeSchedule.versionCount} unknownIntervals=${pkg.coverage.marketRules.unknownIntervalKeys.length}`,
  );

  // ---- R1-F3: the provenance ---------------------------------------------------------------------------------------
  const provenanceRows = pkg.provenance.rows;
  const provenanceShapeOk =
    provenanceRows.length >= pkg.provenance.dataClasses.length * ELG_PROVENANCE_DIMENSIONS.length &&
    provenanceRows.every(
      (row) =>
        (row.status === 'RESOLVED' &&
          typeof row.value === 'string' &&
          row.value.length > 0 &&
          !/^undefined(?:\s|$)/u.test(row.value)) ||
        (row.status === 'BLOCKED_EXTERNAL' && row.value === null && row.reason.length > 0),
    );
  const provenanceDimensions = new Set(provenanceRows.map((row) => row.dimension));
  const missingDimensions = ELG_PROVENANCE_DIMENSIONS.filter((dimension) => !provenanceDimensions.has(dimension));
  push(
    'E0-R1-31',
    'every provenance dimension is reported as resolved or as an explicit external blocker',
    provenanceShapeOk && missingDimensions.length === 0,
    `rows=${provenanceRows.length} resolved=${pkg.provenance.resolvedRowCount} blocked=${pkg.provenance.blockedRowCount} missingDimensions=${missingDimensions.join(',')}`,
  );

  const decisionDatePitRows = pkg.denominators.decisionDateDenominator.monthlyDecisionDates.length;
  push(
    'E0-R1-32',
    'the provenance manifest declares the fact-unit level gaps it cannot resolve',
    pkg.provenance.blockers.length >= 2 &&
      pkg.provenance.blockers.every((blocker) => blocker.status === 'BLOCKED_EXTERNAL' && blocker.reason.length > 0),
    `blockers=${pkg.provenance.blockers.map((blocker) => blocker.blockerId).join(',')} decisionDatesWithPitStatus=${decisionDatePitRows}`,
  );

  // ---- the execution contract ------------------------------------------------------------------------------------------
  const executionOk =
    pkg.execution.account.initialCapitalCny === expected.execution.account.initialCapitalCny &&
    pkg.execution.pricePolicy.signalPrice === 'qfq' &&
    pkg.execution.pricePolicy.executionPrice === 'raw' &&
    pkg.execution.pricePolicy.mixingAllowed === false &&
    pkg.execution.timing.signalFactsAvailableBy === 't-1' &&
    pkg.execution.timing.executionAttemptAt === 'next_eligible_raw_open' &&
    pkg.execution.timing.sameBarBuyAndSellAllowed === false &&
    pkg.execution.grid.coreWeight === 0.7 &&
    pkg.execution.grid.tacticalWeight === 0.3 &&
    pkg.execution.grid.maxOccupiedLevels === 3 &&
    pkg.execution.constraints.hardcodedLotSizeAllowed === false &&
    pkg.execution.constraints.unknownFactBehaviour === 'fail_closed_and_stay_in_the_denominator';
  push(
    'E0-R1-33',
    'the execution semantics keep the frozen grid, price and unknown-fact rules',
    executionOk,
    `capital=${pkg.execution.account.initialCapitalCny} grid=70/30 levels=${pkg.execution.grid.maxOccupiedLevels}`,
  );

  // ---- the dual-root identity ------------------------------------------------------------------------------------------
  if (context.secondRootDigests === undefined) {
    push('E0-R1-34', 'the package is byte-identical in two independent scratch roots', false, 'no second root was supplied');
  } else {
    const firstPaths = Object.keys(pkg.fileDigests).sort();
    const secondPaths = Object.keys(context.secondRootDigests).sort();
    const differing = firstPaths.filter((path) => secondPaths.includes(path) && context.secondRootDigests![path] !== pkg.fileDigests[path]);
    const onlyInFirst = firstPaths.filter((path) => !secondPaths.includes(path));
    const onlyInSecond = secondPaths.filter((path) => !firstPaths.includes(path));
    const dualOk = differing.length === 0 && onlyInFirst.length === 0 && onlyInSecond.length === 0;
    push(
      'E0-R1-34',
      'the package is byte-identical in two independent scratch roots',
      dualOk,
      dualOk ? `${firstPaths.length} files have the same digest in both roots` : `differing=${differing.join(',')} onlyFirst=${onlyInFirst.join(',')} onlySecond=${onlyInSecond.join(',')}`,
    );
  }

  const failedCheckIds = checks.filter((check) => !check.ok).map((check) => check.checkId);
  const packageDigest = canonicalDigest({
    arms: pkg.arms,
    denominators: pkg.denominators,
    coverage: pkg.coverage,
    execution: pkg.execution,
    provenance: pkg.provenance,
    schemas: pkg.schemas.map((schema) => ({ schemaName: schema.schemaName, digest: canonicalDigest(schema.schema) })),
    packageManifest: pkg.packageManifest,
  });
  return {
    schemaVersion: ELG_E0_SCHEMA_VERSION,
    strategyId: ELG_E0_STRATEGY_ID,
    ok: failedCheckIds.length === 0,
    checks,
    failedCheckIds,
    packageDigest,
  };
}

/** Build the dashboard instances that the arm-closure check evaluates. */
function buildDashboardInstances(pkg: ElgE0Package): { name: string; instance: unknown }[] {
  const permissions = Object.fromEntries(ELG_E0_PERMISSION_KEYS.map((key) => [key, false]));
  const base = {
    schemaVersion: ELG_E0_SCHEMA_VERSION,
    strategyId: ELG_E0_STRATEGY_ID,
    artifactSha256: 'a'.repeat(64),
    sourceIdentity: {
      datasetHash: 'b'.repeat(64),
      replayLockHash: 'c'.repeat(64),
      executionPolicyHash: 'd'.repeat(64),
      sourceLockHash: 'e'.repeat(64),
      universeVersion: 'universe-version',
    },
    generatedAt: '2026-11-01T00:00:00.000Z',
    limitations: ['the accepted target facts'],
    permissions,
    coverage: {
      calendarSessionCount: 1261,
      symbolCount: 100,
      factUnitCount: 378806,
      unknownFactUnitCount: 378708,
      benchmarkStatus: 'BLOCKED_EXTERNAL',
    },
    aggregateMetrics: {},
    cohortMatrices: [],
    artifactRefs: [],
  };
  const arms = pkg.arms.arms.map((arm) => ({
    armId: arm.armId,
    inheritedCandidateId: arm.inheritedCandidateId,
    gridOverlayId: arm.gridOverlay === null ? null : arm.gridOverlay.overlayId,
    initialCapitalCny: arm.initialCapitalCny,
  }));
  const fifthArm = {
    armId: 'ELG-C4-D5-ATR30',
    inheritedCandidateId: ELG_CONTROL_CANDIDATE_IDS.c4,
    gridOverlayId: 'D5',
    initialCapitalCny: 100000,
  };
  return [
    { name: 'compliant', instance: { ...base, arms } },
    { name: 'duplicate arm', instance: { ...base, arms: [arms[0], arms[0], arms[2], arms[3]] } },
    { name: 'missing arm', instance: { ...base, arms: arms.slice(0, 3) } },
    { name: 'fifth arm', instance: { ...base, arms: [...arms.slice(0, 3), fifthArm] } },
    {
      name: 'invalid combination',
      instance: {
        ...base,
        arms: [
          { ...arms[0]!, inheritedCandidateId: ELG_CONTROL_CANDIDATE_IDS.c4 },
          arms[1],
          arms[2],
          arms[3],
        ],
      },
    },
  ];
}
