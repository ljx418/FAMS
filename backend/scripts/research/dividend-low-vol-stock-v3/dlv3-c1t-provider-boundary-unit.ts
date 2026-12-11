#!/usr/bin/env node
/**
 * The C1-T provider boundary L2A — the POSITIVE acceptance cases.
 *
 * Every case is a pure/component check: a disposable database, a disposable copy of the
 * installed distribution, a stubbed transport. Nothing here reaches the network, nothing
 * here opens the production database and nothing here writes outside the authorized
 * scratch root.
 */

import { L2A_ITEMS } from './dlv3-c1t-provider-boundary-matrix.js';

async function main(): Promise<void> {
  const results: Array<{ id: string; ok: boolean; error: string | null; ms: number }> = [];
  for (const item of L2A_ITEMS) {
    const started = Date.now();
    try {
      await item.positive();
      results.push({ id: item.id, ok: true, error: null, ms: Date.now() - started });
      process.stdout.write(`PASS ${item.id}  ${item.invariant}\n`);
    } catch (error) {
      results.push({ id: item.id, ok: false, error: String(error), ms: Date.now() - started });
      process.stdout.write(`FAIL ${item.id}  ${item.invariant}\n     ${String(error).split('\n')[0]}\n`);
    }
  }
  const failed = results.filter((result) => !result.ok);
  process.stdout.write(`\nl2a unit: ${results.length - failed.length}/${results.length} positive cases passed\n`);
  if (failed.length > 0) process.exitCode = 1;
}

void main();
