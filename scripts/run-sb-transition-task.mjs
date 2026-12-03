import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
if (process.env.FAMS_RESEARCH_SANDBOX !== 'platform-candidate-v1' || process.env.FAMS_PLATFORM_CANDIDATE !== '1') throw Error('ISOLATION_REQUIRED');
const mode=process.argv[2];
if (mode === 'native-build' || mode === 'native-package' || mode === 'workflow-freshness') {
  await import('./run-native-backend-build.mjs');
  process.exit(process.exitCode ?? 0);
}
const candidateUi=mode==='candidate-ui',candidateControls=mode==='candidate-controls'||candidateUi;
const wf3=mode==='wf3-real-source';
const attachment = ['attachment-observe', 'attachment-quality', 'attachment-ui'].includes(mode);
const attachmentQuality = mode === 'attachment-quality';
const attachmentBrowser = attachmentQuality || mode === 'attachment-ui';
const pureVerifiers = { roles: 'verify-sb-roles', coordination: 'verify-sb-coordination', 'performance-series': 'verify-sb-performance-series', 'real-source':'verify-sb-real-source', 'normal-assembly':'verify-sb-normal-source-assembly', 'normal-core':'verify-sb-normal-source-assembly', 'transition-planning-pure':'verify-sb-transition-planning', 'transition-planning-transaction':'verify-sb-transition-planning', 'transition-planning-directive':'verify-sb-transition-planning', 'transition-planning-profit':'verify-sb-transition-planning', 'transition-planning-transfer':'verify-sb-transition-planning', 'transition-facts-compatibility':'verify-sb-transition' };
pureVerifiers['operation-audit']='verify-sb-operation-audit';
pureVerifiers['operation-audit-mcp']='verify-sb-operation-audit';
pureVerifiers['transition-planning-functional']='verify-sb-transition-planning';
const uiMode=mode==='operation-audit-ui'||mode==='ui'||mode==='ui-intake'||mode==='ui-cold'||mode==='ui-performance'||mode==='transition-planning-ui'||mode==='transition-planning-ui-profit'||mode==='transition-planning-ui-functional';
const releaseBuild=mode==='release-build';
const buildFrontend=uiMode||mode==='normal-assembly'||attachmentBrowser||releaseBuild;
if(mode==='cleanup-probe'){
  process.stdout.write('SYNTHETIC_TIMEOUT_PROBE_CHILD_STARTED\n');
  spawnSync('/bin/sleep',['10']);
  throw Error('TIMEOUT_PROBE_WAS_NOT_TERMINATED');
}
fs.mkdirSync('/work/candidate',{recursive:true});
fs.mkdirSync('/work/results',{recursive:true});
if(mode!=='source-boundary'&&!candidateControls){
  fs.cpSync('/repo/backend/src','/work/candidate/src',{recursive:true});
  fs.cpSync('/repo/backend/scripts','/work/candidate/scripts',{recursive:true});
}
if(wf3){
  fs.symlinkSync('/repo/backend/data','/work/candidate/data','dir');
  process.env.FAMS_QUOTE_LIST_CACHE_READ_ONLY='1';
  delete process.env.FAMS_REFRESH_QUOTE_LIST_CACHE;
}
if(attachment||mode==='legacy-regression'||mode==='normal-assembly'||mode==='normal-core'
  ||(wf3&&fs.existsSync('/repo/backend/config/asset-strategies/c4-overheat-only-stock-ablation.json'))){
  const name='c4-overheat-only-stock-ablation.json';
  const directory='/work/candidate/config/asset-strategies';
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  fs.copyFileSync('/repo/backend/config/asset-strategies/'+name,directory+'/'+name,fs.constants.COPYFILE_EXCL);
}
fs.symlinkSync('/repo/backend/node_modules','/work/candidate/node_modules','dir');
fs.writeFileSync('/work/candidate/package.json',JSON.stringify({type:'module'}));
if(buildFrontend||mode==='frontend-types'||mode==='quality'){
  fs.cpSync('/repo/frontend','/work/frontend',{recursive:true,filter:source=>!source.endsWith('/node_modules')});
  fs.symlinkSync('/repo/frontend/node_modules','/work/frontend/node_modules','dir');
  fs.writeFileSync('/work/frontend/package.json',JSON.stringify({type:'module'}));
  if(uiMode){
    fs.writeFileSync('/work/frontend/sb-form-control.html','<html lang="zh"><meta charset="utf-8"><div id="root"></div><script type="module" src="/sb-form-control.tsx"></script></html>');
    fs.writeFileSync('/work/frontend/sb-form-control.tsx',`import React,{useState} from 'react';import{createRoot}from'react-dom/client';import{TSWFacts}from'/src/pages/StrategyWorkspace';
const time='2026-11-22T11:00:00Z';const rows=[1,2].map(i=>({holdingId:'h'+i,version:1,assetId:'a'+i,symbol:'SYNTHETIC'+i,market:'CN',currency:'CNY',quantity:'10',sellableQuantity:'10',frozenQuantity:'0',costAmount:'100',sourceRef:'synthetic-h'+i,asOf:time}));
const snapshot={schemaVersion:'fams.account-snapshot.v1',snapshotId:'synthetic-form-source',principalId:'synthetic-form',accountId:'synthetic-form-account',accountGroup:'alipay',currency:'CNY',asOf:time,recordedAt:time,sourceSetSha256:'a'.repeat(64),holdings:rows,cash:{availableAmount:'100',frozenAmount:'0',inTransitAmount:'0',asOf:time,sourceRef:'synthetic-cash'},pendingOrders:[],confirmedInputReceiptRef:null};
function Control(){const[legacy,setLegacy]=useState(false),[result,setResult]=useState(null);return <main><p>合成组件控制，不是实际账户或原App验收。</p><button onClick={()=>{setLegacy(!legacy);setResult(null)}}>切换V1组件</button><TSWFacts key={String(legacy)} legacySourceIdentity={legacy} formScope={'synthetic-'+legacy} accountId={snapshot.accountId} principalId={snapshot.principalId} context={{revision:1,snapshotVersion:1,policyVersion:0,sliceVersion:0,snapshot,policy:null,assignment:null}} preparedSnapshot={legacy?undefined:snapshot} busy={false} preview={async(action,payload)=>{setResult({action,payload})}}/><pre data-testid="synthetic-form-result">{JSON.stringify(result)}</pre></main>};createRoot(document.getElementById('root')!).render(<Control/>);`);
  }
  const {build}=await import('/repo/frontend/node_modules/vite/dist/node/index.js');
  if(buildFrontend&&!fs.existsSync('/work/frontend/dist/index.html'))await build({root:'/work/frontend',configFile:false,envDir:'/tmp/no-env',publicDir:false,
    define:{'import.meta.env.VITE_API_BASE':JSON.stringify(releaseBuild?'':'http://127.0.0.1:4173'),...(releaseBuild?{'import.meta.env.VITE_QQQ_APP_ISOLATED':JSON.stringify('0')}:{})},
    esbuild:{jsx:'automatic'},resolve:{alias:{'@':'/work/frontend/src'}},build:{outDir:'/work/frontend/dist',sourcemap:!releaseBuild,
      ...(uiMode?{rollupOptions:{input:{app:'/work/frontend/index.html',formControl:'/work/frontend/sb-form-control.html'}}}:{})}});
}
if(candidateUi){
  fs.cpSync('/repo/frontend','/work/frontend',{recursive:true,filter:source=>!source.endsWith('/node_modules')});
  fs.symlinkSync('/repo/frontend/node_modules','/work/frontend/node_modules','dir');
  fs.cpSync('/repo/candidate-inputs','/work/frontend/candidate-inputs',{recursive:true});
  fs.writeFileSync('/work/frontend/package.json',JSON.stringify({type:'module'}));
  fs.writeFileSync('/work/frontend/candidate-control.html','<html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/acceptance/SbAccountCandidate.control.tsx"></script></html>');
  const {build}=await import('/repo/frontend/node_modules/vite/dist/node/index.js');
  await build({root:'/work/frontend',configFile:false,envDir:'/tmp/no-env',publicDir:false,esbuild:{jsx:'automatic'},
    build:{outDir:'/work/frontend/dist',rollupOptions:{input:'/work/frontend/candidate-control.html'}}});
  const {stop}=await import('/repo/frontend/node_modules/esbuild/lib/main.js');stop();
}
if(uiMode){
  const {stop}=await import('/repo/frontend/node_modules/esbuild/lib/main.js');stop();
  process.stdout.write('UI_BUILD_SERVICE_STOPPED_BEFORE_BROWSER\n');
}
const attachmentArgs = ['--import','/repo/backend/node_modules/tsx/dist/loader.mjs','/work/candidate/scripts/platform/verify-sb-user-attachment.ts'];
const args=attachment
 ? [...attachmentArgs, ...(attachmentBrowser ? ['--ui'] : [])]
 : candidateUi
 ? ['/repo/scripts/verify-sb-account-candidate-ui.mjs']
 : candidateControls
 ? ['--import','/repo/backend/node_modules/tsx/dist/loader.mjs','/repo/frontend/src/components/investment-workflow/sbAccountCandidate.controls.ts']
 : wf3
 ? ['--import','/repo/backend/node_modules/tsx/dist/loader.mjs','/work/candidate/scripts/platform/verify-sb-wf3-real-source.ts']
 : Object.hasOwn(pureVerifiers, mode)
 ? ['--import','/repo/backend/node_modules/tsx/dist/loader.mjs',`/work/candidate/scripts/platform/${pureVerifiers[mode]}.ts`, ...(mode==='operation-audit-mcp'?['--mcp-only']:mode==='normal-core'?['--normal-core-only']:mode==='transition-facts-compatibility'?['--transition-facts-only']:mode==='transition-planning-functional'?['--scope','functional']:mode==='transition-planning-transaction'?['--scope','transaction']:mode==='transition-planning-directive'?['--scope','directive']:mode==='transition-planning-profit'?['--scope','profit']:mode==='transition-planning-transfer'?['--scope','transfer']:[])]
 : mode==='source-boundary'?['/repo/scripts/verify-sb-source-boundary.mjs']
 : mode==='component'||mode==='integration-delta'||mode==='qualification-delta'||mode==='platform-delta'
 ? ['--import','/repo/backend/node_modules/tsx/dist/loader.mjs','/work/candidate/scripts/platform/verify-sb-transition.ts',...(mode==='integration-delta'?['--core-swing-integration-only']:mode==='qualification-delta'?['--qualification-delta-only']:mode==='platform-delta'?['--platform-delta-only']:[])]
 : mode==='legacy-regression'?['--import','/repo/backend/node_modules/tsx/dist/loader.mjs','/work/candidate/scripts/platform/verify-two-strategy-decisions.ts','--out','/work/results/legacy']
 : releaseBuild?['/repo/backend/node_modules/typescript/bin/tsc','--outDir','/work/release/backend','--rootDir','/work/candidate/src','--strict',
   '--target','ES2022','--module','NodeNext','--moduleResolution','NodeNext','--esModuleInterop','--skipLibCheck','/work/candidate/src/index.ts',
   '/work/candidate/src/platform/account-context/normalStdioProxy.ts']
 : mode==='frontend-types'?['/repo/frontend/node_modules/typescript/bin/tsc','--noEmit','--strict','--noUnusedLocals','--noUnusedParameters','--target','ES2022','--jsx','react-jsx','--module','ESNext','--moduleResolution','Bundler','--allowSyntheticDefaultImports','--esModuleInterop','--skipLibCheck','--types','vite/client',
   '/work/frontend/src/components/investment-workflow/SbAccountWorkspace.tsx','/work/frontend/src/pages/Assets.tsx','/work/frontend/src/pages/Positions.tsx','/work/frontend/src/pages/InvestmentPolicy.tsx','/work/frontend/src/pages/ActualPerformance.tsx']
 : mode==='transition-planning-ui-setup'?['--import','/repo/backend/node_modules/tsx/dist/loader.mjs','/work/candidate/scripts/platform/sb-transition-test-host.ts','--transition-only','--setup-only']
 : uiMode?['--import','/repo/backend/node_modules/tsx/dist/loader.mjs','/work/candidate/scripts/platform/sb-transition-test-host.ts',...(mode==='operation-audit-ui'?['--audit-only']:mode==='ui-intake'?['--intake-only']:mode==='ui-cold'?['--cold-only']:mode==='ui-performance'?['--performance-only']:mode==='transition-planning-ui-profit'?['--transition-only','--profit-only']:mode==='transition-planning-ui-functional'?['--transition-only','--functional-only']:mode==='transition-planning-ui'?['--transition-only']:[])]
 : ['/repo/backend/node_modules/typescript/bin/tsc','--noEmit','--strict','--target','ES2022','--module','NodeNext','--moduleResolution','NodeNext','--esModuleInterop','--skipLibCheck','/work/candidate/scripts/platform/verify-sb-transition.ts',
   ...(['types','quality'].includes(mode)?['/work/candidate/scripts/platform/verify-sb-operation-audit.ts','/work/candidate/scripts/platform/sb-transition-test-host.ts','/work/candidate/scripts/platform/verify-sb-transition-planning.ts','/work/candidate/scripts/platform/verify-sb-real-source.ts',
     '/work/candidate/scripts/platform/verify-sb-normal-source-assembly.ts','/work/candidate/src/mcp/portfolioHttp.ts','/work/candidate/src/mcp/portfolioStdio.ts',
     '/work/candidate/src/index.ts']:[])];
const result=spawnSync('/usr/bin/node',args,{cwd:mode==='frontend-types'?'/work/frontend':'/work/candidate',encoding:'utf8',timeout:1150000,maxBuffer:32*1024**2,
  ...(uiMode?{env:{...process.env,GOMAXPROCS:'1',UV_THREADPOOL_SIZE:'1',TOKIO_WORKER_THREADS:'1',RAYON_NUM_THREADS:'1'}}:{})});
fs.writeFileSync('/work/results/test-stdout.log',result.stdout??'');
fs.writeFileSync('/work/results/test-stderr.log',result.stderr??'');
process.stdout.write(result.stdout??''); process.stderr.write(result.stderr??'');
fs.writeFileSync('/work/results/execution.json',JSON.stringify({mode,exitCode:result.status,signal:result.signal,
  pidLimit:fs.readFileSync('/limits/pids.max','utf8').trim(),memoryPeak:fs.readFileSync('/limits/memory.peak','utf8').trim(),
  inputKind:candidateControls?'authorized_FAMS_capture_nonbinding_candidate_only':attachment?'authorized_latest_attachment_observe_only':wf3?'authorized_historical_market_inputs_with_synthetic_account':mode==='real-source'||mode==='normal-assembly'?'authorized_real_archive_not_current_account_acceptance':'synthetic_engineering_controls_only',ordinaryEngineeringHourGate:null,productionActions:false},null,2));
if(releaseBuild){
  if(result.status!==0)process.exitCode=result.status??1;
  else{
    fs.cpSync('/work/frontend/dist','/work/release/frontend',{recursive:true});
    fs.mkdirSync('/work/release/scripts',{recursive:true});
    fs.copyFileSync('/repo/scripts/fams-platform-backend.mjs','/work/release/scripts/fams-platform-backend.mjs');
    const artifacts=[],hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
    const walk=directory=>{for(const item of fs.readdirSync(directory,{withFileTypes:true})){
      const filename=directory+'/'+item.name;
      if(item.isDirectory())walk(filename);
      else if(item.isFile()){const bytes=fs.readFileSync(filename);artifacts.push({path:filename.slice('/work/release/'.length),bytes:bytes.length,sha256:hash(bytes)})}
      else throw Error('RELEASE_LINK_REFUSED');
    }};
    walk('/work/release');
    fs.writeFileSync('/work/release/artifacts.json',JSON.stringify({schemaVersion:'fams.sb-release-build.v1',stageId:'S-B',
      sourceManifestSha256:hash(fs.readFileSync('/repo/SHA256SUMS')),frontendBuildProfile:'sb-production-original-api-v1',
      originalPublicAssetsNotInBuild:'must_preserve_existing_target_public_files_at_install',researchPluginsExecuted:false,
      applicationStarted:false,databaseOpened:false,installed:false,artifacts},null,2));
    process.exitCode=0;
  }
}else if (attachmentQuality) {
  const checks = [{ name: 'attachment-observe-sdk-ui', exitCode: result.status }];
  const backendLoader = ['--import', '/repo/backend/node_modules/tsx/dist/loader.mjs'];
  const verifier = name => '/work/candidate/scripts/platform/' + name + '.ts';
  const frontTypes = ['/repo/frontend/node_modules/typescript/bin/tsc','--noEmit','--strict','--noUnusedLocals','--noUnusedParameters',
    '--target','ES2022','--jsx','react-jsx','--module','ESNext','--moduleResolution','Bundler','--allowSyntheticDefaultImports','--esModuleInterop',
    '--skipLibCheck','--types','vite/client','/work/frontend/src/components/investment-workflow/SbAccountWorkspace.tsx'];
  const backTypes = ['/repo/backend/node_modules/typescript/bin/tsc','--noEmit','--strict','--target','ES2022','--module','NodeNext',
    '--moduleResolution','NodeNext','--esModuleInterop','--skipLibCheck',verifier('verify-sb-user-attachment'),
    verifier('verify-sb-normal-source-assembly'),verifier('verify-sb-transition'),'/work/candidate/src/index.ts'];
  const keepDatabase = name => {
    // Each verifier expects the original isolated database URL. Preserve its closed store privately.
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      const original = '/work/candidate/test.db' + suffix;
      if (fs.existsSync(original)) fs.renameSync(original, '/work/results/' + name + '.db' + suffix);
    }
  };
  keepDatabase('attachment-disposable');
  for (const [name, argv, cwd] of [
    ['backend-types', backTypes, '/work/candidate'],
    ['frontend-types', frontTypes, '/work/frontend'],
    ['normal-etf-and-pp', [...backendLoader, verifier('verify-sb-normal-source-assembly'), '--attachment-etf-only'], '/work/candidate'],
    ['two-strategy-decisions', [...backendLoader, verifier('verify-two-strategy-decisions'), '--out', '/work/results/two-strategy'], '/work/candidate'],
    ['account-component', [...backendLoader, verifier('verify-sb-transition')], '/work/candidate'],
  ]) {
    const next = spawnSync('/usr/bin/node', argv, { cwd, encoding:'utf8', timeout:180000, maxBuffer:32*1024**2 });
    fs.writeFileSync('/work/results/' + name + '-stdout.log', next.stdout ?? '');
    fs.writeFileSync('/work/results/' + name + '-stderr.log', next.stderr ?? '');
    process.stdout.write(next.stdout ?? '');
    process.stderr.write(next.stderr ?? '');
    checks.push({ name, exitCode: next.status });
    if (name === 'normal-etf-and-pp' || name === 'two-strategy-decisions') keepDatabase(name);
  }
  const exitCode = checks.every(check => check.exitCode === 0) ? 0 : 1;
  const execution = JSON.parse(fs.readFileSync('/work/results/execution.json', 'utf8'));
  fs.writeFileSync('/work/results/execution.json', JSON.stringify({ ...execution, exitCode, checks }, null, 2));
  process.exitCode = exitCode;
} else if(mode==='operation-audit'||mode==='operation-audit-mcp'||mode==='transition-planning-functional'||mode==='transition-planning-pure'||mode==='transition-planning-transaction'||mode==='transition-planning-directive'||mode==='transition-planning-profit'||mode==='transition-planning-transfer'||mode==='transition-facts-compatibility'){
  const typed=spawnSync('/usr/bin/node',['/repo/backend/node_modules/typescript/bin/tsc','--noEmit','--strict',
    '--target','ES2022','--module','NodeNext','--moduleResolution','NodeNext','--esModuleInterop','--skipLibCheck',
    `/work/candidate/scripts/platform/${pureVerifiers[mode]}.ts`],
    {cwd:'/work/candidate',encoding:'utf8',timeout:300000,maxBuffer:32*1024**2});
  fs.writeFileSync('/work/results/transition-planning-types-stdout.log',typed.stdout??'');
  fs.writeFileSync('/work/results/transition-planning-types-stderr.log',typed.stderr??'');
  process.stdout.write(typed.stdout??'');process.stderr.write(typed.stderr??'');
  const execution=JSON.parse(fs.readFileSync('/work/results/execution.json','utf8'));
  execution.checks=[{name:mode,exitCode:result.status},{name:'backend-strict-types',exitCode:typed.status}];
  execution.exitCode=execution.checks.every(row=>row.exitCode===0)?0:1;
  fs.writeFileSync('/work/results/execution.json',JSON.stringify(execution,null,2));process.exitCode=execution.exitCode;
} else if(mode==='quality'){
  const checks=[{name:'backend-types',exitCode:result.status}];
  const frontArgs=['/repo/frontend/node_modules/typescript/bin/tsc','--noEmit','--strict','--noUnusedLocals','--noUnusedParameters','--target','ES2022','--jsx','react-jsx','--module','ESNext','--moduleResolution','Bundler','--allowSyntheticDefaultImports','--esModuleInterop','--skipLibCheck','--types','vite/client',
    '/work/frontend/src/components/investment-workflow/SbAccountWorkspace.tsx','/work/frontend/src/pages/Assets.tsx','/work/frontend/src/pages/Positions.tsx','/work/frontend/src/pages/InvestmentPolicy.tsx','/work/frontend/src/pages/ActualPerformance.tsx'];
  for(const [name,command,cwd]of[['frontend-types',frontArgs,'/work/frontend'],['component',['--import','/repo/backend/node_modules/tsx/dist/loader.mjs','/work/candidate/scripts/platform/verify-sb-transition.ts'],'/work/candidate']]){
    const next=spawnSync('/usr/bin/node',command,{cwd,encoding:'utf8',timeout:300000,maxBuffer:32*1024**2});
    fs.writeFileSync('/work/results/'+name+'-stdout.log',next.stdout??'');fs.writeFileSync('/work/results/'+name+'-stderr.log',next.stderr??'');
    process.stdout.write(next.stdout??'');process.stderr.write(next.stderr??'');checks.push({name,exitCode:next.status});
  }
  fs.writeFileSync('/work/results/quality.json',JSON.stringify({checks,overallStatus:checks.every(c=>c.exitCode===0)?'passed':'failed'},null,2));
  const execution=JSON.parse(fs.readFileSync('/work/results/execution.json','utf8'));
  execution.exitCode=checks.every(c=>c.exitCode===0)?0:1;execution.checks=checks;
  fs.writeFileSync('/work/results/execution.json',JSON.stringify(execution,null,2));
  process.exitCode=checks.every(c=>c.exitCode===0)?0:1;
}else if(mode==='legacy-regression'&&result.status===0){
  const addon=spawnSync('/usr/bin/node',['--import','/repo/backend/node_modules/tsx/dist/loader.mjs',
    '/work/candidate/scripts/platform/verify-sb-normal-source-assembly.ts','--legacy-addon-only'],
  {cwd:'/work/candidate',encoding:'utf8',timeout:140000,maxBuffer:32*1024**2,
    env:{...process.env,DATABASE_URL:'file:/work/candidate/legacy-addon.db',FAMS_SQLITE_DATABASE_PATH:'/work/candidate/legacy-addon.db'}});
  fs.writeFileSync('/work/results/legacy-addon-stdout.log',addon.stdout??'');
  fs.writeFileSync('/work/results/legacy-addon-stderr.log',addon.stderr??'');
  process.stdout.write(addon.stdout??'');process.stderr.write(addon.stderr??'');
  const execution=JSON.parse(fs.readFileSync('/work/results/execution.json','utf8'));
  execution.checks=[{name:'legacy-two-strategy-decisions',exitCode:result.status},{name:'legacy-normal-addon',exitCode:addon.status}];
  execution.exitCode=addon.status??1;
  fs.writeFileSync('/work/results/execution.json',JSON.stringify(execution,null,2));
  process.exitCode=execution.exitCode;
}else process.exitCode=result.status??1;
