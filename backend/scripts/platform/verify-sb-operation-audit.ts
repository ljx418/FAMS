import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {writeFileSync} from 'node:fs'
import {Writable} from 'node:stream'
import {request as httpRequest} from 'node:http'
import Fastify from 'fastify'
import {makeCandidateFixture} from './verify-two-strategy-decisions.js'
import {AccountRepository,type TransactionClient} from '../../src/platform/account-context/repository.js'
import {TwoStrategyApplicationService} from '../../src/services/investment-workflow/twoStrategyApplicationService.js'
import {hash,executionBoundary} from '../../src/platform/account-context/contracts.js'
import {platformRequestSerializer} from '../../src/platform/account-context/operationDiagnostics.js'
import {createPlatformBrowserSessions} from '../../src/platform/account-context/entryGuard.js'
import {registerPlatformWorkflow} from '../../src/routes/platformWorkflow.js'
import {createNormalStdioProxy,normalStdioRequestIdOf} from '../../src/platform/account-context/normalStdioProxy.js'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js'
import {createTwoStrategyMcpServer} from '../../src/platform/account-context/mcpServer.js'
import {bindPlatformUseCases} from '../../src/platform/account-context/platformUseCases.js'

if(process.env.FAMS_RESEARCH_SANDBOX!=='platform-candidate-v1'||process.env.DATABASE_URL!=='file:/work/candidate/test.db')throw Error('ISOLATION_REQUIRED')
const mcpOnly=process.argv.includes('--mcp-only')
const resultName=mcpOnly?'operation-audit-mcp':'operation-audit'
const f=await makeCandidateFixture('operation-audit'),checks:Array<{id:string;passed:boolean}>=[],logs:string[]=[],queries:string[]=[]
let writes=0,transactions=0,now=new Date('2026-11-30T04:00:00Z')
const database:TransactionClient={
  $queryRawUnsafe:async<T>(sql:string,...args:any[])=>{queries.push(sql);return f.client.$queryRawUnsafe<T>(sql,...args)},
  $executeRawUnsafe:async(sql:string,...args:any[])=>{writes++;return f.client.$executeRawUnsafe(sql,...args)},
  $transaction:async(work,options)=>{transactions++;return f.client.$transaction(tx=>work(tx as any),options)},
}
const service=new TwoStrategyApplicationService(new AccountRepository(database),()=>now,f.sources,'synthetic_control')
const secret='synthetic-private-credential-marker',origin='http://127.0.0.1:4173'
const grants=new Map([[secret,f.principal],['synthetic-no-read-token',{...f.principal,scopes:new Set<string>(['platform:write'])}]])
const sink=new Writable({write(chunk,_encoding,done){logs.push(chunk.toString());done()}})
const app=Fastify({logger:{level:'info',stream:sink,serializers:{req:platformRequestSerializer},redact:['req.headers.authorization','req.headers.cookie']}})
const observe=Fastify({logger:{level:'info',stream:sink,serializers:{req:platformRequestSerializer}}})
const sessions=createPlatformBrowserSessions({cookieName:'audit_local',trustedOrigins:[origin],users:new Map(),localGrant:f.principal,clock:()=>now})
const prefix='/api/v1/platform-workflow/v2'
const headers={authorization:'Bearer '+secret,origin}
const receivedTargets:string[]=[]
const wireResponses:Array<{path:string;statusCode:number|undefined;code:string}>=[]
async function rawTarget(path:string,requestHeaders:Record<string,string>){
  return new Promise<{statusCode:number|undefined;headers:Record<string,string|string[]|undefined>;body:string}>((resolve,reject)=>{
    const request=httpRequest({host:'127.0.0.1',port:4173,path,method:'GET',headers:requestHeaders,agent:false},response=>{
      let body='';response.setEncoding('utf8');response.on('data',chunk=>{body+=chunk})
      response.on('end',()=>resolve({statusCode:response.statusCode,headers:response.headers,body}));response.on('error',reject)
    })
    request.setTimeout(5000,()=>request.destroy(Error('RAW_TARGET_TIMEOUT')));request.on('error',reject);request.end()
  })
}
const counts=async()=>{
  const values=await f.client.$queryRawUnsafe<any[]>('SELECT (SELECT count(*) FROM PlatformAccountAudit) AS audits,(SELECT count(*) FROM PlatformAccountCommand) AS commands,(SELECT count(*) FROM PlatformAccountContext) AS contexts')
  return values.map(r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,String(v)])))
}
async function get(path:string,custom:Record<string,string>=headers){return app.inject({method:'GET',url:prefix+path,headers:custom})}
async function insert(principalId:string,accountId:string,confirmation:string|null=null,action='previewFacts',rowid?:string){
  const id=randomUUID()
  await f.client.$executeRawUnsafe(`INSERT INTO PlatformAccountAudit(${rowid?'rowid,':''}id,principalId,accountId,action,payloadHash,beforeHash,afterHash,confirmationJson,recordedAt)
    VALUES(${rowid?'CAST(? AS INTEGER),':''}?,?,?,?,?,?,?,?,?)`,...(rowid?[rowid]:[]),id,principalId,accountId,action,hash('payload'),hash('before'),hash('before'),confirmation,now.toISOString())
  return id
}
async function verifyMcp(){
  const server=createTwoStrategyMcpServer(f.principal,service)
  const client=new Client({name:'synthetic-audit-discovery-control',version:'1.0.0'})
  const [clientTransport,serverTransport]=InMemoryTransport.createLinkedPair()
  const port=bindPlatformUseCases({application:service},f.principal)
  const before=await counts(),state=hash(await f.repository.read(f.principal.principalId,'account-a'))
  const w=writes,t=transactions
  try{
    await server.connect(serverTransport);await client.connect(clientTransport)
    const tools=await client.listTools()
    for(const name of ['platform_v2_data_operations','platform_v2_operation_audit']){
      const matches=tools.tools.filter(tool=>tool.name===name)
      assert.equal(matches.length,1,`MCP_READ_TOOL_MISSING_OR_DUPLICATED:${name}`)
      assert.equal(matches[0].annotations?.readOnlyHint,true)
    }
    checks.push({id:'mcp-real-sdk-discovers-exact-read-tools',passed:true})
    const directory=await client.callTool({name:'platform_v2_data_operations',arguments:{accountId:'account-a'}})
    assert.equal(directory.isError,undefined)
    assert.deepEqual(directory.structuredContent,await port.getDataOperations('account-a'))
    const audit=await client.callTool({name:'platform_v2_operation_audit',arguments:{accountId:'account-a'}})
    assert.equal(audit.isError,undefined)
    const direct=await port.getOperationAudit({accountId:'account-a'})
    assert.deepEqual(audit.structuredContent,direct);assert.ok(direct.items.length>0)
    const selected=direct.items.find(row=>row.payloadHash)!
    const query={accountId:'account-a',action:selected.action,payloadSha256:selected.payloadHash!,limit:1}
    const filtered=await client.callTool({name:'platform_v2_operation_audit',arguments:query})
    assert.equal(filtered.isError,undefined)
    const page=filtered.structuredContent as unknown as typeof direct
    assert.equal(page.items.length,1);assert.equal(page.items[0].payloadHash,selected.payloadHash)
    assert.equal(page.items[0].action,selected.action)
    assert.equal('confirmationJson' in page.items[0],false)
    assert.equal('result' in page.items[0],false)
    checks.push({id:'mcp-same-use-case-directory-audit-filter-and-redacted-projection',passed:true})
    for(const name of ['platform_v2_data_operations','platform_v2_operation_audit']){
      const foreign=await client.callTool({name,arguments:{accountId:'not-granted'}})
      assert.equal(foreign.isError,true)
    }
    for(const args of [{accountId:'account-a',sql:'SELECT PRIVATE'}, {accountId:'account-a',principalId:'foreign'},
      {accountId:'account-a',limit:101},{accountId:'account-a',cursor:'not-a-uuid'},
      {accountId:'account-a',payloadSha256:'abc'},{accountId:'account-a',action:'arbitrary_sql'}]){
      const invalid=await client.callTool({name:'platform_v2_operation_audit',arguments:args})
      assert.equal(invalid.isError,true)
    }
    const invalidDirectory=await client.callTool({name:'platform_v2_data_operations',arguments:{accountId:'account-a',sql:'SELECT PRIVATE'}})
    assert.equal(invalidDirectory.isError,true)
    checks.push({id:'mcp-scope-unknown-fields-and-invalid-audit-inputs-rejected',passed:true})
  }finally{await client.close();await server.close()}
  for(const variant of ['read-only','no-read','no-storage'] as const){
    const principal={...f.principal,scopes:new Set<string>(variant==='no-read'?[]:['platform:read'])}
    const server=createTwoStrategyMcpServer(principal,variant==='no-storage'?null:service)
    const client=new Client({name:'synthetic-audit-'+variant,version:'1.0.0'})
    const [ct,st]=InMemoryTransport.createLinkedPair()
    try{
      await server.connect(st);await client.connect(ct)
      const directory=await client.callTool({name:'platform_v2_data_operations',arguments:{accountId:'account-a'}})
      const audit=await client.callTool({name:'platform_v2_operation_audit',arguments:{accountId:'account-a'}})
      if(variant==='no-read'){
        assert.equal(directory.isError,true);assert.equal(audit.isError,true)
      }else{
        const content=directory.structuredContent as Record<string,unknown>|undefined
        assert.equal(directory.isError,undefined);assert.equal(content?.writeEnabled,false)
        assert.equal(content?.storageReady,variant!=='no-storage')
        if(variant==='no-storage'){
          assert.equal(audit.isError,true);assert.equal((audit.structuredContent as Record<string,unknown>|undefined)?.code,'PLATFORM_STORAGE_NOT_READY')
        }else assert.equal(audit.isError,undefined)
      }
      checks.push({id:'mcp-'+variant+'-capability-and-access-boundary',passed:true})
    }finally{await client.close();await server.close()}
  }
  assert.deepEqual(await counts(),before)
  assert.equal(hash(await f.repository.read(f.principal.principalId,'account-a')),state)
  assert.equal(writes,w);assert.equal(transactions,t)
  checks.push({id:'mcp-reads-do-not-write-context-command-audit-or-open-writer-transaction',passed:true})
}
try{
  if(mcpOnly)await verifyMcp()
  else{
  app.addHook('onRequest',async request=>{if(request.raw.url?.startsWith('http://'))receivedTargets.push(request.raw.url)})
  app.get('/legacy-log-control',async()=>({ok:true}))
  await registerPlatformWorkflow(app,service,grants,{trustedOrigins:[origin],sessionCookieName:null,...sessions},{runtime:{application:service},candidateMcp:false})
  await registerPlatformWorkflow(observe,null,grants,{trustedOrigins:[origin],sessionCookieName:null},{runtime:{application:null},candidateMcp:false})
  const before=await counts(),w=writes,t=transactions
  const directory=await get('/data-operations?accountId=account-a')
  assert.equal(directory.statusCode,200);assert.equal(directory.json().writeEnabled,true)
  const listed=await get('/operation-audit?accountId=account-a',{...headers,'request-id':'PRIVATE_HEADER_MARKER'});assert.equal(listed.statusCode,200)
  assert.deepEqual(listed.json().executionBoundary,executionBoundary)
  assert.deepEqual(await counts(),before);assert.equal(writes,w);assert.equal(transactions,t)
  const noStorage=await observe.inject({method:'GET',url:prefix+'/data-operations?accountId=account-a',headers})
  assert.equal(noStorage.statusCode,200);assert.equal(noStorage.json().storageReady,false);assert.equal(noStorage.json().writeEnabled,false)
  assert.equal((await observe.inject({method:'GET',url:prefix+'/operation-audit?accountId=account-a',headers})).statusCode,503)
  for(const query of ['','?accountId=account-a&limit=101','?accountId=account-a&extra=PRIVATE_QUERY_MARKER','?accountId=account-a&cursor=bad']){
    const invalid=await observe.inject({method:'GET',url:prefix+'/operation-audit'+query,headers})
    assert.equal(invalid.statusCode,409);assert.equal(invalid.json().code,'PLATFORM_REQUEST_INVALID')
  }
  checks.push({id:'read-only-no-writer-and-observe-directory',passed:true})
  for(const path of ['/operation-audit?accountId=not-granted','/operation-audit?accountId=account-a&limit=101',
    '/operation-audit?accountId=account-a&sql=PRIVATE_QUERY_MARKER','/operation-audit?accountId=account-a&cursor=not-a-cursor']){
    assert.ok((await get(path)).statusCode>=400)
  }
  assert.equal((await get('/operation-audit?accountId=account-a',{authorization:'Bearer synthetic-no-read-token',origin})).statusCode,403)
  const unauthenticated=await get('/operation-audit?accountId=account-a&extra=PRIVATE_QUERY_MARKER',{'request-id':'PRIVATE_HEADER_MARKER'} as unknown as typeof headers)
  assert.equal(unauthenticated.statusCode,401);assert.match(String(unauthenticated.headers['x-fams-request-id']),/^[a-f0-9-]{36}$/)
  checks.push({id:'strict-input-and-early-scope-refusal',passed:true})
  const ctx=await f.repository.read(f.principal.principalId,'account-a')
  const command={...await f.request('account-a','previewFacts',ctx.snapshot),confirmation:{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:'PRIVATE_CONFIRMATION_MARKER'}}
  const sent=await app.inject({method:'POST',url:'/api/v1/platform-workflow/actions',headers,payload:command})
  assert.equal(sent.statusCode,200)
  const countAfter=await counts(),replay=await app.inject({method:'POST',url:'/api/v1/platform-workflow/actions',headers,payload:command})
  assert.equal(replay.statusCode,200);assert.deepEqual(replay.json(),sent.json());assert.deepEqual(await counts(),countAfter)
  assert.notEqual(sent.headers['x-fams-request-id'],replay.headers['x-fams-request-id'])
  const audit=await get('/operation-audit?accountId=account-a&action=previewFacts&payloadSha256='+command.payloadSha256)
  assert.equal(audit.statusCode,200);const matching=audit.json().items.find((r:any)=>r.confirmationSource==='agent_reported')
  assert.ok(matching);assert.equal(matching.contextChanged,false);assert.equal(matching.confirmationPresent,true)
  assert.equal(audit.body.includes('PRIVATE_CONFIRMATION_MARKER'),false);assert.equal(matching.requestId,null)
  const failed={...command,idempotencyKey:randomUUID(),expectedSnapshotVersion:9999}
  assert.equal((await app.inject({method:'POST',url:'/api/v1/platform-workflow/actions',headers,payload:failed})).statusCode,409)
  assert.deepEqual(await counts(),countAfter)
  checks.push({id:'http-command-audit-link-preview-replay-and-rollback',passed:true})
  const pagePrincipal={principalId:'synthetic-paging',accountIds:new Set(['target']),scopes:new Set(['platform:read'])}
  const expected:string[]=[]
  for(let i=0;i<1502;i++){const own=i===0||i>=1481;const id=await insert(own?pagePrincipal.principalId:'synthetic-other',own?'target':'other',own?null:'{"userEvidenceRef":"PRIVATE_OTHER_MARKER"}')
    if(own)expected.unshift(id)}
  const all:string[]=[],first=await service.getOperationAudit(pagePrincipal,{accountId:'target',limit:20})
  assert.equal(first.items.length,20);all.push(...first.items.map(r=>r.id));assert.ok(first.nextCursor)
  assert.match(first.nextCursor!,/^[a-f0-9-]{36}$/)
  const appended=await insert(pagePrincipal.principalId,'target')
  let cursor:string|null=first.nextCursor,emptyContinue=false
  while(cursor){const value=await service.getOperationAudit(pagePrincipal,{accountId:'target',limit:20,cursor})
    if(!value.items.length&&value.nextCursor)emptyContinue=true
    all.push(...value.items.map(r=>r.id));cursor=value.nextCursor}
  assert.deepEqual(all,expected);assert.equal(emptyContinue,true);assert.equal(new Set(all).size,all.length)
  assert.equal((await service.getOperationAudit(pagePrincipal,{accountId:'target',limit:1})).items[0].id,appended)
  await assert.rejects(service.getOperationAudit(pagePrincipal,{accountId:'target',cursor:first.nextCursor!,action:'confirmFacts'}),/CURSOR_INVALID/)
  const sql=queries.find(q=>q.includes('WITH audit_window AS MATERIALIZED'))!
  assert.ok(sql.includes('LIMIT 500'));assert.equal(sql.includes('COUNT'),false)
  const plan=await f.client.$queryRawUnsafe<any[]>('EXPLAIN QUERY PLAN '+sql,'9223372036854775807',pagePrincipal.principalId,'target')
  assert.match(plan.map(r=>r.detail).join(' '),/MATERIALIZE audit_window/)
  checks.push({id:'bounded-physical-pagination-sparse-empty-page-append-and-query-plan',passed:true})
  const highPrincipal={...pagePrincipal,principalId:'synthetic-big-rowid'}
  const high1=await insert(highPrincipal.principalId,'target',null,'previewFacts','9007199254740993')
  const high2=await insert(highPrincipal.principalId,'target','not-valid-json','previewFacts','9007199254740994')
  const highPage=await service.getOperationAudit(highPrincipal,{accountId:'target',limit:1})
  assert.equal(highPage.items[0].id,high2);assert.equal(highPage.items[0].confirmationPresent,null)
  assert.equal((await service.getOperationAudit(highPrincipal,{accountId:'target',limit:1,cursor:highPage.nextCursor!})).items[0].id,high1)
  now=new Date(now.getTime()+16*60_000)
  await assert.rejects(service.getOperationAudit(highPrincipal,{accountId:'target',cursor:highPage.nextCursor!}),/CURSOR_INVALID/)
  checks.push({id:'64bit-cursor-expiry-and-malformed-confirmation',passed:true})
  await app.listen({host:'127.0.0.1',port:4173})
  const absoluteTargets=[origin+prefix+'/data-operations?accountId=account-a',
    origin+'/%61pi/v1/platform-workflow/v2/data-operations?accountId=account-a',
    origin+prefix+'/operation-audit?accountId=account-a&extra=PRIVATE_ABSOLUTE_QUERY_MARKER']
  const absoluteIds:string[]=[]
  for(const [index,target]of absoluteTargets.entries()){
    const response=await rawTarget(target,{...headers,'request-id':'PRIVATE_ABSOLUTE_ID_MARKER'})
    wireResponses.push({path:target,statusCode:response.statusCode,code:JSON.parse(response.body).code})
    assert.equal(response.statusCode,409,response.body)
    assert.equal(JSON.parse(response.body).code,index===2?'PLATFORM_REQUEST_INVALID':'AUTHENTICATION_REQUIRED','preserve existing fail-closed absolute-target guard behavior')
    absoluteIds.push(String(response.headers['x-fams-request-id']))
  }
  const absoluteEarly=await rawTarget(absoluteTargets[2],{'request-id':'PRIVATE_ABSOLUTE_ID_MARKER'})
  wireResponses.push({path:absoluteTargets[2],statusCode:absoluteEarly.statusCode,code:JSON.parse(absoluteEarly.body).code})
  assert.equal(absoluteEarly.statusCode,409);assert.equal(JSON.parse(absoluteEarly.body).code,'PLATFORM_REQUEST_INVALID')
  absoluteIds.push(String(absoluteEarly.headers['x-fams-request-id']))
  assert.deepEqual(receivedTargets,[...absoluteTargets,absoluteTargets[2]],'actual wire targets retain absolute and encoded forms')
  const proxy=await createNormalStdioProxy({base:origin,bearer:secret,expectedPrincipalId:f.principal.principalId,accounts:['account-a','account-b'],write:false})
  assert.equal((await proxy.getDataOperations('account-a')).writeEnabled,false)
  const sdkAudit=await proxy.getOperationAudit({accountId:'account-a'})
  assert.equal(sdkAudit.accountId,'account-a');assert.match(normalStdioRequestIdOf(sdkAudit)!,/^[a-f0-9-]{36}$/)
  await assert.rejects(proxy.getDataOperations('not-granted'),/ACCOUNT_MISMATCH/)
  checks.push({id:'normal-sdk-same-scope-and-write-downgrade',passed:true})
  const malformed=await app.inject({method:'POST',url:prefix+'/actions?private=PRIVATE_QUERY_MARKER',headers,
    payload:{schemaVersion:'fams.account-command.v2',private:'PRIVATE_BODY_MARKER'}})
  assert.equal(malformed.statusCode,409)
  const localRefused=await app.inject({method:'POST',url:prefix+'/session/local',headers:{origin,'request-id':'PRIVATE_HEADER_MARKER'},payload:{}})
  assert.equal(localRefused.statusCode,403);assert.equal(localRefused.json().code,'LOCAL_SESSION_REFUSED')
  const legacy=await app.inject({method:'GET',url:'/legacy-log-control',headers:{'request-id':'LEGACY_FIXED_ID'}})
  assert.equal(legacy.statusCode,200)
  await new Promise(resolve=>setImmediate(resolve))
  const text=logs.join('')
  const records=text.split('\n').filter(Boolean).map(line=>JSON.parse(line)),events=records.filter(r=>r.event==='platform_operation')
  writeFileSync('/work/results/operation-audit-log-snapshot.json',JSON.stringify({syntheticOnly:true,records},null,2))
  for(const privateText of [secret,'PRIVATE_QUERY_MARKER','PRIVATE_CONFIRMATION_MARKER','PRIVATE_OTHER_MARKER','PRIVATE_BODY_MARKER','PRIVATE_HEADER_MARKER','PRIVATE_ABSOLUTE_QUERY_MARKER','PRIVATE_ABSOLUTE_ID_MARKER'])assert.equal(text.includes(privateText),false,privateText)
  assert.ok(events.some(e=>e.statusCode===401&&e.code==='MCP_BEARER_TOKEN_INVALID'))
  assert.ok(events.some(e=>e.action==='previewFacts'&&e.payloadSha256===command.payloadSha256))
  assert.ok(events.some(e=>e.statusCode===409&&e.code==='VERSION_CONFLICT'))
  assert.ok(events.some(e=>e.statusCode===503&&e.code==='PLATFORM_STORAGE_NOT_READY'))
  assert.ok(events.some(e=>e.statusCode===403&&e.code==='LOCAL_SESSION_REFUSED'))
  for(const event of events){assert.equal(event.reqId,event.requestId);assert.match(event.reqId,/^[a-f0-9-]{36}$/)}
  assert.ok(records.some(e=>e.reqId==='LEGACY_FIXED_ID'&&e.req?.url==='/legacy-log-control'),'non-platform logger policy is unchanged')
  assert.ok(records.some(e=>e.reqId===listed.headers['x-fams-request-id']&&e.req?.url==='[platform-workflow]'))
  for(const id of absoluteIds){
    assert.match(id,/^[a-f0-9-]{36}$/)
    assert.ok(records.some(e=>e.reqId===id&&e.req?.url==='[platform-workflow]'))
    assert.ok(events.some(e=>e.reqId===id&&e.requestId===id))
  }
  checks.push({id:'wire-absolute-and-encoded-targets-redact-query-and-client-id-before-default-log',passed:true})
  checks.push({id:'actual-default-and-domain-logs-redact-private-values-and-link-request',passed:true})
  writeFileSync('/work/results/operation-audit-log-control.json',JSON.stringify({domainEvents:events,privateMarkersAbsent:true,
    wireTargetsPreserved:receivedTargets.length===4,absoluteAndEncodedTargets:4},null,2))
  }
}catch(e){process.exitCode=1;writeFileSync('/work/results/'+resultName+'-failure.json',JSON.stringify({error:String(e),stack:(e as Error).stack}));console.error(e)}
finally{await app.close();await observe.close();sessions.close();await service.close();await f.close();
  writeFileSync('/work/results/operation-audit-wire-target-control.json',JSON.stringify({syntheticOnly:true,receivedTargets,wireResponses},null,2))
  writeFileSync('/work/results/operation-audit-log-snapshot.json',JSON.stringify({syntheticOnly:true,records:logs.join('').split('\n').filter(Boolean).map(line=>JSON.parse(line))},null,2))
  writeFileSync('/work/results/'+resultName+'.json',JSON.stringify({status:process.exitCode?'failed':'passed',scope:mcpOnly?'mcp-read-tool-discovery-and-same-use-case-only':'original-http-sdk-audit',checks,clientClosed:true,applicationClosed:true,syntheticOnly:true,productionTouched:false},null,2));console.log(JSON.stringify({checks,status:process.exitCode?'failed':'passed'}))}
