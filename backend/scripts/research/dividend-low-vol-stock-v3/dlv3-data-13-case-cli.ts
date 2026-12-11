#!/usr/bin/env node
import { simulateOverlay, type SimulationInput } from '../../../src/research/dividend-low-vol-stock-v3/tail-risk/engine.js';
import { assertAttackCaseInput, canonicalJson, type AttackCase, type AttackValidationContext, type Stage13Overlay } from '../../../src/research/dividend-low-vol-stock-v3/tail-risk/contracts.js';
import { sha256 } from './dlv3-data-13-common.js';

const value = (name: string): string => { const index = process.argv.indexOf(`--${name}`); if (index < 0 || !process.argv[index + 1]) throw new Error(`missing --${name}`); return process.argv[index + 1]!; }; const caseId = value('case'); const mode = value('mode');
const start = new Date('2024-01-01T00:00:00Z'); const calendar = Array.from({ length: 300 }, (_, index) => new Date(start.getTime() + index * 86_400_000).toISOString().slice(0, 10)); const closes = new Map<string, Map<string, number>>([['A', new Map(calendar.map((date, index) => [date, 10 + index * .01]))], ['B', new Map(calendar.map((date, index) => [date, 20 + index * .01]))]]); const targetDate = calendar[1]!; const verifiedTradeState = new Map([['A', true], ['B', true]].map(([symbol]) => [`${symbol}|${targetDate}`, true])); const input: SimulationInput = { calendar, closes, b1Close: new Map(calendar.map((date, index) => [date, 100 - Math.min(index, 15) * .8 + Math.max(0, index - 15) * .3])), targets: [{ date: targetDate, allocations: [{ symbol: 'A', industryCode: 'I1', weight: .4, score: 2 }, { symbol: 'B', industryCode: 'I2', weight: .4, score: 1 }] }], actions: [{ symbol: 'A', exDate: calendar[50]!, cashDividendPerShare: .1, stockDividendPerShare: 0, reserveToStockPerShare: 0 }], verifiedTradeState };
let overlay: Stage13Overlay = 'T2'; const config = { costBps: 5, delayDays: 0 as 0 | 1 | 3 | 5, dividendHaircut: 0, dividendDelayDays: 0 as 0 | 20 };
if (caseId.startsWith('attack-')) {
  const snapshotDate = calendar[30]!; const firstMonth = calendar[0]!; const context: AttackValidationContext = { calendar, activeSymbolsByDate: Object.fromEntries(calendar.map((date) => [date, ['A', 'B']])), activeIndustriesByDate: Object.fromEntries(calendar.map((date) => [date, ['I1', 'I2']])) };
  const byId: Record<string, AttackCase> = {
    'attack-main': { type: 'main', overlay: 'T2' }, 'attack-monthly': { type: 'monthlyStart', overlay: 'T2', startDate: firstMonth }, 'attack-rolling': { type: 'rolling', overlay: 'T2', horizonDays: 126, startDate: firstMonth }, 'attack-leave-year': { type: 'leaveYear', overlay: 'T2', excludedCalendarYear: 2024 }, 'attack-rebalance': { type: 'rebalanceDelay', overlay: 'T2', delayDays: 3 }, 'attack-friction': { type: 'friction', overlay: 'T2', bps: 50 }, 'attack-dividend-haircut': { type: 'dividendHaircut', overlay: 'T2', fraction: .5 }, 'attack-dividend-delay': { type: 'dividendDelay', overlay: 'T2', days: 20 }, 'attack-name': { type: 'nameZero', overlay: 'T2', date: snapshotDate, symbol: 'A' }, 'attack-industry': { type: 'industryShock', overlay: 'T2', date: snapshotDate, industryCode: 'I1', fraction: .3 }, 'attack-top-five': { type: 'topFiveShock', overlay: 'T2', date: snapshotDate, fraction: .2 }, 'attack-suspension': { type: 'suspensionGap', overlay: 'T2', date: snapshotDate, symbol: 'A', freezeDays: 20, gap: .2 }, 'attack-market': { type: 'marketShock', overlay: 'T2', date: snapshotDate, fraction: .2 }, 'attack-lucky-day': { type: 'luckyDayRemoval', overlay: 'T2', count: 3 }, 'attack-combined': { type: 'combined', overlay: 'T2', date: snapshotDate }, 'attack-bootstrap': { type: 'bootstrap', overlay: 'T2', blockLength: 20, seed: 13001, pathCount: 10_000, pathLength: 252 }
  };
  const attack = JSON.parse(JSON.stringify(byId[caseId])) as AttackCase | undefined; if (!attack) throw new Error('unknown attack case');
  if (mode === 'fault') {
    const mutable = attack as unknown as Record<string, unknown>;
    if (attack.type === 'main') mutable['overlay'] = 'TX'; else if (attack.type === 'monthlyStart') mutable['startDate'] = calendar[1]; else if (attack.type === 'rolling') mutable['horizonDays'] = 125; else if (attack.type === 'leaveYear') mutable['excludedCalendarYear'] = 1999; else if (attack.type === 'rebalanceDelay') mutable['delayDays'] = 2; else if (attack.type === 'friction') mutable['bps'] = 7; else if (attack.type === 'dividendHaircut') mutable['fraction'] = .75; else if (attack.type === 'dividendDelay') mutable['days'] = 19; else if (attack.type === 'nameZero') mutable['symbol'] = 'Z'; else if (attack.type === 'industryShock') mutable['industryCode'] = 'IZ'; else if (attack.type === 'topFiveShock') mutable['fraction'] = .3; else if (attack.type === 'suspensionGap') mutable['freezeDays'] = 19; else if (attack.type === 'marketShock') mutable['fraction'] = .25; else if (attack.type === 'luckyDayRemoval') mutable['count'] = 2; else if (attack.type === 'combined') mutable['date'] = '2023-12-31'; else if (attack.type === 'bootstrap') mutable['seed'] = 13002;
  }
  assertAttackCaseInput(attack, context); process.stdout.write(`${JSON.stringify({ caseId, semanticSha256: sha256(canonicalJson(attack)) })}\n`); process.exit(0);
}
if (mode === 'fault') {
  if (caseId === 'future-target') input.targets[0]!.date = '2025-01-01';
  else if (caseId === 'missing-close') input.closes.get('A')!.delete(calendar[3]!);
  else if (caseId === 'duplicate-action') input.actions.push({ ...input.actions[0]! });
  else if (caseId === 'unknown-state') input.verifiedTradeState.delete(`A|${targetDate}`);
  else if (caseId === 'negative-cost') config.costBps = -1;
  else if (caseId === 'negative-weight') input.targets[0]!.allocations[0]!.weight = -.1;
  else if (caseId === 'overexposure') input.targets[0]!.allocations[0]!.weight = .8;
  else if (caseId === 'future-action') input.actions[0]!.exDate = '2025-01-01';
  else if (caseId === 'missing-b1') { overlay = 'T4'; input.b1Close.delete(calendar[4]!); }
  else if (caseId === 'invalid-delay') config.delayDays = -1 as 0;
  else if (caseId === 'invalid-haircut') config.dividendHaircut = 2;
  else throw new Error('unknown case');
}
const result = simulateOverlay(input, overlay, config); process.stdout.write(`${JSON.stringify({ caseId, records: result.records.length, semanticSha256: sha256(JSON.stringify(result.records.map((row) => [row.date, row.value, row.multiplier]))) })}\n`);
