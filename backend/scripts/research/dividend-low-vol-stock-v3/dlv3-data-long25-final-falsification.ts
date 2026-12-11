#!/usr/bin/env node
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { validateLong25ReplayArtifact } from '../../../src/research/dividend-low-vol-stock-v3/long25-replay/artifact-validator.js';

const workspace = resolve(import.meta.dirname, '../../../..');
const replay = JSON.parse(readFileSync(resolve(workspace, 'backend/data/research/dividend-low-vol-stock-v3/long25/replay-work/u2-multistart-2006-2026.json'), 'utf8')) as any;
validateLong25ReplayArtifact(replay);
const cases: Array<{ id: string; guard: string; mutate: (value: any) => void }> = [
  { id: 'source-drift', guard: 'LONG25_INPUT_HASH_DRIFT', mutate: (value) => { value.inputSurface.closes[Object.keys(value.inputSurface.closes)[0]][Object.keys(value.inputSurface.closes[Object.keys(value.inputSurface.closes)[0]])[0]] += .01; } },
  { id: 'future-fact', guard: 'LONG25_FUTURE_FACT', mutate: (value) => { value.targetLineage[0].decisionAt = '2099-01-01'; } },
  { id: 'current-membership-backfill', guard: 'LONG25_LINEAGE_HASH_DRIFT', mutate: (value) => { value.targetLineage[135].source = 'current_membership_backfill'; } },
  { id: 'non-trading-start', guard: 'LONG25_NON_TRADING_CALENDAR_ROW', mutate: (value) => { const index = value.inputSurface.calendar.findIndex((date: string) => date > '2010-01-01'); value.inputSurface.calendar.splice(index, 0, '2010-01-01'); value.denominators.tradingDays += 1; } },
  { id: 'duplicate-target', guard: 'LONG25_TARGET_IDENTITY', mutate: (value) => { value.targetSurface.push(structuredClone(value.targetSurface[0])); value.targetLineage.push(structuredClone(value.targetLineage[0])); } },
  { id: 'missing-corporate-action', guard: 'LONG25_INPUT_HASH_DRIFT', mutate: (value) => { value.inputSurface.actions.pop(); } },
  { id: 'b1-masquerades-as-strategy', guard: 'LONG25_LEDGER_HASH_DRIFT', mutate: (value) => { value.full.records[0].value = value.inputSurface.b1Close[value.full.records[0].date]; } },
  { id: 'preofficial-fake-performance', guard: 'LONG25_WINDOW_IDENTITY', mutate: (value) => { value.window.replayFrom = '2001-01-01'; } },
];
const results = cases.map((test) => { const control = structuredClone(replay); validateLong25ReplayArtifact(control); const fault = structuredClone(replay); let caught = false; let guard = ''; try { test.mutate(fault); validateLong25ReplayArtifact(fault); } catch (cause) { guard = cause instanceof Error ? cause.message : String(cause); caught = guard.includes(test.guard); } const recovery = structuredClone(replay); validateLong25ReplayArtifact(recovery); const recoveryIdentical = JSON.stringify(recovery) === JSON.stringify(control); assert(caught, `${test.id}:${guard}`); assert(recoveryIdentical, `${test.id}:recovery`); return { id: test.id, guard: test.guard, controlClean: true, faultCaught: true, recoveryIdentical }; });
process.stdout.write(`${JSON.stringify({ schemaVersion: 'dlv3.u2-long25-final-falsification.v1', passed: results.length, failed: 0, skipped: 0, results })}\n`);
