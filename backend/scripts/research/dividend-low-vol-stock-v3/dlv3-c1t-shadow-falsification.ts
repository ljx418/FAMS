#!/usr/bin/env node
/**
 * The C1-T operational shadow — the FALSIFYING negative cases.
 *
 * Every case attacks ONE invariant and proves that the implementation really enforces it.
 * A negative case that passes because the assertion is weak is a FAILURE of this script:
 * the case must observe a refusal, not an exception of its own making.
 */

import { acceptanceMatrix } from './dlv3-c1t-shadow-matrix.js';

async function main(): Promise<void> {
  const results: Array<{ id: string; name: string; ok: boolean; error: string | null; ms: number }> = [];
  for (const item of acceptanceMatrix()) {
    const started = Date.now();
    try {
      await item.negative();
      results.push({ id: item.id, name: item.name, ok: true, error: null, ms: Date.now() - started });
      process.stdout.write(`PASS ${item.id}-N  ${item.name}\n`);
    } catch (error) {
      results.push({ id: item.id, name: item.name, ok: false, error: String(error), ms: Date.now() - started });
      process.stdout.write(`FAIL ${item.id}-N  ${item.name}\n     ${String(error).split('\n')[0]}\n`);
    }
  }
  const failed = results.filter((result) => !result.ok);
  process.stdout.write(`\nfalsification: ${results.length - failed.length}/${results.length} negative cases passed\n`);
  if (failed.length > 0) process.exitCode = 1;
}

void main();
