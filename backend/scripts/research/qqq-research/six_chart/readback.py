"""Fresh default-sandbox physical publication readback; no market/network consumption."""
import os,json,hashlib,stat
from pathlib import Path
if os.environ.get('FAMS_RESEARCH_SANDBOX')!='offline-v1':raise RuntimeError('ISOLATED_ONLY')
root=Path('/work/publication');raw=(root/'publication.json').read_bytes();m=json.loads(raw)
assert hashlib.sha256(raw).hexdigest()==os.environ['SIX_PUBLICATION_SHA256'],'PUBLICATION_IDENTITY'
handoff_raw=(root/'docs/510_SIX_CHART_FINAL_IDENTITY_AND_VERIFICATION.json').read_bytes();h=json.loads(handoff_raw)
assert hashlib.sha256(handoff_raw).hexdigest()==os.environ['SIX_HANDOFF_SHA256']==m['handoffSHA256'],'APPROVED_HANDOFF_IDENTITY'
assert h['verificationStatus']=='PASSED' and all(h[k] is False and m[k] is False for k in ('formalFAccepted','QQQ1Accepted','QQQ2Accepted')),'QUALIFICATION_NOT_INHERITED'
assert sorted(m['sources'])==sorted(s['path'] for s in h['sourceIdentities'])==sorted(s['path'] for s in json.loads((root/'docs/508_SIX_CHART_COMPLETE_C0.json').read_bytes())['changedSources']),'APPROVED_SOURCE_SET'
assert {str(p.relative_to(root)) for p in root.rglob('*') if p.is_file()}==set(m['files'])|{'publication.json'},'EXACT_SET'
for p in [root,*root.rglob('*')]:
 s=p.lstat();assert not stat.S_ISLNK(s.st_mode) and not s.st_mode&0o222,'PHYSICAL_READONLY'
 if p.is_file():assert s.st_nlink==1,'HARDLINK'
for name,item in m['files'].items():
 assert not Path(name).is_absolute() and '..' not in Path(name).parts,'PATH'
 b=(root/name).read_bytes();assert item=={'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()},'PAYLOAD_HASH:'+name
for source in h['sourceIdentities']:assert m['files']['source/'+source['path']]=={k:source[k] for k in ('bytes','sha256')},'APPROVED_SOURCE_IDENTITY'
assert hashlib.sha256((root/'build/build-manifest.json').read_bytes()).hexdigest()==h['buildManifestSHA256'],'APPROVED_BUILD_IDENTITY'
assert hashlib.sha256((root/'docs/504_TEN_YEAR_SIX_CHART_FROZEN_CONTRACT.md').read_bytes()).hexdigest()==h['contractSHA256'],'CONTRACT_IDENTITY'
for name in ['figure-verification.json','dual-root-receipt.json','api-contract-receipt.json','browser-receipt.json','actual-access-receipt.json','lifecycle-receipt.json','custom-verification.json','root-negative-receipt.json','types.log','build-manifest.json','independent-review.json']:
 assert name in h['evidence'] and m['files']['evidence/'+name]==h['evidenceIdentities'][name],'APPROVED_EVIDENCE_IDENTITY'
 if name not in ('types.log','build-manifest.json','independent-review.json'):assert json.loads((root/'evidence'/name).read_bytes())['state']=='PASSED','EVIDENCE_NOT_PASSED'
assert hashlib.sha256((root/'data/manifest.json').read_bytes()).hexdigest()=='6984edd989c5d0cc21bb959c8b2355742b33514e2adcca94b0e962ec7aba5776','RESULT_IDENTITY'
for prefix,manifest in [('data','manifest.json'),('build','build-manifest.json')]:
 sub=json.loads((root/prefix/manifest).read_bytes())
 for name,item in sub['files'].items():assert m['files'][prefix+'/'+name]==item,'NESTED_MANIFEST'
budget=json.loads((root/'custom-budget-snapshot.json').read_bytes());assert budget['cap']==32 and len(budget['requests'])<=32,'CUSTOM_CAP'
for key,state in budget['requests'].items():
 assert state['state'] not in ('QUEUED','RUNNING'),'NO_MUTABLE_SNAPSHOT'
 if state['state']=='READY':
  cr=root/'custom'/key;assert hashlib.sha256((cr/'manifest.json').read_bytes()).hexdigest()==state['manifestSHA256'],'CUSTOM_IDENTITY';cm=json.loads((cr/'manifest.json').read_bytes());c=json.loads((cr/'cohort.json').read_bytes());v=json.loads((cr/'verification.json').read_bytes());configs=json.loads((root/'data/dashboard.json').read_bytes())['profiles'];configs=[x['config'] for x in configs];request={'entry':state['entry'],'configs':configs,'scope':'END_2015_P0_A'};rh=hashlib.sha256((json.dumps(request,sort_keys=True,separators=(',',':'))+'\n').encode()).hexdigest()
  assert cm['requestSHA256']==v['requestSHA256']==rh and v['state']=='PASSED' and v['rawPolicyAndDerivedIndependentlyObserved'] is True and v['formalFAccepted'] is False and c['requestedEntry']==state['entry'] and c['scope']==request['scope'] and [r['config'] for r in c['records']]==configs,'CUSTOM_REQUEST_VERIFICATION'
  assert v['cohortSHA256']==hashlib.sha256((cr/'cohort.json').read_bytes()).hexdigest(),'CUSTOM_COHORT_BINDING'
  for name,item in cm['files'].items():assert m['files']['custom/'+key+'/'+name]==item,'CUSTOM_PAYLOAD_BINDING'
  keys=[]
  from verify_delivery import observe,unpack
  for row in c['records']:
   assert row['entry']==row['requested']==state['entry'] and row['end']=='2015-12-31' and row['months'] is None,'CUSTOM_PLAN'
   if not row['key']:assert row['status']=='BLOCKED' and ((row['config'] in ('S0','S1','S2') and row['reason']=='1999_CAUSAL_H_HISTORY_NOT_QUALIFIED') or (row['config'] in ('Q1','Q2','Q3') and row['reason'] in ('SMA200_WARMUP','CONDITIONAL_R_WARMUP_COVERAGE')));continue
   k=row['key'];keys.append(k);proof=v['accounts'][k];assert cm['files'][row['path']]['sha256']==proof['projectedSHA256'] and cm['files']['raw/'+k+'.json.gz']['sha256']==proof['rawSHA256'],'CUSTOM_PROOF_BINDING';a=unpack(cr/row['path']);assert a['key']==k and a['entry']==state['entry'] and a['config']==row['config'] and observe(a)==proof['points'],'CUSTOM_DERIVED_READBACK'
  assert sorted(keys)==sorted(v['accounts']),'CUSTOM_VERIFICATION_EXACT_SET'
receipt={'state':'PASSED','publicationSHA256':hashlib.sha256(raw).hexdigest(),'payloadFiles':len(m['files']),'sourceFiles':len(m['sources']),'customGroupsConsumed':len(budget['requests']),'readonlyExactSet':True,'freshProcess':True,'formalFAccepted':False,'QQQ1Accepted':False,'QQQ2Accepted':False}
Path('/work/readback-receipt.json').write_text(json.dumps(receipt,indent=2)+'\n');print(json.dumps(receipt),flush=True)
