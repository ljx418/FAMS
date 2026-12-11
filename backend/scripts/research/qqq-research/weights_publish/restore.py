"""Explicitly authorized frontend restore; never an unguarded standalone writer."""
from pathlib import Path
import os,sys,json,hashlib,stat,subprocess,time,uuid
sha=lambda b:hashlib.sha256(b).hexdigest()
TARGETS={'frontend/src/qqq-app-integration/UsIndexResearchPage.tsx','frontend/src/qqq-app-integration/CapitalWeights.ts'}
def regular(p):
 s=p.lstat()
 if not stat.S_ISREG(s.st_mode) or s.st_nlink!=1 or p.resolve()!=p.absolute():raise ValueError('PHYSICAL_FILE')
 return p.read_bytes()
def main():
 if sys.argv[1:]!=['restore-sources']:raise ValueError('MODE')
 repo=Path(__file__).resolve().parents[5];docs=repo/'docs/audits/qqq-research';raw=regular(docs/'664_CAPITAL_WEIGHTS_PUBLICATION_MANIFEST.json');p=json.loads(raw);pin=sha(raw)
 def authorize():
  if sha(regular(docs/'664_CAPITAL_WEIGHTS_PUBLICATION_MANIFEST.json'))!=pin:raise ValueError('PLAN_CHANGED')
  a=json.loads(regular(docs/'666_CAPITAL_WEIGHTS_HUMAN_AUTHORIZATION.json'));s=json.loads(regular(docs/'671_CAPITAL_WEIGHTS_PUBLICATION_LEDGER.json'));ui=json.loads(regular(docs/'662_CAPITAL_WEIGHTS_ATTEMPT_LEDGER.json'))
  if a.get('verdict')!='HUMAN_AUTHORIZES_CAPITAL_WEIGHTS_FRONTEND_PUBLICATION' or a.get('explicitHumanApproval') is not True or a.get('planSHA256')!=pin or s.get('stage')!='QQQ-CAPITAL-WEIGHTS-PUBLISH-670' or s.get('owner')!='Codex/root' or s.get('C0')!=1 or s.get('halted429') or s.get('state')!='PUBLICATION_ACTIVE' or s.get('publicationState')!='AUTHORIZED' or s.get('planSHA256')!=pin or ui.get('stage')!=p['stage'] or ui.get('publicationState')!='AUTHORIZED' or ui.get('activePublicationManifestSHA256')!=pin:raise ValueError('PUBLICATION_NOT_CURRENT')
  for n,v in {**p['controlSourceIdentities'],**s['controlSourceIdentities']}.items():
   if sha(regular(repo/n))!=v['sha256']:raise ValueError('CONTROL_DRIFT')
 authorize()
 if len(p['patches'])!=2 or {x['path'] for x in p['patches']}!=TARGETS:raise ValueError('TARGET_SCOPE')
 op=Path.home()/'.local/share/fams-research/jobs/qqq-capital-weights-deploy-20261121a';s=json.loads(regular(op/'state.json'))
 if s.get('stage')!='QQQ-CAPITAL-WEIGHTS-PUBLISH-670' or s.get('planSHA256')!=pin or s.get('restoreState')!='QUIESCENT_SOURCE_RESTORE' or s.get('sourceWritesStarted') is not True or s.get('state')=='ROLLED_BACK':raise ValueError('RESTORE_STATE')
 for k in ['frontend','backend','controller']:
  if any(s[k][field]!=p['holders'][k][field] for field in ['pid','startTicks']):raise ValueError('HOLDER')
 groups={s['frontend']['pgid']}
 for entry in s.get('controlJournal',[]):
  if entry['target']!='frontend' or entry['action'] not in ['stop','restart']:raise ValueError('JOURNAL')
  groups.update(x['pgid'] for x in entry.get('observedFrontends',[]))
 def quiet():
  for _ in range(3):
   q=subprocess.run(['ss','-H','-ltnp','( sport = :3000 )'],capture_output=True,text=True,check=True)
   if q.stdout.strip():raise ValueError('PORT_BUSY')
   for proc in Path('/proc').iterdir():
    if not proc.name.isdigit():continue
    try:fields=(proc/'stat').read_text().rsplit(')',1)[1].split()
    except (FileNotFoundError,ProcessLookupError):continue
    if int(fields[2]) in groups:raise ValueError('GROUP_ALIVE')
   time.sleep(.05)
 quiet();backup=Path(p['backup']['path'])/'backup';raw=regular(backup/'metadata.json')
 if sha(raw)!=p['backup']['metadataSHA256']:raise ValueError('BACKUP_PIN')
 rows=json.loads(raw)['files'];actions=[]
 def check(patch,target):
  if patch.get('beforeExists') is False:
   try:st=target.lstat()
   except FileNotFoundError:
    if s.get('createdSource'):raise ValueError('CREATED_SOURCE_DISAPPEARED')
    return False
   created=s.get('createdSource');b=regular(target)
   if not created or sha(b)!=patch['after'] or str(st.st_ino)!=created.get('inoExact') or str(st.st_dev)!=created.get('devExact') or str(st.st_uid)!=created.get('uidExact') or created.get('path')!=patch['path']:raise ValueError('FOREIGN_NEW_SOURCE')
   return True
  if sha(regular(target)) not in [patch['before'],patch['after']]:raise ValueError('FOREIGN_EXISTING_SOURCE')
  return True
 for patch in p['patches']:
  target=repo/patch['path'];row=next(x for x in rows if x['name']==patch['path'])
  if row['target']!=str(target):raise ValueError('BACKUP_TARGET')
  exists=check(patch,target)
  if patch.get('beforeExists') is False:
   if row.get('existed') is not False:raise ValueError('ABSENCE_BACKUP')
   actions.append((patch,target,row,None,exists));continue
  b=regular(backup/'files'/patch['path'])
  if sha(b)!=patch['before'] or row['sha256']!=patch['before'] or len(b)!=row['bytes'] or target.stat().st_uid!=row['uid']:raise ValueError('BACKUP_BYTES')
  actions.append((patch,target,row,b,True))
 for patch,target,row,b,exists in actions:
  authorize();quiet();now=check(patch,target)
  if patch.get('beforeExists') is False:
   if now:target.unlink()
   continue
  temp=target.with_name(target.name+'.qqq670-restore-'+uuid.uuid4().hex)
  try:
   with temp.open('xb') as f:f.write(b)
   os.chmod(temp,row['mode']);os.utime(temp,ns=(row['atime_ns'],row['mtime_ns']));check(patch,target);os.replace(temp,target)
   if target.stat().st_mtime_ns!=row['mtime_ns']:raise ValueError('RESTORE_METADATA')
  finally:
   if temp.exists():temp.unlink()
 print(json.dumps({'state':'RESTORED','existingSources':1,'absentTargetRestored':True,'productionTargetsOnly':2}))
if __name__=='__main__':main()
