import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { evaluateDividendBreakers, type CashflowRow, type DividendRow, type ProfitRow, type SelectionRow } from '../../../src/research/dividend-low-vol-stock-v3/adaptive/breakers.js';
import { applyRiskBudgets } from '../../../src/research/dividend-low-vol-stock-v3/adaptive/targets.js';
import type { Stage14Arm } from '../../../src/research/dividend-low-vol-stock-v3/adaptive/contracts.js';
import type { SimulationInput } from '../../../src/research/dividend-low-vol-stock-v3/tail-risk/engine.js';
import type { TargetSnapshot } from '../../../src/research/dividend-low-vol-stock-v3/tail-risk/contracts.js';
import { BACKEND, STAGE7A, loadStage13Input, type TraceRow } from './dlv3-data-13-common.js';

export { BACKEND };
export const CONTRACT = resolve(BACKEND, '../docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/45_STAGE14_STABILITY_ADAPTIVE_RESEARCH_CONTRACT.md');
export const CONTRACT_SHA256 = '908db6fca262e54ebbabfd9441c2f13da8f53548617f2bc0ebdff340d4bb094b';
export const STAGE7A1 = resolve(BACKEND, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE7A1-CODEX-20261027T112056Z');
export const STAGE13 = resolve(BACKEND, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE13-CODEX-FIX-CODEX-20261028T093609Z');
export const STAGE13_RESULT_SHA256 = 'd3d9a1bc1c24a09e1029e9d7549b5ae0acc55bfda0dd227cedbb4e37b8202c35';
export const sha256 = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex');
export const canonicalJson = (value: unknown): string => value === null || typeof value !== 'object' ? JSON.stringify(value) : Array.isArray(value) ? `[${value.map(canonicalJson).join(',')}]` : `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonicalJson(child)}`).join(',')}}`;
export const parseArg = (name: string): string => { const i = process.argv.indexOf(`--${name}`); const value = i < 0 ? null : process.argv[i + 1]; if (!value) throw new Error(`missing --${name}`); return resolve(value); };

type EnhancementManifest = { files: Array<{ relativePath: string; sha256: string }> };
export type Stage14Loaded = { input: SimulationInput; benchmarkRows: Array<{ tradeDate: string; close: number }>; fullBenchmarkRows: Array<{ tradeDate: string; close: number }>; targetsByArm: Record<Stage14Arm, TargetSnapshot[]>; breaker: ReturnType<typeof evaluateDividendBreakers>; trace: TraceRow[]; identities: Record<string, string> };

export function loadStage14Input(): Stage14Loaded {
  if (sha256(readFileSync(CONTRACT)) !== CONTRACT_SHA256) throw new Error('STAGE14_CONTRACT_HASH_DRIFT');
  const stage13Result = readFileSync(resolve(STAGE13, 'evidence/results.json')); if (sha256(stage13Result) !== STAGE13_RESULT_SHA256) throw new Error('STAGE14_STAGE13_RESULT_DRIFT');
  const trace: TraceRow[] = []; const base = loadStage13Input(trace); const read = <T>(path: string, purpose: string, expected: string): T => { const bytes = readFileSync(path); const digest = sha256(bytes); if (digest !== expected) throw new Error(`STAGE14_INPUT_HASH_DRIFT:${purpose}`); trace.push({ path: path.slice(BACKEND.length + 1), sha256: digest, purpose, maximumFactDate: '2024-09-30' }); return JSON.parse(bytes.toString('utf8')) as T; };
  const enhancementManifestPath = resolve(STAGE7A1, 'manifest.json'); const enhancementManifestBytes = readFileSync(enhancementManifestPath); const enhancementManifest = JSON.parse(enhancementManifestBytes.toString('utf8')) as EnhancementManifest;
  const get = <T>(relativePath: string, purpose: string): T => { const row = enhancementManifest.files.find((item) => item.relativePath === relativePath); if (!row) throw new Error(`STAGE14_ENHANCEMENT_FILE_MISSING:${relativePath}`); return read<T>(resolve(STAGE7A1, relativePath), purpose, row.sha256); };
  const cashflow = get<{ rows: CashflowRow[] }>('derived/cashflow-semantics-addon.json', 'cashflow_semantics'); const lineage = get<{ rows: Array<{ symbol: string; status: string; sourceIdentities: string[] }>; sourceRows: DividendRow[] }>('derived/dividend-report-lineage-addon.json', 'dividend_lineage'); const replay = get<{ classificationRows: SelectionRow[]; snapshots: Array<{ decisionAt: string }> }>('derived/full-selection-replay.json', 'selection_replay');
  const sourceById = new Map(lineage.sourceRows.map((row) => [row.sourceIdentity, row])); const dividends = lineage.rows.filter((row) => row.status === 'linked').flatMap((row) => row.sourceIdentities.flatMap((id) => sourceById.get(id) ?? [])); const decisionDates = replay.snapshots.slice(0, base.targets.length).map((row) => row.decisionAt);
  const stage7Manifest = JSON.parse(readFileSync(resolve(STAGE7A, 'manifest.json'), 'utf8')) as { domains: Array<{ domain: string; partitions: Array<{ partitionKey: string; path: string; sha256: string }> }> }; const selectedSymbols = new Set(base.targets.flatMap((target) => target.allocations.map((row) => row.symbol))); const profits: ProfitRow[] = [];
  for (const part of stage7Manifest.domains.find((row) => row.domain === 'fundamentals_profit')?.partitions ?? []) { const [, symbol, year] = part.partitionKey.split('|'); if (!symbol || !year || !selectedSymbols.has(symbol) || Number(year) < 2018 || Number(year) > 2024) continue; const payload = read<{ rows: Array<{ statDate: string; pubDate: string; netProfit: string }> }>(resolve(STAGE7A, part.path), `profit:${symbol}:${year}`, part.sha256); for (const row of payload.rows) if (row.pubDate <= '2024-09-30') profits.push({ identity: part.partitionKey, symbol, reportPeriod: row.statDate, availableAt: row.pubDate, netProfit: Number(row.netProfit) }); }
  const breaker = evaluateDividendBreakers({ targets: base.targets, decisionDates, cashflows: cashflow.rows, profits, dividends, classifications: replay.classificationRows }); const riskTargets = applyRiskBudgets(breaker.targets);
  const benchmarkPart = stage7Manifest.domains.find((row) => row.domain === 'benchmark')?.partitions.find((row) => row.partitionKey === 'benchmark|H20269'); if (!benchmarkPart) throw new Error('STAGE14_B1_PARTITION_MISSING'); const fullBenchmark = read<{ rows: Array<{ tradeDate: string; close: number }> }>(resolve(STAGE7A, benchmarkPart.path), 'b1_full_warmup', benchmarkPart.sha256).rows.filter((row) => row.tradeDate <= '2024-09-30').sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
  return { input: base.input, benchmarkRows: base.benchmarkRows, fullBenchmarkRows: fullBenchmark, targetsByArm: { U0: base.targets, U1: breaker.targets, U2: riskTargets, U3: riskTargets }, breaker, trace, identities: { contractSha256: CONTRACT_SHA256, stage13ResultSha256: STAGE13_RESULT_SHA256, stage7a1ManifestSha256: sha256(enhancementManifestBytes), ...base.inputIdentities } };
}

