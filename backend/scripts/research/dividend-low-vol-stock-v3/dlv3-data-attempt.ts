#!/usr/bin/env node
/**
 * Data workstream attempt helper (DLV3-DATA-*).
 *
 * Wraps the production append-only attempt ledger with a strict command
 * interface so every atomic data task records:
 *   - open   : attempt_started
 *   - progress: attempt_progress
 *   - close  : attempt_succeeded | attempt_failed | attempt_blocked
 *
 * Usage:
 *   node .../dlv3-data-attempt.ts open   --task DLV3-DATA-001 --phase P1 \
 *        --data-level L0 --summary "..." --artifacts a,b --run-id RUN
 *   node .../dlv3-data-attempt.ts close  --attempt <id> --status succeeded \
 *        --summary "..." --exit-code 0 --command "npm run ..."
 *
 * The attempt id is printed on stdout by `open` and must be captured by
 * the caller. No pipe is used internally.
 *
 * Exit codes: 0 ok, 1 ledger violation.
 */

import { readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  openAttempt,
  progressAttempt,
  closeAttempt,
  readAttemptsLatest,
  getLedgerPath,
  type Dlv3AttemptStatus,
  type Dlv3ErrorCode,
  type Dlv3DataLevel,
} from '../../../src/research/dividend-low-vol-stock-v3/attempts/attempts.js';

const PROTOCOL_HASH = 'dae923d2d33119a8f8919c08a38a81c352d8d4746acca3cadeb8d35ab8552821';

const argv = process.argv.slice(2);
const verb = argv[0];

function arg(name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}
function flag(name: string): boolean {
  return argv.includes(`--${name}`);
}

function listArg(name: string): string[] | null {
  const v = arg(name);
  if (!v) return null;
  return v.split(',').map((s) => s.trim()).filter(Boolean);
}

function requireArg(name: string): string {
  const v = arg(name);
  if (!v) {
    process.stderr.write(`missing required --${name}\n`);
    process.exit(1);
  }
  return v;
}

function main(): number {
  const ledger = getLedgerPath();
  if (verb === 'open') {
    const taskId = requireArg('task');
    const summary = arg('summary') ?? '';
    const artifacts = listArg('artifacts');
    const dataLevel = arg('data-level') as Dlv3DataLevel | undefined;
    const command = arg('command');
    const started = openAttempt({
      taskId,
      phase: (arg('phase') ?? 'P1') as 'P0' | 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6' | 'P7',
      protocolHash: PROTOCOL_HASH,
      dataLevel: dataLevel ?? null,
      command: command ?? null,
      summary,
    });
    process.stdout.write(`${JSON.stringify({
      ok: true,
      verb: 'open',
      ledger,
      attemptId: started.attemptId,
      attemptStartedAt: started.attemptStartedAt,
      taskId,
      artifacts: artifacts ?? null,
    }, null, 2)}\n`);
    return 0;
  }

  if (verb === 'progress') {
    const attemptId = requireArg('attempt');
    progressAttempt({ attemptId, summary: arg('summary') ?? '' });
    process.stdout.write(`${JSON.stringify({ ok: true, verb: 'progress', attemptId }, null, 2)}\n`);
    return 0;
  }

  if (verb === 'close') {
    const attemptId = requireArg('attempt');
    const finalStatus = requireArg('status') as Exclude<Dlv3AttemptStatus, 'started' | 'in_progress'>;
    const errorCode = arg('error-code') as Dlv3ErrorCode | undefined;
    const exitCodeRaw = arg('exit-code');
    const exitCode = exitCodeRaw === undefined ? null : Number(exitCodeRaw);
    const artifacts = listArg('artifacts');
    const warnings = listArg('warnings');
    const dataLevel = arg('data-level') as Dlv3DataLevel | undefined;
    closeAttempt({
      attemptId,
      finalStatus,
      protocolHash: PROTOCOL_HASH,
      dataLevel: dataLevel ?? null,
      errorCode: errorCode ?? null,
      command: arg('command') ?? null,
      exitCode: Number.isFinite(exitCode as number) ? (exitCode as number) : null,
      summary: arg('summary') ?? '',
      artifacts: artifacts ?? null,
      warnings: warnings ?? null,
    });
    process.stdout.write(`${JSON.stringify({
      ok: true,
      verb: 'close',
      attemptId,
      finalStatus,
      errorCode: errorCode ?? null,
      exitCode: exitCode ?? null,
    }, null, 2)}\n`);
    return 0;
  }

  if (verb === 'show') {
    const all = readAttemptsLatest(ledger);
    const filter = arg('task');
    const rows = filter ? all.filter((s) => s.taskId === filter) : all;
    process.stdout.write(`${JSON.stringify({
      ok: true,
      verb: 'show',
      ledger,
      attemptCount: rows.length,
      attempts: rows.map((r) => ({
        attemptId: r.attemptId,
        taskId: r.taskId,
        phase: r.phase,
        status: r.status,
        eventCount: r.eventCount,
        errorCode: r.errorCode,
        protocolHash: r.protocolHash,
        dataLevel: r.dataLevel,
      })),
    }, null, 2)}\n`);
    return 0;
  }

  if (verb === 'ledger-state' && flag('json')) {
    const buf = readFileSync(ledger);
    process.stdout.write(`${JSON.stringify({
      ok: true,
      path: ledger,
      lines: buf.toString('utf8').split('\n').filter((l: string) => l.trim().length > 0).length,
      sizeBytes: statSync(ledger).size,
      sha256: createHash('sha256').update(buf).digest('hex'),
    }, null, 2)}\n`);
    return 0;
  }

  process.stderr.write('usage: dlv3-data-attempt.ts <open|progress|close|show|ledger-state> [options]\n');
  return 1;
}

process.exit(main());
