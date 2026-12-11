/**
 * ELG-E2 — the producer's run command.
 *
 * This is the PRODUCER CLI entrypoint. It converts the sealed diagnostic fixtures into the
 * E2 fixture format, runs the event-sourced engine over every fixture and writes the
 * journal, the final state, the per-session state digests, the fixture files and the
 * fixture manifest into a disposable work root.
 *
 * The command is deterministic: two independent roots produce byte-identical files.
 *
 * Usage: `elg-e2-run.ts --root=data/research/equity-leader-grid-backtest/work/ELG-E2/root-a`
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  E2_FINAL_STATE_BUNDLE_SCHEMA,
  E2_FIXTURE_MANIFEST_SCHEMA,
  E2_FIXTURE_SCHEMA,
  E2_HAND_VECTORS,
  E2HandVector,
  E2Fixture,
  E2_LIMITATIONS,
  E2_PERMISSIONS,
  E2_ROOT_ARTIFACT_SCHEMA,
  E2_SESSION_STATE_BUNDLE_SCHEMA,
  E2ObjectSchema,
  convertDiagnosticFixture,
  e2RunFixture,
  validateE2JournalPayloads,
  validateE2Schema,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/index.js';
import {
  E2_ATTEMPT,
  E2_CONTRACT_SHA256,
  E2_DIAGNOSTIC_HASHES,
  E2_DIAGNOSTIC_ROOT,
  E2_STAGE_ID,
  buildSourceManifest,
  canonicalBytes,
  e2ProducerClosureFiles,
  runStartAssertion,
  runProducerSourceGuard,
  say,
  sha256File,
} from './elg-e2-common.js';

/** The argument of one named command-line flag. */
function argumentOf(name: string): string | null {
  for (const argument of process.argv.slice(2)) {
    if (argument.startsWith(`--${name}=`)) return argument.slice(name.length + 3);
  }
  return null;
}

/** The diagnostic fixture names, in the canonical order. */
const DIAGNOSTIC_FIXTURES: readonly string[] = Object.freeze(
  Object.keys(E2_DIAGNOSTIC_HASHES)
    .filter((name) => name !== 'manifest.json')
    .sort(),
);

/**
 * The digest of the producer source tree.
 *
 * The root artifact binds the exact producer source that produced it. The digest is
 * computed from the files on the disk, so two independent roots carry the same value.
 *
 * The digest covers EXACTLY the producer closure: `engine-v2/**` plus the producer CLI
 * entrypoints. The verifier and the test entrypoints belong to the other closure and are
 * never part of the producer digest.
 */
function producerSourceTreeSha256(): string {
  return buildSourceManifest('producer', e2ProducerClosureFiles()).treeSha256;
}

/**
 * Write one artifact after it has passed its CLOSED schema.
 *
 * The producer never writes an artifact that its own declared schema rejects: the schema is
 * executed first and a violation stops the run before any byte reaches the disk.
 */
function writeValidated(
  root: string,
  relativePath: string,
  value: unknown,
  schema: E2ObjectSchema,
): void {
  const result = validateE2Schema(schema, value);
  if (!result.valid) {
    throw new Error(
      `the artifact ${relativePath} violates its closed schema: ${result.errors.slice(0, 5).join('; ')}`,
    );
  }
  writeFileSync(resolve(root, relativePath), canonicalBytes(value));
}

/** Run the producer over every diagnostic fixture and write the work root. */
function main(): void {
  const rootArgument = argumentOf('root');
  if (rootArgument === null) {
    say('BLOCKED_ARGUMENTS the --root argument is required');
    process.exitCode = 2;
    return;
  }
  const root = resolve(rootArgument);
  const assertion = runStartAssertion();
  if (!assertion.ok) {
    for (const check of assertion.checks) {
      if (!check.ok) say(`FAIL ${check.checkId} ${check.name} :: ${check.detail}`);
    }
    say(`BLOCKED_INPUT_DRIFT ${assertion.drifted.join(',')}`);
    process.exitCode = 2;
    return;
  }
  say(`PASS the start assertion over ${assertion.checks.length} bound checks`);

  // ---- the source guard, BEFORE the fixture execution ---------------------------------------
  const sourceGuard = runProducerSourceGuard();
  if (!sourceGuard.ok) {
    say('BLOCKED_SOURCE_GUARD the producer closure declares an undeclared or forbidden dependency');
    process.exitCode = 2;
    return;
  }

  mkdirSync(resolve(root, 'fixtures'), { recursive: true });

  const journalFixtures: Record<string, unknown>[] = [];
  const stateFixtures: Record<string, unknown>[] = [];
  const sessionFixtures: Record<string, unknown>[] = [];
  const manifestFixtures: Record<string, unknown>[] = [];

  const explicit = process.argv
    .slice(2)
    .filter((argument) => argument.startsWith('--fixture='))
    .map((argument) => argument.slice('--fixture='.length));

  const sources: { readonly fixture: E2Fixture; readonly sourceSha256: string }[] = [];
  if (explicit.length > 0) {
    for (const path of explicit) {
      const absolute = resolve(path);
      const fixture = JSON.parse(readFileSync(absolute, 'utf8')) as E2Fixture;
      sources.push({ fixture, sourceSha256: sha256File(absolute) });
    }
  } else {
    for (const name of DIAGNOSTIC_FIXTURES) {
      const absolute = resolve(E2_DIAGNOSTIC_ROOT, name);
      const observed = sha256File(absolute);
      const expected = E2_DIAGNOSTIC_HASHES[name]!;
      if (observed !== expected) {
        say(`BLOCKED_INPUT_DRIFT the diagnostic fixture ${name} carries ${observed}`);
        process.exitCode = 2;
        return;
      }
      const relativePath = `backend/data/research/equity-leader-grid-backtest/runs/ELG-E1/CODEX_FIX/fb20f151467980052d5d1ecba61012ce581766fa639dc5efff61cbf8ebfcc62c/fixtures/${name}`;
      sources.push({
        fixture: convertDiagnosticFixture(absolute, relativePath),
        sourceSha256: observed,
      });
    }
  }

  for (const source of sources) {
    const fixture = source.fixture;
    const result = e2RunFixture(fixture);

    writeValidated(root, `fixtures/${fixture.fixtureId}.json`, fixture, E2_FIXTURE_SCHEMA);

    journalFixtures.push({
      fixtureId: fixture.fixtureId,
      sourceFixtureSha256: fixture.sourceFixtureSha256,
      sourceFileSha256: source.sourceSha256,
      sessionCount: fixture.sessions.length,
      eventCount: result.events.length,
      events: result.events,
    });
    stateFixtures.push({
      fixtureId: fixture.fixtureId,
      finalState: result.finalState,
    });
    sessionFixtures.push({
      fixtureId: fixture.fixtureId,
      sessionStateSha256s: result.sessionStateSha256s,
    });
    const vectors = E2_HAND_VECTORS.filter((vector: E2HandVector) => vector.fixtureId === fixture.fixtureId);
    manifestFixtures.push({
      fixtureId: fixture.fixtureId,
      sourceFixturePath: fixture.sourceFixturePath,
      sourceFixtureSha256: fixture.sourceFixtureSha256,
      armId: fixture.armId,
      cellId: fixture.cellId,
      depthProfileId: fixture.depthProfileId,
      durationPolicyId: fixture.durationPolicyId,
      costSliceId: fixture.costSliceId,
      sessionCount: fixture.sessions.length,
      canonicalSessionCount: fixture.sessions.filter((session) => session.isCanonicalSession).length,
      companyActionCount: fixture.sessions.reduce(
        (total, session) => total + session.companyActionFacts.length,
        0,
      ),
      expectedVectorIds: fixture.sessions.map((session) => session.expectedVectorId),
      handVectors: vectors,
    });
    say(
      `fixture ${fixture.fixtureId} sessions=${fixture.sessions.length} events=${result.events.length}`,
    );
  }

  // The counts of the root artifact.
  const counts = {
    fixtureCount: journalFixtures.length,
    sessionCount: journalFixtures.reduce(
      (total, entry) => total + (entry['sessionCount'] as number),
      0,
    ),
    eventCount: journalFixtures.reduce((total, entry) => total + (entry['eventCount'] as number), 0),
    orderCount: 0,
    attemptCount: 0,
    fillCount: 0,
    buyFillCount: 0,
    sellFillCount: 0,
    allocationCount: 0,
    owningChainDeltaCount: 0,
    lotCount: 0,
    chainCount: 0,
    chainCreationCount: 0,
    chainStateChangeCount: 0,
    companyActionCount: 0,
    receivableCount: 0,
    liabilityCount: 0,
    reservationCount: 0,
    appliedActionCount: 0,
    positionPolicyCount: 0,
    riskStateCount: 0,
    sessionCloseCount: 0,
    attemptOutcomeCount: 0,
    blockedAttemptCount: 0,
  };
  for (const entry of journalFixtures) {
    for (const event of entry['events'] as { kind: string; payload: Record<string, unknown> }[]) {
      if (event.kind === 'ORDER_CREATED') counts.orderCount += 1;
      if (event.kind === 'ATTEMPT_RECORDED') {
        counts.attemptCount += 1;
        const outcome = event.payload['outcome'];
        if (outcome === 'BLOCKED' || outcome === 'NO_FILL') counts.blockedAttemptCount += 1;
        else counts.attemptOutcomeCount += 1;
      }
      if (event.kind === 'BUY_FILL_APPLIED') {
        counts.fillCount += 1;
        counts.buyFillCount += 1;
      }
      if (event.kind === 'SELL_FILL_APPLIED') {
        counts.fillCount += 1;
        counts.sellFillCount += 1;
        counts.allocationCount += ((event.payload['allocations'] as unknown[]) ?? []).length;
        counts.owningChainDeltaCount +=
          ((event.payload['owningChainDeltas'] as unknown[]) ?? []).length;
      }
      if (event.kind === 'CHAIN_CREATED') counts.chainCreationCount += 1;
      if (event.kind === 'CHAIN_STATE_CHANGED') counts.chainStateChangeCount += 1;
      if (event.kind === 'COMPANY_ACTION_APPLIED') counts.companyActionCount += 1;
      if (event.kind === 'SESSION_CLOSED') counts.sessionCloseCount += 1;
    }
  }
  // The state rows are SUMMED over the whole cohort: the count of one fixture never
  // overwrites the count of the cohort.
  for (const entry of stateFixtures) {
    const state = entry['finalState'] as {
      readonly lots: readonly unknown[];
      readonly chains: readonly unknown[];
      readonly receivables: readonly unknown[];
      readonly liabilities: readonly unknown[];
      readonly orders: readonly unknown[];
      readonly attempts: readonly unknown[];
      readonly fills: readonly unknown[];
      readonly reservations: readonly unknown[];
      readonly appliedActions: readonly unknown[];
      readonly positionPolicies: readonly unknown[];
      readonly riskStates: readonly unknown[];
      readonly sessionCloses: readonly unknown[];
    };
    counts.lotCount += state.lots.length;
    counts.chainCount += state.chains.length;
    counts.receivableCount += state.receivables.length;
    counts.liabilityCount += state.liabilities.length;
    counts.reservationCount += state.reservations.length;
    counts.appliedActionCount += state.appliedActions.length;
    counts.positionPolicyCount += state.positionPolicies.length;
    counts.riskStateCount += state.riskStates.length;
  }

  // The frozen fixture manifest is written first, so the root artifact can bind its digest.
  const fixtureManifestPath = resolve(root, 'fixtures/fixture-manifest.json');
  writeValidated(
    root,
    'fixtures/fixture-manifest.json',
    {
      schemaVersion: 'fams.elg-e2.fixture-manifest.v1',
      stageId: E2_STAGE_ID,
      attempt: E2_ATTEMPT,
      contractSha256: E2_CONTRACT_SHA256,
      diagnosticRoot:
        'backend/data/research/equity-leader-grid-backtest/runs/ELG-E1/CODEX_FIX/fb20f151467980052d5d1ecba61012ce581766fa639dc5efff61cbf8ebfcc62c/fixtures',
      diagnosticFiles: Object.keys(E2_DIAGNOSTIC_HASHES)
        .sort()
        .map((name) => ({
          path: `fixtures/${name}`,
          sha256: E2_DIAGNOSTIC_HASHES[name]!,
        })),
      fixtureCount: manifestFixtures.length,
      fixtures: manifestFixtures,
    },
    E2_FIXTURE_MANIFEST_SCHEMA,
  );

  // The root artifact carries exactly the fields of the closed root artifact schema of
  // contract §15. The two sibling files carry the final state and the session state
  // digests on their own, so the file set of §15 is exact.
  const rootArtifact = {
      schemaVersion: 'fams.elg-e2.root-artifact.v1',
      stageId: E2_STAGE_ID,
      attempt: E2_ATTEMPT,
      fixtureManifestSha256: sha256File(fixtureManifestPath),
      sourceClosureSha256: producerSourceTreeSha256(),
      permissions: E2_PERMISSIONS,
      counts,
      journal: journalFixtures,
      finalState: stateFixtures,
      sessionStateSha256s: sessionFixtures,
      limitations: E2_LIMITATIONS,
  };
  const payloadResult = validateE2JournalPayloads(
    journalFixtures.flatMap((entry) => entry['events'] as { kind: string; payload: unknown }[]),
  );
  if (!payloadResult.valid) {
    throw new Error(
      `the event payloads violate their closed schemas: ${payloadResult.errors.slice(0, 5).join('; ')}`,
    );
  }
  writeValidated(root, 'journal.json', rootArtifact, E2_ROOT_ARTIFACT_SCHEMA);
  writeValidated(
    root,
    'final-state.json',
    {
      schemaVersion: 'fams.elg-e2.final-state-bundle.v1',
      stageId: E2_STAGE_ID,
      attempt: E2_ATTEMPT,
      fixtures: stateFixtures,
    },
    E2_FINAL_STATE_BUNDLE_SCHEMA,
  );
  writeValidated(
    root,
    'session-states.json',
    {
      schemaVersion: 'fams.elg-e2.session-state-bundle.v1',
      stageId: E2_STAGE_ID,
      attempt: E2_ATTEMPT,
      fixtures: sessionFixtures,
    },
    E2_SESSION_STATE_BUNDLE_SCHEMA,
  );
  say(`root ${root}`);
}

main();
