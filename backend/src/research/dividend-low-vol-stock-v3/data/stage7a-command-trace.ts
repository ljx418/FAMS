/**
 * DLV3-800 / Stage 7A — the command trace.
 *
 * 07_CLAUDECODE_STAGE7A_DATA_C0_PROMPT.md: "所有命令记录 argv、cwd、
 * startedAt/finishedAt、exitCode、stdout/stderr hash。"
 *
 * Every Stage 7A command appends exactly one entry to the candidate's
 * `evidence/command-trace.json`, so a reviewer can bind a command to its
 * output without a second execution.
 */

import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';

export interface Stage7aCommandTraceEntry {
  readonly commandId: string;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly exitCode: number;
  readonly stdoutSha256: string;
  readonly stderrSha256: string;
  readonly stdoutBytes: number;
  readonly stderrBytes: number;
  readonly deterministic: boolean;
}

export interface Stage7aCommandTrace {
  begin(): void;
  log(message: string): void;
  end(exitCode: number): void;
  readonly entry: Stage7aCommandTraceEntry;
}

function sha256(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * Begin a command trace.
 *
 * `deterministic` marks a command that reads no network. The network and the
 * deterministic regressions are reported separately (workflow §6).
 */
export function beginStage7aCommandTrace(options: {
  commandId: string;
  tracePath: string;
  deterministic: boolean;
  argv?: readonly string[];
  cwd?: string;
}): Stage7aCommandTrace {
  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  const startedAt = new Date().toISOString();

  const originalOut = process.stdout.write.bind(process.stdout);
  const originalErr = process.stderr.write.bind(process.stderr);
  (process.stdout as unknown as { write: unknown }).write = (
    chunk: string | Uint8Array,
    ...rest: unknown[]
  ): boolean => {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    stdoutChunks.push(buffer);
    return (originalOut as (...args: unknown[]) => boolean)(chunk, ...rest);
  };
  (process.stderr as unknown as { write: unknown }).write = (
    chunk: string | Uint8Array,
    ...rest: unknown[]
  ): boolean => {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    stderrChunks.push(buffer);
    return (originalErr as (...args: unknown[]) => boolean)(chunk, ...rest);
  };

  const tracePath = path.resolve(options.tracePath);
  const cwd = options.cwd ?? process.cwd();
  const argv = options.argv ?? process.argv.slice(2);

  let entry: Stage7aCommandTraceEntry = {
    commandId: options.commandId,
    argv: [...argv],
    cwd,
    startedAt,
    finishedAt: startedAt,
    exitCode: 0,
    stdoutSha256: '',
    stderrSha256: '',
    stdoutBytes: 0,
    stderrBytes: 0,
    deterministic: options.deterministic,
  };

  const finish = (exitCode: number): void => {
    const stdout = Buffer.concat(stdoutChunks);
    const stderr = Buffer.concat(stderrChunks);
    entry = {
      ...entry,
      finishedAt: new Date().toISOString(),
      exitCode,
      stdoutSha256: sha256(stdout),
      stderrSha256: sha256(stderr),
      stdoutBytes: stdout.length,
      stderrBytes: stderr.length,
    };
    fs.mkdirSync(path.dirname(tracePath), { recursive: true });
    const existing = fs.existsSync(tracePath)
      ? (JSON.parse(fs.readFileSync(tracePath, 'utf8')) as Stage7aCommandTraceEntry[])
      : [];
    existing.push(entry);
    fs.writeFileSync(tracePath, `${JSON.stringify(existing, null, 2)}\n`, 'utf8');
    (process.stdout as unknown as { write: unknown }).write = originalOut;
    (process.stderr as unknown as { write: unknown }).write = originalErr;
  };

  process.on('exit', (code) => finish(typeof code === 'number' ? code : 0));

  return {
    begin() {
      /* the trace starts when the command starts */
    },
    log(message: string) {
      originalOut(`${message}\n`);
    },
    end(exitCode: number) {
      finish(exitCode);
    },
    get entry() {
      return entry;
    },
  };
}
