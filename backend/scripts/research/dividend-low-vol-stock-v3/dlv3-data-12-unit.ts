#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { assertStage12Parameters, stage12ParameterIdentity, type Stage12Parameters } from '../../../src/research/dividend-low-vol-stock-v3/structural-alpha/contracts.js';
import { allocateStructuralTargets } from '../../../src/research/dividend-low-vol-stock-v3/structural-alpha/portfolio.js';
import { scoreStructuralCandidates, type StructuralCandidate } from '../../../src/research/dividend-low-vol-stock-v3/structural-alpha/scoring.js';

const argv = process.argv.slice(2); const index = argv.indexOf('--output'); if (index < 0 || !argv[index + 1]) throw new Error('missing --output'); const output = resolve(argv[index + 1]!);
const base: Stage12Parameters = { scoreFamily: 'income_quality_rank', breadth: 15, perNameCap: 0.08, industryCap: 0.30, targetEquityExposure: 0.95, rebalanceBand: 0.01, minimumEvidenceQuality: 0.90, inverseVolatilityBlend: 0 };
const values = (quality: number, payout: number): Record<string, number> => ({ E06: quality, E07: quality, E08: quality, E11: payout, E12: quality, E13: quality, E14: 1 - quality, E15: 1 - quality, E16: quality, E17: quality });
const candidates: StructuralCandidate[] = Array.from({ length: 20 }, (_, offset) => ({ symbol: String(600000 + offset), industryCode: `I${offset % 4}`, values: values(offset + 1, offset === 19 ? 0.5 : 0.1), inverseVolatility: offset + 1 }));
const tests: Array<{ id: string; run: () => boolean }> = [
  { id: 'U12-01-valid-parameters', run: () => { assertStage12Parameters(base); return true; } },
  { id: 'U12-02-invalid-parameter-rejected', run: () => { try { assertStage12Parameters({ ...base, breadth: 10 as 15 }); return false; } catch (error) { return String(error).includes('STAGE12_PARAMETER_OUT_OF_RANGE:breadth'); } } },
  { id: 'U12-03-canonical-identity', run: () => stage12ParameterIdentity(base) === stage12ParameterIdentity({ ...base }) },
  { id: 'U12-04-ranking-deterministic', run: () => JSON.stringify(scoreStructuralCandidates(candidates, 'income_quality_rank').map((row) => row.symbol)) === JSON.stringify(scoreStructuralCandidates([...candidates].reverse(), 'income_quality_rank').map((row) => row.symbol)) },
  { id: 'U12-05-payout-triangle', run: () => scoreStructuralCandidates(candidates, 'income_quality_rank')[0]!.symbol === '600019' },
  { id: 'U12-06-neutral-exemption', run: () => Number.isFinite(scoreStructuralCandidates([{ ...candidates[0]!, neutralFields: ['E13'], values: { ...candidates[0]!.values, E13: null } }], 'income_quality_rank')[0]!.score) },
  { id: 'U12-07-missing-renormalizes', run: () => Number.isFinite(scoreStructuralCandidates([{ ...candidates[0]!, values: { E06: 1, E07: null } }], 'income_quality_rank')[0]!.score) },
  { id: 'U12-08-breadth-cap', run: () => allocateStructuralTargets(scoreStructuralCandidates(candidates, 'income_quality_rank'), base).allocations.length <= 15 },
  { id: 'U12-09-weight-caps', run: () => { const result = allocateStructuralTargets(scoreStructuralCandidates(candidates, 'income_quality_rank'), base); return result.allocations.every((row) => row.weight <= base.perNameCap + 1e-12) && result.allocations.reduce((sum, row) => sum + row.weight, 0) <= base.targetEquityExposure + 1e-12; } },
  { id: 'U12-10-industry-cap', run: () => { const result = allocateStructuralTargets(scoreStructuralCandidates(candidates, 'income_quality_rank'), base); const totals = new Map<string, number>(); for (const row of result.allocations) totals.set(row.industryCode, (totals.get(row.industryCode) ?? 0) + row.weight); return [...totals.values()].every((value) => value <= base.industryCap + 1e-12); } },
  { id: 'U12-11-cash-conservation', run: () => { const result = allocateStructuralTargets(scoreStructuralCandidates(candidates, 'income_quality_rank'), base); return Math.abs(result.allocations.reduce((sum, row) => sum + row.weight, 0) + result.cashWeight - 1) <= 1e-12; } },
  { id: 'U12-12-empty-is-cash', run: () => { const result = allocateStructuralTargets([], base); return result.allocations.length === 0 && result.cashWeight === 1; } },
];
const results = tests.map((test) => { try { return { id: test.id, pass: test.run(), error: null }; } catch (error) { return { id: test.id, pass: false, error: String(error) }; } }); const failed = results.filter((row) => !row.pass); const report = { schemaVersion: 'dlv3.stage12-unit.v1', total: results.length, passed: results.length - failed.length, failed: failed.length, skipped: 0, results }; writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`); process.stdout.write(`${JSON.stringify({ total: report.total, passed: report.passed, failed: report.failed })}\n`); if (failed.length > 0) process.exitCode = 1;
