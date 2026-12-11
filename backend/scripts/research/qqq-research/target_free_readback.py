"""Offline actual Alpha action evidence, never event completeness from missing rows."""
import argparse
from datetime import date
from decimal import Decimal
import hashlib
import json
from pathlib import Path

def action_facts(raw,request):
    x=json.loads(raw,parse_float=Decimal)
    result={'id':request['id'],'function':request['function'],'symbol':request['symbol'],'rawBytes':len(raw),'rawSHA256':hashlib.sha256(raw).hexdigest(),'actualTopKeys':sorted(x) if isinstance(x,dict) else [],'dataCount':None,'developmentEvents':[],'QQQ1Accepted':False,'allActionsComplete':False,'missingRowsMeanZero':False}
    if not isinstance(x,dict) or any(k in x for k in ('Information','Note','Error Message')):
        result['state']='PROVIDER_MESSAGE_OR_INVALID_SCHEMA'
        result['providerMessageKinds']=[k for k in ('Information','Note','Error Message') if isinstance(x,dict) and k in x]
        return result
    assert x.get('symbol')==request['symbol'] and isinstance(x.get('data'),list),'actual target mismatch'
    rows=x['data'];assert all(isinstance(r,dict) for r in rows)
    result.update(state='TARGET_ACTION_RESPONSE_OBSERVED_UNQUALIFIED',dataCount=len(rows),actualRecordKeys=sorted({k for r in rows for k in r}))
    field='ex_dividend_date' if request['function']=='DIVIDENDS' else 'effective_date'
    dates=[];missing=0;duplicates=0;seen=set()
    for row in rows:
        try:d=date.fromisoformat(row[field])
        except (KeyError,TypeError,ValueError):missing+=1;continue
        dates.append(d.isoformat());identity=json.dumps(row,sort_keys=True,default=str)
        duplicates+=identity in seen;seen.add(identity)
        if d<=date(2015,12,31):result['developmentEvents'].append(row)
    result.update(dateField=field,firstObservedDate=min(dates) if dates else None,lastObservedDate=max(dates) if dates else None,missingEventDates=missing,exactDuplicateRows=duplicates)
    if request['function']=='DIVIDENDS':
        result['paymentDateFieldObserved']='payment_date' in result['actualRecordKeys']
        result['paymentDatesMissingOrInvalid']=sum(not valid_date(r.get('payment_date')) for r in rows)
        result['spy20060616']=[r for r in result['developmentEvents'] if request['symbol']=='SPY' and r.get(field)=='2006-06-16']
        result['developmentChronologyConflicts']=[r for r in result['developmentEvents']
            if valid_date(r.get('record_date')) and valid_date(r.get('payment_date')) and r['payment_date']<r['record_date']]
    numeric='amount' if request['function']=='DIVIDENDS' else 'split_factor'
    invalid=0
    for row in rows:
        try:
            value=Decimal(str(row[numeric]));assert value.is_finite() and (value>=0 if numeric=='amount' else value>0)
        except (KeyError,ValueError,AssertionError,ArithmeticError):invalid+=1
    result['invalidNumericRows']=invalid
    return result

def valid_date(value):
    try:date.fromisoformat(value);return True
    except (TypeError,ValueError):return False

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--manifest',required=True);p.add_argument('--output',required=True);a=p.parse_args();out=[]
    for item in json.loads(Path(a.manifest).read_text()):
        f=Path('/work/incoming')/item['request']['id'];raw=f.read_bytes();assert hashlib.sha256(raw).hexdigest()==item['sha256']
        out.append(action_facts(raw,item['request']))
    path=Path(a.output);assert path.is_relative_to('/work') and not path.exists();path.write_text(json.dumps(out,indent=2,default=str)+'\n')
    print(json.dumps([{'id':x['id'],'state':x['state'],'count':x['dataCount'],'keys':x.get('actualRecordKeys'),'first':x.get('firstObservedDate'),'payMissing':x.get('paymentDatesMissingOrInvalid'),'allActionsComplete':False} for x in out]))
