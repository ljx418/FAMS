/**
 * ELG-RESEARCH-RUNNER — the execution of the frozen cohort.
 *
 * The runner executes the economic modules FROM THE VERIFIED SNAPSHOT. It never imports the
 * mutable working tree copy of the engine and it never re-derives an economic rule: the
 * producer and the verifier of the frozen stage remain the only owners of the economics.
 *
 * The execution is deterministic: the same snapshot produces byte identical artifacts, and
 * two independent processes produce two byte identical roots.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  RunnerSnapshot,
  runnerReverifySnapshot,
  runnerVerifySnapshotTree,
} from './snapshot.js';

/** The backend-relative path of the snapshot source root. */
const SOURCE_PREFIX = 'backend/src/research/equity-leader-grid-backtest/risk-frontier/';

/** The canonical helper of the snapshot. */
export interface RunnerCanonicalModule {
  e3CanonicalBytes: (value: unknown) => Buffer;
  e3CanonicalJson: (value: unknown) => string;
  e3CanonicalDigest: (value: unknown) => string;
}

/** One row of the resolution matrix. */
export interface RunnerMatrixRow {
  readonly caseId: string;
  readonly orderClass: string;
  readonly proposalClass: string;
  readonly fundingClass: string;
  readonly allocationClass: string;
  readonly tier1Before: boolean;
  readonly tier2Before: boolean;
  readonly expectedMember: string;
  readonly expectedOrderState: string | null;
  readonly expectedTier1After: boolean;
  readonly expectedTier2After: boolean;
  readonly expectedReservationDeltaFen: number;
  readonly expectedCashDeltaKind: string;
  readonly persistentReissueRequired: boolean;
}

/** The producer module of the snapshot. */
export interface RunnerEngineModule {
  e3RunFixture: (fixture: unknown) => {
    readonly fixtureId: string;
    readonly sourceFixtureSha256: string;
    readonly journal: {
      readonly fixtureId: string;
      readonly sourceFixtureSha256: string;
      readonly sessionCount: number;
      readonly eventCount: number;
      readonly events: readonly unknown[];
    };
    readonly finalState: unknown;
    readonly sessionStateSha256s: readonly string[];
    readonly events: readonly unknown[];
  };
  e3FinalStateDigest: (state: unknown) => string;
}

/** The resolution module of the snapshot. */
export interface RunnerResolutionModule {
  e3BuildResolutionMatrix: () => readonly RunnerMatrixRow[];
}

/** One check of the independent verification. */
export interface RunnerCheck {
  readonly checkId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** The replay result of the independent verifier. */
export interface RunnerReplayResult {
  readonly ok: boolean;
  readonly checks: readonly RunnerCheck[];
  readonly failedCheckIds: readonly string[];
  readonly state: unknown;
  readonly expectedEventCount: number;
  readonly observedEventCount: number;
  readonly verifiedBoundaryCount: number;
}

/** The independent verifier module of the snapshot. */
export interface RunnerVerifierModule {
  v3ReplayJournal: (fixture: unknown, events: readonly unknown[]) => RunnerReplayResult;
}

/** The closed schema module of the snapshot. */
export interface RunnerSchemaModule {
  v3ValidateClosed: (
    schema: unknown,
    value: unknown,
    at?: string,
  ) => { readonly ok: boolean; readonly errors: readonly string[] };
  V3_FIXTURE_SCHEMA: unknown;
}

/** The modules that the runner executes from the snapshot. */
export interface RunnerSnapshotModules {
  readonly canonical: RunnerCanonicalModule;
  readonly engine: RunnerEngineModule;
  readonly resolution: RunnerResolutionModule;
  readonly verifier: RunnerVerifierModule;
  readonly schemas: RunnerSchemaModule;
}

/** The rejection of an execution that is not trusted. */
export class RunnerExecutionError extends Error {
  constructor(readonly rule: string, detail: string) {
    super(`EXECUTION_REJECTED ${rule}: ${detail}`);
    this.name = 'RunnerExecutionError';
  }
}

/** The absolute path of one snapshot module. */
function snapshotModulePath(snapshot: RunnerSnapshot, relativePath: string): string {
  const path = resolve(snapshot.sourceRoot, relativePath);
  if (!existsSync(path)) {
    throw new RunnerExecutionError('snapshot-missing', `the snapshot lacks ${relativePath}`);
  }
  return path;
}

/**
 * Load the economic modules FROM THE SNAPSHOT.
 *
 * The dynamic import is the mechanism that binds the execution to the verified copy: the
 * working tree copy of the engine is never loaded by the runner.
 */
export async function runnerLoadSnapshotModules(
  snapshot: RunnerSnapshot,
  expected?: {
    readonly inputManifestSha256: string;
    readonly sourceManifestSha256: string;
  },
): Promise<RunnerSnapshotModules> {
  // The tree of the snapshot is verified BEFORE the first byte of it is executed: a
  // tampered top level file must never be loaded.
  const tree = runnerVerifySnapshotTree(snapshot, expected);
  if (!tree.ok) {
    throw new RunnerExecutionError('snapshot-tree', tree.violations.join('; '));
  }
  const digests = runnerReverifySnapshot(snapshot);
  if (digests.length > 0) {
    throw new RunnerExecutionError('snapshot-drift', digests.join('; '));
  }
  const importOf = async (relativePath: string): Promise<Record<string, unknown>> => {
    const path = snapshotModulePath(snapshot, relativePath);
    return (await import(pathToFileURL(path).href)) as Record<string, unknown>;
  };
  const canonical = await importOf(`${SOURCE_PREFIX}shared-v3/canonical.ts`);
  const engine = await importOf(`${SOURCE_PREFIX}engine-v3/runner.ts`);
  const resolution = await importOf(`${SOURCE_PREFIX}engine-v3/resolution.ts`);
  const verifier = await importOf(`${SOURCE_PREFIX}verifier-v3/replay.ts`);
  const schemas = await importOf(`${SOURCE_PREFIX}verifier-v3/schemas.ts`);
  return {
    canonical: canonical as unknown as RunnerCanonicalModule,
    engine: engine as unknown as RunnerEngineModule,
    resolution: resolution as unknown as RunnerResolutionModule,
    verifier: verifier as unknown as RunnerVerifierModule,
    schemas: schemas as unknown as RunnerSchemaModule,
  };
}

/** The journal entry of one executed fixture. */
export interface RunnerJournalEntry {
  readonly fixtureId: string;
  readonly sourceFixtureSha256: string;
  readonly sessionCount: number;
  readonly eventCount: number;
  readonly events: readonly unknown[];
}

/** The outcome of one cohort execution. */
export interface RunnerCohortResult {
  readonly mode: string;
  readonly fixtureIds: readonly string[];
  readonly journal: readonly RunnerJournalEntry[];
  readonly finalStates: readonly { readonly fixtureId: string; readonly finalState: unknown }[];
  readonly sessionStates: readonly {
    readonly fixtureId: string;
    readonly sessionStateSha256s: readonly string[];
  }[];
  readonly counts: Readonly<Record<string, number>>;
  readonly journalArtifact: unknown;
  readonly finalStateArtifact: unknown;
  readonly sessionStateArtifact: unknown;
}

/**
 * Execute the thirteen fixtures of the cohort from the snapshot.
 *
 * The function writes the three root artifacts under the output root and it returns the
 * cohort result. The output root MUST lie under the mode root that the context registered.
 */
export async function runnerRunCohort(
  snapshot: RunnerSnapshot,
  modules: RunnerSnapshotModules,
  options: {
    readonly mode: string;
    readonly attempt: string;
    readonly outputRoot: string;
    readonly stageId: string;
  },
): Promise<RunnerCohortResult> {
  const before = runnerReverifySnapshot(snapshot);
  if (before.length > 0) {
    throw new RunnerExecutionError('snapshot-drift', before.join('; '));
  }
  const fixtureDirectory = resolve(snapshot.inputRoot, 'fixtures');
  const fixtureIds = [...snapshot.inputManifest.fixtures]
    .map((row) => row.relativePath.slice('fixtures/'.length).replace(/\.json$/u, ''))
    .sort();
  const journal: RunnerJournalEntry[] = [];
  const finalStates: { fixtureId: string; finalState: unknown }[] = [];
  const sessionStates: { fixtureId: string; sessionStateSha256s: readonly string[] }[] = [];
  const counts: Record<string, number> = {
    fixtureCount: 0,
    eventCount: 0,
    fillCommitCount: 0,
    noFillCount: 0,
    terminatedCount: 0,
    lotCount: 0,
    chainCount: 0,
    allocationCount: 0,
    sessionCloseCount: 0,
    companyActionCount: 0,
  };
  for (const fixtureId of fixtureIds) {
    const path = resolve(fixtureDirectory, `${fixtureId}.json`);
    const raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
    const schema = modules.schemas.v3ValidateClosed(modules.schemas.V3_FIXTURE_SCHEMA, raw);
    if (!schema.ok) {
      throw new RunnerExecutionError(
        'fixture-schema',
        `the fixture ${fixtureId} is refused: ${schema.errors.slice(0, 3).join('; ')}`,
      );
    }
    const result = modules.engine.e3RunFixture(raw);
    if (result.fixtureId !== fixtureId) {
      throw new RunnerExecutionError(
        'fixture-identity',
        `the fixture ${fixtureId} produced the identity ${result.fixtureId}`,
      );
    }
    journal.push({
      fixtureId: result.fixtureId,
      sourceFixtureSha256: result.sourceFixtureSha256,
      sessionCount: result.journal.sessionCount,
      eventCount: result.journal.eventCount,
      events: result.journal.events,
    });
    finalStates.push({ fixtureId: result.fixtureId, finalState: result.finalState });
    sessionStates.push({
      fixtureId: result.fixtureId,
      sessionStateSha256s: result.sessionStateSha256s,
    });
    counts.fixtureCount += 1;
    counts.eventCount += result.events.length;
    counts.fillCommitCount += result.events.filter(
      (event) => (event as { kind?: string }).kind === 'ORDER_FILL_COMMITTED',
    ).length;
    counts.noFillCount += result.events.filter(
      (event) => (event as { kind?: string }).kind === 'ORDER_NO_FILL_TERMINATED',
    ).length;
    counts.terminatedCount += result.events.filter(
      (event) => (event as { kind?: string }).kind === 'ORDER_TERMINATED',
    ).length;
    counts.companyActionCount += result.events.filter(
      (event) => (event as { kind?: string }).kind === 'COMPANY_ACTION_APPLIED',
    ).length;
  }
  const finalStateRows = finalStates as { fixtureId: string; finalState: unknown }[];
  counts.lotCount = finalStateRows.reduce(
    (total, row) =>
      total +
      (((row.finalState as { lots?: unknown[] }).lots ?? []) as unknown[]).length,
    0,
  );
  counts.chainCount = finalStateRows.reduce(
    (total, row) =>
      total +
      (((row.finalState as { chains?: unknown[] }).chains ?? []) as unknown[]).length,
    0,
  );
  counts.sessionCloseCount = finalStateRows.reduce(
    (total, row) =>
      total +
      (((row.finalState as { sessionCloses?: unknown[] }).sessionCloses ?? []) as unknown[]).length,
    0,
  );
  counts.allocationCount = journal.reduce((total, entry) => {
    let inner = 0;
    for (const event of entry.events) {
      const allocations = (event as { payload?: { allocations?: unknown[] } }).payload?.allocations;
      inner += (allocations ?? []).length;
    }
    return total + inner;
  }, 0);

  const sortedJournal = [...journal].sort((left, right) =>
    left.fixtureId < right.fixtureId ? -1 : left.fixtureId > right.fixtureId ? 1 : 0,
  );
  const sortedFinalStates = [...finalStates].sort((left, right) =>
    left.fixtureId < right.fixtureId ? -1 : left.fixtureId > right.fixtureId ? 1 : 0,
  );
  const sortedSessionStates = [...sessionStates].sort((left, right) =>
    left.fixtureId < right.fixtureId ? -1 : left.fixtureId > right.fixtureId ? 1 : 0,
  );
  const journalArtifact = {
    schemaVersion: 'elg.runner.journal.v1',
    stageId: options.stageId,
    attempt: options.attempt,
    mode: options.mode,
    fixtureCount: sortedJournal.length,
    fixtureManifestSha256: modules.canonical.e3CanonicalDigest(snapshot.inputManifest),
    sourceManifestSha256: modules.canonical.e3CanonicalDigest(snapshot.sourceManifest),
    counts,
    journal: sortedJournal,
  };
  const finalStateArtifact = {
    schemaVersion: 'elg.runner.final-state.v1',
    stageId: options.stageId,
    attempt: options.attempt,
    mode: options.mode,
    fixtures: sortedFinalStates,
  };
  const sessionStateArtifact = {
    schemaVersion: 'elg.runner.session-states.v1',
    stageId: options.stageId,
    attempt: options.attempt,
    mode: options.mode,
    fixtures: sortedSessionStates,
  };
  mkdirSync(options.outputRoot, { recursive: true });
  writeFileSync(resolve(options.outputRoot, 'journal.json'), modules.canonical.e3CanonicalBytes(journalArtifact));
  writeFileSync(
    resolve(options.outputRoot, 'final-state.json'),
    modules.canonical.e3CanonicalBytes(finalStateArtifact),
  );
  writeFileSync(
    resolve(options.outputRoot, 'session-states.json'),
    modules.canonical.e3CanonicalBytes(sessionStateArtifact),
  );
  const after = runnerReverifySnapshot(snapshot);
  if (after.length > 0) {
    throw new RunnerExecutionError('snapshot-drift', after.join('; '));
  }
  return {
    mode: options.mode,
    fixtureIds: sortedJournal.map((entry) => entry.fixtureId),
    journal: sortedJournal,
    finalStates: sortedFinalStates,
    sessionStates: sortedSessionStates,
    counts,
    journalArtifact,
    finalStateArtifact,
    sessionStateArtifact,
  };
}
