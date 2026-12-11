"""Decisive synthetic controls; only run inside offline research sandbox."""
import json,os,tempfile,copy,ssl,shutil
from pathlib import Path
import eodhd_free_capture as e
from tiingo_credential_boundary import sha,write_private

def main():
    assert os.environ.get('FAMS_RESEARCH_SANDBOX')
    os.environ['FAMS_RESEARCH_SANDBOX']='qqq-tiingo-fixture-v1';e.common.SecretFD=e.EodSecretFD
    root=Path(tempfile.mkdtemp(dir='/work'));token=b'synthetic.eodhd.test_123456';p=root/'key';write_private(p,token)
    def fd():return os.open(p,os.O_RDONLY)
    st=p.stat();binding={'fingerprint':sha(token),'identity':{'device':st.st_dev,'inode':st.st_ino,'mode':0o600,'nlink':1}}
    f=fd();sec=e.EodSecretFD(f)
    try:os.fstat(f)
    except OSError:pass
    else:raise AssertionError('fd not closed')
    r=e.fixed('F001');wire=b'GET /api/div/QQQ.US?from=2026-01-01&to=2026-11-11&fmt=json HTTP/1.1\r\nHost: eodhd.com\r\n\r\n'
    assert b'&api_token='+token+b' HTTP' in e.inject(wire,sec,r)
    for wrong in (wire.replace(b'eodhd.com',b'evil.com'),wire.replace(b'QQQ.US',b'AAPL.US'),wire.replace(b'fmt=json',b'fmt=json&api_token=bad')):
        try:e.inject(wrong,sec,r)
        except ValueError:pass
        else:raise AssertionError('bad wire allowed')
    sec.close();assert not sec._value
    assert e.fixed('F002')['symbol']=='SPY'
    try:e.fixed('F003')
    except ValueError:pass
    else:raise AssertionError('extra request')
    good=b'[{"date":"2026-03-20","value":0.5,"paymentDate":"2026-03-27"}]'
    assert e.summary(good)['rows']==1
    for b in (b'[]',b'{"error":"no access"}',b'not json',good.replace(b'2026-03-20',b'2014-03-20')):assert e.summary(b)['state']!='RECENT_ACTION_RESPONSE_UNQUALIFIED'
    for i,(status,body,ok) in enumerate([(200,good,True),(401,b'no',False),(403,b'no',False),(404,b'no',False),(429,b'limit',False),(200,token,False),(200,b'x'*1048577,False)]):
        class Fake:
            audit=[]
            def __call__(self,q):return status,{'content-length':str(len(body))},iter([body])
            def close(self):pass
        result=e.common.capture(fd(),r,str(root/f'case{i}'),lambda secret:Fake(),binding=binding,mode='fixture')
        assert (result['state']=='RAW_CAPTURED_UNQUALIFIED')==ok
        if status==429:assert result['httpStatus']==429
        if body==token:assert not (root/f'case{i}'/'response.partial.raw').exists()
        for f in (root/f'case{i}').iterdir():assert token not in f.read_bytes()
    # Invalid mode and writable descriptor must fail and close, without touching real data.
    p.chmod(0o644);f=fd()
    try:e.EodSecretFD(f)
    except ValueError:pass
    else:raise AssertionError('public key file accepted')
    try:os.fstat(f)
    except OSError:pass
    else:raise AssertionError('failure fd leak')
    extra_controls(root,token,binding,p,good)
    result={'status':'PASSED','controls':['exact two targets','TLS wire injection and hostile wire rejection','dot token and FD close/clear','action schema and out-of-window negatives','200/401/403/404/429','secret reflection omission','1MiB cap','unsafe credential file rejection']}
    Path('/work/eodhd-controls.json').write_text(json.dumps(result));print(json.dumps(result))
def extra_controls(root,token,binding,key,good):
    key.chmod(0o600)
    for bad in (b'2026-02-31',b'not-date'):
        assert e.summary(good.replace(b'2026-03-20',bad))['state']=='INVALID_ACTION_SCHEMA'
        assert e.summary(good.replace(b'2026-03-27',bad))['state']=='INVALID_ACTION_SCHEMA'
    for bad in (b'NaN',b'true',b'-1',b'Infinity'):
        assert e.summary(good.replace(b'0.5',bad))['state']=='INVALID_ACTION_SCHEMA'
    assert e.summary(good.replace(b'"2026-03-27"',b'null'))['missingPay']==1
    # Real EodTLS adapter with injected DNS/socket/TLS/HTTP, including pre-body rejection.
    for case in ('success','header','tls_failure'):
        class Sock:
            closed=False
            def version(self):return 'TLSv1.3'
            def settimeout(self,x):pass
            def connect(self,x):pass
            def sendall(self,b):
                assert b'&api_token='+token in b and b'Authorization:' not in b
            def close(self):self.closed=True
        class Context:
            check_hostname=True;verify_mode=ssl.CERT_REQUIRED
            def wrap_socket(self,s,server_hostname):
                assert server_hostname=='eodhd.com'
                if case=='tls_failure':raise ValueError('synthetic')
                return s
        class Response:
            status=200;closed=False;used=False
            def begin(self):pass
            def getheaders(self):return [('content-type','x'*161)] if case=='header' else [('content-length',str(len(good)))]
            def read(self,n):
                if self.used:return b''
                self.used=True;return good
            def close(self):self.closed=True
        sock=Sock();response=Response()
        resolver=lambda *a,**kw:[(e.socket.AF_INET,e.socket.SOCK_STREAM,6,'',('8.8.8.8',443))]
        r=e.fixed('F001')
        def factory(secret):return e.EodTLS(r,secret,resolver=resolver,make_socket=lambda *a:sock,context=Context(),response_factory=lambda s:response)
        out=e.common.capture(os.open(key,os.O_RDONLY),r,str(root/('transport-'+case)),factory,binding=binding,mode='fixture')
        assert (out['state']=='RAW_CAPTURED_UNQUALIFIED')==(case=='success')
        assert sock.closed and (case=='tls_failure' or response.closed)
    # Re-signed synthetic receipt mutations exercise real verify, not a mirror predicate.
    repo=root/'repo';work=root/'work';repo.mkdir();work.mkdir();doc=e.D
    for rel in e.SOURCES:
        target=repo/e.ALIASES.get(rel,rel);target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(Path('/repo',rel).read_bytes())
    (repo/e.P/'closure_capture.py').write_bytes(Path('/repo',e.P,'eodhd_free_capture.py').read_bytes())
    for rel in e.CONTRACTS|{doc+'314_EODHD_FREE_PROFILE_AND_LEDGER.json'}:
        f=repo/rel;f.parent.mkdir(parents=True,exist_ok=True);f.write_bytes(Path('/repo',rel).read_bytes())
    # Metadata only: no real token is read, mounted or transmitted.
    profile=json.loads((repo/doc/'314_EODHD_FREE_PROFILE_AND_LEDGER.json').read_bytes());profile.update(consumed=[],reserved={'id':'F001','jobId':'synthetic'})
    cred=json.loads((repo/doc/'EODHD_FREE_CREDENTIAL_BINDING.json').read_bytes())
    sources={n:sha((repo/e.ALIASES.get(n,n)).read_bytes()) for n in e.SOURCES};contracts={n:sha((repo/n).read_bytes()) for n in e.CONTRACTS}
    st=work.stat();receipt={'request':e.fixed('F001'),'sources':sources,'contracts':contracts,'runtimePaths':e.ALIASES.copy(),'nativeIdentity':{'device':st.st_dev,'inode':st.st_ino},'mode':'live','jobId':'synthetic','credentialBinding':{'fingerprint':cred['fingerprint']}}
    ready={'verdict':'ACCEPTED','scope':'EODHD_FREE_RECENT_ACTIONS_ONLY','sources':copy.deepcopy(sources),'contracts':copy.deepcopy(contracts)}
    def write(p,b):p.write_text(json.dumps(b))
    def run(l,rec,rd,batch='F001'):
        write(repo/doc/'314_EODHD_FREE_PROFILE_AND_LEDGER.json',l);rec=copy.deepcopy(rec)
        rec['registrySHA256']=rec['planSHA256']=sha((repo/doc/'314_EODHD_FREE_PROFILE_AND_LEDGER.json').read_bytes());write(work/'receipt.json',rec)
        write(work/'gate.json',{'jobId':rec['jobId'],'approved':True,'receiptSHA256':sha((work/'receipt.json').read_bytes())})
        rp=repo/doc/'315_EODHD_FREE_ENGINEERING_ACCEPTANCE.json'
        if rd is None:
            if rp.exists():rp.unlink()
        else:write(rp,rd)
        return e.verify(batch,work=str(work),repo=str(repo))
    os.environ['FAMS_QQQ_CLOSURE_SCOPE']='live';os.environ['FAMS_RESEARCH_SANDBOX']='qqq-tiingo-live-v1'
    run(profile,receipt,ready)
    count=0
    def deny(l,rec,rd):
        nonlocal count
        try:run(l,rec,rd)
        except (AssertionError,KeyError,FileNotFoundError):count+=1
        else:raise AssertionError('unsafe verify accepted')
    for field in ('sources','contracts','runtimePaths'):
        bad=copy.deepcopy(receipt);bad[field].pop(next(iter(bad[field])));deny(profile,bad,ready)
    bad=copy.deepcopy(receipt);bad['credentialBinding']['fingerprint']='0'*64;deny(profile,bad,ready)
    bad=copy.deepcopy(profile);bad['reserved']={'id':'F002','jobId':'synthetic'};deny(bad,receipt,ready)
    bad=copy.deepcopy(profile);bad['consumed']=[{'id':'F001','httpStatus':200,'applicationState':'RECENT_ACTION_RESPONSE_UNQUALIFIED'}];deny(bad,receipt,ready)
    bad=copy.deepcopy(profile);bad['halted429']=True;deny(bad,receipt,ready)
    deny(profile,receipt,None);bad=copy.deepcopy(ready);bad['scope']='other';deny(profile,receipt,bad)
    # Both binding and current profile/receipt re-signed, old accepted identity must reject.
    binding_path=repo/doc/'EODHD_FREE_CREDENTIAL_BINDING.json';original=binding_path.read_bytes();cb=copy.deepcopy(cred);cb['fingerprint']='1'*64;write(binding_path,cb)
    badl=copy.deepcopy(profile);newhash=sha(binding_path.read_bytes());badl['credentialBindingSHA256']=newhash
    badr=copy.deepcopy(receipt);badr['contracts'][doc+'EODHD_FREE_CREDENTIAL_BINDING.json']=newhash;badr['credentialBinding']['fingerprint']=cb['fingerprint'];deny(badl,badr,ready);binding_path.write_bytes(original)
    # Bad registry hash still rejected even when gate is re-signed.
    run(profile,receipt,ready);rr=json.loads((work/'receipt.json').read_bytes());rr['registrySHA256']='0'*64;write(work/'receipt.json',rr);write(work/'gate.json',{'jobId':'synthetic','approved':True,'receiptSHA256':sha((work/'receipt.json').read_bytes())})
    try:e.verify('F001',work=str(work),repo=str(repo))
    except AssertionError:count+=1
    else:raise AssertionError('registry mismatch accepted')
    l=copy.deepcopy(profile);l['reserved']['id']='F002';l['consumed']=[{'id':'F001','httpStatus':200,'applicationState':'RECENT_ACTION_RESPONSE_UNQUALIFIED'}];rr=copy.deepcopy(receipt);rr['request']=e.fixed('F002');run(l,rr,ready,'F002')
    l['consumed'][0]['httpStatus']=429
    try:run(l,rr,ready,'F002')
    except AssertionError:count+=1
    else:raise AssertionError('429 continuation accepted')
    Path('/work/eodhd-finding-controls.json').write_text(json.dumps({'E01NegativeCases':count,'E02TransportCases':3,'E03InvalidValuesRejected':True}))
    os.environ['FAMS_QQQ_CLOSURE_SCOPE']='fixture';os.environ['FAMS_RESEARCH_SANDBOX']='qqq-tiingo-fixture-v1'

if __name__=='__main__':main()
