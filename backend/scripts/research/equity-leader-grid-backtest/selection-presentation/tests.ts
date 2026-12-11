/** Small real-seal API controls. No fixture prices, scoring or economic modules. */
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { cpSync, linkSync, readFileSync, writeFileSync, renameSync, symlinkSync, mkdirSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { startResultsServer } from '../../../../src/research/equity-leader-grid-backtest/results-product/server.js';
import { readSelectionDiagnostic, SELECTION_PATH, SELECTION_SEAL } from '../../../../src/research/equity-leader-grid-backtest/results-product/selection-diagnostic.js';
import { legacyOptions } from './run.js';

const checks:{name:string;passed:boolean}[]=[];
function check(name:string,call:()=>void):void { call();checks.push({name,passed:true}); }
function copy(root:string,to:string):void { mkdirSync(to); for(const d of ['payload'])cpSync(join(root,d),join(to,d),{recursive:true,filter:(src,dest)=>{const s=lstatSync(src);if(s.isFile()){linkSync(src,dest);return false;}return true;}});linkSync(join(root,'MANIFEST.json'),join(to,'MANIFEST.json')); }
function replace(path:string,bytes:string):void { writeFileSync(path+'.new',bytes,{flag:'wx'});renameSync(path+'.new',path); }
function get(socketPath:string,path=SELECTION_PATH,method='GET'):Promise<{status:number;body:string}> {
  return new Promise((done,reject)=>{const r=request({socketPath,path,method},res=>{const parts:Buffer[]=[];res.on('data',b=>parts.push(b));res.on('end',()=>done({status:res.statusCode!,body:Buffer.concat(parts).toString()}));});r.on('error',reject);r.end();});
}
async function tests():Promise<void> {
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX,'offline-v1');
  const root='/work/selection',out='/work/controls';mkdirSync(out);
  try {
    const snapshot=readSelectionDiagnostic(root),v=snapshot.view;
    check('real seal gives independent identity and six plus 36 cells',()=>{assert.equal(v.identity.sealSha256,SELECTION_SEAL);assert.equal(v.metrics.filter(m=>m.decisionYear===null).length,6);assert.equal(v.metrics.length,42);assert.equal(v.comparison.length,1212);});
    check('projection equals original sealed JSON metrics/coverage/decision',()=>{for(const [field,file] of [['metrics','metrics'],['coverage','coverage'],['decision','decision']] as const){const value=JSON.parse(readFileSync(`${root}/payload/result/${file}.json`,'utf8'));assert.deepEqual(v[field],field==='metrics'?value.rows:value);}});
    check('read model is deeply frozen and never an economic result',()=>{assert(Object.isFrozen(v.metrics[0]));assert.equal(v.decision.economicQualification,false);assert(!('nav' in v));});
    for(const kind of ['pin','byte','extra','missing','symlink']){
      const bad=join(out,kind);copy(root,bad);
      if(kind==='pin')replace(join(bad,'MANIFEST.json'),'{}');
      if(kind==='byte')replace(join(bad,'payload/result/decision.json'),'{}');
      if(kind==='extra')writeFileSync(join(bad,'extra'),'x');
      if(kind==='missing')renameSync(join(bad,'payload/result/decision.json'),join(bad,'elsewhere'));
      if(kind==='symlink')symlinkSync(root,join(bad,'alias'));
      check(kind+' physical package is refused',()=>assert.throws(()=>readSelectionDiagnostic(bad)));
    }
    check('outside work rejected without opening target',()=>assert.throws(()=>readSelectionDiagnostic('/repo/backend/prisma/dev.db'),/OUTSIDE_WORK/));
    const opts=legacyOptions(),socketPath='/work/api.sock';
    const server=await startResultsServer({...opts,socketPath,selectionDiagnosticRoot:root});
    try {
      const good=await get(socketPath);check('actual Unix HTTP GET is exact projection below original bridge 1MiB limit',()=>{assert.equal(good.status,200);assert.deepEqual(JSON.parse(good.body),v);assert(Buffer.byteLength(good.body)<1024*1024)});
      const concurrent=await Promise.all([get(socketPath),get(socketPath)]);check('concurrent reads have identical verified snapshot',()=>assert.equal(concurrent[0]!.body,concurrent[1]!.body));
      for(const query of ['?x=1','?h=5&h=20','?','?file=/repo/backend/prisma/dev.db']) { const r=await get(socketPath,SELECTION_PATH+query);check('query '+query+' refused without data or private path',()=>{assert.equal(r.status,400);assert(!r.body.includes('metrics'));assert(!r.body.includes('/repo/'));}); }
      for(const method of ['POST','HEAD']){const r=await get(socketPath,SELECTION_PATH,method);check(method+' refused',()=>assert.equal(r.status,405));}
      const health=await get(socketPath,'/api/v1/research/equity-leader/health');check('old health keeps pinned identity',()=>{const b=JSON.parse(health.body);assert.equal(health.status,200);assert.equal(b.identity.packetManifestSha256,opts.expectedManifestSha256);});
      const catalog=await get(socketPath,'/api/v1/research/equity-leader/catalog');check('old catalog keeps seven profiles',()=>{const b=JSON.parse(catalog.body);assert.equal(catalog.status,200);assert.equal(b.catalog.profiles.length,7);});
      const oldPost=await get(socketPath,'/api/v1/research/equity-leader/health','POST');check('old write refusal remains 405',()=>assert.equal(oldPost.status,405));
    } finally {await server.close();}
    const absent=await startResultsServer({...opts,socketPath:'/work/absent.sock'});
    try{const r=await get(absent.socketPath);check('missing optional diagnostic is 503 no fallback',()=>{assert.equal(r.status,503);assert(!r.body.includes('metrics'));});}finally{await absent.close();}
    const changing=join(out,'changing');copy(root,changing);
    const changed=await startResultsServer({...opts,socketPath:'/work/changed.sock',selectionDiagnosticRoot:changing});
    try {replace(join(changing,'payload/result/decision.json'),'{}');const r=await get(changed.socketPath);check('post-load change is 409 with no stale data',()=>{assert.equal(r.status,409);assert.equal(JSON.parse(r.body).schemaVersion,'leader.selection-presentation.v1');assert(!r.body.includes('metrics'));});}finally{await changed.close();}
    writeFileSync(join(out,'api-view.json'),snapshot.body,{flag:'wx'});
    writeFileSync(join(out,'report.json'),JSON.stringify({status:'PASSED',checks,passed:checks.length,failed:0,projectionBytes:Buffer.byteLength(snapshot.body),researchRuns:0,productionAccess:false},null,2)+'\n',{flag:'wx'});
    console.log(JSON.stringify({status:'PASSED',passed:checks.length,projectionBytes:Buffer.byteLength(snapshot.body)}));
  }catch(e){writeFileSync(join(out,'failure.json'),JSON.stringify({status:'FAILED',checks,reason:String(e)},null,2)+'\n',{flag:'wx'});throw e;}
}
void tests().catch(e=>{console.error(String(e));process.exitCode=1});
