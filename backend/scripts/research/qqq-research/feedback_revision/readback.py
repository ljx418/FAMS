"""Fresh offline exact-set readback of the revision and insufficiency delivery; no performance."""
import os,json,hashlib,stat
from pathlib import Path
assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
r=Path('/work/release');sha=lambda b:hashlib.sha256(b).hexdigest();mb=(r/'manifest.json').read_bytes();m=json.loads(mb);assert sha(mb)==os.environ['QQQ_FEEDBACK_MANIFEST_SHA256'],'MANIFEST_PIN';assert m['stage']=='QQQ-FEEDBACK-AND-VALIDATION-QA' and m['validationInputAccepted'] is False and m['UIProductionDeployed'] is False and m['financialExecutions']==0,'SCOPE'
assert {str(p.relative_to(r)) for p in r.rglob('*') if p.is_file()}==set(m['files'])|{'manifest.json'},'EXACT_SET'
for p in [r,*r.rglob('*')]:
 s=p.lstat();assert not stat.S_ISLNK(s.st_mode) and not s.st_mode&0o222,'READONLY'
 if p.is_file():assert s.st_nlink==1,'HARDLINK'
for n,v in m['files'].items():
 assert not Path(n).is_absolute() and '..' not in Path(n).parts,'PATH';b=(r/n).read_bytes();assert v=={'bytes':len(b),'sha256':sha(b)},'FILE_HASH'
hb=(r/'docs/556_FEEDBACK_QA_C0_IDENTITIES.json').read_bytes();h=json.loads(hb);assert sha(hb)==m['candidateIdentitySHA256']==os.environ['QQQ_FEEDBACK_CANDIDATE_SHA256'],'CANDIDATE_PIN';assert h['status']=='ROOT_ACCEPTED_PENDING_PUBLICATION' and h['owner']=='root','ACCEPTANCE'
assert m['files']['docs/'+h['contract']['path']]=={k:h['contract'][k] for k in ['bytes','sha256']},'CONTRACT_PIN'
for n,v in h['documentIdentities'].items():assert m['files']['docs/'+n]==v,'DOCUMENT_PIN'
def subtree(prefix):return {n[len(prefix)+1:]:v for n,v in m['files'].items() if n.startswith(prefix+'/')}
def digest(items):return sha(json.dumps([[n,items[n]['bytes'],items[n]['sha256']] for n in sorted(items)],separators=(',',':')).encode())
for prefix,key in [('project','projectInventorySHA256'),('patches','patchInventorySHA256'),('validation-entry','planInventorySHA256')]:assert digest(subtree(prefix))==h[key],'TREE_PIN:'+prefix
for prefix,key in [('qa-package','qaManifestSHA256'),('actions-package','actionManifestSHA256')]:assert sha((r/prefix/'manifest.json').read_bytes())==h[key],'DATA_PACKAGE_PIN'
for n,v in h['evidenceIdentities'].items():assert m['files']['evidence/'+n]==v,'EVIDENCE_PIN'
for prefix,doc in [('qa-inputs','550_FEEDBACK_QA_INPUT_IDENTITIES.json'),('action-inputs','554_EXISTING_ACTION_RAW_QA_INPUTS.json')]:
 assert (r/prefix/'input-identities.json').read_bytes()==(r/'docs'/doc).read_bytes(),'INPUT_AUTHORITY_PIN'
 inp=json.loads((r/prefix/'input-identities.json').read_bytes())['dataQAInputs'];assert set(subtree(prefix+'/inputs'))==set(inp),'INPUT_EXACT_SET'
 for n,v in inp.items():assert m['files'][prefix+'/inputs/'+n]=={k:v[k] for k in ['bytes','sha256']},'RAW_INPUT_PIN'
for i in h['sourceIdentities']:assert m['files']['sources/'+i['path']]=={'bytes':i['bytes'],'sha256':i['sha256']},'SOURCE_PIN'
assert {n[len('sources/'):] for n in m['files'] if n.startswith('sources/')}=={i['path'] for i in h['sourceIdentities']},'SOURCE_EXACT_SET'
for prefix,key,isolated in [('app-build','uiIsolatedBuildSHA256',True),('normal-build','uiNormalBuildSHA256',False)]:
 b=(r/prefix/'build-manifest.json').read_bytes();bm=json.loads(b);assert sha(b)==h[key] and bm['isolated'] is isolated,'BUILD_PIN';assert {n[len(prefix)+1:] for n in m['files'] if n.startswith(prefix+'/')}==set(bm['files'])|{'build-manifest.json'},'BUILD_EXACT_SET'
 for n,v in bm['files'].items():assert m['files'][prefix+'/'+n]==v,'ASSET_PIN'
for prefix in ['qa-package','actions-package']:
 sub=json.loads((r/prefix/'manifest.json').read_bytes());assert {n[len(prefix)+1:] for n in m['files'] if n.startswith(prefix+'/')}==set(sub['files'])|{'manifest.json'},'PACKAGE_EXACT_SET'
 for n,v in sub['files'].items():assert m['files'][prefix+'/'+n]==v,'PACKAGE_PIN'
for n in ['build-receipt.json','browser-receipt.json','independent-local-receipt.json','invariants.json']:assert json.loads((r/'evidence'/n).read_bytes())['state']=='PASSED','REQUIRED_EVIDENCE'
plan=json.loads((r/'validation-entry/plan.json').read_bytes());assert plan['plannedProfiles']==13 and plan['maximumTaskRecords']==7813 and plan['newEconomicExecutions']==0 and plan['supplementaryProfilesAuthorized'] is False,'DORMANT_ENTRY';assert len((r/'validation-entry/tasks.jsonl').read_bytes().splitlines())==7813,'TASKS';assert sha((r/'parent-release.json').read_bytes())=='97fe5accf76391b05abe4c5c32e0a6ae53ec2f14fd96adf4230dcff2d8f302a0','PARENT'
result={'state':'PASSED','manifestSHA256':sha(mb),'candidateSHA256':sha(hb),'files':len(m['files']),'validationInputAccepted':False,'UIProductionDeployed':False,'financialExecutions':0,'freshProcess':True};Path('/work/readback-receipt.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result),flush=True)
