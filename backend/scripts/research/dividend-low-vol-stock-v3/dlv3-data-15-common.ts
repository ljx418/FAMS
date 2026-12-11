import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildStage15Targets } from '../../../src/research/dividend-low-vol-stock-v3/efficiency/targets.js';
import { loadStage14Input, BACKEND } from './dlv3-data-14-common.js';

export { BACKEND };
export const CONTRACT = resolve(BACKEND, '../docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/50_STAGE15_EFFICIENCY_RESILIENCE_CONTRACT.md');
export const CONTRACT_SHA256 = '747796e623df0ab77f1a1317f17d026c4f32072d864ce86c3c33c3f35bd7d9cc';
export const STAGE14_RESULT = resolve(BACKEND, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE14-R1-CODEX-20261028T122003Z/evidence/results.json');
export const STAGE14_RESULT_SHA256 = 'f0cca745f75f142b96c1582bd51079fa3edbbbf869110543c87f6fdd2724839c';
export const sha256 = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
export const canonical = (value: unknown): string => value === null || typeof value !== 'object' ? JSON.stringify(value) : Array.isArray(value) ? `[${value.map(canonical).join(',')}]` : `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(',')}}`;
export const arg = (name: string) => { const index = process.argv.indexOf(`--${name}`); const value = index < 0 ? null : process.argv[index + 1]; if (!value) throw new Error(`missing --${name}`); return resolve(value); };
export function loadStage15Input() { if (sha256(readFileSync(CONTRACT)) !== CONTRACT_SHA256) throw new Error('STAGE15_CONTRACT_DRIFT'); const bytes = readFileSync(STAGE14_RESULT); if (sha256(bytes) !== STAGE14_RESULT_SHA256) throw new Error('STAGE15_BASELINE_DRIFT'); const stage14 = JSON.parse(bytes.toString('utf8')) as any; const loaded = loadStage14Input(); const targets = buildStage15Targets({ u0: loaded.targetsByArm.U0, u2: loaded.targetsByArm.U2, evidence: loaded.breaker.evidence }); return { loaded, stage14, targets, identities: { contractSha256: CONTRACT_SHA256, stage14ResultSha256: STAGE14_RESULT_SHA256, ...loaded.identities } }; }
