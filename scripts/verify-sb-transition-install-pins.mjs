import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'

// File substitutions stay inside each child; neither original evidence nor target files are written.
const child=String.raw`
import fs from 'node:fs'
import crypto from 'node:crypto'
import assert from 'node:assert/strict'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
const name=process.argv[1],generator=path.resolve('scripts/prepare-sb-transition-install.mjs')
const root='/mnt/c/workspace/financial-asset-manager',jobs='/home/administrator/.local/share/fams-research/jobs'
const acceptanceFile=root+'/docs/audits/platform-productization-2026-11-21/SB_FUNCTIONAL_REMAINDER_ENGINEERING_ACCEPTANCE_20261130.json'
const baselineFile=jobs+'/fams-sb-transition-755/source-identity.json'
const manifestFile=jobs+'/fams-sb-transition-803/release/artifacts.json'
const hash=b=>crypto.createHash('sha256').update(b).digest('hex')
const originalRead=fs.readFileSync,originalWrite=fs.writeFileSync
const args=['--functional-remainder','--release-job','fams-sb-transition-803','--manifest-sha',
  '2e76286823a3b963e57a3db3a462060981ca5156295859c66086a7375752df9d','--source-digest',
  'b51cfa99db44a72e0aff76dd8ec266958605d9f80061ad6bd2db6edc7ca368fb','--acceptance-sha',
  '0570fb62d3dd02a38bc1ea36be57a998e7a4d90a3d7e210a2a3b75687111f280','--output',
  '/home/administrator/.local/share/fams-platform/sb-transition-install-plan-functional-803-in-memory-control.json']
const replacements=new Map()
let expected=null,captured=null,writes=0
if(name==='coordinated_acceptance_and_manifest_drift'){
  const release=JSON.parse(originalRead(manifestFile));release.staticNegativeControl='not_an_accepted_release'
  const releaseBytes=Buffer.from(JSON.stringify(release))
  const acceptance=JSON.parse(originalRead(acceptanceFile));acceptance.release.artifactManifestSha256=hash(releaseBytes)
  const acceptanceBytes=Buffer.from(JSON.stringify(acceptance))
  replacements.set(manifestFile,releaseBytes);replacements.set(acceptanceFile,acceptanceBytes)
  args[4]=hash(releaseBytes);args[8]=hash(acceptanceBytes)
  expected='FUNCTIONAL_ACCEPTANCE_IDENTITY_DRIFT'
}else if(name==='baseline_source_row_drift_with_same_digest'){
  const baseline=JSON.parse(originalRead(baselineFile))
  baseline.sourceFiles.find(row=>row.path==='backend/src/platform/account-context/accountTransition.ts').sha256='0'.repeat(64)
  replacements.set(baselineFile,Buffer.from(JSON.stringify(baseline)))
  expected='FUNCTIONAL_BASELINE_IDENTITY_DRIFT'
}else if(name==='wrong_release'){
  args[2]='fams-sb-transition-755';expected='FIXED_INVOCATION_REQUIRED'
}else if(name==='wrong_manifest'){
  args[4]='0'.repeat(64);expected='RELEASE_IDENTITY_REQUIRED'
}else if(name==='wrong_acceptance_argument'){
  args[8]='0'.repeat(64);expected='CURRENT_ENGINEERING_ACCEPTANCE_REQUIRED'
}else assert.equal(name,'accepted_input')
fs.readFileSync=function(file,options){
  const value=replacements.get(String(file))
  if(!value)return originalRead.call(fs,file,options)
  const encoding=typeof options==='string'?options:options?.encoding
  return encoding?value.toString(encoding):Buffer.from(value)
}
fs.writeFileSync=function(file,bytes,options){
  writes++
  assert.equal(String(file),args.at(-1));assert.equal(options.flag,'wx');assert.equal(options.mode,0o600)
  captured=JSON.parse(bytes)
}
process.argv=[process.execPath,generator,...args]
let error=null
try{await import(pathToFileURL(generator).href)}catch(caught){error=caught}
finally{fs.readFileSync=originalRead;fs.writeFileSync=originalWrite}
if(expected){assert.equal(error?.message,expected);assert.equal(writes,0)}
else{
  assert.equal(error,null);assert.equal(writes,1);assert.equal(captured.conflicts.length,0)
  assert.equal(captured.sources.length,8);assert.equal(captured.artifacts.length,67)
  assert.equal(captured.installed,false);assert.equal(captured.businessDataOrCredentialsAccessed,false)
}
console.log(JSON.stringify({case:name,passed:true,writesIntercepted:writes,physicalWrites:0,error:expected}))
`
for(const name of ['accepted_input','coordinated_acceptance_and_manifest_drift',
  'baseline_source_row_drift_with_same_digest','wrong_release','wrong_manifest','wrong_acceptance_argument']){
  const result=spawnSync(process.execPath,['--input-type=module','-e',child,name],{encoding:'utf8',timeout:15000})
  assert.equal(result.status,0,`${name}: ${result.stderr}`)
  process.stdout.write(result.stdout)
}
console.log(JSON.stringify({passed:6,failed:0,scope:'static_tooling_no_application_database_or_production_execution'}))
