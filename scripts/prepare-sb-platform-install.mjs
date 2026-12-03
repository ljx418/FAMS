import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

// Reads source/artifact identities and target code only. It never installs, opens
// SQLite, imports the application, changes configuration or starts/stops a service.
const target='/mnt/c/workspace/financial-asset-manager'
const job='/home/administrator/.local/share/fams-research/jobs/fams-sb-transition-306'
const output='/home/administrator/.local/share/fams-platform/sb-install-plan-20261128-v3.json'
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex')
const readJson=filename=>JSON.parse(fs.readFileSync(filename,'utf8'))
const identity=readJson(job+'/source-identity.json'),release=readJson(job+'/release/artifacts.json')
if(identity.sourceDigest!=='db524b63eeee4e27e88b870b032c75de301d49cba2bca4610b24ccb684a7c4e9'
  ||hash(fs.readFileSync(job+'/release/artifacts.json'))!=='6f748509daef78a30a98b37b2884376c87543c8a9e22c1b692cbf36f65e23c11'
  ||readJson(job+'/cleanup.json').cleanupPassed!==true||release.sourceManifestSha256!==identity.sourceDigest)throw Error('RELEASE_IDENTITY_DRIFT')
const allowed=new Set(['backend/src/index.ts','backend/src/routes/auth.ts','backend/src/routes/platformWorkflow.ts',
  'backend/src/routes/publicPortfolioMcpHttp.ts','backend/src/mcp/portfolioHttp.ts','backend/src/mcp/portfolioStdio.ts','backend/src/mcp/publicPortfolioServer.ts',
  'backend/src/services/investment-workflow/platformWorkflowComposition.ts','backend/src/services/investment-workflow/twoStrategyApplicationService.ts',
  'backend/src/platform/strategy-release/validate.ts','backend/src/services/allocation/portfolioAllocationPlanService.ts',
  'backend/src/services/allocation/portfolioExecutionState.ts','backend/src/services/market-data/quoteEvidence.ts','backend/src/services/mcp/portfolioMcpAuthService.ts',
  'backend/src/services/strategy/actualPerformanceContracts.ts','backend/src/services/strategy/actualPerformanceReadModel.ts',
  'frontend/src/pages/ActualPerformance.tsx','frontend/src/pages/Assets.tsx','frontend/src/pages/InvestmentPolicy.tsx',
  'frontend/src/pages/Positions.tsx','frontend/src/pages/StrategyWorkspace.tsx','frontend/src/services/actualPerformanceService.ts',
  'frontend/src/services/platformWorkflowService.ts'])
const preserveExisting=new Set(['backend/src/services/allocation/portfolioAllocationPlanService.ts',
  'backend/src/services/allocation/portfolioExecutionFactService.ts','backend/src/services/investment-workflow/rotationVolatilityStrategyService.ts',
  'backend/src/mcp/portfolioHttp.ts','backend/src/mcp/publicPortfolioServer.ts','backend/src/services/mcp/portfolioMcpAuthService.ts'])
const inScope=relative=>allowed.has(relative)||relative.startsWith('backend/src/platform/account-context/')
  ||/^frontend\/src\/components\/investment-workflow\/Sb(?:AccountWorkspace|FactsIntake|RoleAllocationPanel)\.(tsx|css)$/.test(relative)
function targetPin(relative){
  if(path.posix.normalize(relative)!==relative||relative.startsWith('/')||relative.startsWith('..')||relative.includes('\\'))throw Error('TARGET_PATH_REFUSED')
  const filename=path.join(target,relative)
  for(let current=filename;current!==target;current=path.dirname(current)){
    if(fs.existsSync(current)&&fs.lstatSync(current).isSymbolicLink())throw Error('TARGET_LINK_REFUSED')
  }
  if(!fs.existsSync(filename))return null
  if(!fs.lstatSync(filename).isFile())throw Error('TARGET_FILE_REQUIRED')
  const bytes=fs.readFileSync(filename)
  return {bytes:bytes.length,sha256:hash(bytes)}
}
const sources=[],artifacts=[],preservedDifferences=[]
for(const row of identity.sourceFiles){
  if(!/^(backend|frontend)\/src\//.test(row.path))continue
  const bytes=fs.readFileSync(path.join(identity.source,row.path))
  if(bytes.length!==row.bytes||hash(bytes)!==row.sha256)throw Error('RELEASE_SOURCE_DRIFT')
  const previous=targetPin(row.path)
  if(previous?.sha256===row.sha256)continue
  if(preserveExisting.has(row.path)){
    if(!previous)throw Error('EXPECTED_LEGACY_COMPONENT_MISSING:'+row.path)
    preservedDifferences.push({path:row.path,preservedTarget:previous,candidateSource:{bytes:row.bytes,sha256:row.sha256}})
    continue
  }
  if(!inScope(row.path))throw Error('UNAPPROVED_SOURCE_DIFFERENCE:'+row.path)
  sources.push({path:row.path,source:{bytes:row.bytes,sha256:row.sha256},previous})
  if(row.path.startsWith('backend/src/')){
    const relative='backend/'+row.path.slice('backend/src/'.length).replace(/\.ts$/,'.js')
    const compiled=release.artifacts.find(item=>item.path===relative)
    if(!compiled)throw Error('COMPILED_PATCH_REQUIRED:'+row.path)
    artifacts.push({...compiled,target:'backend/dist/'+relative.slice('backend/'.length),previous:targetPin('backend/dist/'+relative.slice('backend/'.length))})
  }
}
for(const artifact of release.artifacts){
  const bytes=fs.readFileSync(path.join(job,'release',artifact.path))
  if(bytes.length!==artifact.bytes||hash(bytes)!==artifact.sha256)throw Error('RELEASE_ARTIFACT_DRIFT')
  if(artifact.path.startsWith('frontend/')||artifact.path==='scripts/fams-platform-backend.mjs'){
    const destination=artifact.path.startsWith('frontend/')?'frontend/dist/'+artifact.path.slice('frontend/'.length):artifact.path
    const previous=targetPin(destination)
    if(artifact.path.startsWith('frontend/assets/')&&previous&&previous.sha256!==artifact.sha256)throw Error('HASHED_ASSET_COLLISION')
    artifacts.push({...artifact,target:destination,previous})
  }
}
const controller='scripts/fams-service-controller.mjs',controllerBytes=fs.readFileSync(path.join(target,controller))
const oldArgs="args: ['dist/index.js'],",newArgs="args: ['../scripts/fams-platform-backend.mjs', 'dist/index.js'],"
const controllerText=controllerBytes.toString('utf8')
if(controllerText.split(oldArgs).length!==2)throw Error('CONTROLLER_SEAM_DRIFT')
const plan={schemaVersion:'fams.sb-exact-install-plan.v1',stageId:'S-B',attempt:'CODEX_FIX_C0_1_R1_1_NO_R2',targetRoot:target,
  releaseJob:job,sourceRoot:identity.source,sourceDigest:identity.sourceDigest,
  artifactManifestSha256:hash(fs.readFileSync(job+'/release/artifacts.json')),sources,artifacts,preservedDifferences,
  controller:{path:controller,previous:{bytes:controllerBytes.length,sha256:hash(controllerBytes)},
    before:oldArgs,after:newArgs,proposedSha256:hash(Buffer.from(controllerText.replace(oldArgs,newArgs)))},
  launchProfile:{prepared:'/home/administrator/.local/share/fams-platform/sb-20261128-v1/launch-profile.json',
    target:'.runtime/fams-sb-platform-launch.json',sha256:'242e027798448be155d00de84f4b950aa7669459cbe302ac45bd7a613d8af860',
    previous:targetPin('.runtime/fams-sb-platform-launch.json')},
  database:{path:'/mnt/c/workSpace/financial-asset-manager/backend/prisma/dev.db',preflightDev:73,preflightInode:3940649677396126,
    mutation:'only_exact_five_Platform_tables_and_mutex_when_all_absent_no_conflict_in_transaction',
    freshRecoverableConsistentBackupRequired:true,originalHolderExitRequired:true,partialOrDriftedSchemaAction:'stop_affected_action',
    oldDatabaseRestoreOrLockArchivalAllowed:false},
  preserveUnlistedTargetSourceAndArtifacts:true,preserveExistingPublicFiles:true,installIndexLastWhileFrontendStopped:true,
  backup:'private_recoverable_old_changed_files_config_and_consistent_database_before_any_mutation',
  rollback:'restore_exact_changed_code_and_configuration_only_never_replace_current_business_database',
  installed:false,serviceStoppedOrStarted:false}
const bytes=Buffer.from(JSON.stringify(plan,null,2)+'\n')
fs.writeFileSync(output,bytes,{mode:0o600,flag:'wx'})
process.stdout.write(JSON.stringify({status:'EXACT_PLAN_PREPARED_NOT_INSTALLED',path:output,sha256:hash(bytes),
  sourceFiles:sources.length,artifactFiles:artifacts.length,controllerChanges:1,unlistedFilesPreserved:true})+'\n')
