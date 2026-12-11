"""Metadata-only authority for root-frozen Dnnn document batches, never arbitrary URLs."""
import hashlib
import ipaddress
import json
import re
from pathlib import Path
from urllib.parse import parse_qsl, unquote, urlencode, urlsplit, urlunsplit

BASE = 'docs/audits/qqq-research/'
PREFIX = 'backend/scripts/research/qqq-research/'
AUTH = BASE+'87_CONSOLIDATED_USER_AUTHORIZATION_RECEIPT.json'
AUTH_SHA = '2734b90ce901c52071ddb724dbeace376960fa17bfe558fc6c636e7a5431fd00'
SOURCES = {PREFIX+n for n in ('supplement_doc_authority.py','supplement_doc_capture.py',
           'tls_transport.py','source_capture.py','chart_source.py')} | {'scripts/research-qqq-supplement-docs-sandbox.sh'}
DIRECT_PLANS = {BASE+n for n in ('87_CONSOLIDATED_USER_AUTHORIZATION_RECEIPT.json',
    '87_AUTHORIZATION_BASELINE_LEDGER.json','85_CONSOLIDATED_SUPPLEMENT_MANIFEST.json',
    '83_CONSOLIDATED_SOURCE_COMPLETION_AMENDMENT.md','84_CONSOLIDATED_SUPPLEMENT_SCOPE.json',
    '59_EASTMONEY_USER_AUTHORIZATION_RECEIPT.json','57_EASTMONEY_PROPOSAL_MANIFEST.json',
    '33_CAMPAIGN_USER_AUTHORIZATION_RECEIPT.json','49_USER_SOURCE_AMENDMENT_RECEIPT.json',
    '30_CAMPAIGN_PROPOSAL_MANIFEST.json','48_SOURCE_AMENDMENT_PROPOSAL_MANIFEST.json',
    'SCHEME_C_FROZEN_MANIFEST.json','34_CAMPAIGN_NETWORK_LEDGER.json',
    '31_OFFICIAL_DOCUMENT_SCOPE.json','36_OFFICIAL_DOCUMENT_REQUESTS.json',
    '41_OFFICIAL_FILE_REQUESTS.json','79_NYSE_HISTORY_CALENDAR_REQUESTS.json',
    '94_SUPPLEMENT_DOCUMENT_CAPTURE_HANDOFF.md')}
LEGACY_PLAN_HASHES = {
    '36_OFFICIAL_DOCUMENT_REQUESTS.json':'1c2b5249b673fee391d4fcf3ab6fcaefa418409c76098106663c67f8e09655c4',
    '41_OFFICIAL_FILE_REQUESTS.json':'77ecf2838266c1a345435324afd63731d6ee07308f64489447c82bf7b75674b1',
    '79_NYSE_HISTORY_CALENDAR_REQUESTS.json':'c07800c0a93f9fe00dede1a619c12a1f939d00ef76fd14a42348741320628500'}
ROOTS = ('invesco.com','ssga.com','nasdaq.com','nasdaqtrader.com','nyse.com','sec.gov')
HOSTS = set(ROOTS) | {'www.'+h for h in ROOTS} | {'data.sec.gov','api.invesco.com'}
LEGACY_HOSTS = (set(ROOTS[:-1]) | {'www.'+h for h in ROOTS[:-1]} | {'api.invesco.com'})
PURPOSES = {'fund_actions','identity','calendar','rules','price_semantics','terms',
            'static_source_discovery','calendar_source','license'}
TRACKS = ('consolidated_document','legacy_official','fixed_official')


def digest(raw): return hashlib.sha256(raw).hexdigest()


def regular(repo, relative):
    if not isinstance(relative,str) or not relative or Path(relative).is_absolute() or '..' in Path(relative).parts:
        raise ValueError('unsafe metadata path')
    at = Path(repo)
    for part in Path(relative).parts:
        at = at/part
        if at.is_symlink(): raise ValueError('symlink metadata')
    if not at.is_file() or at.stat().st_size>4*1024*1024: raise ValueError('missing/oversized metadata')
    return at.read_bytes()


def batch_paths(batch):
    if not isinstance(batch,str) or not re.fullmatch(r'D[0-9]{3}',batch): raise ValueError('fixed batch namespace')
    root=BASE+'SUPPLEMENT_DOC_BATCHES/'+batch+'/'
    return {name:root+name+'.json' for name in ('PLAN','GATE','RECEIPT')}


def canonical_url(url):
    if not isinstance(url,str) or not url.isascii() or len(url)>3000 or '#' in url or '\\' in url or any(ord(c)<33 for c in url):
        raise ValueError('unsafe URL encoding')
    p=urlsplit(url)
    if p.scheme!='https' or not p.hostname or p.username is not None or p.password is not None or p.port not in (None,443):
        raise ValueError('HTTPS public port only')
    try: ipaddress.ip_address(p.hostname)
    except ValueError: pass
    else: raise ValueError('literal IP forbidden')
    if not p.path.startswith('/') or p.hostname.endswith('.'): raise ValueError('URL path/host')
    query=parse_qsl(p.query,keep_blank_values=True)
    if len({k for k,v in query})!=len(query): raise ValueError('duplicate query key')
    if any(re.search(r'token|password|auth|api.?key|cookie|credential|session|signature|callback',k,re.I) for k,v in query):
        raise ValueError('credential/account query forbidden')
    host=p.hostname.lower();host=host[4:] if host.startswith('www.') and host[4:] in ROOTS else host
    return urlunsplit(('https',host,unquote(p.path),urlencode(sorted(query)),''))


def authorization_inputs(repo,batch):
    paths=batch_paths(batch)
    inputs={p:regular(repo,p) for p in DIRECT_PLANS|{paths['PLAN']}}
    if digest(inputs[AUTH])!=AUTH_SHA: raise ValueError('87 authorization identity')
    auth=json.loads(inputs[AUTH])
    if auth.get('approved') is not True or auth.get('status')!='USER_AUTHORIZED_CONSOLIDATED_SOURCE_COMPLETION':
        raise ValueError('user authority closed')
    links=[('85_CONSOLIDATED_SUPPLEMENT_MANIFEST.json',auth['proposalManifestSha256']),
           ('59_EASTMONEY_USER_AUTHORIZATION_RECEIPT.json',auth['priorAuthorizationReceiptSha256']),
           ('87_AUTHORIZATION_BASELINE_LEDGER.json',auth['baselineLedgerSha256'])]
    for name,sha in links:
        if digest(inputs[BASE+name])!=sha: raise ValueError('root authorization link')
    previous=json.loads(inputs[BASE+'59_EASTMONEY_USER_AUTHORIZATION_RECEIPT.json'])
    campaign=json.loads(inputs[BASE+'33_CAMPAIGN_USER_AUTHORIZATION_RECEIPT.json'])
    older=json.loads(inputs[BASE+'49_USER_SOURCE_AMENDMENT_RECEIPT.json'])
    for name,sha in [('57_EASTMONEY_PROPOSAL_MANIFEST.json',previous['proposalManifestSha256']),
                     ('33_CAMPAIGN_USER_AUTHORIZATION_RECEIPT.json',previous['priorCampaignReceiptSha256']),
                     ('49_USER_SOURCE_AMENDMENT_RECEIPT.json',previous['priorSourceAmendmentReceiptSha256']),
                     ('30_CAMPAIGN_PROPOSAL_MANIFEST.json',campaign['proposalManifestSha256']),
                     ('48_SOURCE_AMENDMENT_PROPOSAL_MANIFEST.json',older['amendmentManifestSha256'])]:
        if digest(inputs[BASE+name])!=sha: raise ValueError('prior authority link')
    if previous.get('approved') is not True or older.get('approved') is not True or not campaign.get('userDecisionEvidence'):
        raise ValueError('prior user decision')
    for name in ('85_CONSOLIDATED_SUPPLEMENT_MANIFEST.json','57_EASTMONEY_PROPOSAL_MANIFEST.json',
                 '30_CAMPAIGN_PROPOSAL_MANIFEST.json','48_SOURCE_AMENDMENT_PROPOSAL_MANIFEST.json','SCHEME_C_FROZEN_MANIFEST.json'):
        seen=set()
        for item in json.loads(inputs[BASE+name])['files']:
            rel=item['path']
            if rel in seen or not rel.startswith(BASE): raise ValueError('manifest scope')
            seen.add(rel)
            if rel not in inputs: inputs[rel]=regular(repo,rel)
            if digest(inputs[rel])!=item['sha256']: raise ValueError('manifest drift')
    for rel,sha in auth['authorizedFiles'].items():
        if rel not in inputs or digest(inputs[rel])!=sha: raise ValueError('authorized input drift')
    baseline=json.loads(inputs[BASE+'87_AUTHORIZATION_BASELINE_LEDGER.json'])
    if baseline['discoveredOfficialGET']['consumed']!=7 or auth['newDocumentGET']!=12 or auth['officialSupplementGETMaximum']!=24:
        raise ValueError('document budget identity')
    for name,sha in LEGACY_PLAN_HASHES.items():
        if digest(inputs[BASE+name])!=sha: raise ValueError('historical request metadata drift')
    return inputs


def validate_plan(inputs,batch):
    plan=json.loads(inputs[batch_paths(batch)['PLAN']])
    if (plan.get('version')!='qqq.supplement-doc-batch.v1' or plan.get('batchId')!=batch
            or plan.get('authorizationReceiptSha256')!=AUTH_SHA or plan.get('retry')!=0 or plan.get('redirect')!=0
            or plan.get('remoteBodyParsed') is not False): raise ValueError('document batch contract')
    rows=plan.get('requests')
    if not isinstance(rows,list) or not 1<=len(rows)<=6 or plan.get('maximumGET')!=len(rows):
        raise ValueError('batch request count')
    scope=json.loads(inputs[BASE+'84_CONSOLIDATED_SUPPLEMENT_SCOPE.json'])
    original=json.loads(inputs[BASE+'31_OFFICIAL_DOCUMENT_SCOPE.json'])
    ledger=json.loads(inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json'])
    consumed_ids=set();consumed_urls=set()
    for name in LEGACY_PLAN_HASHES:
        for item in json.loads(inputs[BASE+name])['requests']:
            consumed_ids.add(item['id']);consumed_urls.add(canonical_url(item['url']))
    registry=ledger.get('documentRequestRegistry',[])
    if not isinstance(registry,list): raise ValueError('document registry shape')
    for item in registry:
        consumed_ids.add(item['id']);consumed_urls.add(canonical_url(item['url']))
    for key in ('discoveredOfficialGET','fixedOfficialGET'):
        for item in ledger[key].get('events',[]):
            consumed_ids.add(item['id'])
            if 'url' in item: consumed_urls.add(canonical_url(item['url']))
    counts={key:0 for key in TRACKS};ids=set();urls=set();total=0
    for row in rows:
        name=row.get('id');track=row.get('budgetTrack');purpose=row.get('purpose');url=row.get('url')
        if not isinstance(name,str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,99}',name) or name in ids or name in consumed_ids:
            raise ValueError('duplicate/consumed request ID')
        canonical=canonical_url(url);p=urlsplit(url)
        if canonical in urls or canonical in consumed_urls: raise ValueError('duplicate/consumed URL')
        if row.get('method')!='GET' or track not in TRACKS or purpose not in PURPOSES: raise ValueError('method/track/purpose')
        bound=row.get('maxBodyBytes')
        if not isinstance(bound,int) or isinstance(bound,bool) or not 1<=bound<=8*1024*1024: raise ValueError('body bound')
        if track=='fixed_official':
            if url not in {x['url'] for x in original['fixedGET']}: raise ValueError('fixed URL not original seven')
        else:
            if p.hostname=='raw.githubusercontent.com':
                if (track!='consolidated_document' or purpose not in ('calendar_source','license')
                        or url not in scope['githubCalendarSource']['urls']): raise ValueError('GitHub exact source scope')
            elif track=='legacy_official':
                legacy_roots=original['discoveredOfficialDomains']
                if not any(p.hostname==root or p.hostname.endswith('.'+root) for root in legacy_roots):
                    raise ValueError('legacy official root/subdomain scope')
            elif p.hostname not in HOSTS: raise ValueError('official host scope')
            if track=='legacy_official' and purpose not in ('fund_actions','identity','calendar','rules'):
                raise ValueError('legacy purpose/domain scope')
            decoded=unquote(p.path).lower()
            if re.search(r'/(?:login|signin|signon|account|checkout|orders|broker|auth|paywall)(?:/|$)',decoded):
                raise ValueError('account/login URL forbidden')
            if re.search(r'/api/quote|/quote/|/finance/chart|/stock/(?:get|kline)|/(?:prices|navs|performance|holdings|keystats)(?:/|$)|/market-activity/(?:etf|stocks|index|fund|cryptocurrency)(?:/|$)',decoded):
                raise ValueError('market data URL forbidden in document budget')
            if p.hostname=='api.invesco.com' and (purpose!='fund_actions' or row.get('symbol') not in ('QQQ','SPY','QQQM')):
                raise ValueError('fund action API identity scope')
            if p.hostname.endswith('.invesco.com') and '/shareclasses/' in decoded:
                binding=row.get('issuerBinding',{})
                q=dict(parse_qsl(p.query))
                if (purpose!='fund_actions' or row.get('symbol') not in ('QQQ','QQQM')
                        or binding.get('symbol')!=row['symbol']
                        or not re.fullmatch(r'[A-Z0-9]{9}',binding.get('cusip',''))
                        or binding.get('identifierType')!='cusip' or binding.get('locale')!='en_US'
                        or not re.fullmatch(r'[0-9a-f]{64}',binding.get('rawSha256',''))
                        or p.path!='/cache/v1/accounts/en_US/shareclasses/'+binding['cusip']+'/distribution'
                        or q!={'idType':'cusip','productType':'ETF'}):
                    raise ValueError('published distribution API issuer binding')
        ids.add(name);urls.add(canonical);counts[track]+=1;total+=bound
    if plan.get('maximumBodyBytes')!=total: raise ValueError('batch body total')
    discovered=ledger['discoveredOfficialGET'];sup=discovered['consolidatedSupplement'];fixed=ledger['fixedOfficialGET']
    if (discovered['budget']!=24 or sup['budget']!=12 or fixed['budget']!=7
            or discovered['remaining']!=24-discovered['consumed'] or sup['remaining']!=12-sup['consumed']
            or not 7<=discovered['consumed']<=24 or not 0<=sup['consumed']<=12 or not 0<=fixed['consumed']<=7):
        raise ValueError('current document budget snapshot')
    legacy_remaining=discovered['remaining']-sup['remaining']
    if (not 0<=legacy_remaining<=5 or counts['consolidated_document']>sup['remaining']
            or counts['legacy_official']>legacy_remaining or counts['fixed_official']>7-fixed['consumed']
            or counts['consolidated_document']+counts['legacy_official']>discovered['remaining']):
        raise ValueError('cross-batch document budget')
    reservation={'tracks':counts,'priorDiscoveredConsumed':discovered['consumed'],
                 'priorSupplementConsumed':sup['consumed'],'priorFixedConsumed':fixed['consumed']}
    return plan,reservation


def fixed_requests(repo,batch):
    inputs=authorization_inputs(repo,batch)
    return validate_plan(inputs,batch)[0]['requests']


def verify(repo,batch,job_id,work,fixture=False):
    inputs=authorization_inputs(repo,batch);plan,reservation=validate_plan(inputs,batch);paths=batch_paths(batch)
    raw=regular(repo,paths['RECEIPT']);receipt=json.loads(raw);gate=json.loads(regular(repo,paths['GATE']))
    if (gate.get('status')!=('OFFLINE_SUPPLEMENT_DOC_FIXTURE_ONLY' if fixture else 'USER_AUTHORIZED_SUPPLEMENT_DOCUMENT_GET')
            or gate.get('batchId')!=batch or gate.get('jobId')!=job_id or gate.get('receiptSha256')!=digest(raw)):
        raise ValueError('batch gate closed')
    root=Path(work);st=root.stat()
    if (root.is_symlink() or receipt.get('nativeIdentity')!={'device':st.st_dev,'inode':st.st_ino}
            or receipt.get('approved') is not (not fixture) or receipt.get('batchId')!=batch or receipt.get('jobId')!=job_id
            or receipt.get('stage')!='QQQ-1' or receipt.get('attempt')!='C0'
            or receipt.get('maxRequests')!=len(plan['requests']) or receipt.get('requests')!=plan['requests']
            or receipt.get('budgetReservation')!=reservation or not receipt.get('userDecisionEvidence')):
        raise ValueError('receipt/native identity scope')
    sources=SOURCES|({PREFIX+'supplement_doc_fixture.py'} if fixture else set())
    if set(receipt['sources'])!=sources or set(receipt['plans'])!=set(inputs): raise ValueError('fixed input closure')
    for rel,sha in {**receipt['sources'],**receipt['plans']}.items():
        if digest(regular(repo,rel))!=sha: raise ValueError('executing source/plan identity')
    if not fixture:
        ledger=json.loads(inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json']);tracks=reservation['tracks']
        for item,n in ((ledger['discoveredOfficialGET'],tracks['consolidated_document']+tracks['legacy_official']),
                       (ledger['discoveredOfficialGET']['consolidatedSupplement'],tracks['consolidated_document']),
                       (ledger['fixedOfficialGET'],tracks['fixed_official'])):
            if item.get('reserved',0)!=n or n and item.get('reservedJobId')!=job_id:
                raise ValueError('document reservation/job mismatch')
    return receipt
