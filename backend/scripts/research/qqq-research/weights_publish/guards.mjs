import {assertOwnedNew} from '../weights_interaction/publication_guards.mjs';
export function assertExactOwned(patch,created,actual){assertOwnedNew(patch,created,actual);if(!['inoExact','devExact','uidExact'].every(k=>typeof created[k]==='string'&&/^\d+$/.test(created[k])&&created[k]===actual[k]))throw Error('EXACT_CREATED_IDENTITY_CHANGED');return true}
export function assertActive(stage,ui,p,a,pin,mode){if(!['deploy','rollback','reconcile'].includes(mode)||stage.stage!=='QQQ-CAPITAL-WEIGHTS-PUBLISH-670'||stage.owner!=='Codex/root'||stage.C0!==1||stage.halted429||stage.state!=='PUBLICATION_ACTIVE'||stage.publicationState!=='AUTHORIZED'||stage.planSHA256!==pin||ui.stage!==p.stage||ui.publicationState!=='AUTHORIZED'||ui.activePublicationManifestSHA256!==pin||a.verdict!=='HUMAN_AUTHORIZES_CAPITAL_WEIGHTS_FRONTEND_PUBLICATION'||a.planSHA256!==pin||a.explicitHumanApproval!==true)throw Error('PUBLICATION_NOT_CURRENT');return true}
export function assertOperation(s,p,pin,mode){
 const fail=()=>{throw Error('OPERATION_NOT_CURRENT')},uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
 if(!['deploy','rollback','reconcile'].includes(mode)||s.stage!=='QQQ-CAPITAL-WEIGHTS-PUBLISH-670'||s.planSHA256!==pin||!['PREFLIGHT_PASSED','DEPLOYED_PENDING_BROWSER','CONTROL_OUTCOME_UNCERTAIN','ROLLBACK_FAILED'].includes(s.state)||!Array.isArray(s.controlJournal)||s.controlJournal.length>4)fail();
 for(const k of ['frontend','backend','controller'])for(const field of ['pid','startTicks','uid','pgid','sid'])if(s[k]?.[field]!==p.holders[k]?.[field])fail();
 const requests=new Set(),commands=new Set();
 for(const [i,e] of s.controlJournal.entries()){
  const purpose=e.purpose,prev=s.controlJournal[i-1];
  const allowed=i===0?purpose==='670-install-stop'&&e.action==='stop':i===1?['670-install-start','670-rollback-start'].includes(purpose)&&e.action==='restart'&&prev.phase==='SUCCEEDED':i===2?prev.purpose==='670-install-start'&&(['SUCCEEDED','FAILED','REJECTED'].includes(prev.phase))&&((purpose==='670-rollback-stop'&&e.action==='stop')||(purpose==='670-rollback-start'&&e.action==='restart')):prev.purpose==='670-rollback-stop'&&prev.phase==='SUCCEEDED'&&purpose==='670-rollback-start'&&e.action==='restart';
  if(!allowed||e.target!=='frontend'||!['INTENT','REQUESTED','ACKNOWLEDGED','SUCCEEDED','FAILED','REJECTED'].includes(e.phase)||typeof e.requestId!=='string'||!e.requestId.startsWith('qqq-v2-')||!uuid.test(e.requestId.slice(7))||requests.has(e.requestId)||!Array.isArray(e.observedFrontends)||e.observedFrontends.length>3)fail();requests.add(e.requestId);
  if(e.commandId!=null){if(!uuid.test(e.commandId)||commands.has(e.commandId))fail();commands.add(e.commandId)}else if(['ACKNOWLEDGED','SUCCEEDED','FAILED'].includes(e.phase))fail();
  for(const front of e.observedFrontends)if(!Number.isInteger(front.pid)||front.pid<=0||!Number.isInteger(front.startTicks)||front.startTicks<=0||front.uid!==s.frontend.uid||front.ppid!==s.controller.pid||front.pgid!==front.pid||front.sid!==front.pid||[s.backend.pid,s.controller.pid].includes(front.pid)||!Array.isArray(front.argv)||!front.argv.join(' ').includes('vite/bin/vite.js preview'))fail();
  if(e.action==='restart'&&e.phase==='SUCCEEDED'&&!e.observedFrontends.some(x=>x.pid===e.resultFrontendPID))fail();
 }
 if(mode==='rollback'&&s.controlJournal.some(e=>['REQUESTED','ACKNOWLEDGED'].includes(e.phase)))fail();
 return true;
}
