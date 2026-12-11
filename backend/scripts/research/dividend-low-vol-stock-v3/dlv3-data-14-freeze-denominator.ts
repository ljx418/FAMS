#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { STAGE14_ARMS, type Stage14Arm } from '../../../src/research/dividend-low-vol-stock-v3/adaptive/contracts.js';
import { canonicalJson, loadStage14Input, parseArg, sha256 } from './dlv3-data-14-common.js';

type Case =
  | { type: 'main'; arm: Stage14Arm }
  | { type: 'independentStart'; arm: Stage14Arm; anchor: 'monthFirst' | 'step21'; startDate: string; horizon: 126 | 252 | 504 }
  | { type: 'calendarYear'; arm: Stage14Arm; year: number }
  | { type: 'rebalanceDelay'; arm: Stage14Arm; days: 0 | 1 | 3 | 5 }
  | { type: 'friction'; arm: Stage14Arm; bps: 5 | 25 | 50 | 100 }
  | { type: 'dividendHaircut'; arm: Stage14Arm; fraction: 0 | .5 | 1 }
  | { type: 'combined'; arm: Stage14Arm; holdingDate: string }
  | { type: 'bootstrap'; arm: Stage14Arm; blockLength: 20 | 60; seed: 14001 | 14002; paths: 10000; length: 252 }
  | { type: 'ablation'; arm: Exclude<Stage14Arm, 'U0'>; removed: 'breaker' | 'riskBudget' | 'technicalState' };

const output = parseArg('output'); const loaded = loadStage14Input(); const calendar = loaded.input.calendar; const cases: Case[] = [];
for (const arm of STAGE14_ARMS) {
  cases.push({ type: 'main', arm });
  for (let i = 0; i < calendar.length; i += 1) { const date = calendar[i]!; const monthFirst = i === 0 || calendar[i - 1]!.slice(0, 7) !== date.slice(0, 7); if (monthFirst) for (const horizon of [126, 252, 504] as const) if (i + horizon <= calendar.length) cases.push({ type: 'independentStart', arm, anchor: 'monthFirst', startDate: date, horizon }); if (i % 21 === 0 && i + 252 <= calendar.length) cases.push({ type: 'independentStart', arm, anchor: 'step21', startDate: date, horizon: 252 }); }
  for (const year of [...new Set(calendar.map((date) => Number(date.slice(0, 4))))]) { const rows = calendar.filter((date) => Number(date.slice(0, 4)) === year); if (rows.length >= 200) cases.push({ type: 'calendarYear', arm, year }); }
  for (const days of [0, 1, 3, 5] as const) cases.push({ type: 'rebalanceDelay', arm, days });
  for (const bps of [5, 25, 50, 100] as const) cases.push({ type: 'friction', arm, bps });
  for (const fraction of [0, .5, 1] as const) cases.push({ type: 'dividendHaircut', arm, fraction });
  for (const holdingDate of calendar) cases.push({ type: 'combined', arm, holdingDate });
  for (const blockLength of [20, 60] as const) cases.push({ type: 'bootstrap', arm, blockLength, seed: blockLength === 20 ? 14001 : 14002, paths: 10000, length: 252 });
}
cases.push({ type: 'ablation', arm: 'U1', removed: 'breaker' }, { type: 'ablation', arm: 'U2', removed: 'breaker' }, { type: 'ablation', arm: 'U2', removed: 'riskBudget' }, { type: 'ablation', arm: 'U3', removed: 'breaker' }, { type: 'ablation', arm: 'U3', removed: 'riskBudget' }, { type: 'ablation', arm: 'U3', removed: 'technicalState' });
const identities = cases.map(canonicalJson); if (new Set(identities).size !== identities.length) throw new Error('STAGE14_DUPLICATE_DENOMINATOR_IDENTITY'); const typeCounts = Object.fromEntries([...new Set(cases.map((row) => row.type))].map((type) => [type, cases.filter((row) => row.type === type).length])); const payload = { schemaVersion: 'dlv3.stage14-denominator.v1', builtBeforeResultOpen: true, inputs: loaded.identities, totalCount: cases.length, identitySetSha256: sha256([...identities].sort().join('\n') + '\n'), typeCounts, cases }; writeFileSync(output, `${JSON.stringify(payload, null, 2)}\n`); process.stdout.write(`${JSON.stringify({ totalCount: cases.length, typeCounts, identitySetSha256: payload.identitySetSha256 })}\n`);

