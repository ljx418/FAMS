import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CorporateAction, SimulationInput } from '../../../src/research/dividend-low-vol-stock-v3/tail-risk/engine.js';
import type { TargetSnapshot } from '../../../src/research/dividend-low-vol-stock-v3/tail-risk/contracts.js';

export const BACKEND = resolve(import.meta.dirname, '../../..');
export const STAGE7A = resolve(BACKEND, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE7A-R1-20261027T090841Z-ACCEPTCANDIDATE');
export const STAGE12 = resolve(BACKEND, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE12-R1-CODEX-20261028T223000Z');
export const CONTRACT = resolve(BACKEND, '../docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/42_STAGE13_TAIL_RISK_ROBUSTNESS_CONTRACT.md');
export const CONTRACT_SHA256 = '74586b95e7711a34ab0945cad1f195245dfc267f9efdb1dcef1e663a7cd0a445';
export const SELECTED_IDENTITY = '07c76ec209708bd3a6afd4212a701b667910581ff9d23982b4ce06bceecbc3ed';
export const STAGE12_BROAD_SHA256 = '9df991d2b98e2115d3b4a64eb430e9aefcde76612b17ceafc6fbbc2ea9e8bbb5';
export const STAGE7A_MANIFEST_SHA256 = '0e482a6d633df45a459d7d647f0f7e9fd8662b67bad0922ba580a729bddb5cc3';
export const WINDOW_FROM = '2021-10-08'; export const WINDOW_TO = '2024-09-30';
export const sha256 = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');
export type TraceRow = { path: string; sha256: string; purpose: string; maximumFactDate: string | null };

export function loadStage13Input(trace: TraceRow[] = []): { input: SimulationInput; targets: TargetSnapshot[]; benchmarkRows: Array<{ tradeDate: string; close: number }>; inputIdentities: Record<string, string> } {
  const read = <T>(path: string, purpose: string, maximumFactDate: string | null, expected?: string): T => { const bytes = readFileSync(path); const digest = sha256(bytes); if (expected && digest !== expected) throw new Error(`STAGE13_INPUT_HASH_DRIFT:${purpose}`); trace.push({ path: path.startsWith(`${BACKEND}/`) ? path.slice(BACKEND.length + 1) : path, sha256: digest, purpose, maximumFactDate }); if (maximumFactDate !== null && maximumFactDate > WINDOW_TO) throw new Error(`STAGE13_FUTURE_DATE_ACCESS:${purpose}`); return JSON.parse(bytes.toString('utf8')) as T; };
  if (sha256(readFileSync(CONTRACT)) !== CONTRACT_SHA256) throw new Error('STAGE13_CONTRACT_HASH_DRIFT');
  const broadPath = resolve(STAGE12, 'evidence/broad-results.json'); const broad = read<{ candidateDetail: { identity: string; targets: TargetSnapshot[] } }>(broadPath, 'accepted_stage12_selected_targets', WINDOW_TO, STAGE12_BROAD_SHA256);
  if (broad.candidateDetail.identity !== SELECTED_IDENTITY) throw new Error('STAGE13_STAGE12_IDENTITY_MISMATCH'); const targets = broad.candidateDetail.targets;
  const manifestPath = resolve(STAGE7A, 'manifest.json'); const manifest = read<{ domains: Array<{ domain: string; partitions: Array<{ partitionKey: string; path: string; sha256: string; state: string; minDate: string; maxDate: string }> }> }>(manifestPath, 'accepted_stage7a_manifest', null, STAGE7A_MANIFEST_SHA256);
  const benchmarkPart = manifest.domains.find((domain) => domain.domain === 'benchmark')?.partitions.find((part) => part.partitionKey === 'benchmark|H20269'); if (!benchmarkPart) throw new Error('STAGE13_B1_PARTITION_MISSING');
  const benchmarkPath = resolve(STAGE7A, benchmarkPart.path); const benchmark = read<{ rows: Array<{ tradeDate: string; close: number }> }>(benchmarkPath, 'b1_total_return', WINDOW_TO, benchmarkPart.sha256); const benchmarkRows = benchmark.rows.filter((row) => row.tradeDate >= WINDOW_FROM && row.tradeDate <= WINDOW_TO).sort((a, b) => a.tradeDate.localeCompare(b.tradeDate));
  const calendar = benchmarkRows.map((row) => row.tradeDate); if (calendar[0] !== WINDOW_FROM || calendar.at(-1) !== WINDOW_TO || calendar.length < 700 || new Set(calendar).size !== calendar.length) throw new Error('STAGE13_CALENDAR_INVALID');
  const symbols = new Set(targets.flatMap((target) => target.allocations.map((row) => row.symbol))); const closes = new Map<string, Map<string, number>>(); const verifiedTradeState = new Map<string, boolean>();
  const raw = manifest.domains.find((domain) => domain.domain === 'raw_ohlc')?.partitions ?? [];
  for (const part of raw.filter((row) => row.state === 'valid' && symbols.has(row.partitionKey.split('|')[1]!) && row.maxDate >= WINDOW_FROM && row.minDate <= WINDOW_TO)) { const symbol = part.partitionKey.split('|')[1]!; const payload = read<{ rows: Array<Record<string, unknown>> }>(resolve(STAGE7A, part.path), `raw_ohlc:${part.partitionKey}`, part.maxDate, part.sha256); const series = closes.get(symbol) ?? new Map<string, number>(); for (const row of payload.rows) { const date = String(row['date']); const close = Number(row['close']); if (date >= WINDOW_FROM && date <= WINDOW_TO && close > 0 && Number.isFinite(close)) { series.set(date, close); verifiedTradeState.set(`${symbol}|${date}`, true); } } closes.set(symbol, series); }
  for (const symbol of symbols) if (!closes.has(symbol)) throw new Error(`STAGE13_SYMBOL_PRICE_MISSING:${symbol}`);
  const actionPath = resolve(STAGE12, 'bounded-actions-v2/payload.json'); const actionPayload = read<{ ceiling: string; rows: CorporateAction[] }>(actionPath, 'physically_bounded_actions', WINDOW_TO, '4e0772d3bac063ac5b318eecbcc5edc23da4229a9d709a834bcf0ca31b0e0f73'); if (actionPayload.ceiling !== WINDOW_TO) throw new Error('STAGE13_ACTION_BOUNDARY_INVALID');
  const b1Close = new Map(benchmarkRows.map((row) => [row.tradeDate, row.close]));
  const actions = actionPayload.rows.filter((row) => row.exDate >= WINDOW_FROM && row.exDate <= WINDOW_TO); const actionIdentities = actions.map((row) => `${row.symbol}|${row.exDate}|${row.cashDividendPerShare}|${row.stockDividendPerShare}|${row.reserveToStockPerShare}`); if (new Set(actionIdentities).size !== actionIdentities.length) throw new Error('STAGE13_DUPLICATE_CORPORATE_ACTION');
  return { input: { calendar, closes, b1Close, targets, actions, verifiedTradeState }, targets, benchmarkRows, inputIdentities: { contractSha256: CONTRACT_SHA256, stage12BroadSha256: sha256(readFileSync(broadPath)), stage7AManifestSha256: sha256(readFileSync(manifestPath)), b1Sha256: benchmarkPart.sha256, actionsSha256: sha256(readFileSync(actionPath)) } };
}

export function parseArg(name: string): string {
  const index = process.argv.indexOf(`--${name}`); const value = index < 0 ? null : process.argv[index + 1]; if (!value) throw new Error(`missing --${name}`); return resolve(value);
}
