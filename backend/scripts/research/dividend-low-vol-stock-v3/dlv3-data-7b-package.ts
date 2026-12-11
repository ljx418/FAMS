#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildArtifactManifest } from '../../../src/research/dividend-low-vol-stock-v3/studies/artifact.js';

const argv=process.argv.slice(2);
const arg=(name:string):string=>{const i=argv.indexOf(`--${name}`);if(i<0||!argv[i+1])throw new Error(`missing --${name}`);return argv[i+1]!;};
const root=resolve(arg('root'));
const repo=resolve(dirname(fileURLToPath(import.meta.url)),'../../../../');
if(!/\/scratch\/DLV3-STAGE7B-C0-\d{8}T\d{6}Z-[A-Z0-9]+$/u.test(root))throw new Error(`STAGE7B_PACKAGE_PATH_UNSAFE: ${root}`);
const status=JSON.parse(readFileSync(join(root,'STATUS.json'),'utf8')) as {runId:string;status:string;artifactGeneration:string;parentArtifactHash:string};
if(status.status!=='DLV3_STAGE7_BLOCKED_DATA'&&status.status!=='DLV3_STAGE7_GATE7_CANDIDATE_AWAITING_CODEX')throw new Error(`STAGE7B_PACKAGE_STATUS_REFUSED: ${status.status}`);
const sha=(bytes:string|Buffer):string=>createHash('sha256').update(bytes).digest('hex');
const sourceFiles=[
  'backend/src/research/dividend-low-vol-stock-v3/studies/contracts.ts',
  'backend/src/research/dividend-low-vol-stock-v3/studies/statistics.ts',
  'backend/src/research/dividend-low-vol-stock-v3/studies/denominators.ts',
  'backend/src/research/dividend-low-vol-stock-v3/studies/input-adapter.ts',
  'backend/src/research/dividend-low-vol-stock-v3/studies/window-study.ts',
  'backend/src/research/dividend-low-vol-stock-v3/studies/analytics.ts',
  'backend/src/research/dividend-low-vol-stock-v3/studies/artifact.ts',
  'backend/src/research/dividend-low-vol-stock-v3/studies/counterfactual-replay.ts',
  'backend/src/research/dividend-low-vol-stock-v3/studies/replay-contracts.ts',
  'backend/src/research/dividend-low-vol-stock-v3/studies/operation-contract.ts',
  'backend/src/research/dividend-low-vol-stock-v3/release/strategy-release.ts',
  'backend/src/research/dividend-low-vol-stock-v3/ledger/p4-ledger.ts',
  'backend/src/services/research/dividendLowVolV3StudyService.ts',
  'backend/src/routes/researchDividendLowVolV3.ts',
  'backend/src/index.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-6-p4-run-engine.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-7b-generation2.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-7b-unit.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-7b-operation-component.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-7b-falsification.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-7b-verify.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-7b-package.ts',
  'backend/package.json',
  'backend/tsconfig.dlv3-scripts.json',
];
const sourceRoot=join(root,'source-surface');mkdirSync(sourceRoot,{recursive:false});
const sourceEntries=[];
for(const path of sourceFiles){const from=join(repo,path);const to=join(sourceRoot,path);mkdirSync(dirname(to),{recursive:true});copyFileSync(from,to);const bytes=readFileSync(to);sourceEntries.push({path,sha256:sha(bytes),bytes:bytes.length});}
sourceEntries.sort((a,b)=>a.path.localeCompare(b.path));
writeFileSync(join(root,'SOURCES_SHA256SUMS'),sourceEntries.map(row=>`${row.sha256}  source-surface/${row.path}`).join('\n')+'\n');

const generationRoot=join(root,'studies',status.runId,status.artifactGeneration);
const generationEntries=readdirSync(generationRoot,{recursive:true,withFileTypes:true}).filter(entry=>entry.isFile()).map(entry=>{
  const absolute=join(entry.parentPath,entry.name);const path=relative(generationRoot,absolute).replaceAll('\\','/');const bytes=readFileSync(absolute);return{path,sha256:sha(bytes),bytes:bytes.length};
});
const artifact=buildArtifactManifest({studyId:status.runId,generation:status.artifactGeneration,parentArtifactHash:status.parentArtifactHash,entries:generationEntries});
writeFileSync(join(generationRoot,'evidence-manifest.json'),`${JSON.stringify(artifact,null,2)}\n`);

const candidate={schemaVersion:'dlv3.stage7b-candidate.v2',runId:status.runId,status:status.status,attempt:'C0',artifactGeneration:status.artifactGeneration,parentArtifactHash:status.parentArtifactHash,implementationOwner:'Codex',sourceFileCount:sourceEntries.length,sourceTreeDigest:sha(JSON.stringify(sourceEntries)),artifactHash:artifact.artifactHash,holdoutReads:0,formalPublication:false,forbiddenActions:{networkAcquisition:0,productionDbWrites:0,frontendChanges:0,mcpChanges:0,brokerOrOrderActions:0,schemaMigrations:0}};
writeFileSync(join(root,'CANDIDATE.json'),`${JSON.stringify(candidate,null,2)}\n`);

function files(dir:string):string[]{const out:string[]=[];for(const entry of readdirSync(dir,{withFileTypes:true})){const path=join(dir,entry.name);if(entry.isSymbolicLink())throw new Error(`STAGE7B_PACKAGE_SYMLINK_REFUSED: ${path}`);if(entry.isDirectory())out.push(...files(path));else if(entry.isFile()&&entry.name!=='SHA256SUMS')out.push(path);}return out;}
const sealed=files(root).map(path=>{const bytes=readFileSync(path);return{path:relative(root,path).replaceAll('\\','/'),sha256:sha(bytes)}}).sort((a,b)=>a.path.localeCompare(b.path));
writeFileSync(join(root,'SHA256SUMS'),sealed.map(row=>`${row.sha256}  ${row.path}`).join('\n')+'\n');
for(const row of sealed){const path=join(root,row.path);if(!lstatSync(path).isFile()||sha(readFileSync(path))!==row.sha256)throw new Error(`STAGE7B_PACKAGE_POSTSEAL_MISMATCH: ${row.path}`);}
process.stdout.write(`${JSON.stringify({runId:status.runId,status:status.status,sealedFiles:sealed.length,sourceFiles:sourceEntries.length,artifactHash:artifact.artifactHash,sha256SumsSha256:sha(readFileSync(join(root,'SHA256SUMS')))},null,2)}\n`);
