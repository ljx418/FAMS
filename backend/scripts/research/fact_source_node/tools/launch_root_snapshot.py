#!/usr/bin/env python3
"""Mechanical Root-admitted snapshot transport. No research modules imported on host."""
from pathlib import Path
import os,sys,json,hashlib,tarfile,io,zipfile,subprocess,threading,fcntl,time
N=Path('/home/administrator/.local/share/fams-research/documents/fact-source-node-20261121')
B=N.parent.parent;D=Path('/mnt/c/workspace/financial-asset-manager/docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux');REPO=D.parents[2]
PINS={'1380_FACT_SOURCE_NODE_BOUNDED_EXTENSION_AUTHORIZATION.json':'cecc987674efcad541b3d02975bfb9f24f3dfe697038b4e42c6d65344fbf05bf','1382_FACT_SOURCE_NODE_EFFECTIVE_SOURCE_POLICY.json':'c7b38ce15316dac96b561f2499e3976dc0864d8d82ba7f89aa16151d29fb5df7','1366_FACT_SOURCE_NODE_IMPLEMENTATION_INPUTS.json':'904efd00528c897f40a93cbdba34503ec7550ab60489642d787842a0680c5dd6','1371_FACT_SOURCE_NODE_ROOT_AUTHORITY.json':'f1213023fe3b3a5e696d9b575cce1513be9e74f8684f159cc4dd7e5875c0b4b1','1376_FACT_SOURCE_NODE_RESOURCE_AUTHORIZATION.json':'326c48802134a25447344ec14ee275fd37d81138bbf25f96d54e0b75cd79dedf','1377_FACT_SOURCE_NODE_EFFECTIVE_SOURCE_POLICY.json':'9e8235651e4c9ba220e8d30d8d72f51c5503d0c4b8a1b330426b7047a58c0c40'}
def digest(b):return hashlib.sha256(b).hexdigest()
def read_plain(p,limit):
 p=Path(p);assert p.is_absolute()
 for q in [p,*p.parents]:assert not q.is_symlink(),'linked_input'
 assert p.is_file() and p.stat().st_size<=limit,'invalid_input_type_or_size';return p.read_bytes()
def main():
 assert len(sys.argv)>=4 and sys.argv[2]=='--','usage: launch_root_snapshot.py JOB -- COMMAND...'
 job=sys.argv[1];assert job.startswith('fact-source-node-20261121-') and all(c.isalnum() or c in '._-' for c in job)
 ledger=json.loads(read_plain(D/'1368_FACT_SOURCE_NODE_IMPLEMENTATION_LEDGER.json',262144));pin=ledger['launchAdmission'];approval=read_plain(N/'root-acceptance/launch-admission.json',262144);assert digest(approval)==pin['sha256'];a=json.loads(approval)
 source=Path(a['sourceRoot']);assert source in (N/'implementation',REPO/'backend/scripts/research/fact_source_node');payload={}
 for row in a['sources']:
  name=row['path'];assert not name.startswith('/') and '..' not in name.split('/')
  raw=read_plain(source/name,2097152);assert len(raw)==row['bytes'] and digest(raw)==row['sha256'];payload['source/'+name]=raw
 assert sum(map(len,payload.values()))<=2097152
 docs={name:read_plain(D/name,262144) for name in PINS};assert all(digest(raw)==PINS[name] for name,raw in docs.items())
 inputs=json.loads(docs['1366_FACT_SOURCE_NODE_IMPLEMENTATION_INPUTS.json'])
 for item in inputs['rawInputs']:
  raw=read_plain(item['path'],67108864);assert len(raw)==item['bytes'] and digest(raw)==item['sha256'];payload['import/'+item['role']+'.raw']=raw
 runtime=next(x for x in inputs['files'] if Path(x['path']).name=='pinned-pdf-runtime.zip');raw=read_plain(runtime['path'],1048576);assert digest(raw)==runtime['sha256'];payload['import/runtime/pinned-pdf-runtime.zip']=raw
 for key in ('policy','requests'):payload['config/'+key+'.json']=payload['source/config/'+key+'.json']
 derived=json.loads(payload['config/policy.json']);derived.pop('nodeBindings',None);derived.pop('nodeBindingsNote',None)
 assert derived==json.loads(docs['1382_FACT_SOURCE_NODE_EFFECTIVE_SOURCE_POLICY.json']),'derived_policy_drift'
 payload['admission/root-launch.json']=approval
 payload['config/effective-policy-1382.json']=docs['1382_FACT_SOURCE_NODE_EFFECTIVE_SOURCE_POLICY.json'];payload['config/resource-authorization-1380.json']=docs['1380_FACT_SOURCE_NODE_BOUNDED_EXTENSION_AUTHORIZATION.json']
 payload['config/authority.json']=payload['anchor/authority.json']=docs['1371_FACT_SOURCE_NODE_ROOT_AUTHORITY.json']
 payload['admission/inputs-1366.json']=docs['1366_FACT_SOURCE_NODE_IMPLEMENTATION_INPUTS.json'];payload['admission/authority-1371.json']=docs['1371_FACT_SOURCE_NODE_ROOT_AUTHORITY.json'];payload['config/effective-policy-1377.json']=docs['1377_FACT_SOURCE_NODE_EFFECTIVE_SOURCE_POLICY.json'];payload['config/resource-authorization-1376.json']=docs['1376_FACT_SOURCE_NODE_RESOURCE_AUTHORIZATION.json']
 for row in a['sources']:
  if row['path'].startswith('fixtures/'):payload['import/'+Path(row['path']).name]=payload['source/'+row['path']]
 resume=a.get('resumeSnapshot')
 if resume:
  old=resume['job'];assert old.startswith('fact-source-node-20261121-') and '/' not in old
  oldscope=subprocess.run(['systemctl','--user','show','fams-research-'+old+'.scope','-p','ActiveState','-p','SubState'],capture_output=True,text=True,check=True).stdout
  assert 'ActiveState=inactive' in oldscope and 'SubState=dead' in oldscope
  oldroot=B/'jobs'/old/'state';assert not (oldroot/'lease').exists()
  latest=json.loads(read_plain(N/'root-acceptance/latest-resume.json',262144));assert latest==resume['latest'], 'stale_or_forked_resume'
  assert latest['job']==old and latest['snapshotSha256']==digest(json.dumps(resume['files'],sort_keys=True,separators=(',',':')).encode()),'resume_inventory_changed'
  actual=sorted(str(p.relative_to(oldroot)) for p in oldroot.rglob('*') if p.is_file());assert actual==sorted(row['path'] for row in resume['files']), 'resume_state_not_exact'
  assert json.loads(read_plain(oldroot/'root.json',65536))['stateRootId']==latest['stateRootId']
  for row in resume['files']:
   rel=row['path'];assert not rel.startswith('/') and '..' not in rel.split('/')
   raw=read_plain(oldroot/rel,134217728);assert len(raw)==row['bytes'] and digest(raw)==row['sha256'];payload['state/'+rel]=raw
  # Complete admitted originals already in the checkpoint cache travel once,
  # as state blobs, not as a second copy of the originals.
  for row in inputs['rawInputs']:
   if row['role'] in resume.get('cachedRoles',[]):payload.pop('import/'+row['role']+'.raw',None)
 meter=N/'root-acceptance/resource_meter_v2.py' ;assert digest(read_plain(meter,65536))=='8a84fc60c5cb1c819636fde8b5b897f7db1cc6090696338f01a0e48d21885401'
 with open(N/'root-acceptance/product-launch.lock','a+b') as lock:
  fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);jobdir=B/'jobs'/job;assert not jobdir.exists(),'job_reuse'
  rootstage=B/'staging'/job;reservations=json.loads(read_plain(N/'root-acceptance/resource-reservations.json',262144))['reservations']
  if job in a.get('firstInvocationReservedIds',[]):
   assert job in reservations and not reservations[job]['settled'];state=subprocess.run(['systemctl','--user','show','fams-research-'+job+'.scope','-p','LoadState','-p','ActiveState','-p','SubState'],capture_output=True,text=True,check=True).stdout;assert 'LoadState=not-found' in state and 'ActiveState=inactive' in state and 'SubState=dead' in state
   stage=rootstage/'first-actual-product-launch';assert not stage.exists()
  else:
   assert not rootstage.exists();subprocess.run([sys.executable,str(meter),'reserve',job],check=True);stage=rootstage
  fence=N/'root-acceptance/pending-product-scope.json'
  if fence.exists():assert json.loads(read_plain(fence,262144)).get('settled') is True,'prior_cleanup_unverified'
  subprocess.run([sys.executable,str(meter),'status'],check=True);stage.mkdir(parents=True)
  buf=io.BytesIO()
  with tarfile.open(fileobj=buf,mode='w') as t:
   for name,raw in sorted(payload.items()):m=tarfile.TarInfo(name);m.size=len(raw);t.addfile(m,io.BytesIO(raw))
  archive=buf.getvalue();h=digest(archive);command=sys.argv[3:]
  boot="""import sys,io,tarfile,hashlib,zipfile,os,subprocess,json
b=sys.stdin.buffer.read();assert hashlib.sha256(b).hexdigest()==HASH
with tarfile.open(fileobj=io.BytesIO(b)) as t:
 ms=t.getmembers();assert len({m.name for m in ms})==len(ms) and all(m.isfile() and not m.name.startswith('/') and '..' not in m.name.split('/') for m in ms);t.extractall('/work',filter='data')
with zipfile.ZipFile('/work/import/runtime/pinned-pdf-runtime.zip') as z:
 assert all(n.startswith('pypdf/') and '..' not in n.split('/') for n in z.namelist());z.extractall('/work/import/runtime')
# Restore import views from the hash-verified checkpoint cache; no new fetch.
for role,bodyhash in CACHED_ROLES.items():
 src='/work/state/raw/'+bodyhash[:2]+'/'+bodyhash+'.blob';assert hashlib.sha256(open(src,'rb').read()).hexdigest()==bodyhash
 import shutil;shutil.copyfile(src,'/work/import/'+role+'.raw')
os.chdir('/work');raise SystemExit(subprocess.call(COMMAND))
""".replace('HASH',repr(h)).replace('COMMAND',repr(command)).replace('CACHED_ROLES',repr({x['role']:x['sha256'] for x in inputs['rawInputs'] if x['role'] in resume.get('cachedRoles',[])} if resume else {}))
  fence.write_text(json.dumps({'job':job,'settled':False,'admissionSha256':digest(approval)})+'\n')
  env=dict(os.environ,FAMS_RESEARCH_TIMEOUT_SECONDS='600');started=time.time();p=subprocess.Popen(['bash',str(REPO/'scripts/research-sandbox.sh'),job,'--','/usr/bin/python3','-I','-B','-c',boot],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=env,start_new_session=True);streams={}
  def drain(name,stream):
   total=kept=0;hd=hashlib.sha256()
   with open(stage/name,'wb') as f:
    while True:
     chunk=stream.read(65536)
     if not chunk:break
     total+=len(chunk);hd.update(chunk);keep=chunk[:max(0,1048576-kept)];f.write(keep);kept+=len(keep)
   streams[name]={'bytes':total,'retained':kept,'overflow':total-kept,'sha256':hd.hexdigest()}
  ts=[threading.Thread(target=drain,args=('stdout',p.stdout)),threading.Thread(target=drain,args=('stderr',p.stderr))]
  for t in ts:t.start()
  p.stdin.write(archive);p.stdin.close();rc=p.wait(timeout=620)
  for t in ts:t.join(timeout=3)
  scope=subprocess.run(['systemctl','--user','show','fams-research-'+job+'.scope','-p','ActiveState','-p','SubState','-p','Result'],capture_output=True,text=True,timeout=10).stdout
  settled='ActiveState=inactive' in scope and 'SubState=dead' in scope and all(not t.is_alive() for t in ts)
  report={'job':job,'exit':rc,'scope':scope,'settled':settled,'elapsed':time.time()-started,'archiveSha256':h,'admissionSha256':digest(approval),'streams':streams,'newSlots':0 if job in a.get('firstInvocationReservedIds',[]) else 1};(stage/'completion.json').write_text(json.dumps(report,indent=2)+'\n')
  if settled:
   subprocess.run([sys.executable,str(meter),'settle',job],check=True)
   fence.write_text(json.dumps({'job':job,'settled':True,'scope':scope,'admissionSha256':digest(approval)})+'\n')
  else:raise RuntimeError('cleanup_unverified')
  print(json.dumps(report));return rc
if __name__=='__main__':
 try:raise SystemExit(main())
 except Exception as e:print(json.dumps({'refused':str(e),'type':type(e).__name__}),file=sys.stderr);raise SystemExit(2)
