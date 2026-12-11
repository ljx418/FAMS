"""Two fixed Nasdaq qualification batches; no public source schema assumptions."""
import json
from pathlib import Path
from urllib.parse import urlencode, urlsplit
from eastmoney_authority import (BASE, PREFIX, authorization_inputs as prior_inputs,
                                 digest, regular, SUPPLEMENT_AUTHORIZATION_SHA256)

BATCH_BASE = BASE + 'SUPPLEMENT_NASDAQ_BATCHES/'
USE_REVIEW = BATCH_BASE + 'USE_REVIEW.json'
SOURCES = {PREFIX + name for name in ('nasdaq_authority.py', 'nasdaq_capture.py',
           'eastmoney_authority.py', 'tls_transport.py', 'source_capture.py', 'chart_source.py')}
SOURCES.add('scripts/research-qqq-nasdaq-sandbox.sh')


def batch_dir(batch):
    if batch not in ('N001', 'N002'):
        raise ValueError('unlisted Nasdaq batch')
    return BATCH_BASE + batch + '/'


def fixed_requests(batch):
    batch_dir(batch)
    rows = []
    if batch == 'N001':
        for symbol in ('QQQ', 'SPY'):
            rows.append({'id': 'SUP-NASDAQ-' + symbol + '-nominal-anchors', 'method': 'GET',
                         'host': 'api.nasdaq.com', 'port': 443, 'path': '/api/quote/' + symbol + '/historical',
                         'params': {'assetclass': 'etf', 'fromdate': '2014-01-02', 'todate': '2014-01-03', 'limit': '10'},
                         'symbol': symbol, 'role': 'independent_price_qualification_only',
                         'activation': 'after_terms_and_readiness'})
    else:
        for symbol in ('QQQ', 'SPY'):
            rows.append({'id': 'SUP-NASDAQ-' + symbol + '-actions', 'method': 'GET',
                         'host': 'api.nasdaq.com', 'port': 443, 'path': '/api/quote/' + symbol + '/dividends',
                         'params': {'assetclass': 'etf', 'fromdate': '1999-01-01', 'todate': '2026-11-11', 'limit': '5000'},
                         'symbol': symbol, 'role': 'corporate_actions_candidate_not_complete_by_default',
                         'extraReturnedDates': 'quarantine_not_research_inputs', 'activation': 'after_terms_and_readiness'})
        rows.append({'id': 'SUP-NASDAQ-QQQ-split-candidate', 'method': 'GET', 'host': 'api.nasdaq.com',
                     'port': 443, 'path': '/api/calendar/splits', 'params': {'date': '2000-03-20'},
                     'symbolFilter': 'QQQ_only', 'candidateDateNotVerified': True,
                     'otherRows': 'sealed_provider_envelope_only_no_analysis', 'activation': 'after_terms_and_readiness'})
    return [dict(row, url='https://' + row['host'] + row['path'] + '?' + urlencode(row['params'])) for row in rows]


def validate_review(raw, fixture=False):
    review = json.loads(raw)
    if fixture:
        if (review.get('approved') is not False or review.get('synthetic') is not True
                or review.get('allowQualificationAPI') is not False
                or review.get('status') != 'SYNTHETIC_OFFLINE_USE_REVIEW'):
            raise ValueError('fixture cannot claim public use approval')
        return review
    if (review.get('approved') is not True or review.get('synthetic') is not False
            or review.get('status') != 'PUBLIC_USE_CONDITIONS_REVIEWED'
            or review.get('allowQualificationAPI') is not True or review.get('reviewer') != 'Codex'):
        raise ValueError('BLOCKED_EXTERNAL_TERMS')
    source = urlsplit(review.get('sourceURL', ''))
    if (source.scheme != 'https' or source.hostname not in ('nasdaq.com', 'www.nasdaq.com')
            or source.username is not None or source.password is not None or source.fragment
            or source.port not in (None, 443) or not source.path):
        raise ValueError('terms source URL scope')
    sha = review.get('rawSha256')
    native = review.get('sourceNativeIdentity')
    if (not isinstance(sha, str) or len(sha) != 64 or any(c not in '0123456789abcdef' for c in sha)
            or not isinstance(review.get('sourceJobId'), str) or not review['sourceJobId'].strip()
            or not isinstance(native, dict) or set(native) != {'device', 'inode'}
            or any(isinstance(x, bool) or not isinstance(x, int) or x <= 0 for x in native.values())
            or not review.get('limitations')):
        raise ValueError('actual terms evidence identity required')
    return review


def authorization_inputs(repo, batch, fixture=False, review_override=None):
    inputs = prior_inputs(repo)
    folder = batch_dir(batch)
    for rel in (BASE + '95_NASDAQ_QUALIFICATION_CAPTURE_HANDOFF.md', folder + 'PLAN.json'):
        inputs[rel] = regular(repo, rel)
    inputs[USE_REVIEW] = regular(repo, USE_REVIEW) if review_override is None else review_override
    validate_review(inputs[USE_REVIEW], fixture=fixture)
    plan = json.loads(inputs[folder + 'PLAN.json'])
    expected = [{k: v for k, v in row.items() if k != 'url'} for row in fixed_requests(batch)]
    scope = json.loads(inputs[BASE + '84_CONSOLIDATED_SUPPLEMENT_SCOPE.json'])
    scope_requests = [row for row in scope['marketRequests'] if row['id'] in {r['id'] for r in expected}]
    if (plan.get('batchId') != batch or plan.get('authorizationReceiptSha256') != SUPPLEMENT_AUTHORIZATION_SHA256
            or plan.get('requests') != expected or scope_requests != expected
            or plan.get('maxGET') != len(expected) or plan.get('maxBodyBytes') != len(expected) * 4194304
            or plan.get('retry') != 0 or plan.get('redirect') != 0
            or plan.get('rawOnly') is not True or plan.get('usageReviewRequired') is not True):
        raise ValueError('fixed Nasdaq batch plan')
    return inputs


def reservation(ledger, batch, job_id):
    rows = fixed_requests(batch)
    supplement = ledger['supplement']
    events = ledger.get('events')
    if (ledger.get('budget') != 36 or supplement.get('budget') != 9
            or not isinstance(events, list) or len(events) != ledger.get('consumed')
            or not 15 <= ledger['consumed'] <= 36 or not 2 <= supplement['consumed'] <= 9
            or len({r['id'] for r in events}) != len(events)
            or sum(r['id'].startswith('SUP-') for r in events) != supplement['consumed']
            or ledger['remaining'] != 36 - ledger['consumed']
            or supplement['remaining'] != 9 - supplement['consumed']
            or len(rows) > ledger['remaining'] or len(rows) > supplement['remaining']
            or any(r['id'] in {e['id'] for e in events} for r in rows)):
        raise ValueError('cumulative market/supplement budget or replay')
    return {'budgetClass': 'supplementMarketGET', 'count': len(rows), 'jobId': job_id,
            'requestIds': [row['id'] for row in rows], 'priorMarketConsumed': ledger['consumed'],
            'priorSupplementConsumed': supplement['consumed']}


def verify(repo, job_id, work, batch, fixture=False):
    inputs = authorization_inputs(repo, batch, fixture=fixture)
    folder = batch_dir(batch)
    receipt_raw, gate_raw = regular(repo, folder + 'RECEIPT.json'), regular(repo, folder + 'GATE.json')
    receipt, gate = json.loads(receipt_raw), json.loads(gate_raw)
    status = 'OFFLINE_NASDAQ_FIXTURE_ONLY' if fixture else 'USER_AUTHORIZED_NASDAQ_QUALIFICATION_GET'
    if (gate.get('status') != status or gate.get('jobId') != job_id or gate.get('batchId') != batch
            or gate.get('receiptSha256') != digest(receipt_raw)):
        raise ValueError('Nasdaq batch gate')
    if (receipt.get('approved') is not (not fixture) or receipt.get('jobId') != job_id
            or receipt.get('batchId') != batch or receipt.get('stage') != 'QQQ-1'
            or receipt.get('attempt') != 'C0' or receipt.get('maxRequests') != len(fixed_requests(batch))
            or receipt.get('requests') != fixed_requests(batch) or not receipt.get('userDecisionEvidence')):
        raise ValueError('Nasdaq batch receipt scope')
    root = Path(work)
    st = root.stat()
    if root.is_symlink() or receipt.get('nativeIdentity') != {'device': st.st_dev, 'inode': st.st_ino}:
        raise ValueError('native identity')
    sources = SOURCES | ({PREFIX + 'nasdaq_fixture.py'} if fixture else set())
    if set(receipt['sources']) != sources or set(receipt['plans']) != set(inputs):
        raise ValueError('Nasdaq source/plan closure')
    for rel, expected in {**receipt['sources'], **receipt['plans']}.items():
        if digest(regular(repo, rel)) != expected:
            raise ValueError('Nasdaq source/plan identity')
    ledger = json.loads(inputs[BASE + '34_CAMPAIGN_NETWORK_LEDGER.json'])['dataGET']
    expected = reservation(ledger, batch, job_id)
    if receipt.get('budgetReservation') != expected:
        raise ValueError('Nasdaq budget reservation')
    if not fixture:
        supplement = ledger['supplement']
        if (ledger.get('reserved') != len(fixed_requests(batch)) or ledger.get('reservedJobId') != job_id
                or supplement.get('reserved') != len(fixed_requests(batch))
                or supplement.get('reservedJobId') != job_id):
            raise ValueError('Nasdaq cumulative reservation binding')
    return receipt
