/**
 * ELG-E3 — the producer's fixture runner command.
 *
 * The command converts the twelve bound diagnostic fixtures into the E3 fixture form, adds
 * the stage-owned allocation-failure fixture, runs every fixture of the cohort and writes the
 * canonical root artifacts: the fixture manifest, the fixture bytes, the root artifact, the
 * final-state bundle and the session-state bundle.
 *
 * The command is DETERMINISTIC: two independent absolute roots carry byte-identical bytes.
 *
 * Usage: `elg-e3-run.ts --root=<absolute or backend-relative root>`
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  e3CanonicalBytes,
  e3CanonicalDigest,
  e3CanonicalJson,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/canonical.js';
import { E3_SCHEMA_IDS, E3_STAGE_ID } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/constants.js';
import {
  e3BuildAllocationFailureFixture,
  e3BuildResolutionMatrix,
  e3ConvertDiagnosticFixture,
  e3RunFixture,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/index.js';
import {
  E3_ATTEMPT,
  E3_DIAGNOSTIC_HASHES,
  E3_DIAGNOSTIC_ROOT,
  E3_IMPLEMENTATION_OWNER,
  e3Limitations,
  e3Permissions,
  e3RunStartAssertion,
  say,
} from './elg-e3-common.js';

/** The argument of one named command-line flag. */
function argumentOf(name: string): string | null {
  for (const argument of process.argv.slice(2)) {
    if (argument.startsWith(`--${name}=`)) return argument.slice(name.length + 3);
  }
  return null;
}

/** The name of the stage-owned allocation-failure fixture. */
const E3_ALLOCATION_FAILURE_FIXTURE_ID = 'positive-proposal-allocation-failure';

/** Run the producer over one cohort and write its root artifacts. */
export function e3RunCohort(root: string): void {
  const fixtureDirectory = resolve(root, 'fixtures');
  mkdirSync(fixtureDirectory, { recursive: true });

  const diagnostics = Object.keys(E3_DIAGNOSTIC_HASHES).sort();
  const fixtures = [];
  const manifestRows: {
    fixtureId: string;
    sourceFixturePath: string;
    sourceFixtureSha256: string;
    fileSha256: string;
  }[] = [];
  for (const name of diagnostics) {
    const raw = JSON.parse(
      readFileSync(resolve(E3_DIAGNOSTIC_ROOT, name), 'utf8'),
    ) as unknown;
    const fixture = e3ConvertDiagnosticFixture(raw);
    const bytes = e3CanonicalBytes(fixture);
    writeFileSync(resolve(fixtureDirectory, `${fixture.fixtureId}.json`), bytes);
    fixtures.push(fixture);
    manifestRows.push({
      fixtureId: fixture.fixtureId,
      sourceFixturePath: fixture.sourceFixturePath,
      sourceFixtureSha256: fixture.sourceFixtureSha256,
      fileSha256: e3CanonicalDigest(fixture),
    });
  }
  const own = e3BuildAllocationFailureFixture();
  const ownBytes = e3CanonicalBytes(own);
  writeFileSync(resolve(fixtureDirectory, `${E3_ALLOCATION_FAILURE_FIXTURE_ID}.json`), ownBytes);
  fixtures.push(own);
  manifestRows.push({
    fixtureId: own.fixtureId,
    sourceFixturePath: own.sourceFixturePath,
    sourceFixtureSha256: own.sourceFixtureSha256,
    fileSha256: e3CanonicalDigest(own),
  });

  // The resolution matrix is a generated contract artifact: the producer seals it here and
  // the verifier regenerates it independently.
  const matrixRows = e3BuildResolutionMatrix();
  const resolutionMatrix = {
    schemaVersion: E3_SCHEMA_IDS.resolutionMatrix,
    stageId: E3_STAGE_ID,
    attempt: E3_ATTEMPT,
    caseCount: matrixRows.length,
    cases: matrixRows,
  };
  writeFileSync(
    resolve(root, '..', 'resolution-matrix.json'),
    e3CanonicalBytes(resolutionMatrix),
  );

  const manifest = {
    schemaVersion: 'fams.elg-e3.fixture-manifest.v1',
    stageId: E3_STAGE_ID,
    attempt: E3_ATTEMPT,
    fixtureCount: fixtures.length,
    fixtures: manifestRows.sort((left, right) =>
      left.fixtureId < right.fixtureId ? -1 : left.fixtureId > right.fixtureId ? 1 : 0,
    ),
    diagnosticRoot: 'runs/ELG-E1/CODEX_FIX/fb20f151467980052d5d1ecba61012ce581766fa639dc5efff61cbf8ebfcc62c/fixtures',
    diagnosticFiles: Object.entries(E3_DIAGNOSTIC_HASHES)
      .map(([path, sha256]) => ({ path, sha256 }))
      .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0)),
  };
  writeFileSync(resolve(fixtureDirectory, 'fixture-manifest.json'), e3CanonicalBytes(manifest));

  const journalEntries = [];
  const finalStates = [];
  const sessionStateRows = [];
  const counts: Record<string, number> = {
    fixtureCount: fixtures.length,
    eventCount: 0,
    fillCount: 0,
    orderCount: 0,
    resolutionCount: 0,
    noFillCount: 0,
    fillCommitCount: 0,
    lotCount: 0,
    chainCount: 0,
    allocationCount: 0,
    cancelCount: 0,
    expiryCount: 0,
    companyActionCount: 0,
    sessionCloseCount: 0,
  };
  for (const fixture of fixtures) {
    const result = e3RunFixture(fixture);
    journalEntries.push(result.journal);
    finalStates.push({ fixtureId: fixture.fixtureId, finalState: result.finalState });
    sessionStateRows.push({
      fixtureId: fixture.fixtureId,
      sessionStateSha256s: result.sessionStateSha256s,
    });
    counts.eventCount += result.events.length;
    counts.fillCount += result.finalState.fills.length;
    counts.orderCount += result.finalState.orders.length;
    counts.resolutionCount += result.finalState.attemptResolutions.length;
    counts.noFillCount += result.events.filter((event) => event.kind === 'ORDER_NO_FILL_TERMINATED').length;
    counts.fillCommitCount += result.events.filter((event) => event.kind === 'ORDER_FILL_COMMITTED').length;
    counts.lotCount += result.finalState.lots.length;
    counts.chainCount += result.finalState.chains.length;
    counts.allocationCount += result.events.reduce(
      (total, event) =>
        total + ((event.payload['allocations'] as unknown[] | undefined)?.length ?? 0),
      0,
    );
    counts.cancelCount += result.events.filter(
      (event) =>
        event.kind === 'ORDER_TERMINATED' &&
        (event.payload['toState'] as string | undefined) === 'CANCELLED',
    ).length;
    counts.expiryCount += result.events.filter(
      (event) =>
        event.kind === 'ORDER_TERMINATED' &&
        (event.payload['toState'] as string | undefined) === 'EXPIRED',
    ).length;
    counts.companyActionCount += result.events.filter(
      (event) => event.kind === 'COMPANY_ACTION_APPLIED',
    ).length;
    counts.sessionCloseCount += result.finalState.sessionCloses.length;
  }

  const resolutionMatrixPath = resolve(
    resolve(root, '..'),
    'resolution-matrix.json',
  );
  const resolutionMatrixSha256 = existsSync(resolutionMatrixPath)
    ? e3CanonicalDigest(JSON.parse(readFileSync(resolutionMatrixPath, 'utf8')) as unknown)
    : '';

  const rootArtifact = {
    schemaVersion: E3_SCHEMA_IDS.rootArtifact,
    stageId: E3_STAGE_ID,
    attempt: E3_ATTEMPT,
    fixtureManifestSha256: e3CanonicalDigest(manifest),
    resolutionMatrixSha256,
    sourceClosureSha256: '',
    permissions: e3Permissions(),
    counts,
    journal: journalEntries.sort((left, right) =>
      left.fixtureId < right.fixtureId ? -1 : left.fixtureId > right.fixtureId ? 1 : 0,
    ),
    finalState: finalStates.sort((left, right) =>
      left.fixtureId < right.fixtureId ? -1 : left.fixtureId > right.fixtureId ? 1 : 0,
    ),
    sessionStateSha256s: sessionStateRows.sort((left, right) =>
      left.fixtureId < right.fixtureId ? -1 : left.fixtureId > right.fixtureId ? 1 : 0,
    ),
    limitations: e3Limitations(),
  };
  writeFileSync(resolve(root, 'journal.json'), e3CanonicalBytes(rootArtifact));
  writeFileSync(
    resolve(root, 'final-state.json'),
    e3CanonicalBytes({
      schemaVersion: 'fams.elg-e3.final-state-bundle.v1',
      stageId: E3_STAGE_ID,
      attempt: E3_ATTEMPT,
      fixtures: finalStates.sort((left, right) =>
        left.fixtureId < right.fixtureId ? -1 : left.fixtureId > right.fixtureId ? 1 : 0,
      ),
    }),
  );
  writeFileSync(
    resolve(root, 'session-states.json'),
    e3CanonicalBytes({
      schemaVersion: 'fams.elg-e3.session-state-bundle.v1',
      stageId: E3_STAGE_ID,
      attempt: E3_ATTEMPT,
      fixtures: sessionStateRows.sort((left, right) =>
        left.fixtureId < right.fixtureId ? -1 : left.fixtureId > right.fixtureId ? 1 : 0,
      ),
    }),
  );
  say(
    `root ${root} fixtures=${fixtures.length} events=${counts.eventCount} fills=${counts.fillCount} resolutions=${counts.resolutionCount}`,
  );
}

/** The entry point of the producer command. */
function main(): void {
  const rootArgument = argumentOf('root');
  if (rootArgument === null) {
    say('BLOCKED_ARGUMENTS the --root argument is required');
    process.exitCode = 2;
    return;
  }
  const assertion = e3RunStartAssertion();
  for (const check of assertion.checks) {
    if (!check.ok) say(`FAIL ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  if (!assertion.ok) {
    say(`BLOCKED_INPUT_DRIFT ${assertion.drifted.join(',')}`);
    process.exitCode = 2;
    return;
  }
  say(`PASS the start assertion over ${assertion.checks.length} bound checks`);
  e3RunCohort(resolve(rootArgument));
  say(`owner ${E3_IMPLEMENTATION_OWNER}`);
  say(`canonical ${e3CanonicalJson({ stageId: E3_STAGE_ID, attempt: E3_ATTEMPT })}`);
}

main();
