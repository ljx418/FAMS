/**
 * PHASE31-DATA-ADAPTER — the single command line orchestration.
 *
 * The command has three modes and four internal phases:
 *
 *   --mode targeted      the development tests; no candidate is sealed and no attempt is
 *                        consumed.
 *   --mode rehearsal     the complete protocol under a temporary root; the rehearsal never
 *                        consumes the final attempt.
 *   --mode final         the complete protocol under the fixed final job, followed by the
 *                        single seal of the attempt and an independent read-back.
 *
 *   --phase producer     the producer's stream, executed in its own process.
 *   --phase verifier     the verifier's stream, executed in its own process.
 *   --phase readback     the read-only reconstruction of a sealed candidate.
 *
 * Every output is written under the work root of the job and every write is charged against
 * the ONE disk ledger of the job. The command never opens a socket, never reads the
 * production database and never computes a performance figure.
 */

import { spawnSync } from 'node:child_process';
import { ElgEr0FilesystemDurabilityError } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/publication/fs-guard.js';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  lstatSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  PHASE31_FIXTURE_OBSERVATION_TIME,
  PHASE31_GROUP_COUNT,
  PHASE31_LOGICAL_UNIT_COUNT,
  PHASE31_REPORT_FROM,
  PHASE31_REPORT_MONTH_COUNT,
  PHASE31_REPORT_TO,
  PHASE31_STAGE_ID,
  PHASE31_SYMBOL_COUNT,
  PHASE31_TARGET_END,
  PHASE31_TARGET_START,
  PHASE31_WIRE_BUDGET,
  Phase31ContractError,
  phase31CanonicalBytes,
  phase31CanonicalDigest,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/contracts.js';
import {
  phase31CompilerFiles,
  phase31VerifyCompilerAccounting,
  phase31AssertVerifierClosureIndependent,
  phase31AssertSourceClosureAllowed,
  phase31BuildSourceContext,
  phase31EnumerateSourceClosure,
  phase31FileDigest,
  phase31CurrentCheckpointFields,
  phase31ParseCheckpointSections,
  phase31SealInputs,
  phase31SnapshotBuild,
  phase31SnapshotSources,
  phase31VerifyCheckpoint,
  phase31VerifyManifest,
  phase31VerifyR1Activation,
  phase31FinalTargetMatches,
  phase31WriteCanonical,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/authority.js';
import {
  phase31CalendarUnit,
  phase31ParseUniverseProjection,
  phase31PlanUnits,
  phase31VerifyGroupAuthorities,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/plan.js';
import {
  phase31FixtureProvider,
  phase31FixtureSupplementaryTiming,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/fixtures.js';
import {
  phase31FixedClock,
  phase31Request,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/transport.js';
import { phase31ReadLedger } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/ledger.js';
import {
  phase31PublishCandidate,
  phase31PublicationExitCode,
  phase31VerifyPublishedCandidate,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/publication.js';
import { phase31WriteFactorDiagnostics } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/diagnostics.js';
import { phase31WriteFinalEvidence, phase31VerifyFinalEvidence } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/final-evidence.js';
import type { Phase31AcceptanceCase } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/acceptance.js';
import { phase31InstallWriteGuard } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/write-guard.js';
import { Phase31IoError } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/io.js';
import { Phase31DiskBudget, Phase31DiskBudgetError } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/budget.js';
import {
  PHASE31_M0_SEAL_PATH,
  PHASE31_M1_SEAL_PATH,
  PHASE31_P_SEAL_PATH,
  PHASE31_PHYSICAL_DENOMINATOR_SEAL_PATH,
  phase31PhysicalDenominatorPayload,
  phase31WriteSeal,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/seals.js';
import {
  phase31CompareIndependentRoots,
  phase31ReadRootSummary,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/roots.js';
import { phase31ReadBackCandidate } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/readback.js';
import {
  phase31DeriveReportMonths,
  phase31ReportMonths,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/calendar.js';

/** The exit code of a passed command. */
const EXIT_OK = 0;
/** The exit code of an implementation or evidence error. */
const EXIT_FAILED = 1;
/** The exit code of an external environment or resource blockage. */
const EXIT_BLOCKED = 2;

/**
 * The argument of one named command-line flag.
 *
 * The frozen command of contract 121 uses the space separated form, so both the
 * `--name=value` form and the `--name value` form are accepted.
 */
function argumentOf(name: string): string | null {
  const arguments_ = process.argv.slice(2);
  for (const [index, argument] of arguments_.entries()) {
    if (argument.startsWith(`--${name}=`)) return argument.slice(name.length + 3);
    if (argument === `--${name}`) {
      const next = arguments_[index + 1];
      if (next !== undefined && !next.startsWith('--')) return next;
      return '';
    }
  }
  return null;
}

/** Print one line of the command log. */
function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

/**
 * The mount root of /work, read from the mount table of the running process.
 *
 * The command never trusts a self-reported job identifier: the native root of the job is the
 * source of the mount that backs /work.
 */
export function phase31WorkMountRoot(): { readonly mountPoint: string; readonly source: string } {
  const table = readFileSync('/proc/self/mountinfo', 'utf8');
  for (const line of table.split('\n')) {
    const separator = line.indexOf(' - ');
    if (separator < 0) continue;
    const left = line.slice(0, separator).split(' ');
    const right = line.slice(separator + 3).split(' ');
    const mountPoint = left[4] ?? '';
    if (mountPoint !== '/work') continue;
    // The root field of the mount table is the path of the bind source inside the
    // underlying filesystem. It is the native root of the job and it is never a self
    // reported identifier.
    const source = (left[3] ?? '').replace(/\\040/gu, ' ');
    const filesystem = right[0] ?? '';
    return { mountPoint, source: `${source} (${filesystem})` };
  }
  throw new Phase31ContractError('environment', 'the process carries no /work mount');
}

/** The compile arguments of the frozen build of this stage. */
function compileArguments(): readonly string[] {
  return [
    '-p',
    '/repo/backend/tsconfig.elg-d1.json',
    '--noEmit',
    'false',
    '--incremental',
    'false',
    '--outDir',
    '/work/phase31/build',
    '--declaration',
    'false',
    '--declarationMap',
    'false',
    '--sourceMap',
    'false',
  ];
}

/**
 * The root of the compiled build that the command executes.
 *
 * The build root carries the compiled sources of this stage. It is the byte identity of the
 * code that actually runs, and it is copied into the source snapshot before the children
 * are spawned.
 */
function buildRootOf(): string {
  const explicit = argumentOf('build');
  if (explicit !== null) return resolve(explicit);
  return resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
}

/**
 * The repository root of the running command.
 *
 * The command always runs with the backend root as its working directory, both in the
 * sandbox (`/repo/backend`) and on a development host.
 */
function repositoryRoot(): string {
  return resolve(process.cwd(), '..');
}

/** The backend root of the running command. */
function backendRoot(): string {
  return resolve(process.cwd());
}

/** One recorded command of the run. */
interface CommandRow {
  readonly name: string;
  readonly exitCode: number;
  readonly detail: string;
}

/** The recorded commands of the run. */
const commandRows: CommandRow[] = [];

/** Record one executed command. */
function recordCommand(name: string, exitCode: number, detail: string): void {
  commandRows.push({ name, exitCode, detail });
  say(`COMMAND ${name} exit ${exitCode} ${detail}`);
}

/** The synthetic cohorts of this stage. */
interface CohortSpec {
  readonly name: string;
  readonly sessions: readonly string[];
  readonly firstSession: string;
}

/**
 * The synthetic calendar of the cohort.
 *
 * The calendar is a FIXTURE: it is not an exchange fact and the stage never calls it one.
 * The MAIN cohort covers every report month of the fixed window, so the same sealed calendar
 * carries the main roots, the main coverage and the independent read-back. The cohort is
 * therefore also the capacity proof of the streaming writer.
 */
function buildCohort(name: string, sessionCount: number): CohortSpec {
  const months = reportMonths();
  const sessions: string[] = [];
  for (const month of months) {
    if (sessions.length >= sessionCount) break;
    sessions.push(`${month}-15`);
  }
  if (sessions.length < sessionCount) {
    throw new Phase31ContractError(
      'cohort',
      `the cohort ${name} carries ${sessions.length} sessions instead of ${sessionCount}`,
    );
  }
  return { name, sessions, firstSession: sessions[0] ?? PHASE31_TARGET_START };
}

/** The months of the fixed report window. */
function reportMonths(): readonly string[] {
  return phase31ReportMonths(PHASE31_REPORT_FROM, PHASE31_REPORT_TO);
}

/** The parameters of the acquisition phase. */
interface AcquisitionInput {
  readonly rawRoot: string;
  readonly ledgerPath: string;
  readonly budgetPath: string;
  readonly attemptId: string;
  readonly observationTime: string;
  readonly diskBudget?: Phase31DiskBudget;
}

/**
 * Run the acquisition phase over the offline fake transport.
 *
 * Every wire exchange is charged against the persistent budget after its durable
 * reservation was written, and every envelope is sealed before it is parsed.
 */
async function runAcquisition(
  input: AcquisitionInput,
  cohort: CohortSpec,
  symbols: readonly string[],
): Promise<{
  readonly exchanges: number;
  readonly envelopes: number;
  readonly failures: readonly string[];
}> {
  const provider = phase31FixtureProvider({
    sessions: cohort.sessions,
    symbols,
    firstSession: cohort.firstSession,
  });
  const clock = phase31FixedClock(0);
  const failures: string[] = [];
  let exchanges = 0;
  let envelopes = 0;
  const units = [phase31CalendarUnit(), ...phase31PlanUnits(symbols)];
  for (const [index, unit] of units.entries()) {
    const outcome = await phase31Request({
      logicalId: unit.logicalId,
      method: unit.method,
      args: unit.args,
      attemptId: input.attemptId,
      attemptNo: 1,
      observationTime: input.observationTime,
      packageVersion: '0.9.1',
      moduleVersion: '00.9.10',
      sourceKind: 'FIXTURE',
      provider,
      clock,
      ledgerPath: input.ledgerPath,
      budgetPath: input.budgetPath,
      envelopeRoot: input.rawRoot,
      budgetLimit: PHASE31_WIRE_BUDGET,
      diskBudget: input.diskBudget,
    });
    if (outcome.errorCode === 'BUDGET_EXHAUSTED') throw new Phase31DiskBudgetError('wire-budget', 'provider wire budget exhausted; failed response retained');
    exchanges += outcome.exchanges;
    envelopes += 1;
    for (const failure of outcome.failures) {
      failures.push(`${unit.method}: ${failure}`);
    }
    if (index === 0 && outcome.complete === false) {
      failures.push('the calendar envelope is incomplete');
    }
  }
  return { exchanges, envelopes, failures };
}

/**
 * Write one file of the run and charge the accountant before the write.
 *
 * Every file that the job writes is charged against the ONE ledger of the job, so the
 * ledger never misses a write and never pays after the write.
 */
function writeCharged(
  budget: Phase31DiskBudget | undefined,
  path: string,
  value: unknown,
): void {
  const bytes = phase31CanonicalBytes(value);
  budget?.reserve(bytes.byteLength, `the report ${path}`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
}

/**
 * Copy one file into the payload and charge the accountant.
 */
function copyIntoPayload(
  budget: Phase31DiskBudget,
  payloadRoot: string,
  relativePath: string,
  source: string,
): void {
  const target = resolve(payloadRoot, relativePath);
  mkdirSync(dirname(target), { recursive: true });
  const bytes = statSync(source).size;
  budget.reserve(bytes, `the payload file ${relativePath}`);
  copyFileSync(source, target);
}

/**
 * Copy one directory into the payload and charge the accountant.
 */
function copyDirectoryIntoPayload(
  budget: Phase31DiskBudget,
  payloadRoot: string,
  relativeRoot: string,
  source: string,
): void {
  const walk = (directory: string, prefix: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const relativePath = prefix === '' ? name : `${prefix}/${name}`;
      if (statSync(absolute).isDirectory()) {
        walk(absolute, relativePath);
        continue;
      }
      copyIntoPayload(budget, payloadRoot, relativePath, absolute);
    }
  };
  walk(source, relativeRoot);
}

/** The entry point of the command. */
async function main(): Promise<number> {
  const phase = argumentOf('phase');
  try {
    if (phase !== null) {
      return await runPhase(phase);
    }
    return await runTopLevel();
  } catch (error) {
    if ((error instanceof Phase31DiskBudgetError && ['disk-budget', 'wire-budget'].includes(error.rule)) ||
        (error instanceof Phase31IoError && ['read-limit', 'row-limit'].includes(error.rule)) ||
        error instanceof ElgEr0FilesystemDurabilityError ||
        (error as NodeJS.ErrnoException).code === 'ENOSPC') {
      say(`BLOCKED_RESOURCE ${(error as Error).message}`);
      return EXIT_BLOCKED;
    }
    if (error instanceof Phase31ContractError) {
      say(`FAILED ${error.message}`);
      return EXIT_FAILED;
    }
    say(`FAILED ${(error as Error).message}`);
    return EXIT_FAILED;
  }
}

/** The internal phases of the command. */
async function runPhase(phase: string): Promise<number> {
  const rawRoot = argumentOf('raw') ?? '';
  const outputRoot = argumentOf('out') ?? '';
  const universePath = argumentOf('universe') ?? '';
  const observationTime = argumentOf('observation-time') ?? PHASE31_FIXTURE_OBSERVATION_TIME;
  const evidencePrefix = argumentOf('evidence-prefix') ?? 'raw-evidence';
  const windowStart = argumentOf('window-start') ?? PHASE31_TARGET_START;
  const windowEnd = argumentOf('window-end') ?? PHASE31_TARGET_END;
  const physicalPath = argumentOf('physical-denominator') ?? PHASE31_PHYSICAL_DENOMINATOR_SEAL_PATH;
  const physicalSha256 = argumentOf('physical-sha256') ?? '';
  const universeSealPath = argumentOf('universe-seal') ?? PHASE31_M1_SEAL_PATH;
  const universeSealSha256 = argumentOf('universe-seal-sha256') ?? '';
  const budgetPath = argumentOf('disk-budget') ?? '';
  if (budgetPath !== '/work/phase31/disk-budget.jsonl') throw new Phase31ContractError('disk-budget', 'child phases must use the one job-wide disk ledger');
  phase31InstallWriteGuard('/work/phase31', budgetPath);
  if (phase === 'producer' || phase === 'verifier') {
    const universe = phase31ParseUniverseProjection(
      JSON.parse(readFileSync(universePath, 'utf8')) as unknown,
    );
    const symbols = universe.symbols.map((row) => row.symbol);
    const diskBudget = Phase31DiskBudget.open(budgetPath);
    const shared = {
      rawRoot,
      outputRoot,
      symbols,
      window: { start: windowStart, end: windowEnd },
      inputObservationTime: observationTime,
      evidencePrefix,
      physicalDenominator: { path: physicalPath, sha256: physicalSha256 },
      universeSeal: { path: universeSealPath, sha256: universeSealSha256 },
      diskBudget,
    };
    if (phase === 'producer') {
      const { phase31ProducerPhase } = await import(
        '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/producer/phase.js'
      );
      const result = phase31ProducerPhase(shared);
      writeFileSync(resolve(outputRoot, 'producer-phase.json'), phase31CanonicalBytes(result));
      say(`producer units ${result.units} shards ${result.shardCount}`);
      return result.validationFailures.length === 0 ? EXIT_OK : EXIT_FAILED;
    }
    const { phase31VerifierPhase } = await import(
      '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/phase.js'
    );
    const result = phase31VerifierPhase(shared);
    writeFileSync(resolve(outputRoot, 'verifier-phase.json'), phase31CanonicalBytes(result));
    say(`verifier units ${result.units} shards ${result.shardCount}`);
    return result.validationFailures.length === 0 && result.requestFailures.length === 0
      ? EXIT_OK
      : EXIT_FAILED;
  }
  if (phase === 'readback') {
    const publishedPath = argumentOf('published') ?? '';
    const outcome = phase31ReadBackCandidate({
      publishedPath,
      stageId: argumentOf('stage') ?? PHASE31_STAGE_ID,
      attempt: argumentOf('attempt') ?? 'R1',
    });
    const reportPath = argumentOf('report') ?? resolve(outputRoot, 'readback.json');
    writeFileSync(reportPath, phase31CanonicalBytes(outcome));
    say(
      `readback ok=${String(outcome.ok)} identity=${String(outcome.identityViolations.length)} semantic=${String(outcome.semanticViolations.length)}`,
    );
    return outcome.ok ? EXIT_OK : EXIT_FAILED;
  }
  say(`BLOCKED_ARGUMENTS the phase ${phase} is unknown`);
  return EXIT_FAILED;
}

/** The top level of the command. */
async function runTopLevel(): Promise<number> {
  const mode = argumentOf('mode') ?? 'targeted';
  const contractPath = argumentOf('contract');
  const manifestPath = argumentOf('manifest');
  const outRoot = resolve(argumentOf('out') ?? resolve(process.cwd(), 'work', 'phase31'));
  if (contractPath === null || manifestPath === null) {
    say('BLOCKED_ARGUMENTS the --contract and the --manifest arguments are required');
    return EXIT_FAILED;
  }
  const repoRoot = repositoryRoot();
  const backend = backendRoot();

  // ---- the environment ------------------------------------------------------------------------
  const mount = phase31WorkMountRoot();
  say(`work mount source ${mount.source}`);
  const nativeRoot = mount.source.replace(/ \(.*\)$/u, '');

  // ---- the authority ------------------------------------------------------------------------------
  // The EXPECTED identities come from the frozen checkpoint and from the activation receipt of
  // Codex: the digests of the files are computed and compared with them, and a file never
  // verifies itself.
  const checkpointSections = phase31ParseCheckpointSections(
    readFileSync(resolve(repoRoot, 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/CURRENT_STAGE_CHECKPOINT.md'), 'utf8'),
  );
  const checkpointSection = phase31CurrentCheckpointFields(checkpointSections);
  if (checkpointSection.get('stageId') !== PHASE31_STAGE_ID) {
    say(
      `BLOCKED_AUTHORITY the checkpoint carries the stage ${String(checkpointSection.get('stageId'))} instead of ${PHASE31_STAGE_ID}`,
    );
    return EXIT_BLOCKED;
  }
  const expectedActivationSha256 = checkpointSection.get('activeActivationSha256') ?? '';
  const activationRelative = (() => {
    const explicit = argumentOf('activation');
    if (explicit !== null) {
      const absolute = resolve(explicit);
      return absolute.slice(absolute.lastIndexOf('/docs/') + 1);
    }
    const activeName = checkpointSection.get('activeActivation');
    if (activeName === undefined || !/^[A-Za-z0-9_.-]+\.json$/u.test(activeName)) throw new Error('active receipt navigation is missing or invalid');
    return `docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/${activeName}`;
  })();
  const activationPath = resolve(repoRoot, activationRelative);
  const activation = phase31VerifyR1Activation(
    repoRoot,
    activationRelative,
    expectedActivationSha256,
  );
  const checkpointFailures = phase31VerifyCheckpoint(repoRoot, activation.checkpoint);
  for (const failure of checkpointFailures) {
    say(`BLOCKED_AUTHORITY ${failure}`);
  }
  if (checkpointFailures.length > 0) return EXIT_BLOCKED;
  say(
    `activation ${activation.stageId}/${activation.attempt} owner ${activation.implementationOwner} gate ${activation.terminalGate}`,
  );
  const contractSha256 = activation.contractSha256;
  const manifestSha256 = activation.manifestSha256;
  if (phase31FileDigest(resolve(contractPath)) !== contractSha256) {
    say('BLOCKED_AUTHORITY the contract carries another digest');
    return EXIT_BLOCKED;
  }
  if (phase31FileDigest(resolve(manifestPath)) !== manifestSha256) {
    say('BLOCKED_AUTHORITY the manifest carries another digest');
    return EXIT_BLOCKED;
  }
  if (mode === 'final' && !phase31FinalTargetMatches(nativeRoot, outRoot, activation)) {
    say(
      `BLOCKED_ENVIRONMENT the work mount root ${nativeRoot} is not the fixed native root ${activation.finalNativeRoot}`,
    );
    return EXIT_BLOCKED;
  }
  if (nativeRoot.includes('/mnt/') || nativeRoot.startsWith(repoRoot)) {
    say(`BLOCKED_ENVIRONMENT the work mount root ${nativeRoot} is not a native root`);
    return EXIT_BLOCKED;
  }
  const verifiedBaseline = phase31VerifyManifest(repoRoot, resolve(manifestPath), manifestSha256);
  const attempt = activation.attempt;
  const buildRoot = buildRootOf();
  const compilerRows = phase31CompilerFiles(backend);
  const bootstrapRelative = 'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-budget-bootstrap.py';
  const bootstrapSource = resolve(repoRoot, bootstrapRelative);
  const compilerAccountingPath = resolve(dirname(buildRoot), 'compilation-accounting.json');
  phase31VerifyCompilerAccounting(buildRoot, compilerAccountingPath, bootstrapSource, compilerRows, compileArguments());
  const writeGuard = phase31InstallWriteGuard('/work/phase31', '/work/phase31/disk-budget.jsonl');
  const diskBudget = writeGuard.budget;
  mkdirSync(outRoot, { recursive: true });
  mkdirSync(resolve(outRoot, 'reports'), { recursive: true });

  // ---- the input seal -------------------------------------------------------------------------
  const inputsDirectory = resolve(
    repoRoot,
    'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/phase31-inputs',
  );
  const visibleInputs = [
    'authority-groups.json',
    'dataset-groups.json',
    'universe-lock-groups.json',
    'universe.json',
    'INPUT_PROVENANCE.json',
    'FORMAL_AVAILABILITY.json',
    'baostock-0.9.1-py3-none-any.whl',
  ];
  const sealRows = visibleInputs.map((name) => {
    const path = resolve(inputsDirectory, name);
    return {
      relativePath: `phase31-inputs/${name}`,
      sha256: phase31FileDigest(path),
      bytes: statSync(path).size,
    };
  });
  const inputSeal = phase31SealInputs(sealRows, PHASE31_FIXTURE_OBSERVATION_TIME, attempt);
  writeCharged(diskBudget, resolve(outRoot, 'input-seal.json'), inputSeal);
  mkdirSync(resolve(outRoot, 'inputs'), { recursive: true });
  copyFileSync(
    resolve(inputsDirectory, 'universe.json'),
    resolve(outRoot, 'inputs', 'universe-projection.json'),
  );
  say(`input seal ${inputSeal.sealSha256}`);

  // ---- the universe and the group authorities --------------------------------------------------
  const universe = phase31ParseUniverseProjection(
    JSON.parse(readFileSync(resolve(inputsDirectory, 'universe.json'), 'utf8')) as unknown,
  );
  const groupMapOf = (raw: unknown): Record<string, string> => {
    const record = raw as {
      groupOf?: Record<string, string>;
      symbols?: readonly { symbol?: unknown; groupId?: unknown }[];
    };
    if (record.groupOf !== undefined) return record.groupOf;
    const map: Record<string, string> = {};
    for (const row of record.symbols ?? []) {
      if (typeof row.symbol === 'string' && typeof row.groupId === 'string') {
        map[row.symbol] = row.groupId;
      }
    }
    return map;
  };
  const authorityGroups = groupMapOf(
    JSON.parse(readFileSync(resolve(inputsDirectory, 'authority-groups.json'), 'utf8')) as unknown,
  );
  const datasetGroups = groupMapOf(
    JSON.parse(readFileSync(resolve(inputsDirectory, 'dataset-groups.json'), 'utf8')) as unknown,
  );
  const lockGroups = groupMapOf(
    JSON.parse(readFileSync(resolve(inputsDirectory, 'universe-lock-groups.json'), 'utf8')) as unknown,
  );
  const groupFailures = phase31VerifyGroupAuthorities(universe, [
    { name: 'authority-groups', groupOf: authorityGroups },
    { name: 'dataset-groups', groupOf: datasetGroups },
    { name: 'universe-lock-groups', groupOf: lockGroups },
  ]);
  for (const failure of groupFailures) {
    say(`BLOCKED_INPUT ${failure}`);
  }
  if (groupFailures.length > 0) return EXIT_BLOCKED;
  say(
    `universe ${universe.symbols.length} symbols ${universe.groups.length} groups historicalPitMembership=${String(universe.historicalPitMembership)}`,
  );

  // ---- the source context and the source snapshot ----------------------------------------------
  const entrypoints = [
    'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acceptance.ts',
    'backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/producer/phase.ts',
    'backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/phase.ts',
    'backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/acceptance.ts',
  ];
  const closure = phase31EnumerateSourceClosure(repoRoot, entrypoints);
  phase31AssertSourceClosureAllowed(closure, verifiedBaseline.inputs);
  const verifierClosure = phase31EnumerateSourceClosure(repoRoot, [
    'backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/verifier/phase.ts',
  ]);
  phase31AssertVerifierClosureIndependent(verifierClosure.map((relativePath) => ({ relativePath })));
  const sourceRoot = resolve(outRoot, 'source-snapshot');
  const sourceRows = phase31SnapshotSources(repoRoot, closure, sourceRoot, diskBudget);
  const buildRows = phase31SnapshotBuild(buildRoot, closure, resolve(sourceRoot, 'build'), diskBudget);
  // The SDK pagination test is an executed source of this stage: it is bound with its own
  // digest next to the TypeScript closure and the compiled closure.
  const sdkScriptRelative =
    'backend/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-sdk-pagination.py';
  const sdkScriptSource = resolve(repoRoot, sdkScriptRelative);
  const sdkScriptTarget = resolve(sourceRoot, sdkScriptRelative.slice('backend/'.length));
  mkdirSync(dirname(sdkScriptTarget), { recursive: true });
  diskBudget.reserve(statSync(sdkScriptSource).size, 'the SDK pagination script');
  copyFileSync(sdkScriptSource, sdkScriptTarget);
  const sdkScriptRow = {
    relativePath: sdkScriptRelative.slice('backend/'.length),
    sha256: phase31FileDigest(sdkScriptTarget),
    bytes: statSync(sdkScriptTarget).size,
  };
  // The broker is part of the actually executed toolchain and is sealed as source.
  const bootstrapTarget = resolve(sourceRoot, bootstrapRelative.slice('backend/'.length));
  copyFileSync(bootstrapSource, bootstrapTarget);
  const bootstrapRow = { relativePath: bootstrapRelative.slice('backend/'.length), sha256: phase31FileDigest(bootstrapTarget), bytes: statSync(bootstrapTarget).size };
  for (const row of compilerRows) {
    diskBudget.reserve(row.bytes, `the compiler file ${row.relativePath}`);
  }
  const sourceContext = phase31BuildSourceContext({
    owner: activation.implementationOwner,
    attempt,
    contractSha256,
    manifestSha256,
    activationSha256: activation.activationSha256,
    parentActivationSha256: activation.parentActivationSha256,
    amendmentSha256: activation.amendmentSha256,
    inputSealSha256: inputSeal.sealSha256,
    files: [...sourceRows, ...buildRows, sdkScriptRow, bootstrapRow],
    toolchain: [
      { name: 'node', version: process.version },
      {
        name: 'typescript',
        version: compilerVersion(),
        sha256: compilerRows[0]?.sha256 ?? 'UNKNOWN',
        arguments: compileArguments(),
      },
      { name: 'python', version: String((JSON.parse(readFileSync(compilerAccountingPath, 'utf8')) as { pythonVersion: string }).pythonVersion) },
    ],
  });
  writeCharged(diskBudget, resolve(outRoot, 'source-context.json'), sourceContext);
  diskBudget.commit();
  say(
    `source context ${sourceContext.contextSha256} files ${sourceRows.length + buildRows.length + 2} attempt ${attempt}`,
  );

  // ---- the three seals ----------------------------------------------------------------------------
  const calendarUnit = phase31CalendarUnit();
  const m0Seal = phase31WriteSeal(
    outRoot,
    PHASE31_M0_SEAL_PATH,
    'M0-calendar',
    {
      logicalId: calendarUnit.logicalId,
      method: calendarUnit.method,
      args: calendarUnit.args,
      window: { start: PHASE31_TARGET_START, end: PHASE31_TARGET_END },
    },
    { stageId: PHASE31_STAGE_ID, attempt, sealedAt: PHASE31_FIXTURE_OBSERVATION_TIME },
    diskBudget,
  );
  const m1Seal = phase31WriteSeal(
    outRoot,
    PHASE31_M1_SEAL_PATH,
    'M1-universe',
    {
      sourceSha256: universe.sourceSha256,
      sourceEffectiveAsOf: universe.sourceEffectiveAsOf,
      historicalPitMembership: false,
      symbols: universe.symbols,
      groups: universe.groups,
    },
    { stageId: PHASE31_STAGE_ID, attempt, sealedAt: PHASE31_FIXTURE_OBSERVATION_TIME },
    diskBudget,
  );
  const plannedUnits = phase31PlanUnits(universe.symbols.map((row) => row.symbol));
  const pSeal = phase31WriteSeal(
    outRoot,
    PHASE31_P_SEAL_PATH,
    'P-request-denominator',
    {
      logicalUnitCount: plannedUnits.length,
      logicalUnits: plannedUnits.map((unit) => ({
        logicalId: unit.logicalId,
        method: unit.method,
        args: unit.args,
        orderKey: unit.orderKey,
      })),
    },
    { stageId: PHASE31_STAGE_ID, attempt, sealedAt: PHASE31_FIXTURE_OBSERVATION_TIME },
  );
  say(
    `seals M0 ${m0Seal.fileSha256.slice(0, 12)} M1 ${m1Seal.fileSha256.slice(0, 12)} P ${pSeal.fileSha256.slice(0, 12)}`,
  );

  // ---- the main calendar ----------------------------------------------------------------------------
  // The MAIN calendar covers every report month of the fixed window: the same sealed calendar
  // carries the main roots, the main coverage and the independent read-back.
  const cohort = buildCohort('main', PHASE31_REPORT_MONTH_COUNT);
  const derived = phase31DeriveReportMonths(cohort.sessions, reportMonths());
  say(`calendar main=${cohort.sessions.length} reportMonths=${derived.length}`);
  if (derived.length !== PHASE31_REPORT_MONTH_COUNT) {
    say('BLOCKED_INPUT the report month derivation is incomplete');
    return EXIT_BLOCKED;
  }

  // ---- the acquisition and the two roots --------------------------------------------------------------
  const rawRoot = resolve(outRoot, 'raw-evidence');
  mkdirSync(rawRoot, { recursive: true });
  const ledgerPath = resolve(outRoot, 'attempt-ledger.jsonl');
  const budgetPath = resolve(outRoot, 'wire-budget.jsonl');
  const acquisition = await runAcquisition(
    {
      rawRoot,
      ledgerPath,
      budgetPath,
      attemptId: `${mode}-attempt-1`,
      observationTime: PHASE31_FIXTURE_OBSERVATION_TIME,
      diskBudget,
    },
    cohort,
    universe.symbols.map((row) => row.symbol),
  );
  recordCommand(
    'acquisition',
    acquisition.failures.length === 0 ? EXIT_OK : EXIT_FAILED,
    `${String(acquisition.exchanges)} exchanges`,
  );
  for (const failure of acquisition.failures) {
    say(`FAILED ${failure}`);
  }
  if (acquisition.failures.length > 0) return EXIT_FAILED;
  // The supplementary listing timing table travels with the raw evidence: it is the traceable
  // evidence of the listing timing that the dividend response does not carry.
  const supplementary = phase31FixtureSupplementaryTiming({
    sessions: cohort.sessions,
    symbols: universe.symbols.map((row) => row.symbol),
    firstSession: cohort.firstSession,
  });
  const supplementaryPath = resolve(rawRoot, 'supplementary-listing-timing.json');
  const supplementaryBytes = phase31CanonicalBytes({
    schemaVersion: 'phase31.supplementary-listing-timing.v1',
    rows: supplementary,
  });
  diskBudget.reserve(supplementaryBytes.byteLength, 'the supplementary listing timing table');
  writeFileSync(supplementaryPath, supplementaryBytes);
  diskBudget.commit();
  const ledger = phase31ReadLedger(ledgerPath);
  say(`ledger records ${ledger.records.length} last ${ledger.lastHash}`);

  // ---- the physical denominator seal -------------------------------------------------------------------
  const physicalSeal = phase31WriteSeal(
    outRoot,
    PHASE31_PHYSICAL_DENOMINATOR_SEAL_PATH,
    'physical-denominator',
    phase31PhysicalDenominatorPayload({
      sessionCount: cohort.sessions.length,
      symbolCount: universe.symbols.length,
      groupCount: universe.groups.length,
      logicalUnitCount: plannedUnits.length,
      envelopeCount: acquisition.envelopes,
      requestDenominatorSha256: pSeal.fileSha256,
      ledgerLastHash: ledger.lastHash,
      observationTime: PHASE31_FIXTURE_OBSERVATION_TIME,
    }),
    { stageId: PHASE31_STAGE_ID, attempt, sealedAt: PHASE31_FIXTURE_OBSERVATION_TIME },
    diskBudget,
  );
  const physicalReference = {
    path: PHASE31_PHYSICAL_DENOMINATOR_SEAL_PATH,
    sha256: physicalSeal.fileSha256,
  };
  const universeReference = { path: PHASE31_M1_SEAL_PATH, sha256: m1Seal.fileSha256 };
  say(`physical denominator ${physicalSeal.fileSha256.slice(0, 12)}`);

  // ---- the producer and the verifier (two independent processes) ---------------------------------------
  const rootA = resolve(outRoot, 'root-a');
  const rootB = resolve(outRoot, 'root-b');
  const snapshotGate = resolve(
    sourceRoot,
    'build/scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-acceptance.js',
  );
  for (const [name, root] of [
    ['producer', rootA],
    ['verifier', rootB],
  ] as const) {
    const result = spawnSync(
      process.execPath,
      [
        snapshotGate,
        `--phase=${name}`,
        `--raw=${rawRoot}`,
        `--out=${root}`,
        `--universe=${resolve(inputsDirectory, 'universe.json')}`,
        `--observation-time=${PHASE31_FIXTURE_OBSERVATION_TIME}`,
        '--evidence-prefix=raw-evidence',
        `--physical-denominator=${physicalReference.path}`,
        `--physical-sha256=${physicalReference.sha256}`,
        `--universe-seal=${universeReference.path}`,
        `--universe-seal-sha256=${universeReference.sha256}`,
        '--disk-budget=/work/phase31/disk-budget.jsonl',
        `--window-start=${PHASE31_TARGET_START}`,
        `--window-end=${PHASE31_TARGET_END}`,
      ],
      { cwd: backend, encoding: 'utf8' },
    );
    recordCommand(
      name,
      result.status ?? EXIT_FAILED,
      (result.stdout ?? '').trim().split('\n').pop() ?? '',
    );
    if ((result.status ?? 1) !== EXIT_OK) {
      say(result.stdout ?? '');
      say(result.stderr ?? '');
      return result.status === EXIT_BLOCKED ? EXIT_BLOCKED : EXIT_FAILED;
    }
  }
  diskBudget.commit();
  const producerPhaseForAcceptance = JSON.parse(
    readFileSync(resolve(rootA, 'producer-phase.json'), 'utf8'),
  ) as Record<string, unknown>;
  const verifierPhaseForAcceptance = JSON.parse(
    readFileSync(resolve(rootB, 'verifier-phase.json'), 'utf8'),
  ) as Record<string, unknown>;
  const producerRoot = phase31ReadRootSummary(
    rootA,
    'data-units',
    Number(producerPhaseForAcceptance['processId'] ?? 0),
  );
  const verifierRoot = phase31ReadRootSummary(
    rootB,
    'verifier-data-units',
    Number(verifierPhaseForAcceptance['processId'] ?? 0),
  );
  const streamFailures = phase31CompareIndependentRoots(producerRoot, verifierRoot);
  for (const failure of streamFailures) {
    say(`FAILED ${failure}`);
  }
  if (streamFailures.length > 0) return EXIT_FAILED;
  say(
    `dual root identical shards ${producerRoot.index.shardCount} rows ${producerRoot.index.totalRows} bytes ${producerRoot.index.totalBytes}`,
  );

  const factorDiagnostic = phase31WriteFactorDiagnostics({ rawRoot, outputRoot: resolve(outRoot, 'reports'),
    symbols: universe.symbols.map((row) => row.symbol), physicalDenominator: physicalReference,
    inputObservationTime: PHASE31_FIXTURE_OBSERVATION_TIME });
  recordCommand('factor-continuity-diagnostic', EXIT_OK, `${factorDiagnostic.rows} symbols; ${factorDiagnostic.sha256}; descriptive only`);

  // ---- the SDK pagination test --------------------------------------------------------------------------
  const sdkReportPath = resolve(outRoot, 'reports', 'sdk-pagination.json');
  const sdkWork = resolve(outRoot, 'sdk-test');
  mkdirSync(sdkWork, { recursive: true });
  const sdkArguments = [
    sdkScriptTarget,
    '--wheel', resolve(inputsDirectory, 'baostock-0.9.1-py3-none-any.whl'),
    '--work', sdkWork, '--report', sdkReportPath,
  ];
  const sdkPlanResult = spawnSync('python3', [...sdkArguments, '--plan-only'], { cwd: backend, encoding: 'utf8' });
  if (sdkPlanResult.status !== EXIT_OK) throw new Phase31ContractError('sdk-write-plan', sdkPlanResult.stderr);
  const sdkPlan = JSON.parse(sdkPlanResult.stdout) as { schemaVersion: string; prepaidBytes: number };
  if (sdkPlan.schemaVersion !== 'phase31.sdk-write-plan.v1' || !Number.isSafeInteger(sdkPlan.prepaidBytes) || sdkPlan.prepaidBytes <= 0) {
    throw new Phase31ContractError('sdk-write-plan', 'invalid SDK write reservation');
  }
  diskBudget.reserve(sdkPlan.prepaidBytes, 'all SDK extraction/directories/report bytes before Python starts');
  const sdkResult = spawnSync('python3', [...sdkArguments, '--prepaid-bytes', String(sdkPlan.prepaidBytes)],
    { cwd: backend, encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  recordCommand(
    'sdk-pagination',
    sdkResult.status ?? EXIT_FAILED,
    (sdkResult.stdout ?? '').trim().split('\n').pop() ?? '',
  );
  if ((sdkResult.status ?? 1) !== EXIT_OK) {
    say(sdkResult.stdout ?? '');
    say(sdkResult.stderr ?? '');
    return EXIT_FAILED;
  }
  const sdkReport = JSON.parse(readFileSync(sdkReportPath, 'utf8')) as {
    status: string;
    observations: {
      case: string;
      next_returned: boolean;
      error_code: string;
      wrapper_complete?: boolean;
      wrapper_eof?: boolean;
    }[];
  };

  // ---- the publication --------------------------------------------------------------------------------------
  const boundInputHashes = {
    contextSha256: sourceContext.contextSha256,
    inputManifestSha256: inputSeal.sealSha256,
    sourceManifestSha256: phase31CanonicalDigest(sourceContext.files),
    contractHash: contractSha256,
  };
  const payloadRoot = resolve(outRoot, 'payload');
  mkdirSync(payloadRoot, { recursive: true });
  copyIntoPayload(diskBudget, payloadRoot, 'inputs/input-seal.json', resolve(outRoot, 'input-seal.json'));
  copyIntoPayload(diskBudget, payloadRoot, 'inputs/preimplementation-manifest.json', resolve(manifestPath));
  copyIntoPayload(diskBudget, payloadRoot, 'inputs/compilation-accounting.json', compilerAccountingPath);
  for (const name of ['universe.json', 'authority-groups.json', 'dataset-groups.json', 'universe-lock-groups.json', 'INPUT_PROVENANCE.json']) {
    copyIntoPayload(diskBudget, payloadRoot, `inputs/phase31-inputs/${name}`, resolve(inputsDirectory, name));
  }

  copyIntoPayload(diskBudget, payloadRoot, 'inputs/source-context.json', resolve(outRoot, 'source-context.json'));
  copyIntoPayload(
    diskBudget,
    payloadRoot,
    'inputs/universe-projection.json',
    resolve(outRoot, 'inputs', 'universe-projection.json'),
  );
  copyIntoPayload(diskBudget, payloadRoot, 'source-context.json', resolve(outRoot, 'source-context.json'));
  for (const sealPath of [
    PHASE31_M0_SEAL_PATH,
    PHASE31_M1_SEAL_PATH,
    PHASE31_P_SEAL_PATH,
    PHASE31_PHYSICAL_DENOMINATOR_SEAL_PATH,
  ]) {
    copyIntoPayload(diskBudget, payloadRoot, sealPath, resolve(outRoot, sealPath));
  }
  copyDirectoryIntoPayload(diskBudget, payloadRoot, 'raw-evidence', rawRoot);
  copyIntoPayload(diskBudget, payloadRoot, 'attempt-ledger.jsonl', ledgerPath);
  copyIntoPayload(diskBudget, payloadRoot, 'wire-budget.jsonl', budgetPath);
  copyDirectoryIntoPayload(diskBudget, payloadRoot, 'root-a/data-units', resolve(rootA, 'data-units'));
  copyDirectoryIntoPayload(
    diskBudget,
    payloadRoot,
    'root-b/verifier-data-units',
    resolve(rootB, 'verifier-data-units'),
  );
  copyDirectoryIntoPayload(diskBudget, payloadRoot, 'source-snapshot', sourceRoot);
  // The phase reports of the two independent roots travel with the package: the read-back
  // reads the process identities of the two roots from them.
  copyIntoPayload(
    diskBudget,
    payloadRoot,
    'reports/producer-phase.json',
    resolve(rootA, 'producer-phase.json'),
  );
  copyIntoPayload(
    diskBudget,
    payloadRoot,
    'reports/verifier-phase.json',
    resolve(rootB, 'verifier-phase.json'),
  );
  copyDirectoryIntoPayload(diskBudget, payloadRoot, 'reports', resolve(outRoot, 'reports'));
  diskBudget.commit();

  // ---- the acceptance matrix -----------------------------------------------------------------------------
  const { phase31AcceptanceMatrix, PHASE31_LEGACY_24_MAPPING } = await import(
    pathToFileURL(resolve(sourceRoot, 'build/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/acceptance.js')).href
  );

  const acceptanceCases: readonly Phase31AcceptanceCase[] = await phase31AcceptanceMatrix({
    attempt,
    implementationOwner: activation.implementationOwner,
    repoRoot,
    outRoot,
    scratchRoot: resolve(outRoot, 'controls'),
    payloadRoot: resolve(outRoot, 'payload'),
    rawRoot,
    rootA,
    rootB,
    ledgerPath,
    budgetPath,
    universePath: resolve(inputsDirectory, 'universe.json'),
    activationRelative,
    activationPath,
    activationSha256: activation.activationSha256,
    contractPath: resolve(contractPath),
    manifestPath: resolve(manifestPath),
    promptPath: resolve(repoRoot, activation.promptRelative),
    parentActivationPath: resolve(repoRoot, activation.parentActivationRelative),
    amendmentPath: resolve(
      repoRoot,
      'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/127_PHASE_3_1A_TOOLCHAIN_AMENDMENT.md',
    ),
    sourceSnapshotRoot: sourceRoot,
    sourceClosureRows: [...sourceRows, sdkScriptRow, bootstrapRow],
    verifierClosureRows: verifierClosure.map((relativePath) => ({ relativePath })),
    symbols: universe.symbols.map((row) => row.symbol),
    groups: universe.groups.length,
    sessions: cohort.sessions.length,
    stressSessions: cohort.sessions,
    window: { start: PHASE31_TARGET_START, end: PHASE31_TARGET_END },
    producerReport: producerPhaseForAcceptance,
    verifierReport: verifierPhaseForAcceptance,
    stressReport: producerPhaseForAcceptance,
    sdkReport,
    permissions: {
      network: false,
      productionDatabase: false,
      productionServices: false,
      performance: false,
      api: false,
      frontend: false,
      scheduler: false,
      mcp: false,
      brokerOrder: false,
      capital: false,
      deployment: false,
    },
    prohibitedCounts: {
      networkRequests: 0,
      productionReads: 0,
      performanceComputations: 0,
      apiCalls: 0,
      mcpCalls: 0,
      schedulerStarts: 0,
      orders: 0,
      capital: 0,
      deployments: 0,
    },
    budgetSpent: acquisition.exchanges,
    budgetLimit: PHASE31_WIRE_BUDGET,
    sourceKind: 'FIXTURE',
    workRoot: '/work',
    physicalDenominator: physicalReference,
    universeSeal: universeReference,
    unknownByReason: (producerPhaseForAcceptance['unknownByReason'] ?? {}) as Record<string, number>,
  });
  const acceptanceFailures = acceptanceCases.filter((entry) => !entry.ok);
  writeCharged(diskBudget, resolve(outRoot, 'reports', 'acceptance-matrix.json'), {
      schemaVersion: 'phase31.acceptance-matrix.v1',
      stageId: PHASE31_STAGE_ID,
      attempt,
      mode,
      caseCount: acceptanceCases.length,
      failureCount: acceptanceFailures.length,
      cases: acceptanceCases,
  });
  writeCharged(diskBudget, resolve(outRoot, 'reports', 'legacy-24-mapping.json'), {
      schemaVersion: 'phase31.legacy-24-mapping.v1',
      stageId: PHASE31_STAGE_ID,
      attempt,
      items: PHASE31_LEGACY_24_MAPPING,
  });
  // The acceptance matrix and the mapping of the twenty-four legacy items join the payload
  // before the manifest of the package is frozen.
  copyIntoPayload(
    diskBudget,
    payloadRoot,
    'reports/acceptance-matrix.json',
    resolve(outRoot, 'reports', 'acceptance-matrix.json'),
  );
  copyIntoPayload(
    diskBudget,
    payloadRoot,
    'reports/legacy-24-mapping.json',
    resolve(outRoot, 'reports', 'legacy-24-mapping.json'),
  );
  diskBudget.commit();
  say(`acceptance cases ${acceptanceCases.length} failures ${acceptanceFailures.length}`);
  for (const failure of acceptanceFailures) {
    say(`FAILED ${failure.id} ${failure.name}: ${failure.detail}`);
  }
  if (acceptanceFailures.length > 0) return EXIT_FAILED;

  // ---- the reports -----------------------------------------------------------------------------------------
  const coverage = {
    schemaVersion: 'phase31.coverage.v1',
    stageId: PHASE31_STAGE_ID,
    attempt,
    mode,
    plannedLogicalUnits: PHASE31_LOGICAL_UNIT_COUNT,
    sessions: producerPhaseForAcceptance['sessionCount'],
    symbols: producerPhaseForAcceptance['symbolCount'],
    units: producerPhaseForAcceptance['units'],
    observed: producerPhaseForAcceptance['observed'],
    derived: producerPhaseForAcceptance['derived'],
    unknown: producerPhaseForAcceptance['unknown'],
    actions: producerPhaseForAcceptance['actions'],
    duplicateActions: producerPhaseForAcceptance['duplicateActions'],
    verifierUnits: verifierPhaseForAcceptance['units'],
    verifierLogicalUnits: verifierPhaseForAcceptance['logicalUnitCount'],
    requestFailures: verifierPhaseForAcceptance['requestFailures'],
    axes: 16,
    groups: PHASE31_GROUP_COUNT,
    symbolsExpected: PHASE31_SYMBOL_COUNT,
    reportMonths: derived.length,
    reportFrom: PHASE31_REPORT_FROM,
    reportTo: PHASE31_REPORT_TO,
  };
  writeCharged(diskBudget, resolve(outRoot, 'coverage-report.json'), coverage);
  writeCharged(diskBudget, resolve(outRoot, 'reports', 'unknown-report.json'), {
      schemaVersion: 'phase31.unknown-report.v1',
      stageId: PHASE31_STAGE_ID,
      attempt,
      unknown: producerPhaseForAcceptance['unknown'],
      byReason: producerPhaseForAcceptance['unknownByReason'],
      physicalDenominator: physicalReference,
  });
  writeCharged(diskBudget, resolve(outRoot, 'reports', 'source-closure.json'), {
      schemaVersion: 'phase31.source-closure.v1',
      stageId: PHASE31_STAGE_ID,
      attempt,
      contextSha256: sourceContext.contextSha256,
      files: sourceContext.files,
      toolchain: sourceContext.toolchain,
      compilerFiles: compilerRows,
      verifierClosure,
  });
  writeCharged(diskBudget, resolve(outRoot, 'reports', 'resource-report.json'), {
      schemaVersion: 'phase31.resource-report.v1',
      accountingPhase: 'PREPUBLICATION_SNAPSHOT_FINAL_EVIDENCE_REQUIRED',
      stageId: PHASE31_STAGE_ID,
      attempt,
      diskBudget: diskBudget.state(),
    guardedWrites: writeGuard.snapshot(),
      producer: {
        units: producerPhaseForAcceptance['units'],
        shardCount: producerPhaseForAcceptance['shardCount'],
        totalBytes: producerPhaseForAcceptance['totalBytes'],
        maxRowBytes: producerPhaseForAcceptance['maxRowBytes'],
        maxRssBytes: producerPhaseForAcceptance['maxRssBytes'],
        peakSymbolBytes: producerPhaseForAcceptance['peakSymbolBytes'],
      },
      verifier: {
        units: verifierPhaseForAcceptance['units'],
        shardCount: verifierPhaseForAcceptance['shardCount'],
        totalBytes: verifierPhaseForAcceptance['totalBytes'],
        maxRssBytes: verifierPhaseForAcceptance['maxRssBytes'],
        peakSymbolBytes: verifierPhaseForAcceptance['peakSymbolBytes'],
      },
  });
  writeCharged(diskBudget, resolve(outRoot, 'reports', 'commands.json'), {
      schemaVersion: 'phase31.commands.v1',
      stageId: PHASE31_STAGE_ID,
      attempt,
      mode,
      commands: commandRows,
  });
  writeCharged(diskBudget, resolve(outRoot, 'reports', 'permissions.json'), {
      schemaVersion: 'phase31.permissions.v1',
      stageId: PHASE31_STAGE_ID,
      attempt,
      permissions: {
        network: false,
        productionDatabase: false,
        productionServices: false,
        performance: false,
        api: false,
        frontend: false,
        scheduler: false,
        mcp: false,
        brokerOrder: false,
        capital: false,
        deployment: false,
      },
      prohibitedActions: {
        networkRequests: 0,
        productionReads: 0,
        performanceComputations: 0,
        apiCalls: 0,
        mcpCalls: 0,
        schedulerStarts: 0,
        orders: 0,
        capital: 0,
        deployments: 0,
      },
      externalNetworkCheck: 'NOT_RUN_FORBIDDEN',
  });

  // Required reports are generated after the controls. Refresh the provisional payload
  // before its one manifest/seal; the early control snapshot is not the final package.
  copyDirectoryIntoPayload(diskBudget, payloadRoot, 'reports', resolve(outRoot, 'reports'));
  copyIntoPayload(diskBudget, payloadRoot, 'coverage-report.json', resolve(outRoot, 'coverage-report.json'));

  // The payload manifest is the frozen file set of the package: the read-back compares the
  // published tree with it and it verifies the digest of every file.
  const payloadFiles: { relativePath: string; sha256: string; bytes: number }[] = [];
  const walkPayload = (directory: string, prefix: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const relativePath = prefix === '' ? name : `${prefix}/${name}`;
      if (statSync(absolute).isDirectory()) {
        walkPayload(absolute, relativePath);
        continue;
      }
      payloadFiles.push({
        relativePath,
        sha256: phase31FileDigest(absolute),
        bytes: statSync(absolute).size,
      });
    }
  };
  walkPayload(payloadRoot, '');
  const payloadManifest = {
    schemaVersion: 'phase31.payload-manifest.v1',
    stageId: PHASE31_STAGE_ID,
    attempt,
    fileCount: payloadFiles.length,
    files: payloadFiles,
  };
  const manifestBytes = phase31CanonicalBytes(payloadManifest);
  diskBudget.reserve(manifestBytes.byteLength, 'the payload manifest');
  writeFileSync(resolve(payloadRoot, 'payload-manifest.json'), manifestBytes);
  diskBudget.commit();

  interface PublishedInfo {
    readonly payloadTreeHash: string;
    readonly sha256SumsSha256: string;
    readonly sealSha256: string;
    readonly publishedPath: string | null;
  }
  let lastPublished: PublishedInfo | null = null;

  /**
   * Publish one candidate and read it back from a separate process.
   *
   * The rehearsal publishes under the rehearsal root of the job and it writes the rehearsal
   * evidence. The formal publication consumes that evidence and it refuses a rehearsal that
   * belongs to another context or to another source closure.
   */
  const publishAndReadBack = (publicationPurpose: string): number => {
    const publicationAttempt = attempt;
    const runsRoot = resolve(outRoot, publicationPurpose === 'REHEARSAL' ? 'rehearsal-runs' : 'runs');
    const published = phase31PublishCandidate({
      runsRoot,
      stageId: PHASE31_STAGE_ID,
      attempt: publicationAttempt,
      owner: activation.implementationOwner,
      workRoot: payloadRoot,
      boundInputHashes,
      packageBaselineSha256: contractSha256,
      reservedAt: PHASE31_FIXTURE_OBSERVATION_TIME,
      nonce: phase31CanonicalDigest({
        attempt: publicationAttempt,
        context: sourceContext.contextSha256,
      }).slice(0, 16),
    });
    recordCommand(
      `publish-${publicationAttempt}`,
      phase31PublicationExitCode(published),
      published.payloadTreeHash,
    );
    say(
      `published ${publicationAttempt} ${published.publishedPath ?? 'none'} tree ${published.payloadTreeHash}`,
    );
    if (published.status !== 'PUBLISHED') return phase31PublicationExitCode(published);
    if (published.publishedPath === null) return EXIT_FAILED;

    const verification = phase31VerifyPublishedCandidate({
      runsRoot,
      stageId: PHASE31_STAGE_ID,
      attempt: publicationAttempt,
      owner: activation.implementationOwner,
      boundInputHashes,
      packageBaselineSha256: contractSha256,
      hardlinkEnforced: published.hardlinkEnforced,
      hardlinkLimitation: published.hardlinkLimitation,
      expectedPayloadFiles: payloadFiles.map((entry) => entry.relativePath).concat([
        'payload-manifest.json',
      ]),
      reportPath: resolve(outRoot, 'reports', `publication-verification-${publicationPurpose}.json`),
    });
    writeFileSync(
      resolve(outRoot, 'reports', `publication-verification-${publicationPurpose}.json`),
      phase31CanonicalBytes(verification),
    );
    recordCommand(
      `verify-${publicationAttempt}`,
      verification.ok ? EXIT_OK : EXIT_FAILED,
      `${String(verification.violations.length)} violations`,
    );
    if (!verification.ok) {
      for (const violation of verification.violations) say(`FAILED ${violation}`);
      return EXIT_FAILED;
    }

    // The independent read-back runs in another process and it rebuilds the facts of the
    // sealed package from the package alone.
    const readBack = spawnSync(
      process.execPath,
      [
        snapshotGate,
        '--phase=readback',
        '--disk-budget=/work/phase31/disk-budget.jsonl',
        `--published=${published.publishedPath}`,
        `--stage=${PHASE31_STAGE_ID}`,
        `--attempt=${publicationAttempt}`,
        `--out=${outRoot}`,
        `--report=${resolve(outRoot, 'reports', `readback-${publicationPurpose}.json`)}`,
      ],
      { cwd: backend, encoding: 'utf8' },
    );
    recordCommand(
      `readback-${publicationAttempt}`,
      readBack.status ?? EXIT_FAILED,
      (readBack.stdout ?? '').trim(),
    );
    if ((readBack.status ?? 1) !== EXIT_OK) {
      say(readBack.stdout ?? '');
      say(readBack.stderr ?? '');
      return readBack.status === EXIT_BLOCKED ? EXIT_BLOCKED : EXIT_FAILED;
    }
    const readBackReport = JSON.parse(
      readFileSync(resolve(outRoot, 'reports', `readback-${publicationPurpose}.json`), 'utf8'),
    ) as {
      ok?: boolean;
      violations?: readonly string[];
      identityViolations?: readonly string[];
      semanticViolations?: readonly string[];
    };
    for (const violation of readBackReport.identityViolations ?? []) {
      say(`FAILED readback identity ${violation}`);
    }
    for (const violation of readBackReport.semanticViolations ?? []) {
      say(`FAILED readback semantic ${violation}`);
    }
    if (readBackReport.ok !== true) return EXIT_FAILED;

    lastPublished = {
      payloadTreeHash: published.payloadTreeHash,
      sha256SumsSha256: published.sha256SumsSha256,
      sealSha256: published.sealSha256,
      publishedPath: published.publishedPath,
    };
    if (publicationPurpose === 'REHEARSAL') {
      phase31WriteCanonical(resolve(outRoot, 'reports'), 'rehearsal-evidence.json', {
        schemaVersion: 'phase31.rehearsal-evidence.v1',
        stageId: PHASE31_STAGE_ID,
        attempt: publicationAttempt,
        purpose: publicationPurpose,
        contextSha256: sourceContext.contextSha256,
        sourceManifestSha256: phase31CanonicalDigest(sourceContext.files),
        inputManifestSha256: inputSeal.sealSha256,
        status: 'VERIFIED',
        payloadTreeHash: published.payloadTreeHash,
        sealSha256: published.sealSha256,
        publishedPath: published.publishedPath,
        readback: readBackReport,
      });
      say('the rehearsal evidence is written');
    }
    return EXIT_OK;
  };

  const attempts = mode === 'final' ? ['REHEARSAL', attempt] : ['REHEARSAL'];
  for (const publicationAttempt of attempts) {
    if (publicationAttempt === attempt) {
      const evidence = readRehearsalEvidence(resolve(outRoot, 'reports', 'rehearsal-evidence.json'));
      if (evidence === null) {
        say('BLOCKED_AUTHORITY the formal publication requires a successful rehearsal evidence');
        return EXIT_BLOCKED;
      }
      if (evidence['contextSha256'] !== sourceContext.contextSha256) {
        say('BLOCKED_AUTHORITY the rehearsal evidence belongs to another context');
        return EXIT_BLOCKED;
      }
      if (evidence['sourceManifestSha256'] !== phase31CanonicalDigest(sourceContext.files)) {
        say('BLOCKED_SOURCE the source drifted after the rehearsal; the rehearsal is invalid');
        return EXIT_BLOCKED;
      }
      if (evidence['status'] !== 'VERIFIED') {
        say(`BLOCKED_AUTHORITY the rehearsal evidence carries the status ${String(evidence['status'])}`);
        return EXIT_BLOCKED;
      }
    }
    const code = publishAndReadBack(publicationAttempt);
    if (code !== EXIT_OK) return code;
  }
  const published = lastPublished as PublishedInfo | null;
  if (published === null || published.publishedPath === null) {
    say('FAILED no candidate was published');
    return EXIT_FAILED;
  }

  // ---- the candidate report ---------------------------------------------------------------------------------
  const candidate = {
    schemaVersion: 'phase31.candidate.v1',
    stageId: PHASE31_STAGE_ID,
    attempt,
    mode,
    owner: activation.implementationOwner,
    contractSha256,
    manifestSha256,
    activationSha256: activation.activationSha256,
    parentActivationSha256: activation.parentActivationSha256,
    amendmentSha256: activation.amendmentSha256,
    consolidatedReviewSha256: activation.reviewSha256,
    inputSealSha256: inputSeal.sealSha256,
    sourceContextSha256: sourceContext.contextSha256,
    payloadTreeHash: published.payloadTreeHash,
    sha256SumsSha256: published.sha256SumsSha256,
    sealSha256: published.sealSha256,
    publishedPath: published.publishedPath,
    payloadFileCount: payloadFiles.length + 1,
    diskBudget: diskBudget.state(),
    guardedWrites: writeGuard.snapshot(),
    attempts,
    workMountSource: nativeRoot,
    commands: commandRows,
    coverage,
    permissions: {
      network: false,
      productionDatabase: false,
      productionServices: false,
      performance: false,
      api: false,
      frontend: false,
      scheduler: false,
      mcp: false,
      brokerOrder: false,
      capital: false,
      deployment: false,
    },
    prohibitedActions: {
      networkRequests: 0,
      productionReads: 0,
      performanceComputations: 0,
      apiCalls: 0,
      mcpCalls: 0,
      schedulerStarts: 0,
      orders: 0,
      capital: 0,
      deployments: 0,
    },
    externalNetworkCheck: 'NOT_RUN_FORBIDDEN',
    status: 'AWAITING_CODEX_FINAL_ACCEPTANCE',
    nextGate: activation.terminalGate,
  };
  writeCharged(diskBudget, resolve(outRoot, 'candidate-report.json'), candidate);
  const finalEvidence = phase31WriteFinalEvidence({ root: outRoot, budget: diskBudget, nativeRoot,
    publishedPath: published.publishedPath, payloadTreeHash: published.payloadTreeHash, contextSha256: sourceContext.contextSha256,
    reportPaths: ['candidate-report.json', 'compilation-accounting.json', 'source-context.json',
      ...readdirSync(resolve(outRoot, 'reports')).filter((name) => lstatSync(resolve(outRoot, 'reports', name)).isFile()).map((name) => `reports/${name}`)],
    commands: commandRows, permissions: candidate.permissions });
  say(`final evidence ${finalEvidence.sha256}`);
  phase31VerifyFinalEvidence(outRoot);
  say(`candidate ${candidate.status} next ${candidate.nextGate}`);
  return EXIT_OK;
}

/**
 * The version of the compiler that produced the executed build.
 */
function compilerVersion(): string {
  const path = resolve(backendRoot(), 'node_modules/typescript/package.json');
  if (!existsSync(path)) return 'UNKNOWN';
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown };
  return typeof parsed.version === 'string' ? parsed.version : 'UNKNOWN';
}

/**
 * Read the rehearsal evidence of the run.
 */
function readRehearsalEvidence(path: string): Record<string, unknown> | null {
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

void main().then((code) => {
  process.exitCode = code;
});
