"""Metadata-only authorization for the eight frozen public diagnostic probes."""
import copy
import hashlib
import ipaddress
import json
import re
import unicodedata
from pathlib import Path
from urllib.parse import parse_qsl, unquote, urlencode, urlsplit, urlunsplit

BASE='docs/audits/qqq-research/'
PREFIX='backend/scripts/research/qqq-research/'
AUTH=BASE+'115_PUBLIC_SOURCE_PROBE_USER_RECEIPT.json'
AUTH_SHA='86fc056783ec66dcf536ba964e2d19504af63798a64de94c93f89ef8f9c06e1b'
FREEZE=BASE+'118_PUBLIC_PROBE_CONTRACT_FREEZE_RECEIPT.json'
FREEZE_SHA='2135bc9ec2871bfab8929cd4852db0ba8d25be1965c82cf48f62d85b1441b4e9'
SCOPE=BASE+'114_PUBLIC_SOURCE_PROBE_REQUESTS.json'
BINDING=BASE+'PUBLIC_PROBE_BATCHES/QQQ_IDENTITY_BINDING.json'
PUBLIC_TOKEN='D43BF722C8E33BDC906FB84D85E326E8'
SOURCES={PREFIX+n for n in ('public_probe_authority.py','public_probe_capture.py',
         'source_capture.py','chart_source.py','tls_transport.py')}|{'scripts/research-qqq-public-probe-sandbox.sh'}
OLD_PLANS=('29_CAMPAIGN_NETWORK_REQUESTS.json','47_ALTERNATE_ENDPOINT_REQUESTS.json',
           '56_EASTMONEY_REQUESTS.json','84_CONSOLIDATED_SUPPLEMENT_SCOPE.json')

def digest(raw):return hashlib.sha256(raw).hexdigest()

def unique_object(pairs):
    result={}
    for key,value in pairs:
        if key in result:raise ValueError('duplicate metadata key')
        result[key]=value
    return result

def loads(raw):
    return json.loads(raw,object_pairs_hook=unique_object,
                      parse_constant=lambda v:(_ for _ in ()).throw(ValueError('nonfinite metadata')))

def regular(repo,relative):
    if not isinstance(relative,str) or not relative or Path(relative).is_absolute() or '..' in Path(relative).parts:
        raise ValueError('unsafe metadata path')
    at=Path(repo)
    for part in Path(relative).parts:
        at=at/part
        if at.is_symlink():raise ValueError('symlink metadata')
    if not at.is_file() or at.stat().st_size>4*1024*1024:raise ValueError('missing/oversized metadata')
    return at.read_bytes()

def batch_paths(batch):
    if batch not in ('P001','P002','P003','P004'):raise ValueError('unlisted probe batch')
    folder=BASE+'PUBLIC_PROBE_BATCHES/'+batch+'/'
    return {key:folder+key+'.json' for key in ('PLAN','GATE','RECEIPT')}

def canonical_url(url):
    if (not isinstance(url,str) or not url.isascii() or len(url)>3000 or '#' in url or '\\' in url
            or any(ord(c)<33 or ord(c)==127 for c in url)):
        raise ValueError('unsafe URL')
    p=urlsplit(url)
    if (p.scheme!='https' or not p.hostname or p.hostname.endswith('.') or p.username is not None
            or p.password is not None or p.port not in (None,443) or not p.path.startswith('/')):
        raise ValueError('HTTPS public port/path only')
    try:ipaddress.ip_address(p.hostname)
    except ValueError:pass
    else:raise ValueError('literal IP forbidden')
    path=unquote(p.path)
    if '%' in path or '\\' in path or any(x in ('.','..') for x in path.split('/')):
        raise ValueError('ambiguous URL path')
    query=parse_qsl(p.query,keep_blank_values=True)
    if len({k for k,v in query})!=len(query):raise ValueError('duplicate query key')
    for key,value in query:
        if re.search(r'token|password|auth|api.?key|cookie|credential|session|signature|callback',key,re.I):
            if not (p.hostname=='searchadapter.eastmoney.com' and path=='/api/suggest/get'
                    and key=='token' and value==PUBLIC_TOKEN):
                raise ValueError('private credential query forbidden')
    return urlunsplit(('https',p.hostname.lower(),path,urlencode(sorted(query)),''))

def validate_headers(headers):
    if not isinstance(headers,dict) or not headers or set(headers)-{'User-Agent','Referer','Accept','Accept-Encoding'}:
        raise ValueError('fixed public headers only')
    if headers.get('Accept-Encoding')!='identity':raise ValueError('identity compression only')
    for key,value in headers.items():
        if not isinstance(value,str) or not value.isascii() or len(value)>500 or any(ord(c)<32 or ord(c)==127 for c in value):
            raise ValueError('unsafe header')

def authorization_inputs(repo,batch):
    paths=batch_paths(batch)
    names={AUTH,FREEZE,SCOPE,BASE+'34_CAMPAIGN_NETWORK_LEDGER.json',paths['PLAN'],
           BASE+'105_LICENSED_SOURCE_USER_AUTHORIZATION_RECEIPT.json'}|{BASE+x for x in OLD_PLANS}
    if batch=='P004':names.add(BINDING)
    inputs={p:regular(repo,p) for p in names}
    if digest(inputs[AUTH])!=AUTH_SHA or digest(inputs[FREEZE])!=FREEZE_SHA:raise ValueError('user/freeze identity')
    auth=loads(inputs[AUTH]);freeze=loads(inputs[FREEZE])
    if (auth.get('approved') is not True or auth.get('status')!='USER_AUTHORIZED_BOUNDED_PUBLIC_SOURCE_PROBE'
            or auth.get('maximumProbeGET')!=8 or auth.get('privateMarketEntitlement') is not False
            or auth.get('allowRegistration') is not False or auth.get('newSpendingUSD')!=0
            or freeze.get('approved') is not True or freeze.get('status')!='USER_AUTHORIZED_PROBE_CONTRACT_FROZEN'
            or freeze.get('parentAuthorizationSha256')!=AUTH_SHA):raise ValueError('probe-only user authority')
    for item in freeze['files']:
        rel=item['path']
        if not rel.startswith(BASE):raise ValueError('freeze namespace')
        if rel not in inputs:inputs[rel]=regular(repo,rel)
        if digest(inputs[rel])!=item['sha256']:raise ValueError('frozen contract drift')
    for rel,sha in auth['authorizedFiles'].items():
        if rel not in inputs or digest(inputs[rel])!=sha:raise ValueError('parent authorized contract drift')
    if digest(inputs[BASE+'105_LICENSED_SOURCE_USER_AUTHORIZATION_RECEIPT.json'])!=auth['priorReceiptSha256']:
        raise ValueError('prior user authority identity')
    scope=loads(inputs[SCOPE]);all_rows=[row for rows in scope['batches'].values() for row in rows]
    if len(all_rows)!=8 or [r['id'] for r in all_rows]!=auth['allowedProbeIDs'] or scope['maximumGET']!=8:
        raise ValueError('fixed eight probe denominator')
    return inputs

def bound_quote(inputs,ledger):
    binding=loads(inputs[BINDING]);book=ledger['dataGET']['publicProbe']
    batch=book.get('batchResults',{}).get('P001',{})
    if (batch.get('status')!='captured' or binding.get('sourceBatchId')!='P001'
            or binding.get('sourceBatchStatus')!='captured' or binding.get('providerContinuationAllowed') is not True
            or binding.get('sourceRequestId')!='PRB-EM-QQQ-identity' or binding.get('symbol')!='QQQ'
            or binding.get('reviewer')!='Codex'):
        raise ValueError('QQQ provider-continuation binding closed')
    events=[e for e in ledger['dataGET']['events'] if e.get('id') in ('PRB-EM-QQQ-identity','PRB-EM-SPY-identity')]
    if len(events)!=2 or {e['id'] for e in events}!={'PRB-EM-QQQ-identity','PRB-EM-SPY-identity'}:
        raise ValueError('P001 two actual source events required')
    for event in events:
        if (event.get('budgetTrack')!='public_probe' or event.get('httpStatus',event.get('status'))!=200
                or event.get('state')!='raw_bytes_captured_unqualified' or not event.get('bytes',0)>0 or event.get('error')):
            raise ValueError('provider source failure closes dependent batch')
    source=next(e for e in events if e['id']=='PRB-EM-QQQ-identity')
    market=binding.get('market');quote=binding.get('quoteId')
    def norm(value):return ''.join(c for c in unicodedata.normalize('NFKC',value).casefold() if not c.isspace() and not unicodedata.category(c).startswith('P'))
    aliases=('Invesco QQQ Trust','Invesco QQQ Trust Series 1','纳指100ETF','纳指100ETF-Invesco')
    name=binding.get('providerName')
    if (market not in ('105','106','107') or quote!=market+'.QQQ' or binding.get('rawSha256')!=source.get('sha256')
            or not isinstance(name,str) or norm(name) not in {norm(a) for a in aliases}
            or binding.get('issuerEvidenceSha256')!=loads(inputs[SCOPE])['identityBinding']['issuerEvidenceSha256']):
        raise ValueError('QQQ exact US identity/source/issuer binding')
    return quote

def validate_plan(inputs,batch):
    plan=loads(inputs[batch_paths(batch)['PLAN']]);scope=loads(inputs[SCOPE]);ledger=loads(inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json'])
    if (plan.get('version')!='qqq.public-probe-batch.v1' or plan.get('batchId')!=batch
            or plan.get('authorizationReceiptSha256')!=AUTH_SHA or plan.get('retry')!=0 or plan.get('redirect')!=0
            or plan.get('remoteBodyParsed') is not False or plan.get('requests')!=scope['batches'][batch]):
        raise ValueError('fixed probe batch contract')
    rows=copy.deepcopy(plan['requests'])
    if batch=='P004':
        quote=bound_quote(inputs,ledger)
        for row in rows:row['url']=row['url'].replace('{acceptedQuoteId}',quote)
    market=ledger['dataGET'];probe=market['publicProbe'];events=market['events']
    actual=[e for e in events if e.get('budgetTrack')=='public_probe']
    if (market.get('budget')!=52 or probe.get('budget')!=8 or len(events)!=market['consumed']
            or market['consumed']!=15+probe['consumed'] or len(actual)!=probe['consumed']
            or not 0<=probe['consumed']<=8 or market['remaining']!=52-market['consumed']
            or probe['remaining']!=8-probe['consumed'] or len({e['id'] for e in events})!=len(events)
            or market['licensedReplacement']['consumed']!=0
            or probe.get('authorizationReceipt')!='115_PUBLIC_SOURCE_PROBE_USER_RECEIPT.json'):
        raise ValueError('current eight/cumulative probe budget')
    if len(rows)>probe['remaining'] or len(rows)>market['remaining']:raise ValueError('probe budget exhausted')
    ids={e['id'] for e in events};urls={canonical_url(e['url']) for e in events if e.get('url')}
    for filename in OLD_PLANS:
        old=loads(inputs[BASE+filename])
        for item in old.get('requests',old.get('marketRequests',[])):
            if item['id'] in ids and item.get('url'):urls.add(canonical_url(item['url']))
    total=0
    for row in rows:
        canonical=canonical_url(row['url']);validate_headers(row['headers'])
        if row['id'] in ids or canonical in urls:raise ValueError('consumed probe ID/URL')
        if row.get('method')!='GET' or row.get('maxBodyBytes')!=4194304:raise ValueError('probe method/body budget')
        ids.add(row['id']);urls.add(canonical);total+=row['maxBodyBytes']
    if plan.get('maximumGET')!=len(rows) or not 1<=len(rows)<=6 or plan.get('maximumBodyBytes')!=total:
        raise ValueError('probe batch total')
    result=copy.deepcopy(plan);result['requests']=rows
    return result,{'budgetClass':'publicProbeGET','count':len(rows),'requestIds':[r['id'] for r in rows],
                   'priorMarketConsumed':market['consumed'],'priorProbeConsumed':probe['consumed']}

def fixed_requests(repo,batch):return validate_plan(authorization_inputs(repo,batch),batch)[0]['requests']

def verify(repo,batch,job_id,work,fixture=False):
    inputs=authorization_inputs(repo,batch);plan,reservation=validate_plan(inputs,batch);paths=batch_paths(batch)
    raw=regular(repo,paths['RECEIPT']);receipt=loads(raw);gate=loads(regular(repo,paths['GATE']))
    if (gate.get('status')!=('OFFLINE_PUBLIC_PROBE_FIXTURE_ONLY' if fixture else 'USER_AUTHORIZED_PUBLIC_SOURCE_PROBE')
            or gate.get('batchId')!=batch or gate.get('jobId')!=job_id or gate.get('receiptSha256')!=digest(raw)):
        raise ValueError('probe gate closed')
    root=Path(work);st=root.stat()
    if (root.is_symlink() or receipt.get('nativeIdentity')!={'device':st.st_dev,'inode':st.st_ino}
            or receipt.get('approved') is not (not fixture) or receipt.get('batchId')!=batch or receipt.get('jobId')!=job_id
            or receipt.get('stage')!='QQQ-1' or receipt.get('attempt')!='C0'
            or receipt.get('maxRequests')!=len(plan['requests']) or receipt.get('requests')!=plan['requests']
            or receipt.get('budgetReservation')!=reservation or not receipt.get('userDecisionEvidence')):
        raise ValueError('probe receipt/native identity')
    sources=SOURCES|({PREFIX+'public_probe_fixture.py'} if fixture else set())
    if set(receipt['sources'])!=sources or set(receipt['plans'])!=set(inputs):raise ValueError('probe input closure')
    for rel,sha in {**receipt['sources'],**receipt['plans']}.items():
        if digest(regular(repo,rel))!=sha:raise ValueError('probe source/plan identity')
    if not fixture:
        market=loads(inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json'])['dataGET']
        for item in (market,market['publicProbe']):
            if item.get('reserved')!=len(plan['requests']) or item.get('reservedJobId')!=job_id:
                raise ValueError('probe reservation/job mismatch')
    return receipt
