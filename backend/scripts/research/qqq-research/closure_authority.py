"""183/186 fixed public-evidence scopes. No network, token lookup or application imports."""
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import time
from urllib.parse import urlsplit, parse_qsl, unquote
from tiingo_live_authority import read, loads, sha, require

DOC='docs/audits/qqq-research/'
PREFIX='backend/scripts/research/qqq-research/'
PINS={
    DOC+'183_ONE_TIME_EVIDENCE_CLOSURE_MANIFEST.json':'a37bd5e6246bd6986e10949bef94b545a5e3166764e76ab70773a1ef042e5f7c',
    DOC+'186_ONE_TIME_EVIDENCE_USER_AUTHORIZATION_RECEIPT.json':'6928230414a61833570e74763a8667888331e705c2b965110c0f2047dc798516',
    DOC+'198_HF_README_PATH_CODEX_FIX_CONTRACT.md':'abcbcafa0065d0c558301d7b7a99c31d72e020b5863eeb6c040ca987cc3c03b0',
    DOC+'189_CLOSURE_CAMPAIGN_EXECUTION_CONTRACT.md':'7291fc24080854e1de7b0d48d8d7ff435bf19e821c2286d06b05a365cd7dfe61',
}
PUBLIC_FD=b'FAMS_QQQ_PUBLIC_NO_CREDENTIAL_20261114'
SOURCES=[PREFIX+n for n in ('closure_authority.py','closure_capture.py',
    'tiingo_live_capture.py','tiingo_live_authority.py','tiingo_credential_boundary.py',
    'supplement_doc_capture.py','supplement_doc_authority.py','tls_transport.py',
    'source_capture.py','chart_source.py')]+['scripts/research-qqq-closure-sandbox.sh']
ROOTS=('tiingo.com','invesco.com','ssga.com','sec.gov','nyse.com','nasdaq.com',
       'nasdaqtrader.com','finance.sina.com.cn','akshare.akfamily.xyz',
       'finance.yahoo.com','help.yahoo.com','policies.yahoo.com')
EXTRA_HOSTS={'data.sec.gov','api.github.com','raw.githubusercontent.com','github.com',
             'pypi.org','files.pythonhosted.org','huggingface.co','datasets-server.huggingface.co'}
PROHIBITED=re.compile(r'(?:^|/)(?:login|signin|account|accounts|checkout|subscribe|subscription|payment|orders|broker|auth)(?:/|$)',re.I)

def verify_inputs(repo):
    for rel,digest in PINS.items():require(sha(read(repo,rel))==digest,'AUTHORIZATION_DRIFT')
    auth=loads(read(repo,DOC+'186_ONE_TIME_EVIDENCE_USER_AUTHORIZATION_RECEIPT.json'))
    require(auth['status']=='USER_AUTHORIZED_HASH_PINNED_EVIDENCE_CLOSURE_CAMPAIGN'
            and auth['owner']=='root' and auth['spendingUSD']==0,'AUTHORIZATION')
    return loads(read(repo,DOC+'183_ONE_TIME_EVIDENCE_CLOSURE_MANIFEST.json'))

def allowed_url(url):
    require(isinstance(url,str) and url.isascii() and len(url)<=4000
            and not any(ord(c)<33 for c in url) and '\\' not in url,'URL_FORMAT')
    p=urlsplit(url)
    require(p.scheme=='https' and p.hostname and p.hostname==p.netloc
            and not p.username and not p.password and not p.fragment,'URL_AUTH_PORT_FRAGMENT')
    host=p.hostname
    require(host in EXTRA_HOSTS or any(host==r or host=='www.'+r for r in ROOTS)
            or host in ('app.tiingo.com','status.tiingo.com'),'HOST_NOT_APPROVED')
    path=unquote(p.path)
    require('%' not in path and '\\' not in path and not any(x in ('.','..') for x in path.split('/'))
            and not PROHIBITED.search(path),'PATH')
    query=parse_qsl(p.query,keep_blank_values=True)
    require(len({k for k,v in query})==len(query),'DUPLICATE_QUERY')
    require(not any(re.search('token|auth|password|api.?key|credential|signature|cookie|session',k,re.I)
                    for k,v in query),'CREDENTIAL_QUERY')
    require(host!='api.tiingo.com' and not (host=='app.tiingo.com' and path!='/tos/'),'PUBLIC_ONLY')
    require(not re.search(r'/(?:hisdata|reinstatement)/|/v[0-9]+/finance/chart/',path,re.I),'NOT_PUBLIC_DOCUMENT')
    if host in ('sec.gov','www.sec.gov') and path.startswith('/Archives/edgar/data/'):
        require(re.match(r'/Archives/edgar/data/(?:1067839|884394)/',path),'ISSUER_CIK')
    if host=='data.sec.gov':
        require(re.fullmatch(r'/submissions/CIK(?:0001067839|0000884394)(?:-submissions-[0-9]+)?\.json',path),'ISSUER_INDEX')
    if host in ('api.github.com','raw.githubusercontent.com','github.com'):
        roots=('/gerrymanoim/exchange_calendars','/repos/gerrymanoim/exchange_calendars',
               '/akfamily/akshare','/repos/akfamily/akshare')
        require(any(path==root or path.startswith(root+'/') for root in roots),'REPOSITORY_SCOPE')
    if host in ('huggingface.co','datasets-server.huggingface.co'):
        require(path=='/api/datasets/defeatbeta/yahoo-finance-data'
                or re.fullmatch(r'/datasets/defeatbeta/yahoo-finance-data/(?:raw|blob)/[^/]+/(?:README\.md|LICENSE)',path),'HF_METADATA_SCOPE')
    return p

def paths(batch):
    require(isinstance(batch,str) and re.fullmatch(r'C[0-9]{3}',batch),'BATCH')
    return DOC+'CLOSURE_BATCHES/'+batch+'/PLAN.json'

def plan_for(repo,batch):
    manifest=verify_inputs(repo)
    plan=loads(read(repo,paths(batch)))
    require(plan['batch']==batch and plan['owner']=='root' and plan['profile']=='PUBLIC'
            and plan['maximumGET']==1 and plan['retry']==0 and plan['redirect']==0,'PLAN')
    r=plan['request'];p=allowed_url(r['url'])
    require(re.fullmatch(r'[A-Za-z0-9._-]{1,100}',r['id']) and r['logicalId']
            and r['method']=='GET' and r['class'] in ('DOC','PACKAGE'),'REQUEST_CLASS')
    limit=8388608 if r['class']=='DOC' else 33554432
    if r['url']=='https://www.nyse.com/publicdocs/nyse/regulation/nyse/NYSE_Rules.pdf':limit=33554432
    require(type(r['maxBodyBytes']) is int and 0<r['maxBodyBytes']<=limit,'BODY_LIMIT')
    require(r['purpose'] in ('provider_terms','provider_schema','issuer_actions','calendar',
                            'calendar_metadata','dependency_artifact','provider_metadata'),'PURPOSE')
    require(type(r['attempt']) is int and 1<=r['attempt']<=3,'ATTEMPT')
    require(type(r.get('redirectHop',0)) is int and 0<=r.get('redirectHop',0)<=1,'REDIRECT_LIMIT')
    proof=r['sourceEvidence']
    require(proof['kind'] in ('literal','official_pypi_metadata')
            and isinstance(proof['nativeFile'],str) and proof['nativeFile'].startswith('/home/administrator/.local/share/fams-research/jobs/')
            and re.fullmatch('[0-9a-f]{64}',proof['sha256']),'PROVENANCE')
    if proof['kind']=='official_pypi_metadata':
        require(p.hostname=='pypi.org' and re.fullmatch(r'/pypi/[a-zA-Z0-9_.-]+/(?:[a-zA-Z0-9_.-]+/)?json',p.path)
                and r.get('packageName')=='exchange_calendars','PYPI_DERIVATION')
    if r['class']=='PACKAGE':
        require(p.hostname=='files.pythonhosted.org' and p.path.endswith('.whl')
                and re.fullmatch('[0-9a-f]{64}',r.get('expectedSHA256',''))
                and r.get('packageName') and r.get('version'),'WHEEL_IDENTITY')
        registry=loads(read(repo,DOC+'CLOSURE_PACKAGE_REGISTRY.json'))
        item=registry['packages'].get(r['packageName'])
        require(item is not None and item['version']==r['version'] and item['artifactURL']==r['url']
                and item['artifactSHA256']==r['expectedSHA256'] and item['runtimeDependencyApproved'] is True
                and item['licenseReviewed'] is True,'PACKAGE_REGISTRY')
    return plan

def history(ledger):
    rows=list(ledger.get('documentRequestRegistry',[]))
    for group in (ledger['dataGET'],ledger['discoveredOfficialGET'],ledger.get('compositeMetadata',{})):
        rows.extend(group.get('events',[]))
    return list({r['id']:r for r in rows if r.get('id')}.values())

def validate_budget(repo,batch,job_id,now=None):
    plan=plan_for(repo,batch);r=plan['request'];ledger=loads(read(repo,DOC+'34_CAMPAIGN_NETWORK_LEDGER.json'))
    require(not ledger.get('closureCampaign',{}).get('halted429',False),'HALT429')
    global_budget=ledger['discoveredOfficialGET'];bucket=global_budget['closurePublicEvidence' if r['class']=='DOC' else 'closureDependencies']
    require(global_budget['budget']==148 and global_budget['remaining']==148-global_budget['consumed'],'GLOBAL_BUDGET')
    expected=(96,64,536870912) if r['class']=='DOC' else (18,12,201326592)
    require((bucket['budget'],bucket['maximumDistinct'],bucket['maximumBytes'])==expected
            and bucket['remaining']==bucket['budget']-bucket['consumed']
            and 0<=bucket['bytesConsumed']<=bucket['maximumBytes']
            and 0<=global_budget['consumed']<148 and 0<=bucket['consumed']<bucket['budget'],'FROZEN_LIMITS')
    for b in (global_budget,bucket):
        require(b['reserved']==1 and b['reservedJobId']==job_id and b['remaining']>0,'RESERVATION')
    require(bucket['consumed']<bucket['budget'] and r['maxBodyBytes']<=bucket['maximumBytes']-bucket['bytesConsumed'],'BUCKET_LIMIT')
    seen=history(ledger);require(not any(e.get('id')==r['id'] for e in seen),'REPLAY_ID')
    prior=[e for e in seen if e.get('logicalId')==r['logicalId']]
    if r['attempt']>1:
        require(len(prior)==r['attempt']-1 and prior[-1].get('retryableTransient') is True,'RETRY_NOT_ALLOWED')
        require(prior[-1]['url']==r['url'] and prior[-1]['class']==r['class'],'RETRY_SCOPE')
        wait=30 if r['attempt']==2 else 120
        require((time.time() if now is None else now)>=prior[-1]['finishedAtUnix']+wait,'RETRY_COOLDOWN')
    else:
        require(not prior,'LOGICAL_REPLAY')
        old=[e for e in seen if e.get('url')==r['url']]
        if old:
            recoveries=verify_inputs(repo)['authorizationItems'][3]['explicitRecoveries']
            entry=next((e for e in recoveries if e.get('url')==r['url']),None)
            require(entry is not None and r.get('recoveryOf')==entry['prior']
                    and not any(e.get('recoveryOf')==r['recoveryOf'] for e in seen),'OLD_SOURCE_RECOVERY')
    require(len({e.get('url') for e in bucket['events']}|{r['url']})<=bucket['maximumDistinct'],'DISTINCT_LIMIT')
    return plan

def verify(batch,work='/work',repo='/repo'):
    receipt=loads(read(work,'receipt.json'));plan=plan_for(repo,batch)
    require(receipt['batch']==batch and receipt['planSHA256']==sha(read(repo,paths(batch)))
            and receipt['request']==plan['request'] and receipt['profile']=='PUBLIC','RECEIPT')
    require(receipt['mode'] in ('live','fixture') and os.environ.get('FAMS_QQQ_CLOSURE_SCOPE')==receipt['mode']
            and os.environ.get('FAMS_RESEARCH_SANDBOX')=='qqq-tiingo-'+receipt['mode']+'-v1','NAMESPACE')
    gate=loads(read(work,'gate.json'))
    require(gate=={'jobId':receipt['jobId'],'batch':batch,'approved':receipt['mode']=='live',
                   'receiptSHA256':sha(read(work,'receipt.json'))},'GATE')
    st=Path(work).stat()
    require(receipt['nativeIdentity']=={'device':st.st_dev,'inode':st.st_ino},'NATIVE_IDENTITY')
    require(set(receipt['sources'])==set(SOURCES),'SOURCE_SET')
    for rel,digest in receipt['sources'].items():require(sha(read(repo,rel))==digest,'SOURCE_DRIFT')
    extras=receipt.get('extraInputs',{})
    expected_extras={DOC+'CLOSURE_PACKAGE_REGISTRY.json'} if plan['request']['class']=='PACKAGE' else set()
    require(set(extras)==expected_extras,'EXTRA_INPUT_SET')
    for rel,digest in extras.items():require(sha(read(repo,rel))==digest,'EXTRA_INPUT_DRIFT')
    require(receipt['credentialBinding']['fingerprint']==sha(PUBLIC_FD),'PUBLIC_FD_ONLY')
    proof=read(work,'proof.raw');require(len(proof)<=8388608 and sha(proof)==plan['request']['sourceEvidence']['sha256'],'PROOF_HASH')
    if plan['request']['sourceEvidence']['kind']=='literal':require(plan['request']['url'].encode() in proof,'URL_NOT_IN_PROOF')
    for name in ('receipt.json','gate.json','proof.raw'):
        s=(Path(work)/name).stat();require(stat.S_IMODE(s.st_mode)==0o600 and s.st_nlink==1,'PRIVATE_INPUT')
    if receipt['mode']=='live':
        ready=loads(read(repo,DOC+'199_HF_README_CODEX_FIX_READINESS.json'))
        require(ready['status']=='ACCEPTED_PUBLIC_EVIDENCE_RELAY' and ready['profiles']==['PUBLIC']
                and ready['sources']==receipt['sources']
                and plan['request']['class'] in ready['acceptedClasses'],'READINESS')
        validate_budget(repo,batch,receipt['jobId'])
    return receipt
