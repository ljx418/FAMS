#!/usr/bin/env node
/**
 * DLV3-206-G4-R1 — the BEFORE/AFTER score-delta report.
 *
 * The rejected candidate scored the 210 selected records from the RAW close
 * history and leaked the non-applicable financial-sector E13 ratio into the
 * score. This report compares the rejected candidate's published score vectors
 * with the corrected ones, record by record, and attributes every change to the
 * correction that caused it.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const REJECTED = resolve(arg('rejected'));
const CORRECTED = resolve(arg('corrected'));
const OUT = arg('out', '');

const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;

interface Vector { decisionAt: string; symbol: string; vector: Record<string, number> }

const before = readJson<{ records: Vector[] }>(join(REJECTED, 'gold', 'gate4-score-vectors.json')).records;
const after = readJson<{ records: Vector[] }>(join(CORRECTED, 'gold', 'gate4-score-vectors.json')).records;

const b = new Map(before.map((r) => [`${r.decisionAt}|${r.symbol}`, r]));
const a = new Map(after.map((r) => [`${r.decisionAt}|${r.symbol}`, r]));
const common = [...b.keys()].filter((k) => a.has(k)).sort();

const records = common.map((k) => {
  const ov = b.get(k)!.vector;
  const nv = a.get(k)!.vector;
  const delta = (nv['evidenceAdjustedScore'] ?? 0) - (ov['evidenceAdjustedScore'] ?? 0);
  const tags: string[] = [];
  if (Math.abs((ov['timingScore'] ?? 0) - (nv['timingScore'] ?? 0)) > 1e-9) tags.push('G4-R1-01_signal_history');
  if (Math.abs((ov['riskScore'] ?? 0) - (nv['riskScore'] ?? 0)) > 1e-9) tags.push('G4-R1-02_e13_exemption');
  if (Math.abs((ov['lowVolScore'] ?? 0) - (nv['lowVolScore'] ?? 0)) > 1e-9) tags.push('G4-R1-01_low_vol_component');
  if (Math.abs((ov['evidenceQualityScore'] ?? 0) - (nv['evidenceQualityScore'] ?? 0)) > 1e-9) tags.push('G4-R1-06_e17_dependency_set');
  return {
    decisionAt: b.get(k)!.decisionAt,
    symbol: b.get(k)!.symbol,
    before: ov['evidenceAdjustedScore'] ?? null,
    after: nv['evidenceAdjustedScore'] ?? null,
    delta: Number(delta.toFixed(6)),
    changed: Math.abs(delta) > 1e-9,
    corrections: tags,
  };
});

const changed = records.filter((r) => r.changed);
const attribution: Record<string, number> = {};
for (const r of changed) {
  const key = r.corrections.length ? r.corrections.join('+') : 'other';
  attribution[key] = (attribution[key] ?? 0) + 1;
}

const report = {
  schemaVersion: 'dividend_low_vol_stock_v3.gate4-score-delta-report.v1',
  rejectedCandidate: REJECTED,
  correctedScratch: CORRECTED,
  rejectedRecords: before.length,
  correctedRecords: after.length,
  comparedRecords: common.length,
  changedRecords: changed.length,
  unchangedRecords: records.length - changed.length,
  maxAbsoluteDelta: Number(Math.max(0, ...records.map((r) => Math.abs(r.delta))).toFixed(6)),
  attribution,
  corrections: {
    'G4-R1-01': 'the scored history is the canonical Gate 3 E16 signal/total-return path anchored at the raw close; the raw close series is the execution/reference price only',
    'G4-R1-02': 'the financial-sector E13 exemption is NOT APPLICABLE and supplies no numeric ratio; the score uses the frozen neutral fallback',
    'G4-R1-06': 'the E17 dependency set now contains all sixteen fields, so the evidence-quality score is computed over the complete dependency set',
  },
  records,
};

if (OUT) {
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
}
process.stdout.write('DLV3-206-G4-R1 score delta report\n');
process.stdout.write('=====================================\n');
process.stdout.write(`  compared ${common.length} records, ${changed.length} changed, max |delta| ${report.maxAbsoluteDelta}\n`);
for (const [k, v] of Object.entries(attribution)) process.stdout.write(`  ${k}: ${v}\n`);
