"""708 paper projection with frozen actual input, never an order or NAV backtest."""
import sys,json,hashlib,tarfile,traceback,re
from pathlib import Path
from datetime import datetime
from decimal import Decimal as D
from html.parser import HTMLParser
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/current_paper')
from model import budget_quote,month_add,schedule,digest,record_once
ROOT=Path('/work');DOC=Path('/repo/docs/audits/qqq-research');sha=lambda b:hashlib.sha256(b).hexdigest()
def need(v,m):
 if not v:raise ValueError(m)
class VisibleText(HTMLParser):
 def __init__(self):super().__init__();self.skip=0;self.parts=[]
 def handle_starttag(self,tag,attrs):
  if tag in ('script','style'):self.skip+=1
 def handle_endtag(self,tag):
  if tag in ('script','style'):self.skip=max(0,self.skip-1)
 def handle_data(self,data):
  if not self.skip and data.strip():self.parts.append(data.strip())
def eligible_now(qualification,sessions,now):
 now=datetime.fromisoformat(now.replace('Z','+00:00'))
 completed=[r for r in sessions if datetime.fromisoformat(r['closeUTC'])<=now]
 need(completed and completed[-1]['date']==qualification['asOfSession'],'STALE_OR_FUTURE_ASOF')
 need(qualification['state']=='CURRENT_DELTA_RESEARCH_INPUT_QUALIFIED' and set(qualification['features'])=={'QQQ','SPY'},'QUALIFICATION_IDENTITY')
 need(all(f['qualifiedForResearchPaper'] for f in qualification['features'].values()),'INPUT_UNQUALIFIED')
 for f in qualification['features'].values():
  need(f['asOfSession']==qualification['asOfSession'] and f['currency']=='USD' and f['exchangeTimezone']=='America/New_York','FEATURE_IDENTITY')
  values=[D(f[k]) for k in ('P0','SMA200','high252')]
  need(all(v.is_finite() and v>0 for v in values) and values[2]>=values[0],'FINITE_FEATURES')
 return True
def build(qualification,sessions,now):
 eligible_now(qualification,sessions,now);t=datetime.fromisoformat(now.replace('Z','+00:00'))
 future=[r for r in sessions if datetime.fromisoformat(r['openUTC'])>t];need(len(future)>=90,'FUTURE_CALENDAR_SHORT')
 dates=[r['date'] for r in sessions];entry=future[0]['date'];cal=schedule(entry,dates,True);need(cal['qualified'],'SCHEDULE')
 next_close=next(r['closeUTC'] for r in sessions if datetime.fromisoformat(r['closeUTC'])>t)
 f=qualification['features']['QQQ'];p=D(f['P0']);sma=D(f['SMA200']);rules=[]
 for name in ('E0','E1','E2','E3'):
  state={'E0':'FIRST_VERIFIED_OPEN_CONDITIONAL','E1':'FOUR_MONTHLY_BATCHES_CONDITIONAL','E2':'WAIT_CLOSE_LE_0_95_P0','E3':'INITIAL_ABOVE_SMA_NEXT_OPEN_CONDITIONAL' if p>sma else 'WAIT_CLOSE_GT_SMA200'}[name]
  rules.append({'rule':name,'stateAtFrozenAsOf':state,'anchorP0USD':str(p),'referenceFirstSession':entry,'deadlineDate':cal['deadlineDate'] if name in ('E2','E3') else None,'deadlineSessionOrdinal':63 if name in ('E2','E3') else None,'conditionThresholdUSD':str(p*D('.95')) if name=='E2' else None,'SMA200AtAsOfUSD':str(sma) if name=='E3' else None,'liveFutureE3Rule':'completed close > contemporaneous causal SMA200, not fixed initial SMA' if name=='E3' else None,'futureOpenUnknown':True,'actualOrderShares':None,'actualPositionWeight':None,'strategyStatus':'DESCRIPTIVE_NOT_ALPHA_QUALIFIED','batchCapUSD':'1250' if name=='E1' else '5000'})
 estimates=[]
 for months in (12,24,36):
  end=month_add(entry,months)
  for profile in ('STANDARD18','TTC_REGULAR','TTC_SELECTED'):
   q=budget_quote(profile,entry,end,p,'5000','5000');estimates.append({'months':months,'profile':profile,'conditionalEligibility':profile!='STANDARD18','referenceOnly':True,'notOrderQuantity':True,'assumption':'asof vendor close plus frozen 5bps, actual next-open unknown',**q})
 batch_math=[]
 for profile in ('STANDARD18','TTC_REGULAR','TTC_SELECTED'):
  cash=D(5000)
  for b in cal['batches']:
   q=budget_quote(profile,b['date'],month_add(entry,12),p,cash,'1250');cash-=D(q['spendUSD']);batch_math.append({'profile':profile,'batch':b['batch'],'ruleCalendarDate':b['date'],'referenceOnly':True,'notOrderQuantity':True,'hypotheticalSameReferencePriceAllBatches':True,**q})
 out={'stage':'QQQ-CURRENT-DELTA-708','version':'CURRENT-DELTA-PAPER-v1','asOfUTC':now,'marketAsOfSession':qualification['asOfSession'],'validUntilNextScheduledCloseUTC':next_close,'qualificationSHA256':digest(qualification),'features':qualification['features'],'account':{'type':'HSBC_ONE_USD_USER_STATED','researchBucketUSD':'5000','actualBalanceVerified':False,'actualSettledCashUSD':None,'actualFeeProfileVerified':False,'defaultProfile':'STANDARD18','TTCEligibility':'CONDITIONAL_NOT_CONFIRMED','personalTax':'PRE_PERSONAL_TAX_UNKNOWN_ACTUAL','cashInterestAssumptionUSD':'0','additionalCharges':'UNKNOWN_NOT_ASSUMED_ZERO','personalRiskPolicyVerified':False},'schedule':cal,'calendarTier':qualification['calendarTier'],'calendarDatesAreResearchRuleDates':True,'officialFutureUnexpectedClosureGuarantee':False,'rules':rules,'referenceBudgetEstimates':estimates,'E1ReferenceOnlyBatchMath':batch_math,'pauseReasons':['ACTUAL_SETTLED_CASH_UNVERIFIED','ACTUAL_FEE_PROFILE_UNVERIFIED','PERSONAL_RISK_POLICY_UNVERIFIED','ACTUAL_FUTURE_OPEN_AND_EXECUTION_TERMS_UNVERIFIED'],'runtimePauseRules':['asof no longer latest completed regular session','missing/duplicate/out-of-order sessions','wrong symbol/currency/timezone or unknown split basis','non-finite price or conflicting source','cash insufficient after fee and custody reserve','fee policy or eligibility expired/changed','unexpected closure or changed calendar','duplicate plan must not create second record'],'executionReady':False,'bankOrders':0,'moneyActions':0,'oldEconomicReruns':0,'fixedStress':[{'priceShock':str(x),'lossForHypotheticalAll5000SecuritiesUSD':str(abs(x)*5000),'actualLossFormula':f'{abs(x)} * actual_securities_market_value, plus applicable costs/tax','personalTotalAssetsImpact':'UNKNOWN_DENOMINATOR','notGuaranteedLossCap':True} for x in (D('-.3'),D('-.5'),D('-.8'))],'limitations':qualification['limitations']}
 out['planId']=digest(out);return out
def main():
 m=json.loads((DOC/'714_CURRENT_DELTA_PAPER_INPUTS.json').read_text());got=set();total=0
 with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as t:
  for item in t:
   need(item.isfile() and item.name in m['files'] and item.name not in got,'INPUT_SCOPE');f=m['files'][item.name];total+=item.size;need(total<=8*1024*1024 and item.size==f['bytes'],'INPUT_SIZE');b=t.extractfile(item).read();need(sha(b)==f['sha256'],'INPUT_HASH');(ROOT/item.name).write_bytes(b);got.add(item.name)
 need(got==set(m['files']),'MISSING_INPUT');q=json.loads((ROOT/'qualification.json').read_text());sessions=[json.loads(x) for x in (ROOT/'sessions.jsonl').read_bytes().splitlines()]
 a=build(q,sessions,m['observedUTC']);b=build(json.loads(json.dumps(q)),json.loads(json.dumps(sessions)),m['observedUTC']);need(a==b,'REPLAY_DRIFT');journal={};need(record_once(journal,a) and not record_once(journal,b) and len(journal)==1,'DUPLICATE_RECORD')
 (ROOT/'paper-journal.json').write_text(json.dumps(journal,ensure_ascii=False,indent=2)+'\n')
 parser=VisibleText();parser.feed((ROOT/'official-calendar.html').read_text());text='\n'.join(parser.parts);(ROOT/'official-calendar.visible.txt').write_text(text+'\n')
 evidence={'rawSHA256':sha((ROOT/'official-calendar.html').read_bytes()),'visibleTextSHA256':sha(text.encode()),'calendar2026Mentioned':'2026' in text,'calendar2027Mentioned':'2027' in text,'thanksgivingMentioned':'Thanksgiving' in text,'scope':'official scheduled holiday corroboration only; not complete exceptional-history certification'}
 byday={r['date']:r for r in sessions};corroborated=[]
 for i,part in enumerate(parser.parts[:-1]):
  if re.fullmatch(r'[A-Z][a-z]+ [0-9]{1,2}, 2026',part) and parser.parts[i+1] in ('Closed','1:00 p.m.'):
   day=datetime.strptime(part,'%B %d, %Y').date().isoformat();status=parser.parts[i+1]
   if day<='2025-09-01':continue
   if status=='Closed':need(day not in byday,'OFFICIAL_CLOSED_DAY_CONFLICT')
   else:need(day in byday and 'T13:00:00' in byday[day]['closeNY'],'OFFICIAL_EARLY_CLOSE_CONFLICT')
   corroborated.append({'date':day,'officialStatus':status,'ruleCalendarMatches':True})
 need(len(corroborated)>=10,'OFFICIAL_CALENDAR_FACTS_MISSING')
 evidence.update(corroborated2026Dates=corroborated,listed2026FactsAllMatched=True,future2027Tier='GENERATED_RULE_CALENDAR_NOT_OFFICIALLY_CORROBORATED')
 (ROOT/'paper-decision.json').write_text(json.dumps(a,ensure_ascii=False,indent=2)+'\n');(ROOT/'actual-replay.json').write_text(json.dumps({'sameInputSameOutput':True,'planId':a['planId'],'outputDigest':digest(a),'duplicateCreatesSecondRecord':False,'networkCalls':0},indent=2)+'\n');(ROOT/'official-calendar-evidence.json').write_text(json.dumps(evidence,indent=2)+'\n');line=json.dumps({'state':'CURRENT_DELTA_QUALIFIED_PAPER_PACK_CANDIDATE','planId':a['planId'],'entry':a['schedule']['entryDate'],'deadlineSession63':a['schedule']['deadlineDate'],'E1Dates':[x['date'] for x in a['schedule']['batches']],'executionReady':False,'rules':[{k:v for k,v in x.items() if k in ('rule','stateAtFrozenAsOf','conditionThresholdUSD')} for x in a['rules']]});(ROOT/'stdout.log').write_text(line+'\n');(ROOT/'stderr.log').write_text('');print(line)
if __name__=='__main__':
 try:main()
 except Exception:
  (ROOT/'stderr.log').write_text(traceback.format_exc());raise
