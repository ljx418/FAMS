"""Zero-capital current quote arithmetic, not an account trajectory or extra trial."""
import sys,json,re,hashlib
from pathlib import Path
from decimal import Decimal as D
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/hsbc_entry')
from costs import Costs,PROFILES,text
raw=sys.stdin.buffer.read(65537);assert len(raw)<=65536 and hashlib.sha256(raw).hexdigest()=='d597cded2c8f3b09a41cb24e174596e070b9051bd2d0473c23551556115c9e13'
source=json.loads(raw);part=source['yahooAndFinance'].split('Invesco QQQ Trust Series 1 (QQQ)',1)[1].split('SPDR S&P',1)[0];matches=re.findall(r'The price is ([0-9.]+) USD',part);assert len(matches)==1
price=D(matches[0]);assert price==D('608.45');rows=[]
for months in (12,24,36):
 end=f'{2026+months//12}-11-23'
 for profile in PROFILES:
  plan={'entry':'2026-11-23','end':end,'cost_profile':profile};cost=Costs(plan,[]);n=cost.max_buy(D(5000),price,D(5000),plan['entry'],D('.0005'));execution,notional,slip,charge=cost.quote(plan['entry'],price,n,'BUY',D('.0005'));spent=notional+sum(charge.values());cash=D(5000)-spent
  assert cash>=cost.reserve() and cost.quote(plan['entry'],price,n+1,'BUY',D('.0005'))[1]+sum(cost.quote(plan['entry'],price,n+1,'BUY',D('.0005'))[3].values())>D(5000)-cost.reserve()
  rows.append({'months':months,'profile':profile,'referenceOnlyShares':n,'initialCustodyReserveUSD':text(cost.reserve()),'executionPriceIllustrationUSD':str(execution),'considerationUSD':text(notional),'commissionUSD':text(charge['commission']),'cashRemainingUSD':text(cash),'cashFreeAfterCustodyReserveUSD':text(cash-cost.reserve()),'eligibleActualAccountPlan':False})
out={'classification':'ZERO_CAPITAL_QUOTE_MATH_NOT_BACKTEST','quoteUSD':str(price),'quoteUTC':'2026-11-21T00:59:58Z','indicativeAfterHoursOnly':True,'referenceEntryDate':'2026-11-23','referenceEntryCalendarQualified':False,'principalUSD':'5000','actualAccountBalanceVerified':False,'sourceSHA256':hashlib.sha256(raw).hexdigest(),'currentSMA200':'UNQUALIFIED','current252HighClose':'UNQUALIFIED','currentE2Anchor':'UNQUALIFIED_REGULAR_CLOSE','rows':rows,'actualOrderCreation':0,'capitalActions':0}
b=(json.dumps(out,ensure_ascii=False,indent=2)+'\n').encode();Path('/work/plan-estimates.json').write_bytes(b);print(b.decode());print('SHA256',hashlib.sha256(b).hexdigest())
