"""Decisive offline controls for the new envelope and ZIP boundary."""
import base64,hashlib,io,json,zipfile
from github_blob_model import decode,inspect_zip,Rejected
from github_blob_capture import fixed

def archive(name='qqq.csv',text='20140102 00:00,1000000,1010000,990000,1005000,123\n'):
    b=io.BytesIO()
    with zipfile.ZipFile(b,'w',zipfile.ZIP_DEFLATED) as z:z.writestr(name,text)
    return b.getvalue()
def envelope(b):
    h=hashlib.sha1(b'blob '+str(len(b)).encode()+b'\0'+b).hexdigest();r={'expectedGitBlob':h,'expectedBytes':len(b)}
    return json.dumps({'sha':h,'size':len(b),'encoding':'base64','content':base64.b64encode(b).decode()}).encode(),r

def main():
    b=archive();raw,r=envelope(b);assert decode(raw,r)==b
    a=inspect_zip(b,'QQQ');assert a['developmentRows']==1 and a['rows'][0]['open']=='100' and not a['QQQ1Accepted']
    rejected=[]
    def bad(name,fn):
        try:fn()
        except (ValueError,zipfile.BadZipFile):rejected.append(name)
        else:raise AssertionError(name)
    bad('wrong_id',lambda:decode(raw,{**r,'expectedGitBlob':'0'*40}))
    j=json.loads(raw);j['content']='A'+j['content'][1:];bad('corrupt_blob',lambda:decode(json.dumps(j).encode(),r))
    bad('duplicate_json',lambda:decode(b'{"sha":"a","sha":"a"}',r))
    bad('zip_path',lambda:inspect_zip(archive('../qqq.csv'),'QQQ'))
    bad('wrong_symbol',lambda:inspect_zip(b,'SPY'))
    bad('bad_ohlc',lambda:inspect_zip(archive(text='20140102 00:00,100,90,80,100,1\n'),'QQQ'))
    bad('date_duplicate',lambda:inspect_zip(archive(text='20140102 00:00,100,110,90,100,1\n'*2),'QQQ'))
    opaque=inspect_zip(archive(text='20160104 00:00,NOT_PARSED\n'),'QQQ');assert opaque['opaqueLaterRows']==1 and not opaque['rows']
    assert fixed('B001')['url'].startswith('https://api.github.com/repos/QuantConnect/Lean/git/blobs/')
    try:fixed('B003')
    except KeyError:rejected.append('request_id')
    else:raise AssertionError('arbitrary request')
    import copy,os,tempfile
    import github_blob_capture as c
    from pathlib import Path
    root=Path(tempfile.mkdtemp(dir='/work'));r=c.fixed('B001')
    digest=lambda b:hashlib.sha256(b).hexdigest()
    def denied(fn):
        try:fn()
        except (ValueError,AssertionError,KeyError,FileNotFoundError):return
        raise AssertionError('hostile receipt accepted')
    repo=root/'repo';work=root/'work';repo.mkdir();work.mkdir()
    for rel in c.SOURCES:
        p=repo/c.ALIASES.get(rel,rel);p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(Path('/repo',rel).read_bytes())
    (repo/c.P/'closure_capture.py').write_bytes(Path('/repo',c.P,'github_blob_capture.py').read_bytes())
    for rel in c.CONTRACTS|{c.D+'346_GITHUB_BLOB_DELIVERY_LEDGER.json'}:
        p=repo/rel;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(Path('/repo',rel).read_bytes())
    ledger=json.loads((repo/c.D/'346_GITHUB_BLOB_DELIVERY_LEDGER.json').read_bytes());ledger.update(consumed=[],reserved={'id':'B001','jobId':'synthetic'})
    st=work.stat();rec={'request':r,'sources':{n:digest((repo/c.ALIASES.get(n,n)).read_bytes()) for n in c.SOURCES},'contracts':{n:digest((repo/n).read_bytes()) for n in c.CONTRACTS},'runtimePaths':c.ALIASES.copy(),'mode':'live','jobId':'synthetic','nativeIdentity':{'device':st.st_dev,'inode':st.st_ino},'credentialBinding':{'fingerprint':digest(c.PUBLIC)}}
    ready={'verdict':'ACCEPTED','scope':'FIXED_GITHUB_BLOB_DELIVERY_ONLY','sources':copy.deepcopy(rec['sources']),'contracts':copy.deepcopy(rec['contracts'])}
    def write(p,d):p.write_text(json.dumps(d))
    def run(l,receipt,rd,batch='B001',bad_registry=False):
        write(repo/c.D/'346_GITHUB_BLOB_DELIVERY_LEDGER.json',l);receipt=copy.deepcopy(receipt);receipt['planSHA256']=receipt['registrySHA256']=digest((repo/c.D/'346_GITHUB_BLOB_DELIVERY_LEDGER.json').read_bytes())
        if bad_registry:receipt['registrySHA256']='0'*64
        write(work/'receipt.json',receipt);write(work/'gate.json',{'jobId':receipt['jobId'],'approved':True,'receiptSHA256':digest((work/'receipt.json').read_bytes())})
        p=repo/c.D/'347_GITHUB_BLOB_ENGINEERING_ACCEPTANCE.json'
        if rd is None:
            if p.exists():p.unlink()
        else:write(p,rd)
        return c.verify(batch,str(work),str(repo))
    os.environ['FAMS_RESEARCH_SANDBOX']='qqq-tiingo-live-v1';os.environ['FAMS_QQQ_CLOSURE_SCOPE']='live';run(ledger,rec,ready)
    for field in ('sources','contracts','runtimePaths'):
        bad=copy.deepcopy(rec);bad[field].pop(next(iter(bad[field])));denied(lambda bad=bad:run(ledger,bad,ready))
    denied(lambda:run(ledger,rec,None));denied(lambda:run(ledger,rec,ready,bad_registry=True))
    bad=copy.deepcopy(rec);bad['request']['url']='https://example.com';denied(lambda:run(ledger,bad,ready))
    denied(lambda:c.fixed('B003'))
    badl=copy.deepcopy(ledger);badl['halted429']=True;denied(lambda:run(badl,rec,ready))
    badl=copy.deepcopy(ledger);badl['consumed']=[{'id':'B001','halted429':False,'blobIdentityVerified':True,'readbackVerified':True}];denied(lambda:run(badl,rec,ready))
    badl['reserved']['id']='B002';rec2=copy.deepcopy(rec);rec2['request']=c.fixed('B002');run(badl,rec2,ready,'B002')
    badl['consumed'][0]['readbackVerified']=False;denied(lambda:run(badl,rec2,ready,'B002'))
    badl['consumed'][0]['readbackVerified']=True
    badl['consumed'][0]['halted429']=True;denied(lambda:run(badl,rec2,ready,'B002'))
    report={'passed':True,'realVerifierPositiveAndResignedNegativeControls':True,'negativeControls':rejected,'futurePriceNotParsed':True}
    open('/work/component-controls.json','x').write(json.dumps(report));print(json.dumps(report))
if __name__=='__main__':main()
