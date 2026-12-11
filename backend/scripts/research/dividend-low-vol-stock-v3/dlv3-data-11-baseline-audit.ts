#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const argv = process.argv.slice(2);
const arg = (name: string): string => {
  const index = argv.indexOf(`--${name}`);
  if (index < 0 || !argv[index + 1]) throw new Error(`missing --${name}`);
  return argv[index + 1]!;
};
const input = resolve(arg('input'));
const output = resolve(arg('output'));
const EXPECTED_INPUT_SHA256 = '5e7ae69472c45794ca7566e9a7934b998c04e5585274354f194a8d6fc3ee8cea';
const bytes = readFileSync(input);
const observed = createHash('sha256').update(bytes).digest('hex');
if (observed !== EXPECTED_INPUT_SHA256) throw new Error(`STAGE11_INPUT_IDENTITY_MISMATCH: ${observed}`);

type Row = {
  identity: string;
  arm: 'R0' | 'R1' | 'R2';
  parameters: Record<string, number | string>;
  selectedIdentityCount: number;
  result: { metrics: { totalReturn: number; sharpe: number; maxDrawdown: number }; averageCashWeight: number; turnover: { oneWayTurnover: number } };
};
const payload = JSON.parse(bytes.toString('utf8')) as { results: Row[] };
if (payload.results.length !== 99) throw new Error(`STAGE11_BASELINE_DENOMINATOR_MISMATCH: ${payload.results.length}`);

const mean = (values: number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length;
const dimensions = ['ttmDividendYieldPct', 'average3yDividendYieldPct', 'corePct', 'satelliteSell'] as const;
const effects = dimensions.map((dimension) => {
  const values = [...new Set(payload.results.map((row) => row.parameters[dimension]).filter((value): value is number => typeof value === 'number'))].sort((a, b) => a - b);
  const levels = values.map((value) => {
    const rows = payload.results.filter((row) => row.parameters[dimension] === value);
    return {
      value,
      count: rows.length,
      meanTotalReturn: mean(rows.map((row) => row.result.metrics.totalReturn)),
      meanSharpe: mean(rows.map((row) => row.result.metrics.sharpe)),
      meanCashWeight: mean(rows.map((row) => row.result.averageCashWeight)),
    };
  });
  return {
    dimension,
    levels,
    totalReturnRange: Math.max(...levels.map((level) => level.meanTotalReturn)) - Math.min(...levels.map((level) => level.meanTotalReturn)),
    cashWeightRange: Math.max(...levels.map((level) => level.meanCashWeight)) - Math.min(...levels.map((level) => level.meanCashWeight)),
  };
}).sort((left, right) => right.totalReturnRange - left.totalReturnRange);

const byArm = (['R0', 'R1', 'R2'] as const).map((arm) => {
  const rows = payload.results.filter((row) => row.arm === arm);
  const sorted = [...rows].sort((left, right) => right.result.metrics.totalReturn - left.result.metrics.totalReturn || left.identity.localeCompare(right.identity));
  return {
    arm,
    count: rows.length,
    best: sorted.slice(0, 5).map((row) => ({
      identity: row.identity,
      parameters: row.parameters,
      totalReturn: row.result.metrics.totalReturn,
      sharpe: row.result.metrics.sharpe,
      maxDrawdown: row.result.metrics.maxDrawdown,
      averageCashWeight: row.result.averageCashWeight,
      oneWayTurnover: row.result.turnover.oneWayTurnover,
      selectedIdentityCount: row.selectedIdentityCount,
    })),
  };
});

const report = {
  schemaVersion: 'dlv3.stage11-baseline-neighborhood-audit.v1',
  classification: 'pre_search_diagnostic',
  source: { path: input, sha256: observed, expectedCells: 99, observedCells: payload.results.length },
  effects,
  byArm,
  findings: [
    {
      code: 'STAGE11_BASELINE_CASH_DEPLOYMENT_BINDING',
      evidence: {
        minimumAverageCashWeight: Math.min(...payload.results.map((row) => row.result.averageCashWeight)),
        meanAverageCashWeight: mean(payload.results.map((row) => row.result.averageCashWeight)),
      },
      interpretation: 'the accepted 99-cell neighborhood leaves more than ninety percent cash and does not search allocation capacity',
    },
    {
      code: 'STAGE11_TTM_NEIGHBORHOOD_ZERO_MAIN_EFFECT',
      evidence: effects.find((effect) => effect.dimension === 'ttmDividendYieldPct'),
      interpretation: 'the old 3.5/4.0/4.5 neighborhood cannot identify the TTM threshold as a material variable',
    },
  ],
  conclusion: 'expand the search to allocation and deployment dimensions before local optimization',
};
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify({ status: 'pass', output, cells: payload.results.length, effects: effects.map((item) => ({ dimension: item.dimension, totalReturnRange: item.totalReturnRange })) })}\n`);
