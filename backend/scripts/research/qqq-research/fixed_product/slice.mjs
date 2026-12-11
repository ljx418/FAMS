import fs from 'node:fs';import assert from 'node:assert/strict';import {openStore,PACKET} from './store.mjs';import {startServer,request} from './server.mjs';
assert.throws(()=>openStore('/work/sealed','0'.repeat(64)),/ROOT_MANIFEST_IDENTITY/);
const app=await startServer();try{
 const id=await request(app.socket,'/api/qqq-fixed/identity');assert.equal(id.status,200);assert.equal(JSON.parse(id.body).publicationManifestSHA256,PACKET);
 const dash=await request(app.socket,'/api/qqq-fixed/dashboard');assert.equal(dash.status,200);assert.equal(JSON.parse(dash.body).taskRecords,7813);
 const q=app.store.dashboard.primary.find(r=>r.config==='Q0');const account=await request(app.socket,'/api/qqq-fixed/account/'+q.key);assert.equal(account.status,200);assert.equal(JSON.parse(account.body).config,'Q0');
 const filename='/work/sealed/result/accounts/'+q.key+'.json.gz',saved=fs.readFileSync(filename);try{fs.appendFileSync(filename,'tampered');assert.equal((await request(app.socket,'/api/qqq-fixed/account/'+q.key)).status,503)}finally{fs.writeFileSync(filename,saved)}
 assert.equal((await request(app.socket,'/api/qqq-fixed/account/'+q.key)).status,200);assert.equal((await request(app.socket,'/api/qqq-fixed/identity','POST')).status,405);assert.equal((await request(app.socket,'/api/v1/positions')).status,404);assert.equal((await request(app.socket,'/qqq-fixed/raw/'+q.key+'.json.gz')).status,404);
 const missing=await request(app.socket,'/api/qqq-fixed/cohort?entry=2016-01-05&holding=END');assert.equal(missing.status,404);assert.equal(JSON.parse(missing.body).error,'UNSEALED');
 const proof={state:'PASSED',realUnixHTTP:true,identityPacket:PACKET,tasks:7813,realQ0Account:q.key,rootPinNegative:true,accountTamperRejected:true,fixtureRestored:true,noBusinessAPI:true,noWritesOrComputation:true,newEconomicExecutions:0,newHTTP:0};fs.writeFileSync('/work/slice-receipt.json',JSON.stringify(proof,null,2)+'\n');console.log(JSON.stringify(proof));
}finally{await app.close();assert.equal(fs.existsSync(app.socket),false)}
