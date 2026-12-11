"""Offline, diagnostic-only public data probe parsing. No SDK or JS execution."""
import argparse
import csv
import hashlib
import io
import json
import re
import time
import unicodedata
from datetime import date
from decimal import Decimal
from pathlib import Path
from chart_source import unique_object

ALIASES={'QQQ':('Invesco QQQ Trust','Invesco QQQ Trust Series 1','纳指100ETF','纳指100ETF-Invesco'),
         'SPY':('SPDR S&P 500 ETF Trust','标普500ETF','标普500ETF-SPDR')}

def normalize(value):
    return ''.join(c for c in unicodedata.normalize('NFKC',value).casefold()
                   if not c.isspace() and not unicodedata.category(c).startswith('P'))

def parsed_json(raw):
    text=raw.decode('utf-8-sig').strip();wrapper=False
    if not text.startswith(('{','[')):
        match=re.fullmatch(r'[A-Za-z_$][A-Za-z0-9_$.]*\s*\((.*)\)\s*;?',text,re.S)
        if not match:raise ValueError('not JSON/strict JSONP')
        text=match.group(1);wrapper=True
    obj=json.loads(text,object_pairs_hook=unique_object,
                   parse_constant=lambda v:(_ for _ in ()).throw(ValueError('nonfinite JSON')))
    return obj,wrapper

def identity(raw,symbol):
    obj,wrapper=parsed_json(raw)
    if not isinstance(obj,dict):raise ValueError('identity root')
    rows=obj.get('QuotationCodeTable',{}).get('Data')
    result={'jsonPWrapped':wrapper,'identityAcceptedForDiagnostic':False,'providerSchemaValid':False}
    if not isinstance(rows,list):
        result.update(status='NON_SECURITY_PAYLOAD',topLevelKeys=sorted(obj.keys()),
                      passportPayloadPresent=isinstance(obj.get('result'),dict) and 'passportWeb' in obj['result'])
        return result
    result['providerSchemaValid']=True;matches=[]
    for row in rows:
        if not isinstance(row,dict):raise ValueError('identity row shape')
        code=row.get('Code');qid=row.get('QuoteID');name=row.get('Name')
        if code!=symbol:continue
        if not isinstance(qid,str) or not re.fullmatch(r'(?:105|106|107)\.'+symbol,qid):continue
        if not isinstance(name,str) or normalize(name) not in {normalize(x) for x in ALIASES[symbol]}:continue
        matches.append({'symbol':symbol,'quoteId':qid,'market':qid.split('.')[0],'providerName':name})
    result['matchingUSIdentities']=len(matches)
    if len(matches)==1:result.update(status='IDENTITY_MATCHED_FOR_DIAGNOSTIC',identityAcceptedForDiagnostic=True,**matches[0])
    else:result['status']='IDENTITY_UNVERIFIED'
    return result

def bars(values,start,end):
    records=[];last=''
    for row in values:
        day=row['date']
        if date.fromisoformat(day).isoformat()!=day or not start<=day<=end or day<=last:
            raise ValueError('bar date/order/out-of-request-window')
        v={key:Decimal(str(row[key])) for key in ('open','high','low','close','volume')}
        if any(not x.is_finite() for x in v.values()) or min(v[k] for k in ('open','high','low','close'))<=0 or v['volume']<0:
            raise ValueError('bar numeric domain')
        if not v['low']<=min(v['open'],v['close'])<=max(v['open'],v['close'])<=v['high']:
            raise ValueError('bar envelope')
        records.append({'date':day,**{k:str(x) for k,x in v.items()}});last=day
    return records

def inspect(item,raw):
    if len(raw)!=item['bytes'] or hashlib.sha256(raw).hexdigest()!=item['sha256']:raise ValueError('raw identity')
    out={k:item[k] for k in ('id','url','bytes','sha256','state','httpStatus') if k in item}
    out.update(QQQ1Accepted=False,QQQ2Activated=False,nominalPriceAccepted=False,providerSchemaValid=False)
    if item.get('httpStatus')!=200 or item.get('state')!='raw_bytes_captured_unqualified':
        out['status']='TRANSPORT_OR_CAPTURE_FAILED';return out
    text=raw.decode('utf-8-sig',errors='replace')
    if item['id'].endswith('-identity'):
        symbol='QQQ' if '-QQQ-' in item['id'] else 'SPY'
        try:out.update(identity(raw,symbol))
        except (ValueError,TypeError,AttributeError) as exc:out.update(status='INVALID_IDENTITY_FORMAT',error=str(exc))
    elif item['id'].startswith('PRB-SINA-'):
        match=re.fullmatch(r'\s*var\s+[A-Za-z_$][A-Za-z0-9_$]*\s*=\s*"([^"\r\n]*)"\s*;?\s*',text)
        if match and match.group(1):out.update(status='SINA_ENCODED_PAYLOAD_OPAQUE',encodedCharacters=len(match.group(1)),decodedOHLC=False)
        else:out.update(status='SINA_UNEXPECTED_OR_EMPTY_BODY',decodedOHLC=False)
    elif item['id'].startswith('PRB-STOOQ-'):
        if not text.lstrip().startswith('Date,Open,High,Low,Close,Volume'):
            out.update(status='ACCESS_REQUIREMENT_OR_NON_CSV',apiKeyMention=bool(re.search(r'api.?key',text,re.I)),
                       captchaMention=bool(re.search(r'captcha',text,re.I)))
        else:
            try:
                reader=csv.DictReader(io.StringIO(text))
                expected={'Date','Open','High','Low','Close','Volume'}
                if len(reader.fieldnames or [])!=6 or set(reader.fieldnames)!=expected:raise ValueError('CSV header shape')
                values=[]
                for row in reader:
                    if set(row)!=expected or any(value is None for value in row.values()):raise ValueError('CSV row shape')
                    values.append({k.lower():v for k,v in row.items()})
                records=bars(values,'2014-01-02','2014-01-03')
                out.update(status='CSV_BARS_DIAGNOSTIC_ONLY',barCount=len(records),records=records)
            except (ValueError,KeyError,TypeError,ArithmeticError) as exc:out.update(status='INVALID_CSV_BARS',error=str(exc))
    elif item['id'].startswith('PRB-EM-QQQ-'):
        try:
            obj,_=parsed_json(raw);data=obj.get('data')
            if not isinstance(data,dict) or data.get('code')!='QQQ' or not isinstance(data.get('klines'),list):raise ValueError('kline identity/schema')
            if not isinstance(data.get('name'),str) or normalize(data['name']) not in {normalize(x) for x in ALIASES['QQQ']}:
                raise ValueError('kline issuer name')
            values=[]
            for line in data['klines']:
                parts=line.split(',')
                if len(parts)!=11:raise ValueError('kline column count')
                values.append(dict(zip(('date','open','close','high','low','volume'),parts[:6])))
            bounds=('2014-01-02','2014-01-03') if '2014' in item['id'] else ('2000-03-16','2000-03-21')
            records=bars(values,*bounds);out.update(status='KLINE_BARS_DIAGNOSTIC_ONLY',barCount=len(records),records=records,
                                                    providerSchemaValid=True)
        except (ValueError,KeyError,TypeError,ArithmeticError,AttributeError) as exc:out.update(status='INVALID_KLINE_BARS',error=str(exc))
    else:out['status']='UNSUPPORTED_PROBE_BODY'
    return out

def selftest():
    raw=json.dumps({'QuotationCodeTable':{'Data':[{'Code':'QQQ','QuoteID':'105.QQQ','Name':'Invesco QQQ Trust'}]}}).encode()
    assert identity(raw,'QQQ')['identityAcceptedForDiagnostic']
    assert identity(b'cb('+raw+b');','QQQ')['identityAcceptedForDiagnostic']
    assert not identity(raw,'SPY')['identityAcceptedForDiagnostic']
    assert identity(b'cb({"result":{"passportWeb":[]}});','QQQ')['status']=='NON_SECURITY_PAYLOAD'
    for bad in (b'cb({});alert(1)',b'{"x":1,"x":2}',b'{"x":NaN}'):
        try:parsed_json(bad)
        except ValueError:pass
        else:raise AssertionError('unsafe/ambiguous JSON')
    row={'date':'2014-01-02','open':'1','high':'2','low':'1','close':'2','volume':'5'}
    assert len(bars([row],'2014-01-02','2014-01-03'))==1
    for key,value in [('open','NaN'),('date','2014-01-01'),('high','0')]:
        try:bars([dict(row,**{key:value})],'2014-01-02','2014-01-03')
        except (ValueError,ArithmeticError):pass
        else:raise AssertionError(key)
    def item(raw,name):return {'id':name,'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest(),'state':'raw_bytes_captured_unqualified','httpStatus':200}
    for name in ('UNRELATED',None):
        raw=json.dumps({'data':{'code':'QQQ','name':name,'klines':[]}}).encode()
        assert inspect(item(raw,'PRB-EM-QQQ-2014-raw'),raw)['status']=='INVALID_KLINE_BARS'
    bad=b'Date,Open,High,Low,Close,Volume\n2014-01-02,1,2,1,2,5,EXTRA\n'
    assert inspect(item(bad,'PRB-STOOQ-QQQ'),bad)['status']=='INVALID_CSV_BARS'
    duplicate=b'Date,Open,High,Low,Close,Volume,Open\n2014-01-02,1,2,1,2,5,9\n'
    assert inspect(item(duplicate,'PRB-STOOQ-QQQ'),duplicate)['status']=='INVALID_CSV_BARS'
    return 15

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--selftest',action='store_true');args=parser.parse_args();n=selftest()
    if args.selftest:print(json.dumps({'synthetic':True,'controlsPassed':n,'networkRequests':0}));return
    root=Path('/work/incoming');end=time.monotonic()+30
    while not (root/'READY').exists():
        if time.monotonic()>end:raise TimeoutError('input transfer')
        time.sleep(.05)
    cap=json.loads((root/'capture.json').read_text(),object_pairs_hook=unique_object)
    rows=[]
    for i,item in enumerate(cap['requests']):
        p=root/(str(i)+'.raw');raw=p.read_bytes() if p.exists() else b''
        rows.append(inspect(item,raw))
    result={'status':'DIAGNOSTIC_ONLY','networkRequests':0,'executedJS':False,'controlsPassed':n,'documents':rows,
            'QQQ1Accepted':False,'QQQ2Activated':False}
    Path('/work/readback.json').write_text(json.dumps(result,ensure_ascii=False,sort_keys=True,indent=2)+'\n')
    print(json.dumps({'sources':len(rows),'states':[x['status'] for x in rows],'QQQ1Accepted':False}))

if __name__=='__main__':main()
