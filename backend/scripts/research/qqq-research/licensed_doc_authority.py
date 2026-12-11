"""Metadata-only authority for the user-authorized 105 document scope."""
import hashlib
import ipaddress
import json
import re
from pathlib import Path
from urllib.parse import parse_qsl, unquote, urlencode, urljoin, urlsplit, urlunsplit

BASE = 'docs/audits/qqq-research/'
PREFIX = 'backend/scripts/research/qqq-research/'
AUTH = BASE+'105_LICENSED_SOURCE_USER_AUTHORIZATION_RECEIPT.json'
AUTH_SHA = 'e6c07aeab7e896e650e1adcc89b5c5006d5be6147bcc206c12853bec9fc160dd'
QQQ2004_CONTRACT = BASE+'174_QQQ2004_EXACT_DOCUMENT_SEMANTIC_DELTA.md'
QQQ2004_CONTRACT_SHA = '63ca81432cda308015253b572378164ce0bf811787f76bd6fa4d819286208d06'
PROPOSAL = BASE+'103_LICENSED_SOURCE_REPLACEMENT_MANIFEST.json'
PROPOSAL_SHA = 'e06ff203180ddd22e8dabc846b937af686cb75566167d6e34fbdea44dd90a1ce'
SOURCES = {PREFIX+n for n in ('licensed_doc_authority.py','licensed_doc_capture.py',
           'supplement_doc_capture.py','supplement_doc_authority.py','tls_transport.py',
           'source_capture.py','chart_source.py')} | {'scripts/research-qqq-licensed-docs-sandbox.sh'}
LEGACY_PLAN_HASHES = {
    '36_OFFICIAL_DOCUMENT_REQUESTS.json':'1c2b5249b673fee391d4fcf3ab6fcaefa418409c76098106663c67f8e09655c4',
    '41_OFFICIAL_FILE_REQUESTS.json':'77ecf2838266c1a345435324afd63731d6ee07308f64489447c82bf7b75674b1',
    '79_NYSE_HISTORY_CALENDAR_REQUESTS.json':'c07800c0a93f9fe00dede1a619c12a1f939d00ef76fd14a42348741320628500'}
CIKS = {'QQQ':'0001067839','SPY':'0000884394'}
PROVIDER_HOSTS = {'site.financialmodelingprep.com','financialmodelingprep.com','www.tiingo.com','api.tiingo.com'}
OFFICIAL_ROOTS = {'sec.gov','invesco.com','ssga.com','nyse.com'}

def digest(raw): return hashlib.sha256(raw).hexdigest()

def unique_object(pairs):
    result={}
    for key,value in pairs:
        if key in result:raise ValueError('duplicate metadata key')
        result[key]=value
    return result

def loads(raw):
    return json.loads(raw,object_pairs_hook=unique_object,
                      parse_constant=lambda v: (_ for _ in ()).throw(ValueError('nonfinite metadata')))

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
    if not isinstance(batch,str) or not re.fullmatch(r'L[0-9]{3}',batch):raise ValueError('fixed batch namespace')
    root=BASE+'LICENSED_DOC_BATCHES/'+batch+'/'
    return {name:root+name+'.json' for name in ('PLAN','GATE','RECEIPT')}

def canonical_url(url):
    if (not isinstance(url,str) or not url.isascii() or len(url)>3000 or '#' in url or '\\' in url
            or any(ord(c)<33 for c in url)):
        raise ValueError('unsafe URL encoding')
    p=urlsplit(url)
    if (p.scheme!='https' or not p.hostname or p.hostname.endswith('.') or p.username is not None
            or p.password is not None or p.port not in (None,443) or not p.path.startswith('/')):
        raise ValueError('HTTPS public port/path only')
    try:ipaddress.ip_address(p.hostname)
    except ValueError:pass
    else:raise ValueError('literal IP forbidden')
    path=unquote(p.path)
    if '%' in path or '\\' in path or any(part in ('.','..') for part in path.split('/')):
        raise ValueError('ambiguous URL path')
    if any(ord(c)<33 or ord(c)==127 for c in path):raise ValueError('URL control')
    query=parse_qsl(p.query,keep_blank_values=True)
    if len({k for k,v in query})!=len(query):raise ValueError('duplicate query key')
    if any(re.search(r'token|password|auth|api.?key|cookie|credential|session|signature|callback',k,re.I)
           for k,v in query):raise ValueError('credential/account query forbidden')
    host=p.hostname.lower()
    if host.startswith('www.') and host[4:] in OFFICIAL_ROOTS:host=host[4:]
    return urlunsplit(('https',host,path,urlencode(sorted(query)),''))

def authorization_inputs(repo,batch):
    paths=batch_paths(batch)
    names={AUTH,PROPOSAL,QQQ2004_CONTRACT,BASE+'34_CAMPAIGN_NETWORK_LEDGER.json',
           BASE+'106_LICENSED_DOCUMENT_CAPTURE_HANDOFF.md',BASE+'110_SEC_STRUCTURED_FILING_DERIVATION_CONTRACT.md',paths['PLAN']}
    names|={BASE+name for name in LEGACY_PLAN_HASHES}
    inputs={rel:regular(repo,rel) for rel in names}
    if digest(inputs[AUTH])!=AUTH_SHA or digest(inputs[PROPOSAL])!=PROPOSAL_SHA:
        raise ValueError('105/103 authorization identity')
    if digest(inputs[QQQ2004_CONTRACT])!=QQQ2004_CONTRACT_SHA:raise ValueError('QQQ2004 exact contract identity')
    auth=loads(inputs[AUTH]);manifest=loads(inputs[PROPOSAL])
    if (auth.get('approved') is not True or auth.get('status')!='USER_AUTHORIZED_LICENSED_SOURCE_REPLACEMENT'
            or auth.get('proposalManifestSha256')!=PROPOSAL_SHA or auth.get('newDocumentGET')!=10
            or auth.get('maximumDiscoveredDocumentGET')!=34 or auth.get('marketLiveAllowed') is not False
            or auth.get('entitlementStatus')!='USER_CONFIRMED_NONE' or auth.get('newSpendingUSD')!=0
            or not auth.get('userDecisionEvidence')):
        raise ValueError('document-only authority closed')
    authorized={row['path']:row['sha256'] for row in manifest['files']}
    if len(authorized)!=len(manifest['files']) or auth.get('authorizedFiles')!=authorized:
        raise ValueError('authorized input map')
    queue=list(manifest['files']);seen={}
    while queue:
        item=queue.pop();rel=item['path'];sha=item['sha256']
        if not rel.startswith(BASE) or not re.fullmatch(r'[0-9a-f]{64}',sha):raise ValueError('manifest scope')
        if rel in seen:
            if seen[rel]!=sha:raise ValueError('conflicting manifest identity')
            continue
        seen[rel]=sha
        if rel not in inputs:inputs[rel]=regular(repo,rel)
        if digest(inputs[rel])!=sha:raise ValueError('manifest drift')
        if rel.endswith('.json'):
            nested=loads(inputs[rel])
            if isinstance(nested,dict) and isinstance(nested.get('files'),list):queue.extend(nested['files'])
    baseline=loads(inputs[BASE+'103_AUTHORIZATION_BASELINE_LEDGER.json'])
    if (digest(inputs[BASE+'103_AUTHORIZATION_BASELINE_LEDGER.json'])!=auth['baselineLedgerSha256']
            or baseline['dataGET']['consumed']!=15 or baseline['discoveredOfficialGET']['consumed']!=15):
        raise ValueError('immutable authorization baseline')
    for name,sha in LEGACY_PLAN_HASHES.items():
        if digest(inputs[BASE+name])!=sha:raise ValueError('historical request metadata drift')
    return inputs

def source_registry(inputs,ledger):
    ids=set();urls=set();facts={}
    for name in LEGACY_PLAN_HASHES:
        for row in loads(inputs[BASE+name])['requests']:
            ids.add(row['id']);urls.add(canonical_url(row['url']))
            facts[row['id']]={'url':row['url']}
    registry=ledger.get('documentRequestRegistry',[])
    if not isinstance(registry,list):raise ValueError('document registry shape')
    for item in ledger['discoveredOfficialGET'].get('events',[])+ledger['fixedOfficialGET'].get('events',[])+registry:
        ids.add(item['id'])
        if 'url' in item:urls.add(canonical_url(item['url']))
        facts[item['id']]={**facts.get(item['id'],{}),**item}
    return ids,urls,facts

def qqq2004_exact_distribution_route(row,proof):
    """The sole date-guard supplement; all existing structural checks still apply."""
    return (row.get('id')=='LQD-SEC-QQQ-2004-DISTRIBUTION-COVERAGE'
            and row.get('method')=='GET' and row.get('purpose')=='issuer_filing'
            and row.get('budgetTrack')=='licensed_document' and row.get('maxBodyBytes')==8388608
            and row.get('url')=='https://www.sec.gov/Archives/edgar/data/1067839/000120677404000023/d13831.txt'
            and proof.get('symbol')=='QQQ' and proof.get('cik')=='0001067839'
            and proof.get('targetFact')=='QQQ_DISTRIBUTION_COVERAGE'
            and proof.get('sourceRequestId')=='LQD-SEC-QQQ-SUBMISSIONS'
            and proof.get('sourceURL')=='https://data.sec.gov/submissions/CIK0001067839.json'
            and proof.get('sourceRawSha256')=='b710be8dd342b7a8da4d2146aa2a52442eab21e92c17191f84cc9454bc7af106'
            and proof.get('sourceRow')==227 and type(proof.get('sourceRow')) is int
            and proof.get('accessionNumber')=='0001206774-04-000023'
            and proof.get('primaryDocument')=='d13831.txt'
            and proof.get('filingDate')=='2004-01-30' and proof.get('form')=='485BPOS')

def derived_scope(row,scope,facts):
    slots=scope['documentation']['remainingFourSlots'];p=urlsplit(row['url']);path=unquote(p.path)
    if p.hostname not in slots['allowedExactHosts']:raise ValueError('derived host scope')
    proof=row.get('provenance',{})
    source=facts.get(proof.get('sourceRequestId'),{})
    if (proof.get('reviewer')!='Codex' or not source.get('sha256')
            or proof.get('sourceRawSha256')!=source['sha256']
            or canonical_url(proof.get('sourceURL'))!=canonical_url(source.get('url'))
            or not isinstance(proof.get('sourceURL'),str)):
        raise ValueError('root-reviewed actual source link evidence required')
    if proof.get('linkKind')=='sec_submission_primary_document':
        symbol=proof.get('symbol');cik=proof.get('cik');at=proof.get('sourceRow')
        accession=proof.get('accessionNumber','');document=proof.get('primaryDocument','')
        day=proof.get('filingDate','')
        if (symbol not in CIKS or cik!=CIKS[symbol] or not isinstance(at,int) or isinstance(at,bool) or not 0<=at<1000000
                or proof.get('sourceRequestId')!='LQD-SEC-'+symbol+'-SUBMISSIONS'
                or canonical_url(proof['sourceURL'])!='https://data.sec.gov/submissions/CIK'+cik+'.json'
                or not isinstance(accession,str) or not re.fullmatch(r'[0-9]{10}-[0-9]{2}-[0-9]{6}',accession)
                or not isinstance(document,str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,199}\.(?:htm|html|txt|pdf)',document)
                or not isinstance(day,str) or not re.fullmatch(r'[0-9]{4}-[0-9]{2}-[0-9]{2}',day)
                or not ((('1999-01-01'<=day<='2001-12-31') if symbol=='QQQ' else ('2006-01-01'<=day<='2006-12-31'))
                        or qqq2004_exact_distribution_route(row,proof))
                or proof.get('form') not in ('485BPOS','497','S-6/A','N-30D','N-CSR','N-CSRS')
                or proof.get('fieldLocations')!={k:'/filings/recent/'+k+'/'+str(at) for k in ('accessionNumber','primaryDocument','filingDate','form')}):
            raise ValueError('SEC structured field identity')
        target='https://www.sec.gov/Archives/edgar/data/'+str(int(cik))+'/'+accession.replace('-','')+'/'+document
        if canonical_url(target)!=canonical_url(row['url']):raise ValueError('SEC exact structured archive mapping')
    elif (not isinstance(proof.get('linkLiteral'),str) or not proof['linkLiteral']
          or canonical_url(urljoin(proof['sourceURL'],proof['linkLiteral']))!=canonical_url(row['url'])):
        raise ValueError('actual literal link mapping required')
    status=source.get('httpStatus',source.get('status'))
    if proof.get('linkKind')=='location':
        if (not isinstance(status,int) or not 300<=status<400
                or source.get('headers',{}).get('location')!=proof['linkLiteral']):
            raise ValueError('actual redirect Location evidence required')
    elif status!=200 or not source.get('bytes',0)>0:
        raise ValueError('failed source is not document link evidence')
    purpose=row.get('purpose');target=proof.get('targetFact')
    if p.hostname in PROVIDER_HOSTS:
        allowed={'provider_documentation','provider_terms','provider_schema','provider_static_source',
                 'terms','price_semantics','static_source_discovery'}
        if purpose not in allowed or target!='PROVIDER_SCHEMA_OR_TERMS':raise ValueError('provider document purpose')
        prefixes=('/developer/','/terms','/policies/','/assets/','/static/','/_next/static/','/documentation/','/about/')
        if not path.startswith(prefixes):raise ValueError('provider document path')
        return
    symbol=proof.get('symbol');cik=proof.get('cik')
    if p.hostname in ('sec.gov','www.sec.gov','data.sec.gov'):
        if symbol not in CIKS or cik!=CIKS[symbol] or purpose not in ('fund_actions','issuer_filing','issuer_filing_index'):
            raise ValueError('SEC issuer identity/purpose')
        allowed={'QQQ':{'QQQ_EARLY_SPLIT','QQQ_DISTRIBUTION_COVERAGE'},'SPY':{'SPY_PAYMENT_CONFLICT'}}
        if target not in allowed[symbol]:raise ValueError('SEC event fact')
        if p.hostname=='data.sec.gov':
            if not re.fullmatch('/submissions/CIK'+cik+r'(?:-submissions-[0-9]+)?\.json',path):
                raise ValueError('SEC exact issuer metadata file')
        elif not re.fullmatch('/Archives/edgar/data/'+str(int(cik))+r'/[0-9]+/[^/]+',path):
            raise ValueError('SEC issuer archive path')
    elif p.hostname in ('invesco.com','www.invesco.com'):
        if symbol!='QQQ' or target not in ('QQQ_EARLY_SPLIT','QQQ_DISTRIBUTION_COVERAGE') or purpose!='fund_actions':
            raise ValueError('QQQ issuer action scope')
    elif p.hostname in ('ssga.com','www.ssga.com'):
        if symbol!='SPY' or target!='SPY_PAYMENT_CONFLICT' or purpose!='fund_actions':raise ValueError('SPY issuer action scope')
    elif p.hostname in ('nyse.com','www.nyse.com'):
        if target!='ACTUAL_MARKET_CALENDAR' or purpose not in ('calendar','rules','exceptional_closure'):
            raise ValueError('NYSE calendar scope')
    else:raise ValueError('derived document scope')

def validate_plan(inputs,batch):
    plan=loads(inputs[batch_paths(batch)['PLAN']]);scope=loads(inputs[BASE+'102_LICENSED_SOURCE_REPLACEMENT_REQUESTS.json'])
    if (plan.get('version')!='qqq.licensed-doc-batch.v1' or plan.get('batchId')!=batch
            or plan.get('authorizationReceiptSha256')!=AUTH_SHA or plan.get('retry')!=0 or plan.get('redirect')!=0
            or plan.get('remoteBodyParsed') is not False):raise ValueError('document batch contract')
    rows=plan.get('requests')
    if not isinstance(rows,list) or not 1<=len(rows)<=6 or plan.get('maximumGET')!=len(rows):raise ValueError('batch request count')
    ledger=loads(inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json'])
    ids,urls,facts=source_registry(inputs,ledger)
    initial={r['id']:{**r,'budgetTrack':'licensed_document'} for r in scope['documentation']['initialRequests']}
    derived=0;total=0
    for row in rows:
        name=row.get('id');url=row.get('url');canonical=canonical_url(url);p=urlsplit(url);decoded=unquote(p.path).lower()
        if not isinstance(name,str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,99}',name) or name in ids:
            raise ValueError('duplicate/consumed request ID')
        if canonical in urls:raise ValueError('duplicate/consumed URL')
        if row.get('method')!='GET' or row.get('budgetTrack')!='licensed_document':raise ValueError('method/budget track')
        bound=row.get('maxBodyBytes')
        if not isinstance(bound,int) or isinstance(bound,bool) or not 1<=bound<=8388608:raise ValueError('body bound')
        if re.search(r'/(?:stable|api|login|signin|signon|account|accounts|checkout|subscribe|subscription|subscriptions|payment|payments|orders|broker|auth|paywall)(?:/|$)|/tiingo/daily(?:/|$)|/(?:prices|quotes|holdings|navs|performance)(?:/|$)',decoded):
            raise ValueError('market/account URL forbidden')
        if name in initial:
            if row!=initial[name]:raise ValueError('fixed document request drift')
        else:
            derived_scope(row,scope,facts);derived+=1
        ids.add(name);urls.add(canonical);total+=bound
    if plan.get('maximumBodyBytes')!=total:raise ValueError('batch body total')
    doc=ledger['discoveredOfficialGET'];new=doc['licensedReplacement']
    events=[r for r in doc.get('events',[]) if r.get('budgetTrack')=='licensed_document']
    if (doc.get('budget')!=34 or new.get('budget')!=10 or not 15<=doc['consumed']<=34
            or not 0<=new['consumed']<=10 or doc['remaining']!=34-doc['consumed']
            or new['remaining']!=10-new['consumed'] or len(doc.get('events',[]))!=doc['consumed']
            or len(events)!=new['consumed'] or len({r['id'] for r in events})!=len(events)
            or ledger.get('sourceCompletionReceipt')!='105_LICENSED_SOURCE_USER_AUTHORIZATION_RECEIPT.json'):
        raise ValueError('current cumulative document budget')
    if len(rows)>doc['remaining'] or len(rows)>new['remaining']:raise ValueError('document budget exhausted')
    prior_derived=sum(r['id'] not in initial for r in events)
    if prior_derived+derived>4:raise ValueError('derived four-slot budget')
    return plan,{'budgetClass':'licensedDocumentGET','count':len(rows),'requestIds':[r['id'] for r in rows],
                 'priorDiscoveredConsumed':doc['consumed'],'priorLicensedConsumed':new['consumed']}

def fixed_requests(repo,batch):return validate_plan(authorization_inputs(repo,batch),batch)[0]['requests']

def verify(repo,batch,job_id,work,fixture=False):
    inputs=authorization_inputs(repo,batch);plan,reservation=validate_plan(inputs,batch);paths=batch_paths(batch)
    raw=regular(repo,paths['RECEIPT']);receipt=loads(raw);gate=loads(regular(repo,paths['GATE']))
    if (gate.get('status')!=('OFFLINE_LICENSED_DOC_FIXTURE_ONLY' if fixture else 'USER_AUTHORIZED_LICENSED_DOCUMENT_GET')
            or gate.get('batchId')!=batch or gate.get('jobId')!=job_id or gate.get('receiptSha256')!=digest(raw)):
        raise ValueError('batch gate closed')
    root=Path(work);st=root.stat()
    if (root.is_symlink() or receipt.get('nativeIdentity')!={'device':st.st_dev,'inode':st.st_ino}
            or receipt.get('approved') is not (not fixture) or receipt.get('batchId')!=batch or receipt.get('jobId')!=job_id
            or receipt.get('stage')!='QQQ-1' or receipt.get('attempt')!='C0'
            or receipt.get('maxRequests')!=len(plan['requests']) or receipt.get('requests')!=plan['requests']
            or receipt.get('budgetReservation')!=reservation or not receipt.get('userDecisionEvidence')):
        raise ValueError('receipt/native identity scope')
    sources=SOURCES|({PREFIX+'licensed_doc_fixture.py'} if fixture else set())
    if set(receipt['sources'])!=sources or set(receipt['plans'])!=set(inputs):raise ValueError('fixed input closure')
    for rel,sha in {**receipt['sources'],**receipt['plans']}.items():
        if digest(regular(repo,rel))!=sha:raise ValueError('executing source/plan identity')
    if not fixture:
        ledger=loads(inputs[BASE+'34_CAMPAIGN_NETWORK_LEDGER.json'])
        for item in (ledger['discoveredOfficialGET'],ledger['discoveredOfficialGET']['licensedReplacement']):
            if item.get('reserved')!=len(plan['requests']) or item.get('reservedJobId')!=job_id:
                raise ValueError('document reservation/job mismatch')
    return receipt
