#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { stage12ParameterIdentity, type Stage12Parameters } from '../../../src/research/dividend-low-vol-stock-v3/structural-alpha/contracts.js';

const argv = process.argv.slice(2);
const arg = (name: string): string => { const index = argv.indexOf(`--${name}`); if (index < 0 || !argv[index + 1]) throw new Error(`missing --${name}`); return argv[index + 1]!; };
const broadPath = resolve(arg('broad'));
const outputPath = resolve(arg('output'));
const backend = resolve(import.meta.dirname, '../../..');
const stablePath = (path: string): string => resolve(path).startsWith(`${backend}/`) ? resolve(path).slice(backend.length + 1) : resolve(path);
const bytes = readFileSync(broadPath);
const broad = JSON.parse(bytes.toString('utf8')) as { denominator: { expected: number; observed: number; identitySetSha256: string }; results: Array<{ feasible: boolean; parameters: Stage12Parameters; metrics: { totalReturn: number }; benchmarkB1: { totalReturn: number } }> };
if (broad.denominator.expected !== 768 || broad.denominator.observed !== 768 || broad.results.length !== 768) throw new Error('STAGE12_BROAD_INCOMPLETE');

const median = (values: number[]): number => { const sorted = [...values].sort((a, b) => a - b); const middle = Math.floor(sorted.length / 2); return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2; };
const feasible = broad.results.filter((row) => row.feasible);
if (feasible.length === 0) throw new Error('STAGE12_NO_FEASIBLE_BROAD_TRIAL');
const dimensions = ['scoreFamily', 'breadth', 'perNameCap', 'industryCap', 'targetEquityExposure', 'rebalanceBand', 'minimumEvidenceQuality', 'inverseVolatilityBlend'] as const;
const outcomes = feasible.map((row) => row.metrics.totalReturn - row.benchmarkB1.totalReturn);
const outcomeMedian = median(outcomes);
const outcomeMad = median(outcomes.map((value) => Math.abs(value - outcomeMedian)));
if (!(outcomeMad > 0)) throw new Error('STAGE12_IMPORTANCE_DENOMINATOR_ZERO');
const effects = dimensions.map((dimension) => {
  const levels = [...new Set(feasible.map((row) => String(row.parameters[dimension])))].sort();
  const medians = levels.map((level) => ({ level, n: feasible.filter((row) => String(row.parameters[dimension]) === level).length, medianReturnGap: median(feasible.filter((row) => String(row.parameters[dimension]) === level).map((row) => row.metrics.totalReturn - row.benchmarkB1.totalReturn)) }));
  const standardizedMainEffect = (Math.max(...medians.map((row) => row.medianReturnGap)) - Math.min(...medians.map((row) => row.medianReturnGap))) / (1.4826 * outcomeMad);
  return { dimension, standardizedMainEffect, material: standardizedMainEffect >= 0.20, levels: medians };
}).sort((left, right) => right.standardizedMainEffect - left.standardizedMainEffect || left.dimension.localeCompare(right.dimension));
const selectedDimensions = effects.filter((row) => row.material).slice(0, 4).map((row) => row.dimension);
const expected = ['breadth', 'perNameCap', 'rebalanceBand', 'scoreFamily'];
if (JSON.stringify([...selectedDimensions].sort()) !== JSON.stringify([...expected].sort())) throw new Error(`STAGE12_LOCAL_DIMENSIONS_UNEXPECTED:${selectedDimensions.join(',')}`);

const families = ['income_quality_rank', 'defensive_income_rank', 'balanced_rank_ensemble'] as const;
const breadths = [15, 20, 25, 30] as const;
const perNameCaps = [0.04, 0.05, 0.06, 0.08] as const;
const bands = [0, 0.01, 0.02, 0.03] as const;
const trials: Array<{ ordinal: number; identity: string; parameters: Stage12Parameters }> = [];
for (const scoreFamily of families) for (const breadth of breadths) for (const perNameCap of perNameCaps) for (const rebalanceBand of bands) {
  const parameters: Stage12Parameters = { scoreFamily, breadth, perNameCap, industryCap: 0.30, targetEquityExposure: 0.95, rebalanceBand, minimumEvidenceQuality: 0.90, inverseVolatilityBlend: 0 };
  trials.push({ ordinal: trials.length, identity: stage12ParameterIdentity(parameters), parameters });
}
if (trials.length !== 192 || new Set(trials.map((row) => row.identity)).size !== 192) throw new Error('STAGE12_LOCAL_DENOMINATOR_INVALID');
const canonicalIdentities = trials.map((row) => row.identity).sort().join('\n');
const payload = { schemaVersion: 'dlv3.stage12-local-denominator.v1', frozenBeforeLocalValues: true, contractSha256: '781cbf796ff1fd33071f6f81eb7dbf339971b361a9ab4a1c467fb7b866064190', broadInput: { path: stablePath(broadPath), sha256: createHash('sha256').update(bytes).digest('hex'), expectedTrials: 768 }, importanceMethod: 'robust standardized main effect = range of level median 5bps return gaps / (1.4826 * MAD); feasible broad trials only', effects, selectedDimensions, fixedDimensions: { industryCap: 0.30, targetEquityExposure: 0.95, minimumEvidenceQuality: 0.90, inverseVolatilityBlend: 0 }, expectedTrials: trials.length, identitySetSha256: createHash('sha256').update(canonicalIdentities).digest('hex'), trials };
writeFileSync(outputPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify({ trials: trials.length, selectedDimensions, identitySetSha256: payload.identitySetSha256 })}\n`);
