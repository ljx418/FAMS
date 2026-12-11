"""708 targeted actual-input negative controls and independent numerical observer."""
import sys,json,hashlib,tarfile,copy
from pathlib import Path
from decimal import Decimal as D,ROUND_HALF_UP
from fractions import Fraction as F
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/current_delta')
from qualify import merge,basic
from paper_pack import build,eligible_now
from model import schedule,record_once,budget_quote,ActualCosts
ROOT=Path('/work')
def main():
 source=json.loads(sys.stdin.buffer.read(4*1024*1024));q=source['qualification'];sessions=source['sessions'];primary=source['primary'];tail=source['tail'];checks=[]
 def ck(name,x):
  assert x,name;checks.append(name)
 def rejects(name,fn):
  try:fn()
  except (ValueError,AssertionError,TypeError,KeyError):checks.append(name);return
  raise AssertionError(name)
 expected=[x['date'] for x in sessions if '2025-09-01'<=x['date']<=q['asOfSession']]
 rows,r=merge(primary,tail,'QQQ',expected,[]);ck('actual_merge_complete',r['qualified'] and len(rows)==309 and not r['missingSessions'])
 vals=[F(x['close']) for x in rows];f=q['features']['QQQ'];ck('independent_fraction_sma200',sum(vals[-200:])/200==F(f['SMA200']));ck('independent_high252',max(vals[-252:])==F(f['high252']));ck('last_session_anchor',F(rows[-1]['close'])==F(f['P0']))
 wrong=copy.deepcopy(tail)
 for k in ('open','high','low','close'):wrong[0][k]=str(D(wrong[0][k])*2)
 rejects('cross_source_outlier_rejected',lambda:merge(primary,wrong,'QQQ',expected,[]))
 _,missing=merge(primary,tail[:-1],'QQQ',expected,[]);ck('missing_last_session_not_qualified',not missing['qualified'] and missing['missingSessions'][-1]=='2026-11-20')
 rejects('primary_duplicate_rejected',lambda:merge(primary+[primary[-1]],tail,'QQQ',expected,[]))
 for value in ('Infinity','NaN','0','-1'):
  v=copy.deepcopy(primary[-1]);v['close']=value;rejects('invalid_price_'+value,lambda:basic(v))
 now='2026-11-21T13:15:22Z';plan=build(q,sessions,now);ck('paper_real_input_positive',not plan['executionReady'] and plan['features']['QQQ']['qualifiedForResearchPaper'])
 rejects('fresh_wrapper_stale_session_rejected',lambda:eligible_now(q,sessions,'2026-11-24T22:00:00Z'))
 rejects('future_asof_rejected',lambda:eligible_now(q,sessions,'2026-11-19T12:00:00Z'))
 for key,value in [('currency','HKD'),('exchangeTimezone','Asia/Shanghai'),('asOfSession','2026-11-19'),('P0','Infinity')]:
  bad=copy.deepcopy(q);bad['features']['QQQ'][key]=value;rejects('feature_identity_'+key,lambda:eligible_now(bad,sessions,now))
 ds=[x['date'] for x in sessions];cal=plan['schedule'];idx=ds.index(cal['entryDate']);ck('session63_independent_index',cal['deadlineDate']==ds[idx+62] and cal['deadlineDate']!=ds[idx+61])
 ck('duplicate_calendar_not_qualified',not schedule(cal['entryDate'],ds+[ds[-1]],True)['qualified']);ck('reverse_calendar_not_qualified',not schedule(cal['entryDate'],list(reversed(ds)),True)['qualified'])
 ck('SMA_initial_rule_current',plan['rules'][3]['stateAtFrozenAsOf']==('INITIAL_ABOVE_SMA_NEXT_OPEN_CONDITIONAL' if D(f['P0'])>D(f['SMA200']) else 'WAIT_CLOSE_GT_SMA200'))
 # Independent enumeration, not binary-search/max_buy replication.
 price=D(f['P0']);execution=(price*D('1.0005')).quantize(D('.0001'),rounding=ROUND_HALF_UP)
 for row in plan['referenceBudgetEstimates']:
  budget=D(5000)-D(row['custodyReserveUSD']);profile=row['profile']
  def spend(n):
   notional=(execution*n).quantize(D('.01'),rounding=ROUND_HALF_UP)
   fee=D(0) if n==0 else D(18) if profile=='STANDARD18' else max(D(10),notional*D('.0025')) if profile=='TTC_REGULAR' else max(D(1),notional*D('.0018'))
   return notional+fee.quantize(D('.01'),rounding=ROUND_HALF_UP)
  wanted=max(n for n in range(int(D(5000)/price)+1) if spend(n)<=budget)
  ck(f"independent_integer_fee_{profile}_{row['months']}",row['shares']==wanted and D(row['cashRemainingUSD'])>=D(row['custodyReserveUSD']))
 ck('E1_all_batches_total_spend_cap',all(D(x['spendUSD'])<=1250 and D(x['cashRemainingUSD'])>=0 for x in plan['E1ReferenceOnlyBatchMath']))
 ck('zero_settled_cash_no_buy',budget_quote('STANDARD18','2026-11-23','2027-11-23',price,0,5000)['shares']==0)
 c=ActualCosts({'entry':'2027-01-05','end':'2028-01-05','cost_profile':'TTC_SELECTED'});ck('actual_promo_expiry',c.charges('2027-02-28',D(1250),2,'BUY')['commission']==D('2.25') and c.charges('2027-03-01',D(1250),2,'BUY')['commission']==10)
 replay=build(json.loads(json.dumps(q)),json.loads(json.dumps(sessions)),now);ck('actual_input_deterministic_replay',plan==replay);journal={};ck('duplicate_plan_idempotent',record_once(journal,plan) and not record_once(journal,replay) and len(journal)==1)
 changed=copy.deepcopy(plan);changed['executionReady']=True;rejects('same_id_modified_plan_rejected',lambda:record_once(journal,changed))
 out={'state':'PASSED_AFFECTED_CURRENT_DELTA_ACCEPTANCE','checks':checks,'oldEconomicBacktests':0,'networkCalls':0,'fixturesNotUsedAsActualPrices':True,'sourceInputSHA256':hashlib.sha256(json.dumps(source,sort_keys=True).encode()).hexdigest()};(ROOT/'verification.json').write_text(json.dumps(out,indent=2)+'\n');(ROOT/'stdout.log').write_text(json.dumps(out)+'\n');(ROOT/'stderr.log').write_text('');print(json.dumps(out))
if __name__=='__main__':main()
