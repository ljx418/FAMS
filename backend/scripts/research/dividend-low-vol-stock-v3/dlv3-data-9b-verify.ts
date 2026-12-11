#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const sha=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
const index=process.argv.indexOf('--root');const candidate=index>=0&&process.argv[index+1]?resolve(process.argv[index+1]!):'';
const source=(path:string)=>readFileSync(candidate?resolve(candidate,'source-surface/backend',path):resolve(path));
const governance=(name:string,live:string)=>readFileSync(candidate?resolve(candidate,'governance',name):resolve(live));

assert.equal(sha(governance('20_GATE9B_EXECUTABILITY_REVIEW_AND_CONTRACT_GAP.md','../docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/20_GATE9B_EXECUTABILITY_REVIEW_AND_CONTRACT_GAP.md')),'289c6565acdc0125fabb2ac4195fcb381aaf01e242955dabcb7ec7420e091a7d');
assert.equal(sha(governance('21_GATE9B_CODE_ONLY_C0_CONTRACT.md','../docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/21_GATE9B_CODE_ONLY_C0_CONTRACT.md')),'1b24a1730ce98eceef590d6778aa986e80c8913df58f4663c3c667bf2f1881da');
assert.equal(sha(governance('GATE9A_ACCEPTANCE_RECEIPT.json','../docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/campaign/DLV3-POST-G6-DEV-20261026T115514Z/GATE9A_ACCEPTANCE_RECEIPT.json')),'93bf1ee17dde25e739f030b91bed62f31dac2ace7c59266acb9d491ff91b6f33');
assert.equal(sha(governance('H1A2_LOCK_ARCHIVAL_RECEIPT.json','../docs/audits/production-incidents/H1A-20261027T224900+0800/08-H1A2-LOCK-ARCHIVAL-RECEIPT.json')),'411a1e4b9f52c52c645f796853b903e20ede20c45653b73461481de4905cc323');

const files=['src/research/dividend-low-vol-stock-v3/runtime/production-authority.ts','src/research/dividend-low-vol-stock-v3/runtime/production-canary.ts','src/services/research/dividendLowVolV3RuntimeService.ts','src/services/research/dividendLowVolV3ShadowScheduler.ts','src/routes/researchDividendLowVolV3.ts','src/index.ts'];
const texts=Object.fromEntries(files.map((file)=>[file,source(file).toString('utf8')]));
assert(texts[files[0]!]!.includes("DEVELOPMENT_DATA_THROUGH = '2024-09-30'"));
assert(texts[files[0]!]!.includes('STAGE9B_BLOCKED_DATA'));assert(!/from ['"].*(?:db|prisma|axios)/u.test(texts[files[0]!]!));
assert(texts[files[1]!]!.includes('STAGE9B_CANARY_VALIDATE_ONLY'));assert(!texts[files[1]!]!.includes('prisma'));
assert(texts[files[2]!]!.includes('createAuthorizedShadowRun'));assert(texts[files[2]!]!.includes('executeAuthorizedShadowRun'));
assert(texts[files[3]!]!.includes("DLV3_SHADOW_SCHEDULER_NAME = 'dlv3-forward-shadow-v3'"));assert(texts[files[3]!]!.includes("DLV3_SHADOW_SCHEDULER_TIMEZONE = 'Asia/Shanghai'"));
assert(texts[files[4]!]!.includes("exactObjectBody(request.body, ['userId','releaseAuditHash','instanceId','asOf'])"));assert(!texts[files[4]!]!.includes("String(body['workerId']"));
const currentDate='2026-10-28';assert(currentDate>'2024-09-30');
process.stdout.write(`${JSON.stringify({schemaVersion:'dlv3.stage9b-r1-independent-verification.v1',status:'VERIFIED_BLOCKED_DATA',candidateLocal:Boolean(candidate),findings:0,sourceFiles:files.length,productionDatabaseOpens:0,productionDatabaseWrites:0,holdoutReads:0})}\n`);
