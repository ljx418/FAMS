/**
 * ELG-E3 — the gate runner.
 *
 * One command runs the exact pre-publication sequence of contract 92 §13, serially, with a
 * real 1,200,000 millisecond timeout per child. A row is written ONLY after the child has
 * exited: no row is ever predicted, a timeout is `BLOCKED_TOOLING` and a nonzero exit is
 * `failed`.
 *
 * Only after the seven children have all returned zero does the gate write the command
 * evidence atomically and invoke the package command once.
 *
 * Usage: `elg-e3-gate.ts`
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  e3CanonicalBytes,
  e3CanonicalDigest,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/canonical.js';
import { E3_SCHEMA_IDS, E3_STAGE_ID } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/constants.js';
import {
  E3_ATTEMPT,
  E3_ATTEMPT_WORK_ROOT,
  E3_BACKEND_ROOT,
  E3_RUNS_STAGE_ROOT,
  e3BuildSourceManifest,
  e3ListFiles,
  e3ProducerClosureFiles,
  e3RunStartAssertion,
  e3Sha256Bytes,
  e3Sha256File,
  say,
} from './elg-e3-common.js';

/** The real per child timeout, in milliseconds. */
export const E3_CHILD_TIMEOUT_MS = 1_200_000;

/** The exact child commands of contract 92 §13, in their exact order. */
export const E3_GATE_COMMANDS: readonly string[] = Object.freeze([
  'node node_modules/typescript/bin/tsc -p tsconfig.elg-e3.json --noEmit',
  'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-tests.ts --mode=unit',
  'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-tests.ts --mode=resolution-matrix',
  'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-tests.ts --mode=falsification',
  'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-run.ts --root=data/research/equity-leader-grid-backtest/work/ELG-E3/CODEX_FIX/root-a',
  'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-run.ts --root=data/research/equity-leader-grid-backtest/work/ELG-E3/CODEX_FIX/root-b',
  'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-verify.ts --root=data/research/equity-leader-grid-backtest/work/ELG-E3/CODEX_FIX/root-a --phase=pre-publication',
]);

/** One command evidence row. */
interface E3CommandRow {
  readonly ordinal: number;
  readonly command: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly timedOut: boolean;
  readonly stdoutSha256: string;
  readonly stderrSha256: string;
  readonly sourceTreeSha256: string;
  readonly workRootIdentity: string;
}

/** The identity of the disposable work root at one moment. */
function workRootIdentity(): string {
  const rows: { path: string; sha256: string }[] = [];
  for (const path of e3ListFiles(E3_ATTEMPT_WORK_ROOT)) {
    rows.push({ path, sha256: e3Sha256File(resolve(E3_BACKEND_ROOT, path)) });
  }
  return e3Sha256Bytes(
    Buffer.concat(rows.map((row) => e3CanonicalBytes(row))),
  );
}

/** The identity of a directory tree, over its file digests. */
function treeIdentity(root: string): string {
  const rows: string[] = [];
  const walk = (directory: string, prefix: string): void => {
    if (!existsSync(directory)) return;
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const relativePath = prefix === '' ? name : `${prefix}/${name}`;
      if (statSync(absolute).isDirectory()) {
        walk(absolute, relativePath);
        continue;
      }
      rows.push(`${relativePath} ${e3Sha256File(absolute)}`);
    }
  };
  walk(root, '');
  return e3Sha256Bytes(Buffer.from(`${rows.sort().join('\n')}\n`, 'utf8'));
}

/** The identity of the producer source tree. */
function sourceTreeSha256(): string {
  return e3BuildSourceManifest('producer', e3ProducerClosureFiles()).treeSha256;
}

/** Run one child command and return its evidence row. */
function runChild(
  ordinal: number,
  command: string,
  treeSha256: string,
): { readonly row: E3CommandRow; readonly ok: boolean } {
  const startedAt = new Date().toISOString();
  const result = spawnSync(command, {
    cwd: E3_BACKEND_ROOT,
    encoding: 'utf8',
    timeout: E3_CHILD_TIMEOUT_MS,
    killSignal: 'SIGKILL',
    shell: true,
  });
  const finishedAt = new Date().toISOString();
  const timedOut = (result.error as { code?: string } | undefined)?.code === 'ETIMEDOUT';
  const stdout = Buffer.from(result.stdout ?? '', 'utf8');
  const stderr = Buffer.from(result.stderr ?? '', 'utf8');
  const outputDirectory = resolve(E3_ATTEMPT_WORK_ROOT, 'command-output');
  mkdirSync(outputDirectory, { recursive: true });
  writeFileSync(resolve(outputDirectory, `${ordinal}.stdout`), stdout);
  writeFileSync(resolve(outputDirectory, `${ordinal}.stderr`), stderr);
  const row: E3CommandRow = {
    ordinal,
    command,
    startedAt,
    finishedAt,
    exitCode: result.status ?? null,
    signal: result.signal ?? null,
    timedOut,
    stdoutSha256: e3Sha256Bytes(stdout),
    stderrSha256: e3Sha256Bytes(stderr),
    sourceTreeSha256: treeSha256,
    workRootIdentity: workRootIdentity(),
  };
  const ok = !timedOut && result.status === 0;
  say(
    `${ok ? 'PASS' : timedOut ? 'BLOCKED_TOOLING' : 'FAIL'} ${ordinal} ${command} :: exit=${String(row.exitCode)} signal=${String(row.signal)} timedOut=${timedOut}`,
  );
  return { row, ok };
}

/** Write the command evidence atomically. */
function writeCommandEvidence(
  rows: readonly E3CommandRow[],
  treeSha256: string,
  status: 'COMPLETED' | 'BLOCKED',
): void {
  mkdirSync(E3_ATTEMPT_WORK_ROOT, { recursive: true });
  const evidence = {
    schemaVersion: E3_SCHEMA_IDS.commandEvidence,
    stageId: E3_STAGE_ID,
    attempt: E3_ATTEMPT,
    status,
    timeoutMs: E3_CHILD_TIMEOUT_MS,
    sourceTreeSha256: treeSha256,
    commandCount: rows.length,
    commands: rows,
  };
  const target = resolve(E3_ATTEMPT_WORK_ROOT, 'command-evidence.json');
  const temporary = resolve(E3_ATTEMPT_WORK_ROOT, 'command-evidence.json.tmp');
  writeFileSync(temporary, e3CanonicalBytes(evidence));
  renameSync(temporary, target);
  say(`commandEvidence ${target}`);
}

/**
 * The probe mode of the gate.
 *
 * The probe runs ONE child with a chosen outcome and it records the row the gate would
 * record. It NEVER publishes and it NEVER reserves an attempt: it exists so the acceptance
 * matrix can EXECUTE the timeout and the nonzero-exit branches of the gate.
 */
function runProbe(mode: string): void {
  const probeRoot = resolve(E3_ATTEMPT_WORK_ROOT, 'gate-probe');
  mkdirSync(probeRoot, { recursive: true });
  const commands: readonly { readonly command: string; readonly timeout: number }[] =
    mode === 'timeout'
      ? [{ command: 'node -e "setTimeout(() => {}, 10000)"', timeout: 1 }]
      : mode === 'fail'
        ? [{ command: 'node -e "process.exit(3)"', timeout: E3_CHILD_TIMEOUT_MS }]
        : [{ command: 'node -e "process.exit(0)"', timeout: E3_CHILD_TIMEOUT_MS }];
  const rows: E3CommandRow[] = [];
  for (let index = 0; index < commands.length; index += 1) {
    const entry = commands[index]!;
    const startedAt = new Date().toISOString();
    const result = spawnSync(entry.command, {
      cwd: E3_BACKEND_ROOT,
      encoding: 'utf8',
      timeout: entry.timeout,
      killSignal: 'SIGKILL',
      shell: true,
    });
    const finishedAt = new Date().toISOString();
    const timedOut = (result.error as { code?: string } | undefined)?.code === 'ETIMEDOUT';
    rows.push({
      ordinal: index + 1,
      command: entry.command,
      startedAt,
      finishedAt,
      exitCode: result.status ?? null,
      signal: result.signal ?? null,
      timedOut,
      stdoutSha256: e3Sha256Bytes(Buffer.from(result.stdout ?? '', 'utf8')),
      stderrSha256: e3Sha256Bytes(Buffer.from(result.stderr ?? '', 'utf8')),
      sourceTreeSha256: sourceTreeSha256(),
      workRootIdentity: workRootIdentity(),
    });
  }
  const evidence = {
    schemaVersion: E3_SCHEMA_IDS.commandEvidence,
    stageId: E3_STAGE_ID,
    attempt: E3_ATTEMPT,
    status: rows.some((row) => row.timedOut || row.exitCode !== 0) ? 'BLOCKED' : 'COMPLETED',
    timeoutMs: E3_CHILD_TIMEOUT_MS,
    sourceTreeSha256: sourceTreeSha256(),
    commandCount: rows.length,
    commands: rows,
  };
  writeFileSync(
    resolve(probeRoot, `command-evidence-${mode}.json`),
    e3CanonicalBytes(evidence),
  );
  say(`probe ${mode} :: ${evidence.status}`);
  if (evidence.status !== 'COMPLETED') process.exitCode = 3;
}

/** Run the gate. */
function main(): void {
  const probeArgument = process.argv
    .slice(2)
    .find((argument) => argument.startsWith('--probe='));
  if (probeArgument !== undefined) {
    runProbe(probeArgument.slice('--probe='.length));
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

  const treeSha256 = sourceTreeSha256();
  say(`sourceTreeSha256 ${treeSha256}`);

  const rows: E3CommandRow[] = [];
  for (let index = 0; index < E3_GATE_COMMANDS.length; index += 1) {
    const command = E3_GATE_COMMANDS[index]!;
    const child = runChild(index + 1, command, treeSha256);
    rows.push(child.row);
    if (!child.ok) {
      say('BLOCKED the gate stopped at the first failing command; nothing was published');
      writeCommandEvidence(rows, treeSha256, 'BLOCKED');
      process.exitCode = 3;
      return;
    }
  }

  writeCommandEvidence(rows, treeSha256, 'COMPLETED');
  say('PASS the seven pre-publication commands');

  const packageCommand =
    'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-package.ts --attempt=CODEX_FIX --command-evidence=data/research/equity-leader-grid-backtest/work/ELG-E3/CODEX_FIX/command-evidence.json';
  say(`publishing with ${packageCommand}`);
  const published = spawnSync(packageCommand, {
    cwd: E3_BACKEND_ROOT,
    encoding: 'utf8',
    timeout: E3_CHILD_TIMEOUT_MS,
    killSignal: 'SIGKILL',
    shell: true,
  });
  process.stdout.write(published.stdout ?? '');
  process.stderr.write(published.stderr ?? '');
  if (published.status !== 0) {
    say(`BLOCKED the publication command exited with ${String(published.status)}`);
    process.exitCode = 4;
    return;
  }
  say('PASS the publication command');
  say(`payloadDigest ${e3CanonicalDigest({ stageId: E3_STAGE_ID, attempt: E3_ATTEMPT })}`);

  // ---- the formal READ ONLY post-publication verification -------------------------------------
  // It is external evidence: it is not part of the sealed pre-publication command evidence and
  // it writes its report ONLY into the disposable CODEX_FIX work root.
  const attemptRoot = resolve(E3_RUNS_STAGE_ROOT, E3_ATTEMPT);
  const identityBefore = treeIdentity(attemptRoot);
  const verifyCommand =
    'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-verify.ts --root=data/research/equity-leader-grid-backtest/runs/ELG-E3-ATOMIC-FILL-KERNEL/CODEX_FIX --phase=post-publication --report=data/research/equity-leader-grid-backtest/work/ELG-E3/CODEX_FIX/post-publication-verification.json';
  say(`verifying the sealed candidate with ${verifyCommand}`);
  const verified = spawnSync(verifyCommand, {
    cwd: E3_BACKEND_ROOT,
    encoding: 'utf8',
    timeout: E3_CHILD_TIMEOUT_MS,
    killSignal: 'SIGKILL',
    shell: true,
  });
  process.stdout.write(verified.stdout ?? '');
  process.stderr.write(verified.stderr ?? '');
  const identityAfter = treeIdentity(attemptRoot);
  const identityUnchanged = identityBefore === identityAfter;
  say(
    `${identityUnchanged ? 'PASS' : 'FAIL'} the candidate root identity is unchanged by the post-publication verifier :: before=${identityBefore} after=${identityAfter}`,
  );
  writeFileSync(
    resolve(E3_ATTEMPT_WORK_ROOT, 'post-publication-evidence.json'),
    e3CanonicalBytes({
      schemaVersion: 'fams.elg-e3.post-publication-evidence.v1',
      stageId: E3_STAGE_ID,
      attempt: E3_ATTEMPT,
      command: verifyCommand,
      exitCode: verified.status ?? null,
      signal: verified.signal ?? null,
      timedOut: (verified.error as { code?: string } | undefined)?.code === 'ETIMEDOUT',
      stdoutSha256: e3Sha256Bytes(Buffer.from(verified.stdout ?? '', 'utf8')),
      stderrSha256: e3Sha256Bytes(Buffer.from(verified.stderr ?? '', 'utf8')),
      candidateRootIdentityBefore: identityBefore,
      candidateRootIdentityAfter: identityAfter,
      candidateRootUnchanged: identityUnchanged,
      reportPath: 'work/ELG-E3/CODEX_FIX/post-publication-verification.json',
      note: 'the post-publication verification is read only and it is not part of the sealed pre-publication command evidence',
    }),
  );
  if (verified.status !== 0) {
    say(`BLOCKED the formal post-publication verification exited with ${String(verified.status)}`);
    process.exitCode = 5;
    return;
  }
  if (!identityUnchanged) {
    say('FAILED the post-publication verification changed a byte beneath the candidate root');
    process.exitCode = 5;
    return;
  }
  say('PASS the formal read-only post-publication verification');
}

main();
