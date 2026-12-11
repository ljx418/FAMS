/**
 * ELG-E2 — the gate runner.
 *
 * One command runs the exact pre-publication sequence of contract §17, serially, with a
 * real 1,200,000 millisecond timeout per child. A row is written ONLY after the child has
 * exited: no row is ever predicted, a timeout is `BLOCKED_TOOLING` and a nonzero exit is
 * `failed`.
 *
 * Only after the seven children have all returned zero does the gate write the command
 * evidence atomically and invoke the package command. The READ ONLY post-publication
 * verification runs afterwards, it is NOT part of the sealed pre-publication command
 * evidence, and the identity of the candidate root is recorded before and after it so the
 * evidence proves that it wrote no byte beneath the candidate.
 *
 * Usage: `elg-e2-gate.ts`
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';

import {
  E2_ATTEMPT,
  E2_ATTEMPT_WORK_ROOT,
  E2_BACKEND_ROOT,
  E2_RUNS_STAGE_ROOT,
  E2_STAGE_ID,
  buildSourceManifest,
  canonicalBytes,
  listFiles,
  runStartAssertion,
  say,
  sha256Bytes,
  sha256File,
} from './elg-e2-common.js';

/** The real per child timeout, in milliseconds. */
export const E2_CHILD_TIMEOUT_MS = 1_200_000;

/** The exact child commands of contract §17, in their exact order. */
export const E2_GATE_COMMANDS: readonly string[] = Object.freeze([
  'node node_modules/typescript/bin/tsc -p tsconfig.elg-e2.json --noEmit',
  'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-tests.ts --mode=unit',
  'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-tests.ts --mode=falsification',
  'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e1-tests.ts',
  'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-run.ts --root=data/research/equity-leader-grid-backtest/work/ELG-E2/CODEX_FIX/root-a',
  'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-run.ts --root=data/research/equity-leader-grid-backtest/work/ELG-E2/CODEX_FIX/root-b',
  'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-verify.ts --root=data/research/equity-leader-grid-backtest/work/ELG-E2/CODEX_FIX/root-a --phase=pre-publication',
]);

/** One command evidence row. */
interface E2CommandRow {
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
  for (const path of listFiles(E2_ATTEMPT_WORK_ROOT)) {
    rows.push({ path, sha256: sha256File(resolve(E2_BACKEND_ROOT, path)) });
  }
  return sha256Bytes(
    Buffer.concat(rows.map((row) => canonicalBytes(row))),
  );
}

/**
 * The identity of a directory tree.
 *
 * The identity is the digest of the sorted per-file digests, so a change of a single byte
 * anywhere beneath the tree changes the identity.
 */
export function treeIdentity(root: string): string {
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
      rows.push(`${relativePath} ${sha256File(absolute)}`);
    }
  };
  walk(root, '');
  return sha256Bytes(Buffer.from(`${rows.sort().join('\n')}\n`, 'utf8'));
}

/** The transitive source manifest of the two closures and of the scripts. */
function sourceTreeSha256(): string {
  const engine = listFiles(
    resolve(
      E2_BACKEND_ROOT,
      'src/research/equity-leader-grid-backtest/risk-frontier/engine-v2',
    ),
  );
  const verifier = listFiles(
    resolve(
      E2_BACKEND_ROOT,
      'src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2',
    ),
  );
  const scripts = listFiles(
    resolve(
      E2_BACKEND_ROOT,
      'scripts/research/equity-leader-grid-backtest/risk-frontier',
    ),
  ).filter((path) => path.includes('/elg-e2-'));
  const manifest = buildSourceManifest('producer', [...engine, ...verifier, ...scripts]);
  return manifest.treeSha256;
}

/** Run one child command and return its evidence row. */
function runChild(
  ordinal: number,
  command: string,
  treeSha256: string,
): { readonly row: E2CommandRow; readonly ok: boolean } {
  const startedAt = new Date().toISOString();
  const result = spawnSync(command, {
    cwd: E2_BACKEND_ROOT,
    encoding: 'utf8',
    timeout: E2_CHILD_TIMEOUT_MS,
    killSignal: 'SIGKILL',
    shell: true,
  });
  const finishedAt = new Date().toISOString();
  const timedOut = (result.error as { code?: string } | undefined)?.code === 'ETIMEDOUT';
  const stdout = Buffer.from(result.stdout ?? '', 'utf8');
  const stderr = Buffer.from(result.stderr ?? '', 'utf8');
  // The raw output of every child is kept as disposable evidence, so the package command
  // can summarise the legacy regression without predicting anything.
  const outputDirectory = resolve(E2_ATTEMPT_WORK_ROOT, 'command-output');
  mkdirSync(outputDirectory, { recursive: true });
  writeFileSync(resolve(outputDirectory, `${ordinal}.stdout`), stdout);
  writeFileSync(resolve(outputDirectory, `${ordinal}.stderr`), stderr);
  const row: E2CommandRow = {
    ordinal,
    command,
    startedAt,
    finishedAt,
    exitCode: result.status ?? null,
    signal: result.signal ?? null,
    timedOut,
    stdoutSha256: sha256Bytes(stdout),
    stderrSha256: sha256Bytes(stderr),
    sourceTreeSha256: treeSha256,
    workRootIdentity: workRootIdentity(),
  };
  const ok = !timedOut && result.status === 0;
  say(
    `${ok ? 'PASS' : timedOut ? 'BLOCKED_TOOLING' : 'FAIL'} ${ordinal} ${command} :: exit=${String(row.exitCode)} signal=${String(row.signal)} timedOut=${timedOut}`,
  );
  return { row, ok };
}

/**
 * The probe mode of the gate.
 *
 * The probe runs ONE child with a chosen outcome and it records the row the gate would
 * record. It NEVER publishes and it NEVER reserves an attempt: it exists so the acceptance
 * matrix can EXECUTE the timeout and the nonzero-exit branches of the gate.
 */
function runProbe(mode: string): void {
  const probeRoot = resolve(E2_ATTEMPT_WORK_ROOT, 'gate-probe');
  mkdirSync(probeRoot, { recursive: true });
  const commands: readonly { readonly command: string; readonly timeout: number }[] =
    mode === 'timeout'
      ? [{ command: 'node -e "setTimeout(() => {}, 10000)"', timeout: 1 }]
      : mode === 'fail'
        ? [{ command: 'node -e "process.exit(3)"', timeout: E2_CHILD_TIMEOUT_MS }]
        : [{ command: 'node -e "process.exit(0)"', timeout: E2_CHILD_TIMEOUT_MS }];
  const rows: E2CommandRow[] = [];
  for (let index = 0; index < commands.length; index += 1) {
    const entry = commands[index]!;
    const startedAt = new Date().toISOString();
    const result = spawnSync(entry.command, {
      cwd: E2_BACKEND_ROOT,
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
      stdoutSha256: sha256Bytes(Buffer.from(result.stdout ?? '', 'utf8')),
      stderrSha256: sha256Bytes(Buffer.from(result.stderr ?? '', 'utf8')),
      sourceTreeSha256: sourceTreeSha256(),
      workRootIdentity: workRootIdentity(),
    });
  }
  const evidence = {
    schemaVersion: 'fams.elg-e2.command-evidence.v1',
    stageId: E2_STAGE_ID,
    attempt: E2_ATTEMPT,
    status: rows.some((row) => row.timedOut || row.exitCode !== 0) ? 'BLOCKED' : 'COMPLETED',
    timeoutMs: E2_CHILD_TIMEOUT_MS,
    sourceTreeSha256: sourceTreeSha256(),
    commandCount: rows.length,
    commands: rows,
  };
  writeFileSync(
    resolve(probeRoot, `command-evidence-${mode}.json`),
    canonicalBytes(evidence),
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

  const treeSha256 = sourceTreeSha256();
  say(`sourceTreeSha256 ${treeSha256}`);

  const rows: E2CommandRow[] = [];
  for (let index = 0; index < E2_GATE_COMMANDS.length; index += 1) {
    const command = E2_GATE_COMMANDS[index]!;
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
    'node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-package.ts --attempt=CODEX_FIX --command-evidence=data/research/equity-leader-grid-backtest/work/ELG-E2/CODEX_FIX/command-evidence.json';
  say(`publishing with ${packageCommand}`);
  const published = spawnSync(packageCommand, {
    cwd: E2_BACKEND_ROOT,
    encoding: 'utf8',
    timeout: E2_CHILD_TIMEOUT_MS,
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

  // ---- the READ ONLY post-publication verification ------------------------------------------------
  const attemptRoot = resolve(E2_RUNS_STAGE_ROOT, E2_ATTEMPT);
  const identityBefore = treeIdentity(attemptRoot);
  const reportPath = resolve(E2_ATTEMPT_WORK_ROOT, 'post-publication-verification.json');
  const verifyCommand = `node node_modules/tsx/dist/cli.mjs scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-verify.ts --root=data/research/equity-leader-grid-backtest/runs/ELG-E2-LEDGER/CODEX_FIX --phase=post-publication --report=data/research/equity-leader-grid-backtest/work/ELG-E2/CODEX_FIX/post-publication-verification.json`;
  say(`verifying the sealed candidate with ${verifyCommand}`);
  const verified = spawnSync(verifyCommand, {
    cwd: E2_BACKEND_ROOT,
    encoding: 'utf8',
    timeout: E2_CHILD_TIMEOUT_MS,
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
  const postEvidence = {
    schemaVersion: 'fams.elg-e2.post-publication-evidence.v1',
    stageId: E2_STAGE_ID,
    attempt: E2_ATTEMPT,
    command: verifyCommand,
    exitCode: verified.status ?? null,
    signal: verified.signal ?? null,
    timedOut: (verified.error as { code?: string } | undefined)?.code === 'ETIMEDOUT',
    stdoutSha256: sha256Bytes(Buffer.from(verified.stdout ?? '', 'utf8')),
    stderrSha256: sha256Bytes(Buffer.from(verified.stderr ?? '', 'utf8')),
    candidateRootIdentityBefore: identityBefore,
    candidateRootIdentityAfter: identityAfter,
    candidateRootUnchanged: identityUnchanged,
    reportPath: relative(E2_BACKEND_ROOT, reportPath),
    note: 'the post-publication verification is read only and it is not part of the sealed pre-publication command evidence',
  };
  writeFileSync(
    resolve(E2_ATTEMPT_WORK_ROOT, 'post-publication-evidence.json'),
    canonicalBytes(postEvidence),
  );
  if (verified.status !== 0) {
    say(`BLOCKED the post-publication verification exited with ${String(verified.status)}`);
    process.exitCode = 5;
    return;
  }
  if (!identityUnchanged) {
    say('FAILED the post-publication verification changed a byte beneath the candidate root');
    process.exitCode = 5;
    return;
  }
  say('PASS the read-only post-publication verification');
}

/** Write the command evidence atomically. */
function writeCommandEvidence(
  rows: readonly E2CommandRow[],
  treeSha256: string,
  status: 'COMPLETED' | 'BLOCKED',
): void {
  mkdirSync(E2_ATTEMPT_WORK_ROOT, { recursive: true });
  const evidence = {
    schemaVersion: 'fams.elg-e2.command-evidence.v1',
    stageId: E2_STAGE_ID,
    attempt: E2_ATTEMPT,
    status,
    timeoutMs: E2_CHILD_TIMEOUT_MS,
    sourceTreeSha256: treeSha256,
    commandCount: rows.length,
    commands: rows,
  };
  const target = resolve(E2_ATTEMPT_WORK_ROOT, 'command-evidence.json');
  const temporary = resolve(E2_ATTEMPT_WORK_ROOT, 'command-evidence.json.tmp');
  writeFileSync(temporary, canonicalBytes(evidence));
  renameSync(temporary, target);
  say(`commandEvidence ${target}`);
  if (status === 'COMPLETED') {
    say(`commandEvidenceSha256 ${sha256Bytes(readFileSync(target))}`);
  }
}

main();
