"""697 pure paper controls. No account, order, scheduler or network objects."""
import sys,json,hashlib,calendar
from decimal import Decimal as D
from datetime import date,datetime,timedelta
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/hsbc_entry')
from costs import Costs,cent,month_range
VERSION='QQQ-CURRENT-PAPER-697-v1'
FROZEN_ASOF='2026-11-20'
OBSERVATION_DAY='2026-11-21'
class ActualCosts(Costs):
 """Keep accepted arithmetic, bind actual paper dates instead of virtual history."""
 def __init__(self,plan):
  super().__init__(plan,[])
  self.possible=[m for m in month_range(self.entry,self.end) if m>'2026-12']
  self.remaining=set(self.possible)
 def virtual(self,day):return date.fromisoformat(day)
def month_add(day,n):
 d=date.fromisoformat(day);y,m=divmod(d.year*12+d.month-1+n,12);m+=1
 return date(y,m,min(d.day,calendar.monthrange(y,m)[1])).isoformat()
def digest(obj):return hashlib.sha256(json.dumps(obj,sort_keys=True,separators=(',',':')).encode()).hexdigest()
def validate_snapshot(s,now):
 reasons=[]
 def require(ok,reason):
  if not ok:reasons.append(reason)
 require(s.get('symbol')=='QQQ','SYMBOL');require(s.get('currency')=='USD','CURRENCY')
 require(s.get('exchangeTimezone')=='America/New_York','EXCHANGE_TIMEZONE')
 require(s.get('sessionType')=='REGULAR_COMPLETED','SESSION_TYPE')
 require(s.get('basis')=='RAW_CLOSE_CAUSAL_SPLIT_NORMALIZED','PRICE_BASIS')
 require(s.get('splitEvidenceVerified') is True,'SPLIT_EVIDENCE')
 require(s.get('calendarVerified') is True,'SESSION_CALENDAR')
 require(s.get('crossSourceConflict') is not True,'SOURCE_CONFLICT')
 rows=s.get('rows',[]);dates=[r['date'] for r in rows]
 require(len(rows)>=252,'HISTORY_252');require(dates==sorted(set(dates)),'DATE_UNIQUENESS')
 require(dates==s.get('expectedSessions'),'MISSING_SESSION')
 def valid_close(r):
  try:
   p=D(str(r.get('close',0)));return p.is_finite() and p>0
  except Exception:return False
 require(all(valid_close(r) for r in rows),'FINITE_POSITIVE_PRICE')
 require(bool(dates) and dates[-1]==s.get('asOfSession'),'ASOF_LAST_SESSION')
 now_dt=datetime.fromisoformat(now.replace('Z','+00:00'))
 # This is a one-snapshot research artifact, never a reusable realtime feed.
 # A newly stamped observation cannot make an old session current.
 require(s.get('asOfSession')==FROZEN_ASOF,'FROZEN_ASOF')
 require(now_dt.utcoffset()==timedelta(0) and now_dt.date().isoformat()==OBSERVATION_DAY,'FROZEN_OBSERVATION_DAY')
 observed=s.get('observedUTC')
 if observed:
  dt=datetime.fromisoformat(observed.replace('Z','+00:00'));age=(now_dt-dt).total_seconds()
  require(0<=age<=86400,'OBSERVATION_STALE_OR_FUTURE')
 else:require(False,'OBSERVATION_MISSING')
 require(all(x<=now_dt.date().isoformat() for x in dates),'FUTURE_SESSION')
 require(s.get('asOfSession')==s.get('latestCompletedSession'),'LATEST_SESSION')
 if reasons:return {'qualified':False,'reasons':sorted(set(reasons)),'P0':None,'SMA200':None,'high252':None}
 closes=[D(str(r['close'])) for r in rows]
 return {'qualified':True,'reasons':[],'P0':str(closes[-1]),'SMA200':str(sum(closes[-200:])/200),'high252':str(max(closes[-252:]))}
def budget_quote(profile,day,end,price,cash,budget):
 need_cash=D(str(cash));price=D(str(price));budget=D(str(budget))
 if need_cash<0 or budget<0 or price<=0:raise ValueError('INVALID_BUDGET')
 cost=ActualCosts({'entry':day,'end':end,'cost_profile':profile})
 q=cost.max_buy(need_cash,price,budget,day,D('.0005'))
 execution,notional,slip,fees=cost.quote(day,price,q,'BUY',D('.0005'));spent=notional+sum(fees.values())
 return {'shares':q,'referencePriceUSD':str(price),'executionPriceUSD':str(execution),'considerationUSD':str(notional),'commissionUSD':str(fees['commission']),'spendUSD':str(spent),'cashRemainingUSD':str(need_cash-spent),'custodyReserveUSD':str(cost.reserve()),'cashFreeAfterReserveUSD':str(max(D(0),need_cash-spent-cost.reserve())),'reserveShortfallUSD':str(max(D(0),cost.reserve()-(need_cash-spent))),'slippageUSD':str(slip),'buySECUSD':str(fees['sec']),'buyTAFUSD':str(fees['taf'])}
def schedule(entry,sessions,verified):
 # entry is a hypothetical future session, never inferred merely from weekday.
 ordered=sessions==sorted(set(sessions))
 try:valid_dates=all(date.fromisoformat(d).isoformat()==d for d in sessions)
 except (TypeError,ValueError):valid_dates=False
 if not verified or not ordered or not valid_dates or entry not in sessions:
  return {'qualified':False,'entryDate':None,'deadlineSessionOrdinal':63,'deadlineDate':None,'batches':[{'batch':i+1,'anniversaryRule':f'entry+{i} natural months; next verified regular session','date':None,'totalSpendCapUSD':'1250'} for i in range(4)]}
 ds=sessions[sessions.index(entry):]
 batches=[]
 for i in range(4):
  anniversary=month_add(entry,i);day=next((d for d in ds if d>=anniversary),None)
  batches.append({'batch':i+1,'anniversary':anniversary,'date':day,'totalSpendCapUSD':'1250'})
 return {'qualified':len(ds)>=63 and all(x['date'] for x in batches),'entryDate':entry,'deadlineSessionOrdinal':63,'deadlineDate':ds[62] if len(ds)>=63 else None,'batches':batches}
def rule_status(rule,feature,signal_close,elapsed_sessions):
 if not feature['qualified']:return 'UNQUALIFIED_PAUSE'
 if rule=='E0':return 'FIRST_VERIFIED_OPEN_CONDITIONAL'
 if rule=='E1':return 'FOUR_MONTHLY_BATCHES_CONDITIONAL'
 if elapsed_sessions>=62:return 'DEADLINE_OPEN_CONDITIONAL'
 if rule=='E2':return 'NEXT_OPEN_CONDITIONAL' if D(str(signal_close))<=D(feature['P0'])*D('.95') else 'WAIT_CONDITION'
 if rule=='E3':return 'NEXT_OPEN_CONDITIONAL' if D(str(signal_close))>D(feature['SMA200']) else 'WAIT_CONDITION'
 raise ValueError('RULE')
def paper(s,account,now,entry=None,future_sessions=None,calendar_verified=False):
 f=validate_snapshot(s,now);pauses=list(f['reasons'])
 if not account.get('balanceVerified'):pauses.append('ACTUAL_SETTLED_CASH_UNVERIFIED')
 if not account.get('feeVerified'):pauses.append('ACTUAL_FEE_PROFILE_UNVERIFIED')
 if not account.get('riskPolicyVerified'):pauses.append('PERSONAL_RISK_POLICY_UNVERIFIED')
 if not calendar_verified:pauses.append('FUTURE_CALENDAR_UNQUALIFIED')
 future_sessions=future_sessions or [];cal=schedule(entry,future_sessions,calendar_verified) if entry else schedule('',[],False)
 if not cal['qualified']:pauses.append('SCHEDULE_INCOMPLETE')
 rules=[]
 for rule in ('E0','E1','E2','E3'):
  rules.append({'rule':rule,'condition':{'E0':'first verified regular open','E1':'entry plus 0/1/2/3 natural months; next verified session','E2':'completed close <= 0.95 * fixed P0; next open, otherwise session 63 open','E3':'completed close > same-session SMA200; next open, otherwise session 63 open'}[rule],
   'currentConditionStatus':rule_status(rule,f,f['P0'],0) if f['qualified'] else 'UNQUALIFIED_PAUSE','currentOrderShares':None,'currentPositionWeight':None,'firstEntryQualificationOnly':True,
   'sharesFormula':'max integer q>=0: round_cent(q*round_4dp(actual_open*1.0005))+commission(q,date) <= min(batch_cap,verified_settled_cash-custody_reserve)',
   'batchCapUSD':'1250' if rule=='E1' else '5000','promotion':'DESCRIPTIVE_NOT_ALPHA_QUALIFIED'})
 out={'version':VERSION,'asOfUTC':now,'qualifiedObservationUTCDateOnly':OBSERVATION_DAY,'frozenAsOfSession':FROZEN_ASOF,'snapshotHash':digest(s),'accountAssumptions':account,'features':f,'schedule':cal,'rules':rules,'pauseReasons':sorted(set(pauses)),
  'currentDataQualified':f['qualified'],'executionReady':False,'realOrderObjects':0,'moneyActions':0,'stress':[{'QQQPriceShock':p,'securitiesLossFormula':f'{abs(p)} * actual_QQQ_market_value','upperBucketIllustrationUSD':str(D(5000)*D(str(abs(p)))),'assumption':'hypothetical all-5000 securities, before fees/tax; not actual position; total-assets impact unknown'} for p in (-.3,-.5,-.8)]}
 out['planId']=digest(out);return out
def record_once(journal,plan):
 pid=plan['planId']
 if pid in journal:
  if journal[pid]!=plan:raise ValueError('PLAN_ID_COLLISION')
  return False
 journal[pid]=plan;return True
