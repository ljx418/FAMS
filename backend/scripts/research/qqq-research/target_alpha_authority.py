"""Exact finite public Range plans; no generic network command or secret loading."""
import os
import re
from pathlib import Path
from urllib.parse import urlsplit
from closure_authority import SOURCES as OLD_SOURCES, PUBLIC_FD
from tiingo_live_authority import read, loads, sha, require

DOC='docs/audits/qqq-research/'
PREFIX='backend/scripts/research/qqq-research/'
CONTRACTS=(DOC+'273_TARGET_FREE_INPUTS_CONTRACT.md',DOC+'285_TARGET_ALPHA_PROFILE_FREEZE.json')
REGISTRY=DOC+'TARGET_ALPHA_REQUESTS.json'
LEDGER=DOC+'274_TARGET_FREE_LEDGER.json'
READY=DOC+'287_TARGET_ALPHA_ENGINEERING_ACCEPTANCE.json'
ALIASES={PREFIX+'closure_capture.py':PREFIX+'public_capture_accepted.py'}
ENTRY=PREFIX+'target_alpha_capture.py';TARGET=PREFIX+'closure_capture.py'
SOURCES=OLD_SOURCES+[PREFIX+n for n in ('target_alpha_authority.py','target_alpha_capture.py','target_alpha_tests.py')]+['scripts/research-qqq-target-alpha-sandbox.sh']
def plan_path(batch):
    require(isinstance(batch,str) and re.fullmatch('A00[1-4]',batch),'BATCH')
    return DOC+'TARGET_FREE_PLANS/'+batch+'/PLAN.json'

def validate_plan(plan,batch,registry):
    require(set(plan)=={'batch','owner','request','proof'} and plan['batch']==batch and plan['owner']=='root','PLAN')
    plan_path(batch);r=plan['request']
    require(set(r)=={'id','logicalId','method','class','url','function','symbol','maxBodyBytes','attempt'},'REQUEST_KEYS')
    fn,symbol={'A001':('DIVIDENDS','QQQ'),'A002':('DIVIDENDS','SPY'),'A003':('SPLITS','QQQ'),'A004':('SPLITS','SPY')}[batch]
    require(r==registry[batch] and r['id']==batch and r['logicalId']==fn+'_'+symbol and r['method']=='GET' and r['class']=='ALPHA'
        and r['function']==fn and r['symbol']==symbol and r['url']==f'https://www.alphavantage.co/query?function={fn}&symbol={symbol}&datatype=json'
        and type(r['maxBodyBytes']) is int and r['maxBodyBytes']==4194304 and type(r['attempt']) is int and r['attempt']==1,'EXACT_TARGET')
    require(set(plan['proof'])=={'nativeFile','sha256'} and re.fullmatch('[0-9a-f]{64}',plan['proof']['sha256']),'PROOF')
    return plan

def verify(batch,work='/work',repo='/repo'):
    receipt=loads(read(work,'receipt.json'));registry=loads(read(repo,REGISTRY))
    profile=loads(read(repo,CONTRACTS[1]))
    require(sha(read(repo,REGISTRY))==profile['requestManifestSHA256']
        and sha(read(repo,DOC+'TARGET_ALPHA_CREDENTIAL_BINDING.json'))==profile['credentialBindingSHA256'],'FROZEN_OWNER_BINDING')
    plan=validate_plan(loads(read(repo,plan_path(batch))),batch,registry)
    mode=receipt['mode'];r=plan['request']
    require(mode in ('fixture','live') and os.environ.get('FAMS_QQQ_CLOSURE_SCOPE')==mode
        and os.environ.get('FAMS_RESEARCH_SANDBOX')=='qqq-tiingo-'+mode+'-v1','NAMESPACE')
    require(receipt['batch']==batch and receipt['request']==r and receipt['planSHA256']==sha(read(repo,plan_path(batch)))
        and receipt['registrySHA256']==sha(read(repo,REGISTRY)),'RECEIPT')
    require(set(receipt['contracts'])==set(CONTRACTS) and all(sha(read(repo,p))==h for p,h in receipt['contracts'].items()),'CONTRACTS')
    require(set(receipt['sources'])==set(SOURCES) and receipt['runtimePaths']==ALIASES,'SOURCES')
    for p,h in receipt['sources'].items():require(sha(read(repo,ALIASES.get(p,p)))==h,'SOURCE_DRIFT')
    require(sha(read(repo,TARGET))==receipt['sources'][ENTRY],'ENTRY_ALIAS')
    binding=loads(read(repo,DOC+'TARGET_ALPHA_CREDENTIAL_BINDING.json'))
    fingerprint=binding['fingerprint'] if mode=='live' else sha(b'synthetic_alpha_fixture_token_1234')
    require(binding['credentialRef']=='qqq-alpha-owner-20261114a' and receipt['credentialBinding']['fingerprint']==fingerprint,'OWNER_ALPHA_KEY')
    require(sha(read(work,'proof.raw'))==plan['proof']['sha256'] and r['url'].encode() in read(work,'proof.raw'),'PROOF_BYTES')
    st=Path(work).stat();require(receipt['nativeIdentity']=={'device':st.st_dev,'inode':st.st_ino},'NATIVE')
    require(loads(read(work,'gate.json'))=={'jobId':receipt['jobId'],'batch':batch,'approved':mode=='live','receiptSHA256':sha(read(work,'receipt.json'))},'GATE')
    l=loads(read(repo,LEDGER));require(l['goalCreatedAt']==1794668875 and l['owner']=='root' and not l['halted429']
        and l['contractSHA256']==receipt['contracts'][CONTRACTS[0]],'LEDGER')
    b=l['budgets'];require(b['alphaInitialGET']==4 and b['alphaBytes']==16777216 and b['alphaSingleBytes']==4194304,'BUDGET_IDENTITY')
    if mode=='live':
        ready=loads(read(repo,READY));require(ready['verdict']=='ACCEPTED' and ready['scope']=='TARGET_ALPHA_ENGINEERING_ONLY'
            and ready['sources']==receipt['sources'] and ready['contracts']==receipt['contracts'],'READY')
        require(l['authorizedPlans'].get(batch)==receipt['planSHA256'] and l['reserved']=={'id':batch,'type':'ALPHA','jobId':receipt['jobId']},'AUTHORIZED_RESERVATION')
        rows=[e for e in l['events'] if e.get('type')=='ALPHA']
        require(not any(e['id']==batch or e['url']==r['url'] for e in rows) and r['url'] not in l['oldURLs'],'REPLAY')
        require(l['consumed'].get('alphaInitialGET',0)==len(rows)<4 and l['consumed'].get('alphaBytes',0)==sum(e['bodyBytes'] for e in rows)
            and l['consumed'].get('alphaBytes',0)+r['maxBodyBytes']<=16777216,'ALPHA_BUDGET')
        require(not any(e.get('terminalFamilyStop') for e in rows),'FAMILY_STOP')
        require([e['id'] for e in rows]==['A001','A002','A003','A004'][:len(rows)] and batch==f'A{len(rows)+1:03d}','SERIAL_ORDER')
    return receipt
