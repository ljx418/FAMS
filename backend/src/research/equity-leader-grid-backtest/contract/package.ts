/**
 * ELG-BTUX-E0 — the package builder.
 *
 * ONE pure function builds the whole E0 package from the accepted bytes. The builder
 * writes it; the verifier rebuilds it and compares the complete canonical bytes. That
 * comparison is what binds an emitted package to the accepted inputs: a mutation applied
 * to BOTH roots still differs from the rebuild and therefore fails.
 */

import {
  canonicalDigest,
  canonicalFileDigest,
  canonicalJson,
  ELG_E0_PERMISSIONS,
  ELG_E0_SCHEMA_VERSION,
  ELG_E0_STRATEGY_ID,
} from './canonical.js';
import {
  ACCEPTED_ARC1_BYTE_SOURCES,
  ElgAcceptedByteAllowlist,
  buildAcceptedByteAllowlist,
} from './identity.js';
import { ElgDatasetFacts } from './dataset.js';
import {
  ElgArmDefinition,
  ElgArmManifest,
  buildArmDefinitions,
  buildArmManifest,
} from './arms.js';
import {
  ElgDenominators,
  buildDenominators,
  deriveMonthlyDecisionDates,
} from './denominators.js';
import {
  ElgCoverageManifest,
  buildAdjustTypeCoverage,
  buildBenchmarkIdentity,
  buildCompanyActionCoverage,
  buildCoverageManifest,
  buildMarketRuleCoverage,
  buildTradeStatusCoverage,
} from './coverage.js';
import { ElgExecutionContract, buildExecutionContract } from './execution.js';
import { ElgProvenanceManifest, buildProvenanceManifest } from './provenance.js';
import { ElgFrozenSchema, buildFrozenSchemas } from './schemas.js';

/** The campaign identity of this bounded context. */
export const ELG_E0_CAMPAIGN_ID = 'fams.elg-btux.campaign.v1.0' as const;

/** The relative names of the package files. */
export const ELG_E0_FILE_NAMES = Object.freeze({
  arms: 'arms.json',
  coverage: 'coverage.json',
  denominators: 'denominators.json',
  execution: 'execution-contract.json',
  provenance: 'provenance.json',
  manifest: 'package-manifest.json',
  verification: 'verification.json',
} as const);

/** The relative directory of the frozen schemas. */
export const ELG_E0_SCHEMA_DIR = 'schemas';

/** The accepted ARC-1 facts the package is built from. */
export interface ElgAcceptedArc1Facts {
  readonly inheritedConfigs: Readonly<Record<string, { readonly configSha256: string }>>;
  readonly initialCapitalCny: number;
  readonly executionPolicyHash: string;
  readonly replayLockHash: string;
  readonly sourceLockHash: string;
  readonly evidenceDatasetHash: string;
  readonly factUnitIdSetSha256: string;
  readonly universeVersion: string;
  readonly canonicalWindowCount: number;
  readonly acceptedWindow: { startDate: string; endDate: string; tradingDateCount: number };
}

/** The inputs of the package builder. */
export interface ElgE0PackageInputs {
  readonly attempt: 'C0' | 'R1';
  readonly dataset: ElgDatasetFacts;
  readonly arc1: ElgAcceptedArc1Facts;
  /** the digests of the accepted inputs, sorted; they bind the run identity */
  readonly acceptedInputDigests: readonly string[];
}

/** The package manifest: the exact content file set and its aggregate digest. */
export interface ElgE0PackageManifest {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly attempt: string;
  readonly runId: string;
  readonly contentFiles: readonly { path: string; sha256: string }[];
  readonly packageDigest: string;
  readonly declaration: string;
}

/** The built package. */
export interface ElgE0BuiltPackage {
  readonly attempt: 'C0' | 'R1';
  readonly runId: string;
  readonly arms: ElgArmManifest;
  readonly denominators: ElgDenominators;
  readonly coverage: ElgCoverageManifest;
  readonly execution: ElgExecutionContract;
  readonly provenance: ElgProvenanceManifest;
  readonly schemas: readonly ElgFrozenSchema[];
  readonly packageManifest: ElgE0PackageManifest;
  /** the content file set and its digests, in canonical order */
  readonly contentFiles: readonly { path: string; sha256: string }[];
  /** the closed allowlist of accepted bytes */
  readonly allowlist: ElgAcceptedByteAllowlist;
}

/** The content file set of the package, in canonical order. */
function contentFileEntries(packageInput: {
  arms: ElgArmManifest;
  denominators: ElgDenominators;
  coverage: ElgCoverageManifest;
  execution: ElgExecutionContract;
  provenance: ElgProvenanceManifest;
  schemas: readonly ElgFrozenSchema[];
}): { path: string; sha256: string }[] {
  const entries: { path: string; sha256: string }[] = [
    { path: ELG_E0_FILE_NAMES.arms, sha256: canonicalFileDigest(packageInput.arms) },
    { path: ELG_E0_FILE_NAMES.coverage, sha256: canonicalFileDigest(packageInput.coverage) },
    { path: ELG_E0_FILE_NAMES.denominators, sha256: canonicalFileDigest(packageInput.denominators) },
    { path: ELG_E0_FILE_NAMES.execution, sha256: canonicalFileDigest(packageInput.execution) },
    { path: ELG_E0_FILE_NAMES.provenance, sha256: canonicalFileDigest(packageInput.provenance) },
  ];
  for (const schema of packageInput.schemas) {
    entries.push({ path: `${ELG_E0_SCHEMA_DIR}/${schema.fileName}`, sha256: canonicalFileDigest(schema.schema) });
  }
  return entries.sort((left, right) => left.path.localeCompare(right.path));
}

/** Build the whole E0 package from the accepted bytes. */
export function buildElgE0Package(inputs: ElgE0PackageInputs): ElgE0BuiltPackage {
  const dataset = inputs.dataset;
  const arc1 = inputs.arc1;

  // ---- the arms -------------------------------------------------------------------
  const armDefinitions: ElgArmDefinition[] = buildArmDefinitions({
    inheritedConfigs: arc1.inheritedConfigs,
    initialCapitalCny: arc1.initialCapitalCny,
  });
  const arms = buildArmManifest(armDefinitions, {
    schemaVersion: ELG_E0_SCHEMA_VERSION,
    strategyId: ELG_E0_STRATEGY_ID,
    campaignId: ELG_E0_CAMPAIGN_ID,
    initialCapitalCny: arc1.initialCapitalCny,
    permissions: ELG_E0_PERMISSIONS,
  });

  // ---- the provenance --------------------------------------------------------------
  const provenance = buildProvenanceManifest({
    schemaVersion: ELG_E0_SCHEMA_VERSION,
    strategyId: ELG_E0_STRATEGY_ID,
    campaignId: ELG_E0_CAMPAIGN_ID,
    dataset,
    permissions: ELG_E0_PERMISSIONS,
  });

  // ---- the denominators -------------------------------------------------------------
  const decisionDates = deriveMonthlyDecisionDates(dataset.calendar.dates);
  const decisionDatesInWindow = decisionDates.filter(
    (date) => date >= arc1.acceptedWindow.startDate && date <= arc1.acceptedWindow.endDate,
  );
  const factUnitPath = `${dataset.datasetRoot}/fact-units.json`;
  const denominators = buildDenominators({
    schemaVersion: ELG_E0_SCHEMA_VERSION,
    strategyId: ELG_E0_STRATEGY_ID,
    calendar: dataset.calendar,
    membership: dataset.membership,
    evidenceManifest: dataset.manifest,
    factUnitFile: {
      path: factUnitPath,
      sha256: dataset.observedFileDigests[factUnitPath] ?? 'MISSING',
      bytes: dataset.observedFileBytes[factUnitPath] ?? -1,
    },
    canonicalWindowCount: arc1.canonicalWindowCount,
    acceptedWindow: arc1.acceptedWindow,
    monthlyDecisionDateCount: decisionDates.length,
    monthlyDecisionDateCountInAcceptedWindow: decisionDatesInWindow.length,
  });

  // ---- the coverage -------------------------------------------------------------------
  const toSeriesIdentity = (series: (typeof dataset.series)[number]) => ({
    symbol: series.symbol,
    adjustType: series.adjustType,
    relativePath: series.path,
    sha256: series.sha256,
    bytes: series.bytes,
    rowCount: series.rowCount,
    firstObservedDate: series.firstObservedDate,
    lastObservedDate: series.lastObservedDate,
    strictlyIncreasingUniqueDates: series.strictlyIncreasingUniqueDates,
    upstreamSourcePath: series.upstreamSourcePath,
    upstreamSourceSha256: series.upstreamSourceSha256,
    transformId: series.transformId,
  });
  const raw = buildAdjustTypeCoverage({
    adjustType: 'raw',
    series: dataset.series.filter((series) => series.adjustType === 'raw').map(toSeriesIdentity),
    calendarDates: dataset.calendar.dates,
    perSymbolDates: dataset.symbolDates,
  });
  const qfq = buildAdjustTypeCoverage({
    adjustType: 'qfq',
    series: dataset.series.filter((series) => series.adjustType === 'qfq').map(toSeriesIdentity),
    calendarDates: dataset.calendar.dates,
    perSymbolDates: dataset.symbolDates,
  });
  const tradeStatus = buildTradeStatusCoverage(dataset.tradeStatusCounts);
  const companyActions = buildCompanyActionCoverage(dataset.companyActionCounts);
  const marketRules = buildMarketRuleCoverage({
    orderLotRuleVersionCount: dataset.ruleVersions.versionCount,
    priceLimitRuleVersionCount: dataset.ruleVersions.versionCount,
    regulatoryFeeScheduleVersionCount: dataset.feeVersions.versionCount,
    unknownIntervalKeys: [...new Set([...dataset.feeVersions.uIntervals, ...dataset.ruleVersions.uIntervals])].sort(),
  });
  const benchmark = buildBenchmarkIdentity({
    role: 'P0',
    symbol: dataset.benchmarkP0.symbol,
    provider: dataset.benchmarkP0.provider,
    adjustType: dataset.benchmarkP0.adjustType,
    rowCount: dataset.benchmarkP0.rowCount,
    firstDate: dataset.benchmarkP0.firstDate,
    lastDate: dataset.benchmarkP0.lastDate,
    relativePath: dataset.benchmarkP0.relativePath,
    sha256: dataset.benchmarkP0.sha256,
    tradeabilityStatus: dataset.benchmarkP0.tradeabilityStatus,
    allowedActions: dataset.benchmarkP0.allowedActions,
    diagnosticOnly: true,
    maySatisfyB0: false,
    maySatisfyB1: false,
    reason: 'the accepted bytes carry a raw index price series only; it is a diagnostic reference and not an official total-return benchmark',
  });
  const coverageByAxis = Object.entries(dataset.manifest.perAxis)
    .map(([axis, entry]) => ({
      axis,
      factUnitCount: entry.denominator,
      resolved: entry.numerator,
      unknown: entry.denominator - entry.numerator,
    }))
    .sort((left, right) => left.axis.localeCompare(right.axis));
  const coverage = buildCoverageManifest({
    schemaVersion: ELG_E0_SCHEMA_VERSION,
    strategyId: ELG_E0_STRATEGY_ID,
    campaignId: ELG_E0_CAMPAIGN_ID,
    raw,
    qfq,
    tradeStatus,
    companyActions,
    marketRules,
    benchmark,
    coverageByAxis,
    totalFactUnitCount: denominators.factUnits.factUnitCount,
    unknownFactUnitCount: denominators.factUnits.unknownFactUnitCount,
    blockers: buildCoverageBlockers(),
    provenanceBlockers: provenance.blockers.map((blocker) => ({
      blockerId: blocker.blockerId,
      status: blocker.status,
      axis: blocker.dimension,
      reason: blocker.reason,
      consequence: blocker.consequence,
      substitutionRefused: blocker.substitutionRefused,
    })),
    permissions: ELG_E0_PERMISSIONS,
  });

  // ---- the execution contract -----------------------------------------------------------
  const execution = buildExecutionContract({
    schemaVersion: ELG_E0_SCHEMA_VERSION,
    strategyId: ELG_E0_STRATEGY_ID,
    campaignId: ELG_E0_CAMPAIGN_ID,
    initialCapitalCny: arc1.initialCapitalCny,
    brokerCommissionRate: 0.00025,
    minimumCommissionCny: 5,
    additionalOneWayImpactBp: { '5bp': 5, '10bp': 10, '20bp': 20, '50bp': 50 },
    scenarioImpactBp: { optimistic: 0, base: 2, conservative: 8 },
    permissions: ELG_E0_PERMISSIONS,
  });

  // ---- the frozen schemas -----------------------------------------------------------------
  const schemas = buildFrozenSchemas(ELG_E0_SCHEMA_VERSION);

  // ---- the accepted byte allowlist ----------------------------------------------------------
  const baseAllowlist = buildAcceptedByteAllowlist({
    files: [
      ...Object.entries(dataset.observedFileDigests).map(([path, sha256]) => ({ path, sha256 })),
      {
        path: ACCEPTED_ARC1_BYTE_SOURCES['arc1/data/evidence-dataset-manifest.json']!.path,
        sha256: ACCEPTED_ARC1_BYTE_SOURCES['arc1/data/evidence-dataset-manifest.json']!.sha256,
      },
      {
        path: ACCEPTED_ARC1_BYTE_SOURCES['arc1/evidence/acquisition-ledger.jsonl']!.path,
        sha256: ACCEPTED_ARC1_BYTE_SOURCES['arc1/evidence/acquisition-ledger.jsonl']!.sha256,
      },
    ],
    declared: buildDeclaredIdentities(dataset, arc1),
  });

  // ---- the run identity ------------------------------------------------------------------------
  const contentFiles = contentFileEntries({ arms, denominators, coverage, execution, provenance, schemas });
  const runIdSeed = canonicalDigest({
    attempt: inputs.attempt,
    campaignId: ELG_E0_CAMPAIGN_ID,
    schemaVersion: ELG_E0_SCHEMA_VERSION,
    strategyId: ELG_E0_STRATEGY_ID,
    acceptedInputDigests: [...inputs.acceptedInputDigests].sort(),
    replayLockHash: arc1.replayLockHash,
    executionPolicyHash: arc1.executionPolicyHash,
    sourceLockHash: arc1.sourceLockHash,
    evidenceDatasetHash: arc1.evidenceDatasetHash,
  });
  const runId = `elg-e0-${inputs.attempt.toLowerCase()}-${runIdSeed.slice(0, 16)}`;

  const packageManifest: ElgE0PackageManifest = {
    schemaVersion: ELG_E0_SCHEMA_VERSION,
    strategyId: ELG_E0_STRATEGY_ID,
    campaignId: ELG_E0_CAMPAIGN_ID,
    attempt: inputs.attempt,
    runId,
    contentFiles,
    packageDigest: canonicalDigest(contentFiles),
    declaration:
      'E0 emits a denominator, an arm manifest, a coverage manifest, a provenance manifest, an execution contract and four schemas. It emits no economic result.',
  };

  // ---- the DERIVED identities the package carries ------------------------------------------------
  // A manifest may carry a digest that is not a file identity: the digest of a sorted list of
  // accepted bytes, of the inherited configuration object or of the content file set. Those
  // digests are recomputed from the accepted bytes by the frozen builders, so they are part
  // of the allowlist. A digest that is neither an accepted byte nor a derived identity of the
  // rebuild is a foreign byte and is refused.
  const derivedDigests = [
    ...new Set(
      collectDigests([arms, denominators, coverage, execution, provenance, schemas, packageManifest]),
    ),
  ].filter((digest) => !baseAllowlist.digests.has(digest));
  const allowlist: ElgAcceptedByteAllowlist = {
    bytes: [
      ...baseAllowlist.bytes,
      ...derivedDigests.map((digest) => ({ kind: 'derived' as const, path: 'derived-from-accepted-bytes', sha256: digest })),
    ],
    digests: new Set([...baseAllowlist.digests, ...derivedDigests]),
    digestSetSha256: baseAllowlist.digestSetSha256,
    fileCount: baseAllowlist.fileCount,
    declaredCount: baseAllowlist.declaredCount + derivedDigests.length,
  };

  return {
    attempt: inputs.attempt,
    runId,
    arms,
    denominators,
    coverage,
    execution,
    provenance,
    schemas,
    packageManifest,
    contentFiles,
    allowlist,
  };
}

/** Collect every 64-hex digest of a set of values. */
function collectDigests(values: readonly unknown[]): string[] {
  const found: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === 'string') {
      if (/^[0-9a-f]{64}$/.test(value)) found.push(value);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (value !== null && typeof value === 'object') {
      Object.values(value as Record<string, unknown>).forEach(walk);
    }
  };
  values.forEach(walk);
  return found;
}

/** The declared identities of the accepted bytes. */
function buildDeclaredIdentities(
  dataset: ElgDatasetFacts,
  arc1: ElgAcceptedArc1Facts,
): { path: string; sha256: string }[] {
  const upstreamDigests = [...new Set(dataset.series.map((series) => series.upstreamSourceSha256))].map((sha256, index) => ({
    path: `series-upstream-source[${index}]`,
    sha256,
  }));
  return [
    { path: 'arc1/replayLockHash', sha256: arc1.replayLockHash },
    { path: 'arc1/executionPolicyHash', sha256: arc1.executionPolicyHash },
    { path: 'arc1/sourceLockHash', sha256: arc1.sourceLockHash },
    { path: 'arc1/evidenceDatasetHash', sha256: arc1.evidenceDatasetHash },
    { path: 'arc1/factUnitIdSetSha256', sha256: arc1.factUnitIdSetSha256 },
    { path: 'arc1/universeVersion', sha256: arc1.universeVersion },
    ...Object.entries(arc1.inheritedConfigs).map(([candidateId, entry]) => ({
      path: `arc1/candidateConfig[${candidateId}]`,
      sha256: entry.configSha256,
    })),
    { path: 'dataset/factUnitIdSetSha256', sha256: dataset.manifest.factUnitIdSetSha256 },
    { path: 'dataset/evidenceDatasetHash', sha256: dataset.manifest.evidenceDatasetHash },
    { path: 'dataset/acquisitionLedgerSha256', sha256: dataset.acquisition.ledgerSha256 },
    ...upstreamDigests,
  ];
}

/** The coverage blockers of the accepted bytes. */
function buildCoverageBlockers(): ElgCoverageManifest['blockers'] {
  return [
    {
      blockerId: 'BLK-BENCHMARK-B0',
      status: 'BLOCKED_EXTERNAL',
      axis: 'benchmark_b0',
      reason: 'no official target-specific B0 benchmark identity exists in the accepted bytes',
      consequence: 'E1 may not publish a benchmark-relative metric; the arms may only be compared to each other',
      substitutionRefused: 'the CSI-300 raw price series is P0 diagnostic and may not be relabelled as B0',
    },
    {
      blockerId: 'BLK-BENCHMARK-B1',
      status: 'BLOCKED_EXTERNAL',
      axis: 'benchmark_b1',
      reason: 'no official target-specific B1 total-return benchmark identity exists in the accepted bytes',
      consequence: 'E1 may not publish a total-return-relative metric',
      substitutionRefused: 'the CSI-300 raw price series is P0 diagnostic and may not be relabelled as B1',
    },
    {
      blockerId: 'BLK-PIT-MEMBERSHIP',
      status: 'BLOCKED_EXTERNAL',
      axis: 'pit_membership',
      reason: 'the accepted universe is a frozen current list of 100 symbols and carries no historical point-in-time membership series',
      consequence:
        'the long-history PIT gate stays closed; only a clearly labelled fixed-universe diagnostic is possible and a current list may never be backfilled',
      substitutionRefused: 'a current list may not be projected backwards into the decision dates',
    },
    {
      blockerId: 'BLK-EXECUTION-TRADE-STATUS',
      status: 'BLOCKED_EXTERNAL',
      axis: 'trade_status',
      reason: 'no accepted row carries an execution-eligibility verdict: every raw bar is signal_input/value_only',
      consequence: 'every execution attempt fails closed and stays in the denominator',
      substitutionRefused: 'a signal bar may never be promoted to an executable bar',
    },
    {
      blockerId: 'BLK-MARKET-RULES',
      status: 'BLOCKED_EXTERNAL',
      axis: 'order_lot_rule|price_limit_rule|regulatory_fee_schedule',
      reason: 'no dated public endpoint yields a lot rule, a price-limit regime or a regulatory fee schedule for the accepted window',
      consequence:
        'no order may be sized, no limit classification may be booked and no dated fee version may be booked; every attempt fails closed',
      substitutionRefused: 'a hardcoded 100-share lot rule and a dated fee guess are forbidden',
    },
  ];
}

/** The canonical bytes of a package file. */
export function packageFileBytes(value: unknown): string {
  return `${canonicalJson(value)}\n`;
}
