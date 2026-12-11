"""Static source evidence inventory; no requests, JS, credentials or economics."""
import argparse
import hashlib
import json
import re
import time
from pathlib import Path
from chart_source import unique_object
from source_evidence_readback import Document, excerpts

def strict_json(raw):
    def invalid(value):raise ValueError('nonstandard JSON constant')
    return json.loads(raw,object_pairs_hook=unique_object,parse_constant=invalid)

HISTORICAL_QQQ_SHA='3ab8da1f6155899c65d664fd15c45576d4f92c735a18a2b8c8b982e33b2dbbbe'

def inspect(item,raw,index,issuer_evidence=None):
    if len(raw)!=item['bytes'] or hashlib.sha256(raw).hexdigest()!=item['sha256']:
        raise ValueError('raw identity')
    result={key:item[key] for key in ('id','url','bytes','sha256','httpStatus','state') if key in item}
    result.update(completeDataGateAccepted=False,sourceTermsAccepted=False)
    if item.get('httpStatus')!=200 or item.get('state')!='raw_bytes_captured_unqualified':
        result['status']='FAILED_SOURCE_BYTES_ONLY';return result
    if raw.startswith(b'%PDF-'):
        result['status']='PDF_SIGNATURE_ONLY_NOT_QUALIFIED';return result
    try:decoded=raw.decode('utf-8',errors='strict')
    except UnicodeDecodeError:
        result['status']='UNSUPPORTED_DOCUMENT_ENCODING';return result
    if any(ord(char)<32 and char not in '\t\n\r' for char in decoded):
        result['status']='UNSUPPORTED_BINARY_DOCUMENT';return result
    if decoded.lstrip().startswith(('{','[')):
        try:obj=strict_json(raw)
        except ValueError:
            result['status']='INVALID_JSON_DOCUMENT';return result
        if not isinstance(obj,dict):raise ValueError('document root shape')
        expected={'LQD-SEC-QQQ-SUBMISSIONS':(1067839,'QQQ','1999-01-01','2001-12-31'),
                  'LQD-SEC-SPY-SUBMISSIONS':(884394,'SPY','2006-01-01','2006-12-31')}
        if item['id'] in expected:
            cik,symbol,start,end=expected[item['id']]
            actual=obj.get('cik')
            if isinstance(actual,bool) or not isinstance(actual,(int,str)) or str(actual).lstrip('0')!=str(cik):
                raise ValueError('SEC CIK identity')
            tickers=obj.get('tickers')
            if not isinstance(tickers,list) or not all(isinstance(x,str) for x in tickers):
                raise ValueError('SEC ticker identity')
            historical=False
            if symbol not in tickers:
                historical=(symbol=='QQQ' and tickers==[] and obj.get('name')=='INVESCO QQQ TRUST, SERIES 1'
                            and isinstance(issuer_evidence,dict) and issuer_evidence.get('verified') is True
                            and issuer_evidence.get('rawSha256')==HISTORICAL_QQQ_SHA
                            and issuer_evidence.get('rawBytes')==849313)
                if not historical:raise ValueError('SEC historical issuer identity')
            filings=obj.get('filings',{});files=filings.get('files',[])
            if not isinstance(files,list):raise ValueError('SEC historical metadata shape')
            selected=[]
            for record in files:
                if not isinstance(record,dict):raise ValueError('SEC historical row shape')
                a,b=record.get('filingFrom',''),record.get('filingTo','')
                if not all(isinstance(x,str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}',x) for x in (a,b)):
                    continue
                if a<=end and b>=start:
                    selected.append({k:record[k] for k in ('name','filingFrom','filingTo','filingCount') if k in record})
            recent=filings.get('recent',{});dates=recent.get('filingDate',[])
            if not isinstance(dates,list):raise ValueError('SEC recent shape')
            located=[]
            for at,day in enumerate(dates):
                if isinstance(day,str) and start<=day<=end:
                    row={'sourceRow':at}
                    for key in ('accessionNumber','filingDate','reportDate','form','primaryDocument'):
                        values=recent.get(key,[])
                        if not isinstance(values,list) or len(values)!=len(dates):raise ValueError('SEC column alignment')
                        row[key]=values[at]
                    located.append(row)
            result.update(status='ISSUER_INDEX_LOCATOR_ONLY',cik=cik,symbol=symbol,
                          targetFilingPeriod=[start,end],listedHistoricalFiles=selected,
                          targetRecentFilings=located,issuerName=obj.get('name'))
            result['currentTickerConfirmed']=symbol in tickers
            if historical:
                result['status']='HISTORICAL_ISSUER_INDEX_LOCATOR_ONLY'
                result['historicalIssuerEvidence']=issuer_evidence
        else:
            result.update(status='JSON_SCHEMA_INVENTORY_ONLY',topLevelKeys=sorted(obj.keys()))
        return result
    parsed=Document();parsed.feed(decoded)
    text=' '.join(' '.join(parsed.text).split())
    Path('/work',str(index)+'-visible.txt').write_text(text)
    # The original body is never evaluated. A separate bounded source excerpt may
    # expose static schema text when the server rendered page is a thin shell.
    patterns={'terms':r'permission|licen[sc]|commercial|research|redistribut|automat|scrap|personal',
              'fields':r'non.split.adjusted|split.adjusted|recordDate|paymentDate|divCash|splitFactor|exchange|historical.price.eod|holidays.by.exchange',
              'coverage':r'1999|2000|2001|2006|historical|premium|subscription|API.key|token|coverage|early.close|extraordinary'}
    result.update(status='STATIC_TEXT_INVENTORY_NOT_USE_PERMISSION',visibleCharacters=len(text),
                  relatedLinks=list(dict.fromkeys(x for x in parsed.links if re.search(r'doc|terms|legal|licen|privacy|split|dividen|holiday|calendar',x,re.I)))[:45],
                  visibleEvidence={key:excerpts(text,pattern,8) for key,pattern in patterns.items()},
                  inertSourceFieldEvidence=excerpts(decoded,patterns['fields'],8))
    return result

def selftest():
    def row(raw,name='fixture'):
        return {'id':name,'url':'https://fixture.invalid/doc','bytes':len(raw),
                'sha256':hashlib.sha256(raw).hexdigest(),'httpStatus':200,'state':'raw_bytes_captured_unqualified'}
    body=json.dumps({'cik':1067839,'tickers':['QQQ'],'name':'SYNTHETIC',
                     'filings':{'files':[{'name':'CIK0001067839-submissions-001.json','filingFrom':'1998-01-01','filingTo':'2010-01-01'}],'recent':{}}}).encode()
    meta=row(body,'LQD-SEC-QQQ-SUBMISSIONS')
    assert len(inspect(meta,body,0)['listedHistoricalFiles'])==1
    for bad,metadata in [(body+b' ',meta),(body.replace(b'1067839',b'1067838'),None),
                         (body.replace(b'["QQQ"]',b'"QQQ"'),None)]:
        if metadata is None:metadata=row(bad,meta['id'] if b'1067838' in bad or b'"tickers"' in bad else 'fixture')
        try:inspect(metadata,bad,0)
        except ValueError:pass
        else:raise AssertionError('negative control')
    for malformed in (b'{"a":1,"a":2}',b'{"a":NaN}',b'{oops'):
        assert inspect(row(malformed),malformed,0)['status']=='INVALID_JSON_DOCUMENT'
    for binary in (b'\xff\xfe',b'\x00binary'):
        assert inspect(row(binary),binary,0)['status'].startswith('UNSUPPORTED_')
    html=b'<html><body>License research<script>notExecuted()</script></body></html>'
    assert inspect(row(html),html,99)['sourceTermsAccepted'] is False
    failed=dict(row(html),state='failed')
    assert inspect(failed,html,0)['status']=='FAILED_SOURCE_BYTES_ONLY'
    historical=json.loads(body);historical.update(tickers=[],name='INVESCO QQQ TRUST, SERIES 1')
    raw=json.dumps(historical).encode();meta=row(raw,'LQD-SEC-QQQ-SUBMISSIONS')
    evidence={'verified':True,'rawSha256':HISTORICAL_QQQ_SHA,'rawBytes':849313}
    assert inspect(meta,raw,0,evidence)['currentTickerConfirmed'] is False
    for wrong in (None,dict(evidence,rawSha256='0'*64)):
        try:inspect(meta,raw,0,wrong)
        except ValueError:pass
        else:raise AssertionError('missing historical anchor')
    historical['name']='UNRELATED ISSUER';raw=json.dumps(historical).encode()
    try:inspect(row(raw,'LQD-SEC-QQQ-SUBMISSIONS'),raw,0,evidence)
    except ValueError:pass
    else:raise AssertionError('wrong historical issuer')
    return 15

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--selftest',action='store_true');args=parser.parse_args()
    tests=selftest()
    if args.selftest:
        print(json.dumps({'synthetic':True,'controlsPassed':tests,'networkRequests':0}));return
    root=Path('/work/incoming');end=time.monotonic()+30
    while not (root/'READY').exists():
        if time.monotonic()>end:raise TimeoutError('input transfer')
        time.sleep(.05)
    issuer_evidence=None;prior=root/'prior-qqq-prospectus.raw'
    if prior.exists():
        anchor=prior.read_bytes()
        if len(anchor)!=849313 or hashlib.sha256(anchor).hexdigest()!=HISTORICAL_QQQ_SHA:
            raise ValueError('historical issuer anchor raw identity')
        issuer_evidence={'verified':True,'rawSha256':HISTORICAL_QQQ_SHA,'rawBytes':len(anchor)}
    capture=strict_json((root/'capture.json').read_bytes());documents=[]
    for index,item in enumerate(capture['requests']):
        path=root/(str(index)+'.raw')
        if not path.exists() and item.get('bytes')==0 and item.get('state')=='failed':raw=b''
        else:raw=path.read_bytes()
        documents.append(inspect(item,raw,index,issuer_evidence))
    result={'status':'DOCUMENT_EVIDENCE_INVENTORIED','networkRequests':0,'executedJS':False,
            'rawIdentitiesMatched':len(documents),'controlsPassed':tests,'documents':documents,
            'completeDataGateAccepted':False}
    Path('/work/readback.json').write_text(json.dumps(result,ensure_ascii=False,sort_keys=True,indent=2)+'\n')
    print(json.dumps({'rawIdentitiesMatched':len(documents),'documentStates':[x['status'] for x in documents],
                      'completeDataGateAccepted':False,'controlsPassed':tests}))

if __name__=='__main__':main()
