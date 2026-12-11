"""Fixed Eastmoney identity-batch authority; standard-library metadata only."""
import hashlib
import json
from pathlib import Path
from urllib.parse import urlencode

BASE = 'docs/audits/qqq-research/'
PREFIX = 'backend/scripts/research/qqq-research/'
RECEIPT = BASE + '89_SUPPLEMENT_IDENTITY_RECEIPT.json'
GATE = BASE + '89_SUPPLEMENT_IDENTITY_GATE.json'
AUTHORIZATION_SHA256 = 'b69bd6d55894b69c0366632c55281d67e6e627a23fbb0ecc5c491f8165235b0e'
SUPPLEMENT_AUTHORIZATION_SHA256 = '2734b90ce901c52071ddb724dbeace376960fa17bfe558fc6c636e7a5431fd00'
SOURCE_NAMES = ('eastmoney_authority.py', 'eastmoney_capture.py', 'eastmoney_parse.py',
                'tls_transport.py', 'source_capture.py', 'chart_source.py')
SOURCES = {PREFIX + name for name in SOURCE_NAMES} | {'scripts/research-qqq-eastmoney-sandbox.sh'}
DIRECT_PLANS = {BASE + name for name in (
    '33_CAMPAIGN_USER_AUTHORIZATION_RECEIPT.json', '34_CAMPAIGN_NETWORK_LEDGER.json',
    '49_USER_SOURCE_AMENDMENT_RECEIPT.json', '55_EASTMONEY_SOURCE_AMENDMENT.md',
    '56_EASTMONEY_REQUESTS.json', '57_EASTMONEY_PROPOSAL_MANIFEST.json',
    '59_EASTMONEY_USER_AUTHORIZATION_RECEIPT.json', '62_EASTMONEY_IMPLEMENTATION_HANDOFF.md',
    '30_CAMPAIGN_PROPOSAL_MANIFEST.json', '48_SOURCE_AMENDMENT_PROPOSAL_MANIFEST.json',
    'SCHEME_C_FROZEN_MANIFEST.json', '83_CONSOLIDATED_SOURCE_COMPLETION_AMENDMENT.md',
    '84_CONSOLIDATED_SUPPLEMENT_SCOPE.json', '85_CONSOLIDATED_SUPPLEMENT_MANIFEST.json',
    '87_CONSOLIDATED_USER_AUTHORIZATION_RECEIPT.json', '87_AUTHORIZATION_BASELINE_LEDGER.json',
    '88_SUPPLEMENT_IDENTITY_IMPLEMENTATION_HANDOFF.md')}


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def regular(repo, relative):
    if not isinstance(relative, str) or not relative or Path(relative).is_absolute() or '..' in Path(relative).parts:
        raise ValueError('unsafe input path')
    at = Path(repo)
    for part in Path(relative).parts:
        at = at / part
        if at.is_symlink():
            raise ValueError('symlink input')
    if not at.is_file() or at.stat().st_size > 4 * 1024 * 1024:
        raise ValueError('missing/oversized input')
    return at.read_bytes()


def legacy_fixed_requests():
    result = []
    for symbol in ('QQQ', 'SPY'):
        params = {'client': 'web', 'clientType': 'webSuggest', 'clientVersion': 'lastest',
                  'keyword': symbol, 'pageIndex': '1', 'pageSize': '5'}
        result.append({'id': 'EM-' + symbol + '-identity', 'phase': 'identity', 'method': 'GET',
                       'host': 'search-codetable.eastmoney.com', 'port': 443,
                       'path': '/codetable/search/web', 'params': params, 'symbol': symbol,
                       'url': 'https://search-codetable.eastmoney.com/codetable/search/web?' + urlencode(params)})
    return result


def fixed_requests():
    result = []
    for symbol in ('QQQ', 'SPY'):
        params = {'input': symbol, 'type': '14', 'count': '10'}
        result.append({'id': 'SUP-EM-' + symbol + '-identity', 'method': 'GET',
                       'host': 'searchapi.eastmoney.com', 'port': 443, 'path': '/api/suggest/get',
                       'params': params, 'symbol': symbol, 'activation': 'after_terms_and_readiness',
                       'url': 'https://searchapi.eastmoney.com/api/suggest/get?' + urlencode(params)})
    return result


def authorization_inputs(repo):
    """Return the exact transitive, hash-verified metadata closure, never URLs from bodies."""
    inputs = {name: regular(repo, name) for name in DIRECT_PLANS}
    if digest(inputs[BASE + '59_EASTMONEY_USER_AUTHORIZATION_RECEIPT.json']) != AUTHORIZATION_SHA256:
        raise ValueError('user authorization identity')
    auth = json.loads(inputs[BASE + '59_EASTMONEY_USER_AUTHORIZATION_RECEIPT.json'])
    if auth.get('approved') is not True or auth.get('status') != 'USER_AUTHORIZED_EASTMONEY_SOURCE_AMENDMENT':
        raise ValueError('user authorization closed')
    if auth.get('eastmoneyMaximumGET') != 17 or auth.get('campaignDataMaximumGET') != 28:
        raise ValueError('user authorization budget')
    supplement_raw = inputs[BASE + '87_CONSOLIDATED_USER_AUTHORIZATION_RECEIPT.json']
    if digest(supplement_raw) != SUPPLEMENT_AUTHORIZATION_SHA256:
        raise ValueError('supplement user authorization identity')
    supplement = json.loads(supplement_raw)
    if (supplement.get('approved') is not True
            or supplement.get('status') != 'USER_AUTHORIZED_CONSOLIDATED_SOURCE_COMPLETION'
            or supplement.get('priorAuthorizationReceiptSha256') != digest(inputs[BASE + '59_EASTMONEY_USER_AUTHORIZATION_RECEIPT.json'])
            or supplement.get('marketGETMaximum') != 36 or supplement.get('newMarketGET') != 9
            or supplement.get('baselineMarketConsumed') != 13):
        raise ValueError('supplement user scope')
    if (supplement.get('proposalManifestSha256') != digest(inputs[BASE + '85_CONSOLIDATED_SUPPLEMENT_MANIFEST.json'])
            or supplement.get('baselineLedgerPath') != BASE + '87_AUTHORIZATION_BASELINE_LEDGER.json'
            or supplement.get('baselineLedgerSha256') != digest(inputs[BASE + '87_AUTHORIZATION_BASELINE_LEDGER.json'])):
        raise ValueError('supplement proposal/baseline identity')
    proposal = json.loads(inputs[BASE + '85_CONSOLIDATED_SUPPLEMENT_MANIFEST.json'])
    baseline = json.loads(inputs[BASE + '87_AUTHORIZATION_BASELINE_LEDGER.json'])
    if (proposal.get('baselineLedgerSha256') != supplement['baselineLedgerSha256']
            or proposal.get('priorAuthorizationReceiptSha256') != supplement['priorAuthorizationReceiptSha256']
            or baseline['dataGET']['consumed'] != 13 or baseline['dataGET']['budget'] != 28
            or baseline['discoveredOfficialGET']['consumed'] != 7):
        raise ValueError('supplement immutable baseline')
    links = [('57_EASTMONEY_PROPOSAL_MANIFEST.json', auth['proposalManifestSha256']),
             ('33_CAMPAIGN_USER_AUTHORIZATION_RECEIPT.json', auth['priorCampaignReceiptSha256']),
             ('49_USER_SOURCE_AMENDMENT_RECEIPT.json', auth['priorSourceAmendmentReceiptSha256'])]
    for name, expected in links:
        if digest(inputs[BASE + name]) != expected:
            raise ValueError('authorization link identity')
    campaign = json.loads(inputs[BASE + '33_CAMPAIGN_USER_AUTHORIZATION_RECEIPT.json'])
    previous = json.loads(inputs[BASE + '49_USER_SOURCE_AMENDMENT_RECEIPT.json'])
    if (campaign.get('status') != 'USER_AUTHORIZED_SERIAL_CAMPAIGN' or not campaign.get('userDecisionEvidence')
            or previous.get('approved') is not True):
        raise ValueError('prior user authority')
    if (campaign['proposalManifestSha256'] != digest(inputs[BASE + '30_CAMPAIGN_PROPOSAL_MANIFEST.json'])
            or previous['amendmentManifestSha256'] != digest(inputs[BASE + '48_SOURCE_AMENDMENT_PROPOSAL_MANIFEST.json'])
            or previous['priorCampaignReceiptSha256'] != digest(inputs[BASE + '33_CAMPAIGN_USER_AUTHORIZATION_RECEIPT.json'])):
        raise ValueError('prior manifest linkage')
    for name in ('57_EASTMONEY_PROPOSAL_MANIFEST.json', '30_CAMPAIGN_PROPOSAL_MANIFEST.json',
                 '48_SOURCE_AMENDMENT_PROPOSAL_MANIFEST.json', 'SCHEME_C_FROZEN_MANIFEST.json',
                 '85_CONSOLIDATED_SUPPLEMENT_MANIFEST.json'):
        manifest = json.loads(inputs[BASE + name])
        seen = set()
        for item in manifest['files']:
            rel = item['path']
            if rel in seen or not rel.startswith(BASE):
                raise ValueError('manifest path scope')
            seen.add(rel)
            raw = inputs.setdefault(rel, regular(repo, rel))
            if digest(raw) != item['sha256']:
                raise ValueError('manifest input identity')
    for rel, expected in auth['authorizedFiles'].items():
        if rel not in inputs or digest(inputs[rel]) != expected:
            raise ValueError('authorized document identity')
    for rel, expected in supplement['authorizedFiles'].items():
        if rel not in inputs or digest(inputs[rel]) != expected:
            raise ValueError('supplement document identity')
    plan = json.loads(inputs[BASE + '56_EASTMONEY_REQUESTS.json'])
    expected = [{k: v for k, v in row.items() if k != 'url'} for row in legacy_fixed_requests()]
    if (plan['requests'][:2] != expected or len(plan['requests']) != 17
            or len({r['id'] for r in plan['requests']}) != 17
            or plan['limits']['maximumGET'] != 17 or plan['limits']['campaignDataGETIfApproved'] != 28):
        raise ValueError('fixed identity request plan')
    scope = json.loads(inputs[BASE + '84_CONSOLIDATED_SUPPLEMENT_SCOPE.json'])
    if (scope['marketRequests'][:2] != [{k: v for k, v in row.items() if k != 'url'} for row in fixed_requests()]
            or scope['newMarketGET'] != 9 or len(scope['marketRequests']) != 9
            or scope['marketGETMaximumIfApproved'] != 36
            or scope['canonicalIdentityBindingOverrides'] != {
                'EM-QQQ-identity': 'SUP-EM-QQQ-identity', 'EM-SPY-identity': 'SUP-EM-SPY-identity',
                'EM-QQQM-identity': 'SUP-EM-QQQM-identity'}):
        raise ValueError('supplement fixed identity request/map scope')
    return inputs


def verify(repo, job_id, work, fixture=False):
    inputs = authorization_inputs(repo)
    gate_raw, receipt_raw = regular(repo, GATE), regular(repo, RECEIPT)
    gate, receipt = json.loads(gate_raw), json.loads(receipt_raw)
    status = 'OFFLINE_EASTMONEY_FIXTURE_ONLY' if fixture else 'USER_AUTHORIZED_EASTMONEY_IDENTITY_GET'
    if gate.get('status') != status or gate.get('jobId') != job_id or gate.get('receiptSha256') != digest(receipt_raw):
        raise ValueError('batch gate scope')
    if (receipt.get('approved') is not (not fixture) or receipt.get('jobId') != job_id
            or receipt.get('stage') != 'QQQ-1' or receipt.get('attempt') != 'C0'
            or receipt.get('maxRequests') != 2 or not receipt.get('userDecisionEvidence')
            or receipt.get('requests') != fixed_requests()):
        raise ValueError('batch receipt scope')
    root = Path(work)
    st = root.stat()
    if root.is_symlink() or receipt.get('nativeIdentity') != {'device': st.st_dev, 'inode': st.st_ino}:
        raise ValueError('native work identity')
    sources = SOURCES | ({PREFIX + 'eastmoney_fixture.py'} if fixture else set())
    if set(receipt['sources']) != sources or set(receipt['plans']) != set(inputs):
        raise ValueError('input closure')
    for rel, expected in {**receipt['sources'], **receipt['plans']}.items():
        if digest(regular(repo, rel)) != expected:
            raise ValueError('source/plan identity')
    reservation = {'budgetClass': 'supplementMarketGET', 'count': 2,
                   'requestIds': ['SUP-EM-QQQ-identity', 'SUP-EM-SPY-identity'],
                   'priorConsumed': 0, 'campaignConsumedBefore': 13}
    if receipt.get('budgetReservation') != reservation:
        raise ValueError('batch budget reservation')
    if not fixture:
        ledger = json.loads(inputs[BASE + '34_CAMPAIGN_NETWORK_LEDGER.json'])['dataGET']
        em = ledger['supplement']
        if (ledger['budget'] != 36 or ledger['consumed'] != 13 or ledger['reserved'] != 2
                or ledger['reservedJobId'] != job_id or em['budget'] != 9 or em['consumed'] != 0
                or em.get('reserved') != 2 or em.get('reservedJobId') != job_id):
            raise ValueError('cumulative budget reservation')
    return receipt
