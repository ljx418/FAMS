"""Exercise the unchanged restore script in disposable fake repository paths."""
from pathlib import Path
import os, sys, json, hashlib, shutil, subprocess, socket
assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
root=Path('/work');source=Path('/repo/backend/scripts/research/qqq-research/fixed_restyle/restore.py');code=source.read_bytes();sha=lambda b:hashlib.sha256(b).hexdigest()
targets=['frontend/postcss.config.js','frontend/tailwind.config.js','frontend/src/qqq-app-integration/UsIndexResearchPage.tsx'];results=[]
cases=['positive','no_auth','inactive_stage','stale_plan','wrong_auth','no_operation','not_quiescent_state','foreign_source','source_symlink','source_hardlink','corrupt_backup','port_occupied','group_alive','wrong_scope']
for case in cases:
    base=root/case;repo=base/'repo';home=base/'home';docs=repo/'docs/audits/qqq-research';docs.mkdir(parents=True);script=repo/'backend/scripts/research/qqq-research/fixed_restyle/restore.py';script.parent.mkdir(parents=True);script.write_bytes(code)
    patches=[];rows=[];backup=base/'backup';expected={}
    for n in targets:
        before=('original:'+n).encode();after=('candidate:'+n).encode();p=repo/n;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(after);p.chmod(0o640);s=p.stat();q=backup/'backup/files'/n;q.parent.mkdir(parents=True,exist_ok=True);q.write_bytes(before)
        patches.append({'path':n,'before':sha(before),'after':sha(after)});expected[n]=before
        rows.append({'name':n,'target':str(p),'bytes':len(before),'sha256':sha(before),'uid':s.st_uid,'mode':0o640,'atime_ns':s.st_atime_ns,'mtime_ns':s.st_mtime_ns})
    metadata=backup/'backup/metadata.json';metadata.write_text(json.dumps({'files':rows}))
    holders={key:{'pid':999900+i,'startTicks':1,'pgid':999900+i} for i,key in enumerate(['frontend','backend','controller'])}
    if case=='group_alive':holders['frontend']['pgid']=os.getpgrp()
    plan={'stage':'QQQ-LAYOUT-REPAIR-646','patches':patches,'backup':{'path':str(backup),'metadataSHA256':sha(metadata.read_bytes())},'holders':holders,'controlSourceIdentities':{'backend/scripts/research/qqq-research/fixed_restyle/restore.py':{'sha256':sha(code)}}}
    if case=='wrong_scope':plan['patches'][0]={**plan['patches'][0],'path':'frontend/src/App.tsx'}
    pb=json.dumps(plan).encode();pin=sha(pb);(docs/'650_LAYOUT_RESTYLE_PUBLICATION_MANIFEST.json').write_bytes(pb)
    stage={'stage':plan['stage'],'owner':'Codex/root','C0':1,'state':'PUBLICATION_ACTIVE','publicationState':'AUTHORIZED','activePublicationManifestSHA256':pin,'activePublicationPlan':'650_LAYOUT_RESTYLE_PUBLICATION_MANIFEST.json'}
    if case=='inactive_stage':stage['state']='DEVELOPMENT_ACCEPTED'
    if case=='stale_plan':stage['activePublicationManifestSHA256']='0'*64
    (docs/'647_LAYOUT_REPAIR_ATTEMPT_LEDGER.json').write_text(json.dumps(stage))
    auth={'verdict':'HUMAN_AUTHORIZES_FRONTEND_LAYOUT_RESTYLE','explicitHumanApproval':True,'planSHA256':pin if case!='wrong_auth' else '0'*64}
    if case!='no_auth':(docs/'653_LAYOUT_RESTYLE_HUMAN_AUTHORIZATION.json').write_text(json.dumps(auth))
    operation=home/'.local/share/fams-research/jobs/qqq-layout-restyle-deploy-20261120a';operation.mkdir(parents=True)
    if case!='no_operation':(operation/'state.json').write_text(json.dumps({'stage':plan['stage'],'planSHA256':pin,'restoreState':'QUIESCENT_SOURCE_RESTORE' if case!='not_quiescent_state' else 'NOT_QUIET','sourceWritesStarted':True,'state':'DEPLOYED_PENDING_BROWSER',**holders,'controlJournal':[]}))
    if case=='foreign_source':(repo/targets[0]).write_text('FOREIGN_DO_NOT_OVERWRITE')
    if case=='source_symlink':
        p=repo/targets[0];p.unlink();foreign=base/'foreign';foreign.write_text('FOREIGN');p.symlink_to(foreign)
    if case=='source_hardlink':os.link(repo/targets[0],base/'hardlink')
    if case=='corrupt_backup':(backup/'backup/files'/targets[0]).write_text('CORRUPT')
    sock=None
    if case=='port_occupied':sock=socket.socket();sock.bind(('0.0.0.0',3000));sock.listen(1)
    observed={n:(repo/n).read_bytes() for n in targets}
    try:run=subprocess.run(['python3','-I','-S','-B',str(script),'restore-sources'],env={'PATH':'/usr/bin:/bin','HOME':str(home),'LANG':'C.UTF-8'},capture_output=True,text=True,timeout=10)
    finally:
        if sock:sock.close()
    (base/'stdout.log').write_text(run.stdout);(base/'stderr.log').write_text(run.stderr)
    if case=='positive':
        assert run.returncode==0,run.stderr
        for row in rows:
            p=repo/row['name'];assert p.read_bytes()==expected[row['name']] and p.stat().st_mtime_ns==row['mtime_ns'] and p.stat().st_mode&0o777==row['mode']
    else:
        assert run.returncode!=0,case
        assert all((repo/n).read_bytes()==b for n,b in observed.items()),case
    results.append({'case':case,'state':'PASSED','returnCode':run.returncode,'allOriginalsPreserved':case!='positive','actualProductionWritten':False})
result={'state':'PASSED','unmodifiedRestoreSHA256':sha(code),'positiveExactMetadataRestore':True,'negativeControls':results,'originalProductionFilesWritten':False}
(root/'restore-controls.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps({'state':'PASSED','unmodifiedRestoreSHA256':sha(code),'cases':len(results),'productionMutation':False}))
