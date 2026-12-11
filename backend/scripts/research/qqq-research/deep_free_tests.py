"""Small decisive controls for new authority and bounded, partitioned ZIP reader."""
import copy
import io
import json
import os
import hashlib
import zipfile
from pathlib import Path
import deep_free_authority as authority
from deep_free_authority import plan_path
REGISTRY=json.loads(Path('/repo/docs/audits/qqq-research/FREE_DEEP_PACKAGE_REGISTRY.json').read_text())
TARGETS={'D001':None,'D002':None}
def validate_plan(p,b):return authority.validate_plan(p,b,REGISTRY)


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
    # Test the actual acceptance exit predicate; injection never performs network.
    import sys
    import closure_capture
    sys.modules['public_capture_accepted']=closure_capture
    from deep_free_capture import result_code
    good_result={'state':'RAW_CAPTURED_UNQUALIFIED','httpStatus':200,'bodyBytes':2,
        'bodySHA256':hashlib.sha256(b'{}').hexdigest()}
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
    put(authority.REGISTRY,REGISTRY)
    plans={}
    proof=b'fixture public metadata only'
    for batch in TARGETS:
        p=json.loads((Path('/repo')/plan_path(batch)).read_text())
        p['proof']['sha256']=sha(proof+p['request']['url'].encode())
        put(plan_path(batch),p);plans[batch]=p
    def baseline(batch='D001',mode='live',rows=None):
        p=plans[batch];st=work.stat()
        r={'jobId':'qqq-deep-free-'+mode+'-'+batch+'-synthetic',
            'mode':mode,'batch':batch,'request':p['request'],
            'registrySHA256':sha((repo/authority.REGISTRY).read_bytes()),'planSHA256':sha((repo/plan_path(batch)).read_bytes()),'contracts':contracts,'sources':sources,
            'runtimePaths':authority.ALIASES,'credentialBinding':{'fingerprint':sha(authority.PUBLIC_FD)},
            'nativeIdentity':{'device':st.st_dev,'inode':st.st_ino}}
        rr=json.dumps(r).encode();(work/'receipt.json').write_bytes(rr)
        (work/'gate.json').write_text(json.dumps({'jobId':r['jobId'],'batch':batch,
            'approved':mode=='live','receiptSHA256':sha(rr)}))
        (work/'proof.raw').write_bytes(proof+p['request']['url'].encode())
        rows=[] if rows is None else rows
        ledger={'goalCreatedAt':1794663993,'owner':'root','halted429':False,
            'contractSHA256':contracts[authority.CONTRACTS[0]],'events':rows,
            'consumed':{'pypiMetadata':len(rows)},'activeRoute':'calendar','oldURLs':[],
            'authorizedPlans':{k:sha((repo/plan_path(k)).read_bytes()) for k in plans},
            'reserved':{'id':batch,'type':'PYPI_METADATA','jobId':r['jobId']}}
        put(authority.LEDGER,ledger)
        put(authority.READY,{'verdict':'ACCEPTED','scope':'FREE_DEEP_ENGINEERING_ONLY',
            'sources':sources,'contracts':contracts,
            'plans':{k:sha((repo/plan_path(k)).read_bytes()) for k in plans}})
        os.environ['FAMS_QQQ_CLOSURE_SCOPE']=mode
        os.environ['FAMS_RESEARCH_SANDBOX']='qqq-tiingo-'+mode+'-v1'
        return r
    def check(batch='D001'):return authority.verify(batch,str(work),str(repo))
    baseline();check();passed.append('live-metadata-positive-synthetic-only')
    baseline(mode='fixture');check();passed.append('fixture-metadata-positive')
    for key,rel,mutate in [
        ('fake-readiness',authority.READY,lambda d:d.update(verdict='PROPOSED')),
        ('wrong-ready-source',authority.READY,lambda d:d['sources'].update({authority.ENTRY:'0'*64})),
        ('reservation',authority.LEDGER,lambda d:d.update(reserved=None)),
        ('budget',authority.LEDGER,lambda d:d['consumed'].update(pypiMetadata=14)),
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
    row={'type':'PYPI_METADATA','id':'D001','url':plans['D001']['request']['url'],'bytes':1}
    baseline(rows=[row]);deny('verify-replay',check)
    baseline();d=json.loads((repo/authority.LEDGER).read_text());d['oldURLs']=[plans['D001']['request']['url']];put(authority.LEDGER,d);deny('old-exhausted-url',check)
    baseline();d=json.loads((repo/authority.LEDGER).read_text());d['authorizedPlans']={};put(authority.LEDGER,d);deny('unsigned-plan',check)
    baseline();d=json.loads((repo/authority.LEDGER).read_text());d['activeRoute']='issuer';put(authority.LEDGER,d);deny('wrong-route',check)
    # Wheel/issuer boundaries are tested before any actual package download.
    reg=copy.deepcopy(REGISTRY);reg['state']='LOCKED_READY_FOR_WHEELS'
    item={'version':'4.13.2','artifactURL':reg['root']['wheel']['url'],
        'artifactSHA256':reg['root']['wheel']['sha256'],'artifactBytes':reg['root']['wheel']['size'],
        'licenseReviewed':True,'runtimeDependencyApproved':True}
    reg['packages']['exchange_calendars']=item
    pp=copy.deepcopy(plans['D001']);pp['batch']='P001'
    pp['request']={'id':'P001','logicalId':'root-wheel','class':'WHEEL','method':'GET','attempt':1,
        'url':item['artifactURL'],'packageName':'exchange_calendars','version':'4.13.2',
        'expectedSHA256':item['artifactSHA256'],'expectedBytes':item['artifactBytes'],'maxBodyBytes':item['artifactBytes']}
    authority.validate_plan(pp,'P001',reg);passed.append('wheel-positive')
    for name,value in [('expectedSHA256','0'*64),('expectedBytes',True),('version','0'),('url','https://pypi.org/other.whl')]:
        bad=copy.deepcopy(pp);bad['request'][name]=value
        deny('wheel-'+name,lambda:authority.validate_plan(bad,'P001',reg))
    badreg=copy.deepcopy(reg);badreg['packages']['exchange_calendars']['licenseReviewed']=False
    deny('wheel-license',lambda:authority.validate_plan(pp,'P001',badreg))
    badreg=copy.deepcopy(reg);badreg['state']='PENDING'
    deny('wheel-unlocked',lambda:authority.validate_plan(pp,'P001',badreg))
    put(authority.REGISTRY,reg);plans['P001']=pp;put(plan_path('P001'),pp)
    # Bind the synthetic proof and then exercise the real wheel byte-budget branch.
    pp['proof']['sha256']=sha(proof+pp['request']['url'].encode());put(plan_path('P001'),pp)
    baseline('P001');ll=json.loads((repo/authority.LEDGER).read_text());ll['reserved']['type']='WHEEL';ll['consumed']={'wheelGET':0,'wheelBytes':0};put(authority.LEDGER,ll);check('P001');passed.append('verify-wheel-positive')
    ll['consumed']['wheelBytes']=201326592;put(authority.LEDGER,ll)
    deny('verify-wheel-byte-budget',lambda:check('P001'))
    Path('/work/component-controls.json').write_text(json.dumps({'passed':passed,'count':len(passed)},indent=2)+'\n')
    print(json.dumps({'controls':len(passed),'passed':True}))


if __name__=='__main__':main()
