"""Public Marilux page and provenance-bound referenced scripts only; accepted transport and namespace reused."""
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
SOURCES=OLD_SOURCES+[P+'marilux_entry_capture.py','scripts/research-qqq-marilux-entry-sandbox.sh']
ALIASES={P+'closure_capture.py':P+'public_capture_accepted.py'}
CONTRACTS={D+'365_MARILUX_ANONYMOUS_ENTRY_VERIFICATION_CONTRACT.md'}
PUBLIC=b'FAMS_QQQ_MARILUX_PUBLIC_NO_USER_KEY_20261116'
def allowed_url(url):
    from urllib.parse import urlsplit
    import re
    u=urlsplit(url)
    assert u.scheme=='https' and u.netloc=='marilux.dev' and not u.query and not u.fragment
    assert re.fullmatch(r'/[A-Za-z0-9_./-]+',u.path) and '..' not in u.path.split('/')
    assert u.path=='/en/data' or u.path.endswith(('.js','.mjs'))
    return url

def observed_scripts(raw,parent_url):
    from html.parser import HTMLParser
    from urllib.parse import urljoin
    import re
    refs=[]
    def js_strings(text):
        return re.findall(r"[\"']([^\"'\n]+\.(?:js|mjs))[\"']",text)
    class Parser(HTMLParser):
        def __init__(self):super().__init__();self.inscript=False;self.base_href=None
        def handle_starttag(self,tag,attrs):
            d=dict(attrs)
            if tag=='base' and self.base_href is None and 'href' in d:self.base_href=d['href'] or ''
            if tag=='script':
                self.inscript=True
                if d.get('src'):refs.append(d['src'])
            if tag=='link' and d.get('rel')=='modulepreload' and d.get('href'):refs.append(d['href'])
        def handle_endtag(self,tag):
            if tag=='script':self.inscript=False
        def handle_data(self,text):
            if self.inscript:refs.extend(js_strings(text))
    text=raw.decode('utf-8')
    base=parent_url
    if parent_url=='https://marilux.dev/en/data':
        parser=Parser();parser.feed(text)
        if parser.base_href is not None:base=urljoin(parent_url,parser.base_href)
    else:refs.extend(js_strings(text))
    urls=set()
    for ref in refs:
        try:urls.add(allowed_url(urljoin(base,ref)))
        except (AssertionError,ValueError):pass
    return urls

def fixed(batch,ledger=None,read=None):
    assert batch in ('D001','D002','D003')
    if batch=='D001':return {'id':'D001','provider':'Marilux-Public-Entry','url':'https://marilux.dev/en/data','maxBodyBytes':1048576}
    assert ledger is not None and read is not None
    r=ledger['requests'][batch];assert set(r)=={'id','provider','url','maxBodyBytes'}
    assert r['id']==batch and r['provider']=='Marilux-Public-Entry' and r['maxBodyBytes']==1048576
    assert allowed_url(r['url'])!='https://marilux.dev/en/data'
    assert r['url'] not in {ledger['requests'][e['id']]['url'] for e in ledger['consumed']}
    o=ledger['observations'][batch];previous=next(e for e in ledger['consumed'] if e['id']==o['parentId'])
    assert o['parentId'] in ('D001','D002') and int(o['parentId'][1:])<int(batch[1:])
    assert previous['bodySHA256']==o['parentSHA256'] and previous['httpStatus']==200 and previous['captureState']=='RAW_CAPTURED_UNQUALIFIED'
    assert ledger['requests'][o['parentId']]['url']==o['parentURL']
    prefix=D+'MARILUX_ENTRY_PROVENANCE/'+batch+'/'
    raw=read(prefix+'parent.raw');assert len(raw)<=1048576 and sha(raw)==o['parentSHA256']
    prraw=read(prefix+'receipt.json');pcraw=read(prefix+'capture.json');pg=json.loads(read(prefix+'gate.json'))
    assert sha(prraw)==previous['receiptSHA256']==pg['receiptSHA256'] and sha(pcraw)==previous['captureSHA256']
    pr=json.loads(prraw);pc=json.loads(pcraw)
    assert pr['batch']==o['parentId'] and pr['jobId']==previous['jobId'] and pr['mode']=='live'
    assert pg['jobId']==pr['jobId'] and pg['approved'] is True
    assert pr['request']==pc['request']==ledger['requests'][o['parentId']]
    assert pc['bodySHA256']==sha(raw) and pc['state']=='RAW_CAPTURED_UNQUALIFIED' and pc['httpStatus']==200 and pc['evidenceMode']=='LIVE_OBSERVATION'
    assert o['parentURL']==pr['request']['url']
    if o['parentId']=='D001':assert pr['request']==fixed('D001')
    assert r['url'] in observed_scripts(raw,o['parentURL'])
    return r

def verify(batch,work='/work',repo='/repo'):
    root=Path(repo);w=Path(work);read=lambda p:(root/p).read_bytes()
    rec=json.loads((w/'receipt.json').read_bytes());raw=read(D+'366_MARILUX_ENTRY_REQUEST_LEDGER.json');l=json.loads(raw);mode=rec['mode']
    assert l['owner']=='root' and l['stage']=='QQQ-DATA-C0-CODEX_MARILUX_ENTRY_FIX' and not l['halted429'] and l['USD']==0
    assert rec['registrySHA256']==rec['planSHA256']==sha(raw) and rec['request']==fixed(batch,l,read)==l['requests'][batch]
    assert set(rec['sources'])==set(SOURCES) and rec['runtimePaths']==ALIASES and set(rec['contracts'])==CONTRACTS
    for rel,h in rec['sources'].items():assert sha(read(ALIASES.get(rel,rel)))==h
    assert sha(read(P+'closure_capture.py'))==rec['sources'][P+'marilux_entry_capture.py']
    for rel,h in rec['contracts'].items():assert sha(read(rel))==h
    assert rec['contracts'][D+'365_MARILUX_ANONYMOUS_ENTRY_VERIFICATION_CONTRACT.md']==l['contractSHA256']
    assert mode in ('fixture','live') and os.environ['FAMS_RESEARCH_SANDBOX']=='qqq-tiingo-'+mode+'-v1' and os.environ['FAMS_QQQ_CLOSURE_SCOPE']==mode
    st=w.stat();assert rec['nativeIdentity']=={'device':st.st_dev,'inode':st.st_ino} and rec['credentialBinding']['fingerprint']==sha(PUBLIC)
    assert json.loads((w/'gate.json').read_bytes())=={'jobId':rec['jobId'],'approved':mode=='live','receiptSHA256':sha((w/'receipt.json').read_bytes())}
    if mode=='live':
        ready=json.loads(read(D+'367_MARILUX_ENTRY_ENGINEERING_ACCEPTANCE.json'))
        assert ready['verdict']=='ACCEPTED' and ready['scope']=='MARILUX_PUBLIC_ENTRY_OBSERVATION_ONLY' and ready['sources']==rec['sources'] and ready['contracts']==rec['contracts']
        assert l['reserved']=={'id':batch,'jobId':rec['jobId']} and [e['id'] for e in l['consumed']]==['D001','D002','D003'][:int(batch[-1])-1]
        assert not any(e.get('halted429') for e in l['consumed'])
        assert all(e.get('httpStatus')==200 and e.get('captureState')=='RAW_CAPTURED_UNQUALIFIED' for e in l['consumed'])
    return rec

def main():
    p=argparse.ArgumentParser();p.add_argument('--batch',required=True);a=p.parse_args();rec=verify(a.batch);r=rec['request'];mode=rec['mode']
    write_private(Path('/work/.egress-consumed'),b'one public entry-document request\n')
    def factory(secret):
        if mode=='live':return PublicTransport(r)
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
    except BaseException:close_fd(0);print('{"state":"FAILED","error":"MARILUX_ENTRY_REJECTED"}');code=2
    raise SystemExit(code)
