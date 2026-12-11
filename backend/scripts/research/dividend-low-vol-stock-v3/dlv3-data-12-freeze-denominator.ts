#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { stage12ParameterIdentity, type Stage12Parameters } from '../../../src/research/dividend-low-vol-stock-v3/structural-alpha/contracts.js';

const argv = process.argv.slice(2); const index = argv.indexOf('--output'); if (index < 0 || !argv[index + 1]) throw new Error('missing --output');
const output = resolve(argv[index + 1]!);
const all: Array<{ identity: string; parameters: Stage12Parameters }> = [];
for (const scoreFamily of ['income_quality_rank', 'defensive_income_rank', 'balanced_rank_ensemble'] as const)
  for (const breadth of [15, 20, 25, 30] as const)
    for (const perNameCap of [0.04, 0.05, 0.06, 0.08] as const)
      for (const industryCap of [0.20, 0.25, 0.30, 0.35] as const)
        for (const targetEquityExposure of [0.80, 0.90, 0.95, 1.00] as const)
          for (const rebalanceBand of [0, 0.01, 0.02, 0.03] as const)
            for (const minimumEvidenceQuality of [0.70, 0.80, 0.90] as const)
              for (const inverseVolatilityBlend of [0, 0.5] as const) {
                const parameters = { scoreFamily, breadth, perNameCap, industryCap, targetEquityExposure, rebalanceBand, minimumEvidenceQuality, inverseVolatilityBlend } satisfies Stage12Parameters;
                all.push({ identity: stage12ParameterIdentity(parameters), parameters });
              }
const selected = all.sort((left, right) => left.identity.localeCompare(right.identity)).slice(0, 768).map((trial, ordinal) => ({ ordinal: ordinal + 1, ...trial }));
const identitySetSha256 = createHash('sha256').update(selected.map((trial) => trial.identity).join('\n') + '\n').digest('hex');
const result = { schemaVersion: 'dlv3.stage12-broad-denominator.v1', contractSha256: '781cbf796ff1fd33071f6f81eb7dbf339971b361a9ab4a1c467fb7b866064190', expectedTrials: selected.length, fullCartesianCount: all.length, sampling: 'lowest 768 canonical sha256 identities before any result open', identitySetSha256, trials: selected };
writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify({ trials: selected.length, fullCartesian: all.length, identitySetSha256 })}\n`);
