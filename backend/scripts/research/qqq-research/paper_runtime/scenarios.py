"""720 offline operational scenarios. Synthetic prices are never market evidence."""
import sys,json,hashlib,copy,base64,io,socket,ssl
from pathlib import Path
from datetime import timedelta
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/paper_runtime')
from core import *
from store import save_store,load_store,sha
from batch import assemble
from transport import BoundTLS,receive
ROOT=Path('/work')
def main():
 inp=json.loads(sys.stdin.buffer.read(4*1024*1024));data=inp['data'];sessions=inp['sessions'];paper=inp['paper'];base=new_state(paper,data,sessions);base,real=observe(base,data,sessions,'2026-11-21T14:27:05Z');checks=[];capture_count=0
 def ck(name,ok):need(ok,name);checks.append(name)
 def reject(name,fn):
  try:fn()
  except (ValueError,AssertionError,RuntimeError,KeyError,TypeError):checks.append(name);return
  raise AssertionError(name)
 ck('real_seed_fresh_no_network',real['dataFresh'] and plan_update(base,data,sessions,'2026-11-21T14:27:05Z')['HTTPRequired']==0)
 again,again_report=observe(base,data,sessions,'2026-11-21T15:00:00Z');ck('same_session_later_clock_idempotent',again==base and again_report['newJournalRecords']==0)
 reject('clock_before_committed_observation',lambda:observe(base,data,sessions,'2026-11-21T13:00:00Z'))
 reject('duplicate_json_key_rejected',lambda:strict_json(b'{"close":1,"close":2}'))
 stale,stale_report=observe(base,data,sessions,'2026-11-23T21:00:01Z');ck('stale_null_current_indicators',not stale_report['dataFresh'] and all(r['conditions']['currentClose'] is None and r['actualPositionWeight'] is None for r in stale_report['rules']))
 reject('future_values_not_consumed',lambda:observe(base,data,sessions,'2026-11-19T12:00:00Z'))
 reject('long_gap_stops_planning',lambda:plan_update(base,data,sessions,'2027-01-15T22:00:00Z'))
 def simulated_capture(req,body):
  nonlocal capture_count
  capture_count+=1;raw=canonical(body)
  class Secret:
   _value=bytearray(b'synthetic.runtime.scenario_only_1234')
   def reflected(self,b):return bytes(self._value) in b
  class Socket:
   def __init__(self,*a):self.wire=[]
   def settimeout(self,n):pass
   def connect(self,a):need(a==('8.8.8.8',443),'MOCK_DESTINATION')
   def sendall(self,b):self.wire.append(b);need(b.count(b'api_token=')==1,'MOCK_AUTH_ONCE')
   def version(self):return 'SYNTHETIC_TLS'
   def close(self):pass
  class Context:
   check_hostname=True;verify_mode=ssl.CERT_REQUIRED
   def wrap_socket(self,s,server_hostname):need(server_hostname=='eodhd.com','MOCK_TLS_NAME');return s
  class Response:
   status=200
   def __init__(self,s):self.b=io.BytesIO(raw)
   def begin(self):pass
   def getheaders(self):return [('Content-Type','application/json'),('Content-Length',str(len(raw)))]
   def read(self,n):return self.b.read(n)
   def close(self):pass
  t=BoundTLS(req,Secret(),resolver=lambda *a,**k:[(socket.AF_INET,socket.SOCK_STREAM,6,'',('8.8.8.8',443))],socket_factory=Socket,context=Context(),response_factory=Response);dest=ROOT/('capture-'+str(capture_count)+'.raw');r=receive(req,t,Secret(),dest);need(r['state']=='RAW_CAPTURED_UNQUALIFIED','SCENARIO_RECEIVE');r.update(request=req,syntheticOnly=True,realNetworkCalls=0)
  return {'result':r,'rawBodyBase64':base64.b64encode(dest.read_bytes()).decode()}
 def captures_for(state,current,now,qqq_price='550',modifier=None):
  plan=plan_update(state,current,sessions,now);captures={}
  for req in plan['requests']:
   if req['kind']=='split':body=[]
   else:
    sym=req['symbol'];old={r['date']:r for r in current[sym]};body=[]
    for s in sessions:
     day=s['date']
     if not req['begin']<=day<=req['end']:continue
     if day in old:row={k:old[day][k] for k in ('date','open','high','low','close','volume')}
     else:
      v=D(qqq_price if sym=='QQQ' else '700');row={'date':day,'open':str(v),'close':str(v),'high':str(v+1),'low':str(v-1),'volume':1}
     body.append(row)
   if modifier:body=modifier(req,body)
   captures[req['id']]=simulated_capture(req,body)
  return plan,captures
 now='2026-11-23T21:00:01Z';plan,captures=captures_for(base,data,now);batch=assemble(plan,captures,synthetic=True);(ROOT/'captures-one.json').write_bytes(canonical({'captures':captures,'syntheticOnly':True}));(ROOT/'batch-one.json').write_bytes(canonical(batch))
 updated,prices,delta=apply_delta(base,data,sessions,now,batch,allow_synthetic=True);state,report=observe(updated,prices,sessions,now)
 ck('whole_receive_assemble_apply_observe',report['dataFresh'] and state['syntheticOnly'] and prices['QQQ'][-1]['date']=='2026-11-23')
 ck('synthetic_tier_sticky',all(f['tier']=='SYNTHETIC_SCENARIO_NOT_MARKET' for f in report['features'].values()))
 ck('E2_fixed_anchor_first_trigger_next_open',state['campaign']==base['campaign'] and state['firstSignals']['E2']['closeDate']=='2026-11-23' and state['firstSignals']['E2']['targetOpenDate']=='2026-11-24')
 repeated,prices2,no_op=apply_delta(state,prices,sessions,now,batch,allow_synthetic=True);ck('duplicate_batch_no_version',repeated==state and prices2==prices and no_op['state']=='DUPLICATE_BATCH_NOOP')
 reject('synthetic_without_explicit_mode',lambda:apply_delta(base,data,sessions,now,batch))
 downgraded=copy.deepcopy(batch);downgraded['syntheticOnly']=False;reject('synthetic_evidence_cannot_be_relabelled',lambda:apply_delta(base,data,sessions,now,downgraded))
 bad=copy.deepcopy(batch);bad['parentDataVersion']='0'*64;reject('wrong_parent_rejected',lambda:apply_delta(base,data,sessions,now,bad,True))
 bad=copy.deepcopy(batch);bad['responses'][plan['requests'][0]['id']]['rawBodyBase64']=base64.b64encode(b'[]').decode();reject('wire_hash_tamper_rejected',lambda:apply_delta(base,data,sessions,now,bad,True))
 before=digest(base);data_before=digest(data)
 for label,modify in [
  ('split_pauses',lambda req,b:[{'date':req['end'],'split':'2/1'}] if req['kind']=='split' else b),
  ('missing_day_rejected',lambda req,b:b[:-1] if req['kind']=='price' else b),
  ('wrong_currency_rejected',lambda req,b:[dict(r,currency='HKD') for r in b] if req['kind']=='price' else b),
  ('second_symbol_failure_atomic',lambda req,b:[dict(r,currency='HKD') for r in b] if req['kind']=='price' and req['symbol']=='SPY' else b),
  ('nonfinite_rejected',lambda req,b:[dict(r,close='Infinity') for r in b] if req['kind']=='price' else b),
  ('unit_conflict_rejected',lambda req,b:[{**r,**{k:str(D(r[k])*2) for k in ('open','high','low','close')}} for r in b] if req['kind']=='price' else b)]:
  p,c=captures_for(base,data,now,modifier=modify);bb=assemble(p,c,True);reject(label,lambda:apply_delta(base,data,sessions,now,bb,True));ck(label+'_parent_intact',digest(base)==before and digest(data)==data_before)
 p2,c2=captures_for(state,prices,'2026-11-24T21:00:01Z',qqq_price='900');b2=assemble(p2,c2,True);s2,d2,_=apply_delta(state,prices,sessions,'2026-11-24T21:00:01Z',b2,True);s2,r2=observe(s2,d2,sessions,'2026-11-24T21:00:01Z')
 ck('E3_dynamic_SMA_and_E2_persistent',s2['firstSignals']['E3']['closeDate']=='2026-11-24' and s2['firstSignals']['E3']['targetOpenDate']=='2026-11-25' and s2['firstSignals']['E2']==state['firstSignals']['E2'])
 ck('missed_open_marked_late',next(r for r in r2['rules'] if r['arm']=='E2')['status']=='LATE_PAPER_OBSERVATION_UNCONFIRMED')
 fake=copy.deepcopy(paper);fake['planId']='SYNTHETIC_EQUALITY_AND_DEADLINE';fake['features']['QQQ']['P0']='100';flat=copy.deepcopy(data)
 for sym in flat:
  for row in flat[sym]:row.update(open='100',close='100',high='101',low='99',volume=1)
 flatstate=new_state(fake,flat,sessions);flatstate['syntheticOnly']=True;flatstate,rr=observe(flatstate,flat,sessions,'2026-11-21T14:27:05Z');ck('strict_equal_SMA_no_trigger',flatstate['firstSignals']['E3'] is None)
 for day in ('2026-12-18','2027-01-15','2027-02-12','2027-02-22','2027-02-23'):
  when=next(r['closeUTC'] for r in sessions if r['date']==day);p,c=captures_for(flatstate,flat,when,qqq_price='100');bb=assemble(p,c,True);flatstate,flat,_=apply_delta(flatstate,flat,sessions,when,bb,True);flatstate,rr=observe(flatstate,flat,sessions,when)
  if day=='2027-02-22':ck('session61_no_early_deadline',all(x is None for x in flatstate['firstSignals'].values()))
 ck('session62_schedules_session63',all(x['reason']=='SESSION63_DEADLINE' and x['targetOpenDate']=='2027-02-24' for x in flatstate['firstSignals'].values()))
 ck('E1_calendar_unchanged',flatstate['campaign']['batches']==base['campaign']['batches'] and [x['date'] for x in base['campaign']['batches']]==['2026-11-23','2026-12-23','2027-01-25','2027-02-23'])
 first_late,late_report=observe(base,data,sessions,'2026-11-23T15:00:00Z');e1=next(r for r in late_report['rules'] if r['arm']=='E1')
 ck('E1_missed_first_window_explicit_late',e1['targetDate']=='2026-12-23' and e1['pastBatchWindows'][0]['targetDate']=='2026-11-23' and e1['pastBatchWindows'][0]['status']=='LATE_PAPER_OBSERVATION_UNCONFIRMED' and any(e['payload']['kind']=='PAPER_BATCH_WINDOW' for e in first_late['journal']))
 repeat_late,repeat_report=observe(first_late,data,sessions,'2026-11-23T15:30:00Z');ck('E1_missed_window_repeat_no_duplicate',repeat_late==first_late and repeat_report['newJournalRecords']==0)
 # Materialized versions persist journal, parent identity and idempotence across reads.
 m=save_store(ROOT/'store-first',state,prices,sessions);ss,dd,cc,mm=load_store(ROOT/'store-first',sha((ROOT/'store-first/manifest.json').read_bytes()));ss2,rr=observe(ss,dd,cc,now);m2=save_store(ROOT/'store-repeat',ss2,dd,cc,mm);ck('persisted_parent_and_duplicate_same_version',m2['versionId']==m['versionId'] and len(ss2['journal'])==len(ss['journal']))
 reject('bad_parent_manifest_hash',lambda:load_store(ROOT/'store-first','0'*64))
 duplicate=copy.deepcopy(sessions);duplicate.append(duplicate[-1]);reject('duplicate_calendar_rejected',lambda:latest_completed(duplicate,now))
 badjournal=copy.deepcopy(state);badjournal['journal'][0]['payload']['status']='forged';reject('journal_tamper_rejected',lambda:observe(badjournal,prices,sessions,now))
 altered=copy.deepcopy(state);altered['campaign']['feeSourceIdentities'][FEE_PATHS[0]]='0'*64;reject('fee_model_change_pauses',lambda:observe(altered,prices,sessions,now))
 c=copy.deepcopy(captures);c[plan['requests'][0]['id']]['result']['httpStatus']=429;reject('429_batch_halts',lambda:assemble(plan,c,True))
 # Existing accepted fee model: before/after actual expiry and funded integer bound.
 from model import ActualCosts
 cost=ActualCosts({'entry':'2027-01-05','end':'2028-01-05','cost_profile':'TTC_SELECTED'});ck('actual_promo_expiry_preserved',cost.charges('2027-02-28',D(1250),2,'BUY')['commission']==D('2.25') and cost.charges('2027-03-01',D(1250),2,'BUY')['commission']==10)
 ck('E1_reference_spend_in_cap',all(D(q['spendUSD'])<=1250 for arm in real['rules'] if arm['arm']=='E1' for q in arm['referenceBudgetEstimates']))
 out={'state':'PASSED_OFFLINE_OPERATIONAL_SCENARIOS','checks':checks,'syntheticOnly':True,'marketEvidenceAdded':False,'networkCalls':0,'oldBacktests':0,'wholePipelineCases':'fake TLS/DNS->receive raw->assemble->apply->observe->persist->reload->duplicate','scenarioCaptureCount':capture_count,'trueSourceNeverRelabelled':True};(ROOT/'verification.json').write_bytes(canonical(out));print(json.dumps(out))
if __name__=='__main__':main()
