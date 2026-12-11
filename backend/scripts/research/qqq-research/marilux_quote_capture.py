"""Fixed anonymous export-eligibility metadata POST; accepted transport and namespace reused."""
import argparse,json,os
from pathlib import Path
from closure_authority import SOURCES as OLD_SOURCES
try:
    from public_capture_accepted import PublicTransport
except ModuleNotFoundError:
    assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
    from closure_capture import PublicTransport
from tiingo_live_capture import capture
from tiingo_credential_boundary import sha,write_private,close_fd
D='docs/audits/qqq-research/';P='backend/scripts/research/qqq-research/'
SOURCES=OLD_SOURCES+[P+'marilux_quote_capture.py','scripts/research-qqq-marilux-quote-sandbox.sh']
ALIASES={P+'closure_capture.py':P+'public_capture_accepted.py'}
CONTRACTS={D+'368_MARILUX_PUBLIC_QUOTE_SCOPE.md'}
PUBLIC=b'FAMS_QQQ_MARILUX_QUOTE_NO_USER_KEY_20261116'
def fixed(batch):
    sym,start,end={'Q001':(['QQQ','SPY'],'2003-09-10','2015-12-31'),'Q002':(['QQQQ'],'2004-12-01','2011-03-22')}[batch]
    return {'id':batch,'provider':'Marilux-Public-Export-Quote','url':'https://marilux.dev/api/datasets/quote','method':'POST','bodyJSON':{'tickers':sym,'freq':'day','from':start,'to':end,'adj':'none','sess':'ext','tz':'et'},'maxBodyBytes':131072}

def post_wire(request,wire):
    assert request==fixed(request['id']) and isinstance(wire,bytes)
    expected=b'GET /api/datasets/quote HTTP/1.1\r\nHost: marilux.dev\r\nAccept: text/html,application/pdf,application/json,*/*\r\nAccept-Encoding: identity\r\nUser-Agent: fams-qqq-supplement-documents/1\r\nConnection: close\r\n\r\n'
    assert wire==expected
    assert b'Authorization:' not in wire and b'Cookie:' not in wire and b'Content-Length:' not in wire and b'Content-Type:' not in wire
    body=json.dumps(request['bodyJSON'],sort_keys=True,separators=(',',':')).encode('ascii')
    tail=b'Content-Type: application/json\r\nContent-Length: '+str(len(body)).encode()+b'\r\nx-relaynex-csrf: 1\r\nx-lang: en\r\nConnection: close\r\n\r\n'+body
    return b'POST '+wire[4:-len(b'Connection: close\r\n\r\n')]+tail

class QuoteTransport(PublicTransport):
    def __init__(self,request):
        import ssl
        class Secure:
            def __init__(self,inner):self.inner=inner;self.sent=False
            def __getattr__(self,name):return getattr(self.inner,name)
            def sendall(self,wire):
                assert not self.sent;self.sent=True;return self.inner.sendall(post_wire(request,wire))
        class Context:
            def __init__(self):self.inner=ssl.create_default_context()
            def __getattr__(self,name):return getattr(self.inner,name)
            def wrap_socket(self,*args,**kwargs):return Secure(self.inner.wrap_socket(*args,**kwargs))
        super().__init__(request,context=Context())

def quote_condition(raw):
    import datetime
    def pairs(xs):
        d={}
        for k,v in xs:
            assert k not in d;d[k]=v
        return d
    def bad_constant(value):raise ValueError('NONFINITE_QUOTE')
    q=json.loads(raw,object_pairs_hook=pairs,parse_constant=bad_constant);assert isinstance(q,dict) and isinstance(q.get('perTicker'),list)
    rows=[r for r in q['perTicker'] if isinstance(r,dict) and r.get('ticker')=='QQQ'];assert len(rows)==1
    r=rows[0];start=r.get('from');late=False
    if isinstance(start,str):late=datetime.datetime.strptime(start,'%Y-%m-%d').date()>datetime.date(2004,12,1)
    return r.get('oldHistory') is True or r.get('noData') is True or late

def verify_q002(l,read):
    previous=l['consumed'][0];prefix=D+'MARILUX_QUOTE_PROVENANCE/Q002/'
    raw=read(prefix+'parent.raw');assert len(raw)<=131072 and sha(raw)==previous['bodySHA256']
    prraw=read(prefix+'receipt.json');pcraw=read(prefix+'capture.json');pg=json.loads(read(prefix+'gate.json'))
    assert sha(prraw)==previous['receiptSHA256']==pg['receiptSHA256'] and sha(pcraw)==previous['captureSHA256']
    pr=json.loads(prraw);pc=json.loads(pcraw);rb=json.loads(read(prefix+'readback.json'))
    assert pr['batch']=='Q001' and pr['jobId']==previous['jobId'] and pr['mode']=='live'
    assert pg['jobId']==pr['jobId'] and pg['approved'] is True
    assert pr['request']==pc['request']==fixed('Q001')
    assert pc['state']=='RAW_CAPTURED_UNQUALIFIED' and pc['httpStatus']==200 and pc['evidenceMode']=='LIVE_OBSERVATION' and pc['bodySHA256']==sha(raw)
    assert rb['sourceSHA256']==sha(raw) and rb['Q002ConditionSatisfied'] is True and rb['readbackVerified'] is True
    assert quote_condition(raw) is True

def verify(batch,work='/work',repo='/repo'):
    root=Path(repo);w=Path(work);read=lambda p:(root/p).read_bytes()
    rec=json.loads((w/'receipt.json').read_bytes());raw=read(D+'369_MARILUX_PUBLIC_QUOTE_LEDGER.json');l=json.loads(raw);mode=rec['mode']
    assert l['owner']=='root' and l['stage']=='QQQ-DATA-C0-CODEX_MARILUX_QUOTE_FIX' and not l['halted429'] and l['USD']==0
    assert rec['registrySHA256']==rec['planSHA256']==sha(raw) and rec['request']==fixed(batch)==l['requests'][batch]
    assert set(rec['sources'])==set(SOURCES) and rec['runtimePaths']==ALIASES and set(rec['contracts'])==CONTRACTS
    for rel,h in rec['sources'].items():assert sha(read(ALIASES.get(rel,rel)))==h
    assert sha(read(P+'closure_capture.py'))==rec['sources'][P+'marilux_quote_capture.py']
    for rel,h in rec['contracts'].items():assert sha(read(rel))==h
    assert rec['contracts'][D+'368_MARILUX_PUBLIC_QUOTE_SCOPE.md']==l['contractSHA256']
    assert mode in ('fixture','live') and os.environ['FAMS_RESEARCH_SANDBOX']=='qqq-tiingo-'+mode+'-v1' and os.environ['FAMS_QQQ_CLOSURE_SCOPE']==mode
    st=w.stat();assert rec['nativeIdentity']=={'device':st.st_dev,'inode':st.st_ino} and rec['credentialBinding']['fingerprint']==sha(PUBLIC)
    assert json.loads((w/'gate.json').read_bytes())=={'jobId':rec['jobId'],'approved':mode=='live','receiptSHA256':sha((w/'receipt.json').read_bytes())}
    if mode=='live':
        ready=json.loads(read(D+'370_MARILUX_PUBLIC_QUOTE_ENGINEERING_ACCEPTANCE.json'))
        assert ready['verdict']=='ACCEPTED' and ready['scope']=='FIXED_MARILUX_ANONYMOUS_EXPORT_QUOTE_ONLY' and ready['sources']==rec['sources'] and ready['contracts']==rec['contracts']
        assert l['reserved']=={'id':batch,'jobId':rec['jobId']} and [e['id'] for e in l['consumed']]==['Q001','Q002'][:int(batch[-1])-1]
        assert not any(e.get('halted429') for e in l['consumed'])
        assert all(e.get('httpStatus')==200 and e.get('captureState')=='RAW_CAPTURED_UNQUALIFIED' for e in l['consumed'])
        if batch=='Q002':
            assert l['Q002ConditionSatisfied'] is True
            verify_q002(l,read)
    return rec

def main():
    p=argparse.ArgumentParser();p.add_argument('--batch',required=True);a=p.parse_args();rec=verify(a.batch);r=rec['request'];mode=rec['mode']
    write_private(Path('/work/.egress-consumed'),b'one fixed public export-eligibility POST\n')
    def factory(secret):
        if mode=='live':return QuoteTransport(r)
        class Fixture:
            def __call__(self,q):
                assert q==r
                return 200,{'content-length':'2'},iter([b'{}'])
            def close(self):pass
        return Fixture()
    x=capture(0,r,'/work/output',factory,binding=rec['credentialBinding'],mode=mode)
    result={'id':a.batch,'httpStatus':x.get('httpStatus'),'captureState':x['state'],'bodyBytes':x['bodyBytes'],'bodySHA256':x['bodySHA256'],'halted429':x.get('httpStatus')==429,'QQQ1Accepted':False}
    write_private(Path('/work/result.json'),json.dumps(result).encode())
    if mode=='fixture':
        assert not Path('/repo/backend/prisma').exists() and not Path('/home/administrator/.local/share/fams-research/credentials').exists()
        assert not Path('/proc/net/route').read_text().splitlines()[1:]
        try:os.fstat(0)
        except OSError:pass
        else:raise ValueError('FD_OPEN')
        for name in ('/work/receipt.json','/work/gate.json','/repo/'+P+'closure_capture.py','/work/snapshot/'+P+'closure_capture.py'):
            try:fd=os.open(name,os.O_WRONLY)
            except OSError:continue
            os.close(fd);raise ValueError('WRITABLE')
        write_private(Path('/work/boundary.json'),b'{"FD0Closed":true,"readonly":true,"secretHidden":true,"businessHidden":true,"routes":0}')
    print(json.dumps(result));return 0 if x['state']=='RAW_CAPTURED_UNQUALIFIED' else 3
if __name__=='__main__':
    try:code=main()
    except BaseException:close_fd(0);print('{"state":"FAILED","error":"MARILUX_QUOTE_REJECTED"}');code=2
    raise SystemExit(code)
