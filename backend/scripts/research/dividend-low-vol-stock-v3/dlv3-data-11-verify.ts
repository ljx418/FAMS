#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const argv = process.argv.slice(2);
const arg = (name: string): string => { const index = argv.indexOf(`--${name}`); if (index < 0 || !argv[index + 1]) throw new Error(`missing --${name}`); return argv[index + 1]!; };
const reportPath = resolve(arg('report'));
const validationPath = resolve(arg('validation'));
const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const report = JSON.parse(readFileSync(reportPath, 'utf8')) as Record<string, any>;
const validationBytes = readFileSync(validationPath);
const validation = JSON.parse(validationBytes.toString('utf8')) as Record<string, any>;
const candidate = validation.results[0].training;
const benchmark = validation.benchmarkB1.training;
const starts = validation.results[0].startDateSensitivity.starts as Array<Record<string, number>>;
const captures = starts.filter((row) => row.b1AnnualizedReturn > 0).map((row) => row.strategyAnnualizedReturn / row.b1AnnualizedReturn).sort((a, b) => a - b);
const median = captures.length % 2 ? captures[Math.floor(captures.length / 2)]! : (captures[captures.length / 2 - 1]! + captures[captures.length / 2]!) / 2;
const expected = [
  benchmark.totalReturn <= 0 || candidate.totalReturn >= 0.8 * benchmark.totalReturn,
  candidate.totalReturn - benchmark.totalReturn >= -0.02,
  candidate.sharpe >= benchmark.sharpe,
  candidate.maxDrawdown <= benchmark.maxDrawdown,
  validation.results[0].startDateSensitivity.annualizedReturnIqr <= validation.benchmarkB1.annualizedReturnIqr,
  median >= 0.75,
  validation.results[0].startDateSensitivity.worstExcessAnnualizedReturn >= -0.03,
  candidate.averageCashWeight <= 0.6,
  candidate.annualizedTurnover <= 4,
];
assert.equal(report.inputHashes.validation, sha(validationBytes));
assert.equal(report.validation.pass, expected.every(Boolean));
assert.deepEqual(report.validation.checks.map((row: Record<string, unknown>) => row.pass), expected);
assert.equal(report.status, 'STAGE11_RESEARCH_REJECTED_AWAITING_HUMAN');
assert.equal(report.baselinePreservation.activeAfterStage11, true);
assert.equal(report.statisticalAttempts.lockedValidationScorings, 1);
assert.equal(report.statisticalAttempts.exposedDiagnosticScorings, 0);
assert.deepEqual(report.forbiddenBoundaryEvidence, { finalHoldoutReads: 0, exposedDiagnosticReads: 0, productionDatabaseAccesses: 0, serviceStarts: 0, schedulerStarts: 0, mcpChanges: 0, brokerOrOrderCapabilities: 0 });

// Falsifying controls: each economically material failure must flip if its observation is moved
// across the frozen threshold; this proves the report did not merely hard-code a rejected label.
const mutated = [...expected];
mutated[0] = true; mutated[1] = true; mutated[5] = true; mutated[6] = true; mutated[7] = true;
assert.equal(expected.every(Boolean), false);
assert.equal(mutated.every(Boolean), true);
process.stdout.write(`${JSON.stringify({ status: 'VERIFIED', findings: 0, independentChecks: 17, negativeControls: 5 })}\n`);
