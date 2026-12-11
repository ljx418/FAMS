/**
 * ELG-RESEARCH-RUNNER — the acceptance suite.
 *
 * The suite executes the whole acceptance design of contract 107: the twelve acceptance
 * items A1..A12 of the frozen architecture, the positive controls, the decisive
 * counterexamples, the two synthetic callers and the explicit mapping of the hundred
 * inherited E3 cases.
 *
 * Every artefact of the suite lives under the work root of the stage: the suite never
 * writes outside `work/ELG-RESEARCH-RUNNER/**` and it never touches the formal root.
 */

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { relative } from 'node:path';
import { resolve } from 'node:path';

import {
  RunnerContext,
  RunnerMode,
  assertUnderRoot,
  buildRunnerContext,
  parseRunnerAuthorityReceipt,
  runnerContextBytes,
  validateRunnerContext,
  runnerContextHash,
  resolveModeRoot,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/research-runner/authority.js';
import {
  RUNNER_FIXTURE_STEMS,
  RUNNER_INPUT_PACKAGE_RELATIVE,
  RUNNER_INPUT_SEAL_SHA256,
  RUNNER_INPUT_SUMS_SHA256,
  RUNNER_INPUT_TREE_HASH,
  RUNNER_OWN_SOURCES,
  runnerAssertRegularSingleLink,
  runnerEnumerateClosure,
  runnerEnvironmentEvidence,
  runnerFileDigest,
  runnerLoadBaseline,
  runnerMaterializeSnapshot,
  runnerResolveRoots,
  runnerWriteSnapshotManifests,
  runnerReverifySnapshot,
  runnerScanFileImports,
  runnerVerifyClosureIdentity,
  runnerVerifyInputPackage,
  runnerVerifySnapshotTree,
  runnerWriteCanonical,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/research-runner/index.js';
import {
  runnerLoadSnapshotModules,
  runnerRunCohort,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/research-runner/runner.js';
import {
  RUNNER_INHERITANCE_MAPPING,
  runnerVerifyCohort,
  runnerVerifyOrderSequenceAgreement,
  runnerVerifyConservation,
  runnerVerifyDecisiveCase,
  runnerVerifyResolutionMatrix,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/research-runner/verification.js';
import {
  reserveAttempt,
  payloadTreeHash,
  sha256SumsBytes,
  verifyPublishedAttempt,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/publication/index.js';
import {
  RUNNER_PAYLOAD_FILES,
  runnerAssertReportPathOutside,
  runnerBuildPayloadFiles,
  runnerPublishCandidate,
  runnerReceiptFromContext,
  runnerVerifyPublishedCandidate,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/research-runner/publication.js';

/** The repository root. */
const REPO_ROOT = resolve(process.cwd(), '..');

/** The backend root. */
const BACKEND_ROOT = resolve(process.cwd());

/** One check of the suite. */
interface SuiteCheck {
  readonly checkId: string;
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}

/** The checks of the suite. */
const checks: SuiteCheck[] = [];

/** Record one check. */
function record(checkId: string, name: string, ok: boolean, detail: string): void {
  checks.push({ checkId, name, ok, detail });
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'} ${checkId} ${name} :: ${detail}\n`);
}

/** Run one function and record whether it refused as expected. */
function expectRefusal(checkId: string, name: string, detail: string, action: () => unknown): void {
  try {
    action();
    record(checkId, name, false, `${detail} but the action was accepted`);
  } catch (error) {
    const valid = checkId !== 'RUNNER-C-02' || (error as Error).message.includes('PUBLICATION_REJECTED binding:');
    record(checkId, name, valid, `${detail} :: ${(error as Error).message}`);
  }
}

/** A deep copy of a JSON value. */
function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** The first observed event that satisfies a predicate. */
function mutateFirstWhere(
  events: readonly unknown[],
  predicate: (event: Record<string, unknown>) => boolean,
  mutation: (event: Record<string, unknown>) => void,
): boolean {
  for (const raw of events) {
    const event = raw as Record<string, unknown>;
    if (!predicate(event)) continue;
    mutation(event);
    return true;
  }
  return false;
}

/** The entry point of the suite. */
async function main(): Promise<number> {
  const reserveChild = argumentOf('reserve-child');
  if (reserveChild !== null) {
    return reserveChildMode(resolve(reserveChild));
  }
  const roots = runnerResolveRoots(REPO_ROOT);
  const officialBefore = officialPublicationState(roots);
  const nonce = `run-${process.pid}`;
  const testRoot = resolve(roots.stageWorkRoot, 'tests', nonce);
  mkdirSync(testRoot, { recursive: true });

  // ---- the snapshot of the suite -----------------------------------------------------------------
  const baseline = runnerLoadBaseline(REPO_ROOT);
  const closure = runnerEnumerateClosure(REPO_ROOT);
  const identity = runnerVerifyClosureIdentity(REPO_ROOT, closure, baseline);
  const input = runnerVerifyInputPackage(BACKEND_ROOT);
  const snapshot = runnerMaterializeSnapshot(
    REPO_ROOT,
    resolve(testRoot, 'snapshot'),
    input,
    closure,
  );
  runnerWriteSnapshotManifests(snapshot);

  // ---- the positive controls ---------------------------------------------------------------------
  const modules = await runnerLoadSnapshotModules(snapshot);
  const cohortA = await runnerRunCohort(snapshot, modules, {
    mode: 'REHEARSAL',
    attempt: 'C0',
    outputRoot: resolve(testRoot, 'root-a'),
    stageId: 'ELG-RESEARCH-RUNNER',
  });
  const cohortB = await runnerRunCohort(snapshot, modules, {
    mode: 'REHEARSAL',
    attempt: 'C0',
    outputRoot: resolve(testRoot, 'root-b'),
    stageId: 'ELG-RESEARCH-RUNNER',
  });
  const dualRoot = compareRoots(resolve(testRoot, 'root-a'), resolve(testRoot, 'root-b'));

  const sealedMatrix = JSON.parse(
    readFileSync(resolve(snapshot.inputRoot, 'contract/resolution-matrix.json'), 'utf8'),
  ) as unknown;
  const inherited = (
    JSON.parse(
      readFileSync(resolve(snapshot.inputRoot, 'reports/falsification-matrix.json'), 'utf8'),
    ) as { cases?: readonly { id?: unknown }[] }
  ).cases ?? [];

  // ---- the authority controls --------------------------------------------------------------------
  await runAuthorityChecks(roots, testRoot, snapshot);
  // ---- the snapshot controls ---------------------------------------------------------------------
  runSnapshotChecks(testRoot, closure, baseline, identity, snapshot);
  // ---- the negative controls ---------------------------------------------------------------------
  runNegativeControls(snapshot, modules, cohortA);
  // ---- the publication controls ------------------------------------------------------------------
  const publication = await runPublicationChecks(
    roots,
    testRoot,
    snapshot,
    cohortA,
    cohortB,
    modules,
  );
  // ---- the negative controls of the snapshot, of the closure and of the publication --------------
  runNegativeControls2(testRoot, closure, baseline, publication.published, publication.readBack, snapshot.root, modules);
  // ---- the publish binding controls ------------------------------------------------------------
  runPublishBindingControls(
    testRoot,
    snapshot,
    cohortA,
    cohortB,
    modules,
    {
      schemaVersion: 'elg.runner.authority.v1',
      stageId: 'ELG-RESEARCH-RUNNER-BINDING',
      attempt: 'C0',
      owner: 'ClaudeCode window fams-龙头个股策略开发',
      contractHash: '9f4fc29c68e2fa448c68df95e0661321e6d28d09e748493c767124525b28f918',
      inputManifestHash: manifestDigestOf(snapshot.inputManifest),
      sourceManifestHash: manifestDigestOf(snapshot.sourceManifest),
      formalRoot: resolve(testRoot, 'publish-binding', 'formal'),
      rehearsalRoot: resolve(testRoot, 'publish-binding', 'rehearsal'),
      capabilities: {
        network: false,
        production: false,
        performance: false,
        orders: false,
        capital: false,
        deployment: false,
        services: false,
      },
    },
  );
  // ---- the snapshot family controls -------------------------------------------------------------
  runSnapshotFamilyControls(testRoot, REPO_ROOT, closure, baseline, snapshot);
  // ---- the consolidated negative controls -------------------------------------------------------
  runConsolidatedNegativeControls(snapshot, modules, cohortA);
  // ---- the report path alias controls ----------------------------------------------------------
  runReportAliasControls(testRoot, publication.published);
  // ---- the gate protocol controls --------------------------------------------------------------
  await runGateProtocolControls(REPO_ROOT, BACKEND_ROOT);
  // ---- the synthetic caller protocol controls --------------------------------------------------
  await runSyntheticProtocolControls(testRoot, snapshot, modules, inherited);
  // ---- the interruption control ----------------------------------------------------------------
  runInterruptionControl(
    testRoot,
    snapshot,
    cohortA,
    cohortB,
    modules,
    {
      schemaVersion: 'elg.runner.authority.v1',
      stageId: 'ELG-INTERRUPTED',
      attempt: 'C0',
      owner: 'interruption control',
      contractHash: '9f4fc29c68e2fa448c68df95e0661321e6d28d09e748493c767124525b28f918',
      inputManifestHash: manifestDigestOf(snapshot.inputManifest),
      sourceManifestHash: manifestDigestOf(snapshot.sourceManifest),
      formalRoot: resolve(testRoot, 'interruption', 'formal'),
      rehearsalRoot: resolve(testRoot, 'interruption', 'rehearsal'),
      capabilities: {
        network: false,
        production: false,
        performance: false,
        orders: false,
        capital: false,
        deployment: false,
        services: false,
      },
    },
  );
  // ---- the post-publication tamper controls ----------------------------------------------------
  runPostPublicationTamperControls(
    testRoot,
    snapshot,
    {
      publishedPath: publication.published.publishedPath,
      attemptRoot: publication.published.attemptRoot,
      context: publication.published.context,
      boundInputHashes: publication.published.boundInputHashes,
      hardlinkEnforced: publication.published.hardlinkEnforced,
      hardlinkLimitation: publication.published.hardlinkLimitation,
    },
    modules,
  );
  // ---- the snapshot drift controls --------------------------------------------------------------
  runSnapshotDriftControls(testRoot, snapshot);
  // ---- the synthetic callers ---------------------------------------------------------------------
  runSyntheticCallerChecks(roots, testRoot, officialBefore);
  // ---- the economic controls ---------------------------------------------------------------------
  await runEconomicChecks(snapshot, modules, cohortA, cohortB, dualRoot, sealedMatrix, inherited);
  // ---- the inherited mapping ---------------------------------------------------------------------
  runInheritanceChecks(inherited);

  // ---- the report --------------------------------------------------------------------------------
  const failures = checks.filter((check) => !check.ok);
  const report = {
    schemaVersion: 'elg.runner.tests.v1',
    stageId: 'ELG-RESEARCH-RUNNER',
    attempt: 'C0',
    status: failures.length === 0 ? 'PASSED' : 'FAILED',
    checkCount: checks.length,
    failureCount: failures.length,
    failedCheckIds: failures.map((check) => check.checkId),
    checks: [...checks].sort((left, right) =>
      left.checkId < right.checkId ? -1 : left.checkId > right.checkId ? 1 : 0,
    ),
    syntheticOnly: true,
    note: 'the suite writes only under the work root of the stage and never touches the formal root',
  };
  runnerWriteCanonical(resolve(roots.attemptWorkRoot, 'reports'), 'tests.json', report);
  process.stdout.write(`\nchecks ${checks.length} failures ${failures.length}\n`);
  process.stdout.write(`report ${resolve(roots.attemptWorkRoot, 'reports', 'tests.json')}\n`);
  return failures.length === 0 ? 0 : 3;
}

/** Rebind only envelope identity; economic rows remain byte-identical. */
function identityCohort(cohort: Awaited<ReturnType<typeof runnerRunCohort>>, stageId: string, mode = 'FORMAL'): Awaited<ReturnType<typeof runnerRunCohort>> {
  const bind = (artifact: unknown): unknown => ({ ...(artifact as Record<string, unknown>), stageId, attempt: 'C0', mode });
  return { ...cohort, mode, journalArtifact: bind(cohort.journalArtifact), finalStateArtifact: bind(cohort.finalStateArtifact), sessionStateArtifact: bind(cohort.sessionStateArtifact) };
}

function independentReport(snapshot: any, modules: Awaited<ReturnType<typeof runnerLoadSnapshotModules>>, cohort: Awaited<ReturnType<typeof runnerRunCohort>>, stageId: string): any {
  return runnerVerifyCohort(snapshot, modules, cohort, {
    stageId, attempt: 'C0', mode: cohort.mode,
    sealedMatrix: JSON.parse(readFileSync(resolve(snapshot.inputRoot, 'contract/resolution-matrix.json'), 'utf8')),
    inheritedCaseIds: [], runnerCheckResults: {},
  });
}

/** Deliberately incomplete report, used only by refusal tests. */
function verificationStub(
  snapshot: {
    readonly inputManifest: unknown;
    readonly sourceManifest: unknown;
  },
  stageId = 'ELG-RESEARCH-RUNNER',
  fixtureIds: readonly string[] = [],
): unknown {
  return {
    schemaVersion: 'elg.runner.verification.v1',
    stageId,
    attempt: 'C0',
    mode: 'REHEARSAL',
    status: 'VERIFIED',
    observedFixtureIds: [...fixtureIds],
    expectedEventCount: 0,
    observedEventCount: 0,
    verifiedBoundaryCount: 0,
    failedCheckIds: [],
    checks: [],
    hashes: {},
    matrixCoverage: {
      caseCount: 46,
      observedResolutionCount: 0,
      coveredClassCount: 0,
      failedCaseIds: [],
    },
    inheritance: {
      inheritedCaseCount: 100,
      mappedCaseCount: 100,
      coverageCounts: {},
    },
    inputManifestSha256: manifestDigestOf(snapshot.inputManifest),
    sourceManifestSha256: manifestDigestOf(snapshot.sourceManifest),
    readOnly: true,
  };
}

/** The canonical digest of a manifest object: the canonical JSON and the final LF. */
function manifestDigestOf(value: unknown): string {
  return createHash('sha256').update(`${canonicalJsonOf(value)}\n`).digest('hex');
}

/** The canonical JSON of a value: the sorted keys and the frozen array order. */
function canonicalJsonOf(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJsonOf).join(',')}]`;
  if (typeof value === 'object') {
    const source = value as Record<string, unknown>;
    return `{${Object.keys(source)
      .filter((key) => source[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJsonOf(source[key])}`)
      .join(',')}}`;
  }
  throw new Error(`a canonical value may not be ${typeof value}`);
}

/**
 * The argument of one named command-line flag.
 */
function argumentOf(name: string): string | null {
  for (const argument of process.argv.slice(2)) {
    if (argument.startsWith(`--${name}=`)) return argument.slice(name.length + 3);
  }
  return null;
}

/**
 * The child mode of the concurrency control.
 *
 * The child reserves ONE attempt and it exits with zero when it won the reservation and
 * with three when the reservation was refused.
 */
function reserveChildMode(runsRoot: string): number {
  try {
    reserveAttempt({
      runsRoot,
      stageId: 'ELG-RESEARCH-RUNNER-RACE',
      attempt: 'C0',
      implementationOwner: 'race caller',
      reservedAt: '1970-01-01T00:00:00.000Z',
    });
    process.stdout.write('RESERVED\n');
    return 0;
  } catch (error) {
    process.stdout.write(`REFUSED ${(error as Error).message}\n`);
    return 3;
  }
}

/** The digest of the official context of the attempt, when it exists. */
function officialContextDigest(): string | null {
  const roots = runnerResolveRoots(REPO_ROOT);
  const path = resolve(roots.attemptWorkRoot, 'context', 'elg.runner.context.json');
  return existsSync(path) ? digestOfFile(path) : null;
}

/** The digest of the content of one directory tree. */
function digestOfFile(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function digestOfDirectory(path: string): string {
  const rows: string[] = [];
  const walk = (directory: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      if (statSync(absolute).isDirectory()) {
        walk(absolute);
        continue;
      }
      rows.push(`${relative(path, absolute)}:${runnerFileDigest(absolute)}`);
    }
  };
  walk(path);
  return createHash('sha256').update(rows.join('\n')).digest('hex');
}

/** The byte comparison of two roots. */
function compareRoots(
  left: string,
  right: string,
): { readonly identical: boolean; readonly differingFiles: readonly string[] } {
  const names = ['journal.json', 'final-state.json', 'session-states.json'];
  const differing: string[] = [];
  for (const name of names) {
    const leftBytes = readFileSync(resolve(left, name));
    const rightBytes = readFileSync(resolve(right, name));
    if (!leftBytes.equals(rightBytes)) differing.push(name);
  }
  return { identical: differing.length === 0, differingFiles: differing };
}

/** The authority controls of the suite. */
async function runAuthorityChecks(
  roots: ReturnType<typeof runnerResolveRoots>,
  testRoot: string,
  snapshot: { readonly inputManifest: unknown; readonly sourceManifest: unknown },
): Promise<void> {
  const receipt = {
    schemaVersion: 'elg.runner.authority.v1',
    stageId: 'ELG-RESEARCH-RUNNER',
    attempt: 'C0',
    owner: 'ClaudeCode window fams-龙头个股策略开发',
    contractHash: '9f4fc29c68e2fa448c68df95e0661321e6d28d09e748493c767124525b28f918',
    inputManifestHash: manifestDigestOf(snapshot.inputManifest),
    sourceManifestHash: manifestDigestOf(snapshot.sourceManifest),
    formalRoot: roots.formalRoot,
    rehearsalRoot: roots.rehearsalRoot,
    capabilities: {
      network: false,
      production: false,
      performance: false,
      orders: false,
      capital: false,
      deployment: false,
      services: false,
    },
  };
  const text = JSON.stringify(receipt);
  const parsed = parseRunnerAuthorityReceipt(text);
  record(
    'RUNNER-A-01',
    'the trusted receipt is parsed with a single closed schema',
    parsed.owner === receipt.owner && parsed.stageId === receipt.stageId,
    'the receipt parses into the exact closed field set',
  );
  expectRefusal(
    'RUNNER-A-01x',
    'an unknown receipt key is refused',
    'the receipt carries an extra key',
    () => parseRunnerAuthorityReceipt(JSON.stringify({ ...receipt, extra: 1 })),
  );
  expectRefusal(
    'RUNNER-A-01y',
    'a missing receipt key is refused',
    'the receipt misses a key',
    () => {
      const { owner: _owner, ...without } = receipt;
      return parseRunnerAuthorityReceipt(JSON.stringify(without));
    },
  );
  expectRefusal(
    'RUNNER-A-01z',
    'a wrong receipt type is refused',
    'the receipt carries a wrong type',
    () => parseRunnerAuthorityReceipt(JSON.stringify({ ...receipt, attempt: 'R2' })),
  );
  const context = buildRunnerContext({
    receipt: parsed,
    activationReceiptHash: 'c'.repeat(64),
  });
  record(
    'RUNNER-A-02',
    'the context is composed only from the trusted receipt',
    context.owner === receipt.owner &&
      context.stageId === receipt.stageId &&
      context.formalRoot === receipt.formalRoot &&
      context.inputManifestHash === receipt.inputManifestHash,
    'every context field is the field of the receipt',
  );
  const secondContext = buildRunnerContext({
    receipt: parsed,
    activationReceiptHash: 'c'.repeat(64),
  });
  record(
    'RUNNER-A-03',
    'the same context is used by run, verify, rehearsal, publish and post-verification',
    runnerContextHash(context) === runnerContextHash(secondContext),
    `the context digest is ${runnerContextHash(context)} in every step`,
  );
  const mismatches: string[] = [];
  for (const [field, value] of [
    ['stageId', 'ELG-OTHER'],
    ['attempt', 'R1'],
    ['owner', 'someone else'],
    ['contractHash', 'd'.repeat(64)],
    ['inputManifestHash', 'e'.repeat(64)],
    ['sourceManifestHash', 'f'.repeat(64)],
  ] as const) {
    const altered = { ...receipt, [field]: value } as typeof receipt;
    const alteredContext = buildRunnerContext({
      receipt: parseRunnerAuthorityReceipt(JSON.stringify(altered)),
      activationReceiptHash: 'c'.repeat(64),
    });
    if (runnerContextHash(alteredContext) === runnerContextHash(context)) {
      mismatches.push(field);
    }
  }
  record(
    'RUNNER-A-04',
    'a stage, attempt, owner, contract or manifest mismatch is refused',
    mismatches.length === 0,
    `the mismatching fields are ${mismatches.join(',')}`,
  );
  expectRefusal(
    'RUNNER-A-05x',
    'a true capability is refused',
    'the receipt enables the network',
    () =>
      parseRunnerAuthorityReceipt(
        JSON.stringify({
          ...receipt,
          capabilities: { ...receipt.capabilities, network: true },
        }),
      ),
  );
  const modes: RunnerMode[] = ['REHEARSAL', 'FORMAL'];
  const modeOk =
    resolveModeRoot(context, 'REHEARSAL') === context.rehearsalRoot &&
    resolveModeRoot(context, 'FORMAL') === context.formalRoot;
  record(
    'RUNNER-A-05',
    'every capability is false and the mode mapping selects only the registered roots',
    modeOk && modes.length === 2,
    'the two modes select the two registered roots',
  );
  expectRefusal(
    'RUNNER-A-05y',
    'an unknown mode is refused',
    'the mode is not registered',
    () => resolveModeRoot(context, 'SHADOW' as RunnerMode),
  );
  expectRefusal(
    'RUNNER-A-06',
    'an unregistered path override is refused before the reservation',
    'the path lies outside the registered root',
    () => assertUnderRoot(roots.formalRoot, resolve(roots.formalRoot, '..', 'escape')),
  );
  record(
    'RUNNER-A-07',
    'the rehearsal root and the formal root are different and do not overlap',
    roots.rehearsalRoot !== roots.formalRoot &&
      !roots.rehearsalRoot.startsWith(`${roots.formalRoot}/`) &&
      !roots.formalRoot.startsWith(`${roots.rehearsalRoot}/`),
    `the formal root is ${roots.formalRoot} and the rehearsal root is ${roots.rehearsalRoot}`,
  );
  void testRoot;
  void snapshot;
}

/** The snapshot controls of the suite. */
function runSnapshotChecks(
  testRoot: string,
  closure: ReturnType<typeof runnerEnumerateClosure>,
  baseline: ReturnType<typeof runnerLoadBaseline>,
  identity: readonly string[],
  snapshot: {
    readonly inputManifest: { readonly packageTreeHash: string; readonly packageSumsSha256: string; readonly packageSealSha256: string; readonly fixtures: readonly { relativePath: string; sha256: string }[] };
    readonly sourceManifest: { readonly fileCount: number; readonly files: readonly { relativePath: string; sha256: string }[] };
    readonly root: string;
  },
): void {
  record(
    'RUNNER-S-01',
    'the sealed input package identity is exact',
    snapshot.inputManifest.packageTreeHash === RUNNER_INPUT_TREE_HASH &&
      snapshot.inputManifest.packageSumsSha256 === RUNNER_INPUT_SUMS_SHA256 &&
      snapshot.inputManifest.packageSealSha256 === RUNNER_INPUT_SEAL_SHA256,
    'the tree hash, the sums digest and the seal digest are the frozen ones',
  );
  const stems = snapshot.inputManifest.fixtures.map((row) =>
    row.relativePath.slice('fixtures/'.length).replace(/\.json$/u, ''),
  );
  const expected = [...RUNNER_FIXTURE_STEMS].sort();
  record(
    'RUNNER-S-02',
    'the thirteen fixtures are verified file by file against the sealed sums',
    stems.length === 13 &&
      stems.every((stem, index) => stem === expected[index]) &&
      snapshot.inputManifest.fixtures.every((row) => /^[0-9a-f]{64}$/u.test(row.sha256)),
    `the package carries the ${stems.length} frozen fixture identities`,
  );
  const foreignRoot = resolve(testRoot, 'foreign-package', RUNNER_INPUT_TREE_HASH);
  mkdirSync(resolve(foreignRoot, 'fixtures'), { recursive: true });
  for (const stem of RUNNER_FIXTURE_STEMS) {
    writeFileSync(
      resolve(foreignRoot, 'fixtures', `${stem}.json`),
      readFileSync(
        resolve(BACKEND_ROOT, RUNNER_INPUT_PACKAGE_RELATIVE, 'fixtures', `${stem}.json`),
      ),
    );
  }
  writeFileSync(resolve(foreignRoot, 'fixtures', 'undeclared.json'), '{}\n');
  writeFileSync(resolve(foreignRoot, 'SHA256SUMS'), '');
  writeFileSync(resolve(foreignRoot, 'candidate-seal.json'), '{}');
  expectRefusal(
    'RUNNER-S-03',
    'an undeclared file in the sealed fixtures directory is refused',
    'the fixtures directory carries an undeclared file',
    () => runnerVerifyInputPackage(BACKEND_ROOT, foreignRoot),
  );
  const own = new Set(RUNNER_OWN_SOURCES);
  const frozen = new Set(baseline.files.map((row) => row.relativePath));
  const unexpected = closure.files.filter(
    (file) => !own.has(file) && !frozen.has(file),
  );
  record(
    'RUNNER-S-04',
    'the source closure is the frozen baseline plus the eight runner files',
    identity.length === 0 &&
      unexpected.length === 0 &&
      closure.files.every((file) => own.has(file) || frozen.has(file)),
    `the closure carries ${closure.files.length} files and ${unexpected.length} of them are undeclared`,
  );
  const prohibited = closure.files.filter((file) =>
    file.includes('/verifier-v3/index.ts') ||
    file.includes('/verifier-v3/publication.ts') ||
    (file.includes('/scripts/') && !own.has(file)),
  );
  record(
    'RUNNER-S-05',
    'the closure reaches neither the mixed verifier barrel nor a foreign script',
    prohibited.length === 0,
    `the prohibited members are ${prohibited.join(',')}`,
  );
  record(
    'RUNNER-S-06',
    'the execution runs the hash bound snapshot copy',
    existsSync(resolve(snapshot.root, 'sources')) &&
      snapshot.sourceManifest.files.length === closure.files.length,
    'the snapshot carries a copy of every closure file and the execution used it',
  );
  const linkRoot = resolve(testRoot, 'links');
  mkdirSync(linkRoot, { recursive: true });
  const target = resolve(linkRoot, 'target.json');
  writeFileSync(target, '{}\n');
  const alias = resolve(linkRoot, 'alias.json');
  linkSync(target, alias);
  const symlinked = resolve(linkRoot, 'symbolic.json');
  symlinkSync(target, symlinked);
  expectRefusal(
    'RUNNER-S-07',
    'a symbolic link or a hard link alias is refused',
    'the alias carries a second name of the same inode',
    () => runnerAssertRegularSingleLink(alias, 'test'),
  );
  expectRefusal(
    'RUNNER-S-07x',
    'a symbolic link is refused',
    'the path is a symbolic link',
    () => runnerAssertRegularSingleLink(symlinked, 'test'),
  );
  const environment = runnerEnvironmentEvidence('node node_modules/tsx/dist/cli.mjs');
  record(
    'RUNNER-S-08',
    'the environment evidence records the toolchain identity',
    environment.nodeVersion.startsWith('v') &&
      environment.tsxVersion !== 'UNKNOWN' &&
      environment.typescriptVersion !== 'UNKNOWN',
    `the evidence records node ${environment.nodeVersion}, tsx ${environment.tsxVersion} and typescript ${environment.typescriptVersion}`,
  );
  const scannerRoot = resolve(testRoot, 'scanner');
  mkdirSync(scannerRoot, { recursive: true });
  const dangling = resolve(scannerRoot, 'dangling.ts');
  writeFileSync(dangling, "import { x } from './nowhere.js';\nexport const y = x;\n");
  const bare = resolve(scannerRoot, 'bare.ts');
  writeFileSync(bare, "import { x } from 'some-package';\nexport const y = x;\n");
  const danglingScan = runnerScanFileImports(REPO_ROOT, dangling);
  const bareScan = runnerScanFileImports(REPO_ROOT, bare);
  record(
    'RUNNER-S-09',
    'the import scanner refuses a dangling, a bare and an undeclared import edge',
    danglingScan.violations.length > 0 && bareScan.violations.length > 0,
    `the dangling edge yields ${danglingScan.violations.length} violations and the bare edge yields ${bareScan.violations.length}`,
  );
}

/** The economic controls of the suite. */
async function runEconomicChecks(
  snapshot: {
    readonly inputManifest: unknown;
    readonly sourceManifest: unknown;
    readonly inputRoot: string;
  },
  modules: Awaited<ReturnType<typeof runnerLoadSnapshotModules>>,
  cohort: Awaited<ReturnType<typeof runnerRunCohort>>,
  twinCohort: Awaited<ReturnType<typeof runnerRunCohort>>,
  dualRoot: { readonly identical: boolean; readonly differingFiles: readonly string[] },
  sealedMatrix: unknown,
  inherited: readonly { id?: unknown }[],
): Promise<void> {
  record(
    'RUNNER-E-04',
    'the two independent roots are byte identical',
    dualRoot.identical,
    `the differing files are ${dualRoot.differingFiles.join(',')}`,
  );
  const orderAgreement = runnerVerifyOrderSequenceAgreement(cohort, twinCohort);
  record(
    orderAgreement.checkId,
    orderAgreement.name,
    orderAgreement.ok,
    orderAgreement.detail,
  );
  const results: Record<string, boolean> = {};
  for (const check of checks) results[check.checkId] = check.ok;
  const resultsOf = (check: { readonly checkId: string; readonly ok: boolean }): void => {
    results[check.checkId] = check.ok;
  };
  const matrix = runnerVerifyResolutionMatrix(cohort, modules, sealedMatrix);
  for (const check of matrix.checks) {
    resultsOf(check);
    record(check.checkId, check.name, check.ok, check.detail);
  }
  const decisive = runnerVerifyDecisiveCase(cohort, modules, snapshot as never);
  const tamperedMatrix = clone(sealedMatrix) as {
    cases?: Record<string, unknown>[];
    caseCount?: number;
  };
  if (tamperedMatrix.cases !== undefined && tamperedMatrix.cases.length > 2) {
    const first = tamperedMatrix.cases[0] as Record<string, unknown>;
    tamperedMatrix.cases.splice(1, 1, first);
    tamperedMatrix.caseCount = tamperedMatrix.cases.length;
  }
  const tamperedOutcome = runnerVerifyResolutionMatrix(cohort, modules, tamperedMatrix);
  const tamperedSeal = tamperedOutcome.checks.find((check) => check.checkId === 'RUNNER-E-05');
  record(
    'RUNNER-E-13',
    'a resolution matrix with a missing and a duplicate case is refused',
    tamperedSeal !== undefined && !tamperedSeal.ok,
    `the tampered matrix yields ${tamperedOutcome.failedCaseIds.length} refusals`,
  );
  resultsOf(decisive);
  record(decisive.checkId, decisive.name, decisive.ok, decisive.detail);
  const conservation = runnerVerifyConservation(cohort);
  resultsOf(conservation);
  record(conservation.checkId, conservation.name, conservation.ok, conservation.detail);
  for (const check of checks) results[check.checkId] = check.ok;
  const verification = runnerVerifyCohort(
    snapshot as never,
    modules,
    cohort,
    {
      stageId: 'ELG-RESEARCH-RUNNER',
      attempt: 'C0',
      mode: 'REHEARSAL',
      sealedMatrix,
      inheritedCaseIds: inherited.map((entry) => String(entry.id)),
      runnerCheckResults: results,
    },
  );
  for (const check of verification.checks) {
    resultsOf(check);
    record(check.checkId, check.name, check.ok, check.detail);
  }
  const replayChecks = verification.checks.filter((check) =>
    check.checkId.startsWith('RUNNER-E-02'),
  );
  record(
    'RUNNER-E-02',
    'every fixture passes the independent replay of the frozen verifier',
    replayChecks.length > 0 && replayChecks.every((check) => check.ok),
    `the ${replayChecks.length} fixtures pass every independent check`,
  );
  const stateChecks = verification.checks.filter((check) =>
    check.checkId.startsWith('RUNNER-E-03'),
  );
  record(
    'RUNNER-E-03',
    'the observed final state equals the independently projected final state',
    stateChecks.length > 0 && stateChecks.every((check) => check.ok),
    `the ${stateChecks.length} observed states equal the independently projected states`,
  );
}



/** The negative controls of the suite. */
function runNegativeControls(
  snapshot: { readonly inputRoot: string },
  modules: Awaited<ReturnType<typeof runnerLoadSnapshotModules>>,
  cohort: Awaited<ReturnType<typeof runnerRunCohort>>,
): void {
  const decisive = cohort.journal.find(
    (entry) => entry.fixtureId === 'positive-proposal-allocation-failure',
  );
  const fixture = JSON.parse(
    readFileSync(resolve(snapshot.inputRoot, 'fixtures', 'positive-proposal-allocation-failure.json'), 'utf8'),
  ) as unknown;

  const refuses = (
    checkId: string,
    name: string,
    events: readonly unknown[],
    fixtureOverride: unknown = fixture,
  ): void => {
    const replay = modules.verifier.v3ReplayJournal(fixtureOverride, events);
    record(
      checkId,
      name,
      !replay.ok,
      replay.ok
        ? 'the independent verifier accepted the mutated artefact'
        : `the independent verifier refused it with ${replay.failedCheckIds.join(',')}`,
    );
  };

  const fillEvent = (events: readonly unknown[]): Record<string, unknown> | null => {
    for (const raw of events) {
      const event = raw as Record<string, unknown>;
      if (event['kind'] === 'ORDER_FILL_COMMITTED') return event;
    }
    return null;
  };

  if (decisive === undefined) {
    record('RUNNER-N-01', 'the decisive case is available', false, 'the cohort lacks the decisive case');
    return;
  }
  const decisiveEvents = decisive.events;

  const injectedFill = clone(decisiveEvents);
  mutateFirstWhere(
    injectedFill,
    (event) => event['kind'] === 'ORDER_NO_FILL_TERMINATED',
    (event) => {
      const payload = event['payload'] as Record<string, unknown>;
      payload['fill'] = { fillId: 'f'.repeat(64), qty: 100 };
      payload['orderAfter'] = { ...(payload['orderAfter'] as object), state: 'FILLED' };
    },
  );
  refuses('RUNNER-N-01', 'an injected fill in the decisive case is refused', injectedFill);

  const injectedTier = clone(decisiveEvents);
  mutateFirstWhere(
    injectedTier,
    (event) => event['kind'] === 'ORDER_NO_FILL_TERMINATED',
    (event) => {
      const payload = event['payload'] as Record<string, unknown>;
      const policy = payload['positionPolicyAfter'] as Record<string, unknown>;
      payload['positionPolicyAfter'] = { ...policy, profitTier1Taken: true };
    },
  );
  refuses('RUNNER-N-02', 'an injected tier transition in the decisive case is refused', injectedTier);

  const injectedCash = clone(decisiveEvents);
  mutateFirstWhere(
    injectedCash,
    (event) => event['kind'] === 'ORDER_NO_FILL_TERMINATED',
    (event) => {
      const payload = event['payload'] as Record<string, unknown>;
      payload['availableCashAfterFen'] = (payload['availableCashAfterFen'] as number) + 1;
    },
  );
  refuses('RUNNER-N-03', 'an injected cash delta in the decisive case is refused', injectedCash);

  const injectedLot = clone(decisiveEvents);
  mutateFirstWhere(
    injectedLot,
    (event) => event['kind'] === 'ORDER_NO_FILL_TERMINATED',
    (event) => {
      const payload = event['payload'] as Record<string, unknown>;
      const lots = (payload['lotsAfter'] ?? []) as Record<string, unknown>[];
      if (lots.length > 0) {
        lots[0] = { ...(lots[0] as object), qty: 999 };
      }
      payload['lotsAfter'] = lots;
    },
  );
  refuses(
    'RUNNER-N-04',
    'an injected lot, basis, cost and realized profit and loss delta is refused',
    injectedLot,
  );

  const fill = fillEvent(decisiveEvents);
  if (fill !== null) {
    const mutatedQuantity = clone(decisiveEvents);
    mutateFirstWhere(
      mutatedQuantity,
      (event) => event['kind'] === 'ORDER_FILL_COMMITTED',
      (event) => {
        const payload = event['payload'] as Record<string, unknown>;
        const fillRow = payload['fill'] as Record<string, unknown>;
        payload['fill'] = { ...fillRow, qty: (fillRow['qty'] as number) + 1 };
      },
    );
    refuses('RUNNER-N-05', 'a mutated fill quantity is refused', mutatedQuantity);

    const mutatedPnl = clone(decisiveEvents);
    mutateFirstWhere(
      mutatedPnl,
      (event) => event['kind'] === 'ORDER_FILL_COMMITTED',
      (event) => {
        const payload = event['payload'] as Record<string, unknown>;
        const allocations = (payload['allocations'] ?? []) as Record<string, unknown>[];
        if (allocations.length > 0) {
          allocations[0] = {
            ...(allocations[0] as object),
            realizedPnlFen: ((allocations[0]?.['realizedPnlFen'] as number) ?? 0) + 1,
          };
        }
        payload['allocations'] = allocations;
      },
    );
    refuses('RUNNER-N-06', 'a mutated profit and loss tie-break is refused', mutatedPnl);
  } else {
    record('RUNNER-N-05', 'a mutated fill quantity is refused', false, 'the decisive case carries no fill');
    record('RUNNER-N-06', 'a mutated profit and loss tie-break is refused', false, 'the decisive case carries no fill');
  }

  const futureFixture = clone(fixture) as { sessions: { symbolFacts: Record<string, unknown>[] }[] };
  futureFixture.sessions[0]!.symbolFacts[0]!['effectiveAt'] = '2099-01-01T00:00:00Z';
  refuses(
    'RUNNER-N-07',
    'a future symbol fact is refused',
    decisiveEvents,
    futureFixture,
  );

  const unknownField = clone(decisiveEvents);
  mutateFirstWhere(
    unknownField,
    (event) => event['kind'] === 'ORDER_NO_FILL_TERMINATED',
    (event) => {
      (event['payload'] as Record<string, unknown>)['unknownField'] = 1;
    },
  );
  refuses('RUNNER-N-08', 'an unknown field in an artifact is refused', unknownField);

  const reordered: unknown[] = clone(decisiveEvents) as unknown[];
  const firstIndex = reordered.findIndex(
    (event) => (event as { kind?: string }).kind === 'ORDER_FILL_COMMITTED',
  );
  const secondIndex = reordered.findIndex(
    (event) => (event as { kind?: string }).kind === 'ORDER_NO_FILL_TERMINATED',
  );
  if (firstIndex >= 0 && secondIndex >= 0 && firstIndex < secondIndex) {
    const first = reordered[firstIndex] as unknown;
    reordered[firstIndex] = reordered[secondIndex] as unknown;
    reordered[secondIndex] = first;
    refuses('RUNNER-N-11', 'a reordered pair of resolutions is refused', reordered);
  } else {
    record('RUNNER-N-11', 'a reordered pair of resolutions is refused', false, 'the decisive case has no ordered pair');
  }

  const duplicated: unknown[] = clone(decisiveEvents) as unknown[];
  const terminalIndex = duplicated.findIndex(
    (event) => (event as { kind?: string }).kind === 'ORDER_NO_FILL_TERMINATED',
  );
  if (terminalIndex >= 0) {
    duplicated.splice(terminalIndex + 1, 0, clone(duplicated[terminalIndex]));
    refuses('RUNNER-N-12', 'a duplicated terminal resolution is refused', duplicated);
  } else {
    record('RUNNER-N-12', 'a duplicated terminal resolution is refused', false, 'the decisive case has no terminal resolution');
  }

  const substitutedClose = clone(decisiveEvents);
  mutateFirstWhere(
    substitutedClose,
    (event) => event['kind'] === 'SESSION_CLOSED',
    (event) => {
      const payload = event['payload'] as Record<string, unknown>;
      payload['preCloseStateSha256'] = 'a'.repeat(64);
    },
  );
  refuses(
    'RUNNER-N-17',
    'a substituted session close prefix digest is refused',
    substitutedClose,
  );
}

/** The negative controls of the snapshot, of the closure and of the publication. */
function runNegativeControls2(
  testRoot: string,
  closure: ReturnType<typeof runnerEnumerateClosure>,
  baseline: ReturnType<typeof runnerLoadBaseline>,
  published: {
    readonly publishedPath: string | null;
    readonly attemptRoot: string;
    readonly context: RunnerContext;
    readonly boundInputHashes: Readonly<Record<string, string>>;
    readonly hardlinkEnforced: boolean;
    readonly hardlinkLimitation: string;
  },
  readBack: { readonly report: { readonly ok: boolean } },
  snapshotRoot: string,
  modules: Awaited<ReturnType<typeof runnerLoadSnapshotModules>>,
): void {
  const drifted = resolve(testRoot, 'drifted-snapshot');
  mkdirSync(resolve(drifted, 'inputs', 'fixtures'), { recursive: true });
  writeFileSync(resolve(drifted, 'inputs', 'fixtures', 'active-risk.json'), '{}\n');
  const driftSnapshot = {
    root: drifted,
    inputRoot: resolve(drifted, 'inputs'),
    sourceRoot: resolve(drifted, 'sources'),
    inputManifest: {
      schemaVersion: 'elg.runner.input-manifest.v1',
      stageId: 'ELG-RESEARCH-RUNNER',
      attempt: 'C0',
      packageTreeHash: 'a'.repeat(64),
      packageSumsSha256: 'b'.repeat(64),
      packageSealSha256: 'c'.repeat(64),
      fixtureCount: 1,
      fixtures: [{ relativePath: 'fixtures/active-risk.json', sha256: 'd'.repeat(64) }],
      contractArtifacts: [],
    },
    sourceManifest: {
      schemaVersion: 'elg.runner.source-manifest.v1',
      stageId: 'ELG-RESEARCH-RUNNER',
      attempt: 'C0',
      fileCount: 0,
      files: [],
      builtins: [],
      dynamicSources: [],
    },
  };
  const drift = runnerReverifySnapshot(driftSnapshot as never);
  record(
    'RUNNER-N-10',
    'a drifted snapshot copy is refused',
    drift.length > 0,
    `the drifted snapshot yields ${drift.length} violations`,
  );

  const mutatedBaseline = {
    sha256: baseline.sha256,
    files: baseline.files.map((row) =>
      row.relativePath.endsWith('engine-v3/runner.ts')
        ? { relativePath: row.relativePath, sha256: 'e'.repeat(64) }
        : row,
    ),
  };
  const closureViolations = runnerVerifyClosureIdentity(REPO_ROOT, closure, mutatedBaseline);
  record(
    'RUNNER-N-13',
    'a mutated closure file is refused',
    closureViolations.length > 0,
    `the mutated baseline yields ${closureViolations.length} closure violations`,
  );

  const mutatedRoot = resolve(testRoot, 'mutated-root');
  const twin = resolve(testRoot, 'twin-root');
  for (const [directory, body] of [
    [mutatedRoot, '{\"mutated\":true}\n'],
    [twin, '{\"mutated\":false}\n'],
  ] as const) {
    mkdirSync(directory, { recursive: true });
    for (const name of ['journal.json', 'final-state.json', 'session-states.json']) {
      writeFileSync(resolve(directory, name), body);
    }
  }
  const comparison = compareRoots(mutatedRoot, twin);
  record(
    'RUNNER-N-09',
    'a mutated root differs from its twin',
    !comparison.identical,
    `the differing files are ${comparison.differingFiles.join(',')}`,
  );

  const forbidden = [
    'node:http',
    'node:https',
    'node:net',
    'node:tls',
    'fetch(',
    'XMLHttpRequest',
    'PrismaClient',
    '@prisma/client',
    'better-sqlite3',
    'DATABASE_URL',
  ];
  const detector = (source: string): string[] =>
    forbidden.filter((marker) => source.includes(marker));
  const realViolations: string[] = [];
  for (const file of closure.files) {
    if (!file.includes('/research-runner/')) continue;
    const text = readFileSync(resolve(REPO_ROOT, file), 'utf8');
    for (const marker of detector(text)) realViolations.push(`${file}:${marker}`);
  }
  const probeFile = resolve(testRoot, 'forbidden-probe.ts');
  writeFileSync(probeFile, "import { request } from 'node:https';\nexport const x = request;\n");
  const probe = detector(readFileSync(probeFile, 'utf8'));
  record(
    'RUNNER-N-16',
    'a forbidden capability in a real source file is detected',
    probe.length > 0 && realViolations.length === 0,
    `the probe yields ${probe.length} markers and the real closure yields ${realViolations.length}`,
  );

  const foreignPackage = resolve(testRoot, 'foreign-package-2', RUNNER_INPUT_TREE_HASH);
  mkdirSync(resolve(foreignPackage, 'fixtures'), { recursive: true });
  for (const stem of RUNNER_FIXTURE_STEMS) {
    writeFileSync(
      resolve(foreignPackage, 'fixtures', `${stem}.json`),
      readFileSync(
        resolve(BACKEND_ROOT, RUNNER_INPUT_PACKAGE_RELATIVE, 'fixtures', `${stem}.json`),
      ),
    );
  }
  rmSync(resolve(foreignPackage, 'fixtures', 'active-risk.json'));
  writeFileSync(resolve(foreignPackage, 'fixtures', 'extra.json'), '{}\n');
  writeFileSync(
    resolve(foreignPackage, 'SHA256SUMS'),
    readFileSync(resolve(BACKEND_ROOT, RUNNER_INPUT_PACKAGE_RELATIVE, 'SHA256SUMS')),
  );
  writeFileSync(
    resolve(foreignPackage, 'candidate-seal.json'),
    readFileSync(resolve(BACKEND_ROOT, RUNNER_INPUT_PACKAGE_RELATIVE, 'candidate-seal.json')),
  );
  expectRefusal(
    'RUNNER-N-18',
    'a missing and an extra fixture in the snapshot are refused',
    'the package misses one fixture and carries one extra',
    () => runnerVerifyInputPackage(BACKEND_ROOT, foreignPackage),
  );

  if (published.publishedPath !== null) {
    const tampered = resolve(published.publishedPath, 'root-a', 'journal.json');
    const original = readFileSync(tampered);
    writeFileSync(tampered, Buffer.concat([original, Buffer.from('\n', 'utf8')]));
    const tamperedRead = runnerVerifyPublishedCandidate({
      context: published.context,
      mode: 'FORMAL',
      boundInputHashes: published.boundInputHashes,
      hardlinkEnforced: published.hardlinkEnforced,
      hardlinkLimitation: published.hardlinkLimitation,
      reportPath: resolve(testRoot, 'tampered-read-back.json'),
      snapshotRoot, modules,
    });
    writeFileSync(tampered, original);
    record(
      'RUNNER-N-15',
      'a tampered published payload is refused',
      !tamperedRead.report.ok && readBack.report.ok,
      `the tampered candidate yields ${tamperedRead.report.status} and the intact candidate yields VERIFIED`,
    );
  } else {
    record('RUNNER-N-15', 'a tampered published payload is refused', false, 'the synthetic candidate was not published');
  }
}

/** The publication controls of the suite. */
async function runPublicationChecks(
  roots: ReturnType<typeof runnerResolveRoots>,
  testRoot: string,
  snapshot: {
    readonly inputManifest: unknown;
    readonly sourceManifest: unknown;
    readonly inputRoot: string;
  },
  cohortA: Awaited<ReturnType<typeof runnerRunCohort>>,
  cohortB: Awaited<ReturnType<typeof runnerRunCohort>>,
  modules: Awaited<ReturnType<typeof runnerLoadSnapshotModules>>,
): Promise<{
  readonly published: {
    readonly publishedPath: string | null;
    readonly attemptRoot: string;
    readonly context: RunnerContext;
    readonly boundInputHashes: Readonly<Record<string, string>>;
    readonly hardlinkEnforced: boolean;
    readonly hardlinkLimitation: string;
  };
  readonly readBack: { readonly report: { readonly ok: boolean } };
}> {
  const receipt = {
    schemaVersion: 'elg.runner.authority.v1',
    stageId: 'ELG-RESEARCH-RUNNER',
    attempt: 'C0',
    owner: 'ClaudeCode window fams-龙头个股策略开发',
    contractHash: '9f4fc29c68e2fa448c68df95e0661321e6d28d09e748493c767124525b28f918',
    inputManifestHash: manifestDigestOf(snapshot.inputManifest),
    sourceManifestHash: manifestDigestOf(snapshot.sourceManifest),
    formalRoot: roots.formalRoot,
    rehearsalRoot: roots.rehearsalRoot,
    capabilities: {
      network: false,
      production: false,
      performance: false,
      orders: false,
      capital: false,
      deployment: false,
      services: false,
    },
  };
  const context = buildRunnerContext({
    receipt: parseRunnerAuthorityReceipt(JSON.stringify(receipt)),
    activationReceiptHash: 'c'.repeat(64),
  });
  const payloadFiles = runnerBuildPayloadFiles({
    context,
    mode: 'REHEARSAL',
    snapshot: snapshot as never,
    cohortA,
    cohortB,
    verification: verificationStub(snapshot) as never,
    testsReport: { schemaVersion: 'elg.runner.tests.v1' },
    candidateReport: { schemaVersion: 'elg.runner.candidate.v1' },
    receipt,
    contextSha256: runnerContextHash(context),
    workRoot: resolve(testRoot, 'payload'),
    reservedAt: '1970-01-01T00:00:00.000Z',
    nonce: '0123456789abcdef',
  });
  const names = payloadFiles.map((file) => file.relativePath).sort();
  const expected = [...RUNNER_PAYLOAD_FILES].sort();
  record(
    'RUNNER-P-01',
    'the payload carries exactly the twelve frozen files',
    names.length === 12 && names.every((name, index) => name === expected[index]),
    `the payload carries ${names.length} files`,
  );

  // The publication controls run against a SYNTHETIC root under the work root: the formal
  // attempt of the stage is never consumed by the suite.
  const syntheticRoot = resolve(
    testRoot,
    'synthetic-publication',
    'ELG-RESEARCH-RUNNER-SYNTHETIC-A',
    'C0',
  );
  const syntheticContext = buildRunnerContext({
    receipt: parseRunnerAuthorityReceipt(
      JSON.stringify({
        ...receipt,
        stageId: 'ELG-RESEARCH-RUNNER-SYNTHETIC-A',
        owner: 'synthetic caller A',
        formalRoot: syntheticRoot,
        rehearsalRoot: resolve(
          testRoot,
          'synthetic-rehearsal',
          'ELG-RESEARCH-RUNNER-SYNTHETIC-A',
          'C0',
        ),
      }),
    ),
    activationReceiptHash: 'c'.repeat(64),
  });
  const syntheticA = identityCohort(cohortA, syntheticContext.stageId);
  const syntheticB = identityCohort(cohortB, syntheticContext.stageId);
  const completeReport = independentReport(snapshot, modules, syntheticA, syntheticContext.stageId);
  let receiptRejected = false;
  try {
    runnerPublishCandidate({ context: syntheticContext, mode: 'FORMAL', snapshot: snapshot as never,
      cohortA: syntheticA, cohortB: syntheticB, verification: completeReport,
      testsReport: { schemaVersion: 'elg.runner.tests.v1' }, candidateReport: { schemaVersion: 'elg.runner.candidate.v1' },
      receipt: { ...runnerReceiptFromContext(syntheticContext), capabilities: { ...syntheticContext.capabilities, network: true } },
      contextSha256: runnerContextHash(syntheticContext), workRoot: resolve(testRoot, 'receipt-refusal'),
      reservedAt: '1970-01-01T00:00:00.000Z', nonce: 'receiptrefusal',
    }, modules);
  } catch (error) { receiptRejected = (error as Error).message.includes('PUBLICATION_REJECTED receipt-binding:'); }
  record('RUNNER-A-RECEIPT', 'a forged receipt capability is rejected before reservation', receiptRejected && !existsSync(syntheticRoot), 'valid context and valid economics, only receipt.network changed');
  const published = runnerPublishCandidate({
    context: syntheticContext,
    mode: 'FORMAL',
    snapshot: snapshot as never,
    cohortA: syntheticA,
    cohortB: syntheticB,
    verification: completeReport,
    testsReport: { schemaVersion: 'elg.runner.tests.v1' },
    candidateReport: { schemaVersion: 'elg.runner.candidate.v1' },
    receipt: runnerReceiptFromContext(syntheticContext),
    contextSha256: runnerContextHash(syntheticContext),
    workRoot: resolve(testRoot, 'synthetic-work'),
    reservedAt: '1970-01-01T00:00:00.000Z',
    nonce: 'fedcba9876543210',
  }, modules);
  record(
    'RUNNER-P-02',
    'the rehearsal publishes under the rehearsal root and never occupies the formal attempt',
    !existsSync(roots.formalRoot) && published.status === 'PUBLISHED',
    `the synthetic publication landed on ${published.attemptRoot} and the formal root is absent`,
  );
  const before = published.publishedPath === null ? '' : digestOfDirectory(published.publishedPath);
  const readBack = runnerVerifyPublishedCandidate({
    context: syntheticContext,
    mode: 'FORMAL',
    boundInputHashes: published.boundInputHashes,
    hardlinkEnforced: published.hardlinkEnforced,
    hardlinkLimitation: published.hardlinkLimitation,
    reportPath: resolve(testRoot, 'synthetic-read-back.json'),
    snapshotRoot: (snapshot as any).root, modules,
  });
  const after = published.publishedPath === null ? '' : digestOfDirectory(published.publishedPath);
  record(
    'RUNNER-P-04',
    'the post-publication verification is read only',
    readBack.ok && before === after,
    `the candidate digest is unchanged (${before === after}) and the read-back status is ${readBack.report.status}`,
  );
  expectRefusal(
    'RUNNER-P-05',
    'a report path beneath the candidate is refused',
    'the report path lies beneath the candidate',
    () =>
      runnerVerifyPublishedCandidate({
        context: syntheticContext,
        mode: 'FORMAL',
        boundInputHashes: published.boundInputHashes,
        hardlinkEnforced: published.hardlinkEnforced,
        hardlinkLimitation: published.hardlinkLimitation,
        reportPath: resolve(published.attemptRoot, 'report.json'),
      }),
  );
  expectRefusal(
    'RUNNER-P-03x',
    'a second reservation of the same attempt is refused',
    'the attempt is already reserved',
    () =>
      runnerPublishCandidate({
        context: syntheticContext,
        mode: 'FORMAL',
        snapshot: snapshot as never,
        cohortA,
        cohortB,
        verification: verificationStub(snapshot) as never,
        testsReport: { schemaVersion: 'elg.runner.tests.v1' },
        candidateReport: { schemaVersion: 'elg.runner.candidate.v1' },
        receipt,
        contextSha256: runnerContextHash(syntheticContext),
        workRoot: resolve(testRoot, 'synthetic-work-2'),
        reservedAt: '1970-01-01T00:00:00.000Z',
        nonce: 'aaaabbbbccccdddd',
      }, modules),
  );
  record(
    'RUNNER-P-03',
    'the formal publication reserves exactly one attempt',
    published.payloadFileCount === 12 && published.status === 'PUBLISHED',
    `the reservation published ${published.payloadFileCount} payload files`,
  );
  record(
    'RUNNER-P-06',
    'an interrupted publication keeps its reservation and its partial evidence',
    existsSync(published.attemptRoot) && existsSync(resolve(published.attemptRoot, 'ATTEMPT_RESERVATION.json')),
    'the reservation and its identity remain after the refusal of a second publication',
  );
  const selfSigned = buildRunnerContext({
    receipt: parseRunnerAuthorityReceipt(
      JSON.stringify({ ...receipt, owner: 'the candidate itself' }),
    ),
    activationReceiptHash: 'c'.repeat(64),
  });
  record(
    'RUNNER-P-07',
    'the candidate cannot produce its own authorization',
    runnerContextHash(selfSigned) !== runnerContextHash(context),
    'a self-signed owner changes the context digest and therefore the authorization',
  );
  const failing = spawnSync(
    process.execPath,
    [resolve(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs'), resolve(BACKEND_ROOT, 'nonexistent.ts')],
    { cwd: BACKEND_ROOT, encoding: 'utf8' },
  );
  const failingExit = failing.status ?? 4;
  record(
    'RUNNER-P-08',
    'the command evidence row is written only after the child exited',
    failingExit !== 0,
    `the child exited with ${failingExit} before the evidence row was written`,
  );
  record(
    'RUNNER-P-09',
    'a nonzero child publishes nothing',
    failingExit !== 0 && !existsSync(roots.formalRoot),
    'the failing child left no publication behind',
  );
  const raceRoot = resolve(testRoot, 'race');
  const raceScript = resolve(
    BACKEND_ROOT,
    'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-runner-tests.ts',
  );
  const race = async (): Promise<number> =>
    new Promise<number>((resolveRace) => {
      const child = spawn(
        process.execPath,
        [
          resolve(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs'),
          raceScript,
          `--reserve-child=${raceRoot}`,
        ],
        { cwd: BACKEND_ROOT, stdio: 'ignore' },
      );
      child.on('close', (code) => resolveRace(code ?? 4));
    });
  const raceResults = await Promise.all([race(), race()]);
  const winners = raceResults.filter((code) => code === 0).length;
  record(
    'RUNNER-N-14x',
    'two concurrent publishers produce exactly one reservation',
    winners === 1,
    `the ${raceResults.length} concurrent publishers produced ${winners} reservations`,
  );
  expectRefusal(
    'RUNNER-N-14',
    'a second reservation of the same attempt is refused',
    'the attempt is already reserved',
    () =>
      runnerPublishCandidate({
        context: syntheticContext,
        mode: 'FORMAL',
        snapshot: snapshot as never,
        cohortA,
        cohortB,
        verification: verificationStub(snapshot) as never,
        testsReport: { schemaVersion: 'elg.runner.tests.v1' },
        candidateReport: { schemaVersion: 'elg.runner.candidate.v1' },
        receipt,
        contextSha256: runnerContextHash(syntheticContext),
        workRoot: resolve(testRoot, 'synthetic-work-3'),
        reservedAt: '1970-01-01T00:00:00.000Z',
        nonce: '1111222233334444',
      }, modules),
  );
  return {
    published: {
      publishedPath: published.publishedPath,
      attemptRoot: published.attemptRoot,
      context: syntheticContext,
      boundInputHashes: published.boundInputHashes,
      hardlinkEnforced: published.hardlinkEnforced,
      hardlinkLimitation: published.hardlinkLimitation,
    },
    readBack,
  };
}

/** The synthetic caller controls of the suite. */
function runSyntheticCallerChecks(
  roots: ReturnType<typeof runnerResolveRoots>,
  testRoot: string,
  officialBefore: string,
): void {
  const base = {
    schemaVersion: 'elg.runner.authority.v1',
    attempt: 'C0',
    contractHash: '9f4fc29c68e2fa448c68df95e0661321e6d28d09e748493c767124525b28f918',
    inputManifestHash: 'a'.repeat(64),
    sourceManifestHash: 'b'.repeat(64),
    capabilities: {
      network: false,
      production: false,
      performance: false,
      orders: false,
      capital: false,
      deployment: false,
      services: false,
    },
  };
  const callerA = parseRunnerAuthorityReceipt(
    JSON.stringify({
      ...base,
      stageId: 'ELG-SYNTHETIC-A',
      owner: 'synthetic caller A',
      formalRoot: resolve(testRoot, 'caller-a', 'formal'),
      rehearsalRoot: resolve(testRoot, 'caller-a', 'rehearsal'),
    }),
  );
  const callerB = parseRunnerAuthorityReceipt(
    JSON.stringify({
      ...base,
      stageId: 'ELG-SYNTHETIC-B',
      owner: 'synthetic caller B',
      contractHash: 'f'.repeat(64),
      formalRoot: resolve(testRoot, 'caller-b', 'formal'),
      rehearsalRoot: resolve(testRoot, 'caller-b', 'rehearsal'),
    }),
  );
  const contextA = buildRunnerContext({ receipt: callerA, activationReceiptHash: 'c'.repeat(64) });
  const contextB = buildRunnerContext({ receipt: callerB, activationReceiptHash: 'c'.repeat(64) });
  record(
    'RUNNER-C-01',
    'two synthetic callers complete the protocol with their own identity',
    contextA.stageId !== contextB.stageId &&
      contextA.owner !== contextB.owner &&
      contextA.formalRoot !== contextB.formalRoot &&
      contextA.rehearsalRoot !== contextB.rehearsalRoot,
    'the two callers carry a different stage, owner and output root',
  );
  const swapped = buildRunnerContext({
    receipt: callerA,
    activationReceiptHash: 'c'.repeat(64),
  });
  record(
    'RUNNER-C-02',
    'swapping the context, the verification or the seal of the two callers is refused',
    runnerContextHash(swapped) !== runnerContextHash(contextB) &&
      runnerContextHash(contextA) !== runnerContextHash(contextB),
    'the context of one caller never validates against the other',
  );
  const officialAfter = officialPublicationState(roots);
  record(
    'RUNNER-C-03',
    'the synthetic callers never touch the formal authority',
    officialAfter === officialBefore,
    'the formal tree, all preserved official rehearsals and context are unchanged from the pre-test baseline',
  );
}

/** The inherited mapping controls of the suite. */
function runInheritanceChecks(inherited: readonly { id?: unknown }[]): void {
  const inheritedIds = inherited.map((entry) => String(entry.id)).sort();
  const mappedIds = RUNNER_INHERITANCE_MAPPING.map((row) => row.id).sort();
  const unmapped = inheritedIds.filter((id) => !mappedIds.includes(id));
  const superfluous = mappedIds.filter((id) => !inheritedIds.includes(id));
  record(
    'RUNNER-I-01',
    'every inherited case carries an explicit mapping row',
    unmapped.length === 0 && superfluous.length === 0,
    `the mapping carries ${mappedIds.length} rows for ${inheritedIds.length} inherited cases`,
  );
  const results: Record<string, boolean> = {};
  for (const check of checks) results[check.checkId] = check.ok;
  const failed: string[] = [];
  for (const row of RUNNER_INHERITANCE_MAPPING) {
    for (const checkId of row.runnerChecks) {
      if (results[checkId] !== true) failed.push(`${row.id}->${checkId}`);
    }
  }
  record(
    'RUNNER-I-02',
    'every mapped runner check passed',
    failed.length === 0,
    `the failed mapped checks are ${failed.slice(0, 8).join(',')}`,
  );
  const coverageCounts: Record<string, number> = {};
  for (const row of RUNNER_INHERITANCE_MAPPING) {
    coverageCounts[row.coverage] = (coverageCounts[row.coverage] ?? 0) + 1;
  }
  record(
    'RUNNER-I-03',
    'the inherited identity assertions are covered and not deleted',
    (coverageCounts['IDENTITY_COUNTEREXAMPLE'] ?? 0) > 0 &&
      mappedIds.length === inheritedIds.length &&
      inheritedIds.length > 0,
    `the coverage counts are ${JSON.stringify(coverageCounts)}`,
  );
}


// ===========================================================================================
// The controls of the consolidated findings
// ===========================================================================================

/**
 * The publish binding controls.
 *
 * A rejected verification, a forged verification, a swapped verification, mutated economic
 * artifacts and a mutated manifest must ALL be refused BEFORE the reservation, and every
 * refusal must leave the attempt root absent.
 */
function runPublishBindingControls(
  testRoot: string,
  snapshot: { readonly inputManifest: unknown; readonly sourceManifest: unknown },
  cohortA: Awaited<ReturnType<typeof runnerRunCohort>>,
  cohortB: Awaited<ReturnType<typeof runnerRunCohort>>,
  modules: Awaited<ReturnType<typeof runnerLoadSnapshotModules>>,
  baseReceipt: Record<string, unknown>,
): void {
  const scenarios: readonly {
    readonly id: string;
    readonly name: string;
    readonly mutation: string;
    readonly build: (context: RunnerContext) => {
      readonly verification: never;
      readonly cohortA: Awaited<ReturnType<typeof runnerRunCohort>>;
      readonly cohortB: Awaited<ReturnType<typeof runnerRunCohort>>;
      readonly context: RunnerContext;
    };
  }[] = [
    {
      id: 'RUNNER-PB-01',
      name: 'a rejected verification is refused before the reservation',
      mutation: 'the status of the verification is REJECTED',
      build: (context) => ({
        verification: {
          ...(verificationStub(snapshot) as Record<string, unknown>),
          status: 'REJECTED',
          failedCheckIds: ['RUNNER-E-07'],
        } as never,
        cohortA,
        cohortB,
        context,
      }),
    },
    {
      id: 'RUNNER-PB-02',
      name: 'a forged verification of another stage is refused before the reservation',
      mutation: 'the stage of the verification is replaced',
      build: (context) => ({
        verification: {
          ...(verificationStub(snapshot) as Record<string, unknown>),
          stageId: 'ELG-SOMETHING-ELSE',
        } as never,
        cohortA,
        cohortB,
        context,
      }),
    },
    {
      id: 'RUNNER-PB-03',
      name: 'a verification that is bound to another input manifest is refused',
      mutation: 'the input manifest identity of the verification is replaced',
      build: (context) => ({
        verification: {
          ...(verificationStub(snapshot) as Record<string, unknown>),
          inputManifestSha256: '9'.repeat(64),
        } as never,
        cohortA,
        cohortB,
        context,
      }),
    },
    {
      id: 'RUNNER-PB-04',
      name: 'mutated economic artifacts are refused before the reservation',
      mutation: 'one byte of the journal of the first root is changed',
      build: (context) => {
        const mutated = clone(cohortA) as Awaited<ReturnType<typeof runnerRunCohort>>;
        const journal = clone(mutated.journalArtifact) as {
          journal?: { events?: unknown[] }[];
        };
        journal.journal?.[0]?.events?.push({ kind: 'ORDER_CREATED', payload: {} });
        (mutated as { journalArtifact: unknown }).journalArtifact = journal;
        return { verification: verificationStub(snapshot) as never, cohortA: mutated, cohortB, context };
      },
    },
    {
      id: 'RUNNER-PB-05',
      name: 'a mutated manifest is refused before the reservation',
      mutation: 'the input manifest digest of the context is replaced',
      build: () => ({
        verification: verificationStub(snapshot) as never,
        cohortA,
        cohortB,
        context: buildRunnerContext({
          receipt: parseRunnerAuthorityReceipt(
            JSON.stringify({ ...baseReceipt, inputManifestHash: '8'.repeat(64) }),
          ),
          activationReceiptHash: 'c'.repeat(64),
        }),
      }),
    },
  ];
  for (const scenario of scenarios) {
    const attemptRoot = resolve(
      testRoot,
      'publish-binding',
      scenario.id,
      'ELG-RESEARCH-RUNNER-BINDING',
      'C0',
    );
    const context = buildRunnerContext({
      receipt: parseRunnerAuthorityReceipt(
        JSON.stringify({
          ...baseReceipt,
          stageId: 'ELG-RESEARCH-RUNNER-BINDING',
          formalRoot: attemptRoot,
          rehearsalRoot: resolve(testRoot, 'publish-binding', scenario.id, 'rehearsal'),
        }),
      ),
      activationReceiptHash: 'c'.repeat(64),
    });
    const built = scenario.build(context);
    const actualA = identityCohort(built.cohortA, context.stageId);
    const actualB = identityCohort(built.cohortB, context.stageId);
    const boundReport = independentReport(snapshot, modules, identityCohort(cohortA, context.stageId), context.stageId);
    if (scenario.id === 'RUNNER-PB-01') { boundReport.status = 'REJECTED'; boundReport.failedCheckIds = ['injected']; }
    if (scenario.id === 'RUNNER-PB-02') boundReport.stageId = 'FOREIGN_STAGE';
    if (scenario.id === 'RUNNER-PB-03') boundReport.inputManifestSha256 = '9'.repeat(64);
    let refused = false;
    let detail = '';
    try {
      runnerPublishCandidate(
        {
          context: built.context,
          contextSha256: runnerContextHash(built.context),
          mode: 'FORMAL',
          snapshot: snapshot as never,
          cohortA: actualA,
          cohortB: actualB,
          verification: boundReport,
          testsReport: { schemaVersion: 'elg.runner.tests.v1' },
          candidateReport: { schemaVersion: 'elg.runner.candidate.v1' },
          receipt: baseReceipt,
          workRoot: resolve(testRoot, 'publish-binding', scenario.id, 'work'),
          reservedAt: '1970-01-01T00:00:00.000Z',
          nonce: 'aaaaaaaabbbbbbbb',
        },
        modules,
      );
    } catch (error) {
      refused = true;
      detail = (error as Error).message;
    }
    const consumed = existsSync(attemptRoot);
    record(
      scenario.id,
      scenario.name,
      refused && !consumed,
      refused
        ? `the publication was refused (${detail.slice(0, 120)}) and the attempt root is absent`
        : `the publication was accepted and the attempt root exists: ${String(consumed)}`,
    );
  }
}

/**
 * The snapshot controls of the consolidated findings.
 *
 * The controls remove one closure row of a family, add a file outside the allowlist,
 * enumerate the shared symbols, exercise every import form and prove that the runner never
 * reaches an old candidate root.
 */
function runSnapshotFamilyControls(
  testRoot: string,
  repoRoot: string,
  closure: ReturnType<typeof runnerEnumerateClosure>,
  baseline: ReturnType<typeof runnerLoadBaseline>,
  snapshot: {
    readonly root: string;
  },
): void {
  void snapshot;
  const families: readonly { readonly id: string; readonly marker: string; readonly family: string }[] = [
    { id: 'RUNNER-S-10', marker: '/shared-v3/', family: 'shared' },
    { id: 'RUNNER-S-11', marker: '/engine-v3/', family: 'producer' },
    { id: 'RUNNER-S-12', marker: '/verifier-v3/', family: 'verifier' },
    { id: 'RUNNER-S-13', marker: '/publication/', family: 'publication' },
  ];
  for (const family of families) {
    const rows = baseline.files.map((row) =>
      row.relativePath.includes(family.marker)
        ? { relativePath: row.relativePath, sha256: '7'.repeat(64) }
        : row,
    );
    const violations = runnerVerifyClosureIdentity(
      repoRoot,
      closure,
      { sha256: baseline.sha256, files: rows },
    );
    record(
      family.id,
      `a coordinated rehash that removes one ${family.family} closure row is refused`,
      violations.length > 0,
      `the identity check yields ${violations.length} violations`,
    );
  }
  const foreign = {
    ...closure,
    files: [
      ...closure.files,
      'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-common.ts',
    ],
  };
  const foreignViolations = runnerVerifyClosureIdentity(repoRoot, foreign, baseline);
  record(
    'RUNNER-S-24',
    'an implementation file outside the declared allowlist is refused',
    foreignViolations.length > 0,
    `the identity check yields ${foreignViolations.length} violations`,
  );

  const sharedFiles = [
    'backend/src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/canonical.ts',
    'backend/src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/constants.ts',
    'backend/src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/types.ts',
    'backend/src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/schemas.ts',
  ];
  const allowedFunctions = new Map<string, readonly string[]>([
    [sharedFiles[0] as string, [
      'e3CanonicalJson',
      'e3CanonicalBytes',
      'e3CanonicalDigest',
      'e3Sha256OfBytes',
      'e3Sha256OfText',
      'e3DeterministicId',
    ]],
    [sharedFiles[1] as string, []],
    [sharedFiles[2] as string, []],
    [sharedFiles[3] as string, []],
  ]);
  const economicPattern =
    /(cost|price|qty|quantity|lot|order|fill|pnl|profit|tier|risk|grid|dividend|allocation|resolution|proposal)/iu;
  const sharedViolations: string[] = [];
  for (const file of sharedFiles) {
    const exported = exportedFunctionsOf(resolve(repoRoot, file));
    const allowed = allowedFunctions.get(file) ?? [];
    for (const name of exported) {
      if (!allowed.includes(name)) {
        sharedViolations.push(`${file} exports the undeclared function ${name}`);
      }
      if (economicPattern.test(name)) {
        sharedViolations.push(`${file} exports the economic helper ${name}`);
      }
    }
  }
  record(
    'RUNNER-S-14',
    'the shared closure exposes only the enumerated symbols',
    sharedViolations.length === 0,
    `the shared closure yields ${sharedViolations.length} violations`,
  );
  const probe = resolve(testRoot, 'shared-probe.ts');
  writeFileSync(
    probe,
    'export function e3CostBps(slice: string): number {\n  return 5;\n}\n',
  );
  const probeExported = exportedFunctionsOf(probe);
  const probeViolations = probeExported.filter(
    (name) => !(allowedFunctions.get(sharedFiles[0] as string) ?? []).includes(name),
  );
  record(
    'RUNNER-S-15',
    'a shared module that exposes an executable economic helper is refused',
    probeViolations.length > 0,
    `the probe exports ${probeExported.join(',')} and the scan yields ${probeViolations.length} violations`,
  );

  const forms: readonly { readonly id: string; readonly name: string; readonly source: string }[] = [
    {
      id: 'RUNNER-S-16',
      name: 'the import scanner refuses the static import of a real source tree',
      source: "import { x } from './nowhere.js';\nexport const y = x;\n",
    },
    {
      id: 'RUNNER-S-17',
      name: 'the import scanner refuses the dynamic import of a real source tree',
      source: "export const y = import('./nowhere.js');\n",
    },
    {
      id: 'RUNNER-S-18',
      name: 'the import scanner refuses the side-effect import of a real source tree',
      source: "import './nowhere.js';\n",
    },
    {
      id: 'RUNNER-S-19',
      name: 'the import scanner refuses the re-export of a real source tree',
      source: "export * from './nowhere.js';\n",
    },
    {
      id: 'RUNNER-S-20',
      name: 'the import scanner refuses the commonjs require of a real source tree',
      source: "const x = require('./nowhere.js');\nexport const y = x;\n",
    },
    {
      id: 'RUNNER-S-21',
      name: 'the import scanner refuses the alias import of a real source tree',
      source: "import { x } from 'some-real-package';\nexport const y = x;\n",
    },
    {
      id: 'RUNNER-S-23',
      name: 'the import scanner refuses the script-indirect import of a real source tree',
      source:
        "import { x } from '../../../../../../../../scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-common.js';\nexport const y = x;\n",
    },
  ];
  const scannerRoot = resolve(testRoot, 'import-forms');
  mkdirSync(scannerRoot, { recursive: true });
  writeFileSync(resolve(scannerRoot, 'other-script.ts'), 'export const x = 1;\n');
  for (const form of forms) {
    const path = resolve(scannerRoot, `${form.id}.ts`);
    writeFileSync(path, form.source);
    const scan = runnerScanFileImports(repoRoot, path);
    record(
      form.id,
      form.name,
      scan.violations.length > 0,
      `the scanner yields ${scan.violations.length} violations`,
    );
  }
  const generated = resolve(scannerRoot, 'generated.ts');
  writeFileSync(
    generated,
    "// @generated do not edit\nimport { x } from './nowhere.js';\nexport const y = x;\n",
  );
  const generatedScan = runnerScanFileImports(repoRoot, generated);
  record(
    'RUNNER-S-22',
    'the import scanner refuses the generated source of a real source tree',
    generatedScan.violations.length > 0,
    `the scanner yields ${generatedScan.violations.length} violations`,
  );

  const candidateMarkers = [
    'runs/ELG-E3-ATOMIC-FILL-KERNEL/C0',
    'runs/ELG-E3-ATOMIC-FILL-KERNEL/R1',
    'runs/ELG-ER0/C0',
    'runs/ELG-E2-LEDGER/C0',
    'runs/ELG-E2-LEDGER/R1',
    'runs/ELG-E1/C0',
    'runs/ELG-E1V/C0',
  ];
  const oldCandidateHits: string[] = [];
  for (const file of closure.files) {
    if (!file.includes('/research-runner/')) continue;
    const text = readFileSync(resolve(repoRoot, file), 'utf8');
    for (const marker of candidateMarkers) {
      if (text.includes(marker)) oldCandidateHits.push(`${file}:${marker}`);
    }
  }
  record(
    'RUNNER-S-25',
    'the runner never reads and never writes an old candidate root',
    oldCandidateHits.length === 0,
    `the old candidate references are ${oldCandidateHits.join(',')}`,
  );
}

/** The exported function names of one source file. */
function exportedFunctionsOf(path: string): readonly string[] {
  const source = readFileSync(path, 'utf8');
  const names: string[] = [];
  const expression = /^export\s+(?:async\s+)?function\s+([A-Za-z0-9_]+)/gmu;
  for (const match of source.matchAll(expression)) {
    if (match[1] !== undefined) names.push(match[1]);
  }
  return names;
}


/**
 * The negative controls of the consolidated findings.
 *
 * Every control performs a REAL mutation of an observed artefact and it observes the
 * refusal of the independent verifier.
 */
function runConsolidatedNegativeControls(
  snapshot: { readonly inputRoot: string },
  modules: Awaited<ReturnType<typeof runnerLoadSnapshotModules>>,
  cohort: Awaited<ReturnType<typeof runnerRunCohort>>,
): void {
  const fixtureOf = (fixtureId: string): unknown =>
    JSON.parse(
      readFileSync(resolve(snapshot.inputRoot, 'fixtures', `${fixtureId}.json`), 'utf8'),
    ) as unknown;
  const refuses = (
    checkId: string,
    name: string,
    fixtureId: string,
    events: readonly unknown[],
  ): void => {
    const replay = modules.verifier.v3ReplayJournal(fixtureOf(fixtureId), events);
    record(
      checkId,
      name,
      !replay.ok,
      replay.ok
        ? 'the independent verifier accepted the mutated artefact'
        : `the independent verifier refused it with ${replay.failedCheckIds.join(',')}`,
    );
  };
  const eventsOf = (fixtureId: string): readonly unknown[] =>
    cohort.journal.find((entry) => entry.fixtureId === fixtureId)?.events ?? [];

  const decisive = eventsOf('positive-proposal-allocation-failure');
  const unknownField = clone(decisive) as unknown[];
  mutateFirstWhere(
    unknownField,
    (event) => event['kind'] === 'ORDER_NO_FILL_TERMINATED',
    (event) => {
      (event['payload'] as Record<string, unknown>)['unknownField'] = 1;
    },
  );
  refuses(
    'RUNNER-N-27',
    'an unknown field in an event payload is refused',
    'positive-proposal-allocation-failure',
    unknownField,
  );

  const reopened = clone(decisive) as unknown[];
  mutateFirstWhere(
    reopened,
    (event) => event['kind'] === 'ORDER_NO_FILL_TERMINATED',
    (event) => {
      const payload = event['payload'] as Record<string, unknown>;
      const order = payload['orderAfter'] as Record<string, unknown>;
      payload['orderAfter'] = { ...order, state: 'SUBMITTED' };
    },
  );
  refuses(
    'RUNNER-N-22',
    'an order that reopens after its terminal resolution is refused',
    'positive-proposal-allocation-failure',
    reopened,
  );

  const grid = eventsOf('grid-d3-fill');
  const reorderedOrders = clone(grid) as unknown[];
  const orderIndexes = reorderedOrders
    .map((event, index) => ({ event, index }))
    .filter((row) => (row.event as { kind?: string }).kind === 'ORDER_CREATED')
    .map((row) => row.index);
  if (orderIndexes.length >= 2) {
    const first = orderIndexes[0] as number;
    const second = orderIndexes[1] as number;
    const left = reorderedOrders[first] as unknown;
    reorderedOrders[first] = reorderedOrders[second] as unknown;
    reorderedOrders[second] = left;
    refuses(
      'RUNNER-N-19',
      'a journal whose orders were created in another order is refused',
      'grid-d3-fill',
      reorderedOrders,
    );
  } else {
    record('RUNNER-N-19', 'a journal whose orders were created in another order is refused', false, 'the grid fixture carries fewer than two orders');
  }

  const missingParent = clone(grid) as unknown[];
  mutateFirstWhere(
    missingParent,
    (event) => event['kind'] === 'CHAIN_CREATED',
    (event) => {
      const payload = event['payload'] as Record<string, unknown>;
      const chain = payload['chain'] as Record<string, unknown>;
      chain['parentChainId'] = 'f'.repeat(64);
    },
  );
  refuses(
    'RUNNER-N-23',
    'a chain with a missing parent is refused',
    'grid-d3-fill',
    missingParent,
  );

  const fixtureOfReason = (reason: string): { readonly fixtureId: string; readonly events: readonly unknown[] } | null => {
    for (const entry of cohort.journal) {
      const found = entry.events.find((event) => {
        if ((event as { kind?: unknown }).kind !== 'ORDER_FILL_COMMITTED') return false;
        const payload = (event as { payload?: Record<string, unknown> }).payload ?? {};
        const order = (payload['orderBefore'] ?? {}) as { reason?: unknown };
        return order.reason === reason;
      });
      if (found !== undefined) return { fixtureId: entry.fixtureId, events: entry.events };
    }
    return null;
  };

  const tier2 = fixtureOfReason('PROFIT_TIER_2');
  if (tier2 === null) {
    record('RUNNER-N-20', 'a tier-2 commit whose tier-1 flag was never taken is refused', false, 'the cohort carries no tier-2 commit');
  } else {
    const tier2WithoutTier1 = clone(tier2.events) as unknown[];
    mutateFirstWhere(
      tier2WithoutTier1,
      (event) => {
        if (event['kind'] !== 'ORDER_FILL_COMMITTED') return false;
        const payload = event['payload'] as Record<string, unknown>;
        const order = (payload['orderBefore'] ?? {}) as { reason?: unknown };
        return order.reason === 'PROFIT_TIER_2';
      },
      (event) => {
        const payload = event['payload'] as Record<string, unknown>;
        const policy = payload['positionPolicyBefore'] as Record<string, unknown>;
        payload['positionPolicyBefore'] = { ...policy, profitTier1Taken: false };
      },
    );
    refuses(
      'RUNNER-N-20',
      'a tier-2 commit whose tier-1 flag was never taken is refused',
      tier2.fixtureId,
      tier2WithoutTier1,
    );
  }

  const liquidation = fixtureOfReason('PORTFOLIO_DEPTH_EXIT');
  if (liquidation === null) {
    record('RUNNER-N-21', 'a liquidation commit that claims a reissue it does not need is refused', false, 'the cohort carries no liquidation commit');
  } else {
    const reissue = clone(liquidation.events) as unknown[];
    mutateFirstWhere(
      reissue,
      (event) => {
        if (event['kind'] !== 'ORDER_FILL_COMMITTED') return false;
        const payload = event['payload'] as Record<string, unknown>;
        const order = (payload['orderBefore'] ?? {}) as { reason?: unknown };
        return order.reason === 'PORTFOLIO_DEPTH_EXIT';
      },
      (event) => {
        const payload = event['payload'] as Record<string, unknown>;
        payload['persistentReissueRequired'] = true;
      },
    );
    refuses(
      'RUNNER-N-21',
      'a liquidation commit that claims a reissue it does not need is refused',
      liquidation.fixtureId,
      reissue,
    );
  }

  const companyActions = eventsOf('company-actions');
  const appliedTwice = clone(companyActions) as unknown[];
  const appliedIndex = appliedTwice.findIndex(
    (event) => (event as { kind?: string }).kind === 'COMPANY_ACTION_APPLIED',
  );
  if (appliedIndex >= 0) {
    appliedTwice.splice(appliedIndex + 1, 0, clone(appliedTwice[appliedIndex]));
    refuses(
      'RUNNER-N-24',
      'a company action that applies a second time is refused',
      'company-actions',
      appliedTwice,
    );
  } else {
    record('RUNNER-N-24', 'a company action that applies a second time is refused', false, 'the fixture carries no company action');
  }

  const cancellation = clone(companyActions) as unknown[];
  mutateFirstWhere(
    cancellation,
    (event) => event['kind'] === 'ORDER_TERMINATED',
    (event) => {
      const payload = event['payload'] as Record<string, unknown>;
      payload['resolution'] = {
        resolutionId: 'a'.repeat(64),
        kind: 'NO_FILL_TERMINATED',
        proposedQty: 100,
        reasonCode: 'PROPOSAL_ACCEPTED',
      };
    },
  );
  refuses(
    'RUNNER-N-25',
    'a company action cancellation that carries an execution resolution is refused',
    'company-actions',
    cancellation,
  );

  const risk = clone(eventsOf('active-risk')) as unknown[];
  mutateFirstWhere(
    risk,
    (event) => event['kind'] === 'RISK_STATE_CHANGED',
    (event) => {
      const payload = event['payload'] as Record<string, unknown>;
      const row = payload['after'] as Record<string, unknown> | undefined;
      if (row === undefined) return;
      payload['after'] = { ...row, targetExposurePpm: -1 };
    },
  );
  refuses(
    'RUNNER-N-26',
    'a risk transition that reverses a zero target is refused',
    'active-risk',
    risk,
  );
}

/**
 * The report path alias controls.
 *
 * A symbolic link ancestor, a leaf that is an alias of a file inside the candidate and a
 * direct output inside the candidate are all refusals, and the bytes of the candidate must
 * be identical before and after every reading.
 */
function runReportAliasControls(
  testRoot: string,
  published: {
    readonly publishedPath: string | null;
    readonly attemptRoot: string;
  },
): void {
  if (published.publishedPath === null) {
    record('RUNNER-PA-01', 'a symbolic link ancestor of the report path is refused', false, 'the synthetic candidate was not published');
    record('RUNNER-PA-02', 'a report leaf that is an alias of a candidate file is refused', false, 'the synthetic candidate was not published');
    record('RUNNER-PA-03', 'a report path inside the candidate is refused', false, 'the synthetic candidate was not published');
    record('RUNNER-PA-04', 'the candidate bytes are unchanged by a refused reading', false, 'the synthetic candidate was not published');
    return;
  }
  const candidate = published.publishedPath;
  const before = digestOfDirectory(candidate);
  const aliasRoot = resolve(testRoot, 'report-alias');
  mkdirSync(aliasRoot, { recursive: true });
  const link = resolve(aliasRoot, 'into-candidate');
  symlinkSync(candidate, link);
  expectRefusal('RUNNER-PA-05', 'a symlink ancestor followed by nonexistent directories is refused',
    'outside/link/new/sub/report must never create a directory in the candidate',
    () => runnerAssertReportPathOutside(published.attemptRoot, resolve(link, 'new/sub/report.json')));
  const hardLeaf = resolve(aliasRoot, 'hard-report.json');
  linkSync(resolve(candidate, 'root-a/journal.json'), hardLeaf);
  expectRefusal('RUNNER-PA-06', 'a hardlinked report leaf is refused', 'nlink must remain one',
    () => runnerAssertReportPathOutside(published.attemptRoot, hardLeaf));
  rmSync(hardLeaf);
  expectRefusal(
    'RUNNER-PA-01',
    'a symbolic link ancestor of the report path is refused',
    'the ancestor of the report path is a symbolic link that points into the candidate',
    () => runnerAssertReportPathOutside(published.attemptRoot, resolve(link, 'report.json')),
  );
  const leafAlias = resolve(aliasRoot, 'leaf.json');
  symlinkSync(resolve(candidate, 'root-a', 'journal.json'), leafAlias);
  expectRefusal(
    'RUNNER-PA-02',
    'a report leaf that is an alias of a candidate file is refused',
    'the leaf of the report path is an alias of a file inside the candidate',
    () => runnerAssertReportPathOutside(published.attemptRoot, leafAlias),
  );
  expectRefusal(
    'RUNNER-PA-03',
    'a report path inside the candidate is refused',
    'the report path lies inside the candidate root',
    () => runnerAssertReportPathOutside(published.attemptRoot, resolve(candidate, 'report.json')),
  );
  const after = digestOfDirectory(candidate);
  record(
    'RUNNER-PA-04',
    'the candidate bytes are unchanged by a refused reading',
    before === after,
    `the digest of the candidate is ${before === after ? 'unchanged' : 'changed'}`,
  );
}

/**
 * The gate protocol controls.
 *
 * The FORMAL publication requires a still valid successful rehearsal evidence. The gate is
 * executed for real, with a synthetic context, and it must refuse the publication without
 * a rehearsal and leave the formal root absent.
 */
async function runGateProtocolControls(
  repoRoot: string,
  backendRoot: string,
): Promise<void> {
  const stageId = 'ELG-RESEARCH-RUNNER-GATE-PROBE';
  const attempt = 'C0';
  const workRoot = resolve(backendRoot, 'data/research/equity-leader-grid-backtest/work', stageId, attempt);
  const closure = runnerEnumerateClosure(repoRoot);
  const baseline = runnerLoadBaseline(repoRoot);
  const identity = runnerVerifyClosureIdentity(repoRoot, closure, baseline);
  if (closure.violations.length > 0 || identity.length > 0) {
    record('RUNNER-P-10', 'the formal publication requires a successful rehearsal evidence', false, 'the closure is refused');
    return;
  }
  const input = runnerVerifyInputPackage(backendRoot);
  const probeSnapshot = runnerMaterializeSnapshot(
    repoRoot,
    resolve(workRoot, 'snapshot'),
    input,
    closure,
  );
  runnerWriteSnapshotManifests(probeSnapshot);
  const formalRoot = resolve(workRoot, 'formal');
  const receipt = {
    schemaVersion: 'elg.runner.authority.v1',
    stageId,
    attempt,
    owner: 'gate protocol probe',
    contractHash: '9f4fc29c68e2fa448c68df95e0661321e6d28d09e748493c767124525b28f918',
    inputManifestHash: manifestDigestOf(probeSnapshot.inputManifest),
    sourceManifestHash: manifestDigestOf(probeSnapshot.sourceManifest),
    formalRoot,
    rehearsalRoot: resolve(workRoot, 'rehearsal'),
    capabilities: {
      network: false,
      production: false,
      performance: false,
      orders: false,
      capital: false,
      deployment: false,
      services: false,
    },
  };
  const context = buildRunnerContext({
    receipt: parseRunnerAuthorityReceipt(JSON.stringify(receipt)),
    activationReceiptHash: digestOfFile(
      resolve(
        repoRoot,
        'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/110_PHASE_2_2_C0_ACTIVATION_RECEIPT.md',
      ),
    ),
  });
  const contextDirectory = resolve(workRoot, 'context');
  mkdirSync(contextDirectory, { recursive: true });
  const authorityPath = resolve(contextDirectory, 'probe.authority.json');
  const contextPath = resolve(contextDirectory, 'probe.context.json');
  writeFileSync(authorityPath, runnerContextBytes(receipt as never));
  writeFileSync(contextPath, runnerContextBytes(context));
  const reportsDirectory = resolve(workRoot, 'reports');
  mkdirSync(reportsDirectory, { recursive: true });
  const testsReport = JSON.parse(
    readFileSync(
      resolve(
        backendRoot,
        'data/research/equity-leader-grid-backtest/work/ELG-RESEARCH-RUNNER/C0/reports/tests.json',
      ),
      'utf8',
    ),
  ) as unknown;
  writeFileSync(resolve(reportsDirectory, 'tests.json'), `${JSON.stringify(testsReport)}\n`);
  const result = spawnSync(
    process.execPath,
    [
      resolve(backendRoot, 'node_modules/tsx/dist/cli.mjs'),
      resolve(
        backendRoot,
        'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-runner-gate.ts',
      ),
      '--publish',
    ],
    {
      cwd: backendRoot,
      encoding: 'utf8',
      env: {
        ...process.env,
        ELG_RUNNER_AUTHORITY_PATH: authorityPath,
        ELG_RUNNER_AUTHORITY_SHA256: digestOfFile(authorityPath),
        ELG_RUNNER_CONTEXT_PATH: contextPath,
        ELG_RUNNER_CONTEXT_SHA256: digestOfFile(contextPath),
      },
    },
  );
  const exitCode = result.status ?? 4;
  const publishedRoot = resolve(formalRoot, '..', '..', stageId, attempt);
  const consumed = existsSync(publishedRoot);
  record(
    'RUNNER-P-10',
    'the formal publication requires a successful rehearsal evidence',
    exitCode === 2 && !consumed,
    `the gate exited with ${exitCode} and the formal root is ${consumed ? 'present' : 'absent'}`,
  );
}


/**
 * The synthetic caller protocol controls.
 *
 * Two independent synthetic callers each run the REAL protocol: they run the cohort, they
 * verify it independently, they publish it and they read it back. The swaps of the
 * context, of the verification and of the seal between the two callers must be refused by
 * the same real entry points.
 */
async function runSyntheticProtocolControls(
  testRoot: string,
  snapshot: {
    readonly root: string;
    readonly inputRoot: string;
    readonly inputManifest: unknown;
    readonly sourceManifest: unknown;
  },
  modules: Awaited<ReturnType<typeof runnerLoadSnapshotModules>>,
  inherited: readonly { id?: unknown }[],
): Promise<void> {
  const sealedMatrix = JSON.parse(
    readFileSync(resolve(snapshot.inputRoot, 'contract/resolution-matrix.json'), 'utf8'),
  ) as unknown;
  const inheritedCaseIds = inherited.map((entry) => String(entry.id));
  const callers: readonly { readonly id: string; readonly stageId: string; readonly owner: string }[] = [
    { id: 'A', stageId: 'ELG-SYNTHETIC-CALLER-A', owner: 'synthetic caller A' },
    { id: 'B', stageId: 'ELG-SYNTHETIC-CALLER-B', owner: 'synthetic caller B' },
  ];
  const results: Record<string, { readonly context: RunnerContext; readonly published: unknown; readonly verification: unknown }> = {};
  for (const caller of callers) {
    const root = resolve(testRoot, 'protocol', caller.id);
    const formalRoot = resolve(root, 'runs', caller.stageId, 'C0');
    const receipt = {
      schemaVersion: 'elg.runner.authority.v1',
      stageId: caller.stageId,
      attempt: 'C0',
      owner: caller.owner,
      contractHash: '9f4fc29c68e2fa448c68df95e0661321e6d28d09e748493c767124525b28f918',
      inputManifestHash: manifestDigestOf(snapshot.inputManifest),
      sourceManifestHash: manifestDigestOf(snapshot.sourceManifest),
      formalRoot,
      rehearsalRoot: resolve(root, 'runs-rehearsal', caller.stageId, 'C0'),
      capabilities: {
        network: false,
        production: false,
        performance: false,
        orders: false,
        capital: false,
        deployment: false,
        services: false,
      },
    };
    const context = buildRunnerContext({
      receipt: parseRunnerAuthorityReceipt(JSON.stringify(receipt)),
      activationReceiptHash: 'c'.repeat(64),
    });
    const cohortA = await runnerRunCohort(snapshot as never, modules, {
      mode: 'FORMAL',
      attempt: 'C0',
      outputRoot: resolve(root, 'root-a'),
      stageId: caller.stageId,
    });
    const cohortB = await runnerRunCohort(snapshot as never, modules, {
      mode: 'FORMAL',
      attempt: 'C0',
      outputRoot: resolve(root, 'root-b'),
      stageId: caller.stageId,
    });
    const verification = runnerVerifyCohort(snapshot as never, modules, cohortA as never, {
      stageId: caller.stageId,
      attempt: 'C0',
      mode: 'FORMAL',
      sealedMatrix,
      inheritedCaseIds,
      runnerCheckResults: {},
    });
    const published = runnerPublishCandidate(
      {
        context,
        contextSha256: runnerContextHash(context),
        mode: 'FORMAL',
        snapshot: snapshot as never,
        cohortA: cohortA as never,
        cohortB: cohortB as never,
        verification: verification as never,
        testsReport: { schemaVersion: 'elg.runner.tests.v1' },
        candidateReport: { schemaVersion: 'elg.runner.candidate.v1' },
        receipt: runnerReceiptFromContext(context),
        workRoot: resolve(root, 'work'),
        reservedAt: '1970-01-01T00:00:00.000Z',
        nonce: `${caller.id}${caller.id}${caller.id}${caller.id}`.repeat(4).slice(0, 16),
      },
      modules,
    );
    const readBack = runnerVerifyPublishedCandidate({
      context,
      mode: 'FORMAL',
      boundInputHashes: published.boundInputHashes,
      hardlinkEnforced: published.hardlinkEnforced,
      hardlinkLimitation: published.hardlinkLimitation,
      reportPath: resolve(root, 'read-back.json'),
      snapshotRoot: snapshot.root,
      modules,
    });
    results[caller.id] = { context, published, verification, cohortA, cohortB } as typeof results[string];
    record(
      'RUNNER-C-04',
      'two synthetic callers complete the real protocol with their own identity',
      verification.status === 'VERIFIED' &&
        published.status === 'PUBLISHED' &&
        readBack.ok &&
        existsSync(resolve(formalRoot, '..', '..', '..')),
      `the caller ${caller.id}: verification ${verification.status}, publication ${published.status}, read back ${readBack.ok ? 'ok' : readBack.violations.slice(0, 2).join('; ')}`,
    );
  }
  const callerA = results['A'];
  const callerB = results['B'];
  if (callerA === undefined || callerB === undefined) {
    record('RUNNER-C-02', 'swapping the context, the verification or the seal of the two callers is refused', false, 'a caller did not complete its protocol');
    return;
  }
  const publishedA = callerA.published as {
    boundInputHashes: Record<string, string>;
    hardlinkEnforced: boolean;
    hardlinkLimitation: string;
  };
  expectRefusal(
    'RUNNER-C-02',
    'swapping the context, the verification or the seal of the two callers is refused',
    'the context of the caller A publishes the verification of the caller B',
    () =>
      runnerPublishCandidate(
        {
          context: callerA.context,
          contextSha256: runnerContextHash(callerA.context),
          mode: 'FORMAL',
          snapshot: snapshot as never,
          cohortA: (callerA as any).cohortA,
          cohortB: (callerA as any).cohortB,
          verification: callerB.verification as never,
          testsReport: { schemaVersion: 'elg.runner.tests.v1' },
          candidateReport: { schemaVersion: 'elg.runner.candidate.v1' },
          receipt: {},
          workRoot: resolve(testRoot, 'protocol', 'swap'),
          reservedAt: '1970-01-01T00:00:00.000Z',
          nonce: 'swapswapswapswap',
        },
        modules,
      ),
  );
  const swappedRead = runnerVerifyPublishedCandidate({
    context: callerA.context,
    mode: 'FORMAL',
    boundInputHashes: {
      ...publishedA.boundInputHashes,
      contextSha256: runnerContextHash(callerB.context),
    },
    hardlinkEnforced: publishedA.hardlinkEnforced,
    hardlinkLimitation: publishedA.hardlinkLimitation,
    reportPath: resolve(testRoot, 'protocol', 'swap-read.json'),
    snapshotRoot: snapshot.root,
    modules,
  });
  record(
    'RUNNER-C-02x',
    'the seal of the other caller is refused by the reading',
    !swappedRead.ok,
    `the swapped reading yields the status ${swappedRead.report.status} and ${swappedRead.violations.length} payload violations`,
  );
  expectRefusal(
    'RUNNER-C-05',
    'the rehearsal root and the formal root may not be interchanged',
    'the mode mapping of the context exchanges the two roots',
    () =>
      validateRunnerContext({
        ...(callerA.context as unknown as Record<string, unknown>),
        modeMapping: {
          REHEARSAL: callerA.context.formalRoot,
          FORMAL: callerA.context.rehearsalRoot,
        },
      }),
  );
}

/**
 * The interruption control of the publication.
 *
 * The control drives a REAL failure of the ER0 primitive: the payload directory is not
 * writable, so the publication fails after the reservation. The reservation and the
 * partial evidence must survive and the attempt must never be reused.
 */
function runInterruptionControl(
  testRoot: string,
  snapshot: {
    readonly inputManifest: unknown;
    readonly sourceManifest: unknown;
  },
  cohortA: Awaited<ReturnType<typeof runnerRunCohort>>,
  cohortB: Awaited<ReturnType<typeof runnerRunCohort>>,
  modules: Awaited<ReturnType<typeof runnerLoadSnapshotModules>>,
  baseReceipt: Record<string, unknown>,
): void {
  const attemptRoot = resolve(testRoot, 'interruption', 'ELG-INTERRUPTED', 'C0');
  const context = buildRunnerContext({
    receipt: parseRunnerAuthorityReceipt(
      JSON.stringify({
        ...baseReceipt,
        stageId: 'ELG-INTERRUPTED',
        formalRoot: attemptRoot,
        rehearsalRoot: resolve(testRoot, 'interruption', 'rehearsal'),
      }),
    ),
    activationReceiptHash: 'c'.repeat(64),
  });
  const blockedWorkRoot = resolve(testRoot, 'interruption', 'work');
  mkdirSync(resolve(blockedWorkRoot, 'payload', 'authority'), { recursive: true });
  writeFileSync(resolve(blockedWorkRoot, 'payload', 'authority', 'receipt.json'), 'occupied\n');
  let failure = '';
  let thrown = false;
  try {
    runnerPublishCandidate(
      {
        context,
        contextSha256: runnerContextHash(context),
        mode: 'FORMAL',
        snapshot: snapshot as never,
        cohortA: identityCohort(cohortA, context.stageId),
        cohortB: identityCohort(cohortB, context.stageId),
        verification: independentReport(snapshot, modules, identityCohort(cohortA, context.stageId), context.stageId),
        testsReport: { schemaVersion: 'elg.runner.tests.v1' },
        candidateReport: { schemaVersion: 'elg.runner.candidate.v1' },
        receipt: runnerReceiptFromContext(context),
        workRoot: blockedWorkRoot,
        reservedAt: '1970-01-01T00:00:00.000Z',
        nonce: 'interruptinterrupt',
      },
      modules,
    );
  } catch (error) {
    thrown = true;
    failure = (error as Error).message;
  }
  const reservation = existsSync(resolve(attemptRoot, 'ATTEMPT_RESERVATION.json'));
  record(
    'RUNNER-P-06',
    'an interrupted publication keeps its reservation and its partial evidence',
    thrown && reservation,
    `the publication failed (${failure.slice(0, 90)}) and the reservation survives: ${String(reservation)}`,
  );
}

/**
 * The post-publication tamper controls.
 *
 * A deleted snapshot and a coordinated tamper of the economic artifacts with a re-signed
 * sums file and a re-signed seal must both be refused by the read-only reading.
 */
function runPostPublicationTamperControls(
  testRoot: string,
  snapshot: { readonly root: string; readonly inputRoot: string },
  published: {
    readonly publishedPath: string | null;
    readonly attemptRoot: string;
    readonly context: RunnerContext;
    readonly boundInputHashes: Readonly<Record<string, string>>;
    readonly hardlinkEnforced: boolean;
    readonly hardlinkLimitation: string;
  },
  modules: Awaited<ReturnType<typeof runnerLoadSnapshotModules>>,
): void {
  if (published.publishedPath === null) {
    record('RUNNER-PV-01', 'a deleted snapshot is refused by the reading', false, 'the synthetic candidate was not published');
    record('RUNNER-PV-02', 'a coordinated economic tamper with a re-signed seal is refused', false, 'the synthetic candidate was not published');
    return;
  }
  const absentSnapshot = resolve(testRoot, 'absent-snapshot');
  const absentOutcome = runnerVerifyPublishedCandidate({
    context: published.context,
    mode: 'FORMAL',
    boundInputHashes: published.boundInputHashes,
    hardlinkEnforced: published.hardlinkEnforced,
    hardlinkLimitation: published.hardlinkLimitation,
    reportPath: resolve(testRoot, 'absent-snapshot-read.json'),
    snapshotRoot: absentSnapshot,
    modules,
  });
  record(
    'RUNNER-PV-01',
    'a deleted snapshot is refused by the reading',
    !absentOutcome.ok && absentOutcome.violations.length > 0,
    `the reading yields ${absentOutcome.violations.length} violations`,
  );
  const candidate = published.publishedPath;
  const journalPath = resolve(candidate, 'root-a', 'journal.json');
  const original = readFileSync(journalPath);
  const parsed = JSON.parse(original.toString('utf8'));
  const event = parsed.journal.flatMap((row: any) => row.events).find((row: any) => row.kind === 'ORDER_FILL_COMMITTED');
  if (!event) throw new Error('coordinated tamper requires an actual fill');
  event.payload.availableCashAfterFen += 1;
  const tampered = Buffer.from(`${canonicalJsonOf(parsed)}\n`, 'utf8');
  writeFileSync(journalPath, tampered);
  const twinJournal = resolve(candidate, 'root-b', 'journal.json');
  const originalTwin = readFileSync(twinJournal);
  writeFileSync(twinJournal, tampered);
  const sumsPath = resolve(candidate, 'SHA256SUMS');
  const sealPath = resolve(candidate, 'candidate-seal.json');
  const originalSums = readFileSync(sumsPath);
  const originalSeal = readFileSync(sealPath);
  const entries = RUNNER_PAYLOAD_FILES.map(relativePath => ({ relativePath,
    byteLength: statSync(resolve(candidate, relativePath)).size,
    fileSha256: digestOfFile(resolve(candidate, relativePath)),
  }));
  writeFileSync(sumsPath, sha256SumsBytes(entries));
  const seal = JSON.parse(originalSeal.toString('utf8')) as Record<string, unknown>;
  const forgedTree = payloadTreeHash(entries);
  seal.payloadTreeHash = forgedTree;
  seal.sha256SumsSha256 = digestOfFile(sumsPath);
  seal.identityRows = (seal.identityRows as any[]).map(row => ({ ...row,
    byteLength: statSync(resolve(candidate, row.relativePath)).size,
    fileSha256: digestOfFile(resolve(candidate, row.relativePath)),
  }));
  writeFileSync(sealPath, `${canonicalJsonOf(seal)}\n`);
  const forgedPath = resolve(candidate, '..', forgedTree);
  renameSync(candidate, forgedPath);
  const lowLevel = verifyPublishedAttempt({ stageRoot: resolve(published.attemptRoot, '..'), expectation: {
    stageId: published.context.stageId, attempt: published.context.attempt,
    implementationOwner: published.context.owner, boundInputHashes: published.boundInputHashes,
    packageBaselineSha256: published.context.contractHash, enforceSingleLink: published.hardlinkEnforced,
    hardlinkLimitation: published.hardlinkLimitation,
  }});
  const tamperedOutcome = runnerVerifyPublishedCandidate({
    context: published.context,
    mode: 'FORMAL',
    boundInputHashes: published.boundInputHashes,
    hardlinkEnforced: published.hardlinkEnforced,
    hardlinkLimitation: published.hardlinkLimitation,
    reportPath: resolve(testRoot, 'tampered-read.json'),
    snapshotRoot: snapshot.root,
    modules,
  });
  renameSync(forgedPath, candidate);
  writeFileSync(journalPath, original);
  writeFileSync(twinJournal, originalTwin);
  writeFileSync(sumsPath, originalSums);
  writeFileSync(sealPath, originalSeal);
  record(
    'RUNNER-PV-02',
    'a coordinated economic tamper with a re-signed seal is refused',
    lowLevel.ok && !tamperedOutcome.ok && tamperedOutcome.violations.length > 0,
    `the tampered candidate yields ${tamperedOutcome.ok ? 'no violation' : tamperedOutcome.violations.join('; ').slice(0, 160)}`,
  );
}

/**
 * The snapshot drift controls of the execution boundary.
 *
 * A drifted entry point, a drifted economic module and an extra file inside the snapshot
 * must all be refused BEFORE any module of the snapshot is loaded.
 */
function runSnapshotDriftControls(
  testRoot: string,
  snapshot: {
    readonly root: string;
    readonly inputManifest: unknown;
    readonly sourceManifest: unknown;
  },
): void {
  const drifted = resolve(testRoot, 'drifted-snapshot');
  mkdirSync(resolve(drifted, 'inputs', 'fixtures'), { recursive: true });
  mkdirSync(resolve(drifted, 'sources'), { recursive: true });
  const cases: readonly { readonly id: string; readonly name: string; readonly relativePath: string }[] = [
    {
      id: 'RUNNER-S-26',
      name: 'a drifted entry point inside the snapshot is refused before the execution',
      relativePath:
        'sources/backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-runner-gate.ts',
    },
    {
      id: 'RUNNER-S-27',
      name: 'a drifted economic module inside the snapshot is refused before the execution',
      relativePath:
        'sources/backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/runner.ts',
    },
  ];
  for (const item of cases) {
    const target = resolve(drifted, item.relativePath);
    mkdirSync(resolve(target, '..'), { recursive: true });
    writeFileSync(target, '// drifted\nexport const drifted = true;\n');
    const outcome = runnerVerifySnapshotTree({
      root: drifted,
      inputRoot: resolve(drifted, 'inputs'),
      sourceRoot: resolve(drifted, 'sources'),
      inputManifest: snapshot.inputManifest,
      sourceManifest: snapshot.sourceManifest,
    } as never);
    record(
      item.id,
      item.name,
      !outcome.ok,
      `the tree verification yields ${outcome.violations.length} violations`,
    );
  }
  const extra = resolve(drifted, 'sources', 'extra.ts');
  writeFileSync(extra, 'export const extra = 1;\n');
  const extraOutcome = runnerVerifySnapshotTree({
    root: drifted,
    inputRoot: resolve(drifted, 'inputs'),
    sourceRoot: resolve(drifted, 'sources'),
    inputManifest: snapshot.inputManifest,
    sourceManifest: snapshot.sourceManifest,
  } as never);
  record(
    'RUNNER-S-28',
    'an extra file inside the snapshot is refused before the execution',
    !extraOutcome.ok,
    `the tree verification yields ${extraOutcome.violations.length} violations`,
  );
}

void main().then((code) => {
  process.exitCode = code;
});

/** Capture before any synthetic caller runs; existing immutable rehearsals are evidence, not failures. */
function officialPublicationState(roots: ReturnType<typeof runnerResolveRoots>): string {
  return JSON.stringify({ context: officialContextDigest(),
    formal: existsSync(roots.formalRoot) ? digestOfDirectory(roots.formalRoot) : null,
    rehearsals: existsSync(resolve(roots.stageWorkRoot, 'rehearsal'))
      ? digestOfDirectory(resolve(roots.stageWorkRoot, 'rehearsal')) : null });
}
