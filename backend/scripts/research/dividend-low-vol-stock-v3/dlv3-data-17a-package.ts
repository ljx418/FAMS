#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';

const BACKEND=resolve(import.meta.dirname,'../../..'),WORKSPACE=resolve(BACKEND,'..'),DATA=resolve(BACKEND,'data/research/dividend-low-vol-stock-v3/stage17a/2010-2017');
const argument=(name:string)=>{const i=process.argv.indexOf(`--${name}`);if(i<0||!process.argv[i+1])throw new Error(`ARGUMENT_MISSING:${name}`);return resolve(process.argv[i+1]!)};
const output=argument('output'),result=argument('result'),verification=argument('verification');
if(existsSync(output)||!output.startsWith(resolve(BACKEND,'data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE17A-C0-')))throw new Error('STAGE17A_OUTPUT_PATH_INVALID');
const sha=(v:string|Buffer)=>createHash('sha256').update(v).digest('hex'),files=(root:string):string[]=>readdirSync(root,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(resolve(root,e.name)):e.isFile()?[resolve(root,e.name)]:[]);
mkdirSync(resolve(output,'evidence'),{recursive:true});
const unitOutput=execFileSync(process.execPath,['--import','tsx','scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-unit.ts'],{cwd:BACKEND,encoding:'utf8'});
const falsificationOutput=execFileSync(process.execPath,['--import','tsx','scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-falsification.ts'],{cwd:BACKEND,encoding:'utf8'});
writeFileSync(resolve(output,'evidence','unit.log'),unitOutput);writeFileSync(resolve(output,'evidence','falsification.json'),`${falsificationOutput.trim().split('\n').at(-1)}\n`);
const evidence:Array<[string,string]>=[
 [result,'qualification-result.json'],[verification,'independent-verification.json'],
 [resolve(DATA,'first-value-open-receipt.json'),'first-value-open-receipt.json'],[resolve(DATA,'physical-manifest.json'),'physical-manifest.json'],
 [resolve(DATA,'physical-acquisition-plan.v3.json'),'physical-acquisition-plan.json'],[resolve(DATA,'physical-acquisition-summary.json'),'physical-acquisition-summary.json'],
 [resolve(DATA,'metadata-request-plan.json'),'metadata-request-plan.json'],[resolve(DATA,'metadata-acquisition-summary.json'),'metadata-acquisition-summary.json'],
 [resolve(DATA,'work','determinism.json'),'determinism.json'],
 [resolve(DATA,'work','regression.json'),'regression.json'],
];
const failedVerifier=resolve(DATA,'work','independent-verification.json');
if(existsSync(failedVerifier))evidence.push([failedVerifier,'independent-verification-preflight-failed.json']);
for(const[src,name]of evidence)cpSync(src,resolve(output,'evidence',name));
const sourcePaths=[
 'backend/src/research/dividend-low-vol-stock-v3/qualification/contracts.ts','backend/src/research/dividend-low-vol-stock-v3/qualification/x2q.ts','backend/src/research/dividend-low-vol-stock-v3/qualification/metadata-plan.ts','backend/src/research/dividend-low-vol-stock-v3/qualification/replay.ts',
 'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-unit.ts','backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-falsification.ts','backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-freeze-metadata-plan.ts','backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-acquire-metadata.py','backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-freeze-physical-plan.ts','backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-supersede-physical-plan.ts','backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-finalize-physical-plan.ts','backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-acquire-physical.py','backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-first-open.ts','backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-run.ts','backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-verify.ts','backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-finalize-result.ts','backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-determinism.ts','backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-regression.ts','backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-package.ts','backend/package.json','backend/tsconfig.dlv3-scripts.json',
 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/60_STAGE17A_INDEPENDENT_QUALIFICATION_CONTRACT.md','docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/63_STAGE17A_C0_AUTHORIZATION_AND_HANDOFF.md','docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/66_STAGE17A_SOURCE_CAPABILITY_ADDENDUM.md'];
for(const path of sourcePaths){const target=resolve(output,'source-surface',path);mkdirSync(dirname(target),{recursive:true});cpSync(resolve(WORKSPACE,path),target)}
const sourceManifest=sourcePaths.map(path=>{const raw=readFileSync(resolve(WORKSPACE,path));return{path,bytes:raw.length,sha256:sha(raw)}});
writeFileSync(resolve(output,'SOURCES.json'),`${JSON.stringify({schemaVersion:'dlv3.stage17a-source-surface.v1',entries:sourceManifest},null,2)}\n`);
const qualification=JSON.parse(readFileSync(result,'utf8')),verify=JSON.parse(readFileSync(verification,'utf8'));
const terminal=qualification.status==='STAGE17A_REJECTED_ECONOMIC_AWAITING_HUMAN'?'STAGE17A_REJECTED_ECONOMIC_AWAITING_HUMAN':verify.status==='VERIFIED'?'STAGE17A_QUALIFICATION_CANDIDATE_AWAITING_CODEX':'STAGE17A_FAILED_CORRECTNESS';
const candidate={schemaVersion:'dlv3.stage17a-candidate.v1',stageId:'DLV3-STAGE17A',attempt:'C0',status:terminal,implementationOwner:'Codex',contractVersion:'dlv3.stage17a-independent-qualification.v1',resultSha256:sha(readFileSync(result)),verificationSha256:sha(readFileSync(verification)),physicalPlanSha256:'62b4e6fa99b58178b8dfa7f979ebf202b956c32f68553e796471f8e6b1d70c41',firstValueOpenCount:1,holdoutReads:0,productionTouches:0,mcpTouches:0,brokerTouches:0,orderTouches:0,sourceCount:sourceManifest.length,gateAccepted:false,gateAcceptedBy:null,stage17bEntryAllowed:false};
writeFileSync(resolve(output,'CANDIDATE.json'),`${JSON.stringify(candidate,null,2)}\n`);writeFileSync(resolve(output,'STATUS'),`${terminal}\n`);
const payload=files(output).filter(p=>!p.endsWith('SHA256SUMS')).map(p=>{const raw=readFileSync(p);return{path:relative(output,p).replaceAll('\\','/'),bytes:raw.length,sha256:sha(raw)}}).sort((a,b)=>a.path.localeCompare(b.path));
writeFileSync(resolve(output,'payload-manifest.json'),`${JSON.stringify({schemaVersion:'dlv3.stage17a-payload-manifest.v1',entries:payload,treeDigest:sha(JSON.stringify(payload))},null,2)}\n`);
const sealed=files(output).filter(p=>!p.endsWith('SHA256SUMS')).map(p=>`${sha(readFileSync(p))}  ${relative(output,p).replaceAll('\\','/')}`).sort();writeFileSync(resolve(output,'SHA256SUMS'),`${sealed.join('\n')}\n`);
console.log(JSON.stringify({status:terminal,output,files:sealed.length+1,sourceCount:sourceManifest.length,sha256sumsSha256:sha(readFileSync(resolve(output,'SHA256SUMS')))}));
