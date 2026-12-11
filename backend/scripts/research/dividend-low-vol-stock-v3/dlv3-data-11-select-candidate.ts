#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/studies/contracts.js';
import type { Stage11TrialIdentity } from '../../../src/research/dividend-low-vol-stock-v3/training/search-space.js';

type Result = {
  ordinal: number; identity: string; parameters: Stage11TrialIdentity['parameters'];
  training: { totalReturn: number; sharpe: number | null; maxDrawdown: number; averageCashWeight: number; annualizedTurnover: number; ledgerHash: string };
  folds: Array<{ totalReturnGap: number; sharpeGap: number | null }>;
  startDateSensitivity: { annualizedReturnIqr: number; worstExcessAnnualizedReturn: number };
};
type Search = { benchmarkB1: { training: { totalReturn: number; sharpe: number | null; maxDrawdown: number } }; results: Result[] };
const argv = process.argv.slice(2); const at = (name: string): string => { const index = argv.indexOf(`--${name}`); if (index < 0 || !argv[index + 1]) throw new Error(`missing --${name}`); return argv[index + 1]!; };
const broadPath = resolve(at('broad')); const localPath = resolve(at('local')); const receiptPath = resolve(at('receipt')); const denominatorPath = resolve(at('candidate-denominator'));
const expectedBroad = at('broad-sha256'); const expectedLocal = at('local-sha256');
const sha = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex');
const broadBytes = readFileSync(broadPath); const localBytes = readFileSync(localPath);
if (sha(broadBytes) !== expectedBroad || sha(localBytes) !== expectedLocal) throw new Error('STAGE11_SELECTION_SOURCE_HASH_MISMATCH');
const broad = JSON.parse(broadBytes.toString('utf8')) as Search; const local = JSON.parse(localBytes.toString('utf8')) as Search;
if (broad.results.length !== 2048 || local.results.length !== 351 || canonicalJson(broad.benchmarkB1) !== canonicalJson(local.benchmarkB1)) throw new Error('STAGE11_SELECTION_DENOMINATOR_MISMATCH');
const byIdentity = new Map<string, Result>();
for (const result of [...broad.results, ...local.results]) {
  const prior = byIdentity.get(result.identity);
  if (prior && canonicalJson({ parameters: prior.parameters, training: prior.training, folds: prior.folds, startDateSensitivity: prior.startDateSensitivity }) !== canonicalJson({ parameters: result.parameters, training: result.training, folds: result.folds, startDateSensitivity: result.startDateSensitivity })) throw new Error(`STAGE11_DUPLICATE_RESULT_DRIFT:${result.identity}`);
  byIdentity.set(result.identity, result);
}
const median = (values: number[]): number => { const sorted = [...values].sort((a, b) => a - b); const middle = sorted.length / 2; return sorted.length % 2 ? sorted[Math.floor(middle)]! : (sorted[middle - 1]! + sorted[middle]!) / 2; };
const ranked = [...byIdentity.values()].map((result) => {
  const feasible = result.training.averageCashWeight <= 0.6 && result.training.annualizedTurnover <= 4 && result.training.maxDrawdown <= broad.benchmarkB1.training.maxDrawdown + 0.02;
  return { result, feasible, worstFoldTotalReturnGap: Math.min(...result.folds.map((fold) => fold.totalReturnGap)), medianFoldSharpeGap: median(result.folds.map((fold) => fold.sharpeGap ?? -1_000_000)), fullTrainingReturnGap: result.training.totalReturn - broad.benchmarkB1.training.totalReturn };
}).sort((left, right) => Number(right.feasible) - Number(left.feasible)
  || right.worstFoldTotalReturnGap - left.worstFoldTotalReturnGap
  || right.medianFoldSharpeGap - left.medianFoldSharpeGap
  || left.result.startDateSensitivity.annualizedReturnIqr - right.result.startDateSensitivity.annualizedReturnIqr
  || right.fullTrainingReturnGap - left.fullTrainingReturnGap
  || left.result.training.annualizedTurnover - right.result.training.annualizedTurnover
  || left.result.identity.localeCompare(right.result.identity));
const selected = ranked[0]!;
if (!selected.feasible) throw new Error('STAGE11_NO_FEASIBLE_TRAINING_CANDIDATE');
const receipt = {
  schemaVersion: 'dlv3.stage11-training-selection-receipt.v1', status: 'CANDIDATE_FROZEN_BEFORE_VALIDATION',
  source: { broadSha256: expectedBroad, broadTrials: broad.results.length, localSha256: expectedLocal, localTrials: local.results.length, uniqueTrials: byIdentity.size },
  selectionRule: ['feasible', 'worstFoldTotalReturnGap desc', 'medianFoldSharpeGap desc', 'startDateAnnualizedReturnIqr asc', 'fullTrainingReturnGap desc', 'annualizedTurnover asc', 'identity asc'],
  selected: { identity: selected.result.identity, parameters: selected.result.parameters, feasible: selected.feasible, metrics: { worstFoldTotalReturnGap: selected.worstFoldTotalReturnGap, medianFoldSharpeGap: selected.medianFoldSharpeGap, startDateAnnualizedReturnIqr: selected.result.startDateSensitivity.annualizedReturnIqr, worstStartDateExcessAnnualizedReturn: selected.result.startDateSensitivity.worstExcessAnnualizedReturn, fullTrainingReturn: selected.result.training.totalReturn, fullTrainingReturnGap: selected.fullTrainingReturnGap, sharpe: selected.result.training.sharpe, maxDrawdown: selected.result.training.maxDrawdown, averageCashWeight: selected.result.training.averageCashWeight, annualizedTurnover: selected.result.training.annualizedTurnover, ledgerHash: selected.result.training.ledgerHash } },
  benchmarkB1: broad.benchmarkB1.training,
  validationMetricsOpened: 0,
  exposedDiagnosticMetricsOpened: 0,
};
writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
const candidateDenominator = { schemaVersion: 'dlv3.stage11-local-search-denominator.v1', purpose: 'locked_validation_single_frozen_candidate', expectedTrials: 1, identitySetSha256: sha(canonicalJson([selected.result.identity])), selectionReceiptSha256: sha(readFileSync(receiptPath)), trials: [{ ordinal: 1, identity: selected.result.identity, parameters: selected.result.parameters }] };
writeFileSync(denominatorPath, `${JSON.stringify(candidateDenominator, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify({ status: receipt.status, selected: selected.result.identity, receiptSha256: sha(readFileSync(receiptPath)), candidateDenominatorSha256: sha(readFileSync(denominatorPath)) })}\n`);
