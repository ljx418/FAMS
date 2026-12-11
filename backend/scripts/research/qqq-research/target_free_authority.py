"""Exact finite public Range plans; no generic network command or secret loading."""
import os
import re
from pathlib import Path
from urllib.parse import urlsplit
from closure_authority import SOURCES as OLD_SOURCES, PUBLIC_FD
from tiingo_live_authority import read, loads, sha, require

DOC='docs/audits/qqq-research/'
PREFIX='backend/scripts/research/qqq-research/'
CONTRACTS=(DOC+'273_TARGET_FREE_INPUTS_CONTRACT.md',DOC+'276_TARGET_RANGE_PROFILE_FREEZE.json')
REGISTRY=DOC+'275_TARGET_SOURCE_DISCOVERY.json'
LEDGER=DOC+'274_TARGET_FREE_LEDGER.json'
READY=DOC+'277_TARGET_RANGE_ENGINEERING_ACCEPTANCE.json'
ALIASES={PREFIX+'closure_capture.py':PREFIX+'public_capture_accepted.py'}
ENTRY=PREFIX+'target_free_capture.py';TARGET=PREFIX+'closure_capture.py'
SOURCES=OLD_SOURCES+[PREFIX+n for n in ('target_free_authority.py','target_free_capture.py','target_free_tests.py')]+['scripts/research-qqq-target-free-sandbox.sh']
INITIAL='https://github.com/Johnbrick123/sp500-data/releases/download/snapshot-2026-11/prices.parquet'
SIZE=235854103

def plan_path(batch):
    require(isinstance(batch,str) and re.fullmatch('R[0-9]{3}',batch),'BATCH')
    return DOC+'TARGET_FREE_PLANS/'+batch+'/PLAN.json'

def validate_plan(plan,batch,registry,tail=None):
    require(set(plan)=={'batch','owner','request','proof'} and plan['batch']==batch and plan['owner']=='root','PLAN')
    plan_path(batch);r=plan['request']
    require(set(r)=={'id','logicalId','method','class','url','start','end','total','maxBodyBytes','attempt','etag','purpose'},'REQUEST_KEYS')
    require(r['id']==batch and r['method']=='GET' and r['class']=='RANGE' and type(r['attempt']) is int and r['attempt']==1,'REQUEST')
    require(registry['assetId']==704040118 and registry['releaseId']==432227916 and registry['size']==SIZE
        and registry['providerDigest']=='sha256:7b58eeafc855a502469fc5090eb703f76516172deebe13d51609fd6eb2c5f3f5','ASSET')
    p=urlsplit(r['url'])
    require(p.scheme=='https' and p.hostname in ('github.com','release-assets.githubusercontent.com')
        and p.port in (None,443) and p.username is None and p.password is None and not p.fragment
        and not any(ord(x)<33 or ord(x)>126 for x in r['url']),'URL')
    if p.hostname=='github.com':require(r['url']==INITIAL,'INITIAL_URL')
    else:require(p.path.startswith('/github-production-release-asset/') and len(p.path)>40,'ASSET_PATH')
    require(all(type(r[k]) is int for k in ('start','end','total','maxBodyBytes'))
        and r['total']==SIZE and 0<=r['start']<=r['end']<SIZE
        and r['end']-r['start']+1==r['maxBodyBytes']<=2097152,'RANGE')
    require(r['purpose'] in ('FOOTER_TAIL','FOOTER_METADATA'),'PURPOSE')
    if r['purpose']=='FOOTER_TAIL':require(r['start']==SIZE-8 and r['end']==SIZE-1,'TAIL')
    else:
        require(isinstance(tail,dict) and tail.get('state')=='ACCEPTED_TAIL_FACT','TAIL_REQUIRED')
        raw=bytes.fromhex(tail['rawHex']);length=int.from_bytes(raw[:4],'little')
        require(len(raw)==8 and raw[4:]==b'PAR1' and 0<length<=2097152 and sha(raw)==tail['bodySHA256'],'TAIL_BYTES')
        require(r['start']==SIZE-8-length and r['end']==SIZE-9 and r['maxBodyBytes']==length
            and r['etag']==tail['etag'] and r['etag'] is not None and r['url']==tail['url'],'FOOTER_BOUNDARY')
    require(r['etag'] is None or (isinstance(r['etag'],str) and re.fullmatch(r'"[^"\r\n]{1,200}"',r['etag'])),'ETAG')
    require(set(plan['proof'])=={'nativeFile','sha256'} and re.fullmatch('[0-9a-f]{64}',plan['proof']['sha256']),'PROOF')
    return plan

def verify(batch,work='/work',repo='/repo'):
    receipt=loads(read(work,'receipt.json'));registry=loads(read(repo,REGISTRY))
    require(receipt['registrySHA256']==loads(read(repo,CONTRACTS[1]))['registrySHA256'],'FROZEN_ASSET_METADATA')
    plan=loads(read(repo,plan_path(batch)))
    tail=loads(read(repo,DOC+'TARGET_FREE_TAIL_RECEIPT.json')) if plan['request']['purpose']=='FOOTER_METADATA' else None
    validate_plan(plan,batch,registry,tail)
    mode=receipt['mode'];r=plan['request']
    require(mode in ('fixture','live') and os.environ.get('FAMS_QQQ_CLOSURE_SCOPE')==mode
        and os.environ.get('FAMS_RESEARCH_SANDBOX')=='qqq-tiingo-'+mode+'-v1','NAMESPACE')
    require(receipt['batch']==batch and receipt['request']==r and receipt['planSHA256']==sha(read(repo,plan_path(batch)))
        and receipt['registrySHA256']==sha(read(repo,REGISTRY)),'RECEIPT')
    require(set(receipt['contracts'])==set(CONTRACTS) and all(sha(read(repo,p))==h for p,h in receipt['contracts'].items()),'CONTRACTS')
    require(set(receipt['sources'])==set(SOURCES) and receipt['runtimePaths']==ALIASES,'SOURCES')
    for p,h in receipt['sources'].items():require(sha(read(repo,ALIASES.get(p,p)))==h,'SOURCE_DRIFT')
    require(sha(read(repo,TARGET))==receipt['sources'][ENTRY],'ENTRY_ALIAS')
    require(receipt['credentialBinding']['fingerprint']==sha(PUBLIC_FD),'PUBLIC_ONLY')
    require(sha(read(work,'proof.raw'))==plan['proof']['sha256'] and r['url'].encode() in read(work,'proof.raw'),'PROOF_BYTES')
    st=Path(work).stat();require(receipt['nativeIdentity']=={'device':st.st_dev,'inode':st.st_ino},'NATIVE')
    require(loads(read(work,'gate.json'))=={'jobId':receipt['jobId'],'batch':batch,'approved':mode=='live','receiptSHA256':sha(read(work,'receipt.json'))},'GATE')
    l=loads(read(repo,LEDGER));require(l['goalCreatedAt']==1794668875 and l['owner']=='root' and not l['halted429']
        and l['contractSHA256']==receipt['contracts'][CONTRACTS[0]],'LEDGER')
    b=l['budgets'];require(b['rangeWireAttempts']==12 and b['rangeBytes']==8388608 and b['rangeSingleBytes']==2097152
        and b['rangeGitHubInitial']==1 and b['rangeRedirectResponses']==2 and b['perExactURLRangeAttempts']==1,'BUDGET_IDENTITY')
    if mode=='live':
        ready=loads(read(repo,READY));require(ready['verdict']=='ACCEPTED' and ready['scope']=='TARGET_RANGE_ENGINEERING_ONLY'
            and ready['sources']==receipt['sources'] and ready['contracts']==receipt['contracts'],'READY')
        require(l['authorizedPlans'].get(batch)==receipt['planSHA256'] and l['reserved']=={'id':batch,'type':'RANGE','jobId':receipt['jobId']},'AUTHORIZED_RESERVATION')
        rows=[e for e in l['events'] if e.get('type')=='RANGE']
        require(not any(e['id']==batch or (e['url'],e['start'],e['end'])==(r['url'],r['start'],r['end']) for e in rows)
            and r['url'] not in l['oldURLs'],'REPLAY')
        require(l['consumed'].get('rangeWireAttempts',0)==len(rows)<12
            and l['consumed'].get('rangeBytes',0)==sum(e['bodyBytes'] for e in rows)
            and l['consumed'].get('rangeBytes',0)+r['maxBodyBytes']<=8388608,'RANGE_BUDGET')
        require(not any(e.get('terminalFamilyStop') for e in rows),'FAMILY_STOP')
        require(sum(e.get('httpStatus') in (301,302,303,307,308) for e in rows)<=2,'REDIRECT_BUDGET')
        if urlsplit(r['url']).hostname=='github.com':require(not any(urlsplit(e['url']).hostname=='github.com' for e in rows),'INITIAL_BUDGET')
        elif r['purpose']=='FOOTER_TAIL':
            require(bool(rows) and rows[-1].get('headers',{}).get('location')==r['url']
                and rows[-1].get('httpStatus') in (301,302,303,307,308),'OBSERVED_LOCATION')
        if tail is not None:
            require(l.get('acceptedTailSHA256')==sha(read(repo,DOC+'TARGET_FREE_TAIL_RECEIPT.json')),'TAIL_ACCEPTANCE')
            require(any(e['id']==tail['requestId'] and e['url']==tail['url'] and e.get('state')=='RANGE_CAPTURED_UNQUALIFIED'
                and e.get('bodySHA256')==tail['bodySHA256'] and e.get('headers',{}).get('etag')==tail['etag']
                and e['start']==SIZE-8 and e['end']==SIZE-1 for e in rows),'TAIL_LIVE_EVIDENCE')
    return receipt
