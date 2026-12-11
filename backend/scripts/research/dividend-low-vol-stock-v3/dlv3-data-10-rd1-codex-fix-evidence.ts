#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { readP4ReplayFactsForVerification, replayP4ResearchCell } from './dlv3-data-6-p4-run-engine.js';

const repo=resolve(import.meta.dirname,'../../..');
const data=join(repo,'data/gpt-audit/dividend-low-vol-stock-v3');
const root=join(data,'scratch/DLV3-STAGE10-RD1-CODEX-FIX-20261028T150000Z');
const gate6=join(data,'runs/P4-RUN-G6-CODEX-20261026T080500Z');
const stage10=join(data,'scratch/DLV3-STAGE10-C0-20261028T000000Z');
const failed=join(data,'scratch/DLV3-STAGE10-RD1-CODEX-20261028T130000Z');
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
function verifySeal(dir:string){const text=readFileSync(join(dir,'SHA256SUMS'),'utf8').trim().split(/\r?\n/);let checked=0;for(const line of text){const m=/^([a-f0-9]{64})  (.+)$/.exec(line);if(!m)throw new Error(`SEAL_LINE:${dir}`);const b=readFileSync(join(dir,m[2]!));if(sha(b)!==m[1])throw new Error(`SEAL_DRIFT:${dir}:${m[2]}`);checked++}return{directory:dir.replace(`${repo}/`,''),entries:checked,sealSha256:sha(readFileSync(join(dir,'SHA256SUMS')))}}
const seals=[verifySeal(gate6),verifySeal(stage10),verifySeal(failed)];

const facts=readP4ReplayFactsForVerification();
const calendar=[...facts.benchmarkB0.keys()].filter(d=>d>='2021-10-01'&&d<='2024-09-30').sort();
const accepted=JSON.parse(readFileSync(join(gate6,'evidence/p4-run-engine.json'),'utf8')) as {cells:any[]};
const parity=(['R0','R1','R2'] as const).map(arm=>{const observed=replayP4ResearchCell({arm,capitalFen:30_000_000,slippageBps:0,facts,calendar});const expected=accepted.cells.find(c=>c.arm===arm&&c.capitalCny===300000&&c.slippageBps===0);const match=observed.journalHash===expected.journalHash&&observed.ledgerHash===expected.ledgerHash&&observed.metrics?.totalReturn===expected.metrics?.totalReturn&&observed.orders===expected.orders&&observed.fills===expected.fills;if(!match)throw new Error(`GATE6_CENTER_PARITY:${arm}`);return{arm,match,journalHash:observed.journalHash,ledgerHash:observed.ledgerHash,totalReturn:observed.metrics?.totalReturn,orders:observed.orders,fills:observed.fills}});
const report={schemaVersion:'dlv3.stage10-rd1.codex-fix-baseline-evidence.v1',seals,gate6DefaultCenterParity:parity,defaultWindow:'2021-10-01..2024-09-30',productionTouches:0};
writeFileSync(join(root,'result/baseline-parity-and-seals.json'),`${JSON.stringify(report,null,2)}\n`);console.log(JSON.stringify(report,null,2));
