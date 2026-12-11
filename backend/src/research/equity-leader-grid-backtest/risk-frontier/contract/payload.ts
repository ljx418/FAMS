/**
 * ELG-ER0 — the canonical payload of the candidate.
 *
 * The payload is the CONTRACT and the SCHEMA of the campaign. It is a pure function of the
 * source: the same source produces the SAME bytes in ANY absolute root, so two
 * independent work roots produce an identical payload and an identical payload tree hash.
 *
 * The payload carries NO economic result. Every artifact of the campaign is a denominator,
 * a formula, a schema or a historical fact of the campaign itself.
 */

import {
  ELG_ER0_ATTEMPT,
  ELG_ER0_CAMPAIGN_ID,
  ELG_ER0_PERMISSIONS,
  ELG_ER0_SCHEMA_VERSION,
  ELG_ER0_STAGE_ID,
  ELG_ER0_STRATEGY_ID,
  canonicalDigest,
  canonicalFileDigest,
} from './canonical.js';
import {
  ELG_ER0_ALLOWED_R1_CHECKPOINT_STATES,
  ELG_ER0_BOUND_INPUTS,
  ELG_ER0_C0_HISTORICAL_IDENTITY,
  ELG_ER0_R1_HISTORICAL_IDENTITY,
  ELG_ER0_CAMPAIGN_PACKAGE,
  ELG_ER0_CHECKPOINT_PATH,
  ELG_ER0_CHECKPOINT_RECEIPT_KEY,
  ELG_ER0_PACKAGE_BASELINE,
  ELG_ER0_REJECTED_E0_MANIFEST,
  ELG_ER0_R1_PRESTART_CHECKPOINT_SHA256,
} from './identity.js';
import { buildArmManifest } from './arms.js';
import { buildMatrixManifest } from './matrix.js';
import { buildDurationSemantics } from './duration.js';
import { buildMetricSpec } from './metrics.js';
import { buildRiskStateMachine } from './risk-state-machine.js';
import { buildTrialLedger } from './trial-ledger.js';
import { buildDataUnitSchema } from './data-units.js';
import {
  ELG_ER0_ARTIFACT_REGISTRY,
  ELG_ER0_SCHEMA_NAMES,
  buildFrozenSchemas,
} from './schemas.js';

/** The relative directory of the frozen schemas inside the payload. */
export const ELG_ER0_PAYLOAD_SCHEMA_DIR = 'schemas';

/** The relative names of the payload contract files. */
export const ELG_ER0_PAYLOAD_CONTRACT_FILES = Object.freeze({
  identities: 'contract/identities.json',
  arms: 'contract/arms.json',
  matrix: 'contract/matrix.json',
  durationSemantics: 'contract/duration-semantics.json',
  metrics: 'contract/metrics.json',
  riskStateMachine: 'contract/risk-state-machine.json',
  trialLedger: 'contract/trial-ledger.json',
  dataUnits: 'contract/data-units.json',
  artifactRegistry: 'contract/artifact-registry.json',
} as const);

/** The identity manifest of the payload. */
export interface ElgEr0IdentityManifest {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly boundInputs: readonly { key: string; path: string; sha256: string }[];
  readonly campaignPackage: readonly { key: string; path: string; sha256: string }[];
  readonly rejectedE0ReadOnlyManifest: { path: string; sha256: string; verificationRule: string };
  readonly packageBaseline: { path: string; sha256: string; reducedSha256: string; rule: string };
  readonly c0HistoricalIdentity: Readonly<Record<string, string>>;
  readonly r1HistoricalIdentity: Readonly<Record<string, string>>;
  readonly checkpointBinding: {
    readonly path: string;
    readonly mutable: true;
    readonly receiptKey: string;
    readonly allowedLifecycleStates: readonly string[];
    readonly packageCommandExactDigest: string;
    readonly rule: string;
  };
  readonly excludedSourcePrefixes: readonly string[];
  readonly permissions: Readonly<Record<string, boolean>>;
  readonly declaration: string;
}

/** Build the identity manifest. */
function buildIdentityManifest(): ElgEr0IdentityManifest {
  return {
    schemaVersion: ELG_ER0_SCHEMA_VERSION,
    strategyId: ELG_ER0_STRATEGY_ID,
    campaignId: ELG_ER0_CAMPAIGN_ID,
    stageId: ELG_ER0_STAGE_ID,
    attempt: ELG_ER0_ATTEMPT,
    boundInputs: Object.entries(ELG_ER0_BOUND_INPUTS)
      .map(([key, entry]) => ({ key, path: entry.path, sha256: entry.sha256 }))
      .sort((left, right) => left.key.localeCompare(right.key)),
    campaignPackage: Object.entries(ELG_ER0_CAMPAIGN_PACKAGE)
      .map(([key, entry]) => ({ key, path: entry.path, sha256: entry.sha256 }))
      .sort((left, right) => left.key.localeCompare(right.key)),
    rejectedE0ReadOnlyManifest: {
      path: ELG_ER0_REJECTED_E0_MANIFEST.path,
      sha256: ELG_ER0_REJECTED_E0_MANIFEST.sha256,
      verificationRule:
        'the manifest bytes, the exact path set and every per-file SHA-256 are verified; no unspecified tree-hash serialization is used',
    },
    packageBaseline: {
      path: ELG_ER0_PACKAGE_BASELINE.path,
      sha256: ELG_ER0_PACKAGE_BASELINE.sha256,
      reducedSha256: ELG_ER0_PACKAGE_BASELINE.reducedSha256,
      rule:
        'the four ER0 script aliases are the only permitted change to the package; R1 adds no alias and changes no parsed field, so the whole-file digest must not move, and the reduced package still hashes to the pinned reduced baseline digest',
    },
    c0HistoricalIdentity: ELG_ER0_C0_HISTORICAL_IDENTITY,
    r1HistoricalIdentity: ELG_ER0_R1_HISTORICAL_IDENTITY,
    checkpointBinding: {
      path: ELG_ER0_CHECKPOINT_PATH,
      mutable: true,
      receiptKey: ELG_ER0_CHECKPOINT_RECEIPT_KEY,
      allowedLifecycleStates: ELG_ER0_ALLOWED_R1_CHECKPOINT_STATES,
      packageCommandExactDigest: ELG_ER0_R1_PRESTART_CHECKPOINT_SHA256,
      rule:
        'the lifecycle checkpoint is mutable: the reusable test and verify commands check its SEMANTIC binding (an allowed R1 lifecycle state and the binding of the immutable activation receipt by its current digest) and never compare its bytes, so a legal checkpoint transition keeps the candidate verifiable; only the package command compares the exact pre-start digest, and only once, before it mutates anything',
    },
    excludedSourcePrefixes: [
      'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3',
      'backend/data/research/dividend-low-vol-stock-v3',
      'backend/src/research/dividend-low-vol-stock-v3',
      'backend/data/gpt-audit/dividend-low-vol-stock-v3',
    ],
    permissions: ELG_ER0_PERMISSIONS,
    declaration:
      'ER0 binds every immutable read-only input by digest and separates it from the mutable lifecycle checkpoint. It mutates no bound input and borrows no identity of another program.',
  };
}

/** The artifact registry manifest of the payload. */
export interface ElgEr0ArtifactRegistryManifest {
  readonly schemaVersion: string;
  readonly strategyId: string;
  readonly campaignId: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly schemaNames: readonly string[];
  readonly artifacts: readonly {
    readonly artifactClass: string;
    readonly schemaName: string;
    readonly producedByStage: string;
    readonly contractReference: string;
  }[];
  readonly dataUnitSchema: {
    readonly artifactClass: string;
    readonly governedBy: string;
    readonly contractReference: string;
  };
  readonly completenessRule:
    'every artifact class the campaign names has exactly one governing schema and one producing stage';
  readonly permissions: Readonly<Record<string, boolean>>;
  readonly declaration: string;
}

/** Build the artifact registry manifest. */
function buildArtifactRegistryManifest(): ElgEr0ArtifactRegistryManifest {
  return {
    schemaVersion: ELG_ER0_SCHEMA_VERSION,
    strategyId: ELG_ER0_STRATEGY_ID,
    campaignId: ELG_ER0_CAMPAIGN_ID,
    stageId: ELG_ER0_STAGE_ID,
    attempt: ELG_ER0_ATTEMPT,
    schemaNames: ELG_ER0_SCHEMA_NAMES,
    artifacts: ELG_ER0_ARTIFACT_REGISTRY,
    dataUnitSchema: {
      artifactClass: 'data_unit',
      governedBy: `${ELG_ER0_PAYLOAD_SCHEMA_DIR}/data-unit.schema.json`,
      contractReference:
        'contract §6 (data closure and evidence profiles) and R1 amendment §5 (the executable discriminated data-unit schema)',
    },
    completenessRule:
      'every artifact class the campaign names has exactly one governing schema and one producing stage',
    permissions: ELG_ER0_PERMISSIONS,
    declaration:
      'ER0 freezes the downstream artifact registry. It produces no artifact instance.',
  };
}

/** One payload file: its relative path and its canonical value. */
export interface ElgEr0PayloadFile {
  readonly relativePath: string;
  readonly value: unknown;
}

/**
 * Build the whole payload of the candidate.
 *
 * The order is the canonical order of the relative paths, so the payload file list is
 * deterministic.
 */
export function buildPayloadFiles(): ElgEr0PayloadFile[] {
  const files: ElgEr0PayloadFile[] = [
    {
      relativePath: ELG_ER0_PAYLOAD_CONTRACT_FILES.identities,
      value: buildIdentityManifest(),
    },
    {
      relativePath: ELG_ER0_PAYLOAD_CONTRACT_FILES.arms,
      value: buildArmManifest({
        schemaVersion: ELG_ER0_SCHEMA_VERSION,
        strategyId: ELG_ER0_STRATEGY_ID,
        campaignId: ELG_ER0_CAMPAIGN_ID,
        stageId: ELG_ER0_STAGE_ID,
        attempt: ELG_ER0_ATTEMPT,
        permissions: ELG_ER0_PERMISSIONS,
      }),
    },
    {
      relativePath: ELG_ER0_PAYLOAD_CONTRACT_FILES.matrix,
      value: buildMatrixManifest({
        schemaVersion: ELG_ER0_SCHEMA_VERSION,
        strategyId: ELG_ER0_STRATEGY_ID,
        campaignId: ELG_ER0_CAMPAIGN_ID,
        stageId: ELG_ER0_STAGE_ID,
        attempt: ELG_ER0_ATTEMPT,
        permissions: ELG_ER0_PERMISSIONS,
      }),
    },
    {
      relativePath: ELG_ER0_PAYLOAD_CONTRACT_FILES.durationSemantics,
      value: buildDurationSemantics({
        schemaVersion: ELG_ER0_SCHEMA_VERSION,
        strategyId: ELG_ER0_STRATEGY_ID,
        campaignId: ELG_ER0_CAMPAIGN_ID,
        stageId: ELG_ER0_STAGE_ID,
        attempt: ELG_ER0_ATTEMPT,
        permissions: ELG_ER0_PERMISSIONS,
      }),
    },
    {
      relativePath: ELG_ER0_PAYLOAD_CONTRACT_FILES.metrics,
      value: buildMetricSpec({
        schemaVersion: ELG_ER0_SCHEMA_VERSION,
        strategyId: ELG_ER0_STRATEGY_ID,
        campaignId: ELG_ER0_CAMPAIGN_ID,
        stageId: ELG_ER0_STAGE_ID,
        attempt: ELG_ER0_ATTEMPT,
        permissions: ELG_ER0_PERMISSIONS,
      }),
    },
    {
      relativePath: ELG_ER0_PAYLOAD_CONTRACT_FILES.riskStateMachine,
      value: buildRiskStateMachine({
        schemaVersion: ELG_ER0_SCHEMA_VERSION,
        strategyId: ELG_ER0_STRATEGY_ID,
        campaignId: ELG_ER0_CAMPAIGN_ID,
        stageId: ELG_ER0_STAGE_ID,
        attempt: ELG_ER0_ATTEMPT,
        permissions: ELG_ER0_PERMISSIONS,
      }),
    },
    {
      relativePath: ELG_ER0_PAYLOAD_CONTRACT_FILES.trialLedger,
      value: buildTrialLedger({
        schemaVersion: ELG_ER0_SCHEMA_VERSION,
        strategyId: ELG_ER0_STRATEGY_ID,
        campaignId: ELG_ER0_CAMPAIGN_ID,
        stageId: ELG_ER0_STAGE_ID,
        attempt: ELG_ER0_ATTEMPT,
        permissions: ELG_ER0_PERMISSIONS,
      }),
    },
    {
      relativePath: ELG_ER0_PAYLOAD_CONTRACT_FILES.dataUnits,
      value: buildDataUnitSchema({
        schemaVersion: ELG_ER0_SCHEMA_VERSION,
        strategyId: ELG_ER0_STRATEGY_ID,
        campaignId: ELG_ER0_CAMPAIGN_ID,
        stageId: ELG_ER0_STAGE_ID,
        attempt: ELG_ER0_ATTEMPT,
        permissions: ELG_ER0_PERMISSIONS,
      }),
    },
    {
      relativePath: ELG_ER0_PAYLOAD_CONTRACT_FILES.artifactRegistry,
      value: buildArtifactRegistryManifest(),
    },
  ];

  for (const schema of buildFrozenSchemas(ELG_ER0_SCHEMA_VERSION)) {
    files.push({
      relativePath: `${ELG_ER0_PAYLOAD_SCHEMA_DIR}/${schema.fileName}`,
      value: schema.schema,
    });
  }

  return files.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
}

/** The digest of the whole payload, independent of the absolute root it was built in. */
export function payloadDigest(files: readonly ElgEr0PayloadFile[]): string {
  return canonicalDigest(
    files.map((file) => ({
      relativePath: file.relativePath,
      sha256: canonicalFileDigest(file.value),
    })),
  );
}
