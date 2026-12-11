/**
 * PHASE31C-DIAGNOSTIC-ACQUISITION — the entry point of the PUBLICATION of a candidate.
 *
 * The publication creates the SHA256SUMS, the candidate seal and the source context of
 * the candidate. Every file is created EXCLUSIVELY through the accountant, which is the
 * only writer of the job, so a second publication of the same candidate is refused.
 */

import { Phase31cAccountantChannel, Phase31cWriterClient } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/writer.js';
import { phase31cPublish } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/publish.js';
import { phase31cCanonicalJson } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/contracts.js';

function argument(name: string): string {
  const index = process.argv.indexOf(name);
  if (index < 0 || index + 1 >= process.argv.length) {
    throw new Error(`the argument ${name} is missing`);
  }
  return process.argv[index + 1] as string;
}

const channel = new Phase31cAccountantChannel(Number(argument('--writer-fd')));
const writer = new Phase31cWriterClient(channel, 'pipeline');
try {
  const seal = phase31cPublish({
    jobRoot: argument('--job-root'),
    candidateRoot: argument('--candidate-root'),
    writer,
    stageId: 'PHASE31C-DIAGNOSTIC-ACQUISITION',
    attempt: argument('--attempt'),
    owner: 'Codex',
    jobId: argument('--job-id'),
    ledgerHead: argument('--ledger-head'),
    roots: argument('--roots').split(',').filter((item) => item !== ''),
    sourceContext: JSON.parse(argument('--source-context')) as Record<string, unknown>,
  });
  process.stdout.write(`${phase31cCanonicalJson({ ok: true, seal })}\n`);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`the publication failed: ${message}\n`);
  process.stdout.write(`${phase31cCanonicalJson({ ok: false, error: message })}\n`);
  process.exitCode = 1;
} finally {
  channel.close();
}
