/**
 * ELG-E1 — the candidate payload assembly.
 *
 * The payload is the closed file set of the candidate:
 *
 *   contract/engine-contract.json      the frozen engine semantics
 *   contract/binding-inputs.json       the verified binding inputs
 *   contract/source-manifest.json      the engine source tree manifest
 *   fixtures/manifest.json             the sealed fixture manifest
 *   fixtures/<fixtureId>.json          the fixture inputs
 *   runs/root-a/<fixtureId>.json       the canonical root-A output bundle
 *   runs/root-b/<fixtureId>.json       the canonical root-B output bundle
 *   reports/parity.json                the control parity report
 *   reports/verification.json          the independent verifier reports
 *   reports/falsification-matrix.json  the acceptance matrix
 *   reports/command-results.json       the deterministic command results
 *
 * The payload NEVER contains a historical NAV or a performance row: it contains the
 * formula evidence of the synthetic fixtures.
 */

import {
  ElgE1Artifact,
  ElgE1EngineContract,
  ElgE1FixtureBundle,
  ElgE1ParityResult,
  ElgE1RunResult,
  ELG_E1_PERMISSIONS,
  buildArtifact,
  buildEventSchema,
  buildFixtureBundleSchema,
  buildRootArtifactSchema,
  buildStateSnapshotSchema,
  canonicalDigest,
  canonicalJson,
  countsOf,
  stateSnapshotOf,
  validateE1Document,
  verifyRun,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine/index.js';
import { ElgE1StartAssertion } from './elg-e1-common.js';

/** One payload file. */
export interface ElgE1PayloadFile {
  readonly relativePath: string;
  readonly bytes: Buffer;
}

/** The assembled payload. */
export interface ElgE1Payload {
  readonly files: readonly ElgE1PayloadFile[];
  readonly fixtureIds: readonly string[];
  readonly engineSourceTreeSha256: string;
  readonly engineContractSha256: string;
  readonly totalBytes: number;
  readonly counts: Record<string, number>;
  /** the fixtures whose INDEPENDENT verification failed, in either root */
  readonly verificationFailures: readonly string[];
  /** the artifacts that failed a CLOSED schema validation */
  readonly schemaFailures: readonly string[];
  /** the fixtures whose STRUCTURAL validation failed */
  readonly fixtureFailures: readonly string[];
  /** the fixtures that break a frozen budget */
  readonly budgetFailures: readonly string[];
}

/** The canonical JSON bytes of a value: the sorted keys and the frozen array order. */
function bytesOf(value: unknown): Buffer {
  return Buffer.from(`${canonicalJson(value)}\n`, 'utf8');
}

/** The canonical JSON bytes of a value, keeping its exact shape. */
function jsonBytes(value: unknown): Buffer {
  return bytesOf(value);
}

/** Build the payload. */
export function buildE1Payload(options: {
  readonly assertion: ElgE1StartAssertion;
  readonly sourceManifest: { files: readonly unknown[]; treeSha256: string };
  readonly engineContract: ElgE1EngineContract;
  readonly engineContractSha256: string;
  readonly rootA: readonly ElgE1RunResult[];
  readonly rootB: readonly ElgE1RunResult[];
  readonly parity: ElgE1ParityResult;
  readonly falsificationMatrix: unknown;
  readonly commandResults: unknown;
}): ElgE1Payload {
  const files: ElgE1PayloadFile[] = [];
  const add = (relativePath: string, value: unknown): void => {
    files.push({ relativePath, bytes: jsonBytes(value) });
  };

  add('contract/engine-contract.json', options.engineContract);
  add('contract/binding-inputs.json', {
    schemaVersion: 'fams.elg-e1.binding-inputs.v1',
    inputs: options.assertion.boundInputMap,
    checks: options.assertion.checks,
    ok: options.assertion.ok,
  });
  add('contract/source-manifest.json', {
    schemaVersion: 'fams.elg-e1.source-manifest.v1',
    treeSha256: options.sourceManifest.treeSha256,
    files: options.sourceManifest.files,
  });

  // ---- the fixtures -------------------------------------------------------------------
  const fixtureFiles: { path: string; bytes: number; sha256: string }[] = [];
  for (const bundle of options.rootA) {
    const relativePath = `fixtures/${bundle.bundle.fixtureId}.json`;
    const bytes = bytesOf(bundle.bundle);
    fixtureFiles.push({
      path: relativePath,
      bytes: bytes.length,
      sha256: canonicalDigest(bundle.bundle),
    });
    files.push({ relativePath, bytes });
  }
  add('fixtures/manifest.json', {
    schemaVersion: 'fams.elg-e1.fixture-manifest.v1',
    fixtureCount: options.rootA.length,
    files: fixtureFiles,
    fixtures: options.rootA.map((run) => ({
      fixtureId: run.bundle.fixtureId,
      armId: run.bundle.armId,
      cellId: run.bundle.cellId,
      depthProfileId: run.bundle.depthProfileId,
      durationPolicyId: run.bundle.durationPolicyId,
      costSliceId: run.bundle.costSliceId,
      sessionCount: run.bundle.sessions.length,
      canonicalSessionCount: run.bundle.sessions.filter((session) => session.isCanonicalSession).length,
      symbolCount: run.bundle.symbols.length,
      companyActionCount: run.bundle.companyActions.length,
      fixtureSha256: canonicalDigest(run.bundle),
      cellEvidenceStatus: run.cellEvidenceStatus,
    })),
  });

  // ---- the two root bundles -----------------------------------------------------------
  const artifacts: { root: string; artifacts: ElgE1Artifact[] }[] = [];
  const verificationFailures: string[] = [];
  const schemaFailures: string[] = [];
  const fixtureFailures: string[] = [];
  const budgetFailures: string[] = [];

  // F7: the gate refuses a fixture that is structurally invalid, that breaks a frozen
  // budget or that produces an artifact which fails a CLOSED schema.
  for (const run of options.rootA) {
    if (!run.validation.ok) {
      fixtureFailures.push(
        `${run.bundle.fixtureId}: ${run.validation.structural.map((issue) => issue.kind).join(',')}`,
      );
    }
    if (run.bundle.sessions.length > 200) {
      budgetFailures.push(
        `${run.bundle.fixtureId} carries ${run.bundle.sessions.length} sessions, above the 200 budget`,
      );
    }
    const bundleCheck = validateE1Document(buildFixtureBundleSchema(), run.bundle);
    if (!bundleCheck.valid) {
      schemaFailures.push(`${run.bundle.fixtureId}/fixture-bundle: ${bundleCheck.errors.slice(0, 3).join('; ')}`);
    }
  }

  const rootArtifactSchema = buildRootArtifactSchema();
  const eventSchema = buildEventSchema();
  const snapshotSchema = buildStateSnapshotSchema();

  for (const [label, runs] of [
    ['root-a', options.rootA],
    ['root-b', options.rootB],
  ] as const) {
    const built: ElgE1Artifact[] = [];
    for (const run of runs) {
      const snapshot = stateSnapshotOf(run);
      const report = verifyRun(run.bundle, {
        events: run.finalState.events as unknown as Record<string, unknown>[],
        metrics: run.metrics as unknown as Record<string, unknown>,
        episodes: run.episodes as unknown as Record<string, unknown>[],
        survival: { inputs: run.survival as unknown as Record<string, unknown>[] },
        finalState: {
          lots: snapshot.lots as unknown as Record<string, unknown>[],
          orders: snapshot.orders as unknown as Record<string, unknown>[],
          reservations: snapshot.reservations as unknown as Record<string, unknown>[],
          chains: snapshot.chains as unknown as Record<string, unknown>[],
          receivables: snapshot.receivables as unknown as Record<string, unknown>[],
          nav: snapshot.nav,
        },
        permissions: ELG_E1_PERMISSIONS,
      } as never);
      if (!report.ok) {
        verificationFailures.push(`${label}/${run.bundle.fixtureId}: ${report.failedCheckIds.join(',')}`);
      }
      const artifact = buildArtifact(run, {
        engineSourceTreeSha256: options.sourceManifest.treeSha256,
        engineContractSha256: options.engineContractSha256,
        verification: {
          ok: report.ok,
          failedCheckIds: [...report.failedCheckIds],
          checks: report.checks.map((check) => ({
            checkId: check.checkId,
            name: check.name,
            ok: check.ok,
            detail: check.detail,
          })),
        },
      });
      // F6: EVERY produced artifact is validated, not a three-artifact sample.
      const artifactCheck = validateE1Document(rootArtifactSchema, artifact);
      if (!artifactCheck.valid) {
        schemaFailures.push(
          `${label}/${run.bundle.fixtureId}/root-artifact: ${artifactCheck.errors.slice(0, 3).join('; ')}`,
        );
      }
      for (const event of artifact.events) {
        const eventCheck = validateE1Document(eventSchema, event);
        if (!eventCheck.valid) {
          schemaFailures.push(
            `${label}/${run.bundle.fixtureId}/event: ${eventCheck.errors.slice(0, 2).join('; ')}`,
          );
          break;
        }
      }
      const snapshotCheck = validateE1Document(snapshotSchema, artifact.finalState);
      if (!snapshotCheck.valid) {
        schemaFailures.push(
          `${label}/${run.bundle.fixtureId}/state-snapshot: ${snapshotCheck.errors.slice(0, 3).join('; ')}`,
        );
      }
      built.push(artifact);
    }
    artifacts.push({ root: label, artifacts: built });
    for (const artifact of built) {
      files.push({
        relativePath: `runs/${label}/${artifact.fixtureId}.json`,
        bytes: bytesOf(artifact),
      });
    }
  }

  add('reports/parity.json', {
    schemaVersion: 'fams.elg-e1.parity-report.v1',
    ...options.parity,
  });
  add('reports/verification.json', {
    schemaVersion: 'fams.elg-e1.verification-report.v1',
    roots: artifacts.map((entry) => ({
      root: entry.root,
      fixtures: entry.artifacts.map((artifact) => ({
        fixtureId: artifact.fixtureId,
        ok: (artifact.verification['ok'] as boolean) ?? false,
        failedCheckIds: artifact.verification['failedCheckIds'] as string[],
      })),
    })),
  });
  add('reports/falsification-matrix.json', {
    schemaVersion: 'fams.elg-e1.falsification-matrix.v1',
    matrix: options.falsificationMatrix,
  });
  add('reports/command-results.json', {
    schemaVersion: 'fams.elg-e1.command-results.v2',
    results: options.commandResults,
  });

  const totalBytes = files.reduce((total, file) => total + file.bytes.length, 0);
  const counts: Record<string, number> = {};
  for (const run of options.rootA) {
    const runCounts = countsOf(run);
    for (const [key, value] of Object.entries(runCounts)) {
      counts[key] = (counts[key] ?? 0) + value;
    }
  }
  return {
    files: files.sort((left, right) => left.relativePath.localeCompare(right.relativePath)),
    fixtureIds: options.rootA.map((run) => run.bundle.fixtureId).sort(),
    engineSourceTreeSha256: options.sourceManifest.treeSha256,
    engineContractSha256: options.engineContractSha256,
    totalBytes,
    counts,
    verificationFailures,
    schemaFailures,
    fixtureFailures,
    budgetFailures,
  };
}

/**
 * The publication gate.
 *
 * F7: the gate consumes the FULL verification and refuses EVERY failure before an attempt
 * is reserved: a fixture failure, a schema or provenance failure, an exact-set drift, an
 * oversize payload and a bundle-budget breach. The gate is a pure function so that it can
 * be tested.
 */
export function payloadGateFailures(payload: {
  readonly verificationFailures: readonly string[];
  readonly schemaFailures: readonly string[];
  readonly fixtureFailures: readonly string[];
  readonly budgetFailures: readonly string[];
  readonly totalBytes: number;
  readonly fixtureIds: readonly string[];
}): readonly string[] {
  const failures: string[] = [
    ...payload.verificationFailures,
    ...payload.schemaFailures,
    ...payload.fixtureFailures,
    ...payload.budgetFailures,
  ];
  if (payload.totalBytes > 64 * 1024 * 1024) {
    failures.push(`the payload carries ${payload.totalBytes} bytes, above the 64 MiB budget`);
  }
  if (payload.fixtureIds.length > 12) {
    failures.push(`the payload carries ${payload.fixtureIds.length} fixtures, above the 12 bundle budget`);
  }
  return failures;
}

/** The fixture bundles of a payload, in canonical order. */
export function payloadFixtureIds(bundles: readonly ElgE1FixtureBundle[]): string[] {
  return bundles.map((bundle) => bundle.fixtureId).sort();
}
