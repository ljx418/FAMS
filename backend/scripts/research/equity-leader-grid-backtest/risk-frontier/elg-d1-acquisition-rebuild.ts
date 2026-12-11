/**
 * PHASE31C-DIAGNOSTIC-ACQUISITION — the entry point of the THIRD reconstruction.
 *
 * The third path runs in its own process. It imports neither the producer nor the
 * verifier: it reads the two sealed roots and it re-derives the observable facts from the
 * raw provider bytes with a parser of its own.
 */

import { phase31cThirdRebuild } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/rebuild.js';
import { phase31cCanonicalJson } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/contracts.js';

function argument(name: string): string {
  const index = process.argv.indexOf(name);
  if (index < 0 || index + 1 >= process.argv.length) {
    throw new Error(`the argument ${name} is missing`);
  }
  return process.argv[index + 1] as string;
}

try {
  const result = phase31cThirdRebuild({
    producerRoot: argument('--producer-root'),
    verifierRoot: argument('--verifier-root'),
    evidenceRoot: argument('--evidence-root'),
    planPath: argument('--plan'),
  });
  process.stdout.write(`${phase31cCanonicalJson(result)}\n`);
  if (!result.ok) process.exitCode = 1;
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`the third reconstruction failed: ${message}\n`);
  process.stdout.write(`${phase31cCanonicalJson({ ok: false, error: message })}\n`);
  process.exitCode = 1;
}
