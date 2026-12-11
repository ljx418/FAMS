"""Authorized, quiescent restoration of exactly three frontend source files."""
import sys, json, os, hashlib, stat, subprocess, time, uuid
from pathlib import Path

TARGETS={'frontend/postcss.config.js','frontend/tailwind.config.js','frontend/src/qqq-app-integration/UsIndexResearchPage.tsx'}
sha=lambda b:hashlib.sha256(b).hexdigest()

def regular(path):
    s=path.lstat()
    if not stat.S_ISREG(s.st_mode) or s.st_nlink!=1 or path.resolve()!=path.absolute():raise ValueError('PHYSICAL_FILE')
    return path.read_bytes()

def active(stage,plan,auth,pin):
    if stage.get('stage')!='QQQ-LAYOUT-REPAIR-646' or stage['stage']!=plan['stage'] or stage.get('owner')!='Codex/root' or stage.get('C0')!=1 or stage.get('halted429') or stage.get('state')!='PUBLICATION_ACTIVE' or stage.get('publicationState')!='AUTHORIZED' or stage.get('activePublicationManifestSHA256')!=pin or stage.get('activePublicationPlan')!='650_LAYOUT_RESTYLE_PUBLICATION_MANIFEST.json':raise ValueError('PUBLICATION_NOT_CURRENT')
    if auth.get('verdict')!='HUMAN_AUTHORIZES_FRONTEND_LAYOUT_RESTYLE' or auth.get('explicitHumanApproval') is not True or auth.get('planSHA256')!=pin:raise ValueError('NEW_EXPLICIT_AUTHORIZATION_REQUIRED')

def main():
    if sys.argv[1:]!=['restore-sources']:raise ValueError('MODE')
    repo=Path(__file__).resolve().parents[5];docs=repo/'docs/audits/qqq-research'
    raw=regular(docs/'650_LAYOUT_RESTYLE_PUBLICATION_MANIFEST.json');plan=json.loads(raw);pin=sha(raw)
    def authorize():
        if sha(regular(docs/'650_LAYOUT_RESTYLE_PUBLICATION_MANIFEST.json'))!=pin:raise ValueError('PLAN_CHANGED')
        active(json.loads(regular(docs/'647_LAYOUT_REPAIR_ATTEMPT_LEDGER.json')),plan,json.loads(regular(docs/'653_LAYOUT_RESTYLE_HUMAN_AUTHORIZATION.json')),pin)
    authorize()
    if len(plan['patches'])!=3 or {p['path'] for p in plan['patches']}!=TARGETS:raise ValueError('EXACT_TARGET_SCOPE')
    for name,m in plan['controlSourceIdentities'].items():
        if sha(regular(repo/name))!=m['sha256']:raise ValueError('CONTROL_DRIFT')
    op=Path.home()/'.local/share/fams-research/jobs/qqq-layout-restyle-deploy-20261120a'
    state=json.loads(regular(op/'state.json'))
    if state.get('stage')!=plan['stage'] or state.get('planSHA256')!=pin or state.get('restoreState')!='QUIESCENT_SOURCE_RESTORE' or state.get('sourceWritesStarted') is not True or state.get('state')=='ROLLED_BACK':raise ValueError('RESTORE_OPERATION_STATE')
    for key in ['frontend','backend','controller']:
        if any(state[key][k]!=plan['holders'][key][k] for k in ['pid','startTicks']):raise ValueError('OPERATION_HOLDER')
    groups={state['frontend']['pgid']}
    for entry in state.get('controlJournal',[]):
        if entry['target']!='frontend' or entry['action'] not in ['stop','restart']:raise ValueError('CONTROL_JOURNAL')
        groups.update(p['pgid'] for p in entry.get('observedFrontends',[]))
    def quiet():
        for _ in range(3):
            result=subprocess.run(['ss','-H','-ltnp','( sport = :3000 )'],capture_output=True,text=True,check=True)
            if result.stdout.strip():raise ValueError('PORT3000_NOT_QUIESCENT')
            for p in Path('/proc').iterdir():
                if not p.name.isdigit():continue
                try:fields=(p/'stat').read_text().rsplit(')',1)[1].split()
                except (FileNotFoundError,ProcessLookupError):continue
                if int(fields[2]) in groups:raise ValueError('OWN_FRONTEND_GROUP_SURVIVED')
            time.sleep(.05)
    quiet()
    root=Path(plan['backup']['path'])/'backup';raw=regular(root/'metadata.json')
    if sha(raw)!=plan['backup']['metadataSHA256']:raise ValueError('BACKUP_PIN')
    rows=json.loads(raw)['files'];writes=[]
    def current(p,patch):
        b=regular(p)
        if sha(b) not in [patch['before'],patch['after']]:raise ValueError('FOREIGN_SOURCE:'+patch['path'])
    for patch in plan['patches']:
        row=next(r for r in rows if r['name']==patch['path']);p=repo/patch['path']
        if row['target']!=str(p) or row['sha256']!=patch['before'] or p.stat().st_uid!=row['uid']:raise ValueError('BACKUP_TARGET')
        b=regular(root/'files'/patch['path'])
        if len(b)!=row['bytes'] or sha(b)!=patch['before']:raise ValueError('BACKUP_BYTES')
        current(p,patch);writes.append((patch,row,p,b))
    for patch,row,p,b in writes:
        authorize();quiet();current(p,patch)
        temp=p.with_name(p.name+'.qqq646-restore-'+uuid.uuid4().hex)
        try:
            with temp.open('xb') as out:out.write(b)
            os.chmod(temp,row['mode']);os.utime(temp,ns=(row['atime_ns'],row['mtime_ns']))
            current(p,patch);os.replace(temp,p)
            if p.stat().st_mtime_ns!=row['mtime_ns'] or stat.S_IMODE(p.stat().st_mode)!=row['mode']:raise ValueError('RESTORE_METADATA')
        finally:
            if temp.exists():temp.unlink()
    print(json.dumps({'state':'RESTORED','sources':3,'authorizationAndQuiescenceChecked':True}))

if __name__=='__main__':main()
