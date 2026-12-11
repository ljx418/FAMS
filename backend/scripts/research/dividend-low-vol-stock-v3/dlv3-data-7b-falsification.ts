#!/usr/bin/env node
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { buildArtifactManifest, resolveArtifactDownload } from '../../../src/research/dividend-low-vol-stock-v3/studies/artifact.js';
import { buildParameterDenominator, buildTimeDenominators } from '../../../src/research/dividend-low-vol-stock-v3/studies/denominators.js';
import { createStage7bInputAdapter } from '../../../src/research/dividend-low-vol-stock-v3/studies/input-adapter.js';
import { neweyWestSharpe, ordinarySharpe } from '../../../src/research/dividend-low-vol-stock-v3/studies/statistics.js';
import { freezeStrategyRelease, transitionRelease } from '../../../src/research/dividend-low-vol-stock-v3/release/strategy-release.js';
import { DividendLowVolV3StudyService } from '../../../src/services/research/dividendLowVolV3StudyService.js';
import { assertClientIdempotencyCompatible, planPartialStudyRetry } from '../../../src/research/dividend-low-vol-stock-v3/studies/operation-contract.js';

const sha=(value:string|Buffer):string=>createHash('sha256').update(value).digest('hex');
type Case={id:string;guard:string;run:()=>void};
const cases:Case[]=[];
const add=(id:string,guard:string,run:()=>void):void=>{cases.push({id,guard,run});};

function fixture(){
  const root=mkdtempSync(join(tmpdir(),'dlv3-stage7b-negative-'));
  const body=`${JSON.stringify({rows:[{date:'2024-09-30',value:1}]})}\n`;
  writeFileSync(join(root,'value.json'),body);
  return {root,body,file:{relativePath:'value.json',sha256:sha(body),minDate:'2024-09-30',maxDate:'2024-09-30',rowCount:1,purpose:'test'}};
}

add('N01','STAGE7B_INPUT_IDENTITY_MISMATCH',()=>{const f=fixture();const adapter=createStage7bInputAdapter({root:f.root,rootTreeDigest:'a'.repeat(64),latestAllowedDate:'2024-09-30',files:[{...f.file,sha256:'0'.repeat(64)}]});assert.throws(()=>adapter.readJson('value.json','test'),/STAGE7B_INPUT_IDENTITY_MISMATCH/u);});
add('N02','STAGE7B_INPUT_IDENTITY_MISMATCH',()=>{const f=fixture();const adapter=createStage7bInputAdapter({root:f.root,rootTreeDigest:'a'.repeat(64),latestAllowedDate:'2024-09-30',files:[{...f.file,rowCount:2}]});assert.throws(()=>adapter.readJson('value.json','test'),/STAGE7B_INPUT_IDENTITY_MISMATCH/u);});
add('N03','STAGE7B_VALUE_OPEN_FORBIDDEN',()=>{const f=fixture();const adapter=createStage7bInputAdapter({root:f.root,rootTreeDigest:'a'.repeat(64),latestAllowedDate:'2024-09-30',files:[f.file]});assert.throws(()=>adapter.readJson('value.json','wrong-purpose'),/STAGE7B_VALUE_OPEN_FORBIDDEN/u);});
add('N04','STAGE7B_HOLDOUT_READ_FORBIDDEN',()=>{const f=fixture();const adapter=createStage7bInputAdapter({root:f.root,rootTreeDigest:'a'.repeat(64),latestAllowedDate:'2024-09-30',files:[{...f.file,minDate:'2025-10-01',maxDate:'2025-10-01'}]});assert.throws(()=>adapter.readJson('value.json','test'),/STAGE7B_HOLDOUT_READ_FORBIDDEN/u);assert.equal(adapter.counters().holdoutReads,1);});
add('N05','STAGE7B_VALUE_OPEN_FORBIDDEN',()=>{const f=fixture();const adapter=createStage7bInputAdapter({root:f.root,rootTreeDigest:'a'.repeat(64),latestAllowedDate:'2024-09-30',files:[f.file]});assert.throws(()=>adapter.readJson('../value.json','test'),/STAGE7B_VALUE_OPEN_FORBIDDEN/u);});
add('N06','STAGE7B_VALUE_OPEN_FORBIDDEN',()=>{const f=fixture();mkdirSync(join(f.root,'inside'));symlinkSync(join(f.root,'value.json'),join(f.root,'inside','link.json'));const linked={...f.file,relativePath:'inside/link.json'};const adapter=createStage7bInputAdapter({root:f.root,rootTreeDigest:'a'.repeat(64),latestAllowedDate:'2024-09-30',files:[linked]});assert.throws(()=>adapter.readJson('inside/link.json','test'),/STAGE7B_VALUE_OPEN_FORBIDDEN/u);});
add('N07','STAGE7B_DENOMINATOR_MISMATCH',()=>assert.throws(()=>buildTimeDenominators(['2024-01-02','2024-01-02']),/STAGE7B_DENOMINATOR_MISMATCH/u));
add('N08','EXACT_PARAMETER_DENOMINATOR',()=>{const set=buildParameterDenominator();assert.equal(set.expectedCount,99);assert.equal(new Set(set.identities.map(row=>row.identity)).size,99);});
add('N09','ZERO_VARIANCE',()=>assert.equal(ordinarySharpe(Array(252).fill(0.001)).reason,'ZERO_VARIANCE'));
add('N10','NON_POSITIVE_LONG_RUN_VARIANCE',()=>assert.equal(neweyWestSharpe(Array(252).fill(0)).reason,'NON_POSITIVE_LONG_RUN_VARIANCE'));
add('N11','STAGE7B_TRANSITION_CONFLICT',()=>{const release=freezeStrategyRelease({strategyType:'dividend_low_vol_stock_v3',version:'x',protocolHash:'a'.repeat(64),researchContractHash:'b'.repeat(64),inputTreeDigest:'c'.repeat(64),bundle:{}});assert.throws(()=>transitionRelease({release,current:'draft',target:'shadow_active',actor:'user',reason:'invalid jump',expectedPreviousEventHash:null,observedPreviousEventHash:null}),/STAGE7B_TRANSITION_CONFLICT/u);});
add('N12','STAGE7B_ARTIFACT_PATH_FORBIDDEN',()=>{const root=mkdtempSync(join(tmpdir(),'dlv3-stage7b-artifact-'));writeFileSync(join(root,'sealed.json'),'{}');const manifest=buildArtifactManifest({studyId:'s',generation:'generation-0001',parentArtifactHash:null,entries:[{path:'sealed.json',sha256:sha('{}'),bytes:2}]});assert.throws(()=>resolveArtifactDownload(root,manifest,'../sealed.json'),/STAGE7B_ARTIFACT_PATH_FORBIDDEN/u);});
add('N13','STAGE7B_USER_SCOPE_REQUIRED',()=>{const service=new DividendLowVolV3StudyService('/unused');assert.throws(()=>service.operationIdentity('',{releaseAuditHash:'a',researchContractHash:'b',inputSnapshotHash:'c',asOf:'2024-09-30'}),/STAGE7B_USER_SCOPE_REQUIRED/u);});
add('N14','USER_SCOPED_IDEMPOTENCY',()=>{const service=new DividendLowVolV3StudyService('/unused');const input={releaseAuditHash:'a',researchContractHash:'b',inputSnapshotHash:'c',asOf:'2024-09-30'};assert.notEqual(service.operationIdentity('u1',input),service.operationIdentity('u2',input));});
add('N15','STAGE7B_IDEMPOTENCY_CONFLICT',()=>assert.throws(()=>assertClientIdempotencyCompatible({clientIdempotencyKey:'same-client-key',canonicalBodyHash:'a'},{clientIdempotencyKey:'same-client-key',canonicalBodyHash:'b'}),/STAGE7B_IDEMPOTENCY_CONFLICT/u));
add('N16','STAGE7B_MANIFEST_MISMATCH',()=>assert.throws(()=>planPartialStudyRetry({userId:'u1',parentOperationId:'op1',parentStatus:'partial',parentArtifactHash:'a'.repeat(64),parentGeneration:'generation-0002',shards:[{identity:'successful',status:'completed',contentHash:null},{identity:'failed',status:'failed',contentHash:null}]}),/STAGE7B_MANIFEST_MISMATCH/u));

const results=[];let failed=0;
for(const item of cases){try{item.run();results.push({id:item.id,guard:item.guard,faultObserved:true,status:'pass'});}catch(error){failed+=1;results.push({id:item.id,guard:item.guard,status:'fail',error:error instanceof Error?error.message:String(error)});}}
const report={schemaVersion:'dlv3.stage7b-falsification.v1',total:cases.length,passed:cases.length-failed,failed,skipped:0,results};
const outputIndex=process.argv.indexOf('--output');
if(outputIndex>=0&&process.argv[outputIndex+1])writeFileSync(process.argv[outputIndex+1]!,`${JSON.stringify(report,null,2)}\n`);
process.stdout.write(`${JSON.stringify(report,null,2)}\n`);
process.exitCode=failed===0?0:1;
