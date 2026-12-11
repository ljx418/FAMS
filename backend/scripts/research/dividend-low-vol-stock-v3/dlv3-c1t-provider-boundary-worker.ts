#!/usr/bin/env node
/**
 * The C1-T provider boundary L2A — the CONCURRENCY WORKER (R1, F9).
 *
 * It is the second PROCESS of the decisive concurrency control: two independent processes
 * with two independent connections race for the LAST unit of a disposable authority.
 *
 * Exactly ONE of them may commit a reservation; the other must observe the exhausted
 * budget. The worker never reports a sequential call as a concurrency: it prints the
 * sequence it obtained, the count it observed and the process identity.
 *
 * The usage:
 *
 *   --identity=<the identity JSON> --role=race
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { OperationalShadowStore, StoreAttemptAuthority, canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/index.js';
import { assertStartReceipt, buildStartReceipt } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/startup.js';
import { projectBaostockRequest } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/operational/request-projection.js';

function argument(name: string): string | undefined {
  const found = process.argv.find((value) => value.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3) : undefined;
}

async function main(): Promise<void> {
  const identityPath = argument('identity');
  const role = argument('role') ?? 'race';
  const readyPath = argument('ready');
  const goPath = argument('go');
  if (!identityPath) {
    process.stderr.write('REFUSED_ARGUMENTS: --identity is mandatory\n');
    process.exitCode = 2;
    return;
  }
  const identity = JSON.parse(readFileSync(resolve(identityPath), 'utf8')) as {
    pinned: {
      authorityId: string; authorizationReceiptSha256: string; baselineEvidenceSha256: string;
      schemaVersion: string; total: number; baselineConsumed: number;
    };
    databasePath: string;
    total: number;
    baselineConsumed: number;
  };
  const start = assertStartReceipt(buildStartReceipt());
  const store = new OperationalShadowStore(resolve(identity.databasePath), start);
  try {
    const authority = new StoreAttemptAuthority(
      store, identity.total, identity.baselineConsumed,
      identity.pinned.authorizationReceiptSha256, identity.pinned,
    );
    const before = authority.consumed;
    if (readyPath && goPath) {
      writeFileSync(resolve(readyPath), `${process.pid}\n`, { flag: 'wx' });
      // The parent publishes GO only after both independently verified workers are ready.
      // This timeout is a bounded deadlock guard, not a latency assertion; match the
      // parent's DrvFS-tolerant barrier window.
      const deadline = Date.now() + 120_000;
      while (!existsSync(resolve(goPath))) {
        if (Date.now() >= deadline) throw new Error('race start barrier timed out');
        await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
      }
    }
    let status = 'error';
    let sequence: number | null = null;
    let reason: string | null = null;
    try {
      const reservation = authority.reserve(projectBaostockRequest(
        'baostock', 'query_trade_dates', 'tcp://public-api.baostock.com:10030',
        { start_date: '2026-10-01', end_date: '2026-11-02' }, 0,
      ));
      status = 'reserved';
      sequence = reservation.sequence;
    } catch (error) {
      status = /BUDGET_EXHAUSTED/u.test(String((error as Error).message)) ? 'exhausted' : 'error';
      reason = String((error as Error).message).slice(0, 200);
    }
    process.stdout.write(`${canonicalJson({
      role, pid: process.pid, status, sequence, reason,
      consumedBefore: before, consumedAfter: authority.consumed, remaining: authority.remaining,
    })}\n`);
  } finally {
    store.close();
  }
}

void main().catch((error: unknown) => {
  process.stderr.write(`REFUSED: ${String(error)}\n`);
  process.exitCode = 1;
});
