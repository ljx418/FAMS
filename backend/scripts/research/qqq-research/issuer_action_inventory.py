"""Offline QQQ issuer distribution inventory; never a complete-data receipt."""
import hashlib
import json
import time
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path

RAW_SHA='8cac48440d684d73a51016d1b98323b2ffd85a378bd82f987c43c807f0ae1aa2'
RAW_BYTES=27437

def unique_object(pairs):
    obj={}
    for key,value in pairs:
        if key in obj:raise ValueError('duplicate JSON key')
        obj[key]=value
    return obj

def reject_constant(value):
    raise ValueError('nonstandard JSON constant '+value)

def inspect(raw, expected_sha=RAW_SHA, expected_bytes=RAW_BYTES):
    if len(raw)!=expected_bytes or hashlib.sha256(raw).hexdigest()!=expected_sha:
        raise ValueError('raw identity')
    obj=json.loads(raw,parse_float=Decimal,parse_int=Decimal,
                   object_pairs_hook=unique_object,parse_constant=reject_constant)
    if not isinstance(obj,dict) or obj.get('cusip')!='46090E103' or obj.get('currencyCode')!='USD':
        raise ValueError('issuer currency/identity')
    rows=obj.get('distributions')
    if not isinstance(rows,list) or not rows:raise ValueError('empty distributions')
    normalized=[];issues=[];seen={};quarantine=[]
    for index,row in enumerate(rows):
        errors=[];result={'sourceRow':index,'sourceFields':row}
        if not isinstance(row,dict):
            result['researchWindow']='quarantined'
            issues.append({'sourceRow':index,'errors':['invalid_row_shape']})
            quarantine.append(index);normalized.append(result);continue
        dates={}
        for key in ('exDate','recordDate','payDate'):
            try:
                value=row[key]
                if not isinstance(value,str) or date.fromisoformat(value).isoformat()!=value:
                    raise ValueError(key)
                dates[key]=value
            except (KeyError,TypeError,ValueError):errors.append('invalid_'+key)
        result.update(dates)
        if len(dates)==3 and not dates['exDate']<=dates['recordDate']<=dates['payDate']:
            errors.append('date_order')
        try:
            amount=Decimal(str(row['distributionAmountPerUnit']))
            if not amount.is_finite() or amount<0:raise ValueError('amount')
            result['amountUSD']=str(amount)
        except (KeyError,ValueError,InvalidOperation):errors.append('invalid_amount')
        ex=dates.get('exDate')
        if ex in seen:errors.append('duplicate_or_conflicting_exDate')
        if ex:seen[ex]=index
        if ((ex and not '1999-01-01'<=ex<='2026-11-11')
                or any(value>'2026-11-11' for value in dates.values())):
            quarantine.append(index);result['researchWindow']='quarantined'
        else:result['researchWindow']='candidate'
        if errors:issues.append({'sourceRow':index,'errors':errors})
        normalized.append(result)
    dates=sorted(r['exDate'] for r in normalized if 'exDate' in r)
    return {'rawSha256':expected_sha,'rawBytes':len(raw),'cusip':obj['cusip'],
            'currency':'USD','sourceRows':len(rows),'earliestExDate':dates[0] if dates else None,
            'latestExDate':dates[-1] if dates else None,'issues':issues,
            'quarantinedSourceRows':quarantine,'rows':normalized,
            'coverageUnproven':True,'completeDataGateAccepted':False,
            'sourceURL':'https://dng-api.invesco.com/cache/v1/accounts/en_US/shareclasses/46090E103/distribution?idType=cusip&productType=ETF'}

def selftest():
    obj={'cusip':'46090E103','currencyCode':'USD','distributions':[{
        'exDate':'2015-03-23','recordDate':'2015-03-24','payDate':'2015-04-30',
        'distributionAmountPerUnit':'0.25'}]}
    def check(value):
        raw=json.dumps(value).encode();return inspect(raw,hashlib.sha256(raw).hexdigest(),len(raw))
    assert not check(obj)['issues']
    for field,bad in [('cusip','wrong'),('currencyCode','EUR')]:
        altered=dict(obj,**{field:bad})
        try:check(altered)
        except ValueError:pass
        else:raise AssertionError(field)
    for key,bad in [('payDate','2015-03-22'),('exDate','2015-02-30'),('distributionAmountPerUnit','NaN'),('distributionAmountPerUnit','-1')]:
        altered=dict(obj,distributions=[dict(obj['distributions'][0],**{key:bad})])
        assert check(altered)['issues']
    assert check(dict(obj,distributions=obj['distributions']*2))['issues']
    try:inspect(b'{}')
    except ValueError:pass
    else:raise AssertionError('raw mutation')
    for raw in (b'{"cusip":"wrong","cusip":"46090E103"}',b'{"amount":NaN}',b'{"amount":Infinity}'):
        try:inspect(raw,hashlib.sha256(raw).hexdigest(),len(raw))
        except ValueError:pass
        else:raise AssertionError('ambiguous JSON')
    malformed=check(dict(obj,distributions=[None,obj['distributions'][0]]))
    assert malformed['issues']==[{'sourceRow':0,'errors':['invalid_row_shape']}]
    assert len(malformed['rows'])==2 and malformed['rows'][0]['sourceFields'] is None
    future=check(dict(obj,distributions=[dict(obj['distributions'][0],payDate='2026-12-31')]))
    assert future['quarantinedSourceRows']==[0]
    return 13

def main():
    tests=selftest();incoming=Path('/work/incoming');end=time.monotonic()+30
    while not (incoming/'READY').exists():
        if time.monotonic()>end:raise TimeoutError('input transfer')
        time.sleep(.05)
    result=inspect((incoming/'0.raw').read_bytes())
    Path('/work/issuer-distribution-inventory.json').write_text(json.dumps(result,default=str,sort_keys=True,indent=2)+'\n')
    print(json.dumps({k:v for k,v in result.items() if k not in ('rows','sourceURL')},default=str))
    print(json.dumps({'controlsPassed':tests,'networkRequests':0,'coverageUnproven':True}))

if __name__=='__main__':main()
