"""Two immutable public sample requests. No credentials or generic URL entry."""
import json
import os
import re
from pathlib import Path
from tiingo_live_authority import read, loads, sha, require
from closure_authority import SOURCES as OLD_SOURCES, PUBLIC_FD

DOC = 'docs/audits/qqq-research/'
PREFIX = 'backend/scripts/research/qqq-research/'
COMMIT = '82d26047e95a89b53c9cbe02b67efaa3c4455ed9'
TARGETS = {'F001': ('QQQ', 68984, 'e97f60ac30e5653a54bfc69d4202d1fefa1c33f4'),
           'F002': ('SPY', 103363, 'c2f70b13f8ea360b6ad11711cefedfedfc511a2a')}
SOURCES = OLD_SOURCES + [PREFIX+n for n in ('free_closure_authority.py',
    'free_closure_capture.py', 'free_closure_tests.py', 'free_closure_readback.py')] + ['scripts/research-qqq-free-closure-sandbox.sh']
ALIASES = {PREFIX+'closure_capture.py': PREFIX+'public_capture_accepted.py'}
ENTRY = PREFIX+'free_closure_capture.py'
TARGET = PREFIX+'closure_capture.py'
CONTRACTS = (DOC+'245_FINITE_FREE_SOURCE_CLOSURE_CONTRACT.md', DOC+'247_FREE_SAMPLE_RIGHTS_AND_PROFILE_SCOPE.md')
LEDGER = DOC+'246_FINITE_FREE_SOURCE_LEDGER.json'
READY = DOC+'248_FREE_SAMPLE_ENGINEERING_ACCEPTANCE.json'


def plan_path(batch):
    require(batch in TARGETS, 'BATCH')
    return DOC+'FREE_CLOSURE_BATCHES/'+batch+'/PLAN.json'


def validate_plan(plan, batch):
    symbol, size, blob = TARGETS[batch]
    r = {'id':batch, 'logicalId':symbol, 'symbol':symbol, 'role':'public_sample_prices',
         'method':'GET', 'class':'PUBLIC_SAMPLE',
         'url':f'https://raw.githubusercontent.com/QuantConnect/Lean/{COMMIT}/Data/equity/usa/daily/{symbol.lower()}.zip',
         'maxBodyBytes':131072, 'expectedBytes':size, 'expectedGitBlob':blob, 'attempt':1}
    require(set(plan) == {'batch','owner','profile','maximumGET','retry','redirect','request','proof'}
        and plan['batch']==batch and plan['owner']=='root' and plan['profile']=='FINITE_FREE_SAMPLE'
        and type(plan['maximumGET']) is int and plan['maximumGET']==1
        and type(plan['retry']) is int and plan['retry']==0
        and type(plan['redirect']) is int and plan['redirect']==0
        and plan['request']==r, 'EXACT_PLAN')
    require(all(type(plan['request'][k]) is int for k in ('maxBodyBytes','expectedBytes','attempt')), 'INTEGER_LIMITS')
    require(set(plan['proof'])=={'nativeFile','sha256'} and isinstance(plan['proof']['sha256'], str)
            and re.fullmatch('[a-f0-9]{64}',plan['proof']['sha256']), 'PROOF')
    return plan


def verify(batch, work='/work', repo='/repo'):
    receipt=loads(read(work,'receipt.json'))
    plan=validate_plan(loads(read(repo,plan_path(batch))),batch)
    mode=receipt['mode']
    require(mode in ('fixture','live') and os.environ.get('FAMS_QQQ_CLOSURE_SCOPE')==mode
        and os.environ.get('FAMS_RESEARCH_SANDBOX')=='qqq-tiingo-'+mode+'-v1','NAMESPACE')
    require(receipt['request']==plan['request'] and receipt['batch']==batch
        and receipt['planSHA256']==sha(read(repo,plan_path(batch))), 'RECEIPT')
    require(set(receipt['contracts'])==set(CONTRACTS)
        and all(sha(read(repo,p))==h for p,h in receipt['contracts'].items()), 'CONTRACTS')
    require(set(receipt['sources'])==set(SOURCES) and receipt['runtimePaths']==ALIASES,'SOURCES')
    for rel,digest in receipt['sources'].items():
        require(sha(read(repo,ALIASES.get(rel,rel)))==digest,'SOURCE_DRIFT')
    require(sha(read(repo,TARGET))==receipt['sources'][ENTRY], 'ENTRY_ALIAS')
    require(receipt['credentialBinding']['fingerprint']==sha(PUBLIC_FD), 'NO_CREDENTIAL')
    require(sha(read(work,'proof.raw'))==plan['proof']['sha256']
        and plan['request']['url'].encode() in read(work,'proof.raw'), 'PROOF_BYTES')
    st=Path(work).stat()
    require(receipt['nativeIdentity']=={'device':st.st_dev,'inode':st.st_ino},'JOB_IDENTITY')
    require(loads(read(work,'gate.json'))=={'jobId':receipt['jobId'],'batch':batch,
        'approved':mode=='live','receiptSHA256':sha(read(work,'receipt.json'))},'GATE')
    ledger=loads(read(repo,LEDGER))
    require(ledger['goalCreatedAt']==1794661976 and ledger['owner']=='root' and not ledger['halted429']
        and ledger['contractSHA256']==receipt['contracts'][CONTRACTS[0]],'LEDGER')
    if mode=='live':
        ready=loads(read(repo,READY))
        require(ready['verdict']=='ACCEPTED' and ready['scope']=='FREE_SAMPLE_ENGINEERING_ONLY'
            and ready['sources']==receipt['sources'] and ready['contracts']==receipt['contracts']
            and ready['plans'][batch]==receipt['planSHA256'], 'READY')
        rows=[e for e in ledger['events'] if e.get('type')=='marketGET']
        require(ledger['consumed']['marketGET']==len(rows)<2
            and ledger['consumed']['marketBytes']==sum(e['bytes'] for e in rows)
            and ledger['consumed']['marketBytes']+131072<=262144
            and not any(e['id']==batch for e in rows)
            and ledger['reserved']=={'id':batch,'type':'marketGET','jobId':receipt['jobId']},'RESERVATION')
        if batch=='F002':
            prior=[e for e in rows if e['id']=='F001']
            require(len(prior)==1 and prior[0].get('readbackAccepted') is True
                    and prior[0].get('httpStatus')!=429,'FIRST_READBACK')
    return receipt
