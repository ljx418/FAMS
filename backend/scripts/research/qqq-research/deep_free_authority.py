"""Frozen provider-bound metadata/wheel/issuer plans; no generic network CLI."""
import os
import re
from pathlib import Path
from closure_authority import SOURCES as OLD_SOURCES, PUBLIC_FD, allowed_url
from tiingo_live_authority import read, loads, sha, require

DOC='docs/audits/qqq-research/'
PREFIX='backend/scripts/research/qqq-research/'
CONTRACTS=(DOC+'254_FREE_ROUTES_DEEP_VALIDATION_CONTRACT.md',DOC+'256_CALENDAR_DEPENDENCY_AND_PROFILE_FREEZE.md')
REGISTRY=DOC+'FREE_DEEP_PACKAGE_REGISTRY.json'
LEDGER=DOC+'255_FREE_DEEP_LEDGER.json'
READY=DOC+'257_FREE_DEEP_PROFILE_ACCEPTANCE.json'
ALIASES={PREFIX+'closure_capture.py':PREFIX+'public_capture_accepted.py'}
ENTRY=PREFIX+'deep_free_capture.py';TARGET=PREFIX+'closure_capture.py'
SOURCES=OLD_SOURCES+[PREFIX+n for n in ('deep_free_authority.py','deep_free_capture.py','deep_free_tests.py')]+['scripts/research-qqq-deep-free-sandbox.sh']
LIMITS={'PYPI_METADATA':('pypiMetadata',14,None,None),
        'WHEEL':('wheelGET',12,'wheelBytes',201326592),
        'OFFICIAL_DOCUMENT':('officialGET',10,'officialBytes',50331648)}


def plan_path(batch):
    require(isinstance(batch,str) and re.fullmatch('[DPE][0-9]{3}',batch),'BATCH')
    return DOC+'FREE_DEEP_BATCHES/'+batch+'/PLAN.json'


def validate_plan(plan,batch,registry):
    require(set(plan)=={'batch','owner','request','proof'} and plan['batch']==batch
        and plan['owner']=='root','PLAN')
    plan_path(batch);r=plan['request'];kind=r['class'];p=allowed_url(r['url'])
    require(kind in LIMITS and r['id']==batch and r['method']=='GET'
        and type(r['attempt']) is int and r['attempt']==1
        and type(r['maxBodyBytes']) is int,'REQUEST')
    keys={'id','logicalId','method','class','url','maxBodyBytes','attempt'}
    keys |= {'packageName','version'} if kind in ('PYPI_METADATA','WHEEL') else set()
    if kind=='WHEEL':keys |= {'expectedSHA256','expectedBytes'}
    require(set(r)==keys,'REQUEST_KEYS')
    if kind=='PYPI_METADATA':
        require(batch.startswith('D') and r['packageName'] in registry['pinnedMetadata']
            and r['version']==registry['pinnedMetadata'][r['packageName']]
            and r['url']==f"https://pypi.org/pypi/{r['packageName']}/{r['version']}/json"
            and r['maxBodyBytes']==2097152,'METADATA')
    elif kind=='WHEEL':
        item=registry['packages'].get(r['packageName'],{})
        require(batch.startswith('P') and registry['state']=='LOCKED_READY_FOR_WHEELS'
            and item.get('licenseReviewed') is True and item.get('runtimeDependencyApproved') is True
            and p.hostname=='files.pythonhosted.org' and p.path.endswith('.whl')
            and r['url']==item.get('artifactURL') and r['version']==item.get('version')
            and r['expectedSHA256']==item.get('artifactSHA256')
            and re.fullmatch('[0-9a-f]{64}',r['expectedSHA256'])
            and type(r['expectedBytes']) is int and r['expectedBytes']==item.get('artifactBytes')
            and 0<r['expectedBytes']<=r['maxBodyBytes']<=33554432,'WHEEL')
    else:
        require(batch.startswith('E') and p.hostname in ('www.sec.gov','sec.gov','data.sec.gov',
            'www.invesco.com','www.ssga.com','www.nyse.com','www.nasdaqtrader.com')
            and 0<r['maxBodyBytes']<=8388608,'DOCUMENT')
    require(set(plan['proof'])=={'nativeFile','sha256'}
        and re.fullmatch('[0-9a-f]{64}',plan['proof']['sha256']),'PROOF')
    return plan


def verify(batch,work='/work',repo='/repo'):
    receipt=loads(read(work,'receipt.json'));registry=loads(read(repo,REGISTRY))
    plan=validate_plan(loads(read(repo,plan_path(batch))),batch,registry)
    mode=receipt['mode'];r=plan['request']
    require(mode in ('fixture','live') and os.environ.get('FAMS_QQQ_CLOSURE_SCOPE')==mode
        and os.environ.get('FAMS_RESEARCH_SANDBOX')=='qqq-tiingo-'+mode+'-v1','NAMESPACE')
    require(receipt['batch']==batch and receipt['request']==r
        and receipt['planSHA256']==sha(read(repo,plan_path(batch)))
        and receipt['registrySHA256']==sha(read(repo,REGISTRY)),'RECEIPT')
    require(set(receipt['contracts'])==set(CONTRACTS)
        and all(sha(read(repo,p))==h for p,h in receipt['contracts'].items()),'CONTRACTS')
    require(set(receipt['sources'])==set(SOURCES) and receipt['runtimePaths']==ALIASES,'SOURCES')
    for p,h in receipt['sources'].items():require(sha(read(repo,ALIASES.get(p,p)))==h,'SOURCE_DRIFT')
    require(sha(read(repo,TARGET))==receipt['sources'][ENTRY],'ENTRY_ALIAS')
    require(receipt['credentialBinding']['fingerprint']==sha(PUBLIC_FD),'PUBLIC_ONLY')
    require(sha(read(work,'proof.raw'))==plan['proof']['sha256']
        and r['url'].encode() in read(work,'proof.raw'),'PROOF_BYTES')
    st=Path(work).stat();require(receipt['nativeIdentity']=={'device':st.st_dev,'inode':st.st_ino},'NATIVE')
    require(loads(read(work,'gate.json'))=={'jobId':receipt['jobId'],'batch':batch,
        'approved':mode=='live','receiptSHA256':sha(read(work,'receipt.json'))},'GATE')
    l=loads(read(repo,LEDGER))
    require(l['goalCreatedAt']==1794663993 and l['owner']=='root' and not l['halted429']
        and l['contractSHA256']==receipt['contracts'][CONTRACTS[0]],'LEDGER')
    if mode=='live':
        ready=loads(read(repo,READY))
        require(ready['verdict']=='ACCEPTED' and ready['scope']=='FREE_DEEP_ENGINEERING_ONLY'
            and ready['sources']==receipt['sources'] and ready['contracts']==receipt['contracts'],'READY')
        require(l['authorizedPlans'].get(batch)==receipt['planSHA256']
            and l['reserved']=={'id':batch,'type':r['class'],'jobId':receipt['jobId']},'AUTHORIZED_RESERVATION')
        prior=[e for e in l['events'] if e.get('type') in LIMITS]
        require(not any(e.get('id')==batch or e.get('url')==r['url'] for e in prior)
            and r['url'] not in l['oldURLs'],'REPLAY')
        key,maximum,bkey,bmax=LIMITS[r['class']]
        rows=[e for e in prior if e['type']==r['class']]
        require(l['consumed'].get(key,0)==len(rows)<maximum,'COUNT_BUDGET')
        if bkey:
            require(l['consumed'].get(bkey,0)==sum(e['bytes'] for e in rows)
                and l['consumed'].get(bkey,0)+r['maxBodyBytes']<=bmax,'BYTE_BUDGET')
        require(l['activeRoute']==('calendar' if r['class']!='OFFICIAL_DOCUMENT' else 'issuer'),'ROUTE')
    return receipt
