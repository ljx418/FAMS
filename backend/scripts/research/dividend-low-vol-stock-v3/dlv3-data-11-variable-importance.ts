#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

type Parameters = Record<string, number | string>;
type Result = {
  ordinal: number; identity: string; parameters: Parameters;
  training: { totalReturn: number; sharpe: number | null; maxDrawdown: number; averageCashWeight: number; annualizedTurnover: number };
  folds: Array<{ totalReturnGap: number; sharpeGap: number | null }>;
  startDateSensitivity: { annualizedReturnIqr: number };
};
type Payload = { benchmarkB1: { training: { totalReturn: number; maxDrawdown: number } }; results: Result[] };

const argv = process.argv.slice(2);
const at = (name: string): string => { const index = argv.indexOf(`--${name}`); if (index < 0 || !argv[index + 1]) throw new Error(`missing --${name}`); return argv[index + 1]!; };
const input = resolve(at('input')); const output = resolve(at('output')); const expectedSha256 = at('expected-sha256');
const bytes = readFileSync(input); const sha = createHash('sha256').update(bytes).digest('hex');
if (sha !== expectedSha256) throw new Error(`STAGE11_BROAD_RESULT_HASH_MISMATCH:${sha}`);
const payload = JSON.parse(bytes.toString('utf8')) as Payload;
if (payload.results.length !== 2048) throw new Error(`STAGE11_BROAD_RESULT_DENOMINATOR_MISMATCH:${payload.results.length}`);

const quantile = (values: number[], p: number): number => {
  const sorted = [...values].sort((a, b) => a - b); const atPosition = (sorted.length - 1) * p;
  const low = Math.floor(atPosition); const high = Math.ceil(atPosition);
  return sorted[low]! + (sorted[high]! - sorted[low]!) * (atPosition - low);
};
const median = (values: number[]): number => quantile(values, 0.5);
const dimensions = [
  { id: 'arm', low: 0, high: 2, value: (p: Parameters) => ({ R0: 0, R1: 1, R2: 2 }[String(p['arm'])] ?? -1) },
  { id: 'ttmDividendYieldPct', low: 1.5, high: 6, value: (p: Parameters) => Number(p['ttmDividendYieldPct']) },
  { id: 'average3yDividendYieldPct', low: 1, high: 5, value: (p: Parameters) => Number(p['average3yDividendYieldPct']) },
  { id: 'perNameTargetWeight', low: 0.03, high: 0.1, value: (p: Parameters) => Number(p['perNameTargetWeight']) },
  { id: 'maxSelectedCount', low: 10, high: 30, value: (p: Parameters) => Number(p['maxSelectedCount']) },
  { id: 'maxIndustryTargetWeight', low: 0.15, high: 0.4, value: (p: Parameters) => Number(p['maxIndustryTargetWeight']) },
  { id: 'coreWeight', low: 0.5, high: 1, value: (p: Parameters) => Number(p['coreWeight']) },
  { id: 'satelliteBuyThreshold', low: 0, high: 0.2, value: (p: Parameters) => Number(p['satelliteBuyThreshold']) },
  { id: 'satelliteSellThreshold', low: 0.45, high: 0.75, value: (p: Parameters) => Number(p['satelliteSellThreshold']) },
] as const;
const derived = payload.results.map((row) => {
  const worstFoldTotalReturnGap = Math.min(...row.folds.map((fold) => fold.totalReturnGap));
  const medianFoldSharpeGap = median(row.folds.map((fold) => fold.sharpeGap ?? -1_000_000));
  const fullTrainingReturnGap = row.training.totalReturn - payload.benchmarkB1.training.totalReturn;
  const feasible = row.training.averageCashWeight <= 0.6 && row.training.annualizedTurnover <= 4
    && row.training.maxDrawdown <= payload.benchmarkB1.training.maxDrawdown + 0.02;
  return { ...row, feasible, worstFoldTotalReturnGap, medianFoldSharpeGap, fullTrainingReturnGap };
});
const ranked = [...derived].sort((left, right) => Number(right.feasible) - Number(left.feasible)
  || right.worstFoldTotalReturnGap - left.worstFoldTotalReturnGap
  || right.medianFoldSharpeGap - left.medianFoldSharpeGap
  || left.startDateSensitivity.annualizedReturnIqr - right.startDateSensitivity.annualizedReturnIqr
  || right.fullTrainingReturnGap - left.fullTrainingReturnGap
  || left.training.annualizedTurnover - right.training.annualizedTurnover
  || left.identity.localeCompare(right.identity));
const rankScore = new Map(ranked.map((row, index) => [row.identity, 1 - index / (ranked.length - 1)]));
const normalized = derived.map((row) => dimensions.map((dimension) => (dimension.value(row.parameters) - dimension.low) / (dimension.high - dimension.low)));
const outcomes = derived.map((row) => rankScore.get(row.identity)!);
const featurePairs: Array<[number, number]> = [];
for (let left = 0; left < dimensions.length; left += 1) for (let right = left + 1; right < dimensions.length; right += 1) featurePairs.push([left, right]);
const features = (values: number[]): number[] => [1, ...values, ...featurePairs.map(([left, right]) => values[left]! * values[right]!)];

function solve(matrix: number[][], vector: number[]): number[] {
  const size = vector.length; const augmented = matrix.map((row, index) => [...row, vector[index]!]);
  for (let column = 0; column < size; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < size; row += 1) if (Math.abs(augmented[row]![column]!) > Math.abs(augmented[pivot]![column]!)) pivot = row;
    [augmented[column], augmented[pivot]] = [augmented[pivot]!, augmented[column]!];
    const divisor = augmented[column]![column]!;
    if (Math.abs(divisor) < 1e-12) continue;
    for (let cell = column; cell <= size; cell += 1) augmented[column]![cell] /= divisor;
    for (let row = 0; row < size; row += 1) {
      if (row === column) continue; const factor = augmented[row]![column]!;
      for (let cell = column; cell <= size; cell += 1) augmented[row]![cell] -= factor * augmented[column]![cell]!;
    }
  }
  return augmented.map((row) => row[size] ?? 0);
}
function fit(indices: number[]): number[] {
  const width = features(normalized[0]!).length;
  const matrix = Array.from({ length: width }, () => Array<number>(width).fill(0)); const vector = Array<number>(width).fill(0);
  for (const index of indices) {
    const x = features(normalized[index]!); const y = outcomes[index]!;
    for (let i = 0; i < width; i += 1) { vector[i] += x[i]! * y; for (let j = 0; j < width; j += 1) matrix[i]![j] += x[i]! * x[j]!; }
  }
  for (let index = 1; index < width; index += 1) matrix[index]![index] += 1e-3;
  return solve(matrix, vector);
}
const predict = (coefficients: number[], values: number[]): number => features(values).reduce((sum, value, index) => sum + value * coefficients[index]!, 0);
const foldOf = (identity: string): number => parseInt(createHash('sha256').update(identity).digest('hex').slice(0, 8), 16) % 5;
const foldAssignments = derived.map((row) => foldOf(row.identity));
const dimensionLosses = Array<number>(dimensions.length).fill(0); let baselineSquaredError = 0; let heldOutCount = 0;
const interactionCoefficients = Array<number>(featurePairs.length).fill(0);
for (let fold = 0; fold < 5; fold += 1) {
  const train = derived.map((_, index) => index).filter((index) => foldAssignments[index] !== fold);
  const test = derived.map((_, index) => index).filter((index) => foldAssignments[index] === fold);
  const coefficients = fit(train); heldOutCount += test.length;
  for (let pair = 0; pair < featurePairs.length; pair += 1) interactionCoefficients[pair] += coefficients[1 + dimensions.length + pair]! / 5;
  for (let position = 0; position < test.length; position += 1) {
    const index = test[position]!; const observed = outcomes[index]!; const baseline = predict(coefficients, normalized[index]!);
    baselineSquaredError += (observed - baseline) ** 2;
    for (let dimension = 0; dimension < dimensions.length; dimension += 1) {
      const donor = test[(position + 37 * (dimension + 1) + 11 * (fold + 1)) % test.length]!;
      const permuted = [...normalized[index]!]; permuted[dimension] = normalized[donor]![dimension]!;
      dimensionLosses[dimension] += (observed - predict(coefficients, permuted)) ** 2;
    }
  }
}
const baselineMse = baselineSquaredError / heldOutCount;
const positiveLoss = dimensionLosses.map((sum) => Math.max(0, sum / heldOutCount - baselineMse));
const lossTotal = positiveLoss.reduce((sum, value) => sum + value, 0);
const outcomeIqrScale = Math.max((quantile(outcomes, 0.75) - quantile(outcomes, 0.25)) / 1.349, 1e-12);
const importance = dimensions.map((dimension, index) => {
  const groups = new Map<string, number[]>();
  for (let row = 0; row < derived.length; row += 1) {
    const raw = dimension.id === 'arm' ? String(derived[row]!.parameters['arm']) : String(dimension.value(derived[row]!.parameters));
    groups.set(raw, [...(groups.get(raw) ?? []), outcomes[row]!]);
  }
  const levels = [...groups].map(([value, values]) => ({ value, count: values.length, medianObjectiveRankScore: median(values), meanObjectiveRankScore: values.reduce((sum, item) => sum + item, 0) / values.length }))
    .sort((left, right) => left.value.localeCompare(right.value, undefined, { numeric: true }));
  const medians = levels.map((level) => level.medianObjectiveRankScore);
  const robustStandardizedMainEffect = (Math.max(...medians) - Math.min(...medians)) / outcomeIqrScale;
  const permutationImportance = lossTotal === 0 ? 0 : positiveLoss[index]! / lossTotal;
  return { dimension: dimension.id, permutationImportance, robustStandardizedMainEffect, material: permutationImportance >= 0.05 || robustStandardizedMainEffect >= 0.20, levels };
});
const selectedDimensions = importance.filter((item) => item.material)
  .sort((left, right) => Math.max(right.permutationImportance, Math.min(1, right.robustStandardizedMainEffect)) - Math.max(left.permutationImportance, Math.min(1, left.robustStandardizedMainEffect)) || left.dimension.localeCompare(right.dimension))
  .slice(0, 4).map((item) => item.dimension);
if (selectedDimensions.length === 0) throw new Error('STAGE11_NO_MATERIAL_DIMENSION');
const interactions = featurePairs.map(([left, right], index) => ({ left: dimensions[left]!.id, right: dimensions[right]!.id, standardizedCoefficient: interactionCoefficients[index]!, absoluteCoefficient: Math.abs(interactionCoefficients[index]!) }))
  .sort((a, b) => b.absoluteCoefficient - a.absoluteCoefficient || `${a.left}|${a.right}`.localeCompare(`${b.left}|${b.right}`));
const best = ranked[0]!;
const report = {
  schemaVersion: 'dlv3.stage11-variable-importance.v1', source: { sha256: sha, trials: derived.length },
  objective: { type: 'normalized_lexicographic_rank', criteria: ['feasible', 'worstFoldTotalReturnGap', 'medianFoldSharpeGap', 'startDateAnnualizedReturnIqr', 'fullTrainingReturnGap', 'annualizedTurnover', 'identity'], rollingFoldCount: 4, startDateDenominator: 18 },
  surrogate: { model: 'ridge_main_plus_pairwise_interactions', folds: 5, split: 'sha256(identity)%5', ridge: 1e-3, baselineMse, heldOutCount },
  feasibleTrials: derived.filter((row) => row.feasible).length,
  importance: importance.sort((a, b) => b.permutationImportance - a.permutationImportance || b.robustStandardizedMainEffect - a.robustStandardizedMainEffect),
  interactions: interactions.slice(0, 20), selectedDimensions,
  broadAnchor: { identity: best.identity, parameters: best.parameters, feasible: best.feasible, metrics: { worstFoldTotalReturnGap: best.worstFoldTotalReturnGap, medianFoldSharpeGap: best.medianFoldSharpeGap, startDateAnnualizedReturnIqr: best.startDateSensitivity.annualizedReturnIqr, fullTrainingReturnGap: best.fullTrainingReturnGap, annualizedTurnover: best.training.annualizedTurnover, averageCashWeight: best.training.averageCashWeight, maxDrawdown: best.training.maxDrawdown } },
  validationMetricsUsed: 0, exposedDiagnosticMetricsUsed: 0,
};
writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify({ status: 'completed', feasibleTrials: report.feasibleTrials, selectedDimensions, anchor: best.identity, output, sha256: createHash('sha256').update(readFileSync(output)).digest('hex') })}\n`);
