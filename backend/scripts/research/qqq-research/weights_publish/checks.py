from pathlib import Path
import os,sys,json,hashlib,subprocess,socket
assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
root=Path('/work');code=Path('/repo/backend/scripts/research/qqq-research/weights_publish/restore.py').read_bytes();sha=lambda b:hashlib.sha256(b).hexdigest()
js="""import assert from 'node:assert/strict';import {assertActive,assertExactOwned} from '/repo/backend/scripts/research/qqq-research/weights_publish/guards.mjs';const h='a'.repeat(64),stage={stage:'QQQ-CAPITAL-WEIGHTS-PUBLISH-670',owner:'Codex/root',C0:1,state:'PUBLICATION_ACTIVE',publicationState:'AUTHORIZED',planSHA256:h},p={stage:'QQQ-CAPITAL-WEIGHTS-661'},ui={stage:p.stage,publicationState:'AUTHORIZED',activePublicationManifestSHA256:h},a={verdict:'HUMAN_AUTHORIZES_CAPITAL_WEIGHTS_FRONTEND_PUBLICATION',explicitHumanApproval:true,planSHA256:h};for(const mode of ['deploy','rollback','reconcile'])assert(assertActive(stage,ui,p,a,h,mode));for(const change of [{state:'ACCEPTED'},{publicationState:'CLOSED'},{owner:'foreign'},{halted429:true},{planSHA256:'old'}])assert.throws(()=>assertActive({...stage,...change},ui,p,a,h,'deploy'));assert.throws(()=>assertActive(stage,{...ui,activePublicationManifestSHA256:'old'},p,a,h,'rollback'));const patch={beforeExists:false,after:'h'},made={ino:17732923534154996,dev:113,uid:1000,inoExact:'17732923534154997',devExact:'113',uidExact:'1000'},v={...made,regular:true,nlink:1,sha256:'h'};assert(assertExactOwned(patch,made,v));for(const delta of [{inoExact:'17732923534154996'},{uid:1001},{uidExact:'1001'},{inoExact:undefined},{regular:false},{nlink:2},{sha256:'foreign'}])assert.throws(()=>assertExactOwned(patch,made,{...v,...delta}));console.log('ACTIVE_AND_EXACT_BIGINT_CONTROLS_PASSED');"""
r=subprocess.run(['node','--input-type=module','-e',js],capture_output=True,text=True);(root/'guards.stdout').write_text(r.stdout);(root/'guards.stderr').write_text(r.stderr);assert r.returncode==0,r.stderr
names=['frontend/src/qqq-app-integration/UsIndexResearchPage.tsx','frontend/src/qqq-app-integration/CapitalWeights.ts'];cases=['owned_restore','before_creation_restore','no_auth','inactive','stale_ui','foreign_new','foreign_old','unrecorded_new','partial_new','wrong_exact_uid','wrong_exact_inode','port_busy','source_link','source_hardlink'];results=[]
for case in cases:
 b=root/case;repo=b/'repo';docs=repo/'docs/audits/qqq-research';docs.mkdir(parents=True);home=b/'home';script=repo/'backend/scripts/research/qqq-research/weights_publish/restore.py';script.parent.mkdir(parents=True);script.write_bytes(code)
 original=b'ORIGINAL';after=b'AFTER';new=b'NEW';target=repo/names[0];target.parent.mkdir(parents=True);target.write_bytes(original);target.chmod(0o640);st=target.stat();target.write_bytes(after);added=repo/names[1];added.write_bytes(new);ns=added.stat()
 backup=b/'backup/backup';(backup/'files'/names[0]).parent.mkdir(parents=True);(backup/'files'/names[0]).write_bytes(original)
 rows=[{'name':names[0],'target':str(target),'existed':True,'bytes':len(original),'sha256':sha(original),'uid':st.st_uid,'mode':0o640,'atime_ns':st.st_atime_ns,'mtime_ns':st.st_mtime_ns},{'name':names[1],'target':str(added),'existed':False}];(backup/'metadata.json').write_text(json.dumps({'files':rows}))
 holders={k:{'pid':999100+i,'startTicks':1,'pgid':999100+i} for i,k in enumerate(['frontend','backend','controller'])}
 p={'stage':'QQQ-CAPITAL-WEIGHTS-661','patches':[{'path':names[0],'before':sha(original),'after':sha(after)},{'path':names[1],'beforeExists':False,'before':None,'after':sha(new)}],'backup':{'path':str(b/'backup'),'metadataSHA256':sha((backup/'metadata.json').read_bytes())},'holders':holders,'controlSourceIdentities':{str(script.relative_to(repo)):{'sha256':sha(code)}}};raw=json.dumps(p).encode();pin=sha(raw);(docs/'664_CAPITAL_WEIGHTS_PUBLICATION_MANIFEST.json').write_bytes(raw)
 stage={'stage':'QQQ-CAPITAL-WEIGHTS-PUBLISH-670','owner':'Codex/root','C0':1,'state':'PUBLICATION_ACTIVE' if case!='inactive' else 'CLOSED','publicationState':'AUTHORIZED','planSHA256':pin,'controlSourceIdentities':{}};ui={'stage':p['stage'],'publicationState':'AUTHORIZED','activePublicationManifestSHA256':pin if case!='stale_ui' else 'old'};a={'verdict':'HUMAN_AUTHORIZES_CAPITAL_WEIGHTS_FRONTEND_PUBLICATION','explicitHumanApproval':True,'planSHA256':pin}
 (docs/'671_CAPITAL_WEIGHTS_PUBLICATION_LEDGER.json').write_text(json.dumps(stage));(docs/'662_CAPITAL_WEIGHTS_ATTEMPT_LEDGER.json').write_text(json.dumps(ui))
 if case!='no_auth':(docs/'666_CAPITAL_WEIGHTS_HUMAN_AUTHORIZATION.json').write_text(json.dumps(a))
 state={'stage':stage['stage'],'planSHA256':pin,'restoreState':'QUIESCENT_SOURCE_RESTORE','sourceWritesStarted':True,'state':'PARTIAL_INSTALL',**holders,'controlJournal':[],'createdSource':{'ino':ns.st_ino,'dev':ns.st_dev,'uid':ns.st_uid,'inoExact':str(ns.st_ino),'devExact':str(ns.st_dev),'uidExact':str(ns.st_uid),'path':names[1]}}
 if case=='before_creation_restore':added.unlink();state.pop('createdSource')
 if case=='foreign_new':added.write_text('FOREIGN')
 if case=='foreign_old':target.write_text('FOREIGN')
 if case=='unrecorded_new':state.pop('createdSource')
 if case=='partial_new':added.write_text('PART')
 if case=='wrong_exact_uid':state['createdSource']['uidExact']=str(ns.st_uid+1)
 if case=='wrong_exact_inode':state['createdSource']['inoExact']=str(ns.st_ino+1)
 if case=='source_link':added.unlink();outside=b/'outside';outside.write_text('FOREIGN');added.symlink_to(outside)
 if case=='source_hardlink':os.link(added,b/'hardlink')
 op=home/'.local/share/fams-research/jobs/qqq-capital-weights-deploy-20261121a';op.mkdir(parents=True);(op/'state.json').write_text(json.dumps(state));before=target.read_bytes();beforeNew=added.read_bytes() if added.exists() else None;sock=None
 if case=='port_busy':sock=socket.socket();sock.bind(('0.0.0.0',3000));sock.listen(1)
 try:r=subprocess.run(['python3','-I','-S','-B',str(script),'restore-sources'],env={'PATH':'/usr/bin:/bin','HOME':str(home),'LANG':'C.UTF-8'},capture_output=True,text=True,timeout=10)
 finally:
  if sock:sock.close()
 (b/'stdout').write_text(r.stdout);(b/'stderr').write_text(r.stderr)
 if case in ['owned_restore','before_creation_restore']:assert r.returncode==0,r.stderr;assert target.read_bytes()==original and not added.exists() and target.stat().st_mtime_ns==st.st_mtime_ns
 else:assert r.returncode!=0,case;assert target.read_bytes()==before and (added.read_bytes() if added.exists() else None)==beforeNew,case
 results.append({'case':case,'state':'PASSED','returnCode':r.returncode,'productionMutation':False})
(root/'checks.json').write_text(json.dumps({'state':'PASSED','unmodifiedRestoreSHA256':sha(code),'guardPositiveAndNegative':True,'exactLargeInodeCollisionRejected':True,'restoreCases':results,'productionMutation':False},indent=2)+'\n');print(json.dumps({'state':'PASSED','cases':len(results),'productionMutation':False}))
