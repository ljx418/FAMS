#!/usr/bin/env node
/**
 * The C1-T provider boundary L2A — the FALSIFYING negative cases.
 *
 * Each negative attacks ONE invariant and proves that it is really enforced. A negative
 * that passes because the assertion is weak is a FAILURE of this script.
 */

import { L2A_ITEMS } from './dlv3-c1t-provider-boundary-matrix.js';

async function main(): Promise<void> {
  const results: Array<{ id: string; ok: boolean; error: string | null; ms: number }> = [];
  for (const item of L2A_ITEMS) {
    const started = Date.now();
    try {
      await item.negative();
      results.push({ id: item.id, ok: true, error: null, ms: Date.now() - started });
      process.stdout.write(`PASS ${item.id}-N  ${item.invariant}\n`);
    } catch (error) {
      results.push({ id: item.id, ok: false, error: String(error), ms: Date.now() - started });
      process.stdout.write(`FAIL ${item.id}-N  ${item.invariant}\n     ${String(error).split('\n')[0]}\n`);
    }
  }
  const failed = results.filter((result) => !result.ok);
  process.stdout.write(`\nl2a falsification: ${results.length - failed.length}/${results.length} negative cases passed\n`);
  if (failed.length > 0) process.exitCode = 1;
}

void main();
