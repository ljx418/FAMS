/**
 * PHASE31C-DIAGNOSTIC-ACQUISITION — the entry point of the PRODUCER's role.
 *
 * The role runs in its own process and it writes only through the accountant. It reads
 * the durable evidence of the capture, it derives the canonical root of the producer and
 * it writes its report.
 */

import { Phase31cAccountantChannel, Phase31cWriterClient } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/writer.js';
import { phase31cProducerPhase } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/producer/phase.js';
import { phase31cCanonicalJson } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/contracts.js';

function argument(name: string): string {
  const index = process.argv.indexOf(name);
  if (index < 0 || index + 1 >= process.argv.length) {
    throw new Error(`the argument ${name} is missing`);
  }
  return process.argv[index + 1] as string;
}

const channel = new Phase31cAccountantChannel(Number(argument('--writer-fd')));
const writer = new Phase31cWriterClient(channel, 'producer');
try {
  const mode = argument('--mode') as 'count' | 'write';
  const result = phase31cProducerPhase({
    evidenceRoot: argument('--evidence-root'),
    planPath: argument('--plan'),
    namespace: argument('--namespace'),
    writer,
    rootPrefix: argument('--root-prefix'),
    mode,
  });
  writer.writeFile(
    `reports/producer/producer-${mode}.json`,
    Buffer.from(`${phase31cCanonicalJson(result)}\n`, 'utf8'),
  );
  process.stdout.write(`${phase31cCanonicalJson({ ok: true, ...result })}\n`);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`the producer failed: ${message}\n`);
  process.stdout.write(`${phase31cCanonicalJson({ ok: false, error: message })}\n`);
  process.exitCode = 1;
} finally {
  channel.close();
}
