"""Small decisive controls for new authority and bounded, partitioned ZIP reader."""
import copy
import io
import json
import os
import hashlib
import zipfile
from pathlib import Path
import free_closure_authority as authority
from free_closure_authority import validate_plan, plan_path, TARGETS
from free_closure_readback import inspect_sample


def packed(text,name='qqq.csv'):
    b=io.BytesIO()
    with zipfile.ZipFile(b,'w',zipfile.ZIP_DEFLATED) as z:z.writestr(name,text)
    return b.getvalue()


def main():
    passed=[]
    def deny(name,fn):
        try:fn()
        except Exception:passed.append(name)
        else:raise AssertionError(name)
    for batch in TARGETS:
        plan=json.loads((Path('/repo')/plan_path(batch)).read_text());validate_plan(plan,batch);passed.append(batch+'-exact')
        for name,value in [('url','https://localhost/test'),('maxBodyBytes',True),('attempt',2),('symbol','AAPL')]:
            bad=copy.deepcopy(plan);bad['request'][name]=value
            deny(batch+'-'+name,lambda:validate_plan(bad,batch))
    good='20140102 00:00,10000,12000,9000,11000,10\n20160104 00:00,SECRET,NEVER,PARSE,LATER,PRICE\n'
    raw=packed(good);r=inspect_sample(raw,'QQQ');assert r['developmentRows']==1 and r['laterSealedRows']==1
    assert 'SECRET' not in json.dumps(r) and r['anchors2014'][0]['open']=='1'
    passed.append('future-values-not-parsed-or-reported')
    deny('wrong-blob',lambda:inspect_sample(raw,'QQQ','0'*40))
    deny('wrong-size',lambda:inspect_sample(raw,'QQQ',expected_bytes=len(raw)+1))
    deny('path-traversal',lambda:inspect_sample(packed(good,'../qqq.csv'),'QQQ'))
    deny('compressed-cap',lambda:inspect_sample(b'x'*131073,'QQQ'))
    deny('expanded-cap',lambda:inspect_sample(packed('x'*8388609),'QQQ'))
    deny('duplicate-day',lambda:inspect_sample(packed(good.splitlines()[0]+'\n'+good.splitlines()[0]+'\n'),'QQQ'))
    deny('bad-price',lambda:inspect_sample(packed('20140102 00:00,10000,8000,9000,11000,10\n'),'QQQ'))
    deny('negative-volume',lambda:inspect_sample(packed('20140102 00:00,10000,12000,9000,11000,-1\n'),'QQQ'))
    deny('NaN',lambda:inspect_sample(packed('20140102 00:00,NaN,12000,9000,11000,1\n'),'QQQ'))
    # Test the actual acceptance exit predicate; injection never performs network.
    import sys
    import closure_capture
    sys.modules['public_capture_accepted']=closure_capture
    from free_closure_capture import result_code
    good_result={'state':'RAW_CAPTURED_UNQUALIFIED','httpStatus':200,'bodyBytes':2,
        'bodySHA256':hashlib.sha256(b'[]').hexdigest()}
    assert result_code('fixture',good_result,False)==0
    for state in ('FAILED','BLOCKED_EXTERNAL'):
        assert result_code('fixture',{**good_result,'state':state},False)==3
    passed.append('fixture-failed-capture-nonzero')
    # Independent synthetic metadata tree: call the real verifier, without sockets.
    # These are explicit fixtures, never real readiness or market evidence.
    repo=Path('/work/policy-repo');work=Path('/work/policy-work');repo.mkdir();work.mkdir()
    def sha(b):return hashlib.sha256(b).hexdigest()
    def put(rel,value):
        p=repo/rel;p.parent.mkdir(parents=True,exist_ok=True)
        p.write_bytes(value if isinstance(value,bytes) else (json.dumps(value)+'\n').encode())
    sources={}
    for rel in authority.SOURCES:
        b=(Path('/repo')/rel).read_bytes();sources[rel]=sha(b);put(authority.ALIASES.get(rel,rel),b)
    put(authority.TARGET,(Path('/repo')/authority.ENTRY).read_bytes())
    contracts={rel:sha((Path('/repo')/rel).read_bytes()) for rel in authority.CONTRACTS}
    for rel in contracts:put(rel,(Path('/repo')/rel).read_bytes())
    plans={}
    proof=b'fixture public metadata only'
    for batch in TARGETS:
        p=json.loads((Path('/repo')/plan_path(batch)).read_text())
        p['proof']['sha256']=sha(proof+p['request']['url'].encode())
        put(plan_path(batch),p);plans[batch]=p
    def baseline(batch='F001',mode='live',rows=None):
        p=plans[batch];st=work.stat()
        r={'jobId':'qqq-free-closure-'+mode+'-'+batch+'-synthetic',
            'mode':mode,'batch':batch,'request':p['request'],
            'planSHA256':sha((repo/plan_path(batch)).read_bytes()),'contracts':contracts,'sources':sources,
            'runtimePaths':authority.ALIASES,'credentialBinding':{'fingerprint':sha(authority.PUBLIC_FD)},
            'nativeIdentity':{'device':st.st_dev,'inode':st.st_ino}}
        rr=json.dumps(r).encode();(work/'receipt.json').write_bytes(rr)
        (work/'gate.json').write_text(json.dumps({'jobId':r['jobId'],'batch':batch,
            'approved':mode=='live','receiptSHA256':sha(rr)}))
        (work/'proof.raw').write_bytes(proof+p['request']['url'].encode())
        rows=[] if rows is None else rows
        ledger={'goalCreatedAt':1794661976,'owner':'root','halted429':False,
            'contractSHA256':contracts[authority.CONTRACTS[0]],'events':rows,
            'consumed':{'marketGET':len(rows),'marketBytes':sum(e['bytes'] for e in rows)},
            'reserved':{'id':batch,'type':'marketGET','jobId':r['jobId']}}
        put(authority.LEDGER,ledger)
        put(authority.READY,{'verdict':'ACCEPTED','scope':'FREE_SAMPLE_ENGINEERING_ONLY',
            'sources':sources,'contracts':contracts,
            'plans':{k:sha((repo/plan_path(k)).read_bytes()) for k in plans}})
        os.environ['FAMS_QQQ_CLOSURE_SCOPE']=mode
        os.environ['FAMS_RESEARCH_SANDBOX']='qqq-tiingo-'+mode+'-v1'
        return r
    def check(batch='F001'):return authority.verify(batch,str(work),str(repo))
    baseline();check();passed.append('live-metadata-positive-synthetic-only')
    baseline(mode='fixture');check();passed.append('fixture-metadata-positive')
    for key,rel,mutate in [
        ('fake-readiness',authority.READY,lambda d:d.update(verdict='PROPOSED')),
        ('wrong-ready-source',authority.READY,lambda d:d['sources'].update({authority.ENTRY:'0'*64})),
        ('reservation',authority.LEDGER,lambda d:d.update(reserved=None)),
        ('budget',authority.LEDGER,lambda d:d['consumed'].update(marketGET=2)),
        ('halt429',authority.LEDGER,lambda d:d.update(halted429=True)),
        ('native',None,lambda d:d['nativeIdentity'].update(inode=0)),
        ('source',None,lambda d:d['sources'].update({authority.ENTRY:'0'*64})),
        ('contract',None,lambda d:d['contracts'].update({authority.CONTRACTS[0]:'0'*64})),
        ('plan',None,lambda d:d.update(planSHA256='0'*64))]:
        baseline()
        file=repo/rel if rel else work/'receipt.json'
        before=file.read_bytes();d=json.loads(before);mutate(d);file.write_text(json.dumps(d))
        # Re-sign gate for receipt attacks so the intended predicate is exercised.
        if rel is None:
            g=json.loads((work/'gate.json').read_text());g['receiptSHA256']=sha(file.read_bytes())
            (work/'gate.json').write_text(json.dumps(g))
        deny('verify-'+key,check);file.write_bytes(before)
    baseline();(repo/authority.READY).unlink();deny('verify-no-ready',check)
    baseline();(work/'proof.raw').write_bytes(b'changed');deny('verify-proof',check)
    baseline();g=json.loads((work/'gate.json').read_text());g['approved']=False
    (work/'gate.json').write_text(json.dumps(g));deny('verify-gate',check)
    row={'type':'marketGET','id':'F001','bytes':1,'httpStatus':200,'readbackAccepted':True}
    baseline(rows=[row]);deny('verify-replay-F001',check)
    baseline('F002',rows=[]);deny('verify-F002-no-first',lambda:check('F002'))
    baseline('F002',rows=[{**row,'readbackAccepted':False}]);deny('verify-F002-not-read-back',lambda:check('F002'))
    baseline('F002',rows=[row]);check('F002');passed.append('verify-F002-first-positive')
    Path('/work/component-controls.json').write_text(json.dumps({'passed':passed,'count':len(passed)},indent=2)+'\n')
    print(json.dumps({'controls':len(passed),'passed':True}))


if __name__=='__main__':main()
