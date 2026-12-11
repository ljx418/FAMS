import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
export const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
export const PACKET='894bbe7c0107de285140921723f39bdb90994902cecff05ccb0feebf272b71bc';
function regularBytes(root,name){
 if(typeof name!=='string'||name.startsWith('/')||name.split('/').some(p=>!p||p==='.'||p==='..'))throw Error('SEALED_PATH');
 const filename=path.resolve(root,name);if(fs.realpathSync(filename)!==filename)throw Error('SEALED_LINK');
 const fd=fs.openSync(filename,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);try{const s=fs.fstatSync(fd);if(!s.isFile()||s.nlink!==1)throw Error('SEALED_FILE');return fs.readFileSync(fd)}finally{fs.closeSync(fd)}
}
export function pinnedFile(root,name,expected){
 if(!/^[a-f0-9]{64}$/.test(expected||''))throw Error('ROOT_MANIFEST_IDENTITY');const b=regularBytes(root,name);if(sha(b)!==expected)throw Error('ROOT_MANIFEST_IDENTITY');return b;
}
export const pinnedManifest=(root,expected)=>pinnedFile(root,'manifest.json',expected);
export function physical(root,name,meta){
 if(!meta)throw Error('SEALED_METADATA');const b=regularBytes(root,name);if(b.length!==meta.bytes||sha(b)!==meta.sha256)throw Error('SEALED_HASH_DRIFT');return b;
}
export function openStore(root='/work/sealed',expected=PACKET){
 if(expected!==PACKET)throw Error('ROOT_MANIFEST_IDENTITY');const manifestBytes=pinnedManifest(root,expected);
 const manifest=JSON.parse(manifestBytes);if(manifest.stage!=='QQQ-FIXED-VALIDATION-618'||manifest.inputManifestSHA256!=='e150521daf3c121523cd67c66f29072bda82ce53fff08e226f20dc87aa4a26d6')throw Error('INPUT_SCOPE');
 const read=n=>{pinnedManifest(root,expected);return physical(root,n,manifest.files[n])};
 const dashboard=JSON.parse(read('result/dashboard.json')),cohorts=JSON.parse(read('result/cohorts.json'));
 if(dashboard.profileDefinitions!==13||dashboard.taskRecords!==7813||dashboard.canonicalAccounts!==6864||dashboard.formalF!==false)throw Error('RESEARCH_DENOMINATORS');
 const accounts=new Map(read('result/canonical-index.jsonl').toString().trim().split('\n').map(s=>{const a=JSON.parse(s);if(a.projectedPath!=='accounts/'+a.key+'.json.gz'||manifest.files['result/'+a.projectedPath]?.sha256!==a.projectedSHA256)throw Error('ACCOUNT_BINDING');return[a.key,a]}));
 read('result/research-report.md');read('result/strategy-descriptions.json');read('result/descriptive-gates.json');
 return {root,manifest,read,dashboard,cohorts,accounts,identity:{stage:'QQQ-FIXED-PRODUCT-628',publicationManifestSHA256:PACKET,inputManifestSHA256:manifest.inputManifestSHA256,profiles:13,taskRecords:7813,canonicalAccounts:6864,dataQualification:'Research R',formalF:false,economicPromotionAccepted:false,liveHumanAcceptanceReady:false}};
}
