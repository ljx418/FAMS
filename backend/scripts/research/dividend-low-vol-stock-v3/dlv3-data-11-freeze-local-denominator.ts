#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/studies/contracts.js';
import { assertStage11Parameters, stage11ParameterIdentity, type Stage11Parameters } from '../../../src/research/dividend-low-vol-stock-v3/training/contracts.js';

const argv = process.argv.slice(2);
const at = (name: string): string => { const index = argv.indexOf(`--${name}`); if (index < 0 || !argv[index + 1]) throw new Error(`missing --${name}`); return argv[index + 1]!; };
const importancePath = resolve(at('importance')); const broadPath = resolve(at('broad')); const output = resolve(at('output'));
const expectedImportanceSha256 = at('importance-sha256'); const expectedBroadSha256 = at('broad-sha256');
const sha = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex');
const importanceBytes = readFileSync(importancePath); const broadBytes = readFileSync(broadPath);
if (sha(importanceBytes) !== expectedImportanceSha256 || sha(broadBytes) !== expectedBroadSha256) throw new Error('STAGE11_LOCAL_SOURCE_HASH_MISMATCH');
const importance = JSON.parse(importanceBytes.toString('utf8')) as { selectedDimensions: string[]; broadAnchor: { identity: string; parameters: Stage11Parameters } };
const expectedDimensions = ['arm', 'average3yDividendYieldPct', 'maxSelectedCount', 'perNameTargetWeight'];
if (canonicalJson([...importance.selectedDimensions].sort()) !== canonicalJson([...expectedDimensions].sort())) throw new Error('STAGE11_LOCAL_MATERIAL_DIMENSIONS_MISMATCH');

const average3yValues = Array.from({ length: 13 }, (_, index) => Number((2 + index * 0.125).toFixed(6)));
const perNameValues = [0.08, 0.085, 0.09, 0.095, 0.1];
const maxSelectedValues = [10, 11, 12];
const arms = ['R0', 'R1', 'R2'] as const;
const parameters: Stage11Parameters[] = [];
for (const arm of arms) for (const average3yDividendYieldPct of average3yValues) for (const perNameTargetWeight of perNameValues) for (const maxSelectedCount of maxSelectedValues) {
  const candidate: Stage11Parameters = { ...importance.broadAnchor.parameters, arm, average3yDividendYieldPct, perNameTargetWeight, maxSelectedCount };
  if (arm !== 'R2') { candidate.coreWeight = 1; candidate.satelliteBuyThreshold = 0.05; candidate.satelliteSellThreshold = 0.55; }
  try { assertStage11Parameters(candidate); parameters.push(candidate); } catch (error) { if (!String(error).includes('STAGE11_PARAMETER_OUT_OF_RANGE')) throw error; }
}
const seen = new Set<string>();
const trials = parameters.map((value) => ({ identity: stage11ParameterIdentity(value), parameters: value })).filter((trial) => !seen.has(trial.identity) && !!seen.add(trial.identity))
  .sort((left, right) => left.identity.localeCompare(right.identity)).map((trial, index) => ({ ordinal: index + 1, ...trial }));
if (trials.length !== 351 || trials.length > 400) throw new Error(`STAGE11_LOCAL_DENOMINATOR_MISMATCH:${trials.length}`);
const payload = {
  schemaVersion: 'dlv3.stage11-local-search-denominator.v1',
  contractSha256: '48dccecace65e001144c7ac487e911287de77dce2417c61b3d142f6410f84f8f',
  createdAfterVariableImportanceAndBeforeLocalResults: true,
  source: { broadSha256: expectedBroadSha256, importanceSha256: expectedImportanceSha256, broadAnchorIdentity: importance.broadAnchor.identity },
  selectedDimensions: importance.selectedDimensions,
  ranges: { arm: arms, average3yDividendYieldPct: average3yValues, perNameTargetWeight: perNameValues, maxSelectedCount: maxSelectedValues },
  frozenDimensions: Object.fromEntries(Object.entries(importance.broadAnchor.parameters).filter(([key]) => !expectedDimensions.includes(key))),
  expectedTrials: trials.length,
  identitySetSha256: sha(canonicalJson(trials.map((trial) => trial.identity))),
  validationMetricsUsed: 0,
  exposedDiagnosticMetricsUsed: 0,
  trials,
};
writeFileSync(output, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify({ status: 'frozen', expectedTrials: trials.length, identitySetSha256: payload.identitySetSha256, output, sha256: sha(readFileSync(output)) })}\n`);
