"""Frozen R inputs and finite profiles. Blocked fields never become economic prices."""
import json,hashlib,bisect
from decimal import Decimal
from datetime import date
CONFIGS=['Q0','Q1','Q2','Q3','S0','S1','S2','CASH','STATIC_0256892_BH','STATIC_0256892_M','STATIC_050_M','STATIC_090_M','SPY_BH']
FUNDED=['Q1','Q2','Q3','S0','S1','S2','STATIC_0256892_M','STATIC_050_M','STATIC_090_M']
ASSUMPTIONS=['USD_EXISTING_DECLARATIONS','DAILY_VENDOR_BAR_NOT_VERIFIED_RTH','LISTED_CATALOG_NOT_PROVEN_COMPLETE','UNKNOWN_PAY_UNAVAILABLE_RECEIVABLE','UPSTREAM_CORRELATION_UNKNOWN','NUMERIC_ERRORS_NOT_EXCLUDED_BY_AGREEMENT','ZERO_CASH_INTEREST_AND_RF_SCENARIO','THEORETICAL_INSTANT_SETTLEMENT']
def need(v,s):
    if not v:raise ValueError(s)
def sha(b):return hashlib.sha256(b).hexdigest()
def enc(v):return (json.dumps(v,sort_keys=True,ensure_ascii=False,allow_nan=False,separators=(',',':'))+'\n').encode()
def rows(b):return [json.loads(v) for v in b.splitlines() if v]
def positive(x):
    d=Decimal(x);need(d.is_finite() and d>0,'CONSUMED_PRICE_OR_AMOUNT');return d

def semantic_key(data,plan):
    # Only descriptive model label differs for financially identical effective inputs.
    return sha(enc({'data':{k:v for k,v in data.items() if k!='paymentModel'},'plan':plan}))

class Context:
    def __init__(self,raws,ledger):
        need(set(raws)==set(ledger['inputs']),'INPUT_SET')
        for n,b in raws.items():
            v=ledger['inputs'][n];need(len(b)==v['bytes'] and sha(b)==v['sha256'],'INPUT_HASH:'+n)
        self.raws,self.ledger=raws,ledger
        self.rhash=ledger['ruleInputs']['469_EMPIRICAL_R_QA_ACCEPTANCE_AND_REVIEW.json']['sha256']
        self.receipt=json.loads(raws['R/package/R/receipt.json']);need(self.receipt['researchR']['scopedInputAvailable'] and not self.receipt['researchR']['fullOriginalDevelopmentReady'] and not self.receipt['formalF']['accepted'],'R_SCOPE')
        self.calendar=rows(raws['R/package/calendar.jsonl']);self.ds=[r['date'] for r in self.calendar]
        need(self.ds==sorted(set(self.ds)) and all('1999-01-01'<=d<='2015-12-31' for d in self.ds),'D0_DEVELOPMENT')
        self.position={d:i for i,d in enumerate(self.ds)}
        self.monthends={d for i,d in enumerate(self.ds) if i==len(self.ds)-1 or self.ds[i+1][:7]!=d[:7]}
        self.sources={}
        for symbol in ('QQQ','SPY'):
            rs=rows(raws['R/package/sources/'+symbol+'.MARILUX.oc.jsonl']);ix={}
            for r in rs:
                d=r['date'];need(date.fromisoformat(d).isoformat()==d and '2003-09-10'<=d<='2015-12-31' and r['symbol']==symbol and r['provider']=='MARILUX','SOURCE_DEVELOPMENT_IDENTITY');need(d not in ix,'DUPLICATE_SOURCE_DATE');ix[d]=r
            self.sources[symbol]=ix
        self.fieldqa={(r['source'],r['date'],r['field']):r for r in rows(raws['R/package/field-quality.jsonl']) if r['source'].endswith('.MARILUX')}
        self.routes={c+'.'+s:{r['date']:r for r in rows(raws['R/package/chains/'+c+'.'+s+'.jsonl'])} for c in ('A','B') for s in ('QQQ','SPY')}
        self.actions=rows(raws['R/package/actions.jsonl']);need(len({a['id'] for a in self.actions})==len(self.actions),'DUPLICATE_ACTION')
        self.plans=rows(raws['R/package/accounts/preflight.jsonl']);need(len(self.plans)==15768 and len({p['id'] for p in self.plans})==15768,'ORIGINAL_PLAN_SET')
        self.planmap={p['id']:p for p in self.plans}
        need({s:sum(p['state']==s for p in self.plans) for s in ('CENSORED','BLOCKED','COMPLETE_DATA_DEPENDENCIES_ONLY')}=={'CENSORED':1872,'BLOCKED':8430,'COMPLETE_DATA_DEPENDENCIES_ONLY':5466},'R_PREFLIGHT_COUNTS')
        expected=[('RD2.'+c+'.'+config+'.'+m,c,config,m,'ECONOMIC_POTENTIAL') for c in ('A','B') for m,cs in [('P0',CONFIGS),('P1',FUNDED)] for config in cs]
        expected += [('RD2.A.'+c+'.'+m,'A',c,m,'ACCOUNTING_CONTROL') for c,m in [('Q0','P1'),('STATIC_0256892_BH','P1'),('SPY_BH','P1'),('SPY_BH','P2'),('SPY_BH','P3')]]
        actual=[(p['id'],p['chain'],p['config'],p['paymentModel'],p['role']) for p in ledger['profiles']];need(actual==expected,'PROFILE_SET_FROZEN_49')
    def next_session(self,d):
        i=bisect.bisect_right(self.ds,d);need(i<len(self.ds),'NEXT_SESSION_OUTSIDE_DEVELOPMENT');return self.ds[i]
    def task_list(self):
        return [{'id':prof['id']+'::'+p['id'],'profile':prof['id'],'originalPlan':p['id'],'chain':prof['chain'],'config':prof['config'],'paymentModel':prof['paymentModel'],'role':prof['role'],'preflight':p['state']} for prof in self.ledger['profiles'] for p in self.plans if p['chain']==prof['chain'] and p['config']==prof['config']]
    def make(self,task,parity=False):
        if parity:
            p={'id':'PARITY_412','chain':'A','config':'Q0','symbol':'QQQ','start':'2014-01-02','end':'2015-12-31','state':'COMPLETE_DATA_DEPENDENCIES_ONLY','months':None}
        else:p=self.planmap[task['originalPlan']]
        need(p['state']=='COMPLETE_DATA_DEPENDENCIES_ONLY' and p['config'] not in ('S0','S1','S2'),'R_PLAN_BLOCKED_OR_S_HISTORY')
        config=p['config'];symbol='SPY' if config=='SPY_BH' else 'QQQ';lo=p['warmup']['start'] if config in ('Q1','Q2','Q3') else p['start'];end=p['end']
        need(lo is not None and end is not None and '1999-01-01'<=lo<=p['start']<=end<='2015-12-31','PRICE_WINDOW')
        dates=self.ds[bisect.bisect_left(self.ds,lo):bisect.bisect_right(self.ds,end)];need(bool(dates) and dates[0]==lo and dates[-1]==end,'WINDOW_D0')
        bars={};events=[]
        if config!='CASH':
            output=[];route=self.routes[p['chain']+'.'+symbol]
            for d in dates:
                r=route.get(d);need(r and r['researchStatus']=='APPROVED_ASSUMPTION' and r['source']==symbol+'.MARILUX','R_ROUTE_NOT_AUTHORIZED')
                b=self.sources[symbol].get(d);need(b and b['input_sha256']==r['sourceSHA256'] and b['locator']==r['locator'],'SOURCE_LINEAGE')
                for f in ('open','close'):
                    q=self.fieldqa[symbol+'.MARILUX',d,f];need(r['fields'][f]['researchEligible'] and q['researchEligible'] and r['fields'][f]['value']==b[f]==q['originalValue']==q['derivedValue'],'R_FIELD_NOT_AUTHORIZED');positive(b[f])
                output.append({k:b[k] for k in ('date','open','close','input_sha256','locator')})
            bars[symbol]=output
            for a in self.actions:
                ar=a['source_record'];ex=ar.get('exDate')
                if ar['symbol']!=symbol or not isinstance(ex,str) or not p['start']<=ex<=end:continue
                need(not a['known_input_blocks'] and ex in dates,'KNOWN_ACTION_BLOCK');positive(str(ar['amount']));pay=ar['paymentDate'];mode=task['paymentModel']
                if mode=='P1':pay=None
                elif mode in ('P2','P3'):
                    need(config=='SPY_BH' and p['chain']=='A','PAYMENT_CONTROL_SCOPE')
                    if ex=='2006-06-16':pay='2006-06-16' if mode=='P2' else '2006-07-31'
                events.append({'kind':'DIVIDEND','symbol':symbol,'date':ex,'pay':pay,'originalPay':ar['paymentDate'],'amount':str(ar['amount']),'id':a['id'],'source':'LISTED_CATALOG_CONDITIONAL','catalogInputSHA256':a['input_sha256'],'catalogRow':a['json_rows_index']})
        data={'schema':'qqq.real.input.v1','synthetic':False,'provenance':'SEALED_R_ACCEPTED','RReceiptSHA256':self.rhash,'paymentModel':task['paymentModel'],'sessions':dates,'bars':bars,'events':events,'eventCompletenessProven':False,'unmodelledEventEffect':'UNQUANTIFIED','assumptions':ASSUMPTIONS}
        plan={'config':config,'capital':'5000','fee':'.0005','entry':p['start'],'end':end,'months':p['months']}
        return data,plan
