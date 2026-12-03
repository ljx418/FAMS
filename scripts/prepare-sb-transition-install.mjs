import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import {createRequire} from 'node:module'

const target='/mnt/c/workspace/financial-asset-manager'
const jobs='/home/administrator/.local/share/fams-research/jobs'
const privateRoot='/home/administrator/.local/share/fams-platform'
const sha=bytes=>crypto.createHash('sha256').update(bytes).digest('hex')
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'))
const args=process.argv.slice(2),auditHardening=args[0]==='--audit-hardening',functionalRemainder=args[0]==='--functional-remainder',options=new Map()
const needsAcceptance=auditHardening||functionalRemainder
if(needsAcceptance)args.shift()
for(let index=0;index<args.length;index+=2){
  if(!['--release-job','--manifest-sha','--source-digest','--output',...(needsAcceptance?['--acceptance-sha']:[])].includes(args[index])||options.has(args[index])||!args[index+1])
    throw Error('FIXED_INVOCATION_REQUIRED')
  options.set(args[index],args[index+1])
}
if(options.size!==(needsAcceptance?5:4)||!/^fams-sb-transition-\d{3}$/.test(options.get('--release-job'))
  ||functionalRemainder&&options.get('--release-job')!=='fams-sb-transition-803'
  ||!['--manifest-sha','--source-digest',...(needsAcceptance?['--acceptance-sha']:[])].every(key=>/^[a-f0-9]{64}$/.test(options.get(key)))
  ||path.dirname(options.get('--output'))!==privateRoot||!/^sb-transition-install-plan-[a-zA-Z0-9-]+\.json$/.test(path.basename(options.get('--output'))))
  throw Error('FIXED_INVOCATION_REQUIRED')
const relative=value=>{
  if(typeof value!=='string'||path.posix.normalize(value)!==value||value.startsWith('/')||value.startsWith('..')||value.includes('\\'))
    throw Error('RELATIVE_PATH_REQUIRED')
  return value
}
const pin=(base,name)=>{
  relative(name)
  for(let current=path.join(base,name);current!==base;current=path.dirname(current))
    if(fs.existsSync(current)&&fs.lstatSync(current).isSymbolicLink())throw Error('SYMLINK_REFUSED:'+name)
  const filename=path.join(base,name)
  if(!fs.existsSync(filename))return null
  if(!fs.lstatSync(filename).isFile())throw Error('REGULAR_FILE_REQUIRED:'+name)
  const bytes=fs.readFileSync(filename)
  return {bytes:bytes.length,sha256:sha(bytes)}
}
const job=jobs+'/'+options.get('--release-job'),identity=json(job+'/source-identity.json')
const releaseBytes=fs.readFileSync(job+'/release/artifacts.json'),release=JSON.parse(releaseBytes)
if(identity.sourceDigest!==options.get('--source-digest')||release.sourceManifestSha256!==identity.sourceDigest
  ||sha(releaseBytes)!==options.get('--manifest-sha')||json(job+'/results/execution.json').exitCode!==0
  ||json(job+'/cleanup.json').cleanupPassed!==true||identity.frontendBuildProfile!=='sb-production-original-api-v1')
  throw Error('RELEASE_IDENTITY_REQUIRED')
const baselineNumber=functionalRemainder?755:auditHardening?728:306
const baselineJob=jobs+'/fams-sb-transition-'+baselineNumber,baseline=json(baselineJob+'/source-identity.json')
if(functionalRemainder&&sha(fs.readFileSync(baselineJob+'/source-identity.json'))!=='b02d499eb5e1325bd53f8422de1db252f61ed96c03d42061686a508efec1813c')
  throw Error('FUNCTIONAL_BASELINE_IDENTITY_DRIFT')
const baselineBytes=fs.readFileSync(baselineJob+'/release/artifacts.json'),baselineRelease=JSON.parse(baselineBytes)
if(baseline.sourceDigest!==(functionalRemainder?'c33ce33a65df1762d8119e9f5d76694ff4a08a5f3012d832634576fa107c8f16':auditHardening?'04b72949f372cf2d24aef24094e76d4384cb1f167590452b8eb2203737ad38a3':'db524b63eeee4e27e88b870b032c75de301d49cba2bca4610b24ccb684a7c4e9')
  ||sha(baselineBytes)!==(functionalRemainder?'1d3e3c33bc17b85a3f475e1c8f0e3e46607afe8f90d0ad9331be340153337042':auditHardening?'f44a896f9038d95721680d22628934fc537e7aa4b44d5baf06275a9d7e1ca90d':'6f748509daef78a30a98b37b2884376c87543c8a9e22c1b692cbf36f65e23c11'))throw Error('BASELINE_IDENTITY_REQUIRED')
const acceptedIdentity=(number,expected)=>{
  const bytes=fs.readFileSync(jobs+'/fams-sb-transition-'+number+'/source-identity.json')
  if(sha(bytes)!==expected)throw Error('ACCEPTED_IDENTITY_DRIFT')
  return JSON.parse(bytes)
}
const acceptedBackend=acceptedIdentity(functionalRemainder?803:auditHardening?755:727,functionalRemainder?'26ee539f490d9757c10087e57464488f8468d153a543bb5de8ec182dbe627dfe':auditHardening?'b02d499eb5e1325bd53f8422de1db252f61ed96c03d42061686a508efec1813c':'a834d88018d7de9fb03c4ed02377055c60b512bc5b826eb67c1c1a183083dbf3')
const acceptedFrontend=needsAcceptance?acceptedBackend:acceptedIdentity(726,'395cf76321a1e6481608b3f1344ea45c747119a99dae90617514147f1fe813fe')
let acceptance=null
if(needsAcceptance){
  const file=target+'/docs/audits/platform-productization-2026-11-21/'+(functionalRemainder?'SB_FUNCTIONAL_REMAINDER_ENGINEERING_ACCEPTANCE_20261130.json':'SB_DATA_ACCESS_AUDIT_ACCEPTANCE_20261130.json')
  const bytes=fs.readFileSync(file);acceptance=JSON.parse(bytes)
  if(functionalRemainder&&sha(bytes)!=='0570fb62d3dd02a38bc1ea36be57a998e7a4d90a3d7e210a2a3b75687111f280')
    throw Error('FUNCTIONAL_ACCEPTANCE_IDENTITY_DRIFT')
  if(sha(bytes)!==options.get('--acceptance-sha')||acceptance.schemaVersion!==(functionalRemainder?'fams.sb-functional-remainder-acceptance.v1':'fams.sb-audit-acceptance.v1')
    ||acceptance.verdict!=='ACCEPTED_ENGINEERING_SCOPE_ONLY'||acceptance.stageId!=='S-B'
    ||acceptance.release.job!==options.get('--release-job')||acceptance.release.sourceDigest!==identity.sourceDigest
    ||acceptance.release.artifactManifestSha256!==sha(releaseBytes)||acceptance.release.sourceIdentitySha256!==sha(fs.readFileSync(job+'/source-identity.json'))
    ||acceptance.deploymentPerformed!==false||acceptance.unresolvedFatal!==0||acceptance.unresolvedMajor!==0)
    throw Error('CURRENT_ENGINEERING_ACCEPTANCE_REQUIRED')
  if(functionalRemainder){
    const review=acceptance.independentReview
    if(review.report!=='SB_FUNCTIONAL_REMAINDER_C_REPRO_REVIEW_20261130.md'
      ||review.sha256!=='ca7199112f2db103cb4f29ee91daa7793c3a807929b0d9d1396affecbb6332c4'
      ||sha(fs.readFileSync(path.join(path.dirname(file),review.report)))!==review.sha256
      ||review.verdict!=='ACCEPTED'||review.fatal!==0||review.major!==0||review.minor!==0
      ||acceptance.contractSha256!=='2ed3acf15c92c4a4ea7856109e7ac88d9103dccfe0e70c0e745ff6e65df80f6c'
      ||sha(fs.readFileSync(target+'/docs/FAMS_ACCOUNT_TRANSITION_PLAN.md'))!==acceptance.contractSha256)
      throw Error('FUNCTIONAL_REMAINDER_REVIEW_REQUIRED')
  }
}
const accepted=new Map()
for(const row of [...acceptedBackend.sourceFiles,...acceptedFrontend.sourceFiles].filter(row=>/^(backend|frontend)\/src\//.test(row.path))){
  if(accepted.has(row.path)&&accepted.get(row.path)!==row.sha256)throw Error('ACCEPTED_COMMON_SOURCE_DRIFT')
  accepted.set(row.path,row.sha256)
}
const oldSources=new Map(baseline.sourceFiles.map(row=>[row.path,row]))
const oldArtifacts=new Map(baselineRelease.artifacts.map(row=>[row.path,row]))
const allowlist=new Set([
  ...['accountTransition','contracts','industryEtfAdapter','ledgerPersistence','mcpServer','normalRegistration','normalSources',
    'normalStdioProxy','platformUseCases','repository','transitionContracts','transitionPlanning'].map(name=>'backend/src/platform/account-context/'+name+'.ts'),
  'backend/src/routes/platformWorkflow.ts','backend/src/services/investment-workflow/twoStrategyApplicationService.ts',
  ...['SbAccountWorkspace.tsx','SbAccountWorkspace.css','SbTransitionHistoryView.tsx','SbTransitionPanel.tsx',
    'SbTransitionPlanEditor.tsx','SbTransitionPolicyEditor.tsx','SbTransitionReconciliationEditor.tsx'].map(name=>'frontend/src/components/investment-workflow/'+name),
  'frontend/src/services/platformWorkflowService.ts',
])
if(auditHardening){
  allowlist.clear()
  for(const name of ['operationAudit','operationDiagnostics','entryGuard','repository','platformUseCases','normalStdioProxy'])
    allowlist.add('backend/src/platform/account-context/'+name+'.ts')
  for(const name of ['backend/src/index.ts','backend/src/routes/platformWorkflow.ts','backend/src/services/investment-workflow/twoStrategyApplicationService.ts',
    'frontend/src/services/platformWorkflowService.ts',...['SbAccountWorkspace.tsx','SbAccountWorkspace.css','SbOperationAuditPanel.tsx']
      .map(name=>'frontend/src/components/investment-workflow/'+name)])allowlist.add(name)
}
if(functionalRemainder){
  allowlist.clear()
  for(const name of ['accountTransition','transitionContracts','mcpServer'])allowlist.add('backend/src/platform/account-context/'+name+'.ts')
  allowlist.add('backend/src/services/investment-workflow/twoStrategyApplicationService.ts')
  allowlist.add('frontend/src/services/platformWorkflowService.ts')
  for(const name of ['SbAccountWorkspace.tsx','SbTransitionPanel.tsx','SbTransitionPlanEditor.tsx'])
    allowlist.add('frontend/src/components/investment-workflow/'+name)
}
const compiledAllowlist=new Set([...allowlist].filter(name=>name.startsWith('backend/src/'))
  .map(name=>'backend/'+name.slice('backend/src/'.length).replace(/\.ts$/,'.js')))
const conflicts=[],sources=[],artifacts=[],preserved=[]
let verifiedProductSources=0,verifiedArtifactBytes=0
for(const row of identity.sourceFiles.filter(row=>/^(backend|frontend)\/src\//.test(row.path))){
  const current=pin(identity.source,row.path),old=oldSources.get(row.path)
  if(!current||current.sha256!==row.sha256||current.bytes!==row.bytes||accepted.get(row.path)!==row.sha256)
    throw Error('ACCEPTED_PRODUCT_SOURCE_DRIFT:'+row.path)
  verifiedProductSources++
  if(!allowlist.has(row.path)){
    // A whole frontend bundle must not silently discard another owner's source changes.
    if(row.path.startsWith('frontend/src/')){
      const previous=pin(target,row.path)
      if(previous?.sha256!==row.sha256)conflicts.push({path:row.path,reason:'UNLISTED_FRONTEND_SOURCE_DRIFT',previous,candidate:current})
    }
    continue
  }
  if(old?.sha256===row.sha256)continue
  const previous=pin(target,row.path)
  if(previous?.sha256===row.sha256){preserved.push({path:row.path,reason:'ALREADY_CURRENT',identity:previous});continue}
  if(previous?previous.sha256!==old?.sha256:Boolean(old))
    conflicts.push({path:row.path,reason:'TARGET_SOURCE_NOT_ACCEPTED_BASELINE',previous,baseline:old??null,candidate:current})
  sources.push({path:row.path,source:current,previous})
}
for(const row of release.artifacts){
  const current=pin(job+'/release',row.path),old=oldArtifacts.get(row.path)
  if(!current||current.bytes!==row.bytes||current.sha256!==row.sha256)throw Error('RELEASE_ARTIFACT_DRIFT:'+row.path)
  if(/(?:^|\/)(?:verify-sb[^/]*|sb-transition-test-host|[^/]+\.test)\./.test(row.path))throw Error('TEST_ARTIFACT_REFUSED')
  verifiedArtifactBytes+=row.bytes
  if(row.path.startsWith('backend/')){
    if(old?.sha256===row.sha256)continue
    if(!compiledAllowlist.has(row.path)){conflicts.push({path:row.path,reason:'UNLISTED_BACKEND_ARTIFACT_CHANGE'});continue}
  }else if(!row.path.startsWith('frontend/')){
    const previous=pin(target,row.path)
    if(previous?.sha256!==row.sha256)conflicts.push({path:row.path,reason:'RUNTIME_WRAPPER_OR_UNLISTED_ARTIFACT_DRIFT',previous,candidate:current})
    else preserved.push({path:row.path,reason:'PRESERVE_EXISTING_RUNTIME_WRAPPER',identity:previous})
    continue
  }
  const destination=row.path.startsWith('backend/')?'backend/dist/'+row.path.slice('backend/'.length)
    :'frontend/dist/'+row.path.slice('frontend/'.length)
  const previous=pin(target,destination)
  if(previous?.sha256===row.sha256){preserved.push({path:destination,reason:'ALREADY_CURRENT',identity:previous});continue}
  const hashed=row.path.startsWith('frontend/assets/')
  if(hashed&&previous||!hashed&&(previous?previous.sha256!==old?.sha256:Boolean(old)))
    conflicts.push({path:destination,reason:hashed?'HASHED_ASSET_COLLISION':'TARGET_ARTIFACT_NOT_ACCEPTED_BASELINE',previous,baseline:old??null,candidate:current})
  artifacts.push({...row,target:destination,previous})
}
const controller='scripts/fams-service-controller.mjs',controllerIdentity=pin(target,controller)
const controllerText=fs.readFileSync(target+'/'+controller,'utf8')
const seam="args: ['../scripts/fams-platform-backend.mjs', 'dist/index.js'],"
if(controllerText.split(seam).length!==2)conflicts.push({path:controller,reason:'EXISTING_CONTROLLER_WRAPPER_NOT_EXACT'})
preserved.push({path:controller,reason:'NO_CONTROLLER_REWRITE',identity:controllerIdentity})
const ts=createRequire(import.meta.url)('/home/administrator/.local/share/fams-research/imports/fip-two-strategy-toolchain/backend/node_modules/typescript/lib/typescript.js')
const ddl=base=>{
  const name='backend/src/platform/account-context/repository.ts',tree=ts.createSourceFile(name,fs.readFileSync(base+'/'+name,'utf8'),ts.ScriptTarget.Latest,true)
  let found
  const visit=node=>{
    if(ts.isVariableDeclaration(node)&&node.name.getText(tree)==='accountStorageSql'&&node.initializer&&ts.isArrayLiteralExpression(node.initializer)){
      if(found||!node.initializer.elements.every(ts.isStringLiteral))throw Error('STORAGE_DDL_SHAPE_REQUIRED')
      found=node.initializer.elements.map(value=>value.text)
    }
    ts.forEachChild(node,visit)
  }
  visit(tree)
  if(!found||found.length!==6)throw Error('STORAGE_DDL_SHAPE_REQUIRED')
  return found
}
if(JSON.stringify(ddl(identity.source))!==JSON.stringify(ddl(baseline.source)))throw Error('STORAGE_DDL_CHANGED')
if(fs.realpathSync(privateRoot)!==privateRoot||!fs.lstatSync(privateRoot).isDirectory())throw Error('PRIVATE_OUTPUT_ROOT_REQUIRED')
const plan={schemaVersion:'fams.sb-transition-exact-install-plan.v1',stageId:'S-B',attempt:'ORIGINAL_L0_CODEX_FIX_C0_1_R1_1',
  status:conflicts.length?'CONFLICTS_NOT_EXECUTABLE':'PREPARED_NOT_AUTHORIZED_OR_INSTALLED',targetRoot:target,
  releaseJob:job,sourceRoot:identity.source,sourceDigest:identity.sourceDigest,artifactManifestSha256:sha(releaseBytes),
  independentReviewSha256:functionalRemainder?acceptance.independentReview.sha256:auditHardening?'ba89e1d235b0d675f92acc2e2f68e44928b85705ca2152464cbdc7720f706be0':'260a4dd84334d1e90f7fbc7ed7e70c3879108076422503ef19531abc6b8bf75e',
  ...(auditHardening?{deltaKind:'existing_platform_audit_read_and_request_diagnostics',baselineJob:'fams-sb-transition-728',
    engineeringAcceptanceSha256:options.get('--acceptance-sha'),independentHistoricalResidualMajor:1,
    residualClosedBy:'ORIGINAL_L0_MATCHED_ROUTE_FIX_WITH_752_FALSIFIER_AND_753_PASS',sourceAllowlist:[...allowlist]}:{}),
  ...(functionalRemainder?{deltaKind:'accepted_sb_functional_remainder_and_two_existing_read_only_mcp_registrations',
    baselineJob:'fams-sb-transition-755',engineeringAcceptanceSha256:options.get('--acceptance-sha'),sourceAllowlist:[...allowlist],
    proposedMcpTools:['platform_v2_data_operations','platform_v2_operation_audit'],mcpPublicationAuthorized:false}:{}),
  verifiedProductSources,verifiedArtifacts:release.artifacts.length,verifiedArtifactBytes,sources,artifacts,preserved,conflicts,
  storage:{ddlStatements:6,...(functionalRemainder?{unchangedFrom755:true}:auditHardening?{unchangedFrom728:true}:{unchangedFrom306:true}),migrationPlanned:false,databaseInspected:false},
  authority:{frontend:'existing_669_scope_only',backend:'exact_current_package_authority_to_be_verified_before_execution',
    financialFacts:'no_new_fact_write_in_installation',mcpPublication:false,researchOrTrading:false},
  requirements:{exactTargetAndHolderRevalidation:true,freshRecoverableBackup:true,sourceAndArtifactCas:true,
    preserveRuntimeConfigGrantsAndSchedulers:true,preserveSixLegacyDomainsAndUnlistedPublicFiles:true,
    installIndexLast:true,rollbackCodeAndConfigOnlyNeverOverwriteCurrentDatabase:true,actualServedSelfCheckBeforeHumanReview:true},
  installed:false,serviceStoppedOrStarted:false,businessDataOrCredentialsAccessed:false,
  generatorSha256:sha(fs.readFileSync(new URL(import.meta.url)))}
const output=options.get('--output'),bytes=Buffer.from(JSON.stringify(plan,null,2)+'\n')
fs.writeFileSync(output,bytes,{flag:'wx',mode:0o600})
console.log(JSON.stringify({status:plan.status,path:output,sha256:sha(bytes),sourceFiles:sources.length,
  artifactFiles:artifacts.length,conflicts:conflicts.length,installed:false}))
