import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {sha,physical,pinnedManifest,pinnedFile,PACKET} from './store.mjs';
const root='/work',stage=JSON.parse(fs.readFileSync('/repo/docs/audits/qqq-research/631_FIXED_PRODUCT_ATTEMPT_LEDGER.json')),mode=process.argv[2];
const map=dir=>{const out={};function walk(p,prefix=''){for(const e of fs.readdirSync(p,{withFileTypes:true})){const n=prefix+e.name;if(e.isDirectory())walk(p+'/'+e.name,n+'/');else{const b=fs.readFileSync(p+'/'+e.name);out[n]={bytes:b.length,sha256:sha(b)}}}}walk(dir);return out};
function check(){
 pinnedFile(root+'/backup','metadata.json',stage.backupOutcome.metadataSHA256);
 const cb=pinnedManifest(root+'/candidate',stage.candidate.manifestSHA256),cm=JSON.parse(cb);for(const [n,v] of Object.entries(cm.files))physical(root+'/candidate',n,v);
 const sb=pinnedManifest(root+'/sealed',PACKET),sm=JSON.parse(sb);let count=0;
 for(const [n,v] of Object.entries(sm.files)){if(!n.startsWith('result/')||n.startsWith('result/raw/'))continue;physical(root+'/sealed',n,v);if(++count%1000===0)console.log(JSON.stringify({phase:'SEALED_INPUT_READBACK',files:count}))}
 for(const [name,v] of Object.entries(stage.sourceIdentities))physical(root+'/evidence/source',name,v);
 for(const name of ['api','browser','slice','default-profile','backup-restore']){const r=JSON.parse(fs.readFileSync(root+'/evidence/'+name+'-receipt.json'));if(r.state!=='PASSED')throw Error('REQUIRED_EVIDENCE:'+name)}
 const review=JSON.parse(pinnedFile(root+'/evidence','independent-review.json',stage.finalReview.sha256)),closure=JSON.parse(pinnedFile(root+'/evidence','root-acceptance.json',stage.rootAcceptanceSHA256));
 const findings=review.mustFix||review.mustfix||[],ids=findings.map(f=>f.id).sort();if(closure.state!=='ACCEPTED_DEVELOPMENT_CANDIDATE'||closure.independentReviewSHA256!==stage.finalReview.sha256||closure.remainingMustFix.length||JSON.stringify([...closure.closedFindingIDs].sort())!==JSON.stringify(ids))throw Error('CONSOLIDATED_FINDING_CLOSURE');
 return {candidateManifestSHA256:sha(cb),dataManifestSHA256:sha(sb),normalBuildSHA256:cm.normalBuildSHA256,isolatedBuildSHA256:cm.isolatedBuildSHA256,sealedPublicFiles:count,liveDeployed:false,newHTTP:0,newEconomicExecutions:0,feesUSD:0};
}
if(mode==='seal'){
 const restore=spawnSync('/usr/bin/python3',['-I','-S','-B','/repo/backend/scripts/research/qqq-research/fixed_product/backup_verify.py'],{encoding:'utf8'});fs.writeFileSync('/work/backup-restore.stdout',restore.stdout||'');fs.writeFileSync('/work/backup-restore.stderr',restore.stderr||'');if(restore.status!==0)throw Error('BACKUP_RESTORE:'+restore.stderr);fs.copyFileSync('/work/backup-restore-receipt.json','/work/evidence/backup-restore-receipt.json');
 const proof=check(),files={};for(const folder of ['candidate','sealed','evidence','backup'])for(const [n,v] of Object.entries(map(root+'/'+folder)))files[folder+'/'+n]=v;
 const b=Buffer.from(JSON.stringify({schema:'qqq.fixed.product.publication.v1',stage:stage.stage,proof,files},null,2)+'\n');fs.writeFileSync('/work/manifest.json',b);const receipt={state:'PASSED',files:Object.keys(files).length,manifestSHA256:sha(b),...proof};fs.writeFileSync('/work/publication-receipt.json',JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));
}else if(mode==='readback'){
 const b=pinnedFile('/work/evidence','publication-manifest.json',stage.finalPublication.manifestSHA256),m=JSON.parse(b);
 for(const [n,v] of Object.entries(m.files))physical(root,n,v);
 for(const folder of ['candidate','sealed','backup','evidence']){const actual=Object.keys(map(root+'/'+folder)).map(n=>folder+'/'+n).filter(n=>n!=='evidence/publication-manifest.json').sort(),expected=Object.keys(m.files).filter(n=>n.startsWith(folder+'/')).sort();if(JSON.stringify(actual)!==JSON.stringify(expected))throw Error('EXACT_FILE_SET:'+folder)}
 const proof=check(),receipt={state:'PASSED',files:Object.keys(m.files).length,manifestSHA256:sha(b),freshNativeRoot:true,...proof};fs.writeFileSync('/work/readback-receipt.json',JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));
}else throw Error('FIXED_PUBLICATION_MODE');
