/**
 * PHASE31C-DIAGNOSTIC-ACQUISITION — the entry point of the independent readback.
 *
 * The readback runs in a NEW process and it reads only the sealed bytes of the
 * candidate. It derives the complete set and the identity of the candidate from the
 * sealed content alone.
 */

import { phase31cReadback } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/readback.js';
import { phase31cCanonicalJson } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/contracts.js';

function argument(name: string): string {
  const index = process.argv.indexOf(name);
  if (index < 0 || index + 1 >= process.argv.length) {
    throw new Error(`the argument ${name} is missing`);
  }
  return process.argv[index + 1] as string;
}

try {
  const result = phase31cReadback({
    candidateRoot: argument('--candidate-root'),
    jobRoot: argument('--job-root'),
  });
  process.stdout.write(`${phase31cCanonicalJson(result)}\n`);
  if (!result.ok) process.exitCode = 1;
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`the readback failed: ${message}\n`);
  process.stdout.write(`${phase31cCanonicalJson({ ok: false, error: message })}\n`);
  process.exitCode = 1;
}
