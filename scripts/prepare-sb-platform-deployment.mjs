import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

// Preparation only: fixed source copies and startup controls. No application import,
// database, service, mount, credential change, strategy run or production install.
const original='/home/administrator/.local/share/fams-research/jobs/fams-sb-attachment-consumption-20261128'
const target='/home/administrator/.local/share/fams-platform/sb-20261128-v1'
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex')
function physical(filename,directory=false){
  if(fs.realpathSync(filename)!==filename)throw Error('SOURCE_LINK_REFUSED')
  const stat=fs.lstatSync(filename)
  if(directory?!stat.isDirectory():!stat.isFile()||stat.nlink!==1)throw Error('SOURCE_TYPE_REFUSED')
  return stat
}
function bounded(filename,max=65536){
  const stat=physical(filename)
  if(stat.size>max)throw Error('SOURCE_TOO_LARGE')
  const bytes=fs.readFileSync(filename)
  if(bytes.length!==stat.size)throw Error('SOURCE_CHANGED')
  return bytes
}
function write(relative,value){
  const bytes=typeof value==='string'?Buffer.from(value):Buffer.from(JSON.stringify(value,null,2)+'\n')
  const filename=path.join(target,relative)
  fs.writeFileSync(filename,bytes,{mode:0o600,flag:'wx'})
  return {path:filename,bytes:bytes.length,sha256:digest(bytes)}
}
function verify(){
  const receipt=JSON.parse(bounded(path.join(target,'prepared-source-receipt.json')).toString())
  for(const pin of receipt.files){
    const bytes=bounded(path.join(target,pin.path),8*1024**2)
    if(bytes.length!==pin.bytes||digest(bytes)!==pin.sha256)throw Error('PREPARED_SOURCE_DRIFT')
  }
  return {status:'PREPARED_SOURCE_VERIFIED_NOT_INSTALLED',files:receipt.files.length,
    receiptSha256:digest(bounded(path.join(target,'prepared-source-receipt.json'))),sourceRoot:target}
}
if(process.argv.length!==3||!['prepare','verify'].includes(process.argv[2]))throw Error('FIXED_INVOCATION_REQUIRED')
if(process.argv[2]==='verify'){
  process.stdout.write(JSON.stringify(verify())+'\n')
}else{
  if(fs.existsSync(target))throw Error('PREPARED_TARGET_EXISTS_USE_VERIFY_NOT_OVERWRITE')
  const oldStartup=JSON.parse(bounded(path.join(original,'attachment-attached-startup.json')).toString())
  const oldUseBytes=bounded(path.join(original,'attachment-use.json')),oldUse=JSON.parse(oldUseBytes.toString())
  if(oldStartup.mode!=='attached'||oldStartup.observation?.profile!=='fams.sb-user-attachment.v1'
    ||oldStartup.observation.requiredUse!=='observe_account'||oldStartup.observation.declarationSha256!==digest(oldUseBytes)
    ||oldStartup.observation.declarationBytes!==oldUseBytes.length||oldUse.schemaVersion!=='fams.sb-source-use.v1'
    ||oldUse.consumerPrincipal!==oldStartup.observation.expectedPrincipalId||JSON.stringify([...oldUse.allowedActions])!=='["observe_account"]'
    ||JSON.stringify([...oldUse.allowedAccountIds].sort())!==JSON.stringify([...oldStartup.observation.expectedAccountIds].sort())
    ||oldUse.allowedAccountIds.length!==2)throw Error('ORIGINAL_SCOPE_MISMATCH')
  const expected=new Set(['alipay-user-screenshot.png','tonghuashun-user-screenshot.png','user-submission.json',
    'user-clarification-01.json','account-observation-mapping.json','manifest.json'])
  if(oldUse.inputFiles.length!==expected.size||oldUse.inputFiles.some(pin=>!expected.has(pin.path))
    ||new Set(oldUse.inputFiles.map(pin=>pin.path)).size!==expected.size)throw Error('ORIGINAL_INPUT_SET_MISMATCH')
  const originals=oldUse.inputFiles.map(pin=>{
    const bytes=bounded(path.join(original,'inputs',pin.path),8*1024**2)
    if(bytes.length!==pin.bytes||digest(bytes)!==pin.sha256)throw Error('ORIGINAL_INPUT_DRIFT')
    return {pin,bytes}
  })
  const base=path.dirname(target)
  fs.mkdirSync(base,{recursive:true,mode:0o700});physical(base,true)
  fs.mkdirSync(target,{mode:0o700});fs.mkdirSync(path.join(target,'observation'),{mode:0o700});fs.mkdirSync(path.join(target,'facts'),{mode:0o700})
  const files=[]
  const keep=(relative,value)=>{const pin=write(relative,value);files.push({path:relative,bytes:pin.bytes,sha256:pin.sha256});return pin}
  for(const {pin,bytes}of originals){
    const relative='observation/'+pin.path,filename=path.join(target,relative)
    fs.writeFileSync(filename,bytes,{mode:0o600,flag:'wx'});files.push({path:relative,bytes:pin.bytes,sha256:pin.sha256})
  }
  const issuedAt=new Date().toISOString(),validUntil=new Date(Date.parse(issuedAt)+30*86400000).toISOString()
  const principalId=oldUse.consumerPrincipal,accountIds=[...oldUse.allowedAccountIds]
  const useBase={schemaVersion:'fams.sb-source-use.v1',stageId:'S-B',consumerPrincipal:principalId,allowedAccountIds:accountIds,
    userEvidenceRef:'user-controlled-sb-integration-20261128',issuedAt,validUntil}
  const observationUse=keep('observation-use.json',{...useBase,allowedActions:['observe_account'],inputFiles:oldUse.inputFiles})
  const factFiles=accountIds.map((accountId,index)=>{
    const filename=`account-${index+1}.json`
    const pin=keep('facts/'+filename,{schemaVersion:'fams.sb-account-fact-source.v1',principalId,accountId,target:null,
      effectiveFrom:issuedAt,effectiveUntil:validUntil,instruments:[],executionRefs:[],rolePolicyRefs:[]})
    return {path:filename,bytes:pin.bytes,sha256:pin.sha256,role:'planning_input'}
  })
  const factUse=keep('facts-use.json',{...useBase,allowedActions:['record_facts'],inputFiles:factFiles})
  const sourcePin=(directory,declaration,requiredUse)=>({root:path.join(target,directory),declarationPath:declaration.path,
    declarationBytes:declaration.bytes,declarationSha256:declaration.sha256,expectedPrincipalId:principalId,expectedAccountIds:accountIds,requiredUse})
  const readGrant={principalId,accountIds,scopes:['platform:read']}
  const startup=keep('startup.json',{schemaVersion:'fams.sb-normal-startup.v1',mode:'attached',
    entryPolicy:{trustedOrigins:['http://127.0.0.1:3000','http://localhost:3000'],sessionCookieName:'fams_platform_session'},
    restGrants:[{tokenEnv:'FAMS_PLATFORM_GRANT_LOCAL_READ',grant:readGrant}],mcpGrants:[],
    localSessionGrant:{...readGrant,scopes:['platform:read','platform:write']},
    observation:{...sourcePin('observation',observationUse,'observe_account'),profile:oldStartup.observation.profile,
      accountBindings:oldStartup.observation.accountBindings},facts:[sourcePin('facts',factUse,'record_facts')],planning:[]})
  const environment=keep('runtime-environment.json',{FAMS_PLATFORM_MODE:'attached',FAMS_PLATFORM_CONFIG_PATH:startup.path,
    FAMS_PLATFORM_CONFIG_BYTES:String(startup.bytes),FAMS_PLATFORM_CONFIG_SHA256:startup.sha256,
    FAMS_PLATFORM_GRANT_LOCAL_READ:crypto.randomBytes(32).toString('base64url')})
  keep('mount-probe','FAMS_SB_SOURCE_ONLY\n')
  keep('launch-profile.json',{schemaVersion:'fams.sb-backend-launch.v1',sourceRoot:target,startup,environment})
  write('prepared-source-receipt.json',{schemaVersion:'fams.sb-prepared-source.v1',stageId:'S-B',preparedAt:issuedAt,
    authorization:'call_22127312d5794b4a9960657baf05d337_USER_APPROVED',originalObservationUseSha256:digest(oldUseBytes),
    originalSourceBytesUnchanged:true,newPurpose:'platform_fact_preparation_and_explicit_batch_confirmation_not_precision_planning',
    accounts:2,originalFiles:originals.length,originalBytes:originals.reduce((n,row)=>n+row.bytes.length,0),files,
    exactInstrumentMetadataCreated:false,existingPositionWrites:false,installed:false,productionServiceStarted:false})
  process.stdout.write(JSON.stringify(verify())+'\n')
}
