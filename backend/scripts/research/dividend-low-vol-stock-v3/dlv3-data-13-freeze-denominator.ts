#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { STAGE13_OVERLAYS, assertAttackCaseInput, canonicalJson, type AttackCase, type AttackValidationContext } from '../../../src/research/dividend-low-vol-stock-v3/tail-risk/contracts.js';
import { CONTRACT_SHA256, SELECTED_IDENTITY, STAGE12_BROAD_SHA256, STAGE7A, STAGE7A_MANIFEST_SHA256, parseArg, sha256 } from './dlv3-data-13-common.js';

const output = parseArg('output'); const targetPath = parseArg('targets'); const targetBytes = readFileSync(targetPath); const targetSurface = JSON.parse(targetBytes.toString('utf8')) as { schemaVersion: string; sourceSha256: string; selectedIdentity: string; maximumFactDate: string; containsPerformanceValues: boolean; targets: Array<{ date: string; allocations: Array<{ symbol: string; industryCode: string }> }> }; if (targetSurface.schemaVersion !== 'dlv3.stage13-targets-only.v1' || targetSurface.sourceSha256 !== STAGE12_BROAD_SHA256 || targetSurface.selectedIdentity !== SELECTED_IDENTITY || targetSurface.maximumFactDate !== '2024-09-30' || targetSurface.containsPerformanceValues) throw new Error('STAGE13_TARGET_SURFACE_INVALID');
const manifestPath = resolve(STAGE7A, 'manifest.json'); const manifestBytes = readFileSync(manifestPath); if (sha256(manifestBytes) !== STAGE7A_MANIFEST_SHA256) throw new Error('STAGE13_STAGE7A_HASH_DRIFT'); const manifest = JSON.parse(manifestBytes.toString('utf8')) as { domains: Array<{ domain: string; partitions: Array<{ partitionKey: string; path: string; sha256: string }> }> };
const benchmarkPart = manifest.domains.find((row) => row.domain === 'benchmark')?.partitions.find((row) => row.partitionKey === 'benchmark|H20269'); if (!benchmarkPart) throw new Error('STAGE13_B1_PARTITION_MISSING'); const benchmarkBytes = readFileSync(resolve(STAGE7A, benchmarkPart.path)); if (sha256(benchmarkBytes) !== benchmarkPart.sha256) throw new Error('STAGE13_B1_HASH_DRIFT'); const benchmark = JSON.parse(benchmarkBytes.toString('utf8')) as { rows: Array<{ tradeDate: string }> }; const calendar = benchmark.rows.map((row) => row.tradeDate).filter((date) => date >= '2021-10-08' && date <= '2024-09-30').sort(); const input = { calendar }; const targets = targetSurface.targets; const inputIdentities = { contractSha256: CONTRACT_SHA256, stage12BroadSha256: targetSurface.sourceSha256, targetSurfaceSha256: sha256(targetBytes), stage7AManifestSha256: sha256(manifestBytes), b1Sha256: benchmarkPart.sha256 };
const cases: AttackCase[] = [];
const activeSymbolsByDate: Record<string, string[]> = {}; const activeIndustriesByDate: Record<string, string[]> = {}; let activeForValidation: (typeof targets)[number] | null = null; const targetByDateForValidation = new Map(targets.map((row) => [row.date, row]));
for (const date of input.calendar) { if (targetByDateForValidation.has(date)) activeForValidation = targetByDateForValidation.get(date)!; if (activeForValidation) { activeSymbolsByDate[date] = activeForValidation.allocations.map((row) => row.symbol).sort(); activeIndustriesByDate[date] = [...new Set(activeForValidation.allocations.map((row) => row.industryCode))].sort(); } }
const validationContext: AttackValidationContext = { calendar: input.calendar, activeSymbolsByDate, activeIndustriesByDate };
for (const overlay of STAGE13_OVERLAYS) {
  cases.push({ type: 'main', overlay });
  const firstByMonth = new Map<string, string>(); for (const date of input.calendar) if (!firstByMonth.has(date.slice(0, 7))) firstByMonth.set(date.slice(0, 7), date);
  for (const startDate of firstByMonth.values()) { const remaining = input.calendar.length - input.calendar.indexOf(startDate); if (remaining >= 126) cases.push({ type: 'monthlyStart', overlay, startDate }); if (remaining >= 126) cases.push({ type: 'rolling', overlay, horizonDays: 126, startDate }); if (remaining >= 252) cases.push({ type: 'rolling', overlay, horizonDays: 252, startDate }); }
  for (const excludedCalendarYear of [...new Set(input.calendar.map((date) => Number(date.slice(0, 4))))]) cases.push({ type: 'leaveYear', overlay, excludedCalendarYear });
  for (const delayDays of [0, 1, 3, 5] as const) cases.push({ type: 'rebalanceDelay', overlay, delayDays });
  for (const bps of [5, 10, 25, 50, 100] as const) cases.push({ type: 'friction', overlay, bps });
  for (const fraction of [.25, .5, 1] as const) cases.push({ type: 'dividendHaircut', overlay, fraction }); cases.push({ type: 'dividendDelay', overlay, days: 20 });
  let active: (typeof targets)[number] | null = null; const byDate = new Map(targets.map((row) => [row.date, row]));
  for (const date of input.calendar) { if (byDate.has(date)) active = byDate.get(date)!; if (!active) continue;
    for (const row of active.allocations) { cases.push({ type: 'nameZero', overlay, date, symbol: row.symbol }); if (input.calendar.indexOf(date) + 20 < input.calendar.length) cases.push({ type: 'suspensionGap', overlay, date, symbol: row.symbol, freezeDays: 20, gap: .2 }); }
    for (const industryCode of [...new Set(active.allocations.map((row) => row.industryCode))].sort()) cases.push({ type: 'industryShock', overlay, date, industryCode, fraction: .3 });
    cases.push({ type: 'topFiveShock', overlay, date, fraction: .2 }, { type: 'combined', overlay, date }); for (const fraction of [.1, .2, .3] as const) cases.push({ type: 'marketShock', overlay, date, fraction });
  }
  for (const count of [1, 3, 5] as const) cases.push({ type: 'luckyDayRemoval', overlay, count });
  cases.push({ type: 'bootstrap', overlay, blockLength: 20, seed: 13001, pathCount: 10000, pathLength: 252 }, { type: 'bootstrap', overlay, blockLength: 60, seed: 13002, pathCount: 10000, pathLength: 252 });
}
for (const attack of cases) assertAttackCaseInput(attack, validationContext);
const identities = cases.map(canonicalJson); if (new Set(identities).size !== cases.length) throw new Error('STAGE13_DUPLICATE_ATTACK_IDENTITY'); const typeCounts = Object.fromEntries([...new Set(cases.map((row) => row.type))].sort().map((type) => [type, cases.filter((row) => row.type === type).length])); const identitySetSha256 = sha256([...identities].sort().join('\n') + '\n');
writeFileSync(output, `${JSON.stringify({ schemaVersion: 'dlv3.stage13-attack-denominator.v1', contractSha256: inputIdentities.contractSha256, builtBeforeResultOpen: true, inputs: inputIdentities, typeCounts, totalCount: cases.length, identitySetSha256, cases }, null, 2)}\n`); process.stdout.write(`${JSON.stringify({ totalCount: cases.length, identitySetSha256, typeCounts })}\n`);
