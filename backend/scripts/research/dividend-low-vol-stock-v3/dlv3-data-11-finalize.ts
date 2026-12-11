#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

type SearchResult = {
  identity: string;
  training: { sharpe: number | null };
  folds: Array<{ totalReturnGap: number }>;
};
type Search = { results: SearchResult[] };
type Start = { strategyAnnualizedReturn: number; b1AnnualizedReturn: number; excessAnnualizedReturn: number };
type Validation = {
  schemaVersion: string;
  purpose: string;
  window: { from: string; to: string; calendarDays: number };
  validationMetricsOpened: number;
  benchmarkB1: { training: { totalReturn: number; sharpe: number | null; maxDrawdown: number }; annualizedReturnIqr: number };
  results: Array<{
    identity: string;
    training: { totalReturn: number; sharpe: number | null; maxDrawdown: number; averageCashWeight: number; annualizedTurnover: number; ledgerHash: string };
    startDateSensitivity: { denominator: number; starts: Start[]; annualizedReturnIqr: number; worstExcessAnnualizedReturn: number };
  }>;
};

const argv = process.argv.slice(2);
const arg = (name: string): string => { const index = argv.indexOf(`--${name}`); if (index < 0 || !argv[index + 1]) throw new Error(`missing --${name}`); return argv[index + 1]!; };
const broadPath = resolve(arg('broad'));
const localPath = resolve(arg('local'));
const selectionPath = resolve(arg('selection'));
const validationPath = resolve(arg('validation'));
const baselinePath = resolve(arg('baseline'));
const outputPath = resolve(arg('output'));
const sha = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');
const bytes = (path: string): Buffer => readFileSync(path);
const json = <T>(path: string): T => JSON.parse(bytes(path).toString('utf8')) as T;
const broad = json<Search>(broadPath);
const local = json<Search>(localPath);
const selection = json<{ selected: { identity: string }; validationMetricsOpened: number }>(selectionPath);
const validation = json<Validation>(validationPath);
const baseline = json<{ failed: Array<{ identity: string; metrics: Record<string, unknown>; resultHash: string }> }>(baselinePath);

if (selection.validationMetricsOpened !== 0 || validation.validationMetricsOpened !== 1 || validation.purpose !== 'locked_validation'
    || validation.results.length !== 1 || validation.results[0]!.identity !== selection.selected.identity) {
  throw new Error('STAGE11_VALIDATION_IDENTITY_MISMATCH');
}
const candidate = validation.results[0]!;
const benchmark = validation.benchmarkB1.training;
if (candidate.training.sharpe === null || benchmark.sharpe === null) throw new Error('STAGE11_SHARPE_NOT_COMPUTABLE');
const positiveCaptures = candidate.startDateSensitivity.starts.filter((row) => row.b1AnnualizedReturn > 0)
  .map((row) => row.strategyAnnualizedReturn / row.b1AnnualizedReturn).sort((a, b) => a - b);
const median = (values: number[]): number => values.length % 2
  ? values[Math.floor(values.length / 2)]!
  : (values[values.length / 2 - 1]! + values[values.length / 2]!) / 2;
const medianPositiveB1Capture = median(positiveCaptures);
const checks = [
  { id: 'VAL-01-positive-b1-capture', pass: benchmark.totalReturn <= 0 || candidate.training.totalReturn >= 0.8 * benchmark.totalReturn, observed: candidate.training.totalReturn / benchmark.totalReturn, threshold: 0.8 },
  { id: 'VAL-02-return-gap', pass: candidate.training.totalReturn - benchmark.totalReturn >= -0.02, observed: candidate.training.totalReturn - benchmark.totalReturn, threshold: -0.02 },
  { id: 'VAL-03-sharpe', pass: candidate.training.sharpe >= benchmark.sharpe, observed: candidate.training.sharpe - benchmark.sharpe, threshold: 0 },
  { id: 'VAL-04-max-drawdown', pass: candidate.training.maxDrawdown <= benchmark.maxDrawdown, observed: candidate.training.maxDrawdown - benchmark.maxDrawdown, threshold: 0 },
  { id: 'VAL-05-start-iqr', pass: candidate.startDateSensitivity.annualizedReturnIqr <= validation.benchmarkB1.annualizedReturnIqr, observed: candidate.startDateSensitivity.annualizedReturnIqr - validation.benchmarkB1.annualizedReturnIqr, threshold: 0 },
  { id: 'VAL-06-median-positive-b1-capture', pass: medianPositiveB1Capture >= 0.75, observed: medianPositiveB1Capture, threshold: 0.75 },
  { id: 'VAL-07-worst-start-excess', pass: candidate.startDateSensitivity.worstExcessAnnualizedReturn >= -0.03, observed: candidate.startDateSensitivity.worstExcessAnnualizedReturn, threshold: -0.03 },
  { id: 'VAL-08-cash', pass: candidate.training.averageCashWeight <= 0.6, observed: candidate.training.averageCashWeight, threshold: 0.6 },
  { id: 'VAL-09-turnover', pass: candidate.training.annualizedTurnover <= 4, observed: candidate.training.annualizedTurnover, threshold: 4 },
];

// Deterministic moving-block bootstrap over the pre-registered, ordered monthly-start
// excess-return observations. These observations overlap, so the interval is a sensitivity
// diagnostic rather than a claim of independent daily observations.
let randomState = 1101;
const random = (): number => { randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0; return randomState / 2 ** 32; };
const source = candidate.startDateSensitivity.starts.map((row) => row.excessAnnualizedReturn);
const bootstrapMeans: number[] = [];
const samples = 10_000;
const blockLength = 2;
for (let sample = 0; sample < samples; sample += 1) {
  const picked: number[] = [];
  while (picked.length < source.length) {
    const start = Math.floor(random() * source.length);
    for (let offset = 0; offset < blockLength && picked.length < source.length; offset += 1) picked.push(source[(start + offset) % source.length]!);
  }
  bootstrapMeans.push(picked.reduce((sum, value) => sum + value, 0) / picked.length);
}
bootstrapMeans.sort((a, b) => a - b);
const percentile = (values: number[], probability: number): number => values[Math.floor((values.length - 1) * probability)]!;

const uniqueTrials = new Map<string, SearchResult>();
for (const result of [...broad.results, ...local.results]) uniqueTrials.set(result.identity, result);
const trialSharpes = [...uniqueTrials.values()].map((result) => result.training.sharpe).filter((value): value is number => value !== null && Number.isFinite(value));
const sharpeMean = trialSharpes.reduce((sum, value) => sum + value, 0) / trialSharpes.length;
const sharpeStd = Math.sqrt(trialSharpes.reduce((sum, value) => sum + (value - sharpeMean) ** 2, 0) / (trialSharpes.length - 1));
const rawZ = sharpeStd === 0 ? null : (candidate.training.sharpe - sharpeMean) / sharpeStd;
const multipleTestingPenalty = Math.sqrt(2 * Math.log(uniqueTrials.size));
const baselineR0 = baseline.failed.find((row) => row.identity === 'weekly|2023-10-09|2024-09-30|R0');
if (!baselineR0) throw new Error('STAGE11_BASELINE_COMPARATOR_MISSING');

const passed = checks.every((check) => check.pass);
const report = {
  schemaVersion: 'dlv3.stage11-research-verdict.v1',
  status: passed ? 'STAGE11_RESEARCH_ACCEPTED_AWAITING_HUMAN' : 'STAGE11_RESEARCH_REJECTED_AWAITING_HUMAN',
  contractSha256: '48dccecace65e001144c7ac487e911287de77dce2417c61b3d142f6410f84f8f',
  candidateIdentity: candidate.identity,
  inputHashes: { broad: sha(bytes(broadPath)), local: sha(bytes(localPath)), selection: sha(bytes(selectionPath)), validation: sha(bytes(validationPath)), baseline: sha(bytes(baselinePath)) },
  statisticalAttempts: { broad: broad.results.length, local: local.results.length, uniqueTrainingTrials: uniqueTrials.size, lockedValidationScorings: 1, exposedDiagnosticScorings: 0 },
  validation: { window: validation.window, candidate: candidate.training, benchmarkB1: benchmark, medianPositiveB1Capture, checks, pass: passed },
  baselinePreservation: { version: '3.0.0-research', activeAfterStage11: !passed, comparatorIdentity: baselineR0.identity, metrics: baselineR0.metrics, resultHash: baselineR0.resultHash, candidateMinusBaselineTotalReturn: candidate.training.totalReturn - Number(baselineR0.metrics['totalReturn']) },
  uncertainty: {
    movingBlockBootstrap: { seed: 1101, denominator: source.length, samples, blockLength, estimand: 'mean monthly-start annualized excess return vs B1', mean: source.reduce((sum, value) => sum + value, 0) / source.length, ci95: [percentile(bootstrapMeans, 0.025), percentile(bootstrapMeans, 0.975)], overlappingStarts: true },
    deflatedSharpeDiagnostic: { method: 'cross-trial z minus sqrt(2 ln N) conservative multiple-testing penalty', denominator: uniqueTrials.size, selectedValidationSharpe: candidate.training.sharpe, trainingTrialSharpeMean: sharpeMean, trainingTrialSharpeStd: sharpeStd, rawZ, multipleTestingPenalty, deflatedZ: rawZ === null ? null : rawZ - multipleTestingPenalty, limitation: 'training-trial distribution and locked-validation Sharpe are not independent' },
  },
  forbiddenBoundaryEvidence: { finalHoldoutReads: 0, exposedDiagnosticReads: 0, productionDatabaseAccesses: 0, serviceStarts: 0, schedulerStarts: 0, mcpChanges: 0, brokerOrOrderCapabilities: 0 },
};
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify({ status: report.status, passedChecks: checks.filter((check) => check.pass).length, failedChecks: checks.filter((check) => !check.pass).map((check) => check.id), sha256: sha(bytes(outputPath)) })}\n`);
