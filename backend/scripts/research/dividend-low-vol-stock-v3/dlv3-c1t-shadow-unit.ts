#!/usr/bin/env node
/**
 * The C1-T operational shadow — the POSITIVE acceptance cases.
 *
 * Every case is a pure/component check on a disposable database. Nothing here reads the
 * production database, opens a socket or writes outside a temporary directory.
 */

import { acceptanceMatrix } from './dlv3-c1t-shadow-matrix.js';

async function main(): Promise<void> {
  const results: Array<{ id: string; name: string; ok: boolean; error: string | null; ms: number }> = [];
  for (const item of acceptanceMatrix()) {
    const started = Date.now();
    try {
      await item.positive();
      results.push({ id: item.id, name: item.name, ok: true, error: null, ms: Date.now() - started });
      process.stdout.write(`PASS ${item.id}  ${item.name}\n`);
    } catch (error) {
      results.push({ id: item.id, name: item.name, ok: false, error: String(error), ms: Date.now() - started });
      process.stdout.write(`FAIL ${item.id}  ${item.name}\n     ${String(error).split('\n')[0]}\n`);
    }
  }
  const failed = results.filter((result) => !result.ok);
  process.stdout.write(`\nunit: ${results.length - failed.length}/${results.length} positive cases passed\n`);
  if (failed.length > 0) process.exitCode = 1;
}

void main();
