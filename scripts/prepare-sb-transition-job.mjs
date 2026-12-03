import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { validateSourceSnapshot } from './validate-sb-source-snapshot.mjs';
import { WORKFLOW_FRESHNESS_MODE, WORKFLOW_FRESHNESS_MANIFEST_RELATIVE, WORKFLOW_FRESHNESS_SOURCE_ROOT,
  parseWorkflowFreshnessManifest, applyWorkflowFreshnessOverlay, workflowFreshnessIdentityFields } from './native-workflow-source-inputs.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const [jobId, mode] = process.argv.slice(2);
const nativePackage = mode === 'native-package';
const workflowPackage = mode === 'workflow-package';
const packaging = nativePackage || workflowPackage;
const nativeBuild = mode === 'native-build' || nativePackage;
const workflowFreshness = mode === WORKFLOW_FRESHNESS_MODE;
const nativeSelection = nativeBuild || workflowFreshness;
const operationAuditMode=mode==='operation-audit'||mode==='operation-audit-mcp';
const operationAuditUiMode=mode==='operation-audit-ui';
const functionalUiMode=mode==='transition-planning-ui-functional';
const candidateControls=mode==='candidate-controls'||mode==='candidate-ui';
const attachmentMode = ['attachment-observe', 'attachment-quality', 'attachment-ui'].includes(mode);
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const wf3Root='/home/administrator/.local/share/fams-research/jobs/fams-sb-wf3-source-20261128';
const wf3Control='/mnt/c/workSpace/financial-asset-manager';
const attachmentContract = 'c1caac49d1b039e2b436007fb6ffab0162e2c04bb11e3c6621d166c42c1c18df';
const attachmentReceipts = {
  'SB_INPUT_HANDOFF_COMPLETION_EXECUTION_20261128.md': attachmentContract,
  'SB_USER_INPUT_MAPPING_RETURN_20261128.md': '5c44db2f9baea085142a712ebd4e66ce7b287e828d3ee8a7b25b77ed10121165',
  'SB_QUOTE_AND_ATTACHMENT_DESIGN_20261128.md': '23df4b41975219e38e6cf40468c5c0aad460bf59f53421699cddb0881c2ad234',
  'SB_USER_INPUT_RECEIPT_20261128.md': 'f332d2e2e51b8380c74401210dc728956eb13e597ce0fe5d9f9dea39868db759',
};
const attachmentFiles = [
  ['alipay-user-screenshot.png', 1411872, '78863650a77c87fee9569d737b78eea1163b03493077d64a19ca4cf56650e29a', 'reference_only'],
  ['tonghuashun-user-screenshot.png', 109014, '38372161847547d747632da79925fec1ac244d5a486f830b60c55a0ac214ce35', 'reference_only'],
  ['user-submission.json', 8600, '4a1949290689facb55918d04fbdaa1499eb02a803b8616d1b2b7f40204373395', 'observation'],
  ['user-clarification-01.json', 2220, 'fd7c14ac387e72f2c00b4d58ac818078b325aa01ad55957b74064dd766822263', 'observation'],
  ['account-observation-mapping.json', 340217, 'f984580d6de8845950ff2b290f4aa7c763202416bc445e8825c83c43cb6b14c5', 'observation'],
  ['manifest.json', 1612, 'c5940cd4bad5ad9c0f502e156e47ea0cf60d14fc5cf02d8025ed123c858bfe84', 'source_manifest'],
];
function privateAttachmentDirectory(directory, expected) {
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || fs.realpathSync(directory) !== directory || stat.uid !== process.getuid()
    || (stat.mode & 0o777) !== 0o700
    || JSON.stringify(fs.readdirSync(directory).sort()) !== JSON.stringify([...expected].sort()))
    throw Error('ATTACHMENT_PRIVATE_SET_REFUSED');
}
function privateAttachmentFile(filename, pin) {
  if (fs.lstatSync(filename).uid !== process.getuid() || fs.realpathSync(filename) !== filename)
    throw Error('ATTACHMENT_PRIVATE_FILE_REFUSED');
  return wf3Read(filename, pin, 0o600);
}
function prepareAttachment(base, audit, privateRoot) {
  const controlAudit = path.join(wf3Control, 'docs/audits/platform-productization-2026-11-21');
  for (const [name, sha256] of Object.entries(attachmentReceipts)) wf3Read(path.join(controlAudit, name), { sha256 });
  const originals = path.join(base, 'jobs/fams-sb-user-input-20261128');
  const normalized = path.join(base, 'jobs/fams-sb-user-input-normalization-20261128');
  const inputFiles = attachmentFiles.map(([name, bytes, sha256, role]) => ({ path: name, bytes, sha256, role }));
  privateAttachmentDirectory(originals, inputFiles.slice(0, 4).map(file => file.path));
  privateAttachmentDirectory(normalized, inputFiles.slice(4).map(file => file.path));

  const oldRoot = path.join(base, 'jobs/fams-sb-current-source-20261127');
  const oldReceipt = JSON.parse(wf3Read(path.join(audit, 'SB_CURRENT_SOURCE_RETURN_20261127.json'),
    { sha256: '3928b3c36073b70f28f62c0bdafbd26a2e31c546406a3e3530e803bde572ac97' }));
  const oldPins = oldReceipt.privatePackage.fileIdentities;
  privateAttachmentDirectory(oldRoot, Object.keys(oldPins));
  // Only the manifest scope and the two current account identities inform this binding.
  const { scope } = JSON.parse(privateAttachmentFile(path.join(oldRoot, 'manifest.json'), oldPins['manifest.json']));
  const groups = ['alipay', 'tonghuashun'];
  const bindings = groups.map(accountGroup => {
    const name = accountGroup + '.json';
    const { current } = JSON.parse(privateAttachmentFile(path.join(oldRoot, name), oldPins[name]));
    const { principalId, sourceAccountId: accountId } = current;
    if (current.accountGroup !== accountGroup || principalId !== scope.principalId
      || typeof principalId !== 'string' || !principalId || typeof accountId !== 'string' || !accountId)
      throw Error('ATTACHMENT_SCOPE_REFUSED');
    return { accountGroup, principalId, accountId };
  });
  const accountIds = bindings.map(binding => binding.accountId);
  if (JSON.stringify(scope.accountGroups) !== JSON.stringify(groups) || new Set(accountIds).size !== groups.length)
    throw Error('ATTACHMENT_SCOPE_REFUSED');

  const inputRoot = path.join(privateRoot, 'inputs');
  const fixed = inputFiles.map((file, index) => ({
    ...file, path: 'attachment-inputs/' + file.path, inputSource: path.join(inputRoot, file.path),
    fixedBytes: privateAttachmentFile(path.join(index < 4 ? originals : normalized, file.path), file),
  }));
  const declaration = Buffer.from(JSON.stringify({
    schemaVersion: 'fams.sb-source-use.v1', stageId: 'S-B', consumerPrincipal: scope.principalId,
    allowedAccountIds: accountIds, allowedActions: ['observe_account'], userEvidenceRef: 'SB-20261128-isolated-attachment-observation',
    issuedAt: '2026-11-28T09:00:00Z', validUntil: '2026-11-28T10:00:00Z', inputFiles,
  }));
  const grant = { principalId: scope.principalId, accountIds, scopes: ['platform:read'] };
  const startup = {
    schemaVersion: 'fams.sb-normal-startup.v1', mode: 'observe',
    entryPolicy: { trustedOrigins: ['http://127.0.0.1:4173'], sessionCookieName: 'fams_candidate' },
    restGrants: [
      { tokenEnv: 'FAMS_PLATFORM_GRANT_TEST', grant },
      { tokenEnv: 'FAMS_PLATFORM_GRANT_TEST_NO_READ', grant: { ...grant, scopes: ['platform:write'] } },
      { tokenEnv: 'FAMS_PLATFORM_GRANT_TEST_OTHER', grant: { ...grant, principalId: 'synthetic-unrelated-subject' } },
    ],
    mcpGrants: [{ subject: 'token:synthetic-attachment-grant', grant }],
    observation: { profile: 'fams.sb-user-attachment.v1', accountBindings: bindings, root: '/repo/attachment-inputs',
      declarationPath: '/repo/attachment-use.json', declarationBytes: declaration.length, declarationSha256: hash(declaration),
      expectedPrincipalId: grant.principalId, expectedAccountIds: accountIds, requiredUse: 'observe_account' },
  };
  const controls = [
    ['attachment-use.json', declaration], ['attachment-observe-startup.json', Buffer.from(JSON.stringify(startup))],
    ['attachment-attached-startup.json', Buffer.from(JSON.stringify({ ...startup, mode: 'attached' }))],
  ].map(([name, bytes]) => ({ path: name, bytes: bytes.length, sha256: hash(bytes), fixedBytes: bytes, inputSource: path.join(privateRoot, name) }));
  const packageFiles = [...fixed, ...controls];
  if (!fs.existsSync(privateRoot)) {
    fs.mkdirSync(privateRoot, { mode: 0o700 });
    fs.mkdirSync(inputRoot, { mode: 0o700 });
    for (const row of packageFiles) fs.writeFileSync(row.inputSource, row.fixedBytes, { flag: 'wx', mode: 0o600 });
  }
  privateAttachmentDirectory(privateRoot, ['inputs', ...controls.map(file => file.path)]);
  privateAttachmentDirectory(inputRoot, inputFiles.map(file => file.path));
  for (const row of packageFiles) privateAttachmentFile(row.inputSource, row);
  return packageFiles;
}
const wf3Symbols=['000001','603323'];
const wf3Rows=['code','name','industryName','source','fetchedAt','sourceProviders','sourceRefs'];
const wf3CachePins=[
  {name:'a-share-quote-list-canonical.json',bytes:3346054,sha256:'4975374abd8b99e8029667a5d25baf1e27593e514bc0242db00f071131ba77f5',
    schemaVersion:'fams.a_share_quote_list_canonical.v1',generatedAt:'2026-06-04T13:20:28.727Z',
    industryName:'J66货币金融服务',source:'fams_quote_list_canonical',rowTime:'2026-06-03T14:06:51.661Z'},
  {name:'a-share-quote-list-cache.json',bytes:1574506,sha256:'eaa96d466710c609c76765755a6d32cc98447eb85ddafe8bc0370a9b403bacf5',
    schemaVersion:'fams.a_share_quote_list_cache.v1',provider:'eastmoney',fetchedAt:'2026-10-19T02:11:39.286Z',
    industryName:'银行Ⅱ',source:'eastmoney_quote_list',rowTime:'2026-10-19T02:11:39.286Z'},
];
const wf3BarsPin={name:'canonical-bars.json',bytes:232429,sha256:'1a116a408b27a1209491faa16b0b06649167d3df31b031a7a9457c9e8f2d719e'};
const wf3HistoryPin={name:'rotation-volatility-contract-audit.json',sha256:'d21112fc30cf1efd51f357fc91aae6b97ef3a119bd13ec2aad05cdfb3d43d382'};
const wf3Verifier='backend/scripts/verify-investment-workflow-rotation-strategy.ts';
const wf3VerifierSha='094489eccb9dcadcf4ca04abfac6ff2499abf8f9b4f5794753c3e09dd537170b';
const wf3FrozenExecution='bbc7bca40833646a3f0a65cc42a264b820dd0442b049be0b5fef99f7c2430907';
const wf3ManifestSha='c722ff8dc707194375bc251c52bc226540375cd4e03fcea45d6653c66fc65899';
const wf3CacheEnvelope=['schemaVersion','provider','generatedAt','fetchedAt'];
const wf3Encode=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');

function wf3Read(filename,pin,mode) {
  // On DrvFS the pinned control mount may differ in path capitalization.
  const stat=fs.lstatSync(filename,{bigint:true});
  if(!stat.isFile()||stat.nlink!==1n||stat.size>4n*1024n**2n
    ||(mode!==undefined&&(stat.mode&0o777n)!==BigInt(mode))
    ||(pin.bytes!==undefined&&BigInt(pin.bytes)!==stat.size)) throw Error('WF3_SOURCE_FILE_REFUSED');
  const fingerprint=s=>[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs,s.mode,s.nlink].join(':');
  const fd=fs.openSync(filename,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
  try {
    if(fingerprint(fs.fstatSync(fd,{bigint:true}))!==fingerprint(stat)) throw Error('WF3_SOURCE_CHANGED');
    const bytes=fs.readFileSync(fd);
    if(fingerprint(fs.fstatSync(fd,{bigint:true}))!==fingerprint(stat)
      ||fingerprint(fs.lstatSync(filename,{bigint:true}))!==fingerprint(stat)||hash(bytes)!==pin.sha256)
      throw Error('WF3_SOURCE_CHANGED');
    return bytes;
  } finally {fs.closeSync(fd);}
}

function wf3Cache(document,pin,project) {
  if(document.schemaVersion!==pin.schemaVersion||!Array.isArray(document.items)||document.itemCount!==document.items.length
    ||['provider','generatedAt','fetchedAt'].some(key=>document[key]!==pin[key])) throw Error('WF3_CACHE_SCHEMA_REFUSED');
  const items=wf3Symbols.map(code=>{
    const matching=document.items.filter(row=>row.code===code);
    if(matching.length!==1) throw Error('WF3_CACHE_SYMBOL_SET_REFUSED');
    const row=matching[0];
    if(typeof row.name!=='string'||!row.name||row.industryName!==pin.industryName||row.source!==pin.source||row.fetchedAt!==pin.rowTime)
      throw Error('WF3_CACHE_METADATA_REFUSED');
    return Object.fromEntries(wf3Rows.filter(key=>Object.hasOwn(row,key)).map(key=>[key,row[key]]));
  });
  const result={...Object.fromEntries(wf3CacheEnvelope.filter(key=>Object.hasOwn(document,key)).map(key=>[key,document[key]])),itemCount:2,items};
  if(!project&&(document.items.length!==2||JSON.stringify(result)!==JSON.stringify(document))) throw Error('WF3_CACHE_ALLOWLIST_REFUSED');
  return result;
}

function readFixedWf3Inputs() {
  const root=fs.lstatSync(wf3Root);
  const names=['manifest.json',wf3BarsPin.name,...wf3CachePins.map(pin=>pin.name)].sort();
  if(!root.isDirectory()||fs.realpathSync(wf3Root)!==wf3Root||(root.mode&0o777)!==0o700
    ||JSON.stringify(fs.readdirSync(wf3Root).sort())!==JSON.stringify(names)) throw Error('WF3_PRIVATE_SET_REFUSED');
  const manifestPath=path.join(wf3Root,'manifest.json');
  const manifestBytes=wf3Read(manifestPath,{sha256:wf3ManifestSha},0o600);
  const manifest=JSON.parse(manifestBytes);
  const files=wf3CachePins.map((pin,index)=>{
    const file=manifest.caches[index].derived;
    const inputSource=path.join(wf3Root,pin.name);
    const bytes=wf3Read(inputSource,file,0o600);
    wf3Cache(JSON.parse(bytes),pin,false);
    return {...file,inputSource,path:'backend/data/'+pin.name};
  });
  const barsPath=path.join(wf3Root,wf3BarsPin.name);
  wf3Read(barsPath,wf3BarsPin,0o600);
  return {manifest,files:[...files,{path:'wf3-input/canonical-bars.json',inputSource:barsPath,bytes:wf3BarsPin.bytes,sha256:wf3BarsPin.sha256},
    {path:'wf3-input/manifest.json',inputSource:manifestPath,bytes:manifestBytes.length,sha256:wf3ManifestSha}]};
}

if(jobId==='__wf3_prepare_inputs'&&process.argv.length===3){
  if (repo!=='/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1') throw Error('FIXED_INVOCATION_REQUIRED');
  const caches=wf3CachePins.map(pin=>{
    const originalPath=path.join(wf3Control,'backend/data',pin.name);
    const source=JSON.parse(wf3Read(originalPath,pin));
    const bytes=wf3Encode(wf3Cache(source,pin,true));
    return {bytes,origin:{path:originalPath,bytes:pin.bytes,sha256:pin.sha256,itemCount:source.itemCount},
      derived:{name:pin.name,bytes:bytes.length,sha256:hash(bytes),itemCount:2}};
  });
  const barsOrigin=path.join(path.dirname(wf3Root),'fams-sb-current-source-20261127',wf3BarsPin.name);
  const bars=wf3Read(barsOrigin,wf3BarsPin,0o600);
  const parsed=JSON.parse(bars);
  if(JSON.stringify(Object.keys(parsed.raw).sort())!==JSON.stringify(wf3Symbols)
    ||wf3Symbols.some(code=>parsed.raw[code].length!==120||parsed.raw[code].some(row=>row.symbol!==code)))
    throw Error('WF3_BARS_SCOPE_REFUSED');
  const manifest={schemaVersion:'fams.sb.wf3-fixed-input.v1',purpose:'original_wf3_historical_compatibility_only',
    executionContractSha256:wf3FrozenExecution,symbols:wf3Symbols,allowedRowFields:wf3Rows,
    caches:caches.map(({bytes:_bytes,...record})=>record),bars:{origin:barsOrigin,...wf3BarsPin,rows:[120,120]}};
  const manifestBytes=wf3Encode(manifest);
  fs.mkdirSync(wf3Root,{mode:0o700});
  for(const row of [...caches.map(c=>({name:c.derived.name,bytes:c.bytes})),{name:wf3BarsPin.name,bytes:bars},
    {name:'manifest.json',bytes:manifestBytes}]) fs.writeFileSync(path.join(wf3Root,row.name),row.bytes,{flag:'wx',mode:0o600});
  process.stdout.write(hash(manifestBytes)+'\n');
  process.exit(0);
}
if(jobId==='__wf3_check_inputs'&&process.argv.length===3){
  const {manifest,files}=readFixedWf3Inputs();
  process.stdout.write(JSON.stringify({manifest,files:files.map(({inputSource:_input,...file})=>file)})+'\n');
  process.exit(0);
}
const piRoot='/home/administrator/.local/share/fams-research/imports/fams-sb-pi-supplement-20261127';
const piPins={manifestSha256:'8a2fba25edd29569f69539b9abed911ad502ddc3c71d77bda3832c17b961ee18',
  sumsSha256:'c35482951ce4b45b838dfbcd082c321b1d594efb7b8162eec9328cb72d94c17c'};
const piModes=new Set(['types','quality','release-build','legacy-regression','normal-assembly','normal-core','wf3-real-source','attachment-observe','attachment-quality','attachment-ui','transition-planning-pure','transition-planning-transaction','transition-planning-directive','transition-planning-profit','transition-planning-transfer','transition-facts-compatibility']);
piModes.add('operation-audit');
piModes.add('operation-audit-mcp');
piModes.add('transition-planning-functional');
piModes.add('native-build');
piModes.add('native-package');
piModes.add('workflow-package');
piModes.add(WORKFLOW_FRESHNESS_MODE);
const legacyC4Root='/home/administrator/.local/share/fams-research/imports/fams-sb-legacy-static-c4-20261127';
const legacyC4Name='c4-overheat-only-stock-ablation.json';
const legacyC4Hash='ca95de3cabc8535c52396d4b43afbeb57834b754d56464466a1b13a8978503db';
function verifyPiSupplement() {
  const privateDir=directory=>{
    const entry=fs.lstatSync(directory);
    if(!entry.isDirectory()||(entry.mode&0o777)!==0o700)throw Error('PI_DIRECTORY_REFUSED');
  };
  const pinnedFile=(filename,expected,size)=>{
    const file=fs.lstatSync(filename);
    if(!file.isFile()||file.nlink!==1||(file.mode&0o777)!==0o400||file.size!==size)throw Error('PI_FILE_REFUSED');
    const bytes=fs.readFileSync(filename);
    const after=fs.lstatSync(filename);
    if(file.ino!==after.ino||file.dev!==after.dev||file.mtimeMs!==after.mtimeMs||file.ctimeMs!==after.ctimeMs||hash(bytes)!==expected)
      throw Error('PI_BYTES_DRIFT');
    return bytes;
  };
  if(fs.realpathSync(piRoot)!==piRoot)throw Error('PI_ROOT_REFUSED');
  privateDir(piRoot);
  const control=(name,pin)=>{
    const filename=path.join(piRoot,name),size=fs.lstatSync(filename).size;
    if(size>4*1024**2)throw Error('PI_CONTROL_LIMIT');
    return pinnedFile(filename,pin,size);
  };
  const manifest=JSON.parse(control('manifest.json',piPins.manifestSha256));
  const sums=control('SHA256SUMS',piPins.sumsSha256).toString('utf8');
  if(manifest.schemaVersion!=='fams.sb.offline-dependency-supplement.v1'||manifest.files.length!==14319
    ||manifest.totalBytes!==67679390||manifest.packages.length!==99||manifest.optionalMissing.length!==0
    ||manifest.originalToolchainManifestSha256!=='7caa941ec0fe94bd1bebae818099c1187d30fcf39f195cc4acd81a2682a51417')
    throw Error('PI_MANIFEST_MISMATCH');
  const byPath=new Map();
  const dirs=new Set(['']);
  let total=0,allocatedBytes=0;
  for(const row of manifest.files){
    if(!row.path.startsWith('scope/')||row.path.includes('\\')||row.path.split('/').some(part=>!part||part==='.'||part==='..')
      ||!Number.isSafeInteger(row.bytes)||row.bytes<0||!/^[a-f0-9]{64}$/.test(row.sha256)||byPath.has(row.path))
      throw Error('PI_PATH_REFUSED');
    byPath.set(row.path,row);
    total+=row.bytes;
    for(let dir=path.posix.dirname(row.path);dir!=='.';dir=path.posix.dirname(dir))dirs.add(dir);
  }
  if(total!==manifest.totalBytes||sums!==manifest.files.map(row=>`${row.sha256}  ${row.path}\n`).join('')+`${piPins.manifestSha256}  manifest.json\n`)
    throw Error('PI_FILE_SET_MISMATCH');
  const seen=new Set();
  const walk=relative=>{
    const absolute=path.join(piRoot,relative);
    privateDir(absolute);
    allocatedBytes+=fs.lstatSync(absolute).blocks*512;
    for(const item of fs.readdirSync(absolute,{withFileTypes:true})){
      const name=relative?relative+'/'+item.name:item.name,filename=path.join(piRoot,name);
      if(item.isDirectory()&&dirs.has(name)){walk(name);continue;}
      if(!item.isFile())throw Error('PI_FILE_SET_MISMATCH');
      if(['manifest.json','SHA256SUMS'].includes(name)){allocatedBytes+=fs.lstatSync(filename).blocks*512;continue;}
      const row=byPath.get(name);
      if(!row)throw Error('PI_FILE_SET_MISMATCH');
      pinnedFile(filename,row.sha256,row.bytes);
      allocatedBytes+=fs.lstatSync(filename).blocks*512;
      seen.add(name);
    }
  };
  walk('');
  if(seen.size!==byPath.size)throw Error('PI_FILE_SET_MISMATCH');
  return {root:piRoot,...piPins,files:seen.size,bytes:total,allocatedBytes};
}
if(jobId==='__verify_pi_supplement'){
  const identityPath=mode;
  if(process.argv.length!==4||!/^\/home\/administrator\/\.local\/share\/fams-research\/jobs\/fams-sb-transition-[0-9]{3}\/source-identity\.json$/.test(identityPath??''))
    throw Error('PI_VERIFIER_INVOCATION_REFUSED');
  const identity=JSON.parse(fs.readFileSync(identityPath,'utf8'));
  if(!piModes.has(identity.mode)||identity.runtimeScripts?.['prepare-sb-transition-job.mjs']!==hash(fs.readFileSync(fileURLToPath(import.meta.url)))
    ||JSON.stringify(identity.piSupplement)!==JSON.stringify(verifyPiSupplement()))throw Error('PI_EXECUTION_IDENTITY_MISMATCH');
  process.exit(0);
}
if (repo !== '/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1'
  || !/^fams-sb-transition-[0-9]{3}$/.test(jobId || '') || (!workflowPackage&&!nativeBuild&&!workflowFreshness&&!candidateControls&&!operationAuditMode&&!operationAuditUiMode&&!functionalUiMode&&mode!=='transition-planning-functional'&&!['component', 'types', 'ui', 'ui-intake', 'ui-cold', 'ui-performance', 'legacy-regression', 'frontend-types','quality','release-build','cleanup-probe','roles','coordination','performance-series','integration-delta','qualification-delta','platform-delta','real-source','source-boundary','normal-assembly','normal-core','wf3-real-source','attachment-observe','attachment-quality','attachment-ui','transition-planning-pure','transition-planning-transaction','transition-planning-directive','transition-planning-profit','transition-planning-transfer','transition-facts-compatibility','transition-planning-ui','transition-planning-ui-profit','transition-planning-ui-setup'].includes(mode))) throw Error('FIXED_INVOCATION_REQUIRED');
const base = path.join(os.homedir(), '.local/share/fams-research');
const attachmentRoot = path.join(base, 'jobs/fams-sb-attachment-consumption-20261128');
const audit = path.join(repo, 'docs/audits/platform-productization-2026-11-21');
const ledger = path.join(audit, 'SB_RUN_LEDGER.jsonl');
fs.appendFileSync(ledger, JSON.stringify({ at: new Date().toISOString(), jobId, mode, phase: 'prepare',
  attempt: 'original-SB-CODEX_FIX-after-consolidated-R1', engineeringHourGate: null, launchQuota: null,
  invalidatedBoundary: mode==='attachment-ui'?'Attachment workspace scoped controls and display only':attachmentMode?'Frozen latest attachment observation and ETF exact quote delta':mode==='wf3-real-source'?'Original WF-3 mixed-input historical compatibility, previously missing exact data and runner':mode==='normal-core'?'F01–F06/F07–F08 normal source, plan, transaction and transport controls':mode==='ui-cold'?'SB-12 cold capabilities/account preparation within 3 seconds, explicit unavailable state and recovery only':mode==='ui-intake'?'source workbook parsing, provenance and scoped fact confirmation only':'current stage changes are recorded in SB_PROGRESS; unchanged evidence reused explicitly' }) + '\n');
const contract = 'docs/audits/platform-productization-2026-11-21/SB_TRANSITION_CONTRACT.md';
if (hash(fs.readFileSync(path.join(repo, contract))) !== '4ae4c629fa2f417348ae1d6d01e92fa1676bd6a8e6b8d2c3afce51a8a26450d7') throw Error('CONTRACT_DRIFT');
const deltaContract = 'docs/audits/platform-productization-2026-11-21/SB_CORE_SWING_AND_SERIES_CONTRACT.md';
if (hash(fs.readFileSync(path.join(repo, deltaContract))) !== 'ffa2a30e25788ccb2b14b19adb8a723f4482a04b4a192e0dc17efa2f9714ea5e') throw Error('DELTA_CONTRACT_DRIFT');
const reviewAddendum = 'docs/audits/platform-productization-2026-11-21/SB_V13_REVIEW_DISPOSITION_20261127.md';
if (hash(fs.readFileSync(path.join(repo, reviewAddendum))) !== '5d6d1c6f22ead54a3b05497d0424c13b6ba38b75c59d4c533a78e7477c173fb5') throw Error('REVIEW_ADDENDUM_DRIFT');
const normalContract = 'docs/audits/platform-productization-2026-11-21/SB_NORMAL_SOURCE_ASSEMBLY_CONTRACT_20261127.md';
const gateReview = 'docs/audits/platform-productization-2026-11-21/SB_ACCEPTANCE_GATE_RATIONALITY_REVIEW_20261128.md';
const normalContractSha256 = hash(fs.readFileSync(path.join(repo, normalContract)));
const gateReviewSha256 = hash(fs.readFileSync(path.join(repo, gateReview)));
if (normalContractSha256 !== '44e7cfb86cc4a0bdd1d879ed3342a07ccb56141f7ac33fe62f674d42ff35d89a'
  || gateReviewSha256 !== 'fa8b178ff95d3e34af13a44c43fcf9426271bf92c516ec1f467cc73c03011d9c')
  throw Error('NORMAL_ASSEMBLY_CONTRACT_DRIFT');
const csvContractMode = mode==='ui-intake' || mode==='platform-delta';
const csvContractBytes = csvContractMode
  ? fs.readFileSync('/mnt/c/workspace/financial-asset-manager/'+contract) : null;
const csvContractSha256 = csvContractBytes ? hash(csvContractBytes) : null;
if (csvContractMode && csvContractSha256!=='65c2355e7111415a38120aa9864004b993ae1efadf1ea2df3ef57341057226fa')
  throw Error('CSV_CONTRACT_DRIFT');
const toolchain = path.join(base, 'imports/fip-two-strategy-toolchain');
if (hash(fs.readFileSync(path.join(toolchain, 'SHA256SUMS'))) !== '7caa941ec0fe94bd1bebae818099c1187d30fcf39f195cc4acd81a2682a51417') throw Error('TOOLCHAIN_MANIFEST_DRIFT');
const active = spawnSync('systemctl', ['--user', 'list-units', '--all', '--no-legend', '--plain', 'fams-research-fams-sb-transition-*.scope'], { encoding: 'utf8' });
if (active.status !== 0 || active.stdout.split('\n').some(l => /\b(active|activating|deactivating)\b/.test(l))) throw Error('SERIAL_SCOPE_NOT_CLEAR');
const piSupplement=piModes.has(mode)?verifyPiSupplement():null;
const workflowPackageTool = workflowPackage ? await import('./native-candidate-artifacts.mjs') : null;
const files = workflowPackage
  ? workflowPackageTool.selectWorkflowPackageBase(workflowPackageTool.workflowPackageBase, path.join(repo, 'backend/package-lock.json'))
  : new Map();
function select(relative) {
  if (files.has(relative)) return;
  if (relative === 'frontend/acceptance/SbAccountCandidate.control.tsx') {
    if (mode !== 'candidate-ui') throw Error('PRIVATE_ACCEPTANCE_ENTRY_REFUSED');
    const full = path.join(repo, relative);
    if (fs.realpathSync(full) !== full || !fs.lstatSync(full).isFile()) throw Error('SOURCE_LINK_REFUSED');
    const bytes = fs.readFileSync(full);
    files.set(relative, { path: relative, sha256: hash(bytes), bytes: bytes.length });
    select('frontend/src/components/investment-workflow/SbTransitionPolicyEditor.tsx');
    select('frontend/src/services/platformWorkflowService.ts');
    select('frontend/src/components/investment-workflow/SbAccountWorkspace.css');
    return;
  }
  if (path.isAbsolute(relative) || relative.includes('\\') || relative.split('/').includes('..')
    || !/^(backend\/src\/.+\.ts|backend\/scripts\/(verify-investment-workflow-portfolio-policy|verify-investment-workflow-rotation-strategy)\.ts|backend\/scripts\/platform\/(verify-sb-operation-audit|verify-sb-transition-planning|verify-sb-transition|verify-sb-user-attachment|verify-sb-roles|verify-sb-wf3-real-source|verify-sb-coordination|verify-sb-performance-series|verify-sb-real-source|verify-sb-normal-source-assembly|verify-sb-normal-transport|verify-two-strategy-decisions|sb-transition-test-host|sb-transition-fixture)\.ts|scripts\/(run-sb-transition-task|run-native-backend-build|verify-sb-transition-ui|verify-sb-account-candidate-ui|validate-sb-source-snapshot|verify-sb-source-boundary|fams-platform-backend|prepare-sb-platform-deployment)\.mjs|frontend\/src\/.+\.(tsx?|css)|frontend\/(index\.html|postcss\.config\.js|tailwind\.config\.js)|docs\/audits\/platform-productization-2026-11-21\/SB_(TRANSITION_CONTRACT|CORE_SWING_AND_SERIES_CONTRACT|V13_REVIEW_DISPOSITION_20261127)\.md)$/.test(relative)) throw Error(`SOURCE_REFUSED:${relative}`);
  const full = path.join(repo, relative);
  if (fs.realpathSync(full) !== full || !fs.lstatSync(full).isFile()) throw Error('SOURCE_LINK_REFUSED');
  const bytes = fs.readFileSync(full);
  files.set(relative, { path: relative, sha256: hash(bytes), bytes: bytes.length });
  if (/\.(tsx?|mjs)$/.test(relative)) {
    const pattern = /(?:from\s*|import\s*\(|import\s*)['"]([^'"]+)['"]/g;
    for (const match of bytes.toString().matchAll(pattern)) {
      if (!match[1].startsWith('.')) continue;
      // Only these runner modes execute the dynamic backend-build import.
      if (!['native-build','native-package','workflow-freshness'].includes(mode)
        && relative==='scripts/run-sb-transition-task.mjs' && match[1]==='./run-native-backend-build.mjs') continue;
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(relative), match[1]));
      const candidates = target.endsWith('.js') ? [target.slice(0, -3) + '.ts'] : [target, target + '.ts', target + '.tsx', target + '/index.ts', target + '/index.tsx'];
      const resolved = candidates.find(r => fs.existsSync(path.join(repo, r)) && fs.lstatSync(path.join(repo, r)).isFile());
      if (!resolved) throw Error(`UNRESOLVED_CODE_IMPORT:${relative}:${match[1]}`);
      select(resolved);
    }
  }
}
function selectNativeFile(relative) {
  const packageFile = nativePackage && ['backend/package-lock.json', 'scripts/native-candidate-artifacts.mjs'].includes(relative);
  const sharedFile = workflowFreshness && relative === 'scripts/native-workflow-source-inputs.mjs';
  const workflowTool = workflowPackage && ['scripts/run-native-backend-build.mjs',
    'scripts/native-workflow-source-inputs.mjs', 'scripts/native-candidate-artifacts.mjs'].includes(relative);
  if ((!workflowTool && (!nativeSelection || (!packageFile && !sharedFile && !/^(backend\/src\/.+\.ts|backend\/(package\.json|tsconfig\.json|prisma\/schema\.prisma)|scripts\/run-native-backend-build\.mjs)$/.test(relative))))
    || relative.split('/').includes('..')) throw Error('NATIVE_BUILD_PATH_REFUSED');
  const full = path.join(repo, relative), stat = fs.lstatSync(full);
  if (!stat.isFile() || fs.realpathSync(full) !== full || (workflowPackage && stat.nlink !== 1)) throw Error('NATIVE_BUILD_LINK_REFUSED');
  const bytes = fs.readFileSync(full);
  files.set(relative, { path: relative, sha256: hash(bytes), bytes: bytes.length });
}
const pureVerifiers = { roles: 'verify-sb-roles', coordination: 'verify-sb-coordination', 'performance-series': 'verify-sb-performance-series', 'real-source':'verify-sb-real-source', 'normal-assembly':'verify-sb-normal-source-assembly', 'normal-core':'verify-sb-normal-source-assembly', 'transition-planning-pure':'verify-sb-transition-planning', 'transition-planning-transaction':'verify-sb-transition-planning', 'transition-planning-directive':'verify-sb-transition-planning', 'transition-planning-profit':'verify-sb-transition-planning', 'transition-planning-transfer':'verify-sb-transition-planning', 'transition-facts-compatibility':'verify-sb-transition' };
pureVerifiers['operation-audit']='verify-sb-operation-audit';
pureVerifiers['operation-audit-mcp']='verify-sb-operation-audit';
pureVerifiers['transition-planning-functional']='verify-sb-transition-planning';
if(operationAuditMode||operationAuditUiMode){
  const name='docs/audits/platform-productization-2026-11-21/SB_DATA_ACCESS_AUDIT_HARDENING_20261130.md'
  const bytes=fs.readFileSync('/mnt/c/workspace/financial-asset-manager/'+name)
  if(hash(bytes)!=='9c45ce616d86b2f1e32fbf172050e8992411481cfe445541b1ece7ed767eebdc')throw Error('AUDIT_CONTRACT_DRIFT')
  files.set(name,{path:name,bytes:bytes.length,sha256:hash(bytes),fixedBytes:bytes})
}
if(functionalUiMode||mode==='transition-planning-functional'||mode==='transition-planning-pure'||mode==='transition-planning-transaction'||mode==='transition-planning-directive'||mode==='transition-planning-profit'||mode==='transition-planning-transfer'||mode==='transition-facts-compatibility'||mode==='transition-planning-ui'||mode==='transition-planning-ui-profit'||mode==='transition-planning-ui-setup'){
  const name='docs/FAMS_ACCOUNT_TRANSITION_PLAN.md';
  const bytes=fs.readFileSync('/mnt/c/workspace/financial-asset-manager/'+name);
  if(hash(bytes)!=='2ed3acf15c92c4a4ea7856109e7ac88d9103dccfe0e70c0e745ff6e65df80f6c')throw Error('TRANSITION_PLANNING_CONTRACT_DRIFT');
  files.set(name,{path:name,bytes:bytes.length,sha256:hash(bytes),fixedBytes:bytes});
}
if(workflowPackage){
  for (const name of ['run-native-backend-build.mjs', 'native-workflow-source-inputs.mjs', 'native-candidate-artifacts.mjs'])
    selectNativeFile('scripts/' + name);
}else if(nativeSelection){
  const walk = relative => {
    for (const entry of fs.readdirSync(path.join(repo, relative), { withFileTypes: true })) {
      const child = relative + '/' + entry.name;
      if (entry.isSymbolicLink()) throw Error('NATIVE_BUILD_LINK_REFUSED');
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile() && entry.name.endsWith('.ts')) selectNativeFile(child);
    }
  };
  walk('backend/src');
  for (const relative of ['backend/package.json', 'backend/tsconfig.json', 'backend/prisma/schema.prisma',
    'scripts/run-native-backend-build.mjs', ...(workflowFreshness ? ['scripts/native-workflow-source-inputs.mjs'] : [])])
    selectNativeFile(relative);
}else if(candidateControls){
  select('frontend/src/components/investment-workflow/sbAccountCandidate.controls.ts');
  if(mode==='candidate-ui'){
    select('frontend/acceptance/SbAccountCandidate.control.tsx');
    select('scripts/verify-sb-account-candidate-ui.mjs');
  }
}else if(mode==='wf3-real-source') {
  select(wf3Verifier);
  if(files.get(wf3Verifier).sha256!==wf3VerifierSha) throw Error('WF3_ORIGINAL_VERIFIER_DRIFT');
  select('backend/scripts/platform/verify-sb-wf3-real-source.ts');
} else if(attachmentMode) {
  select('backend/scripts/platform/verify-sb-user-attachment.ts');
  if (mode === 'attachment-quality') {
    select('backend/scripts/platform/verify-sb-transition.ts');
    select('backend/scripts/platform/verify-sb-normal-source-assembly.ts');
    select('backend/src/mcp/portfolioStdio.ts');
    select('backend/src/index.ts');
  }
} else if(mode==='source-boundary') {
  select('scripts/verify-sb-source-boundary.mjs');
} else if(mode==='release-build') {
  select('backend/src/index.ts');
  select('backend/src/platform/account-context/normalStdioProxy.ts');
  select('scripts/fams-platform-backend.mjs');
  select('scripts/prepare-sb-platform-deployment.mjs');
} else if(mode==='transition-planning-ui-setup'||operationAuditUiMode||functionalUiMode){
  select('backend/scripts/platform/sb-transition-test-host.ts');
} else if (Object.hasOwn(pureVerifiers, mode)) {
  select(`backend/scripts/platform/${pureVerifiers[mode]}.ts`);
} else {
  select('backend/scripts/platform/verify-sb-transition.ts');
  select('backend/src/platform/account-context/applicationHost.ts');
  select('backend/src/platform/account-context/normalRegistration.ts');
  if(mode==='types'||mode==='quality'){
    select('backend/scripts/platform/verify-sb-operation-audit.ts');
    select('backend/scripts/platform/sb-transition-test-host.ts');
    select('backend/scripts/platform/verify-sb-transition-planning.ts');
    select('backend/scripts/platform/verify-sb-real-source.ts');
    select('backend/scripts/platform/verify-sb-normal-source-assembly.ts');
    select('backend/src/mcp/portfolioStdio.ts');
    select('backend/src/mcp/portfolioHttp.ts');
    select('backend/src/index.ts');
  }
}
if (!workflowPackage) {
  select('scripts/run-sb-transition-task.mjs'); select(contract); select(deltaContract); select(reviewAddendum);
}
if (csvContractBytes) {
  files.set(contract,{path:contract,bytes:csvContractBytes.length,sha256:csvContractSha256,fixedBytes:csvContractBytes});
}
// S-F workflow freshness: overlay the frozen control-root source set on the native base.
// The overlay is source only: no account, market, research value or financial sample.
let workflowFreshnessOverlay=null;
if(workflowFreshness || workflowPackage){
  const manifestPath=path.join(WORKFLOW_FRESHNESS_SOURCE_ROOT,WORKFLOW_FRESHNESS_MANIFEST_RELATIVE);
  if (workflowPackage) {
    const stat = fs.lstatSync(manifestPath);
    if (!stat.isFile() || stat.nlink !== 1 || fs.realpathSync(manifestPath) !== manifestPath)
      throw Error('WORKFLOW_SOURCE_MANIFEST_LINK_REFUSED');
  }
  const manifestBytes=fs.readFileSync(manifestPath);
  const manifest=parseWorkflowFreshnessManifest(manifestBytes);
  workflowFreshnessOverlay=applyWorkflowFreshnessOverlay({files,repo:workflowPackage ? workflowPackageTool.workflowPackageBase : repo,
    sourceRoot:WORKFLOW_FRESHNESS_SOURCE_ROOT,manifest});
}
const realInputs=[];
if(candidateControls){
  const inputRoot='/home/administrator/.local/share/fams-platform/sb-account-candidate-20261130-v1';
  const pins={
    'alipay-candidate-v2.json':'f3ad600dfa8ea16c4052a763cf45e5981357431381f84b2ece16fbcaf8fde24d',
    'tonghuashun-candidate-v2.json':'7b502a63375e81be940ba550937ac005870b91e10dae09da2a3c2ccf248e55dc',
    'alipay-context.json':'e176af77a0619597a2f0d040d03bf27ca1a509ec5bfdbf25fff750801c62ae39',
    'tonghuashun-context.json':'e9fbf2af6d57326ecb20285fb20848017fc22e6d648f07447ca214fe78f51183',
    'alipay-transition.json':'71b7e0f0fe2f9380d228fb7fd64e6ca56116640bf5df654541306023c0ad3c1c',
    'tonghuashun-transition.json':'7f01c8a126a38a4ab0812607ca331b4b0eb41096a51b0aaff594027cde901ad8',
  };
  for(const [name,sha256]of Object.entries(pins)){
    const inputSource=path.join(inputRoot,name);
    if(fs.realpathSync(inputSource)!==inputSource||!fs.lstatSync(inputSource).isFile())throw Error('CANDIDATE_INPUT_PATH_REFUSED');
    const bytes=fs.readFileSync(inputSource);if(hash(bytes)!==sha256)throw Error('CANDIDATE_INPUT_DRIFT');
    const row={path:'candidate-inputs/'+name,bytes:bytes.length,sha256,inputSource};files.set(row.path,row);realInputs.push({path:row.path,bytes:row.bytes,sha256});
  }
}
if(mode==='wf3-real-source'){
  const executionFile=path.join(wf3Control,'docs/audits/platform-productization-2026-11-21/SB_WF3_REAL_INPUT_EXECUTION_20261128.md');
  wf3Read(executionFile,{sha256:wf3FrozenExecution});
  const {files:fixed}=readFixedWf3Inputs();
  for(const row of fixed){files.set(row.path,row);realInputs.push(row);}
  const historyPath=path.join(wf3Control,'docs/automation-audits/investment-workflow/WF-3/evidence',wf3HistoryPin.name);
  const history=wf3Read(historyPath,wf3HistoryPin);
  const row={path:'wf3-input/'+wf3HistoryPin.name,bytes:history.length,sha256:wf3HistoryPin.sha256,inputSource:historyPath};
  files.set(row.path,row);realInputs.push(row);
}
if (attachmentMode) {
  for (const row of prepareAttachment(base, audit, attachmentRoot)) {
    files.set(row.path, row);
    if (row.path.startsWith('attachment-inputs/')) realInputs.push({ path: row.path, bytes: row.bytes, sha256: row.sha256 });
  }
}
let legacyStatic=null;
if(mode==='native-build'||workflowFreshness||attachmentMode||mode==='normal-assembly'||mode==='normal-core'||mode==='legacy-regression'||(mode==='wf3-real-source'&&files.has('backend/src/services/strategy/assetStrategyCatalog.ts'))){
  const inputSource=path.join(legacyC4Root,legacyC4Name),entry=fs.lstatSync(inputSource);
  if(fs.realpathSync(legacyC4Root)!==legacyC4Root||fs.realpathSync(inputSource)!==inputSource
    ||(fs.lstatSync(legacyC4Root).mode&0o777)!==0o700||!entry.isFile()||entry.nlink!==1
    ||(entry.mode&0o777)!==0o400||entry.size!==5973||fs.readdirSync(legacyC4Root).join('\0')!==legacyC4Name
    ||hash(fs.readFileSync(inputSource))!==legacyC4Hash
    ||hash(fs.readFileSync(path.join(repo,'backend/src/services/strategy/assetStrategyCatalog.ts')))!==
      'd5f70539c1196c2c1b8caeaf2edf1f1f18959ef702b69ae325422b336bb0db48')throw Error('LEGACY_C4_STATIC_BINDING_REFUSED');
  legacyStatic={path:'backend/config/asset-strategies/'+legacyC4Name,bytes:entry.size,sha256:legacyC4Hash,inputSource};
  files.set(legacyStatic.path,legacyStatic);
}
if(mode==='real-source'||mode==='normal-assembly'){
  const receiptPath=path.join(audit,'SB_CURRENT_SOURCE_RETURN_20261127.json');
  const receiptBytes=fs.readFileSync(receiptPath);
  if(hash(receiptBytes)!=='3928b3c36073b70f28f62c0bdafbd26a2e31c546406a3e3530e803bde572ac97')throw Error('REAL_SOURCE_RECEIPT_DRIFT');
  const receipt=JSON.parse(receiptBytes),inputRoot=path.join(base,'jobs/fams-sb-current-source-20261127');
  if(fs.realpathSync(inputRoot)!==inputRoot||(fs.statSync(inputRoot).mode&0o777)!==0o700)throw Error('PRIVATE_INPUT_ROOT_REQUIRED');
  const names=['manifest.json','partial-mapping.json','alipay.json','tonghuashun.json','policies-and-assignments.json',
    'volatility-execution.json','strategy-state-selected.json','canonical-bars.json','readback.json'];
  const observationScopes=[];
  for(const name of names){
    const inputSource=path.join(inputRoot,name),stat=fs.lstatSync(inputSource),expected=receipt.privatePackage.fileIdentities[name];
    if(!stat.isFile()||fs.realpathSync(inputSource)!==inputSource||(stat.mode&0o777)!==0o600)throw Error('PRIVATE_INPUT_FILE_REQUIRED');
    const bytes=fs.readFileSync(inputSource);
    if(bytes.length!==expected.bytes||hash(bytes)!==expected.sha256)throw Error('REAL_SOURCE_BYTES_DRIFT');
    const row={path:`inputs/${name}`,sha256:expected.sha256,bytes:expected.bytes,inputSource};
    files.set(row.path,row);realInputs.push({path:row.path,sha256:row.sha256,bytes:row.bytes});
    if(mode==='normal-assembly'&&['alipay.json','tonghuashun.json'].includes(name)){
      const {principalId,sourceAccountId}=JSON.parse(bytes).current;
      observationScopes.push({principalId,sourceAccountId});
    }
  }
  if(mode==='normal-assembly'){
    const contractPath='/mnt/c/workSpace/financial-asset-manager/docs/audits/platform-productization-2026-11-21/SB_NORMAL_SOURCE_ASSEMBLY_CONTRACT_20261127.md';
    if(hash(fs.readFileSync(contractPath))!=='44e7cfb86cc4a0bdd1d879ed3342a07ccb56141f7ac33fe62f674d42ff35d89a')
      throw Error('NORMAL_ASSEMBLY_CONTRACT_DRIFT');
    if(observationScopes[0].principalId!==observationScopes[1].principalId)throw Error('SOURCE_SUBJECT_MISMATCH');
    const declaration=Buffer.from(JSON.stringify({
      schemaVersion:'fams.sb-source-use.v1',stageId:'S-B',consumerPrincipal:observationScopes[0].principalId,
      allowedAccountIds:observationScopes.map(scope=>scope.sourceAccountId),allowedActions:['observe_account'],
      userEvidenceRef:'SB-20261127-isolated-observation',issuedAt:'2026-11-27T14:00:00Z',validUntil:'2026-11-28T00:00:00Z',
      inputFiles:realInputs.map(row=>{
        const name=row.path.slice('inputs/'.length);
        const role=name==='manifest.json'?'source_manifest':name==='readback.json'?'receipt'
          :['alipay.json','tonghuashun.json','policies-and-assignments.json','partial-mapping.json'].includes(name)?'observation':'reference_only';
        return {path:name,bytes:row.bytes,sha256:row.sha256,role};
      }),
    }));
    const filename='normal-assembly-observation-use.json';
    files.set(filename,{path:filename,bytes:declaration.length,sha256:hash(declaration),fixedBytes:declaration});
    const {principalId}=observationScopes[0];
    const accountIds=observationScopes.map(scope=>scope.sourceAccountId);
    const grant={principalId,accountIds,scopes:['platform:read','platform:write']};
    const startup=Buffer.from(JSON.stringify({
      schemaVersion:'fams.sb-normal-startup.v1',mode:'observe',
      entryPolicy:{trustedOrigins:['http://127.0.0.1:4173'],sessionCookieName:'fams_candidate'},
      restGrants:[
        {tokenEnv:'FAMS_PLATFORM_GRANT_TEST',grant},
        {tokenEnv:'FAMS_PLATFORM_GRANT_TEST_NO_READ',grant:{...grant,scopes:['platform:write']}},
        {tokenEnv:'FAMS_PLATFORM_GRANT_TEST_OTHER',grant:{...grant,principalId:'synthetic-unrelated-subject'}},
      ],
      mcpGrants:[{subject:'token:synthetic-observe-grant',grant}],
      observation:{root:'/repo/inputs',declarationPath:'/repo/'+filename,declarationBytes:declaration.length,
        declarationSha256:hash(declaration),expectedPrincipalId:principalId,expectedAccountIds:accountIds,requiredUse:'observe_account'},
    }));
    const startupFilename='normal-assembly-startup.json';
    files.set(startupFilename,{path:startupFilename,bytes:startup.length,sha256:hash(startup),fixedBytes:startup});
  }
}
if(functionalUiMode||operationAuditUiMode||mode==='ui'||mode==='ui-intake'||mode==='ui-cold'||mode==='ui-performance'||mode==='transition-planning-ui'||mode==='transition-planning-ui-profit'||mode==='frontend-types'||mode==='quality'||mode==='release-build'||mode==='normal-assembly'||mode==='attachment-quality'){
  select('backend/scripts/platform/sb-transition-test-host.ts');select('scripts/verify-sb-transition-ui.mjs');
  select('frontend/src/main.tsx');select('frontend/index.html');select('frontend/postcss.config.js');select('frontend/tailwind.config.js');
}
if(mode==='ui-intake'){
  for(const [relative,pin] of [
    ['scripts/mainline-served-lifecycle.mjs','b735706af18c69ed1ec6b49e8774c155825df5fe8d352e85455fffb079f4baec'],
    ['scripts/verify-frontend-result-live.mjs','c88f6790356503f870d4a60a6c1d5916682c8b4fc6213505f2a248ee4acf2dbc'],
    ['scripts/mainline-owned-verification-scope.mjs','2247e2d1d9167453eb948d987cfc9224c5e83d419e9e66c95d96483c8751d5ff'],
  ]){
    const full=path.join(repo,relative);
    if(fs.realpathSync(full)!==full||!fs.lstatSync(full).isFile())throw Error('CSV_LIFECYCLE_SOURCE_REFUSED:'+relative);
    const bytes=fs.readFileSync(full),sha256=hash(bytes);
    if(pin&&sha256!==pin)throw Error('CSV_OBSERVER_SOURCE_DRIFT:'+relative);
    files.set(relative,{path:relative,bytes:bytes.length,sha256});
  }
  for(const [file,expected] of [
    ['backend/src/platform/account-context/intake.ts','5b5691e516abd140bfea6d10dcf07dd7202a51ccecef05c3b395a25938185ce9'],
    ['frontend/src/components/investment-workflow/SbFactsIntake.tsx','72e35c00e087957945e5180159ce3b9bcd9f5dac1b33df1baf3bb9087ee89a19'],
    ['frontend/src/components/investment-workflow/sbFactsDelimited.ts','3fdfc955d481214ce071fa09dd7e4f49b64008ba6255a56aaa9a32d633512460'],
    ['frontend/src/services/platformWorkflowService.ts','e5886b4219ca686d477e1eed81eaf94111c6ee0b8fedb188eb4770e1393f8d5b'],
  ])if(files.get(file)?.sha256!==expected)throw Error('CSV_CANDIDATE_DRIFT:'+file);
}
if (mode === 'attachment-ui') {
  select('scripts/verify-sb-transition-ui.mjs');
  select('frontend/src/main.tsx'); select('frontend/index.html'); select('frontend/postcss.config.js'); select('frontend/tailwind.config.js');
}
if(mode==='normal-assembly'||mode==='normal-core'||mode==='legacy-regression'||(mode==='wf3-real-source'&&files.has('backend/src/services/strategy/assetStrategyCatalog.ts'))){
  select('backend/src/mcp/portfolioStdio.ts');
  select('backend/scripts/verify-investment-workflow-portfolio-policy.ts');
}
if(mode==='legacy-regression'){
  select('backend/scripts/platform/verify-sb-normal-source-assembly.ts');
  const grant={principalId:'synthetic-legacy-addon',accountIds:['synthetic-legacy-account'],scopes:['platform:read','platform:write']};
  const config=Buffer.from(JSON.stringify({
    schemaVersion:'fams.sb-normal-startup.v1',mode:'observe',
    entryPolicy:{trustedOrigins:[],sessionCookieName:null},restGrants:[{tokenEnv:'FAMS_PLATFORM_GRANT_TEST',grant}],
    mcpGrants:[{subject:'token:synthetic-observe-grant',grant}],
  }));
  const filename='normal-assembly-legacy-startup.json';
  files.set(filename,{path:filename,bytes:config.length,sha256:hash(config),fixedBytes:config});
}
let packageBaseline;
if (nativePackage) {
  const { requireProjection } = await import('./native-candidate-artifacts.mjs');
  // This sealed C4 binding contains research values and is needed at runtime.
  // Compare its admitted identity only. The payload stays outside this build and package.
  const c4 = { path: 'backend/config/asset-strategies/' + legacyC4Name, bytes: 5973, sha256: legacyC4Hash };
  const application = requireProjection([...files.values(), c4], name => name.startsWith('backend/'), 794,
    'bbd1ad59b421780ab82ac95efda43a092afbe9318e365641525c5db6785a9ccf', '842 application/schema/config declaration');
  const evidence = '/mnt/c/workspace/financial-asset-manager/docs/audits/platform-productization-2026-11-21/post-review-verification-evidence';
  const acceptedSha256 = 'c1137fd148e2cb2c0a047cf83dc1f52f857726d3147efdcf3e22fad7ee7535a3';
  const acceptedBytes = fs.readFileSync(path.join(evidence, 'backend-source.json'));
  if (hash(acceptedBytes) !== acceptedSha256) throw Error('PACKAGE_BASELINE_INVALIDATED:842 source receipt');
  const accepted = JSON.parse(acceptedBytes);
  if (piSupplement.manifestSha256 !== accepted.piSupplement.manifestSha256
    || piSupplement.sumsSha256 !== accepted.piSupplement.sumsSha256)
    throw Error('PACKAGE_BASELINE_INVALIDATED:842 Pi scope');
  selectNativeFile('backend/package-lock.json');
  if (files.get('backend/package-lock.json').sha256 !== '09665fec38145cbe8f32b8f0303ac75562e2d17d220467e7dde6ddaae71b5444')
    throw Error('PACKAGE_BASELINE_INVALIDATED:backend lockfile (071 metadata)');
  selectNativeFile('scripts/native-candidate-artifacts.mjs');
  packageBaseline = { application, acceptedSourceReceiptSha256: acceptedSha256,
    acceptedExecutionReceiptSha256: 'e9d437e8b7716a3223f7d0c4732fdbde57a32c782d72b4d13ec49597d51791f3',
    sourceSchemaSha256: '93f0b1353446d0428205814fcd67fccb79678bea081d587f8ae488459995a052',
    generatedSchemaSha256: 'bc263ff7fe4e71f193e93cb9b7425eb17ef582cb3c4a27c9f9a0eedaf70677bd',
    inheritedEngineeringControls: { jobId: accepted.jobId, tests: 13, rerun: false,
      scope: '842 historical execution with its sealed C4 binding, no current target/runtime verification' },
    sealedRuntimeConfig: { ...c4, payloadRead: false, packageExternal: true } };
}
if (workflowPackage) packageBaseline = workflowPackageTool.workflowPackageBaseline([...files.values()], workflowFreshnessOverlay);
const rows = [...files.values()].sort((a,b) => a.path.localeCompare(b.path));
const sums = rows.map(r => `${r.sha256}  ${r.path}\n`).join('');
const digest = hash(sums), source = path.join(base, 'imports', `fams-sb-source-${digest.slice(0,20)}`);
function size(directory) {
  let n = fs.lstatSync(directory).blocks*512;
  for (const e of fs.readdirSync(directory, { withFileTypes: true })) {
    if (e.name === '.sandbox-root') continue;
    const full = path.join(directory, e.name), s = fs.lstatSync(full);
    if (s.isSymbolicLink()) { n += s.blocks*512; continue; }
    n += s.isDirectory() ? size(full) : s.blocks*512;
  }
  return n;
}
let used = 0;
for (const [dir, prefix] of [['jobs','fams-sb-transition-'], ['imports','fams-sb-source-']])
  for (const e of fs.readdirSync(path.join(base, dir), { withFileTypes: true }))
    if (e.name.startsWith(prefix)) used += size(path.join(base, dir, e.name));
if(fs.existsSync(piRoot))used+=piSupplement?.allocatedBytes??size(piRoot);
if(fs.existsSync(legacyC4Root))used+=size(legacyC4Root);
if(fs.existsSync(wf3Root))used+=size(wf3Root);
if(fs.existsSync(attachmentRoot))used+=size(attachmentRoot);
if (used + rows.reduce((n,r) => n+r.bytes,0) >= 4*1024**3) throw Error('DISK_LIMIT_REACHED');
const toolCheck = spawnSync('sha256sum', ['--quiet','-c','SHA256SUMS'], { cwd: toolchain, encoding:'utf8', timeout:180000, maxBuffer:1048576 });
if (toolCheck.status !== 0) throw Error('TOOLCHAIN_BYTES_INVALID');
if (!fs.existsSync(source)) {
  fs.mkdirSync(source, { mode:0o700 });
  for (const row of rows) {
    const bytes = row.fixedBytes ?? fs.readFileSync(row.inputSource??path.join(repo,row.path));
    if (hash(bytes) !== row.sha256) throw Error('SOURCE_CHANGED');
    const destination = path.join(source,row.path); fs.mkdirSync(path.dirname(destination),{ recursive:true });
    fs.writeFileSync(destination,bytes,{flag:'wx',mode:0o400});
  }
  for (const relative of ['backend/node_modules','frontend/node_modules','dependencies/browser','dependencies/playwright-core']) fs.mkdirSync(path.join(source,relative),{recursive:true});
  fs.writeFileSync(path.join(source,'SHA256SUMS'),sums,{flag:'wx',mode:0o400});
}
validateSourceSnapshot(source, rows);
const job = path.join(base,'jobs',jobId); fs.mkdirSync(job,{mode:0o700}); fs.mkdirSync(path.join(job,'.sandbox-root'),{mode:0o700});
const identity={stage:'S-B',jobId,mode,source,sourceDigest:digest,
  ...(mode==='ui-intake'?{browserTopology:'playwright-default-multiprocess'}:{}),
  ...(csvContractSha256?{csvContractSha256,parentContractSha256:'4ae4c629fa2f417348ae1d6d01e92fa1676bd6a8e6b8d2c3afce51a8a26450d7'}:{}),
  normalContractSha256, gateReviewSha256,
  ...(attachmentMode?{attachmentContractSha256:attachmentContract,attachmentReceiptSha256:attachmentReceipts}:{}),
  ...(mode==='wf3-real-source'?{wf3ExecutionContractSha256:wf3FrozenExecution}:{}),
  deltaContractSha256: hash(fs.readFileSync(path.join(repo, deltaContract))),
  reviewAddendumSha256: hash(fs.readFileSync(path.join(repo, reviewAddendum))),
  piSupplement,
  legacyStatic,
  ...(packaging ? { packageBaseline, financialInputMapping: false, toolchainBytesVerified: true,
    toolchainManifestSha256: '7caa941ec0fe94bd1bebae818099c1187d30fcf39f195cc4acd81a2682a51417' } : {}),
  frontendBuildProfile:mode==='candidate-ui'?'private-original-policy-component-real-capture-v1':mode==='release-build'?'sb-production-original-api-v1':'sb-loopback-4173-v3-form-controls',
  inputKind:candidateControls?'authorized_FAMS_capture_nonbinding_candidate_only':attachmentMode?'authorized_latest_attachment_observe_only':mode==='wf3-real-source'?'authorized_historical_market_inputs_with_synthetic_account':mode==='real-source'||mode==='normal-assembly'?'authorized_real_archive_not_current_account_acceptance':'synthetic_engineering_controls_only',realInputs,engineeringHourGate:null,originalAttemptsPreserved:true,
  limits:{cpu:2,memoryGiB:4,tasks:mode==='ui-intake'?192:96,seconds:1200,newDiskGiB:4},sourceFiles:rows.map(({fixedBytes,...row})=>row)};
if(workflowFreshness || workflowPackage)Object.assign(identity,workflowFreshnessIdentityFields(workflowFreshnessOverlay));
if(functionalUiMode||operationAuditUiMode||mode==='ui'||mode==='ui-intake'||mode==='ui-cold'||mode==='ui-performance'||mode==='transition-planning-ui'||mode==='transition-planning-ui-profit'||mode==='normal-assembly'){
  const priorNames=fs.readdirSync(path.join(base,'jobs'),{withFileTypes:true})
    .filter(entry=>entry.isDirectory()&&/^fams-sb-transition-[0-9]{3}$/.test(entry.name)&&entry.name!==jobId)
    .map(entry=>entry.name).sort().reverse();
  for(const priorName of priorNames){
  const prior=path.join(base,'jobs',priorName);
  const priorIdentity=path.join(prior,'source-identity.json');
  const priorCleanup=path.join(prior,'cleanup.json'),hostCleanup=path.join(prior,'results/ui-host-cleanup.json');
  if(fs.existsSync(priorIdentity)&&fs.existsSync(priorCleanup)&&fs.existsSync(hostCleanup)
    &&fs.existsSync(path.join(prior,'frontend/dist/index.html'))){
    const old=JSON.parse(fs.readFileSync(priorIdentity,'utf8'));
    if(JSON.parse(fs.readFileSync(priorCleanup,'utf8')).cleanupPassed!==true)continue;
    const host=JSON.parse(fs.readFileSync(hostCleanup,'utf8'));
    if(host.httpClosed!==true||host.databaseDisconnected!==true)continue;
    const front=r=>r.filter(f=>f.path.startsWith('frontend/')).map(f=>[f.path,f.sha256]);
    if(old.frontendBuildProfile===identity.frontendBuildProfile&&hash(JSON.stringify(front(old.sourceFiles)))===hash(JSON.stringify(front(rows)))){
      const sourceReserve=rows.reduce((total,row)=>total+Math.ceil(row.bytes/4096)*4096,0)
      if(used+sourceReserve+size(path.join(prior,'frontend/dist'))+240*1024**2>=4*1024**3){
        fs.writeFileSync(path.join(job,'ui-build-reuse-skipped.json'),JSON.stringify({reason:'PRESERVE_WORK_AND_LOG_RESERVE_BEFORE_COPY',
          from:priorName,onlyCacheCopySkipped:true,acceptanceOrResourceLimitChanged:false})+'\n',{flag:'wx',mode:0o600})
        break
      }
      const artifactRows=[];
      const copy=(src,dest)=>{
        for(const e of fs.readdirSync(src,{withFileTypes:true})){
          const p=path.join(src,e.name),target=path.join(dest,e.name);
          if(e.isSymbolicLink())throw Error('BUILD_LINK_REFUSED');
          if(e.isDirectory()){fs.mkdirSync(target,{recursive:true});copy(p,target)}
          else if(e.isFile()&&/\.(html|js|map|css)$/.test(e.name)){
            const bytes=fs.readFileSync(p);artifactRows.push({path:path.relative(path.join(prior,'frontend/dist'),p),sha256:hash(bytes),bytes:bytes.length});
            fs.writeFileSync(target,bytes,{flag:'wx',mode:0o600});
          }else throw Error('BUILD_ASSET_TYPE_REFUSED');
        }
      };
      fs.mkdirSync(path.join(job,'frontend/dist'),{recursive:true});copy(path.join(prior,'frontend/dist'),path.join(job,'frontend/dist'));
      fs.writeFileSync(path.join(job,'reused-ui-build.json'),JSON.stringify({from:priorName,frontendSourceHash:hash(JSON.stringify(front(rows))),
        buildProfile:identity.frontendBuildProfile,onlyBuildReused:true,priorTestAcceptanceInherited:false,artifactRows},null,2)+'\n',{flag:'wx',mode:0o600});
      break;
    }
  }
  }
}
// Reserve bounded stdout/stderr and metadata before assigning the aggregate work filesystem.
// The outer shell may wait for minutes. Execute its job-local bytes, not a file
// that the coordinator can legitimately edit for the next candidate meanwhile.
const runtimeBytes=new Map(['run-sb-transition-isolated.sh','prepare-sb-transition-job.mjs','validate-sb-source-snapshot.mjs',
  ...(['ui-intake','platform-delta'].includes(mode)?['mainline-owned-verification-scope.mjs','mainline-served-lifecycle.mjs']:[]),
  ...(packaging ? ['native-candidate-artifacts.mjs'] : []),
  ...(workflowPackage ? ['research-sandbox.sh'] : []),
  'native-workflow-source-inputs.mjs']
  .map(name=>[name,fs.readFileSync(path.join(repo,'scripts',name))]));
fs.mkdirSync(path.join(job,'runtime'),{mode:0o700});
for(const [name,bytes]of runtimeBytes)fs.writeFileSync(path.join(job,'runtime',name),bytes,{flag:'wx',mode:0o400});
let actualUsed=0;
for(const [directory,prefix]of [['jobs','fams-sb-transition-'],['imports','fams-sb-source-']])
  for(const entry of fs.readdirSync(path.join(base,directory),{withFileTypes:true}))
    if(entry.name.startsWith(prefix))actualUsed+=size(path.join(base,directory,entry.name));
if(fs.existsSync(piRoot))actualUsed+=piSupplement?.allocatedBytes??size(piRoot);
if(fs.existsSync(legacyC4Root))actualUsed+=size(legacyC4Root);
if(fs.existsSync(wf3Root))actualUsed+=size(wf3Root);
if(fs.existsSync(attachmentRoot))actualUsed+=size(attachmentRoot);
const logLimitBytes=64*1024**2,reserveBytes=16*1024**2;
const workLimitBytes=Math.min(3*1024**3,Math.floor((4*1024**3-actualUsed-2*logLimitBytes-reserveBytes)/1024**2)*1024**2);
if(workLimitBytes<64*1024**2)throw Error('DISK_LIMIT_REACHED_AFTER_BUILD_REUSE');
Object.assign(identity.limits,{workLimitBytes,logLimitBytes,allocatedBeforeBytes:actualUsed,reserveBytes});
identity.runtimeScripts=Object.fromEntries([...runtimeBytes].map(([name,bytes])=>[name,hash(bytes)]));
if (workflowPackage) workflowPackageTool.workflowPackageScripts(identity);
identity.runtimeShell=path.join(job,'runtime/run-sb-transition-isolated.sh');
fs.writeFileSync(path.join(job,'source-identity.json'),JSON.stringify(identity,null,2)+'\n',{flag:'wx',mode:0o600});
fs.appendFileSync(ledger,JSON.stringify({at:new Date().toISOString(),jobId,mode,phase:'snapshot_ready',sourceDigest:digest,files:rows.length})+'\n');
process.stdout.write(source);
