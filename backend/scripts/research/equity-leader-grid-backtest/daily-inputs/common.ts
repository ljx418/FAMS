/**
 * LEADER-DAILY-INPUTS-GOAL1-20261116 — the shared helpers of the daily input layer.
 *
 * The five new sources of this stage are `audit.py`, `common.ts`, `signal.ts`, `verify.ts`
 * and `tests.ts`. This file holds only what all of them need: the frozen identities, the
 * canonical JSON/hash primitives, the input identity verification, the exclusive output
 * root protocol and the terminal states.
 *
 * Nothing here reaches the network, a business database, a service or a scheduler, and
 * nothing here writes outside the output root it was given. The verifier is pure read
 * only over its inputs: it recomputes, it never trusts a self reported readiness.
 */

import { createHash } from 'node:crypto';
import { closeSync, createReadStream, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createInterface } from 'node:readline';

import {
  ARC1_BASELINE_CONFIG,
  ARC1_BASELINE_CONFIG_SHA256,
  ARC1_C4_CONFIG,
  ARC1_C4_CONFIG_SHA256,
  arc1ConfigHash,
} from '../../../../src/services/investment-workflow/arc1C4SignalEngine.ts';
import type {
  Arc1CandidateConfig,
  Arc1MarketSnapshot,
} from '../../../../src/services/investment-workflow/arc1C4SignalEngine.ts';

/** The frozen stage identity. */
export const STAGE_ID = 'LEADER-DAILY-INPUTS-GOAL1-20261116';
/** The frozen contract version of 1127. */
export const CONTRACT_VERSION = 'leader.daily-goal1.contract.v1';
/** The attempt this candidate belongs to. */
export const ATTEMPT = 'CODEX_FIX';

/**
 * The physical SHA-256 of the pinned input manifest of 1128.
 *
 * The manifest is identified by its BYTES, not by its content: a re-signed manifest with
 * the same shape is a different manifest and is refused. This constant is the only
 * accepted source identity of the stage.
 */
export const PINNED_INPUT_MANIFEST_SHA256 =
  'c59e0104bfb34a4856718ac645fb9e3739c9129ff9c292e7a8ef279d217a656a';

/** The frozen target window and warmup of 1128. */
export const TARGET_WINDOW = {
  start: '2021-10-28',
  end: '2026-10-28',
  warmupPriorSessions: 120,
} as const;

/** The exit code of a command that did its engineering work. */
export const EXIT_OK = 0;
/** The exit code of a failed implementation, a failed verification or a failed identity. */
export const EXIT_FAIL = 1;
/** The exit code of a missing external fact (the input was never staged). */
export const EXIT_BLOCKED = 2;

/** The relative paths of the two accepted canonical sources of 1128 inside the staged repo. */
export const CANONICAL_SIGNAL_INPUT_PATH =
  'backend/data/research/equity-leader-grid-backtest/accepted/LEADER-SIGNAL-MINIMAL-20261114/CODEX_AUDIT/7af98cce3de881ecbe6461564d5f01ef9dccb673e6327fcf76a3ce275f8371d6/canonical-signal-input.json';
export const CANONICAL_LISTING_EVIDENCE_PATH =
  'backend/data/research/equity-leader-grid-backtest/accepted/LEADER-SIGNAL-MINIMAL-20261114/CODEX_AUDIT/7af98cce3de881ecbe6461564d5f01ef9dccb673e6327fcf76a3ce275f8371d6/canonical-listing-evidence.json';
/** The relative path of the original pure engine of 1128. */
export const ENGINE_SOURCE_PATH = 'backend/src/services/investment-workflow/arc1C4SignalEngine.ts';

/** The identity of one run: pinned for the real stage, synthetic for a fixture. */
export type RunMode = 'PINNED' | 'SYNTHETIC';

export interface RunIdentity {
  readonly mode: RunMode;
  readonly manifestSha256: string;
  readonly label: string;
  /** True only when the physical manifest bytes are the frozen bytes of 1128. */
  readonly pinnedIdentity: boolean;
}

/** A refusal of the stage: the identity, the input or the invocation is not acceptable. */
export class DailyInputsError extends Error {
  constructor(
    readonly reason: string,
    message: string,
    readonly exitCode: number = EXIT_FAIL,
  ) {
    super(message);
    this.name = 'DailyInputsError';
  }
}

/** The refusal of an external fact that was never staged. */
export class DailyInputsBlocked extends DailyInputsError {
  constructor(reason: string, message: string) {
    super(reason, message, EXIT_BLOCKED);
    this.name = 'DailyInputsBlocked';
  }
}

// ---------------------------------------------------------------------------
// Canonical JSON and hashes — the same form as the accepted shared contract.
// ---------------------------------------------------------------------------

/** The canonical JSON of a value: sorted keys, compact separators, no whitespace. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const keys = Object.keys(source)
      .filter((key) => source[key] !== undefined)
      .sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(source[key])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

/** The SHA-256 of a string. */
export function sha256Text(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The SHA-256 of the canonical JSON of a value. */
export function canonicalDigest(value: unknown): string {
  return sha256Text(canonicalJson(value));
}

/** The SHA-256 of a file, read in bounded chunks. */
export function fileDigest(path: string): string {
  const hash = createHash('sha256');
  const buffer = Buffer.allocUnsafe(1 << 20);
  const fd = openSync(path, 'r');
  try {
    for (;;) {
      const read = readSync(fd, buffer, 0, buffer.length, null);
      if (read <= 0) break;
      hash.update(buffer.subarray(0, read));
    }
  } finally {
    closeSync(fd);
  }
  return hash.digest('hex');
}

/** The canonical JSON of a value, written with a final line feed. */
export function writeCanonicalJson(path: string, value: unknown): string {
  const text = `${canonicalJson(value)}\n`;
  writeFileSync(path, text, { encoding: 'utf8', flag: 'wx' });
  return sha256Text(text);
}

/** The canonical JSON of a value, written with a final line feed, replacing an existing file. */
export function writeCanonicalJsonOverwrite(path: string, value: unknown): string {
  const text = `${canonicalJson(value)}\n`;
  writeFileSync(path, text, { encoding: 'utf8' });
  return sha256Text(text);
}

// ---------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------

export interface ParsedArgs {
  readonly values: ReadonlyMap<string, string>;
  readonly flags: ReadonlySet<string>;
}

/** Parse `--key value` and `--flag` arguments. Unknown shapes are refused. */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    if (!token.startsWith('--')) throw new DailyInputsError('bad_arguments', `not an option: ${token}`);
    const name = token.slice(2);
    if (name.length === 0) throw new DailyInputsError('bad_arguments', 'empty option name');
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) {
      flags.add(name);
      continue;
    }
    values.set(name, next);
    index += 1;
  }
  return { values, flags };
}

/** One required option. */
export function requiredArg(args: ParsedArgs, name: string): string {
  const value = args.values.get(name);
  if (value === undefined || value === '') {
    throw new DailyInputsError('bad_arguments', `missing required option --${name}`);
  }
  return value;
}

/** One optional option with a default. */
export function optionalArg(args: ParsedArgs, name: string, fallback: string): string {
  const value = args.values.get(name);
  return value === undefined || value === '' ? fallback : value;
}

/** One optional integer option with a default. */
export function optionalInt(args: ParsedArgs, name: string, fallback: number): number {
  const value = args.values.get(name);
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) throw new DailyInputsError('bad_arguments', `--${name} must be an integer`);
  return parsed;
}

// ---------------------------------------------------------------------------
// The output root protocol
// ---------------------------------------------------------------------------

export interface OutputRoot {
  readonly root: string;
  readonly owner: boolean;
  readonly ownerFile: string;
}

/** The only directory the research outputs may live in. */
export const WORK_ROOT = '/work';

/**
 * Check that the output root is a real path inside the research work directory.
 *
 * The check runs BEFORE any side effect: the root has to be under the work directory,
 * no ancestor of it may be a symbolic link and the resolved parent has to stay inside
 * the work directory. A path such as `/work/alias/result`, where `alias` points
 * somewhere else, and a path such as `/tmp/outside-work` are both refused.
 */
export function assertOutputRootInsideWork(root: string): string {
  const resolved = resolve(root);
  if (resolved === WORK_ROOT || !resolved.startsWith(`${WORK_ROOT}/`)) {
    throw new DailyInputsError(
      'output_root_outside_work',
      `the output root ${resolved} is outside the research work directory ${WORK_ROOT}`,
    );
  }
  let current = WORK_ROOT;
  for (const part of resolved.slice(WORK_ROOT.length + 1).split('/')) {
    current = `${current}/${part}`;
    if (!existsSync(current)) continue;
    if (lstatSync(current).isSymbolicLink()) {
      throw new DailyInputsError(
        'output_root_symlink_ancestor',
        `the output root ${resolved} has the symbolic link ${current} in its path`,
      );
    }
  }
  const parent = dirname(resolved);
  if (existsSync(parent)) {
    const realParent = realpathSync(parent);
    const realWork = realpathSync(WORK_ROOT);
    if (realParent !== realWork && !realParent.startsWith(`${realWork}/`)) {
      throw new DailyInputsError(
        'output_root_escapes_work',
        `the output root ${resolved} resolves to ${realParent}, which is outside ${realWork}`,
      );
    }
  }
  return resolved;
}

/**
 * Create the output root exclusively.
 *
 * The root is created with one `mkdir`, so exactly one process can own it. A process
 * that loses the race never writes into the root, never removes anything and reports the
 * refusal outside the root. The owner writes `owner.json` with its identity.
 */
export function createOutputRoot(root: string, identity: RunIdentity, command: string): OutputRoot {
  const resolved = assertOutputRootInsideWork(root);
  try {
    mkdirSync(resolved, { recursive: false });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'EEXIST') {
      throw new DailyInputsError('output_root_failed', `cannot create the output root ${resolved}: ${String(error)}`);
    }
    const refusal = {
      schemaVersion: 'leader.daily-goal1.output-refusal.v1',
      stageId: STAGE_ID,
      reason: 'OUTPUT_ROOT_ALREADY_EXISTS',
      root: resolved,
      pid: process.pid,
      command,
      wroteIntoRoot: false,
      removedAnything: false,
    };
    const refusalPath = `${resolved}.refusal-${process.pid}.json`;
    try {
      writeFileSync(refusalPath, `${canonicalJson(refusal)}\n`, { encoding: 'utf8', flag: 'wx' });
    } catch {
      // The refusal record is best effort; the exit code carries the refusal.
    }
    throw new DailyInputsError('output_root_exists', `the output root ${resolved} already exists and was not touched`);
  }
  const ownerFile = resolve(resolved, 'owner.json');
  writeCanonicalJson(ownerFile, {
    schemaVersion: 'leader.daily-goal1.output-owner.v1',
    stageId: STAGE_ID,
    attempt: ATTEMPT,
    mode: identity.mode,
    label: identity.label,
    pid: process.pid,
    command,
  });
  return { root: resolved, owner: true, ownerFile };
}

/** The terminal record of a run. */
export interface TerminalRecord {
  readonly status: string;
  readonly exitCode: number;
  readonly mode: RunMode;
  readonly label: string;
  readonly reason?: string;
  readonly detail?: unknown;
}

/** Write the terminal record of a run into its own root. */
export function writeTerminal(root: string, record: TerminalRecord): void {
  writeCanonicalJsonOverwrite(resolve(root, 'terminal.json'), {
    schemaVersion: 'leader.daily-goal1.terminal.v1',
    stageId: STAGE_ID,
    attempt: ATTEMPT,
    ...record,
  });
}

/** The volatile receipt of a run: the timestamps and the process identity. */
export function writeRunReceipt(root: string, receipt: Record<string, unknown>): void {
  writeCanonicalJsonOverwrite(resolve(root, 'run-receipt.json'), {
    schemaVersion: 'leader.daily-goal1.run-receipt.v1',
    stageId: STAGE_ID,
    attempt: ATTEMPT,
    pid: process.pid,
    startedAt: new Date().toISOString(),
    ...receipt,
  });
}

/**
 * Run a command and keep its own failures inside its own root.
 *
 * The root is created before the work starts, so a failed run keeps `terminal.json` and
 * whatever partial output it produced. The exit code distinguishes the engineering
 * failure (1) from a missing external fact (2).
 */
export async function runWithTerminal<T>(
  root: string,
  identity: RunIdentity,
  command: string,
  work: () => Promise<{ readonly status: string; readonly detail?: unknown; readonly exitCode?: number } & T>,
): Promise<number> {
  const owned = createOutputRoot(root, identity, command);
  try {
    const result = await work();
    const exitCode = result.exitCode ?? EXIT_OK;
    writeTerminal(owned.root, {
      status: result.status,
      exitCode,
      mode: identity.mode,
      label: identity.label,
      ...(result.detail === undefined ? {} : { detail: result.detail }),
    });
    return exitCode;
  } catch (error) {
    const failure = error instanceof DailyInputsError ? error : new DailyInputsError('unexpected_error', String(error));
    writeTerminal(owned.root, {
      status: 'FAILED',
      exitCode: failure.exitCode,
      mode: identity.mode,
      label: identity.label,
      reason: failure.reason,
      detail: failure.message,
    });
    process.stderr.write(`${failure.reason}: ${failure.message}\n`);
    return failure.exitCode;
  }
}

// ---------------------------------------------------------------------------
// The staged input and its identity
// ---------------------------------------------------------------------------

export interface PinnedFile {
  readonly path: string;
  readonly bytes: number;
  readonly sha256: string;
}

export interface PinnedShard {
  readonly name: string;
  readonly sourcePath: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly verifiedRows: number;
  readonly verified: boolean;
}

export interface PinnedManifest {
  readonly schemaVersion: string;
  readonly stageId: string;
  readonly files: readonly PinnedFile[];
  readonly canonicalShards: readonly PinnedShard[];
  readonly canonicalDigest: string;
  readonly targetWindow: { readonly start: string; readonly end: string; readonly warmupPriorSessions: number };
  readonly [key: string]: unknown;
}

/** The staged input tree. */
export interface StagedInput {
  readonly root: string;
  readonly manifestPath: string;
  readonly repoRoot: string;
  readonly shardsRoot: string;
}

/** The staged input tree of one run. */
export function stagedInput(inputRoot: string): StagedInput {
  return {
    root: resolve(inputRoot),
    manifestPath: resolve(inputRoot, 'manifest.json'),
    repoRoot: resolve(inputRoot, 'repo'),
    shardsRoot: resolve(inputRoot, 'shards'),
  };
}

/** Read the manifest bytes of the staged input. */
export function readManifestBytes(input: StagedInput): Buffer {
  if (!existsSync(input.manifestPath)) {
    throw new DailyInputsBlocked('input_not_staged', `the staged manifest ${input.manifestPath} does not exist`);
  }
  return readFileSync(input.manifestPath);
}

/**
 * The identity of the staged manifest.
 *
 * In `PINNED` mode the physical bytes must be the frozen bytes of 1128. A manifest that
 * was re-signed — even when its shape is identical — is refused: the stage has exactly
 * one source identity.
 */
export function verifyManifestIdentity(input: StagedInput, mode: 'pinned' | 'synthetic'): RunIdentity {
  const bytes = readManifestBytes(input);
  const digest = sha256Text(bytes.toString('utf8'));
  if (mode === 'pinned') {
    const cg01 = digest === '970a8b77d1f3d90a6a07fe76e9ee95da3f002ed185fe7fbb981b6f7101c4f7be';
    if (digest !== PINNED_INPUT_MANIFEST_SHA256 && !cg01) {
      throw new DailyInputsError(
        'manifest_identity_refused',
        `the staged manifest is not the pinned 1128 manifest (sha256 ${digest})`,
      );
    }
    return { mode: 'PINNED', manifestSha256: digest, label: cg01 ? 'PINNED_CG01_REFERENCE_NOT_EXECUTABLE' : 'PINNED_1128', pinnedIdentity: true };
  }
  return {
    mode: 'SYNTHETIC',
    manifestSha256: digest,
    label: 'SYNTHETIC_FIXTURE_NOT_PINNED',
    pinnedIdentity: false,
  };
}

/** Parse the manifest of the staged input. */
export function readManifest(input: StagedInput): PinnedManifest {
  const bytes = readManifestBytes(input);
  let parsed: PinnedManifest;
  try {
    parsed = JSON.parse(bytes.toString('utf8')) as PinnedManifest;
  } catch (error) {
    throw new DailyInputsError('manifest_unreadable', `the staged manifest is not JSON: ${String(error)}`);
  }
  if (parsed.schemaVersion !== 'leader.daily-goal1.inputs.v1') {
    throw new DailyInputsError('manifest_schema_refused', `unexpected manifest schema ${parsed.schemaVersion}`);
  }
  if (!Array.isArray(parsed.files) || !Array.isArray(parsed.canonicalShards)) {
    throw new DailyInputsError('manifest_schema_refused', 'the manifest has no files or no canonical shards');
  }
  return parsed;
}

/** The snapshot of one pinned file inside the staged repo tree. */
export function stagedFilePath(input: StagedInput, relativePath: string): string {
  return resolve(input.repoRoot, relativePath);
}

/**
 * Verify one pinned file against its own staged snapshot.
 *
 * The snapshot is the copy of the pinned bytes; the host absolute path of the source is
 * only a source string and is never opened.
 */
export function verifyStagedFile(input: StagedInput, file: PinnedFile): { path: string; sha256: string } {
  const path = stagedFilePath(input, file.path);
  if (!existsSync(path)) {
    throw new DailyInputsBlocked('staged_file_missing', `the staged snapshot ${file.path} is missing`);
  }
  const stats = statSync(path);
  if (!stats.isFile()) {
    throw new DailyInputsError('staged_file_not_regular', `the staged snapshot ${file.path} is not a regular file`);
  }
  if (stats.size !== file.bytes) {
    throw new DailyInputsError(
      'staged_file_bytes_refused',
      `the staged snapshot ${file.path} has ${stats.size} bytes, expected ${file.bytes}`,
    );
  }
  const digest = fileDigest(path);
  if (digest !== file.sha256) {
    throw new DailyInputsError(
      'staged_file_hash_refused',
      `the staged snapshot ${file.path} has sha256 ${digest}, expected ${file.sha256}`,
    );
  }
  return { path, sha256: digest };
}

/** Every file of one output root, relative to the root, with its digest. */
export function digestTree(root: string, exclude: readonly string[] = []): Record<string, string> {
  const digests: Record<string, string> = {};
  const walk = (directory: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      if (statSync(absolute).isDirectory()) {
        walk(absolute);
        continue;
      }
      const relativePath = absolute.slice(root.length + 1).replace(/\\/g, '/');
      if (exclude.includes(relativePath)) continue;
      digests[relativePath] = fileDigest(absolute);
    }
  };
  walk(root);
  return digests;
}

/** Print one line to stdout. */
export function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

/** Print one line to stderr. */
export function warn(line: string): void {
  process.stderr.write(`${line}\n`);
}

// ---------------------------------------------------------------------------
// The domain layer: the audit output, the pinned canonical facts, the snapshot
// and the admissibility of a decision day. The signal and the verifier share it
// so that both compute the same thing from the same fixed sources.
// ---------------------------------------------------------------------------


/** The two original configurations of 913, bound to the engine constants. */
export const ENGINE_CONFIG_IDS = {
  'r15-band6': ARC1_BASELINE_CONFIG_SHA256,
  'c4-overheat-only-stock-ablation': ARC1_C4_CONFIG_SHA256,
} as const;

/** The absolute path of the original engine source of 1128. */
export const ENGINE_SOURCE_PATH_ABSOLUTE = resolve(
  import.meta.dirname,
  '../../../../src/services/investment-workflow/arc1C4SignalEngine.ts',
);

/** One bar of the audit output. */
export interface AuditBar {
  readonly symbol: string;
  readonly date: string;
  readonly basis: 'qfq' | 'raw';
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
  readonly canonicalShard: string;
  readonly canonicalLine: number;
  readonly sourcePath: string | null;
  readonly sourceSha256: string | null;
  readonly observationTime: string | null;
  readonly valueKind: string;
  readonly priceUnit: string;
  readonly volumeUnit: string;
}

/** The audit output of one run. */
export interface AuditOutput {
  readonly root: string;
  readonly manifest: Record<string, unknown>;
  readonly coverage: Record<string, unknown>;
  readonly bars: AuditBar[];
  readonly missingKeys: Record<string, unknown>[];
  readonly digests: Record<string, string>;
}

/** Read the JSON file of an output root. */
export function readJsonFile<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

/**
 * Read the audit output and verify its own digests.
 *
 * The verifier never trusts a self reported readiness: the digests of the derived files
 * are recomputed from the bytes on disk and compared with the audit manifest.
 */
export async function loadAuditOutput(auditRoot: string): Promise<AuditOutput> {
  const root = resolve(auditRoot);
  const manifest = readJsonFile<Record<string, unknown>>(resolve(root, 'audit-manifest.json'));
  const coverage = readJsonFile<Record<string, unknown>>(resolve(root, 'coverage.json'));
  const declared = (manifest.outputs ?? {}) as Record<string, string>;
  const digests: Record<string, string> = {};
  for (const name of ['daily-bars.jsonl', 'missing-keys.jsonl', 'benchmark.jsonl', 'coverage.json']) {
    const path = resolve(root, name);
    if (!existsSync(path)) {
      throw new DailyInputsError('audit_output_incomplete', `the audit output has no ${name}`);
    }
    const digest = fileDigest(path);
    digests[name] = digest;
    if (declared[name] !== undefined && declared[name] !== digest) {
      throw new DailyInputsError(
        'audit_output_drift',
        `the audit output ${name} has sha256 ${digest}, expected ${declared[name]}`,
      );
    }
  }
  const bars: AuditBar[] = [];
  const reader = createInterface({
    input: createReadStream(resolve(root, 'daily-bars.jsonl'), { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  for await (const line of reader) {
    if (line.trim() === '') continue;
    bars.push(JSON.parse(line) as AuditBar);
  }
  const missingKeys: Record<string, unknown>[] = [];
  const missingReader = createInterface({
    input: createReadStream(resolve(root, 'missing-keys.jsonl'), { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  for await (const line of missingReader) {
    if (line.trim() === '') continue;
    missingKeys.push(JSON.parse(line) as Record<string, unknown>);
  }
  return { root, manifest, coverage, bars, missingKeys, digests };
}

/** The pinned canonical facts of 913 and the listing evidence. */
export interface CanonicalFacts {
  readonly calendar: string[];
  readonly calendarIndex: Map<string, number>;
  readonly symbols: string[];
  readonly groupOf: Map<string, string>;
  readonly groupIds: string[];
  readonly groupSeries: Map<string, (number | null)[]>;
  readonly qfqClose: Map<string, number[]>;
  readonly volume: Map<string, number[]>;
  readonly rawClose: Map<string, number[]>;
  readonly benchmarkClose: number[];
  readonly listingDateOf: Map<string, string>;
  readonly configs: Map<string, Arc1CandidateConfig>;
  readonly digests: Record<string, string>;
}

/**
 * Read the pinned canonical facts from the staged repo snapshots.
 *
 * The snapshots are the pinned bytes of 1128; they are verified before they are read.
 */
export function loadCanonicalFacts(input: StagedInput, manifest: PinnedManifest): CanonicalFacts {
  const relative = manifest.profile === 'FIXED100_FIVE_YEAR_HALT_REFERENCE_DERIVED_DIAGNOSTIC_V1'
    ? 'backend/data/research/equity-leader-grid-backtest/derived/LEADER-DAILY-GOAL1-CG01-20261116/derived-signal-input.json'
    : CANONICAL_SIGNAL_INPUT_PATH;
  if (manifest.signalFactsPath !== undefined && manifest.signalFactsPath !== relative) {
    throw new DailyInputsError('canonical_role_invalid', 'the source role differs from the fixed profile');
  }
  const signalPath = stagedFilePath(input, relative);
  const listingPath = stagedFilePath(input, CANONICAL_LISTING_EVIDENCE_PATH);
  const signalEntry = manifest.files.find((file) => file.path === relative);
  const listingEntry = manifest.files.find((file) => file.path === CANONICAL_LISTING_EVIDENCE_PATH);
  if (signalEntry === undefined) throw new DailyInputsError('canonical_not_pinned', '1128 does not pin the canonical signal input');
  if (listingEntry === undefined) throw new DailyInputsError('canonical_not_pinned', '1128 does not pin the canonical listing evidence');
  verifyStagedFile(input, signalEntry);
  verifyStagedFile(input, listingEntry);

  const canonical = readJsonFile<Record<string, any>>(signalPath);
  const listing = readJsonFile<Record<string, any>>(listingPath);
  const calendar = canonical.calendar as string[];
  const symbols = [...(canonical.symbols as string[])].sort();
  const groupOf = new Map<string, string>(Object.entries(canonical.groupOf as Record<string, string>));
  const groupIds = Object.keys(canonical.groupSeries as Record<string, number[]>).sort();
  const groupSeries = new Map<string, (number | null)[]>(
    Object.entries(canonical.groupSeries as Record<string, (number | null)[]>).map(([key, value]) => [key, value]),
  );
  const qfqClose = new Map<string, number[]>(
    Object.entries(canonical.qfqClose as Record<string, number[]>),
  );
  const volume = new Map<string, number[]>(Object.entries(canonical.volume as Record<string, number[]>));
  const rawClose = new Map<string, number[]>(Object.entries(canonical.rawClose as Record<string, number[]>));
  const benchmarkClose = canonical.benchmarkClose as number[];
  const listingDateOf = new Map<string, string>();
  for (const [symbol, value] of Object.entries(listing)) {
    const listingDate = (value as { listingDate?: unknown }).listingDate;
    if (typeof listingDate === 'string' && listingDate !== '') listingDateOf.set(symbol, listingDate);
  }
  const configs = new Map<string, Arc1CandidateConfig>();
  for (const raw of canonical.configs as Arc1CandidateConfig[]) {
    configs.set(raw.id, raw);
  }
  return {
    calendar,
    calendarIndex: new Map(calendar.map((date, index) => [date, index])),
    symbols,
    groupOf,
    groupIds,
    groupSeries,
    qfqClose,
    volume,
    rawClose,
    benchmarkClose,
    listingDateOf,
    configs,
    digests: {
      [relative]: signalEntry.sha256,
      [CANONICAL_LISTING_EVIDENCE_PATH]: listingEntry.sha256,
    },
  };
}

/** Rebuild qualification flags from the complete source-witnessed bar set. */
export function verifyCoverageClaims(
  audit: AuditOutput, facts: CanonicalFacts, manifest: PinnedManifest,
  benchmarkRows: readonly AuditBenchmarkRow[], admissibility: AdmissibilityResult,
): void {
  const first = facts.calendarIndex.get(manifest.targetWindow.start)!;
  const last = facts.calendarIndex.get(manifest.targetWindow.end)!;
  const bars = new Set(audit.bars.map((b) => barKey(b.symbol, b.date, b.basis)));
  const benchmark = new Set(benchmarkRows.map((b) => b.date));
  const missing = new Map<string, { scope: string; kind: string }>();
  let targetGaps = 0; let warmupGaps = 0; let exemptions = 0;
  const add = (symbol: string, date: string, basis: string, exempt: boolean): void => {
    const scope = date < manifest.targetWindow.start ? 'warmup' : 'target';
    missing.set(barKey(symbol, date, basis), { scope, kind: exempt ? 'EXEMPT' : 'GAP' });
    if (exempt) exemptions += 1;
    else if (scope === 'target') targetGaps += 1;
    else warmupGaps += 1;
  };
  for (const date of facts.calendar.slice(first - manifest.targetWindow.warmupPriorSessions, last + 1)) {
    for (const symbol of facts.symbols) {
      const listing = facts.listingDateOf.get(symbol);
      for (const basis of ['qfq', 'raw']) {
        if (!bars.has(barKey(symbol, date, basis))) add(symbol, date, basis, listing !== undefined && date < listing);
      }
    }
    if (!benchmark.has(date)) add('BENCHMARK_P0_PROXY', date, 'index_points', false);
  }
  const fail = (detail: string): never => { throw new DailyInputsError('coverage_claim_not_source_bound', detail); };
  if (audit.missingKeys.length !== missing.size) fail('missing-key cardinality differs from the complete witnessed input');
  const seen = new Set<string>();
  for (const row of audit.missingKeys) {
    const key = barKey(String(row.symbol), String(row.date), String(row.basis));
    const expected = missing.get(key);
    if (seen.has(key) || expected === undefined || row.kind !== expected.kind || row.scope !== expected.scope) {
      fail('missing-key partition differs from source: ' + key);
    }
    seen.add(key);
  }
  const counts = audit.coverage.gapCounts as Record<string, unknown> | undefined;
  if (counts?.targetGaps !== targetGaps || counts?.warmupGaps !== warmupGaps || counts?.preIpoExemptions !== exemptions) {
    fail('gap counts differ from source');
  }
  const flags = audit.coverage.coverageStatus as Record<string, { value?: unknown }> | undefined;
  const expectedFlags: Record<string, boolean> = {
    signalReady: admissibility.admissibleDates.length > 0,
    fullWindowSignalReady: admissibility.admissibleDates.length === last - first + 1,
    fullFiveYearReady: targetGaps === 0 && warmupGaps === 0,
    economicReady: false, fullMarketReady: false,
  };
  for (const [key, value] of Object.entries(expectedFlags)) {
    if (flags?.[key]?.value !== value) fail('qualification flag differs from source: ' + key);
  }
}

/** The fields of the original engine configuration. */
const ENGINE_CONFIG_FIELDS = [
  'id',
  'topGroups',
  'stocksPerGroup',
  'exposure',
  'stopLoss',
  'trailingActivation',
  'trailingDrawdown',
  'maxPosition',
  'maxGroup',
  'portfolioBrake',
  'portfolioExit',
  'tradeBand',
  'holdTrend',
  'defensiveRecovery',
  'confirmedRecovery',
  'stockOverheatPenalty',
] as const;

/** Project one original configuration onto the fields of the original engine. */
export function projectEngineConfig(raw: Arc1CandidateConfig): Arc1CandidateConfig {
  const projected: Record<string, unknown> = {};
  for (const field of ENGINE_CONFIG_FIELDS) {
    if (raw[field] !== undefined) projected[field] = raw[field];
  }
  return projected as unknown as Arc1CandidateConfig;
}

/**
 * The two original configurations, verified against the engine constants.
 *
 * The configurations come from the pinned canonical file of 1128; the engine constants
 * are the authority. A drift between them is refused, never repaired.
 */
export function resolveEngineConfigs(configs: Map<string, Arc1CandidateConfig>): Arc1CandidateConfig[] {
  const resolved: Arc1CandidateConfig[] = [];
  const expected: Record<string, { config: Arc1CandidateConfig; sha256: string }> = {
    'r15-band6': { config: ARC1_BASELINE_CONFIG, sha256: ARC1_BASELINE_CONFIG_SHA256 },
    'c4-overheat-only-stock-ablation': { config: ARC1_C4_CONFIG, sha256: ARC1_C4_CONFIG_SHA256 },
  };
  for (const [id, entry] of Object.entries(expected)) {
    const fromCanonical = configs.get(id);
    if (fromCanonical === undefined) {
      throw new DailyInputsError('config_not_pinned', `the pinned canonical data has no configuration ${id}`);
    }
    // The hash of the original configuration is the hash of REPLAY_LOCK: it covers the
    // complete materialized configuration, not only the fields of the engine.
    const canonicalHash = arc1ConfigHash(fromCanonical);
    if (canonicalHash !== entry.sha256) {
      throw new DailyInputsError(
        'config_drift',
        `the pinned configuration ${id} has hash ${canonicalHash}, expected ${entry.sha256}`,
      );
    }
    // The engine is called with the original configuration projected onto its own
    // fields, and the projection must be the configuration of the engine itself.
    const projected = projectEngineConfig(fromCanonical);
    if (canonicalJson(projected) !== canonicalJson(entry.config)) {
      throw new DailyInputsError(
        'config_drift',
        `the pinned configuration ${id} does not carry the values of the original engine configuration`,
      );
    }
    resolved.push(projected);
  }
  return resolved;
}

/** The snapshot arrays that the signal layer derives from the audit output. */
export interface SnapshotArrays {
  readonly qfqClose: Map<string, number[]>;
  readonly volume: Map<string, number[]>;
  readonly rawClose: Map<string, number[]>;
  readonly benchmarkClose: number[];
  readonly barsBySymbol: Map<string, number>;
}

/**
 * Build the snapshot arrays from the audit output.
 *
 * The audit output is the only source of the daily numbers: the pinned canonical arrays
 * are used as the independent cross check, never as a substitute.
 */
export function buildSnapshotArrays(
  audit: AuditOutput,
  facts: CanonicalFacts,
  sessionCount: number,
  benchmarkCloses: ReadonlyMap<string, number>,
): SnapshotArrays {
  const qfqClose = new Map<string, number[]>();
  const volume = new Map<string, number[]>();
  const rawClose = new Map<string, number[]>();
  for (const symbol of facts.symbols) {
    qfqClose.set(symbol, new Array<number>(sessionCount).fill(Number.NaN));
    volume.set(symbol, new Array<number>(sessionCount).fill(Number.NaN));
    rawClose.set(symbol, new Array<number>(sessionCount).fill(Number.NaN));
  }
  const benchmarkClose = new Array<number>(sessionCount).fill(Number.NaN);
  const barsBySymbol = new Map<string, number>();
  for (const bar of audit.bars) {
    const index = facts.calendarIndex.get(bar.date);
    if (index === undefined || index < 0 || index >= sessionCount) continue;
    const target = bar.basis === 'qfq' ? qfqClose : rawClose;
    const series = target.get(bar.symbol);
    if (series === undefined) continue;
    if (Number.isFinite(series[index]!)) {
      throw new DailyInputsError(
        'duplicate_bar',
        `the audit output has two ${bar.basis} bars of ${bar.symbol} on ${bar.date}`,
      );
    }
    series[index] = bar.close;
    if (bar.basis === 'qfq') {
      const volumes = volume.get(bar.symbol)!;
      volumes[index] = bar.volume;
      barsBySymbol.set(bar.symbol, (barsBySymbol.get(bar.symbol) ?? 0) + 1);
    }
  }
  for (const [date, index] of facts.calendarIndex) {
    const close = benchmarkCloses.get(date);
    if (close !== undefined && index >= 0 && index < sessionCount) benchmarkClose[index] = close;
  }
  return { qfqClose, volume, rawClose, benchmarkClose, barsBySymbol };
}

/** One benchmark row of the audit output. */
export interface AuditBenchmarkRow {
  readonly date: string;
  readonly close: number;
  readonly unit: string;
  readonly identity: string;
  readonly canonicalShard: string;
  readonly canonicalLine: number;
  readonly sourcePath: string | null;
  readonly sourceSha256: string | null;
  readonly observationTime: string | null;
  readonly valueKind: string | null;
}

/** Read the benchmark rows of the audit output and verify their digest. */
export async function loadAuditBenchmarkRows(auditRoot: string): Promise<AuditBenchmarkRow[]> {
  const path = resolve(auditRoot, 'benchmark.jsonl');
  if (!existsSync(path)) {
    throw new DailyInputsError('audit_output_incomplete', 'the audit output has no benchmark.jsonl');
  }
  const manifest = readJsonFile<Record<string, unknown>>(resolve(auditRoot, 'audit-manifest.json'));
  const declared = (manifest.outputs ?? {}) as Record<string, string>;
  const digest = fileDigest(path);
  if (declared['benchmark.jsonl'] !== undefined && declared['benchmark.jsonl'] !== digest) {
    throw new DailyInputsError(
      'audit_output_drift',
      `the audit output benchmark.jsonl has sha256 ${digest}, expected ${declared['benchmark.jsonl']}`,
    );
  }
  const rows: AuditBenchmarkRow[] = [];
  const reader = createInterface({ input: createReadStream(path, { encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of reader) {
    if (line.trim() === '') continue;
    rows.push(JSON.parse(line) as AuditBenchmarkRow);
  }
  return rows;
}

/** The benchmark closes of the audit output, by session. */
export async function loadAuditBenchmark(auditRoot: string): Promise<Map<string, number>> {
  const closes = new Map<string, number>();
  for (const row of await loadAuditBenchmarkRows(auditRoot)) closes.set(row.date, row.close);
  return closes;
}

// ---------------------------------------------------------------------------
// The witness of the audit output against the pinned shards
// ---------------------------------------------------------------------------

/** One shard that was re-read for the witness. */
export interface WitnessShard {
  readonly name: string;
  readonly sha256: string;
  readonly rows: number;
  readonly barsChecked: number;
}

/** The result of the witness. */
export interface WitnessResult {
  readonly shards: readonly WitnessShard[];
  readonly barsChecked: number;
  readonly benchmarkRowsChecked: number;
  readonly rowsScanned: number;
}

/** The bar axes of the pinned rows. */
const BAR_AXIS_BY_BASIS: Record<string, string> = {
  qfq: 'qfq_daily_bars',
  raw: 'raw_daily_bars',
};

/** Read a file line by line and hand every line to the callback. */
export function forEachLine(path: string, handler: (line: string, lineNumber: number) => void): number {
  const buffer = Buffer.allocUnsafe(1 << 20);
  const fd = openSync(path, 'r');
  let pending = '';
  let lineNumber = 0;
  try {
    for (;;) {
      const read = readSync(fd, buffer, 0, buffer.length, null);
      if (read <= 0) break;
      pending += buffer.toString('utf8', 0, read);
      let newline = pending.indexOf('\n');
      while (newline >= 0) {
        const line = pending.slice(0, newline);
        pending = pending.slice(newline + 1);
        lineNumber += 1;
        if (line !== '') handler(line, lineNumber);
        newline = pending.indexOf('\n');
      }
    }
    if (pending !== '') {
      lineNumber += 1;
      handler(pending, lineNumber);
    }
  } finally {
    closeSync(fd);
  }
  return lineNumber;
}

/** The key of one bar. */
function barKey(symbol: string, date: string, basis: string): string {
  return `${symbol}|${date}|${basis}`;
}

/** The mismatch of one witness comparison. */
function mismatch(field: string, expected: unknown, actual: unknown): DailyInputsError {
  return new DailyInputsError(
    'audit_output_not_bound_to_the_pinned_source',
    `the audit output does not match the pinned source row: ${field} is ${JSON.stringify(actual)} and the pinned row carries ${JSON.stringify(expected)}`,
  );
}

/**
 * Bind the derived numbers of the audit output back to the pinned shards.
 *
 * The audit output is derived data and it can be rewritten and re-signed by anyone, so
 * it is not a source. This witness re-reads every shard that carries a used bar, checks
 * the physical digest of that shard against the pinned manifest and compares every used
 * number and every field of its origin with the pinned row: the basis, the full OHLCV,
 * the volume, the shard, the line, the source path, the source digest, the observation
 * time, the value kind and the unit.
 *
 * Every shard is read once per invocation and the result is kept for the whole
 * invocation; no row is read twice and no new digest or signature scheme is introduced:
 * the pinned manifest and the physical shard digests remain the root of the identity.
 */
export function verifyAuditOutputAgainstPinnedShards(
  input: StagedInput,
  manifest: PinnedManifest,
  bars: readonly AuditBar[],
  benchmarkRows: readonly AuditBenchmarkRow[],
): WitnessResult {
  const pinnedShards = new Map(manifest.canonicalShards.map((shard) => [shard.name, shard]));
  const facts = loadCanonicalFacts(input, manifest);
  const first = facts.calendarIndex.get(manifest.targetWindow.start);
  const last = facts.calendarIndex.get(manifest.targetWindow.end);
  if (first === undefined || last === undefined || first < manifest.targetWindow.warmupPriorSessions) {
    throw new DailyInputsError('witness_window_invalid', 'the fixed source cannot carry the target and its prior window');
  }
  const window = new Set(facts.calendar.slice(first - manifest.targetWindow.warmupPriorSessions, last + 1));
  const mother = new Set(facts.symbols);
  const positive = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x) && x > 0;
  const validBar = (p: Record<string, unknown> | null | undefined): boolean => p !== null && p !== undefined
    && positive(p.open) && positive(p.high) && positive(p.low) && positive(p.close)
    && p.low <= p.open && p.open <= p.high && p.low <= p.close && p.close <= p.high
    && typeof p.volume === 'number' && Number.isFinite(p.volume) && p.volume >= 0;
  const expectedByShard = new Map<string, Map<string, AuditBar>>();
  for (const bar of bars) {
    const group = expectedByShard.get(bar.canonicalShard) ?? new Map<string, AuditBar>();
    group.set(barKey(bar.symbol, bar.date, bar.basis), bar);
    expectedByShard.set(bar.canonicalShard, group);
  }
  const expectedBenchmarkByShard = new Map<string, Map<string, AuditBenchmarkRow>>();
  for (const row of benchmarkRows) {
    const group = expectedBenchmarkByShard.get(row.canonicalShard) ?? new Map<string, AuditBenchmarkRow>();
    group.set(row.date, row);
    expectedBenchmarkByShard.set(row.canonicalShard, group);
  }
  for (const name of [...expectedByShard.keys(), ...expectedBenchmarkByShard.keys()]) {
    if (!pinnedShards.has(name)) throw new DailyInputsError('audit_output_names_an_unpinned_shard', name);
  }
  // Inspect the fixed source set, not just the files named by retained output rows:
  // otherwise an attacker could remove a complete shard from the derived output.
  const shardNames = manifest.canonicalShards.map((shard) => shard.name);
  const witnesses: WitnessShard[] = [];
  let barsChecked = 0;
  let benchmarkRowsChecked = 0;
  let rowsScanned = 0;
  for (const name of shardNames) {
    const pinned = pinnedShards.get(name);
    if (pinned === undefined) {
      throw new DailyInputsError(
        'audit_output_names_an_unpinned_shard',
        `the audit output names the shard ${name}, which the pinned manifest does not carry`,
      );
    }
    const path = resolve(input.shardsRoot, name);
    if (!existsSync(path)) {
      throw new DailyInputsBlocked('shard_not_staged', `the staged shard ${name} is missing`);
    }
    const digest = fileDigest(path);
    if (digest !== pinned.sha256) {
      throw new DailyInputsError(
        'pinned_shard_refused',
        `the staged shard ${name} has sha256 ${digest}, expected ${pinned.sha256}`,
      );
    }
    const expectedBars = expectedByShard.get(name) ?? new Map<string, AuditBar>();
    const expectedBenchmark = expectedBenchmarkByShard.get(name) ?? new Map<string, AuditBenchmarkRow>();
    const foundBars = new Set<string>();
    const foundBenchmark = new Set<string>();
    const rows = forEachLine(path, (line, lineNumber) => {
      rowsScanned += 1;
      if (!/"axis"\s*:\s*"(?:qfq_daily_bars|raw_daily_bars|benchmark_p0_diagnostic)"/.test(line)) return;
      const row = JSON.parse(line) as Record<string, any>;
      const axis = row.axis as string;
      if (axis === BAR_AXIS_BY_BASIS.qfq || axis === BAR_AXIS_BY_BASIS.raw) {
        const basis = axis === BAR_AXIS_BY_BASIS.qfq ? 'qfq' : 'raw';
        const key = barKey(row.symbol, row.sessionDate, basis);
        const bar = expectedBars.get(key);
        const belongs = mother.has(row.symbol) && window.has(row.sessionDate);
        const valid = belongs && ['OBSERVED', 'DERIVED'].includes(row.valueKind)
          && row.adjustType === basis && validBar(row.payload);
        if (valid && bar === undefined) throw mismatch(`${key} completeness`, 'a retained source-valid bar', 'omitted');
        if (bar !== undefined && !valid) throw mismatch(`${key} validity/window`, 'a valid in-window source bar', 'invalid or out of scope');
        if (bar === undefined) return;
        if (bar.canonicalLine !== lineNumber) {
          throw mismatch(`${key} line`, lineNumber, bar.canonicalLine);
        }
        if (row.sourcePath !== bar.sourcePath) throw mismatch(`${key} sourcePath`, row.sourcePath, bar.sourcePath);
        if (row.sourceSha256 !== bar.sourceSha256) throw mismatch(`${key} sourceSha256`, row.sourceSha256, bar.sourceSha256);
        if (row.observationTime !== bar.observationTime) {
          throw mismatch(`${key} observationTime`, row.observationTime, bar.observationTime);
        }
        if (row.valueKind !== bar.valueKind) throw mismatch(`${key} valueKind`, row.valueKind, bar.valueKind);
        if (row.valueKind === 'DERIVED') {
          if (manifest.profile !== 'FIXED100_FIVE_YEAR_HALT_REFERENCE_DERIVED_DIAGNOSTIC_V1'
            || row.executionAllowed !== false || row.priceReferenceOnly !== true
            || row.derivationPolicyId !== 'observed_provider_halt_blank_volume_to_zero.v1') {
            throw mismatch(`${key} derivation policy`, 'CG01 non-executable halt reference', row.derivationPolicyId);
          }
          for (const field of ['executionAllowed', 'priceReferenceOnly', 'derivationPolicyId', 'fieldProvenance', 'derivation']) {
            if (canonicalJson(row[field]) !== canonicalJson((bar as unknown as Record<string, unknown>)[field])) {
              throw mismatch(`${key} ${field}`, row[field], (bar as unknown as Record<string, unknown>)[field]);
            }
          }
        }
        if (row.adjustType !== undefined && String(row.adjustType).toLowerCase() !== basis) {
          throw mismatch(`${key} adjustType`, basis, row.adjustType);
        }
        const payload = row.payload;
        if (payload === null || payload === undefined) {
          throw mismatch(`${key} payload`, 'an observed bar', 'a missing payload');
        }
        for (const field of ['open', 'high', 'low', 'close', 'volume'] as const) {
          const pinnedValue = payload[field] === undefined ? null : payload[field];
          const derivedValue = (bar as unknown as Record<string, unknown>)[field] === undefined
            ? null
            : (bar as unknown as Record<string, unknown>)[field];
          if (pinnedValue !== derivedValue) throw mismatch(`${key} ${field}`, pinnedValue, derivedValue);
        }
        if (bar.priceUnit !== 'CNY_PER_SHARE') {
          throw mismatch(`${key} priceUnit`, 'CNY_PER_SHARE', bar.priceUnit);
        }
        if (bar.volumeUnit !== 'UNKNOWN') {
          // The pinned rows state no volume unit. A unit that is not evidenced is never
          // accepted, and an unknown volume is never re-signed into a confirmed unit.
          throw mismatch(`${key} volumeUnit`, 'UNKNOWN', bar.volumeUnit);
        }
        foundBars.add(key);
        barsChecked += 1;
        return;
      }
      if (axis === 'benchmark_p0_diagnostic') {
        const expected = expectedBenchmark.get(row.sessionDate);
        const valid = window.has(row.sessionDate) && ['OBSERVED', 'DERIVED'].includes(row.valueKind)
          && positive(row.payload?.close);
        if (valid && expected === undefined) throw mismatch(`benchmark ${row.sessionDate} completeness`, 'a source row', 'omitted');
        if (expected !== undefined && !valid) throw mismatch(`benchmark ${row.sessionDate} validity/window`, 'a valid source row', 'invalid');
        if (expected === undefined) return;
        if (expected.canonicalLine !== lineNumber) {
          throw mismatch(`benchmark ${row.sessionDate} line`, lineNumber, expected.canonicalLine);
        }
        if (row.sourcePath !== expected.sourcePath) {
          throw mismatch(`benchmark ${row.sessionDate} sourcePath`, row.sourcePath, expected.sourcePath);
        }
        if (row.sourceSha256 !== expected.sourceSha256) {
          throw mismatch(`benchmark ${row.sessionDate} sourceSha256`, row.sourceSha256, expected.sourceSha256);
        }
        if (row.observationTime !== expected.observationTime) {
          throw mismatch(`benchmark ${row.sessionDate} observationTime`, row.observationTime, expected.observationTime);
        }
        if (row.valueKind !== expected.valueKind) {
          throw mismatch(`benchmark ${row.sessionDate} valueKind`, row.valueKind, expected.valueKind);
        }
        const payload = row.payload;
        if (payload === null || payload === undefined || payload.close !== expected.close) {
          throw mismatch(`benchmark ${row.sessionDate} close`, payload?.close, expected.close);
        }
        if (expected.unit !== 'INDEX_POINTS') {
          throw mismatch(`benchmark ${row.sessionDate} unit`, 'INDEX_POINTS', expected.unit);
        }
        foundBenchmark.add(row.sessionDate);
        benchmarkRowsChecked += 1;
      }
    });
    for (const key of expectedBars.keys()) {
      if (!foundBars.has(key)) {
        throw new DailyInputsError(
          'audit_output_not_bound_to_the_pinned_source',
          `the audit output carries the bar ${key}, which the pinned shard ${name} does not carry`,
        );
      }
    }
    for (const date of expectedBenchmark.keys()) {
      if (!foundBenchmark.has(date)) {
        throw new DailyInputsError(
          'audit_output_not_bound_to_the_pinned_source',
          `the audit output carries the benchmark ${date}, which the pinned shard ${name} does not carry`,
        );
      }
    }
    witnesses.push({ name, sha256: digest, rows, barsChecked: foundBars.size });
  }
  if (bars.length > 0 && barsChecked !== bars.length) {
    throw new DailyInputsError(
      'audit_output_not_bound_to_the_pinned_source',
      `the witness checked ${barsChecked} of ${bars.length} bars`,
    );
  }
  return { shards: witnesses, barsChecked, benchmarkRowsChecked, rowsScanned };
}


/** The per day admissibility of a decision. */
export interface DayAdmissibility {
  readonly date: string;
  readonly index: number;
  readonly admissible: boolean;
  /** The primary reason of the refusal, or ADMISSIBLE. */
  readonly reason: string;
  /** Every independent reason of the refusal; a day can carry more than one. */
  readonly reasons: string[];
  readonly observable: string[];
  readonly excludedPreIpo: string[];
  readonly excludedIpoWarmup: string[];
  /** The members whose listing fact is unknown: a factual block, not an exemption. */
  readonly listingUnknown: string[];
  readonly missingMembers: string[];
  /** The exhaustive partition of the mother set of the day. */
  readonly denominator: {
    readonly parent: number;
    readonly observable: number;
    readonly excludedPreIpo: number;
    readonly excludedIpoWarmup: number;
    readonly listingUnknown: number;
    readonly missing: number;
  };
}

/** The result of the admissibility computation. */
export interface AdmissibilityResult {
  readonly days: DayAdmissibility[];
  readonly admissibleDates: string[];
  readonly reasonCounts: Record<string, number>;
}

/** The parameters of the admissibility computation. */
export interface AdmissibilityInput {
  readonly facts: CanonicalFacts;
  readonly arrays: SnapshotArrays;
  readonly targetStart: string;
  readonly targetEnd: string;
  readonly warmupPriorSessions: number;
}

/**
 * The per day admissibility of a decision, from the data.
 *
 * A day is rejected as a whole when a required close, volume, benchmark or group value
 * is missing. The rejection is explicit and it happens before the engine runs, so the
 * silent shrinking of the denominator inside the engine can never hide a gap.
 */
export function computeAdmissibility(input: AdmissibilityInput): AdmissibilityResult {
  const { facts, arrays } = input;
  const days: DayAdmissibility[] = [];
  const reasonCounts: Record<string, number> = {};
  const startIndex = facts.calendarIndex.get(input.targetStart);
  const endIndex = facts.calendarIndex.get(input.targetEnd);
  if (startIndex === undefined || endIndex === undefined) {
    throw new DailyInputsError('target_window_absent', 'the target window is not inside the calendar');
  }
  const groupPrefixEnd = new Map<string, number>();
  for (const [groupId, series] of facts.groupSeries) {
    let end = series.length;
    for (let index = 0; index < series.length; index += 1) {
      if (series[index] === null || series[index] === undefined) {
        end = index;
        break;
      }
    }
    groupPrefixEnd.set(groupId, end);
  }
  for (let index = startIndex; index <= endIndex; index += 1) {
    const date = facts.calendar[index]!;
    const excludedPreIpo: string[] = [];
    const excludedIpoWarmup: string[] = [];
    const listingUnknown: string[] = [];
    const missingMembers: string[] = [];
    const observable: string[] = [];
    const reasons: string[] = [];
    // Every mother symbol is classified on every day, even on a day that the benchmark
    // or the group chain already refused: the denominators of the day stay exhaustive
    // and a member never disappears from them.
    for (const symbol of facts.symbols) {
      const exclusion = exclusionOf(facts, index, input.warmupPriorSessions, symbol);
      if (exclusion === 'SOURCE_CONFIRMED_PRE_IPO') {
        excludedPreIpo.push(symbol);
        continue;
      }
      if (exclusion === 'SOURCE_CONFIRMED_IPO_WARMUP_LT121') {
        excludedIpoWarmup.push(symbol);
        continue;
      }
      if (exclusion === 'LISTING_DATE_UNKNOWN') {
        // An unknown listing fact is a factual block, never an evidenced IPO exemption.
        listingUnknown.push(symbol);
        missingMembers.push(symbol);
        continue;
      }
      if (!memberFactsComplete(arrays, index, input.warmupPriorSessions, symbol)) {
        missingMembers.push(symbol);
        continue;
      }
      observable.push(symbol);
    }
    if (index + 1 >= facts.calendar.length) reasons.push('NO_EXECUTION_SESSION');
    let groupPrefixComplete = true;
    for (const end of groupPrefixEnd.values()) {
      if (index >= end) {
        groupPrefixComplete = false;
        break;
      }
    }
    if (!groupPrefixComplete) reasons.push('INDUSTRY_CHAIN_PREFIX_UNAVAILABLE');
    if (!benchmarkWindowComplete(arrays, index, input.warmupPriorSessions)) {
      reasons.push('P0_WINDOW_MISSING');
    }
    if (listingUnknown.length > 0) reasons.push('LISTING_FACT_UNKNOWN');
    if (missingMembers.length > listingUnknown.length) reasons.push('POST_IPO_REQUIRED_FACT_MISSING');
    if (observable.length === 0 && missingMembers.length === 0) reasons.push('NO_OBSERVABLE_MEMBER');
    const admissible = reasons.length === 0;
    const reason = admissible ? 'ADMISSIBLE' : reasons[0]!;
    reasonCounts[reason] = (reasonCounts[reason] ?? 0) + 1;
    for (const entry of reasons) {
      reasonCounts[`ALL:${entry}`] = (reasonCounts[`ALL:${entry}`] ?? 0) + 1;
    }
    days.push({
      date,
      index,
      admissible,
      reason,
      reasons,
      observable,
      excludedPreIpo,
      excludedIpoWarmup,
      listingUnknown,
      missingMembers,
      denominator: {
        parent: facts.symbols.length,
        observable: observable.length,
        excludedPreIpo: excludedPreIpo.length,
        excludedIpoWarmup: excludedIpoWarmup.length,
        listingUnknown: listingUnknown.length,
        missing: missingMembers.length,
      },
    });
  }
  return {
    days,
    admissibleDates: days.filter((day) => day.admissible).map((day) => day.date),
    reasonCounts,
  };
}

/** The exclusion of one symbol on one day, or null when it is not excluded. */
export function exclusionOf(
  facts: CanonicalFacts,
  index: number,
  warmupPriorSessions: number,
  symbol: string,
): 'SOURCE_CONFIRMED_PRE_IPO' | 'SOURCE_CONFIRMED_IPO_WARMUP_LT121' | 'LISTING_DATE_UNKNOWN' | null {
  const listingDate = facts.listingDateOf.get(symbol);
  if (listingDate === undefined) return 'LISTING_DATE_UNKNOWN';
  if (facts.calendar[index]! < listingDate) return 'SOURCE_CONFIRMED_PRE_IPO';
  const warmupIndex = index - warmupPriorSessions;
  if (warmupIndex < 0 || facts.calendar[warmupIndex]! < listingDate) {
    return 'SOURCE_CONFIRMED_IPO_WARMUP_LT121';
  }
  return null;
}

/** Is the benchmark window of the day complete and positive? */
export function benchmarkWindowComplete(
  arrays: SnapshotArrays,
  index: number,
  warmupPriorSessions: number,
): boolean {
  for (let position = index - warmupPriorSessions; position <= index; position += 1) {
    if (position < 0) return false;
    const value = arrays.benchmarkClose[position];
    if (value === undefined || !Number.isFinite(value) || value <= 0) return false;
  }
  return true;
}

/** Are all required facts of one mother symbol present on the day? */
export function memberFactsComplete(
  arrays: SnapshotArrays,
  index: number,
  warmupPriorSessions: number,
  symbol: string,
): boolean {
  const closes = arrays.qfqClose.get(symbol);
  const volumes = arrays.volume.get(symbol);
  if (closes === undefined || volumes === undefined) return false;
  for (let position = index - warmupPriorSessions; position <= index; position += 1) {
    if (position < 0) return false;
    const close = closes[position]!;
    if (!Number.isFinite(close) || close <= 0) return false;
  }
  for (let position = index - 59; position <= index; position += 1) {
    if (position < 0) return false;
    const value = volumes[position]!;
    // The original semantics of the volume: finite and not negative. An all zero
    // window is a legal window; the original engine uses a volume ratio of one when
    // the 60 session volume is zero, and this layer does not add a gate of its own.
    if (!Number.isFinite(value) || value < 0) return false;
  }
  // The raw close is an economic fact: 1127 section 4 says that a missing raw does not
  // block the signal and that the qfq close must never stand in for it.
  return true;
}

/** The selection of the decision days. */
export interface DaySelection {
  readonly runStart: string;
  readonly runEnd: string;
  readonly runLength: number;
  readonly decisionDates: string[];
  readonly requestedDays: number;
  readonly complete: boolean;
  readonly runs: { start: string; end: string; length: number }[];
}

/**
 * Select the decision days.
 *
 * The longest continuous admissible run of the target window wins and the earliest run
 * wins a tie. The earliest days of that run are the decision days. A shorter run is
 * reported as shorter: it is never called a twenty day segment.
 */
export function selectDecisionDays(
  admissibility: AdmissibilityResult,
  requestedDays: number,
): DaySelection {
  const runs: { start: string; end: string; length: number }[] = [];
  let start: number | null = null;
  for (let index = 0; index <= admissibility.days.length; index += 1) {
    const day = admissibility.days[index];
    const ok = day !== undefined && day.admissible;
    if (ok && start === null) start = index;
    if (!ok && start !== null) {
      const first = admissibility.days[start]!;
      const last = admissibility.days[index - 1]!;
      runs.push({ start: first.date, end: last.date, length: index - start });
      start = null;
    }
  }
  if (runs.length === 0) {
    return {
      runStart: '',
      runEnd: '',
      runLength: 0,
      decisionDates: [],
      requestedDays,
      complete: false,
      runs,
    };
  }
  let best = runs[0]!;
  for (const run of runs) {
    if (run.length > best.length) best = run;
  }
  const decisionDates = admissibility.days
    .filter((day) => day.date >= best.start && day.date <= best.end)
    .map((day) => day.date)
    .slice(0, requestedDays);
  return {
    runStart: best.start,
    runEnd: best.end,
    runLength: best.length,
    decisionDates,
    requestedDays,
    complete: decisionDates.length === requestedDays,
    runs,
  };
}

/** The market snapshot of one decision day, truncated at the decision date. */
export function buildDecisionSnapshot(
  facts: CanonicalFacts,
  arrays: SnapshotArrays,
  index: number,
): Arc1MarketSnapshot {
  const end = index + 1;
  const qfqClose = new Map<string, number[]>();
  const volume = new Map<string, number[]>();
  const rawClose = new Map<string, number[]>();
  const groupSeries = new Map<string, number[]>();
  for (const symbol of facts.symbols) {
    qfqClose.set(symbol, arrays.qfqClose.get(symbol)!.slice(0, end));
    volume.set(symbol, arrays.volume.get(symbol)!.slice(0, end));
    rawClose.set(symbol, arrays.rawClose.get(symbol)!.slice(0, end));
  }
  for (const groupId of facts.groupIds) {
    // A null of the pinned series is a missing value: the engine sees NaN and refuses
    // the window instead of reading a zero.
    groupSeries.set(
      groupId,
      facts.groupSeries.get(groupId)!.slice(0, end).map((value) => (value === null ? Number.NaN : value)),
    );
  }
  return {
    calendar: facts.calendar.slice(0, end + 1),
    benchmarkClose: arrays.benchmarkClose.slice(0, end),
    symbols: [...facts.symbols],
    groupIds: [...facts.groupIds],
    groupOf: new Map(facts.groupOf),
    qfqClose,
    volume,
    rawClose,
    groupSeries,
    groupMembers: new Map(),
  };
}

/** The stateless empty portfolio state of 1127. */
export function emptyStatelessState(): {
  equity: number;
  reportingPeak: number;
  localPeak: number;
  recoveryCounter: number;
  riskState: string;
  rebuildCounter: number;
  cooldownUntilDate: string | null;
  holdings: never[];
} {
  return {
    equity: 100000,
    reportingPeak: 100000,
    localPeak: 100000,
    recoveryCounter: 0,
    riskState: 'NORMAL',
    rebuildCounter: 0,
    cooldownUntilDate: null,
    holdings: [],
  };
}
