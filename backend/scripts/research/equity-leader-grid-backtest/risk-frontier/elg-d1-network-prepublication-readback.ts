/** Separate-process third reconstruction before the sole publication is consumed. */
import { resolve } from 'node:path';
import { phase31bStart } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/entry.js';
import { phase31bReadbackNegativeControls } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/readback/negative-controls.js';
import { phase31bReadback } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-network-v1/readback/readback.js';
try {
  const context = phase31bStart(process.argv.slice(2));
  const root = context.arguments.out;
  const input = {
    envelopeRoot: resolve(root,'evidence/envelopes'), transportRoot: resolve(root,'evidence/transport'),
    wireRoot: resolve(root,'evidence/wire'), ledgerPath: resolve(root,'evidence/ledger/wire-ledger.jsonl'),
    producerRoot: resolve(root,'roots/producer'), verifierRoot: resolve(root,'roots/verifier'),
    universePath: resolve(root,'inputs/phase31-inputs/universe.json'),window:{start:'2005-11-01',end:'2026-10-28'},
  };
  const result = phase31bReadback(input);
  const negatives = result.ok ? phase31bReadbackNegativeControls(input) : {checks:0,failures:['baseline failed']};
  process.stdout.write(JSON.stringify({result,negatives}) + '\n');
  process.exitCode = result.ok && negatives.failures.length===0 ? 0 : 1;
} catch (error) { process.stderr.write(String(error instanceof Error ? error.stack : error) + '\n'); process.exitCode = 1; }
