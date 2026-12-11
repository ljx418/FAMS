/**
 * PHASE31C-DIAGNOSTIC-ACQUISITION — the entry point of the VERIFIER's role.
 *
 * The role runs in its own process and it writes only through the accountant. It never
 * imports the producer: it reads the same durable evidence with its own reader and it
 * rebuilds the canonical root of the verifier.
 */

import { Phase31cAccountantChannel, Phase31cWriterClient } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/writer.js';
import { phase31cVerifierPhase } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/phase.js';
import { phase31cVerifierReadCaptured } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/verifier/loader.js';
import { phase31cCanonicalJson } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/contracts.js';

function argument(name: string): string {
  const index = process.argv.indexOf(name);
  if (index < 0 || index + 1 >= process.argv.length) {
    throw new Error(`the argument ${name} is missing`);
  }
  return process.argv[index + 1] as string;
}

const channel = new Phase31cAccountantChannel(Number(argument('--writer-fd')));
const writer = new Phase31cWriterClient(channel, 'verifier');
try {
  const mode = argument('--mode') as 'count' | 'write';
  const result = phase31cVerifierPhase({
    evidenceRoot: argument('--evidence-root'),
    planPath: argument('--plan'),
    namespace: argument('--namespace'),
    writer,
    rootPrefix: argument('--root-prefix'),
    mode,
    reader: phase31cVerifierReadCaptured,
  });
  writer.writeFile(
    `reports/verifier/verifier-${mode}.json`,
    Buffer.from(`${phase31cCanonicalJson(result)}\n`, 'utf8'),
  );
  process.stdout.write(`${phase31cCanonicalJson({ ok: true, ...result })}\n`);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`the verifier failed: ${message}\n`);
  process.stdout.write(`${phase31cCanonicalJson({ ok: false, error: message })}\n`);
  process.exitCode = 1;
} finally {
  channel.close();
}
