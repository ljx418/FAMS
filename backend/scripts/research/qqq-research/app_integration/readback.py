"""Fresh default-sandbox release readback. Byte identities only; no research execution."""
import os,json,hashlib,stat
from pathlib import Path
assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
root=Path('/work/publication')
def sha(b):return hashlib.sha256(b).hexdigest()
def load(name):return json.loads((root/name).read_bytes())
mb=(root/'publication.json').read_bytes();m=json.loads(mb);assert sha(mb)==os.environ['QQQ_APP_PUBLICATION_SHA256'],'PUBLICATION_PIN'
hb=(root/'docs/518_FULL_APP_CANDIDATE_IDENTITIES.json').read_bytes();h=json.loads(hb);assert sha(hb)==os.environ['QQQ_APP_HANDOFF_SHA256']==m['handoffSHA256'],'HANDOFF_PIN'
assert h['stage']=='QQQ-FULL-APP-INTEGRATION' and h['verificationStatus']=='PASSED','VERIFICATION_GATE'
assert all(h[k] is False and m[k] is False for k in ['formalFAccepted','QQQ1Accepted','QQQ2Accepted']),'QUALIFICATION_NOT_INHERITED'
actual={str(p.relative_to(root)) for p in root.rglob('*') if p.is_file()};assert actual==set(m['files'])|{'publication.json'},'EXACT_SET'
for p in [root,*root.rglob('*')]:
 s=p.lstat();assert not stat.S_ISLNK(s.st_mode) and not s.st_mode&0o222,'PHYSICAL_READONLY'
 if p.is_file():assert s.st_nlink==1,'HARDLINK'
for name,item in m['files'].items():
 assert not Path(name).is_absolute() and '..' not in Path(name).parts,'PATH'
 b=(root/name).read_bytes();assert item=={'bytes':len(b),'sha256':sha(b)},'FILE_HASH:'+name
def subtree(prefix):return {n[len(prefix)+1:]:v for n,v in m['files'].items() if n.startswith(prefix+'/')}
def exact(prefix,expected,label):assert set(subtree(prefix))==set(expected),label
for name,item in h['documentIdentities'].items():assert m['files'].get('docs/'+name)==item,'DOCUMENT_PIN:'+name
exact('docs',set(h['documentIdentities'])|{'518_FULL_APP_CANDIDATE_IDENTITIES.json'},'DOCUMENT_EXACT_SET')
assert sorted(m['sources'])==sorted(i['path'] for i in h['sourceIdentities']),'SOURCE_EXACT_SET'
exact('source',m['sources'],'SOURCE_EXACT_SET')
for i in h['sourceIdentities']:assert m['files']['source/'+i['path']]=={k:i[k] for k in ['bytes','sha256']},'SOURCE_PIN'
native={n for n in m['files'] if n.startswith('candidate/app-source/') or n.startswith('candidate/patches/')}
assert native=={'candidate/'+n for n in h['nativeSourceAndPatches']},'NATIVE_SOURCE_EXACT_SET'
for name,item in h['nativeSourceAndPatches'].items():assert m['files']['candidate/'+name]==item,'NATIVE_SOURCE_PIN'
for prefix,key,isolated in [('candidate/app-build','buildManifestSHA256',True),('candidate/deployment-build','deploymentBuildManifestSHA256',False)]:
 b=(root/prefix/'build-manifest.json').read_bytes();bm=json.loads(b);assert sha(b)==h[key] and bm['isolated'] is isolated,'BUILD_PIN'
 exact(prefix,set(bm['files'])|{'build-manifest.json'},'BUILD_EXACT_SET')
 for name,item in bm['files'].items():assert m['files'][prefix+'/'+name]==item,'BUILD_ASSET_PIN'
exact('evidence',h['evidenceIdentities'],'EVIDENCE_EXACT_SET')
for name,item in h['evidenceIdentities'].items():assert m['files']['evidence/'+name]==item,'EVIDENCE_PIN'
for name in h['requiredPassedEvidence']:assert load('evidence/'+name)['state']=='PASSED','EVIDENCE_NOT_PASSED'
parent=root/'accepted-parent';assert sha((parent/'publication.json').read_bytes())=='eaf859c10ab1ee92510b0e0cd09fada37066226edaab4d2626d30b953f38697f','ACCEPTED_PARENT_PIN'
exact('accepted-parent',set(load('accepted-parent/publication.json')['files'])|{'publication.json'},'ACCEPTED_PARENT_EXACT_SET')
for name,item in load('accepted-parent/publication.json')['files'].items():assert m['files']['accepted-parent/'+name]==item,'ACCEPTED_PARENT_ASSET'
assert sha((root/'input-source/manifest.json').read_bytes())=='defcf39e96ff7a8f7116e542be7bfd6a22aca5ad34a2851723311036b406aca4','SOURCE_INPUT_PIN'
exact('input-source',set(load('input-source/manifest.json')['files'])|{'manifest.json'},'SOURCE_INPUT_EXACT_SET')
for name,item in load('input-source/manifest.json')['files'].items():assert m['files']['input-source/'+name]==item,'SOURCE_INPUT_ASSET'
runtime=subtree('runtime');digest=sha(json.dumps([[n,runtime[n]['bytes'],runtime[n]['sha256']] for n in sorted(runtime)],separators=(',',':')).encode())
assert len(runtime)==h['recoveryInventory']['files'] and digest==h['recoveryInventory']['sha256'],'RUNTIME_INVENTORY_PIN'
assert sha((root/'runtime/old-result/manifest.json').read_bytes())=='57c6088cca373e8acf4f170c5015c59d4f3185ef3d0c8c15814e2605133fc50e','RUNTIME_OLD_MANIFEST_PIN'
old=load('runtime/old-result/manifest.json');exact('runtime/old-result',set(old['files'])|{'manifest.json'},'RUNTIME_OLD_EXACT_SET');exact('runtime/inputs',old['inputIdentities'],'RUNTIME_INPUT_EXACT_SET')
for prefix,items in [('runtime/old-result',old['files']),('runtime/inputs',old['inputIdentities'])]:
 for name,item in items.items():assert m['files'][prefix+'/'+name]==item,'RUNTIME_ACCEPTED_INPUT_PIN'
initial=load('docs/517_FULL_APP_INPUT_IDENTITIES.json');trial=(root/'runtime/six-trials-snapshot.jsonl').read_bytes();assert len(trial)==initial['trialLedgerBeforeIntegration']['bytes'] and sha(trial)==initial['trialLedgerBeforeIntegration']['sha256'],'RUNTIME_TRIAL_PIN'
allowed={'candidate','source','input-source','accepted-parent','runtime','evidence','docs'};assert all(n.split('/')[0] in allowed for n in m['files']),'PUBLICATION_ROOT_EXACT_SET'
assert set(subtree('candidate'))==set(h['nativeSourceAndPatches'])|{'app-build/'+n for n in subtree('candidate/app-build')}|{'deployment-build/'+n for n in subtree('candidate/deployment-build')},'CANDIDATE_EXACT_SET'
budget=load('runtime/custom-budget-snapshot.json');assert budget==load('docs/517_FULL_APP_INPUT_IDENTITIES.json')['customBudgetAtStart'],'BUDGET_NOT_RESET_OR_EXECUTED'
assert len(budget['requests'])==3 and budget['cap']==32 and all(v['state']=='READY' for v in budget['requests'].values()),'SHARED_BUDGET'
receipt={'state':'PASSED','publicationSHA256':sha(mb),'handoffSHA256':sha(hb),'payloadFiles':len(m['files']),'sourceFiles':len(m['sources']),'actualFullAppAndDeploymentBuilds':True,'acceptedParentUnchanged':True,'budgetUsed':3,'budgetCap':32,'freshProcess':True,'readonlyExactSet':True,'newEconomicExecutions':0}
Path('/work/app-readback-receipt.json').write_text(json.dumps(receipt,indent=2)+'\n');print(json.dumps(receipt),flush=True)
