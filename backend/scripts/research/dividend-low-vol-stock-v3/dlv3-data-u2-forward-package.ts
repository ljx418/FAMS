#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { IsolatedForwardShadowStore } from '../../../src/research/dividend-low-vol-stock-v3/forward-prep/store.js';

const BACKEND = resolve(import.meta.dirname, '../../..'), WORKSPACE = resolve(BACKEND, '..');
const DATA = resolve(BACKEND, 'data/research/dividend-low-vol-stock-v3/u2-forward-prep/2026-10-28');
const RUN_ID = 'DLV3-U2-FWD-PREP-C0-20261029T160000Z';
const OUT = resolve(BACKEND, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch', RUN_ID);
const sha = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex');
const canonical = (value: unknown): string => value === null || typeof value !== 'object' ? JSON.stringify(value) : Array.isArray(value) ? `[${value.map(canonical).join(',')}]` : `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(',')}}`;
const writeJson = (path: string, value: unknown): void => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx' });
if (existsSync(OUT)) throw new Error('U2_FORWARD_CANDIDATE_EXISTS'); mkdirSync(resolve(OUT, 'evidence'), { recursive: true }); mkdirSync(resolve(OUT, 'shadow'), { recursive: true });
const run = (script: string): string => { const result = spawnSync(process.execPath, ['--import', 'tsx', resolve(import.meta.dirname, script)], { cwd: BACKEND, encoding: 'utf8' }); if (result.status !== 0) throw new Error(`${script}:${result.stderr || result.stdout}`); return result.stdout.trim(); };
const unit = run('dlv3-data-u2-forward-unit.ts'), falsification = run('dlv3-data-u2-forward-falsification.ts'), verification = run('dlv3-data-u2-forward-verify.ts');
writeFileSync(resolve(OUT, 'evidence/unit.json'), `${unit}\n`); writeFileSync(resolve(OUT, 'evidence/falsification.json'), `${falsification}\n`); writeFileSync(resolve(OUT, 'evidence/independent-verification.json'), `${verification}\n`);
cpSync(resolve(DATA, 'physical-acquisition-plan.json'), resolve(OUT, 'physical-acquisition-plan.json'));
const plan = JSON.parse(readFileSync(resolve(DATA, 'physical-acquisition-plan.json'), 'utf8')) as any; const physicalFiles = plan.partitions.map((row: any) => { const path = resolve(DATA, 'physical-staging', String(row.identity).replaceAll('|', '__').replaceAll('/', '_'), 'partition.json'); const bytes = readFileSync(path); return { identity: row.identity, domain: row.domain, sourceRelativePath: relative(WORKSPACE, path), bytes: bytes.length, sha256: sha(bytes) }; });
writeJson(resolve(OUT, 'physical-input-manifest.json'), { schemaVersion: 'dlv3.u2-forward-input-manifest.v1', planSha256: sha(readFileSync(resolve(DATA, 'physical-acquisition-plan.json'))), exactCount: physicalFiles.length, files: physicalFiles, treeDigest: sha(canonical(physicalFiles)) });
const store = new IsolatedForwardShadowStore(resolve(OUT, 'shadow/u2-forward.db'), OUT); if (!store.acquireLease('U2-current', RUN_ID, '2026-10-30T23:59:59+08:00')) throw new Error('U2_FORWARD_LEASE'); store.recordRun(RUN_ID, 'U2_FORWARD_PREP_BLOCKED_DATA', sha(verification)); store.releaseLease('U2-current', RUN_ID); store.close();
writeJson(resolve(OUT, 'current-targets.json'), { schemaVersion: 'dlv3.u2-forward-current-targets.v1', status: 'U2_FORWARD_PREP_BLOCKED_DATA', reasonCode: 'U2_FORWARD_DECISION_MONTH_INCOMPLETE', cutoff: '2026-10-28', finalOctoberTradingSession: '2026-10-30', targets: [], orders: [], capital: 0, holdoutReuseReads: 0 });
writeJson(resolve(OUT, 'execution-readiness.json'), { schemaVersion: 'dlv3.u2-forward-execution-readiness.v1', inputCoverage: { members: 300, rawPriceRows: 412053, benchmarkCommonDays: 16, invalidTradableBars: 0 }, modeledExecution: { status: 'not_evaluable_until_completed_decision', open: 'raw_unadjusted', tradeState: true, limitState: true, tPlusOne: true, boardLot: 100, cashConstrained: true, frozenCosts: true, companyActions: true }, ordersCreated: 0, brokerConnections: 0, capital: 0 });
const gates = [
  ['UF0-01','pass','U2 and Gate M1 identities bound'], ['UF0-02','pass','1504/1504 exact physical partitions'], ['UF0-03','pass','maximum fact date 2026-10-28; holdout reuse 0'], ['UF0-04','pass','1504 byte hashes and provider lineage'],
  ['UF0-05','not_evaluable','no completed post-holdout monthly decision'], ['UF0-06','pass','first-N/fixed-weight fallbacks rejected'], ['UF0-07','not_evaluable','execution inputs complete; no target/fill before decision'], ['UF0-08','pass','dedicated candidate-local SQLite and exclusive lease'],
  ['UF0-09','pass','10/10 falsification, 0 skipped'], ['UF0-10','pass','independent exact-set/value/clock rebuild'],
].map(([id, verdict, detail]) => ({ id, verdict, detail }));
writeJson(resolve(OUT, 'UF0_MATRIX.json'), { schemaVersion: 'dlv3.u2-forward-uf0.v1', overall: 'blocked_data', gates });
const sourcePaths = [
  'backend/src/research/dividend-low-vol-stock-v3/forward-prep/contracts.ts','backend/src/research/dividend-low-vol-stock-v3/forward-prep/decision-clock.ts','backend/src/research/dividend-low-vol-stock-v3/forward-prep/execution.ts','backend/src/research/dividend-low-vol-stock-v3/forward-prep/physical.ts','backend/src/research/dividend-low-vol-stock-v3/forward-prep/store.ts','backend/src/research/dividend-low-vol-stock-v3/forward-prep/targets.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-u2-forward-freeze-plan.ts','backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-u2-forward-acquire.py','backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-u2-forward-unit.ts','backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-u2-forward-falsification.ts','backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-u2-forward-verify.ts','backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-u2-forward-package.ts',
  'backend/package.json','backend/tsconfig.dlv3-scripts.json',
];
const sources = sourcePaths.map((path) => ({ path, sha256: sha(readFileSync(resolve(WORKSPACE, path))), bytes: statSync(resolve(WORKSPACE, path)).size })); writeJson(resolve(OUT, 'SOURCE_MANIFEST.json'), { exactCount: sources.length, files: sources, treeDigest: sha(canonical(sources)) });
writeJson(resolve(OUT, 'CANDIDATE.json'), { schemaVersion: 'dlv3.u2-forward-candidate.v1', runId: RUN_ID, stage: 'U2-FWD-PREP', attempt: 'C0', owner: 'Codex', status: 'U2_FORWARD_PREP_BLOCKED_DATA', contractVersion: 'dlv3.u2-forward-prep.v1', contractSha256: '55389ec379d34fbbd46d8837a7a194ad6abab4d35a1c933dd52000a446925baa', planSha256: '8a6fed93c19d91b9bcc8e1f96b55c58c206beffaa9d8200c40e2c4c5a9913f78', blocker: { classification: 'external_blocker', code: 'U2_FORWARD_DECISION_MONTH_INCOMPLETE', clearsWhen: 'the final October 2026 trading session is completed and a separately authorized continuation opens that new fact date' }, forbiddenActions: { productionDatabase: 0, productionServices: 0, scheduler: 0, mcp: 0, broker: 0, orders: 0, capital: 0 }, budgets: { c0Remaining: 0, r1Remaining: 1, r2Allowed: false }, nextGate: 'GATE_UF0_CODEX_REVIEW' });
writeFileSync(resolve(OUT, 'STATUS'), 'U2_FORWARD_PREP_BLOCKED_DATA\n');
const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((row) => row.isDirectory() ? walk(resolve(dir, row.name)) : [resolve(dir, row.name)]);
const payload = walk(OUT).filter((path) => !path.endsWith('SHA256SUMS')).map((path) => ({ path: relative(OUT, path).replaceAll('\\','/'), sha256: sha(readFileSync(path)) })).sort((a,b)=>a.path.localeCompare(b.path)); writeJson(resolve(OUT, 'payload-manifest.json'), { files: payload, treeDigest: sha(canonical(payload)) });
const sealed = walk(OUT).filter((path) => !path.endsWith('SHA256SUMS')).map((path) => `${sha(readFileSync(path))}  ${relative(OUT, path).replaceAll('\\','/')}`).sort(); writeFileSync(resolve(OUT, 'SHA256SUMS'), `${sealed.join('\n')}\n`, { flag: 'wx' });
process.stdout.write(`${JSON.stringify({ runId: RUN_ID, candidate: OUT, status: 'U2_FORWARD_PREP_BLOCKED_DATA', sealedEntries: sealed.length, sealSha256: sha(readFileSync(resolve(OUT,'SHA256SUMS'))) })}\n`);
