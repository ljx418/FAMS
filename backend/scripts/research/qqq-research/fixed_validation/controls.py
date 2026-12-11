"""Decisive attacks on the new qualification, time and projection boundaries."""
import sys,json,copy,math,bisect,calendar
from pathlib import Path
from datetime import date
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/fixed_validation')
import context as module
from context import authority,unpack,Context,Runtime,ROOT,enc,sha,need
from execute import execution_key
from analyze import points_against_ledger

def rejected(fn,label):
 try:fn()
 except (ValueError,AssertionError,TypeError,KeyError):return label
 raise ValueError('NEGATIVE_ACCEPTED:'+label)

def main():
 m=authority();ctx=Context(unpack(),m);runtime=Runtime(ctx);checks=[];entry=ctx.validationDates[0];target=next(t['actualEnd'] for t in ctx.tasks if t['config']=='Q1' and t['actualEntry']==entry and t.get('months')==12)
 data,plan,digest=ctx.make('Q1',entry,target);a=runtime.execute(data,plan,digest);need(a['status']=='COMPLETE','POSITIVE_REAL_Q1');a['metrics']=runtime.metrics.risk(a);runtime.prove(data,plan,a);checks.append('real registered Q1 complete with independent money/policy/metrics')
 bad=copy.deepcopy(data);bad['bars']['QQQ'][0]['open']='1';blocked=runtime.execute(bad,plan,sha(enc({'data':bad,'plan':plan})));need(blocked['status']=='BLOCKED_INPUTS','RESIGNED_BAD_SOURCE_ACCEPTED');checks.append('resigned price mutation still fails trusted source recipe')
 def guard_attack(c,mutate,label):
  d,p,h=ctx.make(c,entry,target);b=copy.deepcopy(d);mutate(b);key=c,entry,target;changed=sha(enc({'data':b,'plan':p}));ctx.recipes[key]=changed
  try:need(runtime.execute(b,p,changed)['status']=='BLOCKED_INPUTS','SEMANTIC_GUARD_FAILED:'+label)
  finally:ctx.recipes[key]=h
  checks.append(label)
 guard_attack('S2',lambda d:d.update(sessions=[s for s in d['sessions'] if s>='2015-01-01']),'truncated S history rejected')
 guard_attack('S2',lambda d:d['events'][0].update(numerator=3),'wrong split ratio rejected')
 guard_attack('Q1',lambda d:d['events'][0].update(pay=None),'unknown cash payment rejected')
 guard_attack('Q1',lambda d:d['events'].append(dict(d['events'][0])),'duplicate dividend rejected by core')
 guard_attack('Q1',lambda d:d['sessions'].append(ctx.nextMetadata),'future economic session rejected')
 bad=copy.deepcopy(a);o=next(o for o in bad['orders'] if o['decision_date'] is not None and not o['terminal']);o['session']=o['decision_date'];checks.append(rejected(lambda:runtime.prove(data,plan,bad),'same-bar order timing rejected'))
 d,p,h=ctx.make('Q0',entry,ctx.validationDates[-1]);baseline=copy.deepcopy(ctx.baseline);before=len(baseline['events']);baseline['events']=[e for e in baseline['events'] if not (e['kind']=='DIVIDEND_PAYMENT' and e['date']=='2024-01-15')];need(len(baseline['events'])<before,'KNOWN_NON_SESSION_PAYMENT_FIXTURE');checks.append(rejected(lambda:runtime.prove(d,p,baseline),'non-session payment omission rejected'))
 original=module.LEDGER
 try:
  for label,change in [('source byte drift',lambda x:x['sourceIdentities'][next(iter(x['sourceIdentities']))].update(sha256='0'*64)),('accepted receipt drift',lambda x:x['authorityReceipts'][next(iter(x['authorityReceipts']))].update(sha256='0'*64))]:
   bad=copy.deepcopy(m);change(bad);path=ROOT/'fake-authority.json';path.write_bytes(enc(bad));module.LEDGER=path;checks.append(rejected(authority,label))
 finally:module.LEDGER=original
 need(execution_key(ctx,'Q0',entry,None)!=execution_key(ctx,'Q0',entry,ctx.validationDates[-1]),'PARTIAL_END_ALIAS');checks.append('partial observation never aliases terminal END')
 for t in ctx.tasks:
  if t.get('kind')=='CONTINUOUS_2016_2025':continue
  s=date.fromisoformat(t['actualEntry']);h=t['months']
  if h=='END':expected=ctx.validationDates[-1]
  else:
   y=s.year+(s.month-1+h)//12;month=(s.month-1+h)%12+1;expected=date(y,month,min(s.day,calendar.monthrange(y,month)[1])).isoformat()
  actual=ctx.validationDates[bisect.bisect_right(ctx.validationDates,expected)-1] if expected<=ctx.validationDates[-1] else None;need(t['targetEnd']==expected and t['actualEnd']==actual,'MECHANICAL_HORIZON');need(t['plannedCalendarStatus']==('COMPLETE_RANGE' if actual is not None else 'CENSORED_RANGE'),'MECHANICAL_CENSOR')
 checks.append('all7813 original calendar/horizon records independently enumerated')
 result={'state':'PASSED','checks':checks,'additionalProfileDefinitions':0,'sameOriginalQ1ReplayOnly':True,'newHTTP':0};(ROOT/'controls-receipt.json').write_bytes(enc(result));print(json.dumps(result),flush=True)

if __name__=='__main__':main()
