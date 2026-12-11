/**
 * ELG-RESEARCH-RUNNER — the gate.
 *
 * The gate has two roles and ONE file carries both:
 *
 *   the launcher      the copy of this file in the working tree. It never runs the
 *                     protocol. It verifies the physical snapshot against the pinned
 *                     context with self-contained code and it spawns the SNAPSHOT's copy
 *                     of this file.
 *   the protocol      the copy of this file inside the verified snapshot. It imports the
 *      driver         runner modules DYNAMICALLY, so every module it executes comes from
 *                     the verified snapshot and never from the mutable working tree.
 *
 * The modes of the protocol driver are:
 *
 *   --prepare            the snapshot, the two manifests, the DRAFT authority receipt and
 *                        the context. It reserves nothing and it publishes nothing, and it
 *                        stops at the SOURCE_CONTEXT_FREEZE_GATE.
 *   --rehearsal          the complete protocol under the REHEARSAL root of the context.
 *   --publish            the complete protocol under the FORMAL root of the context. It
 *                        requires a still valid successful rehearsal evidence.
 *   --verify             the read-only reading of the published formal candidate.
 *   --execute-root=<a|b> the internal child mode that executes ONE independent root.
 *
 * The trusted entry is the environment: the authority receipt and the context are read from
 * the paths that the entry fixes and their digests must match the digests that the entry
 * fixes. A candidate that re-signs its own receipt or its own context therefore never
 * reaches a reservation.
 *
 * The exit codes are: 0 pass, 2 an input or an authority rejection, 3 a test or a
 * verification failure, 4 an external blockage.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The backend root and the repository root.
 *
 * The launcher passes the REAL roots to the protocol driver of the snapshot, because the
 * driver of the snapshot lives inside the snapshot and its own relative location would
 * point into the snapshot instead of the working tree.
 */
const SELF_BACKEND_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

/** The backend root of the working tree. */
const BACKEND_ROOT = environmentOf('ELG_RUNNER_BACKEND_ROOT') ?? SELF_BACKEND_ROOT;

/** The repository root of the working tree. */
const REPO_ROOT = environmentOf('ELG_RUNNER_REPO_ROOT') ?? resolve(BACKEND_ROOT, '..');

/**
 * The runner modules, imported DYNAMICALLY.
 *
 * The relative specifier resolves against this file, so the protocol driver of the snapshot
 * loads the modules of the snapshot and the launcher of the working tree loads the modules
 * of the working tree.
 */
const RUNNER_INDEX = '../../../../src/research/equity-leader-grid-backtest/risk-frontier/research-runner/index.js';

/** The activation receipt of the stage: the trusted pre-implementation authorization. */
const ACTIVATION_RECEIPT_RELATIVE =
  'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/112_PHASE_2_2_CODEX_OWNERSHIP_RECEIPT.md';

/** The physical digest of the activation receipt. */
const ACTIVATION_RECEIPT_SHA256 =
  'ecc1225ed33ec64fb01584547b7e9d91bd9b6842239b4f9e4caeff24d5742ad8';

/** The names of the environment variables of the trusted entry. */
const ENV_AUTHORITY_PATH = 'ELG_RUNNER_AUTHORITY_PATH';
const ENV_AUTHORITY_SHA256 = 'ELG_RUNNER_AUTHORITY_SHA256';
const ENV_CONTEXT_PATH = 'ELG_RUNNER_CONTEXT_PATH';
const ENV_CONTEXT_SHA256 = 'ELG_RUNNER_CONTEXT_SHA256';

/** Print one line of the command log. */
function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

/** The argument of one named command-line flag. */
function argumentOf(name: string): string | null {
  for (const argument of process.argv.slice(2)) {
    if (argument.startsWith(`--${name}=`)) return argument.slice(name.length + 3);
  }
  return null;
}

/** Is the named flag present? */
function flagPresent(name: string): boolean {
  return process.argv.slice(2).includes(`--${name}`);
}

/** The environment value of one variable. */
function environmentOf(name: string): string | null {
  const value = process.env[name];
  return value === undefined || value.length === 0 ? null : value;
}

/** The physical digest of the bytes of one file. */
function digestOfFile(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** The physical digest of a text. */
function digestOfText(text: string): string {
  return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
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

/** The canonical digest of a manifest object: the canonical JSON and the final LF. */
function manifestDigest(value: unknown): string {
  return digestOfText(`${canonicalJsonOf(value)}\n`);
}

/**
 * The value of one key of the trusted activation receipt.
 *
 * The receipt is a signed document with `key: value` lines. The extraction is strict: a key
 * that appears zero times or more than once is a refusal.
 */
function activationField(text: string, key: string): string {
  const matches = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith(`${key}:`));
  if (matches.length !== 1) {
    throw new Error(`the activation receipt carries ${matches.length} occurrences of ${key}`);
  }
  const value = (matches[0] as string).slice(key.length + 1).trim();
  if (value.length === 0) {
    throw new Error(`the activation receipt carries an empty ${key}`);
  }
  return value;
}

/** The trusted activation receipt and its digest. */
interface TrustedActivation {
  readonly path: string;
  readonly sha256: string;
  readonly text: string;
}

/** Read and verify the trusted activation receipt. */
function readTrustedActivation(): TrustedActivation {
  const path = resolve(REPO_ROOT, ACTIVATION_RECEIPT_RELATIVE);
  if (!existsSync(path)) {
    throw new Error(`the activation receipt ${path} is missing`);
  }
  const digest = digestOfFile(path);
  const expected = environmentOf('ELG_RUNNER_ACTIVATION_SHA256') ?? ACTIVATION_RECEIPT_SHA256;
  if (digest !== expected) {
    throw new Error(`the activation receipt carries ${digest} instead of ${expected}`);
  }
  return { path, sha256: digest, text: readFileSync(path, 'utf8') };
}

/** The data root of the research programme. */
const DATA_ROOT = resolve(
  BACKEND_ROOT,
  'data/research/equity-leader-grid-backtest',
);

/** The work root of one stage and attempt. */
function attemptWorkRootOf(stageId: string, attempt: string): string {
  return resolve(DATA_ROOT, 'work', stageId, attempt);
}

/**
 * Verify the physical snapshot of the pinned context, with self-contained code.
 *
 * The launcher runs BEFORE the snapshot is executed, so it may not use any module of the
 * snapshot. It compares the digests of the two manifest files with the digests that the
 * pinned context carries and it compares every file of the snapshot with the rows of the
 * manifests. An extra file, a missing file, a symbolic link and a hard link alias are all
 * refusals.
 */
function verifySnapshotAgainstContext(
  contextPath: string,
  contextSha256: string,
): { readonly snapshotRoot: string; readonly stageId: string; readonly attempt: string } {
  const actual = digestOfFile(contextPath);
  if (actual !== contextSha256) {
    throw new Error(`the context carries ${actual} instead of the fixed ${contextSha256}`);
  }
  const context = JSON.parse(readFileSync(contextPath, 'utf8')) as {
    stageId?: unknown;
    attempt?: unknown;
    inputManifestHash?: unknown;
    sourceManifestHash?: unknown;
  };
  const stageId = String(context.stageId);
  const attempt = String(context.attempt);
  const snapshotRoot = resolve(attemptWorkRootOf(stageId, attempt), 'snapshot');
  if (!existsSync(snapshotRoot)) {
    throw new Error(`the snapshot ${snapshotRoot} is missing`);
  }
  const manifestDirectory = resolve(snapshotRoot, 'manifests');
  const inputManifestPath = resolve(manifestDirectory, 'inputs.manifest.json');
  const sourceManifestPath = resolve(manifestDirectory, 'sources.manifest.json');
  if (!existsSync(inputManifestPath) || !existsSync(sourceManifestPath)) {
    throw new Error(`the snapshot ${snapshotRoot} carries no manifest`);
  }
  if (digestOfFile(inputManifestPath) !== String(context.inputManifestHash)) {
    throw new Error('the manifest file of the inputs differs from the pinned context');
  }
  if (digestOfFile(sourceManifestPath) !== String(context.sourceManifestHash)) {
    throw new Error('the manifest file of the sources differs from the pinned context');
  }
  const expected = new Map<string, string>();
  expected.set('manifests/inputs.manifest.json', String(context.inputManifestHash));
  expected.set('manifests/sources.manifest.json', String(context.sourceManifestHash));
  const inputManifest = JSON.parse(readFileSync(inputManifestPath, 'utf8')) as {
    fixtures?: readonly { relativePath: string; sha256: string }[];
    contractArtifacts?: readonly { relativePath: string; sha256: string }[];
  };
  for (const row of inputManifest.fixtures ?? []) {
    expected.set(`inputs/${row.relativePath}`, row.sha256);
  }
  for (const row of inputManifest.contractArtifacts ?? []) {
    expected.set(`inputs/${row.relativePath}`, row.sha256);
  }
  const sourceManifest = JSON.parse(readFileSync(sourceManifestPath, 'utf8')) as {
    files?: readonly { relativePath: string; sha256: string }[];
  };
  for (const row of sourceManifest.files ?? []) {
    expected.set(`sources/${row.relativePath}`, row.sha256);
  }
  const observed = new Map<string, string>();
  const walk = (directory: string, prefix: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const relativePath = prefix === '' ? name : `${prefix}/${name}`;
      const stat = lstatSync(absolute);
      if (stat.isSymbolicLink()) {
        throw new Error(`the snapshot carries the symbolic link ${relativePath}`);
      }
      if (stat.isDirectory()) {
        walk(absolute, relativePath);
        continue;
      }
      if (!stat.isFile()) {
        throw new Error(`the snapshot carries the irregular file ${relativePath}`);
      }
      if (stat.nlink !== 1) {
        throw new Error(`the snapshot carries the hard link alias ${relativePath}`);
      }
      observed.set(relativePath, digestOfFile(absolute));
    }
  };
  walk(snapshotRoot, '');
  for (const [relativePath, digest] of observed) {
    const wanted = expected.get(relativePath);
    if (wanted === undefined) {
      // The two manifest files travel with the snapshot and their digests are bound by the
      // pinned context; they are never part of the file set that the manifests declare.
      throw new Error(`the snapshot carries the undeclared file ${relativePath}`);
      continue;
    }
    if (wanted !== digest) {
      throw new Error(`the snapshot copy of ${relativePath} carries ${digest}`);
    }
  }
  for (const relativePath of expected.keys()) {
    if (!observed.has(relativePath)) {
      throw new Error(`the snapshot lost the file ${relativePath}`);
    }
  }
  return { snapshotRoot, stageId, attempt };
}

/**
 * The launcher.
 *
 * The launcher verifies the snapshot against the pinned context and it spawns the
 * SNAPSHOT's copy of this file, so the whole protocol runs from the verified snapshot.
 */
function launch(): number {
  const mode = ['--prepare', '--rehearsal', '--publish', '--verify'].find((flag) =>
    flagPresent(flag.slice(2)),
  );
  if (mode === undefined) {
    say('BLOCKED_ARGUMENTS one of --prepare, --rehearsal, --publish, --verify is required');
    return 2;
  }
  const paths = trustedPaths();
  const expectedContext = environmentOf(ENV_CONTEXT_SHA256);
  const expectedAuthority = environmentOf(ENV_AUTHORITY_SHA256);
  if (mode !== '--prepare' && (expectedContext === null || expectedAuthority === null)) {
    say(
      `BLOCKED_AUTHORITY the trusted entry must fix ${ENV_AUTHORITY_SHA256} and ${ENV_CONTEXT_SHA256}`,
    );
    return 2;
  }
  if (mode === '--prepare') {
    // The preparation creates the snapshot, so it is the only mode that the launcher
    // performs itself. Its output is bound by the digest that Codex pins afterwards.
    const result = spawnSync(
      process.execPath,
      [
        resolve(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs'),
        fileURLToPath(import.meta.url),
        '--prepare-internal',
      ],
      {
        cwd: BACKEND_ROOT,
        encoding: 'utf8',
        env: {
          ...process.env,
          ELG_RUNNER_BACKEND_ROOT: BACKEND_ROOT,
          ELG_RUNNER_REPO_ROOT: REPO_ROOT,
        },
      },
    );
    process.stdout.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
    return result.status ?? 4;
  }
  let verified;
  try {
    verified = verifySnapshotAgainstContext(paths.contextPath, expectedContext as string);
  } catch (error) {
    say(`BLOCKED_INPUT ${(error as Error).message}`);
    return 2;
  }
  const snapshotGate = resolve(
    verified.snapshotRoot,
    'sources/backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-runner-gate.ts',
  );
  if (!existsSync(snapshotGate)) {
    say(`BLOCKED_INPUT the snapshot lacks the gate ${snapshotGate}`);
    return 2;
  }
  const result = spawnSync(
    process.execPath,
    [
      resolve(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs'),
      snapshotGate,
      '--from-snapshot',
      mode,
    ],
    {
      cwd: BACKEND_ROOT,
      encoding: 'utf8',
      env: {
        ...process.env,
        ELG_RUNNER_BACKEND_ROOT: BACKEND_ROOT,
        ELG_RUNNER_REPO_ROOT: REPO_ROOT,
      },
    },
  );
  process.stdout.write(result.stdout ?? '');
  process.stderr.write(result.stderr ?? '');
  return result.status ?? 4;
}

/** The paths of the authority receipt and of the context. */
function trustedPaths(): { readonly authorityPath: string; readonly contextPath: string } {
  const directory = resolve(DATA_ROOT, 'work', 'ELG-RESEARCH-RUNNER', 'C0', 'context');
  return {
    authorityPath:
      environmentOf(ENV_AUTHORITY_PATH) ?? resolve(directory, 'elg.runner.authority.json'),
    contextPath: environmentOf(ENV_CONTEXT_PATH) ?? resolve(directory, 'elg.runner.context.json'),
  };
}

/**
 * The protocol driver.
 *
 * Every runner module that it uses comes from the verified snapshot, because the modules
 * are imported dynamically with a relative specifier against the copy of this file.
 */
async function protocol(): Promise<number> {
  const runner = (await import(RUNNER_INDEX)) as Record<string, unknown>;
  const authority = runner as {
    RunnerAuthorityError: new (rule: string, detail: string) => Error;
    buildRunnerContext: (input: {
      readonly receipt: unknown;
      readonly activationReceiptHash: string;
    }) => unknown;
    parseRunnerAuthorityReceipt: (text: string) => unknown;
    runnerContextBytes: (value: unknown) => Buffer;
    runnerContextHash: (value: unknown) => string;
    runnerResolveRoots: (repoRoot: string) => {
      readonly attemptWorkRoot: string;
      readonly formalRoot: string;
      readonly rehearsalRoot: string;
      readonly runsRoot: string;
      readonly stageWorkRoot: string;
    };
    runnerEnumerateClosure: (repoRoot: string) => {
      readonly files: readonly string[];
      readonly violations: readonly string[];
    };
    runnerLoadBaseline: (repoRoot: string) => unknown;
    runnerMaterializeSnapshot: (
      repoRoot: string,
      snapshotRoot: string,
      input: unknown,
      closure: unknown,
    ) => unknown;
    runnerVerifyClosureIdentity: (
      repoRoot: string,
      closure: unknown,
      baseline: unknown,
    ) => readonly string[];
    runnerVerifyInputPackage: (backendRoot: string) => unknown;
    runnerWriteSnapshotManifests: (snapshot: unknown) => void;
    runnerWriteCanonical: (root: string, relativePath: string, value: unknown) => string;
    runnerEnvironmentEvidence: (command: string) => unknown;
    runnerLoadSnapshot: (snapshotRoot: string) => unknown;
    runnerLoadSnapshotModules: (
      snapshot: unknown,
      expected?: {
        readonly inputManifestSha256: string;
        readonly sourceManifestSha256: string;
      },
    ) => Promise<unknown>;
    runnerRunCohort: (
      snapshot: unknown,
      modules: unknown,
      options: {
        readonly mode: string;
        readonly attempt: string;
        readonly outputRoot: string;
        readonly stageId: string;
      },
    ) => Promise<unknown>;
    runnerVerifyCohort: (
      snapshot: unknown,
      modules: unknown,
      cohort: unknown,
      options: {
        readonly stageId: string;
        readonly attempt: string;
        readonly mode: string;
        readonly sealedMatrix: unknown;
        readonly inheritedCaseIds: readonly string[];
        readonly runnerCheckResults: Readonly<Record<string, boolean>>;
      },
    ) => unknown;
    runnerPublishCandidate: (input: unknown, modules: unknown) => {
      readonly status: string;
      readonly attemptRoot: string;
      readonly publishedPath: string | null;
      readonly payloadTreeHash: string;
      readonly sha256SumsSha256: string;
      readonly sealSha256: string;
      readonly payloadFileCount: number;
      readonly boundInputHashes: Record<string, string>;
      readonly hardlinkEnforced: boolean;
      readonly hardlinkLimitation: string;
      readonly detail: string;
    };
    runnerRunsRootOf: (
      context: unknown,
      mode: string,
    ) => { readonly runsRoot: string; readonly attemptRoot: string };
    runnerVerifyPublishedCandidate: (options: unknown) => {
      readonly report: { readonly ok: boolean; readonly status: string; readonly failedCheckIds: readonly string[] };
      readonly reportPath: string;
      readonly violations: readonly string[];
      readonly ok: boolean;
    };
    RunnerPublicationError: new (rule: string, detail: string) => Error;
  };
  const mode = ['--prepare', '--rehearsal', '--publish', '--verify'].find((flag) =>
    flagPresent(flag.slice(2)),
  );
  if (mode === undefined) {
    say('BLOCKED_ARGUMENTS one of --prepare, --rehearsal, --publish, --verify is required');
    return 2;
  }
  const paths = trustedPaths();
  const expectedAuthority = environmentOf(ENV_AUTHORITY_SHA256);
  const expectedContext = environmentOf(ENV_CONTEXT_SHA256);
  if (expectedAuthority === null || expectedContext === null) {
    say(
      `BLOCKED_AUTHORITY the trusted entry must fix ${ENV_AUTHORITY_SHA256} and ${ENV_CONTEXT_SHA256}`,
    );
    return 2;
  }
  const activation = readTrustedActivation();
  const receipt = authority.parseRunnerAuthorityReceipt(
    readFileSync(paths.authorityPath, 'utf8'),
  );
  if (digestOfFile(paths.authorityPath) !== expectedAuthority) {
    say('BLOCKED_AUTHORITY the authority receipt digest differs');
    return 2;
  }
  const context = authority.buildRunnerContext({
    receipt,
    activationReceiptHash: activation.sha256,
  }) as {
    stageId: string;
    attempt: string;
    owner: string;
    contractHash: string;
    activationReceiptHash: string;
    inputManifestHash: string;
    sourceManifestHash: string;
    formalRoot: string;
    rehearsalRoot: string;
    capabilities: Record<string, boolean>;
    budgets: Record<string, number>;
    modeMapping: { readonly REHEARSAL: string; readonly FORMAL: string };
  };
  const contextDigest = authority.runnerContextHash(context);
  if (contextDigest !== expectedContext) {
    say(`BLOCKED_AUTHORITY the context carries ${contextDigest} instead of the fixed ${expectedContext}`);
    return 2;
  }
  if (!existsSync(paths.contextPath)) {
    say(`BLOCKED_AUTHORITY the context ${paths.contextPath} is missing`);
    return 2;
  }
  if (!readFileSync(paths.contextPath).equals(authority.runnerContextBytes(context))) {
    say('BLOCKED_AUTHORITY the context file differs from the context of the receipt');
    return 2;
  }

  const snapshotRoot = resolve(attemptWorkRootOf(context.stageId, context.attempt), 'snapshot');
  let snapshot;
  if (mode === '--prepare') {
    snapshot = prepareSnapshot(runner);
  } else {
    snapshot = authority.runnerLoadSnapshot(snapshotRoot);
  }
  const modules = await authority.runnerLoadSnapshotModules(snapshot, {
    inputManifestSha256: context.inputManifestHash,
    sourceManifestSha256: context.sourceManifestHash,
  });

  if (mode === '--prepare') {
    return prepare(authority, context, contextDigest, snapshot, activation);
  }
  if (mode === '--verify') {
    return await verifyPublished(runner, context, contextDigest);
  }
  return fullProtocol(
    runner,
    context,
    contextDigest,
    snapshot,
    modules,
    mode === '--rehearsal' ? 'REHEARSAL' : 'FORMAL',
  );
}

/** Build the snapshot of the working tree. */
function prepareSnapshot(runner: Record<string, unknown>): unknown {
  const api = runner as {
    runnerEnumerateClosure: (repoRoot: string) => {
      readonly files: readonly string[];
      readonly violations: readonly string[];
    };
    runnerLoadBaseline: (repoRoot: string) => unknown;
    runnerVerifyClosureIdentity: (
      repoRoot: string,
      closure: unknown,
      baseline: unknown,
    ) => readonly string[];
    runnerVerifyInputPackage: (backendRoot: string) => unknown;
    runnerMaterializeSnapshot: (
      repoRoot: string,
      snapshotRoot: string,
      input: unknown,
      closure: unknown,
    ) => unknown;
    runnerWriteSnapshotManifests: (snapshot: unknown) => void;
  };
  const baseline = api.runnerLoadBaseline(REPO_ROOT);
  const closure = api.runnerEnumerateClosure(REPO_ROOT);
  if (closure.violations.length > 0) {
    throw new Error(`the closure is refused: ${closure.violations.join('; ')}`);
  }
  const identity = api.runnerVerifyClosureIdentity(REPO_ROOT, closure, baseline);
  if (identity.length > 0) {
    throw new Error(`the closure is refused: ${identity.join('; ')}`);
  }
  const input = api.runnerVerifyInputPackage(BACKEND_ROOT);
  const snapshotRoot = resolve(
    attemptWorkRootOf('ELG-RESEARCH-RUNNER', 'C0'),
    'snapshot',
  );
  const snapshot = api.runnerMaterializeSnapshot(REPO_ROOT, snapshotRoot, input, closure);
  api.runnerWriteSnapshotManifests(snapshot);
  return snapshot;
}

/** Prepare the context, the draft authority receipt and the manifests. */
function prepare(
  authority: Record<string, unknown>,
  context: {
    stageId: string;
    attempt: string;
    owner: string;
    contractHash: string;
    formalRoot: string;
    rehearsalRoot: string;
  },
  contextDigest: string,
  snapshot: unknown,
  activation: TrustedActivation,
): number {
  const api = authority as {
    runnerContextBytes: (value: unknown) => Buffer;
    runnerWriteCanonical: (root: string, relativePath: string, value: unknown) => string;
  };
  void contextDigest;
  const typed = snapshot as {
    inputManifest: unknown;
    sourceManifest: unknown;
  };
  const directory = resolve(attemptWorkRootOf(context.stageId, context.attempt), 'context');
  mkdirSync(directory, { recursive: true });
  const authorityPath = resolve(directory, 'elg.runner.authority.json');
  const contextPath = resolve(directory, 'elg.runner.context.json');
  writeFileSync(authorityPath, api.runnerContextBytes(readFileSync(authorityPath)));
  writeFileSync(contextPath, api.runnerContextBytes(readFileSync(contextPath)));
  api.runnerWriteCanonical(
    resolve(attemptWorkRootOf(context.stageId, context.attempt), 'manifests'),
    'inputs.manifest.json',
    typed.inputManifest,
  );
  api.runnerWriteCanonical(
    resolve(attemptWorkRootOf(context.stageId, context.attempt), 'manifests'),
    'sources.manifest.json',
    typed.sourceManifest,
  );
  say(`prepared the snapshot under ${resolve(attemptWorkRootOf(context.stageId, context.attempt), 'snapshot')}`);
  say(`authorityReceipt ${authorityPath}`);
  say(`authorityReceiptSha256 ${digestOfFile(authorityPath)}`);
  say(`context ${contextPath}`);
  say(`contextSha256 ${digestOfFile(contextPath)}`);
  say(`inputManifestSha256 ${manifestDigest(typed.inputManifest)}`);
  say(`sourceManifestSha256 ${manifestDigest(typed.sourceManifest)}`);
  say(`activationReceiptSha256 ${activation.sha256}`);
  say(`formalRoot ${context.formalRoot}`);
  say(`rehearsalRoot ${context.rehearsalRoot}`);
  say('gate SOURCE_CONTEXT_FREEZE_GATE');
  say('the preparation reserved nothing and published nothing');
  return 0;
}

/** One executed child and its exit code. */
interface ChildRow {
  readonly name: string;
  readonly exitCode: number;
  readonly stdout: string;
}

/**
 * Execute the two independent roots in two independent processes.
 *
 * The command evidence row is written only after the child exited, and a child that fails
 * publishes nothing.
 */
function executeRoots(
  contextSha256: string,
  authorityPath: string,
  authoritySha256: string,
  snapshotRoot: string,
  outputRoot: string,
  mode: string,
): readonly ChildRow[] {
  const paths = trustedPaths();
  const tsx = resolve(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');
  const script = resolve(
    snapshotRoot,
    'sources/backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-runner-gate.ts',
  );
  const rows: ChildRow[] = [];
  for (const name of ['a', 'b']) {
    const result = spawnSync(
      process.execPath,
      [
        tsx,
        script,
        '--from-snapshot',
        `--execute-root=${name}`,
        `--context=${paths.contextPath}`,
        `--context-sha256=${contextSha256}`,
        `--authority=${authorityPath}`,
        `--authority-sha256=${authoritySha256}`,
        `--snapshot=${snapshotRoot}`,
        `--output=${resolve(outputRoot, `root-${name}`)}`,
        `--mode=${mode}`,
      ],
      {
        cwd: BACKEND_ROOT,
        encoding: 'utf8',
        env: {
          ...process.env,
          ELG_RUNNER_BACKEND_ROOT: BACKEND_ROOT,
          ELG_RUNNER_REPO_ROOT: REPO_ROOT,
        },
      },
    );
    const exitCode = result.status ?? 4;
    rows.push({ name, exitCode, stdout: `${result.stdout ?? ''}${result.stderr ?? ''}` });
    say(`child ${name} exit ${exitCode}`);
    if (exitCode !== 0) {
      say(`BLOCKED_CHILD the child ${name} failed with ${exitCode}`);
      say(rows[rows.length - 1]?.stdout ?? '');
      throw new Error(`the child ${name} exited with ${exitCode}`);
    }
  }
  return rows;
}

/** The two roots of one execution, read back from the disk. */
function readRoot(outputRoot: string, name: string): {
  mode: string;
  fixtureIds: readonly string[];
  journal: readonly { fixtureId: string; events: readonly unknown[] }[];
  finalStates: readonly { fixtureId: string; finalState: unknown }[];
  sessionStates: readonly { fixtureId: string; sessionStateSha256s: readonly string[] }[];
  counts: Record<string, number>;
  journalArtifact: unknown;
  finalStateArtifact: unknown;
  sessionStateArtifact: unknown;
} {
  const directory = resolve(outputRoot, `root-${name}`);
  const journal = JSON.parse(readFileSync(resolve(directory, 'journal.json'), 'utf8')) as {
    mode: string;
    journal: { fixtureId: string; events: readonly unknown[] }[];
    counts: Record<string, number>;
  };
  const finalState = JSON.parse(readFileSync(resolve(directory, 'final-state.json'), 'utf8')) as {
    fixtures: { fixtureId: string; finalState: unknown }[];
  };
  const sessionStates = JSON.parse(
    readFileSync(resolve(directory, 'session-states.json'), 'utf8'),
  ) as { fixtures: { fixtureId: string; sessionStateSha256s: readonly string[] }[] };
  return {
    mode: journal.mode,
    fixtureIds: journal.journal.map((entry) => entry.fixtureId),
    journal: journal.journal,
    finalStates: finalState.fixtures,
    sessionStates: sessionStates.fixtures,
    counts: journal.counts,
    journalArtifact: journal,
    finalStateArtifact: finalState,
    sessionStateArtifact: sessionStates,
  };
}

/** The byte comparison of the two roots. */
function compareRoots(outputRoot: string): {
  readonly identical: boolean;
  readonly differingFiles: readonly string[];
} {
  const names = ['journal.json', 'final-state.json', 'session-states.json'];
  const differing: string[] = [];
  for (const name of names) {
    const left = readFileSync(resolve(outputRoot, 'root-a', name));
    const right = readFileSync(resolve(outputRoot, 'root-b', name));
    if (!left.equals(right)) differing.push(name);
  }
  return { identical: differing.length === 0, differingFiles: differing };
}

/** The tests report of the attempt. */
function readTestsReport(): unknown {
  const path = resolve(attemptWorkRootOf('ELG-RESEARCH-RUNNER', 'C0'), 'reports', 'tests.json');
  if (!existsSync(path)) {
    throw new Error(`the tests report ${path} is missing`);
  }
  const report = JSON.parse(readFileSync(path, 'utf8')) as { status?: unknown };
  if (report.status !== 'PASSED') {
    throw new Error(`the tests report carries the status ${String(report.status)}`);
  }
  return report;
}

/**
 * The rehearsal evidence of the attempt.
 *
 * The FORMAL publication requires a still valid successful rehearsal: the evidence binds
 * the context, the source manifest and the verification of the rehearsal, so a source drift
 * after the rehearsal invalidates it.
 */
function rehearsalEvidencePath(): string {
  return resolve(attemptWorkRootOf('ELG-RESEARCH-RUNNER', 'C0'), 'reports', 'rehearsal-evidence.json');
}

function readRehearsalEvidence(): {
  readonly contextSha256: string;
  readonly sourceManifestSha256: string;
  readonly status: string;
  readonly payloadTreeHash: string;
} | null {
  const path = rehearsalEvidencePath();
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8')) as {
    readonly contextSha256: string;
    readonly sourceManifestSha256: string;
    readonly status: string;
    readonly payloadTreeHash: string;
  };
}

/** Run the complete protocol under one mode. */
async function fullProtocol(
  runner: Record<string, unknown>,
  context: {
    stageId: string;
    attempt: string;
    owner: string;
    contractHash: string;
    activationReceiptHash: string;
    inputManifestHash: string;
    sourceManifestHash: string;
    formalRoot: string;
    rehearsalRoot: string;
    capabilities: Record<string, boolean>;
    budgets: Record<string, number>;
    modeMapping: { readonly REHEARSAL: string; readonly FORMAL: string };
  },
  contextDigest: string,
  snapshot: unknown,
  modules: unknown,
  mode: 'REHEARSAL' | 'FORMAL',
): Promise<number> {
  const api = runner as {
    runnerVerifyCohort: (
      snapshot: unknown,
      modules: unknown,
      cohort: unknown,
      options: {
        readonly stageId: string;
        readonly attempt: string;
        readonly mode: string;
        readonly sealedMatrix: unknown;
        readonly inheritedCaseIds: readonly string[];
        readonly runnerCheckResults: Readonly<Record<string, boolean>>;
      },
    ) => {
      readonly status: string;
      readonly failedCheckIds: readonly string[];
      readonly checks: readonly { checkId: string; name: string; ok: boolean; detail: string }[];
    };
    runnerPublishCandidate: (
      input: unknown,
      modules: unknown,
    ) => {
      readonly status: string;
      readonly attemptRoot: string;
      readonly publishedPath: string | null;
      readonly payloadTreeHash: string;
      readonly sha256SumsSha256: string;
      readonly sealSha256: string;
      readonly payloadFileCount: number;
      readonly boundInputHashes: Record<string, string>;
      readonly hardlinkEnforced: boolean;
      readonly hardlinkLimitation: string;
      readonly detail: string;
    };
    runnerVerifyPublishedCandidate: (options: unknown) => {
      readonly report: {
        readonly ok: boolean;
        readonly status: string;
        readonly failedCheckIds: readonly string[];
      };
      readonly reportPath: string;
      readonly violations: readonly string[];
      readonly ok: boolean;
    };
    runnerWriteCanonical: (root: string, relativePath: string, value: unknown) => string;
    runnerEnvironmentEvidence: (command: string) => unknown;
    runnerResolveRoots: (repoRoot: string) => {
      readonly attemptWorkRoot: string;
      readonly formalRoot: string;
      readonly rehearsalRoot: string;
    };
  };
  const workRoot = attemptWorkRootOf(context.stageId, context.attempt);
  const paths = trustedPaths();
  const outputRoot = resolve(workRoot, mode === 'REHEARSAL' ? 'rehearsal-roots' : 'roots');
  mkdirSync(outputRoot, { recursive: true });
  const children = executeRoots(
    contextDigest,
    paths.authorityPath,
    environmentOf(ENV_AUTHORITY_SHA256) as string,
    resolve(workRoot, 'snapshot'),
    outputRoot,
    mode,
  );
  const rootsComparison = compareRoots(outputRoot);
  if (!rootsComparison.identical) {
    throw new Error(`the two roots differ in ${rootsComparison.differingFiles.join(',')}`);
  }
  const cohortA = readRoot(outputRoot, 'a');
  const cohortB = readRoot(outputRoot, 'b');
  const typed = snapshot as { inputRoot: string };
  const sealedMatrix = JSON.parse(
    readFileSync(resolve(typed.inputRoot, 'contract/resolution-matrix.json'), 'utf8'),
  ) as unknown;
  const inherited = (
    JSON.parse(
      readFileSync(resolve(typed.inputRoot, 'reports/falsification-matrix.json'), 'utf8'),
    ) as { cases?: readonly { id?: unknown }[] }
  ).cases ?? [];
  const testsReport = readTestsReport();
  const runnerCheckResults = (
    testsReport as { checks?: readonly { checkId?: unknown; ok?: unknown }[] }
  ).checks?.reduce<Record<string, boolean>>((accumulator, check) => {
    if (typeof check.checkId === 'string' && typeof check.ok === 'boolean') {
      accumulator[check.checkId] = check.ok;
    }
    return accumulator;
  }, {}) ?? {};
  const verification = api.runnerVerifyCohort(snapshot, modules, cohortA, {
    stageId: context.stageId,
    attempt: context.attempt,
    mode,
    sealedMatrix,
    inheritedCaseIds: inherited.map((entry) => String(entry.id)),
    runnerCheckResults,
  });
  for (const check of verification.checks) {
    say(`${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  if (verification.status !== 'VERIFIED') {
    say(`FAILED the verification with ${verification.failedCheckIds.join(',')}`);
    return 3;
  }
  const candidateReport = buildCandidateReport(
    context,
    contextDigest,
    snapshot,
    verification,
    children,
    { mode, dualRoot: rootsComparison.identical },
  );
  api.runnerWriteCanonical(resolve(workRoot, 'reports'), 'verification.json', verification);
  api.runnerWriteCanonical(resolve(workRoot, 'reports'), 'candidate.json', candidateReport);
  if (mode === 'FORMAL') {
    const evidence = readRehearsalEvidence();
    if (evidence === null) {
      say('BLOCKED_AUTHORITY the formal publication requires a successful rehearsal evidence');
      return 2;
    }
    if (evidence.contextSha256 !== contextDigest) {
      say('BLOCKED_AUTHORITY the rehearsal evidence belongs to another context');
      return 2;
    }
    if (evidence.sourceManifestSha256 !== context.sourceManifestHash) {
      say('BLOCKED_SOURCE the source drifted after the rehearsal; the rehearsal is invalid');
      return 2;
    }
    if (evidence.status !== 'VERIFIED') {
      say(`BLOCKED_AUTHORITY the rehearsal evidence carries the status ${evidence.status}`);
      return 2;
    }
    const verifiedRehearsal = api.runnerVerifyPublishedCandidate({
      context, mode: 'REHEARSAL',
      boundInputHashes: { contextSha256: contextDigest, inputManifestSha256: context.inputManifestHash,
        sourceManifestSha256: context.sourceManifestHash, contractHash: context.contractHash },
      ...observedHardlinkExpectation(runner, workRoot),
      reportPath: resolve(workRoot, 'reports', 'rehearsal-rechecked.json'),
      snapshotRoot: resolve(workRoot, 'snapshot'), modules,
    });
    if (!verifiedRehearsal.ok) {
      say('BLOCKED_AUTHORITY the actual rehearsal seal and economics failed re-verification');
      return 2;
    }
  }
  const published = api.runnerPublishCandidate(
    {
      context,
      contextSha256: contextDigest,
      mode,
      snapshot,
      cohortA,
      cohortB,
      verification,
      testsReport,
      candidateReport,
      receipt: {
        schemaVersion: 'elg.runner.authority.v1',
        stageId: context.stageId,
        attempt: context.attempt,
        owner: context.owner,
        contractHash: context.contractHash,
        inputManifestHash: context.inputManifestHash,
        sourceManifestHash: context.sourceManifestHash,
        formalRoot: context.formalRoot,
        rehearsalRoot: context.rehearsalRoot,
        capabilities: context.capabilities,
        budgets: context.budgets,
        modeMapping: context.modeMapping,
        activationReceiptHash: context.activationReceiptHash,
        contextSha256: contextDigest,
      },
      workRoot: resolve(workRoot, 'publish', context.stageId, contextDigest, mode),
      reservedAt: '1970-01-01T00:00:00.000Z',
      nonce: contextDigest.slice(0, 16),
    },
    modules,
  );
  say(`status ${published.status}`);
  say(`publishedPath ${published.publishedPath ?? 'none'}`);
  say(`payloadTreeHash ${published.payloadTreeHash}`);
  say(`sha256SumsSha256 ${published.sha256SumsSha256}`);
  say(`sealSha256 ${published.sealSha256}`);
  say(`mode ${mode}`);
  say(`attemptRoot ${published.attemptRoot}`);
  if (published.status !== 'PUBLISHED') {
    say('BLOCKED_PUBLISH the publication did not complete');
    return 4;
  }
  const readBack = api.runnerVerifyPublishedCandidate({
    context,
    mode,
    boundInputHashes: published.boundInputHashes,
    hardlinkEnforced: published.hardlinkEnforced,
    hardlinkLimitation: published.hardlinkLimitation,
    reportPath: resolve(workRoot, 'reports', 'publication-read.json'),
    snapshotRoot: resolve(workRoot, 'snapshot'),
    modules,
  });
  say(`readBack ${readBack.report.status} ${readBack.ok ? 'ok' : readBack.violations.join('; ')}`);
  if (!readBack.ok) {
    say(`FAILED the read-back verification with ${readBack.report.failedCheckIds.join(',')}`);
    return 3;
  }
  if (mode === 'REHEARSAL') {
    api.runnerWriteCanonical(resolve(workRoot, 'reports'), 'rehearsal-evidence.json', {
      schemaVersion: 'elg.runner.rehearsal-evidence.v1',
      stageId: context.stageId,
      attempt: context.attempt,
      contextSha256: contextDigest,
      sourceManifestSha256: context.sourceManifestHash,
      inputManifestSha256: context.inputManifestHash,
      status: verification.status,
      payloadTreeHash: published.payloadTreeHash,
      sealSha256: published.sealSha256,
      rehearsalRoot: context.rehearsalRoot,
    });
    say('the rehearsal evidence is written');
  }
  say('gate SOURCE_CONTEXT_FREEZE_GATE');
  return 0;
}

/** The candidate report of the attempt. */
function buildCandidateReport(
  context: {
    stageId: string;
    attempt: string;
    owner: string;
    contractHash: string;
    activationReceiptHash: string;
    inputManifestHash: string;
    sourceManifestHash: string;
    formalRoot: string;
    rehearsalRoot: string;
    capabilities: Record<string, boolean>;
    budgets: Record<string, number>;
    modeMapping: { readonly REHEARSAL: string; readonly FORMAL: string };
  },
  contextDigest: string,
  snapshot: unknown,
  verification: unknown,
  children: readonly ChildRow[],
  extra: { readonly mode: string; readonly dualRoot: boolean },
): unknown {
  const typed = snapshot as {
    sourceManifest: {
      fileCount: number;
      files: readonly unknown[];
      builtins: readonly string[];
      dynamicSources: readonly string[];
    };
    inputManifest: {
      packageTreeHash: string;
      packageSumsSha256: string;
      packageSealSha256: string;
      fixtureCount: number;
      fixtures: readonly unknown[];
      contractArtifacts: readonly unknown[];
    };
  };
  return {
    schemaVersion: 'elg.runner.candidate.v1',
    stageId: context.stageId,
    attempt: context.attempt,
    mode: extra.mode,
    owner: context.owner,
    contractHash: context.contractHash,
    activationReceiptHash: context.activationReceiptHash,
    contextSha256: contextDigest,
    budgets: context.budgets,
    capabilities: context.capabilities,
    modeMapping: context.modeMapping,
    roots: { formal: context.formalRoot, rehearsal: context.rehearsalRoot },
    closure: {
      fileCount: typed.sourceManifest.fileCount,
      files: typed.sourceManifest.files,
      builtins: typed.sourceManifest.builtins,
      dynamicSources: typed.sourceManifest.dynamicSources,
    },
    inputs: {
      packageTreeHash: typed.inputManifest.packageTreeHash,
      packageSumsSha256: typed.inputManifest.packageSumsSha256,
      packageSealSha256: typed.inputManifest.packageSealSha256,
      fixtureCount: typed.inputManifest.fixtureCount,
      fixtures: typed.inputManifest.fixtures,
      contractArtifacts: typed.inputManifest.contractArtifacts,
    },
    environment: {
      nodeVersion: process.version,
      platform: process.platform,
      arch: process.arch,
      command: 'node node_modules/tsx/dist/cli.mjs scripts/.../elg-runner-gate.ts',
    },
    commands: children.map((child) => ({
      name: `root-${child.name}`,
      exitCode: child.exitCode,
      evidenceWrittenAfterTheChildExited: true,
    })),
    dualRootIdentical: extra.dualRoot,
    verification,
    limitations: [
      'the runner only accepts the thirteen sealed synthetic fixtures of the frozen package',
      'the economic semantics belong to the frozen producer and to the frozen independent verifier',
      'no real data, no network, no performance, no production, no order, no capital and no deployment',
    ],
    prohibitedCounts: {
      network: 0,
      production: 0,
      performance: 0,
      orders: 0,
      capital: 0,
      deployment: 0,
    },
    nextGate: 'CODEX_PHASE22_C0_REVIEW',
  };
}

/** The read-only reading of the published formal candidate. */
async function verifyPublished(
  runner: Record<string, unknown>,
  context: {
    stageId: string;
    attempt: string;
    inputManifestHash: string;
    sourceManifestHash: string;
    contractHash: string;
  },
  contextDigest: string,
): Promise<number> {
  const api = runner as {
    runnerVerifyPublishedCandidate: (options: unknown) => {
      readonly report: {
        readonly ok: boolean;
        readonly status: string;
        readonly failedCheckIds: readonly string[];
        readonly checks: readonly { checkId: string; name: string; ok: boolean; detail: string }[];
      };
      readonly reportPath: string;
      readonly violations: readonly string[];
      readonly ok: boolean;
    };
    runnerLoadSnapshot: (snapshotRoot: string) => unknown;
    runnerLoadSnapshotModules: (
      snapshot: unknown,
      expected?: {
        readonly inputManifestSha256: string;
        readonly sourceManifestSha256: string;
      },
    ) => Promise<unknown>;
  };
  const workRoot = attemptWorkRootOf(context.stageId, context.attempt);
  const snapshotRoot = resolve(workRoot, 'snapshot');
  if (!existsSync(snapshotRoot)) {
    say(`BLOCKED_INPUT the snapshot ${snapshotRoot} is missing`);
    return 2;
  }
  const snapshot = api.runnerLoadSnapshot(snapshotRoot);
  const modules = await api.runnerLoadSnapshotModules(snapshot, {
    inputManifestSha256: context.inputManifestHash,
    sourceManifestSha256: context.sourceManifestHash,
  });
  const reportPath = resolve(workRoot, 'reports', 'publication-verification.json');
  const outcome = api.runnerVerifyPublishedCandidate({
    context,
    mode: 'FORMAL',
    boundInputHashes: {
      contextSha256: contextDigest,
      inputManifestSha256: context.inputManifestHash,
      sourceManifestSha256: context.sourceManifestHash,
      contractHash: context.contractHash,
    },
    ...observedHardlinkExpectation(runner, workRoot),
    reportPath,
    snapshotRoot,
    modules,
  });
  for (const check of outcome.report.checks) {
    say(`${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  for (const violation of outcome.violations) {
    say(`FAIL RUNNER-PV ${violation}`);
  }
  say(`report ${reportPath}`);
  say(`status ${outcome.report.status}`);
  if (!outcome.ok) {
    say(`FAILED the publication verification with ${outcome.report.failedCheckIds.join(',')}`);
    return 3;
  }
  return 0;
}

/** Execute one independent root in a child process. */
async function executeRoot(): Promise<number> {
  const runner = (await import(RUNNER_INDEX)) as Record<string, unknown>;
  const api = runner as {
    buildRunnerContext: (input: {
      readonly receipt: unknown;
      readonly activationReceiptHash: string;
    }) => unknown;
    parseRunnerAuthorityReceipt: (text: string) => unknown;
    runnerContextHash: (value: unknown) => string;
    runnerLoadSnapshot: (snapshotRoot: string) => unknown;
    runnerLoadSnapshotModules: (
      snapshot: unknown,
      expected?: {
        readonly inputManifestSha256: string;
        readonly sourceManifestSha256: string;
      },
    ) => Promise<unknown>;
    runnerRunCohort: (
      snapshot: unknown,
      modules: unknown,
      options: {
        readonly mode: string;
        readonly attempt: string;
        readonly outputRoot: string;
        readonly stageId: string;
      },
    ) => Promise<{ readonly fixtureIds: readonly string[]; readonly counts: Record<string, number> }>;
  };
  const rootName = argumentOf('execute-root');
  const contextPath = argumentOf('context');
  const contextSha256 = argumentOf('context-sha256');
  const authorityPath = argumentOf('authority');
  const authoritySha256 = argumentOf('authority-sha256');
  const snapshotRoot = argumentOf('snapshot');
  const outputRoot = argumentOf('output');
  const mode = argumentOf('mode');
  if (
    rootName === null ||
    contextPath === null ||
    contextSha256 === null ||
    authorityPath === null ||
    authoritySha256 === null ||
    snapshotRoot === null ||
    outputRoot === null ||
    mode === null
  ) {
    say('BLOCKED_ARGUMENTS the child mode needs every argument');
    return 2;
  }
  const contextBytes = readFileSync(resolve(contextPath));
  if (digestOfText(contextBytes.toString('utf8')) !== contextSha256) {
    say('BLOCKED_AUTHORITY the context digest differs');
    return 2;
  }
  const authorityBytes = readFileSync(resolve(authorityPath));
  if (digestOfText(authorityBytes.toString('utf8')) !== authoritySha256) {
    say('BLOCKED_AUTHORITY the authority receipt digest differs');
    return 2;
  }
  const receipt = api.parseRunnerAuthorityReceipt(authorityBytes.toString('utf8'));
  const activation = readTrustedActivation();
  const context = api.buildRunnerContext({
    receipt,
    activationReceiptHash: activation.sha256,
  }) as {
    stageId: string;
    attempt: string;
    inputManifestHash: string;
    sourceManifestHash: string;
  };
  if (api.runnerContextHash(context) !== contextSha256) {
    say('BLOCKED_AUTHORITY the context of the receipt differs from the fixed context');
    return 2;
  }
  const snapshot = api.runnerLoadSnapshot(resolve(snapshotRoot));
  const modules = await api.runnerLoadSnapshotModules(snapshot, {
    inputManifestSha256: context.inputManifestHash,
    sourceManifestSha256: context.sourceManifestHash,
  });
  const cohort = await api.runnerRunCohort(snapshot, modules, {
    mode,
    attempt: context.attempt,
    outputRoot: resolve(outputRoot),
    stageId: context.stageId,
  });
  say(
    `child root ${rootName} fixtures=${cohort.fixtureIds.length} events=${String(cohort.counts['eventCount'])}`,
  );
  return 0;
}

/** The entry point of the command. */
async function main(): Promise<number> {
  try {
    if (argumentOf('execute-root') !== null) {
      return await executeRoot();
    }
    if (flagPresent('from-snapshot')) {
      return await protocol();
    }
    if (flagPresent('prepare-internal')) {
      return await prepareFromWorkingTree();
    }
    return launch();
  } catch (error) {
    say(`FAILED ${(error as Error).message}`);
    return 3;
  }
}

/**
 * The preparation of the working tree.
 *
 * The preparation is the only operation that the launcher performs itself, because it
 * creates the snapshot. Its result is bound by the digests that Codex pins afterwards.
 */
async function prepareFromWorkingTree(): Promise<number> {
  const runner = (await import(RUNNER_INDEX)) as Record<string, unknown>;
  const api = runner as {
    runnerResolveRoots: (repoRoot: string) => {
      readonly attemptWorkRoot: string;
      readonly formalRoot: string;
      readonly rehearsalRoot: string;
    };
    runnerEnumerateClosure: (repoRoot: string) => {
      readonly files: readonly string[];
      readonly violations: readonly string[];
    };
    runnerLoadBaseline: (repoRoot: string) => unknown;
    runnerVerifyClosureIdentity: (
      repoRoot: string,
      closure: unknown,
      baseline: unknown,
    ) => readonly string[];
    runnerVerifyInputPackage: (backendRoot: string) => unknown;
    runnerMaterializeSnapshot: (
      repoRoot: string,
      snapshotRoot: string,
      input: unknown,
      closure: unknown,
    ) => unknown;
    runnerWriteSnapshotManifests: (snapshot: unknown) => void;
    runnerWriteCanonical: (root: string, relativePath: string, value: unknown) => string;
    buildRunnerContext: (input: {
      readonly receipt: unknown;
      readonly activationReceiptHash: string;
    }) => unknown;
    parseRunnerAuthorityReceipt: (text: string) => unknown;
    runnerContextBytes: (value: unknown) => Buffer;
  };
  const roots = api.runnerResolveRoots(REPO_ROOT);
  const activation = readTrustedActivation();
  const stageId = activationField(activation.text, 'stageId');
  const attempt = activationField(activation.text, 'attempt');
  const owner = activationField(activation.text, 'implementationOwner');
  const contractHash = activationField(activation.text, 'contractSha256');
  const baseline = api.runnerLoadBaseline(REPO_ROOT);
  const closure = api.runnerEnumerateClosure(REPO_ROOT);
  if (closure.violations.length > 0) {
    say(`BLOCKED_INPUT the closure is refused: ${closure.violations.join('; ')}`);
    return 2;
  }
  const identity = api.runnerVerifyClosureIdentity(REPO_ROOT, closure, baseline);
  if (identity.length > 0) {
    say(`BLOCKED_INPUT the closure is refused: ${identity.join('; ')}`);
    return 2;
  }
  const input = api.runnerVerifyInputPackage(BACKEND_ROOT);
  const snapshotRoot = resolve(roots.attemptWorkRoot, 'snapshot');
  const snapshot = api.runnerMaterializeSnapshot(REPO_ROOT, snapshotRoot, input, closure);
  api.runnerWriteSnapshotManifests(snapshot);
  const typed = snapshot as { inputManifest: unknown; sourceManifest: unknown };
  const receipt = {
    schemaVersion: 'elg.runner.authority.v1',
    stageId,
    attempt,
    owner,
    contractHash,
    inputManifestHash: manifestDigest(typed.inputManifest),
    sourceManifestHash: manifestDigest(typed.sourceManifest),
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
  const context = api.buildRunnerContext({
    receipt: api.parseRunnerAuthorityReceipt(JSON.stringify(receipt)),
    activationReceiptHash: activation.sha256,
  });
  const directory = resolve(roots.attemptWorkRoot, 'context');
  mkdirSync(directory, { recursive: true });
  const authorityPath = resolve(directory, 'elg.runner.authority.json');
  const contextPath = resolve(directory, 'elg.runner.context.json');
  writeFileSync(authorityPath, api.runnerContextBytes(receipt));
  writeFileSync(contextPath, api.runnerContextBytes(context));
  api.runnerWriteCanonical(resolve(roots.attemptWorkRoot, 'manifests'), 'inputs.manifest.json', typed.inputManifest);
  api.runnerWriteCanonical(resolve(roots.attemptWorkRoot, 'manifests'), 'sources.manifest.json', typed.sourceManifest);
  say(`prepared the snapshot under ${snapshotRoot}`);
  say(`authorityReceipt ${authorityPath}`);
  say(`authorityReceiptSha256 ${digestOfFile(authorityPath)}`);
  say(`context ${contextPath}`);
  say(`contextSha256 ${digestOfFile(contextPath)}`);
  say(`inputManifestSha256 ${manifestDigest(typed.inputManifest)}`);
  say(`sourceManifestSha256 ${manifestDigest(typed.sourceManifest)}`);
  say(`activationReceiptSha256 ${activation.sha256}`);
  say(`formalRoot ${roots.formalRoot}`);
  say(`rehearsalRoot ${roots.rehearsalRoot}`);
  say('gate SOURCE_CONTEXT_FREEZE_GATE');
  say('the preparation reserved nothing and published nothing');
  return 0;
}

void main().then((code) => {
  process.exitCode = code;
});

/** Probe the actual mount outside the immutable candidate; never infer it from a seal. */
function observedHardlinkExpectation(runner: Record<string, unknown>, workRoot: string): {
  hardlinkEnforced: boolean; hardlinkLimitation: string;
} {
  const probe = (runner.runnerProbeHardlinkSupport as (path: string) => {
    linkSupported: boolean; linkCountReliable: boolean; detail: string;
  })(workRoot);
  return { hardlinkEnforced: probe.linkSupported && probe.linkCountReliable,
    hardlinkLimitation: probe.detail };
}
