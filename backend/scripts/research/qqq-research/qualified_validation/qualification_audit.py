"""Independent existing-source qualification audit; no performance or strategy imports."""
import os,json,hashlib,sys
from pathlib import Path
from datetime import datetime,date
from decimal import Decimal,InvalidOperation
assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
r=Path(sys.argv[1] if len(sys.argv)==2 else '/work').resolve();assert r==Path('/work') or Path('/work') in r.parents;out=r/'qualification';out.mkdir();ids=json.loads((r/'inputs.json').read_text())
def sha(b):return hashlib.sha256(b).hexdigest()
def dump(n,v):(out/n).write_text(json.dumps(v,ensure_ascii=False,sort_keys=True,indent=2)+'\n')
def read(n):
 b=(r/'inputs'/n).read_bytes();i=ids[n];assert len(b)==i['bytes'] and sha(b)==i['sha256'],'INPUT_HASH:'+n;return json.loads(b)
def dt(x,us=False):
 try:return datetime.strptime(x,'%m/%d/%Y' if us else '%Y-%m-%d').date().isoformat() if isinstance(x,str) else None
 except ValueError:return None
def amt(x):
 try:
  d=Decimal(str(x));return str(d) if d.is_finite() and d>0 else None
 except (InvalidOperation,ValueError):return None
events=[];summaries=[];unresolved=[]
for n in ids:
 if not n.endswith('.raw'):continue
 m=ids[n];doc=read(n);assert isinstance(doc,(dict,list))
 if isinstance(doc,dict):assert doc.get('symbol')==m['symbol'] and isinstance(doc.get('data'),list),'IDENTITY_OR_ERROR_BODY:'+n
 rows=doc if isinstance(doc,list) else doc['data'];counts={};seen=set()
 for ix,x in enumerate(rows):
  assert isinstance(x,dict),'ROW_SCHEMA';is_split=m['function']=='SPLITS';issuer=n=='SSGA.raw'
  ex=dt(x.get('effective_date') if is_split else x.get('exDate') if issuer else x.get('ex_dividend_date'),issuer)
  if not ex:
   counts['unresolvedDate']=counts.get('unresolvedDate',0)+1;unresolved.append({'source':n,'jsonRowIndex':ix,'reason':'UNRESOLVED_DATE_NO_VALUES_CONSUMED'});continue
  window='VALIDATION' if '2016-01-01'<=ex<='2025-12-31' else 'EARLY_QQQ' if m['symbol']=='QQQ' and '1999-03-10'<=ex<='2003-09-09' else 'OUTSIDE_TARGET'
  counts[window]=counts.get(window,0)+1
  if window=='OUTSIDE_TARGET':continue
  key=(m['symbol'],ex,'SPLIT' if is_split else 'DIVIDEND');duplicate=key in seen;seen.add(key)
  a=amt(x.get('split_factor') if is_split else x.get('dividend') if issuer else x.get('amount'))
  pay=None if is_split else dt(x.get('payableDate') if issuer else x.get('payment_date'),issuer)
  flags=[]
  if duplicate:flags.append('DUPLICATE_SOURCE_EVENT')
  if a is None:flags.append('INVALID_OR_NONPOSITIVE_AMOUNT')
  if not is_split and pay is None:flags.append('PAYMENT_DATE_MISSING')
  if pay is not None and pay<ex:flags.append('PAYMENT_PRECEDES_EX_DATE')
  events.append({'source':n,'sourceSHA256':m['sha256'],'jsonRowIndex':ix,'symbol':m['symbol'],'kind':key[2],'window':window,'exDate':ex,'amountOrFactor':a,'originalAmountText':x.get('split_factor') if is_split else x.get('dividend') if issuer else x.get('amount'),'paymentDate':pay,'flags':flags,'catalogCompletenessProven':False})
 summaries.append({'source':n,'sourceRows':len(rows),'counts':counts})
# Preserve all observations; ambiguous duplicate dates never select an arbitrary value.
def indexed(source):
 result={}
 for e in events:
  if e['source']==source:result.setdefault(e['exDate'],[]).append(e)
 return result
alpha=indexed('A002.raw');issuer=indexed('SSGA.raw');comparisons=[]
for ex in sorted(set(alpha)|set(issuer)):
 aa,bb=alpha.get(ex,[]),issuer.get(ex,[]);a=aa[0] if len(aa)==1 else None;b=bb[0] if len(bb)==1 else None
 amounts=bool(a and b and a['amountOrFactor'] is not None and b['amountOrFactor'] is not None)
 comparisons.append({'exDate':ex,'alphaPresent':bool(aa),'issuerPresent':bool(bb),'alphaObservationCount':len(aa),'issuerObservationCount':len(bb),'ambiguousDuplicate':len(aa)>1 or len(bb)>1,'amountMatches':amounts and Decimal(a['amountOrFactor'])==Decimal(b['amountOrFactor']),'amountTextDiffers':amounts and a['originalAmountText']!=b['originalAmountText'],'paymentMatches':bool(a and b and a['paymentDate'] is not None and b['paymentDate'] is not None and a['paymentDate']==b['paymentDate']),'alphaPay':a['paymentDate'] if a else None,'issuerPay':b['paymentDate'] if b else None})
source_decisions=read('source-decisions.json');qq=[e for e in events if e['source']=='A001.raw'];qv=[e for e in qq if e['window']=='VALIDATION'];qe=[e for e in qq if e['window']=='EARLY_QQQ']
missing=[e for e in events if 'PAYMENT_DATE_MISSING'in e['flags']];conflicts=[c for c in comparisons if not(c['alphaPresent']and c['issuerPresent']and c['amountMatches']and c['paymentMatches'])]
field_issues=[e for e in events if e['window']=='VALIDATION' and e['flags']];formatting=[c for c in comparisons if c['amountMatches'] and c['amountTextDiffers']]
correction={'oldClaims':['555/559 narrative: 40 validation QQQ dividends plus one early record; missing payment attributed to early history'],'actualQQQValidationRecords':len(qv),'actualQQQEarlyRecords':len(qe),'QQQ2023Records':[e for e in qv if e['exDate'].startswith('2023')],'missingPaymentEvents':missing,'SPYSourceConflicts':conflicts,'SPYNumericEqualTextDifferences':formatting,'historicalPackagesModified':False,'oldFinancialResultsModified':False}
matrix=[
 {'gate':'SINA_ECONOMIC_USE','state':'BLOCKED_EXTERNAL','evidence':source_decisions['QQQ.SINA']['economicPurpose'],'required':'Provider statement applicable to actual dataset and internal economic research; code license is insufficient','consumers':['all validation price-consuming profiles']},
 {'gate':'SINA_EXECUTION_BASIS','state':'BLOCKED_EXTERNAL','evidence':source_decisions['QQQ.SINA']['basisStatus'],'required':'Provider applicable raw/split/adjustment definitions and factual corroboration for consumed range','consumers':['all validation price-consuming profiles']},
 {'gate':'VALIDATION_ACTION_FIELDS','state':'BLOCKED_EXTERNAL' if field_issues or conflicts or unresolved else 'FIELD_CHECK_PASSED_NOT_CATALOG_ACCEPTED','fieldIssues':field_issues,'unresolvedSourceDates':unresolved,'missingPaymentCount':len([e for e in missing if e['window']=='VALIDATION']),'SPYComparisonConflictCount':len(conflicts),'required':'Resolve flagged individual raw events; no invented pay dates or zero filling','consumers':['P0 accounts holding relevant instrument on relevant exDate']},
 {'gate':'ACTION_CATALOG_COMPLETENESS','state':'BLOCKED_EXTERNAL','required':'Issuer or applicable complete-directory scope evidence over consumed interval; list agreement is not proof','consumers':['all instrument holding accounts, H split-unit construction']},
 {'gate':'EARLY_CAUSAL_H','state':'BLOCKED_EXTERNAL','evidence':'1132 early sessions; LEAN economicPurposeSupported=false; causal unit and complete stitch unaccepted','required':'Applicable source use and complete unified causal split-price history; early dividends not consumed as cash for H-only prehistory','consumers':['S0','S1','S2']}
]
dump('events.json',events);dump('source-counts.json',summaries);dump('SPY-comparison.json',comparisons);dump('historical-interpretation-correction.json',correction);dump('qualification-matrix.json',matrix)
receipt={'state':'AUDIT_COMPLETE_DATA_QUALIFICATION_BLOCKED_EXTERNAL','validationInputAccepted':False,'formalFAccepted':False,'QQQ1Accepted':False,'QQQ2Accepted':False,'rawSourceInputsVerified':len(ids),'QQQValidationDividendRecords':len(qv),'QQQEarlyDividendRecords':len(qe),'missingPaymentEvents':missing,'SPYSourceComparisonRows':len(comparisons),'SPYConflictCount':len(conflicts),'SPYNumericEqualTextDifferenceCount':len(formatting),'validationFieldIssueCount':len(field_issues),'unresolvedSourceDates':unresolved,'newFinancialExecutions':0,'validationProfilesExecuted':0,'newNetworkRequests':0,'newCredentialsLoaded':False,'outsideTargetEventValuesConsumed':False,'humanAcceptanceReady':False};dump('receipt.json',receipt)
files={p.name:{'bytes':p.stat().st_size,'sha256':sha(p.read_bytes())} for p in sorted(out.iterdir())};dump('manifest.json',{'inputIdentitySHA256':sha((r/'inputs.json').read_bytes()),'files':files});print(json.dumps(receipt),flush=True)
