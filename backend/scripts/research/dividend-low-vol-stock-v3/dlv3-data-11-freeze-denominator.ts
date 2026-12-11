#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/studies/contracts.js';
import { buildBroadSearchDenominator } from '../../../src/research/dividend-low-vol-stock-v3/training/search-space.js';

const argv = process.argv.slice(2);
const index = argv.indexOf('--output');
if (index < 0 || !argv[index + 1]) throw new Error('missing --output');
const output = resolve(argv[index + 1]!);
const trials = buildBroadSearchDenominator(2048);
const identities = trials.map((trial) => trial.identity);
const payload = {
  schemaVersion: 'dlv3.stage11-broad-search-denominator.v1',
  contractSha256: '48dccecace65e001144c7ac487e911287de77dce2417c61b3d142f6410f84f8f',
  createdBeforeResultOpen: true,
  algorithm: 'deterministic_halton_quantized.v1',
  expectedTrials: trials.length,
  identitySetSha256: createHash('sha256').update(canonicalJson(identities)).digest('hex'),
  trials,
};
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify({ status: 'frozen', output, expectedTrials: trials.length, identitySetSha256: payload.identitySetSha256 })}\n`);
