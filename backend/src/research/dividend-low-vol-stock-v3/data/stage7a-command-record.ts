/**
 * DLV3-800 / Stage 7A — the COMMAND RECORD.
 *
 * STAGE7A_R1_CORRECTIVE_PROMPT.md §9:
 *
 *   "Record exact argv/cwd/timestamps/exit code/stdout+stderr hashes for
 *    acquisition, build, unit, falsification, independent verification,
 *    packaging, full backend typecheck, v3 scripts typecheck and Prisma
 *    validation. Required package aliases must be used with fully recorded
 *    explicit arguments; reviewers must not guess paths."
 *
 * Every command of a Stage 7A run therefore goes through this module. It
 * records the EXACT argv, the cwd, the start and the end timestamp, the exit
 * code, the signal, and the SHA-256 and the byte count of BOTH output streams.
 * The raw bytes are kept next to the record, so the hashes can be
 * re-verified without re-running the command.
 */

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export interface Stage7aCommandRecord {
  readonly commandId: string;
  /** the stable package alias the command was invoked through */
  readonly alias: string;
  /** the exact argv of the process */
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly durationMs: number;
  readonly exitCode: number;
  readonly signal: string | null;
  readonly stdoutSha256: string;
  readonly stderrSha256: string;
  readonly stdoutBytes: number;
  readonly stderrBytes: number;
  /** the persisted raw output streams, when a log directory was given */
  readonly stdoutPath: string | null;
  readonly stderrPath: string | null;
  /** true when the command reads no network */
  readonly deterministic: boolean;
}

export interface Stage7aCommandResult {
  readonly record: Stage7aCommandRecord;
  readonly stdout: Buffer;
  readonly stderr: Buffer;
}

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * Run a command and record it.
 *
 * The command is NEVER swallowed: the caller receives the exact exit code and
 * both output streams.
 */
export function runStage7aCommand(options: {
  readonly commandId: string;
  readonly alias: string;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly deterministic: boolean;
  /** the directory the raw output streams are written to */
  readonly logDir?: string;
  /** the maximum size of a captured stream */
  readonly maxBuffer?: number;
}): Stage7aCommandResult {
  const cwd = resolve(options.cwd);
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const outcome = spawnSync(options.argv[0] ?? 'node', options.argv.slice(1), {
    cwd,
    env: options.env ?? process.env,
    encoding: 'buffer',
    maxBuffer: options.maxBuffer ?? 512 * 1024 * 1024,
  });
  const finishedAt = new Date().toISOString();
  const stdout = Buffer.isBuffer(outcome.stdout) ? outcome.stdout : Buffer.from(outcome.stdout ?? '');
  const stderr = Buffer.isBuffer(outcome.stderr) ? outcome.stderr : Buffer.from(outcome.stderr ?? '');
  // `spawnSync` reports `status=null` when a process is terminated by a
  // signal.  Treating that state as exit 0 creates a dangerous false green:
  // the interrupted acquisition/build can be followed by tests against an
  // incomplete candidate.  Only an explicit numeric zero is success.
  const exitCode = typeof outcome.status === 'number' ? outcome.status : 1;

  let stdoutPath: string | null = null;
  let stderrPath: string | null = null;
  if (options.logDir) {
    const logDir = resolve(options.logDir);
    mkdirSync(logDir, { recursive: true });
    stdoutPath = join(logDir, `${options.alias}.stdout.log`);
    stderrPath = join(logDir, `${options.alias}.stderr.log`);
    writeFileSync(stdoutPath, stdout);
    writeFileSync(stderrPath, stderr);
  }

  const record: Stage7aCommandRecord = {
    commandId: options.commandId,
    alias: options.alias,
    argv: [...options.argv],
    cwd,
    startedAt,
    finishedAt,
    durationMs: Date.now() - started,
    exitCode,
    signal: outcome.signal ?? null,
    stdoutSha256: sha256(stdout),
    stderrSha256: sha256(stderr),
    stdoutBytes: stdout.length,
    stderrBytes: stderr.length,
    stdoutPath,
    stderrPath,
    deterministic: options.deterministic,
  };
  return { record, stdout, stderr };
}

/**
 * Run a command ASYNCHRONOUSLY and record it.
 *
 * The asynchronous variant is required for the acquisition producers: the
 * orchestrator needs the PID of every child to register it in the owner lock
 * and to PROVE that every producer exited before the build.
 */
export function runStage7aCommandAsync(options: {
  readonly commandId: string;
  readonly alias: string;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly deterministic: boolean;
  readonly logDir?: string;
  readonly onSpawn?: (pid: number) => void;
}): Promise<Stage7aCommandResult & { readonly pid: number }> {
  const cwd = resolve(options.cwd);
  const startedAt = new Date().toISOString();
  const started = Date.now();
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(options.argv[0] ?? 'node', options.argv.slice(1), {
      cwd,
      env: options.env ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    child.stdout?.on('data', (chunk: Buffer) => stdoutChunks.push(Buffer.from(chunk)));
    child.stderr?.on('data', (chunk: Buffer) => stderrChunks.push(Buffer.from(chunk)));
    child.on('error', (error) => rejectPromise(error));
    child.on('close', (code, signal) => {
      const finishedAt = new Date().toISOString();
      const stdout = Buffer.concat(stdoutChunks);
      const stderr = Buffer.concat(stderrChunks);
      let stdoutPath: string | null = null;
      let stderrPath: string | null = null;
      if (options.logDir) {
        const logDir = resolve(options.logDir);
        mkdirSync(logDir, { recursive: true });
        stdoutPath = join(logDir, `${options.alias}.stdout.log`);
        stderrPath = join(logDir, `${options.alias}.stderr.log`);
        writeFileSync(stdoutPath, stdout);
        writeFileSync(stderrPath, stderr);
      }
      const record: Stage7aCommandRecord = {
        commandId: options.commandId,
        alias: options.alias,
        argv: [...options.argv],
        cwd,
        startedAt,
        finishedAt,
        durationMs: Date.now() - started,
        exitCode: typeof code === 'number' ? code : 1,
        signal: signal ?? null,
        stdoutSha256: sha256(stdout),
        stderrSha256: sha256(stderr),
        stdoutBytes: stdout.length,
        stderrBytes: stderr.length,
        stdoutPath,
        stderrPath,
        deterministic: options.deterministic,
      };
      resolvePromise({ record, stdout, stderr, pid: child.pid ?? -1 });
    });
    if (options.onSpawn) options.onSpawn(child.pid ?? -1);
  });
}

/** Append records to a command-record file. */export function appendStage7aCommandRecords(recordsPath: string, records: readonly Stage7aCommandRecord[]): void {
  const absolute = resolve(recordsPath);
  mkdirSync(dirname(absolute), { recursive: true });
  const existing = existsSync(absolute)
    ? (JSON.parse(readFileSync(absolute, 'utf8')) as Stage7aCommandRecord[])
    : [];
  existing.push(...records);
  writeFileSync(absolute, `${JSON.stringify(existing, null, 2)}\n`, 'utf8');
}

/** Read the records of a command-record file. */
export function readStage7aCommandRecords(recordsPath: string): Stage7aCommandRecord[] {
  const absolute = resolve(recordsPath);
  if (!existsSync(absolute)) return [];
  return JSON.parse(readFileSync(absolute, 'utf8')) as Stage7aCommandRecord[];
}

/**
 * The argv of a package alias.
 *
 * The alias is always invoked with its FULLY EXPLICIT arguments, so a
 * reviewer never has to guess a path.
 */
export function stage7aAliasArgv(alias: string, args: readonly string[]): string[] {
  return ['npm', 'run', alias, '--', ...args];
}
