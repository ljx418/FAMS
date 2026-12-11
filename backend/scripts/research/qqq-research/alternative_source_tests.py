"""Decisive offline controls for research candidate boundaries."""
import copy,json,os,tempfile
from pathlib import Path
import alternative_source_model as m
import alternative_source_capture as c

def denied(fn):
    try:fn()
    except (m.Rejected,ValueError,AssertionError,KeyError,FileNotFoundError):return
    raise AssertionError('negative control accepted')
def fixture(symbol='QQQ'):
    return ('<h1>'+symbol+' dividends</h1><table><tr><th>Ex-date</th><th>Cash amount</th><th>Record date</th><th>Pay date</th></tr><tr><td>2014-01-02</td><td>$0.500</td><td>2014-01-03</td><td>2014-01-06</td></tr></table>').encode()
def main():
    assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
    root=Path(tempfile.mkdtemp(dir='/work'));raw=fixture();r=c.fixed('N001');a=m.parse(raw,r['provider'],r['symbol'],r['url'])
    assert len(a['rows'])==1 and a['rows'][0]['amountDecimals']==3
    for b in [raw.replace(b'2014-01-02',b'2014-02-31'),raw.replace(b'$0.500',b'$NaN'),raw.replace(b'$0.500',b'$-1'),raw.replace(b'QQQ dividends',b'SPY dividends'),b'<html>Forbidden</html>',raw.replace(b'</table>',raw[raw.index(b'<tr><td>'):raw.index(b'</table>')]+b'</table>'),raw.replace(b'2014-01-06',b'2013-12-01')]:denied(lambda b=b:m.parse(b,'ChartExchange','QQQ',r['url']))
    denied(lambda:m.parse(raw,'ChartExchange','QQQ','https://evil.example'))
    for b in (raw.replace(b'</table>',b'<tr><td>2014-02-03</table>'),raw.replace(b'<table>',b'<h2>SPY dividends</h2><table>'),raw.replace(b'$0.500',b'0.500 EUR'),raw.replace(b'$0.500',b'$0.500 USD not a real amount')):
        denied(lambda b=b:m.parse(b,'ChartExchange','QQQ',r['url']))
    # Digrin missing record header is represented as missing, not manufactured.
    d=fixture('SPY').replace(b'$0.500',b'0.500 USD ( -3.2% )').replace(b'<th>Record date</th>',b'<th>Adjusted Price</th>').replace(b'2014-01-03',b'999999')
    x=m.parse(d,'Digrin','SPY',c.fixed('N002')['url']);assert x['rows'][0]['recordDate'] is None
    alpha={'symbol':'QQQ','data':[{'ex_dividend_date':'2014-01-02','amount':'0.50001','payment_date':'None'},{'ex_dividend_date':'2014-02-03','amount':'1','payment_date':'None'}]}
    compared=m.compare(a,alpha);assert compared['missingExDates']==['2014-02-03'] and compared['mappedRows'][0]['amountDelta']=='-0.00001'
    extra=copy.deepcopy(a);extra['rows'].append({**a['rows'][0],'exDate':'2014-03-03','recordDate':'2014-03-04','paymentDate':'2014-03-07'});assert m.compare(extra,alpha)['extraExDates']==['2014-03-03']
    out=root/'sealed';h=m.seal(out,[a]);assert m.read_sealed(out,h)==[a]
    denied(lambda:m.read_sealed(out,'0'*64));p=out/'QQQ.json';original=p.read_bytes();p.write_bytes(original+b' ');denied(lambda:m.read_sealed(out,h));p.write_bytes(original)
    p.unlink();p.symlink_to(root/'missing');denied(lambda:m.read_sealed(out,h));p.unlink();p.write_bytes(original)
    bad=copy.deepcopy(a);bad['qualification']['selectionQualified']=True;denied(lambda:m.seal(root/'bad',[bad]))
    for field,value in [('provider','Other'),('sourceURL','https://evil.example'),('window',['2026-01-01','2026-12-31'])]:
        malformed=copy.deepcopy(a);malformed[field]=value;denied(lambda malformed=malformed:m.seal(root/('bad-'+field),[malformed]))
    malformed=copy.deepcopy(a);malformed['rows'][0]['exDate']='not-date';denied(lambda:m.compare(malformed,alpha))
    malformed=copy.deepcopy(a);malformed['qualification']['rights']='ACCEPTED';denied(lambda:m.seal(root/'bad-rights',[malformed]))
    malformed=copy.deepcopy(a);malformed['rows'][0]['provenance']['rawSHA256']='0'*64;denied(lambda:m.seal(root/'bad-provenance',[malformed]))
    malformed=copy.deepcopy(a);malformed['rows'].append(copy.deepcopy(malformed['rows'][0]));denied(lambda:m.compare(malformed,alpha))
    # Re-signed bad schema must also fail the reader.
    malformed=copy.deepcopy(a);malformed['window']=['2026-01-01','2026-12-31'];b=m.canonical(malformed);(out/'QQQ.json').write_bytes(b);manifest={'schema':'qqq.alternative-action-seal.v1','artifacts':{'QQQ.json':{'bytes':len(b),'sha256':m.sha(b)}},'selectionQualified':False};mb=m.canonical(manifest);(out/'manifest.json').write_bytes(mb);denied(lambda:m.read_sealed(out,m.sha(mb)))
    # Complete offline audit includes missing events, split identity and no auto-promotion.
    import base64
    def enc(x):
        b=m.canonical(x);return {'base64':base64.b64encode(b).decode(),'sha256':m.sha(b)}
    payload={'alpha':{'A001':enc(alpha),'A002':enc({'symbol':'SPY','data':[{'ex_dividend_date':'2014-01-02','amount':'0.500','payment_date':'None'}]}),'A003':enc({'symbol':'QQQ','data':[{'effective_date':'2000-03-20','split_factor':'2.0000'}]}),'A004':enc({'symbol':'SPY','data':[]})},'sources':{}}
    for key,body in [('N001',raw),('N002',d)]:
        payload['sources'][key]={'base64':base64.b64encode(body).decode(),'url':c.fixed(key)['url'],'result':{'applicationState':'ACTION_CANDIDATE_PARSED','bodySHA256':m.sha(body),'httpStatus':200,'captureState':'RAW_CAPTURED_UNQUALIFIED'}}
    report=m.audit_bundle(payload,root/'audit');assert report['totalKnownEventChecks']==4 and report['dividendChecks']==3 and report['selection']['qualifiedPrimarySource'] is None
    badpayload=copy.deepcopy(payload);badpayload['alpha']['A003']['sha256']='0'*64;denied(lambda:m.audit_bundle(badpayload,root/'bad-audit'))
    # Real verifier with self-consistent gates and hostile, re-signed metadata.
    repo=root/'repo';work=root/'work';repo.mkdir();work.mkdir()
    for rel in c.SOURCES:
        p=repo/c.ALIASES.get(rel,rel);p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(Path('/repo',rel).read_bytes())
    (repo/c.P/'closure_capture.py').write_bytes(Path('/repo',c.P,'alternative_source_capture.py').read_bytes())
    for rel in c.CONTRACTS|{c.D+'329_ALT_FULL_REQUEST_LEDGER.json'}:
        p=repo/rel;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(Path('/repo',rel).read_bytes())
    ledger=json.loads((repo/c.D/'329_ALT_FULL_REQUEST_LEDGER.json').read_bytes());ledger.update(consumed=[],reserved={'id':'N001','jobId':'synthetic'})
    st=work.stat();rec={'request':r,'sources':{n:m.sha((repo/c.ALIASES.get(n,n)).read_bytes()) for n in c.SOURCES},'contracts':{n:m.sha((repo/n).read_bytes()) for n in c.CONTRACTS},'runtimePaths':c.ALIASES.copy(),'mode':'live','jobId':'synthetic','nativeIdentity':{'device':st.st_dev,'inode':st.st_ino},'credentialBinding':{'fingerprint':m.sha(c.PUBLIC)}}
    ready={'verdict':'ACCEPTED','scope':'TWO_PUBLIC_ACTION_DOCUMENTS_CANDIDATE_ONLY','sources':copy.deepcopy(rec['sources']),'contracts':copy.deepcopy(rec['contracts'])}
    def write(p,d):p.write_text(json.dumps(d))
    def run(l,receipt,rd,batch='N001',bad_registry=False):
        write(repo/c.D/'329_ALT_FULL_REQUEST_LEDGER.json',l);receipt=copy.deepcopy(receipt);receipt['planSHA256']=receipt['registrySHA256']=m.sha((repo/c.D/'329_ALT_FULL_REQUEST_LEDGER.json').read_bytes())
        if bad_registry:receipt['registrySHA256']='0'*64
        write(work/'receipt.json',receipt);write(work/'gate.json',{'jobId':receipt['jobId'],'approved':True,'receiptSHA256':m.sha((work/'receipt.json').read_bytes())})
        p=repo/c.D/'330_ALT_FULL_ENGINEERING_ACCEPTANCE.json'
        if rd is None:
            if p.exists():p.unlink()
        else:write(p,rd)
        return c.verify(batch,str(work),str(repo))
    os.environ['FAMS_RESEARCH_SANDBOX']='qqq-tiingo-live-v1';os.environ['FAMS_QQQ_CLOSURE_SCOPE']='live';run(ledger,rec,ready)
    for field in ('sources','contracts','runtimePaths'):
        bad=copy.deepcopy(rec);bad[field].pop(next(iter(bad[field])));denied(lambda bad=bad:run(ledger,bad,ready))
    denied(lambda:run(ledger,rec,None));denied(lambda:run(ledger,rec,ready,bad_registry=True))
    bad=copy.deepcopy(rec);bad['request']['url']='https://example.com';denied(lambda:run(ledger,bad,ready))
    denied(lambda:c.fixed('N003'))
    badl=copy.deepcopy(ledger);badl['halted429']=True;denied(lambda:run(badl,rec,ready))
    badl=copy.deepcopy(ledger);badl['consumed']=[{'id':'N001','halted429':False}];denied(lambda:run(badl,rec,ready))
    badl['reserved']['id']='N002';rec2=copy.deepcopy(rec);rec2['request']=c.fixed('N002');run(badl,rec2,ready,'N002')
    badl['consumed'][0]['halted429']=True;denied(lambda:run(badl,rec2,ready,'N002'))
    print(json.dumps({'state':'PASSED','controls':['HTML/schema/identity/date/amount/duplicate failures','missing and extra events; Decimal precision mismatch','sealed reader hash/symlink/formal qualification denial','real verifier exact identities, gate, registry, replay and 429','independent second provider permitted only after accounted first attempt'],'networkGET':0}))
if __name__=='__main__':main()
