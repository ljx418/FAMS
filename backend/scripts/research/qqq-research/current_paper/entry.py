"""697 offline actual-evidence intake and conditional paper deliverable."""
import sys,json,base64,hashlib
from pathlib import Path
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/current_paper')
from model import paper,digest
ROOT=Path('/work');sha=lambda b:hashlib.sha256(b).hexdigest()
PIN='54648e90bbe53631317284025fef8b5e8fefe8fe74887910f9482d7f16efff80'
def main():
 raw=sys.stdin.buffer.read(10*1024*1024+1);assert len(raw)<=10*1024*1024
 bundle=json.loads(raw);(ROOT/'input-bundle.json').write_bytes(raw)
 prior=base64.b64decode(bundle['priorManifest']);assert sha(prior)==PIN
 old_manifest=json.loads(prior)
 # Reuse the accepted package, not a new run of its 3456 economic paths.
 reused=[]
 for item in bundle['reusedFiles']:
  b=base64.b64decode(item['body']);assert sha(b)==item['sha256']==old_manifest['files'][item['path']]['sha256'];reused.append({'path':item['path'],'sha256':sha(b)})
  (ROOT/Path(item['path']).name).write_bytes(b)
  if item['path'].endswith('/hsbc_entry/costs.py'):
   assert sha(Path('/repo/backend/scripts/research/qqq-research/hsbc_entry/costs.py').read_bytes())==sha(b)
 captures=[];diagnostics=[]
 for c in bundle['captures']:
  b=base64.b64decode(c['raw']);r=c['result'];assert sha(b)==r['sha256'] and len(b)==r['bytes']
  (ROOT/f"{r['id']}.raw").write_bytes(b);(ROOT/f"{r['id']}.result.json").write_text(json.dumps(r,indent=2)+'\n')
  d={'id':r['id'],'httpStatus':r['httpStatus'],'bytes':len(b),'rawSHA256':sha(b),'qualified':False}
  if r['id']=='NQ':
   j=json.loads(b);assert j.get('data') is None
   d.update(reason='NQ_BUSINESS_ERROR_DATA_NULL',businessStatus=j.get('status'))
  elif r['id']=='YQ':
   assert r['httpStatus']==403 and b'no longer be accessible from mainland China' in b
   d.update(reason='YAHOO_HTTP403_MAINLAND_CHINA_NOTICE',causalLimit='Response states regional unavailability; cannot prove all other networks or providers unavailable.')
  else:raise ValueError('UNEXPECTED_CAPTURE')
  captures.append(r);diagnostics.append(d)
 assert [r['id'] for r in captures]==['NQ','YQ']
 account={'accountType':'HSBC_ONE_USD_USER_STATED','researchBucketUSD':'5000','balanceVerified':False,'settledCashUSD':None,'feeVerified':False,'defaultFeeProfile':'STANDARD18','conditionalProfiles':['TTC_REGULAR','TTC_SELECTED'],'riskPolicyVerified':False,'personalTax':'UNVERIFIED_PRE_PERSONAL_TAX','cashInterestAssumption':'0','entryFX':'USD_PREFUNDED_ASSUMPTION_NOT_BALANCE_VERIFICATION','feeEvidence':'681 sealed prior evidence, not fresh bank confirmation','custodyAfter202612':'5 USD / held non-traded month, conservative reservation; future policy unverified','promoExpiry':'2027-02-28 conditional eligibility only','unknownOtherCharges':'UNVERIFIED_NOT_ASSUMED_ZERO'}
 snapshot={'symbol':'QQQ','currency':'USD','asOfSession':'2026-11-20','latestCompletedSession':'2026-11-20','observedUTC':bundle['clockUTC'],'sessionType':'UNQUALIFIED','basis':'UNQUALIFIED','calendarVerified':False,'splitEvidenceVerified':False,'rows':[],'expectedSessions':[],'diagnostics':diagnostics,'realEvidence':True}
 p=paper(snapshot,account,bundle['clockUTC'])
 replay=paper(json.loads(json.dumps(snapshot)),json.loads(json.dumps(account)),bundle['clockUTC'])
 assert p==replay
 (ROOT/'actual-replay.json').write_text(json.dumps({'sameOriginalInputBundleSHA256':sha(raw),'identicalPlanId':p['planId'],'identicalOutputSHA256':digest(p),'sameInputSameOutput':True,'networkCalls':0,'economicReruns':0},indent=2)+'\n')
 (ROOT/'paper-decision.json').write_text(json.dumps(p,ensure_ascii=False,indent=2)+'\n')
 report={'state':'FINAL_CURRENT_INPUT_INSUFFICIENT','currentSignalQualified':False,'descriptivePaperPlanCompleted':True,'attempts':len(captures),'marketRequestLimit':4,'unusedMarketRequests':2,'unusedReason':'QQQ_BOTH_ROUTES_INSUFFICIENT_DO_NOT_REQUEST_SPY','documentRequests':0,'reasonNoDocuments':'Reuse sealed fee evidence; calendar dates remain conditional; no new sell-fee claim','actualMarketBytes':sum(r['bytes'] for r in captures),'actualMarketElapsedSeconds':sum(r['elapsedSeconds'] for r in captures),'diagnostics':diagnostics,'missingFields':['QQQ formal regular close P0','QQQ >=252 complete verified regular sessions','SMA200','252-session highest close','split and price-basis proof','SPY current snapshot (conditional expansion not activated)','future verified trading calendar','actual settled cash','account-specific fee eligibility','personal risk policy'],'manualExportSpecification':{'symbols':['QQQ','SPY'],'fields':['symbol','currency','exchangeTimezone','date','regular-session unadjusted OHLC','split date and ratio','dividend date and amount','adjustment basis','export as-of and source identity'],'coverage':'at least 252 completed sessions through latest completed regular session; full daily session list with no gaps','futureCalendar':'official open-session dates through fourth monthly batch and session63','accountEvidence':'optional sanitized fee preview + available settled USD only; no account number, login, key or cookie','authorization':'No automatic acquisition or new route activated; user-supplied export must first be qualified'},'reusedManifestSHA256':PIN,'reusedFiles':reused,'oldEconomicReruns':0,'newStrategyTrials':0,'bankLogins':0,'orders':0,'productionActions':0,'moneyActions':0,'nextGate':'HUMAN_CURRENT_INPUT_AND_PAPER_RESEARCH_REVIEW'}
 (ROOT/'qualification-report.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
 print(json.dumps({'state':report['state'],'planId':p['planId'],'attempts':2,'realPriceRows':0,'currentSignalQualified':False,'inputBundleSHA256':sha(raw),'reusedFiles':len(reused)}))
if __name__=='__main__':main()
