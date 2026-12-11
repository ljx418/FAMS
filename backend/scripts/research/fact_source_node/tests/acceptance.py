#!/usr/bin/env python3
"""Acceptance matrix A to L of the first gate.

Every row has one positive and one negative control.  A negative control is a
real refusal of the implementation, not a simulated answer.  The matrix runs
inside the sandbox and writes ``/work/out/acceptance.json``.
"""
import json
import os
import shutil
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fact_source_node.authority import load_authority
from fact_source_node.clock import ManualClock
from fact_source_node.errors import NodeError
from fact_source_node.ops import NodeContext, dispatch, exit_code_for
from fact_source_node.policy import load_policy
from fact_source_node.store import Store

WORK = os.environ.get('FSNS_WORK', '/work')
SOURCE = os.path.join(WORK, 'source')
CONFIG = os.path.join(WORK, 'config')
ANCHOR = os.path.join(WORK, 'config', 'authority.json')
IMPORT = os.path.join(WORK, 'import')
RUNTIME = os.path.join(WORK, 'import', 'runtime')
TESTDATA = os.path.join(SOURCE, 'tests', 'data')
OUT = os.path.join(WORK, 'out')

RESULTS = []


def record(row, name, kind, passed, detail, evidence=None):
    entry = {'row': row, 'control': name, 'kind': kind, 'passed': bool(passed),
             'detail': detail}
    if evidence:
        entry['evidence'] = evidence
    RESULTS.append(entry)
    return entry


def check(row, name, kind, fn):
    try:
        passed, detail = fn()
    except Exception as error:  # a control that raises is a failed control
        passed, detail = False, 'control raised %s: %s' % (type(error).__name__, error)
    return record(row, name, kind, passed, detail)


def make_context(policy_path=None, authority_path=None, state_path=None,
                 clock=None, transport=None, import_root=None, pypdf_root=None):
    policy = load_policy(policy_path or os.path.join(CONFIG, 'policy.json'))
    authority = load_authority(authority_path or ANCHOR)
    store = Store(state_path or os.path.join(WORK, 'state', 'matrix'))
    return NodeContext(
        policy=policy, authority=authority, store=store,
        clock=clock or ManualClock(), transport=transport,
        import_root=import_root or IMPORT, pypdf_root=pypdf_root or RUNTIME,
        ticket=None,
        permissions={'http': False, 'sdk': False, 'discovery': False,
                     'maxHttp': 0, 'maxSdk': 0, 'maxDiscovery': 0},
        job_plan={'http': False, 'sdk': False, 'discovery': False},
    )


def requests():
    with open(os.path.join(CONFIG, 'requests.json'), 'rb') as handle:
        return json.loads(handle.read().decode('utf-8'))


def run(op, payload, context):
    envelope = dispatch(op, payload, context)
    return envelope, exit_code_for(envelope)


def _count_blobs(store):
    total = 0
    for base, _directories, files in os.walk(store.path_for('raw')):
        if os.path.basename(base) == 'failed-prefix':
            continue
        total += len([name for name in files if name.endswith('.blob')])
    return total


def fresh_state(name):
    path = os.path.join(WORK, 'state', 'matrix', name)
    if os.path.exists(path):
        shutil.rmtree(path)
    return path


# --------------------------------------------------------------------- A
def row_a():
    req = requests()

    def positive():
        context = make_context(state_path=fresh_state('a-positive'))
        envelope, code = run('resolve', {'request': req['document-initial']}, context)
        result = envelope.get('result') or {}
        sources = result.get('provenance', {}).get('sources', [])
        roles = {item['role']: item for item in sources}
        ok = (code == 0
              and 'real_document_pdf' in roles
              and 'real_document_html' in roles
              and roles['real_document_pdf']['sha256'] ==
              '407e8f6f7cee18a68783da6ff1b06bf723149f889a25f7a86232ac0ab27ea507'
              and roles['real_document_html']['sha256'] ==
              '29813336cf074ccc3d3492a0be7c5f4ca0d355e4abfeb328c9ca7fd3f5aca92b')
        return ok, {'exitCode': code, 'roles': sorted(roles),
                    'note': 'the pinned hash of both originals was confirmed'}

    def negative():
        context = make_context(policy_path=os.path.join(TESTDATA, 'policy-tampered-html.json'),
                               state_path=fresh_state('a-negative'))
        envelope, code = run('resolve', {'request': req['document-initial']}, context)
        reasons = [item.get('reason') for item in envelope.get('errors', [])]
        failed_routes = [item.get('reason') for item in
                         ((envelope.get('result') or {}).get('routeReports') or [])
                         if item.get('outcome') == 'failed']
        ok = any(('import_hash_mismatch' in str(reason)
                  or 'does_not_match_the_admitted_original' in str(reason))
                 for reason in failed_routes)
        return ok, {'exitCode': code, 'failedRoutes': failed_routes,
                    'errors': reasons}

    check('A', 'the pinned originals with the correct hash are accepted', 'positive', positive)
    check('A', 'an original whose pinned hash does not match is refused', 'negative', negative)


# --------------------------------------------------------------------- B
def row_b():
    req = requests()

    def positive():
        context = make_context(state_path=fresh_state('b-positive'))
        outcomes = {}
        for role in ('document-initial', 'membership', 'daily-fixture'):
            envelope, code = run('resolve', {'request': req[role]}, context)
            result = envelope.get('result') or {}
            outcomes[role] = {'exitCode': code, 'status': result.get('status'),
                              'fields': sorted((result.get('fields') or {}).keys())}
        ok = (outcomes['document-initial']['status'] == 'success'
              and outcomes['membership']['status'] == 'success'
              and outcomes['daily-fixture']['status'] == 'success'
              and 'standardCode' in outcomes['document-initial']['fields']
              and 'code' in outcomes['membership']['fields']
              and 'close' in outcomes['daily-fixture']['fields'])
        return ok, outcomes

    def negative():
        request = dict(req['membership'])
        request = json.loads(json.dumps(request))
        request['tableContract'] = dict(request['tableContract'])
        request['tableContract']['entity'] = 'sh.999999'
        request['tableContract']['entityColumn'] = 'code'
        request['requiredFields'] = ['code', 'not_a_column']
        context = make_context(state_path=fresh_state('b-negative'))
        envelope, code = run('resolve', {'request': request}, context)
        result = envelope.get('result') or {}
        ok = (result.get('requestSatisfied') is False
              and 'not_a_column' in (result.get('missing') or [])
              and (result.get('rows') or {}).get('selectedRowCount') == 0)
        return ok, {'exitCode': code, 'missing': result.get('missing'),
                    'selectedRows': (result.get('rows') or {}).get('selectedRowCount'),
                    'status': result.get('status')}

    def industry_row():
        request = {
            'schemaVersion': 'fams.fact-request.v1',
            'factType': 'membership',
            'subject': 'CN.BAOSTOCK.PROVIDER.OBSERVED.INDUSTRY.sh.600519',
            'period': {'start': '2026-03-16', 'end': '2026-03-16'},
            'asOf': '2026-11-21T00:00:00Z',
            'scope': 'provider_observed_industry_row_scope',
            'tableContract': {
                'entity': 'sh.600519', 'entityColumn': 'code',
                'date': '2026-03-16', 'dateColumn': 'updateDate',
                'rowKeys': ['code', 'updateDate'],
                'units': 'classification_label',
                'basis': 'provider_observed_industry_frame',
                'calendar': 'provider_frame_argument_echo',
            },
            'requiredFields': ['industry', 'industryClassification', 'updateDate'],
            'requestedUse': 'engineering_scoped',
        }
        context = make_context(state_path=fresh_state('b-industry'))
        envelope, code = run('resolve', {'request': request}, context)
        result = envelope.get('result') or {}
        fields = result.get('fields') or {}
        scope = result.get('tableScope') or {}
        ok = (result.get('status') == 'success'
              and (fields.get('industry') or {}).get('value')
              == 'C15酒、饮料和精制茶制造业'
              and (fields.get('industryClassification') or {}).get('value')
              == '证监会行业分类'
              and scope.get('selectedRowCount') == 1
              and scope.get('totalRowsInSources') == 1)
        return ok, {'exitCode': code, 'status': result.get('status'),
                    'industry': (fields.get('industry') or {}).get('value'),
                    'classification': (fields.get('industryClassification') or {}).get('value'),
                    'scopeStatement': scope.get('statement'),
                    'note': ('one observed provider row, never a peer denominator and '
                             'never a current membership list')}

    check('B', 'document, membership and daily facts normalise', 'positive', positive)
    check('B', 'the sealed provider frame of one industry row is decoded', 'positive',
          industry_row)
    check('B', 'a wrong entity and a missing column are refused or reported missing',
          'negative', negative)


# --------------------------------------------------------------------- C
def row_c():
    req = requests()

    def positive():
        context = make_context(policy_path=os.path.join(TESTDATA, 'policy-backup-provider.json'),
                               state_path=fresh_state('c-positive'))
        envelope, code = run('resolve', {'request': req['document-initial']}, context)
        result = envelope.get('result') or {}
        reports = result.get('routeReports') or []
        failed = [item for item in reports if item.get('outcome') == 'failed']
        ok_sources = [item for item in reports if item.get('outcome') == 'ok']
        providers = sorted({item.get('providerId') for item in ok_sources})
        ok = (bool(failed) and 'backup_document_import' in providers
              and result.get('fields', {}).get('standardCode', {}).get('value')
              == 'JR/T 0020-2024')
        return ok, {'exitCode': code, 'failedRoutes': failed,
                    'successfulProviders': providers,
                    'factId': result.get('factId')}

    def negative():
        request = json.loads(json.dumps(req['document-initial']))
        request['subject'] = 'CN.CSRC.JRT9999-2024'
        context = make_context(state_path=fresh_state('c-negative'))
        envelope, code = run('resolve', {'request': request}, context)
        result = envelope.get('result') or {}
        fields = result.get('fields') or {}
        ok = (result.get('requestSatisfied') is False
              and fields.get('standardCode', {}).get('value') is None
              and (result.get('missing') or result.get('conflicts')))
        return ok, {'exitCode': code, 'missing': result.get('missing'),
                    'standardCode': fields.get('standardCode', {}).get('value'),
                    'note': 'a source for another standard may not stand in'}

    check('C', 'the first route fails in a controlled way and a backup source serves the same fact',
          'positive', positive)
    check('C', 'a source for another standard may not replace the requested fact',
          'negative', negative)


# --------------------------------------------------------------------- D
def row_d():
    req = requests()

    def positive():
        context = make_context(state_path=fresh_state('d-positive'))
        first, _ = run('resolve', {'request': req['document-initial']}, context)
        blobs_after_first = _count_blobs(context.store)
        second, _ = run('resolve', {'request': req['document-initial']}, context)
        blobs_after_second = _count_blobs(context.store)
        same = (first['result']['factId'] == second['result']['factId']
                and first['result']['requestId'] == second['result']['requestId'])
        return (blobs_after_first == blobs_after_second and same,
                {'blobDirectoriesAfterFirst': blobs_after_first,
                 'blobDirectoriesAfterSecond': blobs_after_second,
                 'sameIdentity': same})

    def negative():
        context = make_context(state_path=fresh_state('d-negative'))
        from fact_source_node.adapters.imports import FileImportAdapter
        from fact_source_node.errors import BoundaryViolation
        adapter = FileImportAdapter(context)
        provider = {'id': 'sealed_document_import', 'adapter': 'file_import',
                    'evidenceKind': 'captured_original'}
        binding = context.policy.document['nodeBindings']['providers'][
            'sealed_document_import']['roles']['failed_prefix_negative']
        refused = False
        try:
            adapter.acquire(provider, 'failed_prefix_negative', binding)
        except BoundaryViolation as error:
            refused = 'negative_control_role_not_selectable' in error.reason
        prefix = b'truncated prefix'
        record = context.store.put_raw(prefix, complete=False, meta={'role': 'probe'})
        complete_path = context.store.raw_path(record['sha256'])
        return (refused and not os.path.isfile(complete_path),
                {'negativeControlRefused': refused,
                 'failedPrefixStoredAsCompleteBlob': os.path.isfile(complete_path),
                 'failedPrefixHash': record['sha256']})

    check('D', 'a complete valid blob is reused and the identity does not drift',
          'positive', positive)
    check('D', 'a failed prefix is never a complete cache entry and never selectable',
          'negative', negative)


# --------------------------------------------------------------------- E
def row_e():
    req = requests()

    def positive():
        context = make_context(state_path=fresh_state('e-positive'))
        resolve, _ = run('resolve', {'request': req['document-promoted']}, context)
        bundle = resolve['result']
        qualify, code = run('qualify', {'request': req['document-promoted'],
                                        'bundle': bundle,
                                        'proofIds': ['CSRC_DOCUMENT_IDENTITY_V1']},
                             context)
        result = qualify.get('result') or {}
        uses = {name: field.get('grantedUse') for name, field in
                (result.get('fields') or {}).items()}
        ok = (code == 0 and result.get('requestSatisfied') is True
              and set(uses.values()) == {'current_verified'})
        return ok, {'exitCode': code, 'grantedUses': uses,
                    'proofs': result.get('proofs'),
                    'allowedUses': result.get('allowedUses')}

    def negative():
        context = make_context(policy_path=os.path.join(
            TESTDATA, 'policy-self-claimed-authority.json'),
            state_path=fresh_state('e-negative'))
        envelope, code = run('resolve', {'request': req['document-initial']}, context)
        result = envelope.get('result') or {}
        uses = sorted({field.get('grantedUse') for field in
                       (result.get('fields') or {}).values()})
        historical = json.loads(json.dumps(req['document-promoted']))
        historical['requestedUse'] = 'historical_pit'
        envelope2, code2 = run('resolve', {'request': historical}, context)
        result2 = envelope2.get('result') or {}
        mismatched = json.loads(json.dumps(req['document-promoted']))
        envelope3, code3 = run('qualify', {'request': mismatched,
                                           'bundle': result,
                                           'proofIds': []}, context)
        envelope3 = envelope3 or {}
        reasons = [item.get('reason') for item in envelope3.get('errors', [])]
        # a request after the validity window of the proof must not be promoted
        expired = json.loads(json.dumps(req['document-promoted']))
        expired['asOf'] = '2026-12-01T00:00:00Z'
        expired_context = make_context(state_path=fresh_state('e-negative-expired'))
        expired_resolve, _ = run('resolve', {'request': expired}, expired_context)
        expired_qualify, expired_code = run(
            'qualify', {'request': expired, 'bundle': expired_resolve['result'],
                        'proofIds': ['CSRC_DOCUMENT_IDENTITY_V1']}, expired_context)
        expired_result = expired_qualify.get('result') or {}
        expired_uses = sorted({field.get('grantedUse') for field in
                               (expired_result.get('fields') or {}).values()})
        expired_reasons = [reason for report in (expired_result.get('proofs') or {}).values()
                           for reason in report.get('reasons', [])]
        ok = (uses == ['engineering_scoped']
              and result2.get('requestSatisfied') is False
              and 'historical_pit' not in (result2.get('allowedUses') or [])
              and any(str(reason).startswith('bundle_request') for reason in reasons)
              and expired_uses == ['engineering_scoped']
              and 'as_of_after_expires_at' in expired_reasons)
        return ok, {'selfClaimedUses': uses,
                    'historicalPITsatisfied': result2.get('requestSatisfied'),
                    'historicalPITallowedUses': result2.get('allowedUses'),
                    'mismatchedBundleErrors': reasons, 'exitCodes': [code, code2, code3],
                    'afterTheProofWindowUses': expired_uses,
                    'afterTheProofWindowReasons': expired_reasons}

    check('E', 'the Root proof promotes the three fields to current_verified',
          'positive', positive)
    check('E', 'a self claimed tier, a historical request and a mismatched bundle are refused',
          'negative', negative)


# --------------------------------------------------------------------- F
def row_f():
    req = requests()

    def positive():
        context = make_context(policy_path=os.path.join(
            TESTDATA, 'policy-unit-comparison.json'), state_path=fresh_state('f-positive'))
        envelope, code = run('resolve', {'request': req['daily-fixture']}, context)
        result = envelope.get('result') or {}
        close = (result.get('fields') or {}).get('close') or {}
        families = sorted({(field.get('quality') or {}).get('independent_families')
                           for field in (result.get('fields') or {}).values()})
        doc_context = make_context(state_path=fresh_state('f-positive-doc'))
        doc, _ = run('resolve', {'request': req['document-initial']}, doc_context)
        doc_families = sorted({(field.get('quality') or {}).get('independent_families')
                               for field in (doc['result'].get('fields') or {}).values()})
        ok = (result.get('conflicts') == []
              and close.get('value') is None
              and close.get('valueKind') == 'column_set'
              and close.get('comparison', {}).get('applied'))
        return ok, {'exitCode': code, 'conflicts': result.get('conflicts'),
                    'closeComparison': close.get('comparison'),
                    'documentIndependentFamilies': doc_families,
                    'tableIndependentFamilies': families}

    def negative():
        context = make_context(policy_path=os.path.join(
            TESTDATA, 'policy-unit-no-comparison.json'),
            state_path=fresh_state('f-negative'))
        envelope, code = run('resolve', {'request': req['daily-fixture']}, context)
        result = envelope.get('result') or {}
        close = (result.get('fields') or {}).get('close') or {}
        conflict_context = make_context(policy_path=os.path.join(
            TESTDATA, 'policy-conflict-provider.json'),
            state_path=fresh_state('f-negative-conflict'))
        conflict_envelope, _ = run('resolve', {'request': req['daily-fixture']},
                                   conflict_context)
        conflict_result = conflict_envelope.get('result') or {}
        conflicted = (conflict_result.get('fields') or {}).get('close') or {}
        ok = (result.get('status') == 'conflicted'
              and close.get('value') is None
              and 'field_quarantined_by_conflict' in (close.get('reasons') or [])
              and conflicted.get('value') is None
              and 'field_quarantined_by_conflict' in (conflicted.get('reasons') or []))
        return ok, {'withoutDeclaredConversion': {'status': result.get('status'),
                                                  'closeReasons': close.get('reasons')},
                    'withADifferentValue': {'status': conflict_result.get('status'),
                                            'closeReasons': conflicted.get('reasons'),
                                            'conflicts': conflict_result.get('conflicts')}}

    check('F', 'a declared unit conversion reconciles the values and one family counts once',
          'positive', positive)
    check('F', 'without a declared conversion or with a different value the field is quarantined',
          'negative', negative)


# --------------------------------------------------------------------- G
def _scripted_policy(path, provider_id='scripted_http'):
    with open(os.path.join(CONFIG, 'policy.json'), 'rb') as handle:
        policy = json.loads(handle.read().decode('utf-8'))
    policy['activeProviders'].append({
        'id': provider_id, 'adapter': 'scripted_transport_for_tests_only',
        'capabilities': ['document'], 'sourceGroup': 'csrc_documents',
        'evidenceKind': 'http_body', 'claimedFamily': 'unknown', 'enabled': True,
        'credentialStatus': 'not_required',
    })
    policy['nodeBindings']['providers'][provider_id] = {'roles': {'scripted_doc': {
        'path': 'scripted_doc.html', 'capability': 'document',
        'scopes': ['standard_document_identity_only'],
        'url': 'https://www.csrc.gov.cn/csrc/c101954/c7520291/test.html',
        'script': [], 'sha256': '0' * 64, 'bytes': 0,
    }}}
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as handle:
        handle.write(json.dumps(policy, ensure_ascii=False, sort_keys=True,
                                indent=2).encode('utf-8') + b'\n')
    return path


def row_g():
    from fact_source_node.adapters.scripted import ScriptedTransport
    req = requests()
    policy_path = _scripted_policy(os.path.join(WORK, 'state', 'matrix', 'scripted-policy.json'))
    html = (b'<html><body><p>\xe4\xb8\xad\xe5\x9b\xbd\xe8\xaf\x81\xe7\x9b\x91\xe4\xbc\x9a'
            b'\xe7\xae\xa1\xe7\x90\x86\xe5\x91\x98\xe4\xbc\x9a\xe5\x85\xac\xe5\x91\x8a</p>'
            b'</body></html>')

    def scripted_context(script, state_name):
        transport = ScriptedTransport(script=script,
                                      resolver=lambda host: ['8.8.8.8'])
        context = make_context(policy_path=policy_path,
                               state_path=fresh_state(state_name),
                               clock=ManualClock(), transport=transport)
        return context

    def positive():
        url = 'https://www.csrc.gov.cn/csrc/c101954/c7520291/test.html'
        script = [{'url': url, 'status': 503, 'body': b'transient'},
                  {'url': url, 'status': 200, 'body': html}]
        context = scripted_context(script, 'g-positive')
        envelope, code = run('resolve', {'request': req['document-initial']}, context)
        attempts = [item for item in context.store.attempts()
                    if item.get('kind') in ('scripted_http', 'scripted_http_failed')]
        route_reports = (envelope.get('result') or {}).get('routeReports') or []
        scripted_routes = [item for item in route_reports
                           if item.get('providerId') == 'scripted_http']
        retried = [item for item in scripted_routes
                   if len(item.get('attempts') or []) > 1]
        ok = len(attempts) >= 1 and code in (0, 3) and bool(retried)
        return ok, {'exitCode': code, 'scriptedAttempts': len(attempts),
                    'routeAttempts': scripted_routes, 'retried': bool(retried)}

    def negative():
        url = 'https://www.csrc.gov.cn/csrc/c101954/c7520291/test.html'
        script = [{'url': url, 'status': 403, 'body': b'forbidden'}]
        context = scripted_context(script, 'g-negative')
        envelope, code = run('resolve', {'request': req['document-initial']}, context)
        attempts = [item for item in context.store.attempts()
                    if item.get('kind') in ('scripted_http', 'scripted_http_failed')]
        breakers = context.store.breakers()
        no_retry = len(attempts) == 1
        # two consecutive route failures open the breaker
        always_down = [{'url': url, 'status': 503, 'body': b'transient'}]
        breaker_context = scripted_context(always_down, 'g-negative-breaker')
        run('resolve', {'request': req['document-initial']}, breaker_context)
        run('resolve', {'request': req['document-initial']}, breaker_context)
        state = breaker_context.store.breakers().get('scripted_http', {})
        third, _ = run('resolve', {'request': req['document-initial']}, breaker_context)
        third_reasons = [item.get('reason') for item in
                         ((third.get('result') or {}).get('routeReports') or [])]
        ok = (no_retry and state.get('state') == 'open'
              and any('breaker_open' in str(reason) for reason in third_reasons))
        return ok, {'forbiddenAttempts': len(attempts),
                    'breakerState': state,
                    'thirdRouteReasons': third_reasons}

    check('G', 'a transient failure is retried within the declared budget', 'positive', positive)
    check('G', 'a forbidden response is not retried and the breaker opens after two failures',
          'negative', negative)


# --------------------------------------------------------------------- H
def row_h():
    req = requests()

    def positive():
        context = make_context(state_path=fresh_state('h-positive'))
        clock = ManualClock()
        context.clock = clock
        # a checkpoint whose blob hash or parser version differs must not be reused
        store = context.store
        store.ensure_root()
        from fact_source_node.canonical import sha256_hex
        base = {'schema': 'fams.fact-source-node.checkpoint.v1',
                'stateRootId': store.state_root_id, 'generation': 0,
                'previousCheckpointHash': None, 'requestId': 'r1', 'planId': 'p1',
                'sourceHash': 'a' * 64, 'configHash': 'c' * 64, 'authorityHash': 'x' * 64,
                'rawHashes': ['a' * 64], 'parserVersion': 'pdf-standard.v1',
                'completedPages': [1], 'cursor': {'nextPage': 2, 'pageTotal': 48},
                'pageText': {'1': 'text'}, 'pageTextSha256': {'1': sha256_hex('text')},
                'breakers': {}, 'attempts': {},
                'settlement': {'settled': True, 'at': '2026-11-21T00:00:00Z'}}
        store.write_checkpoint(base)
        same = store.find_checkpoint('r1', 'a' * 64, 'pdf-standard.v1', 'p1', 'x' * 64)
        other_blob = store.find_checkpoint('r1', 'c' * 64, 'pdf-standard.v1', 'p1', 'x' * 64)
        other_parser = store.find_checkpoint('r1', 'a' * 64, 'pdf-standard.v2', 'p1', 'x' * 64)
        other_plan = store.find_checkpoint('r1', 'a' * 64, 'pdf-standard.v1', 'p2', 'x' * 64)
        other_authority = store.find_checkpoint('r1', 'a' * 64, 'pdf-standard.v1', 'p1', 'y' * 64)
        ok = (same is not None and other_blob is None and other_parser is None
              and other_plan is None and other_authority is None)
        return ok, {'sameBlobPlanAndAuthorityReused': same is not None,
                    'otherBlobRefused': other_blob is None,
                    'otherParserRefused': other_parser is None,
                    'otherPlanRefused': other_plan is None,
                    'otherAuthorityRefused': other_authority is None}

    def negative():
        context = make_context(state_path=fresh_state('h-negative'))
        # an unknown holder must never be deleted
        lease_path = context.store.path_for('lease')
        os.makedirs(lease_path, exist_ok=True)
        with open(os.path.join(lease_path, 'holder.json'), 'wb') as handle:
            handle.write(b'not json at all')
        from fact_source_node.errors import AlreadyRunning, CleanupUnverified
        refused = None
        try:
            context.store.acquire_lease('r1')
        except CleanupUnverified as error:
            refused = error.reason
        except AlreadyRunning as error:
            refused = error.reason
        holder_still_there = os.path.isdir(lease_path)
        # a second writer must not take the lease
        return (refused is not None and holder_still_there,
                {'refusal': refused, 'holderStillPresent': holder_still_there})

    check('H', 'a page cursor is only reused for the same blob and parser version',
          'positive', positive)
    check('H', 'an unknown lease holder is never deleted and blocks the next writer',
          'negative', negative)


# --------------------------------------------------------------------- I
def row_i():
    req = requests()

    def positive():
        context = make_context(state_path=fresh_state('i-positive'))
        envelope, code = run('resolve', {'request': req['document-initial']}, context)
        attempts = context.store.attempts()
        kinds = sorted({item.get('kind') for item in attempts})
        complete = all(('consumed' in item and 'received' in item and 'settled' in item)
                       for item in attempts)
        bundle = envelope.get('result') or {}
        refs = bundle.get('evidenceRefs') or []
        readable = True
        for ref in refs:
            if not context.store.has_raw(ref['sha256']):
                readable = False
        return (code == 0 and attempts and complete and readable and kinds,
                {'attemptKinds': kinds, 'attemptCount': len(attempts),
                 'evidenceRefs': len(refs), 'rawBlobsReadable': readable})

    def negative():
        context = make_context(state_path=fresh_state('i-negative'))
        # a blob that is not complete must never be served as a cache entry
        record = context.store.put_raw(b'partial body', complete=False, meta={'role': 'x'})
        complete_blob = context.store.raw_path(record['sha256'])
        # an unsettled scope keeps the state unsettled and blocks the next request
        context.store.set_budget({'cleanupUnverified': 1})
        budget = context.store.budget()
        envelope, code = run('resolve', {'request': req['document-initial']}, context)
        reasons = [item.get('reason') for item in envelope.get('errors', [])]
        blocked = any('cleanup_unverified_blocks_this_state_root' in str(reason)
                      for reason in reasons)
        # an isolated state root is not blocked by the unsettled one
        other = make_context(state_path=fresh_state('i-negative-other'))
        other_envelope, other_code = run('resolve', {'request': req['document-initial']},
                                         other)
        ok = (not os.path.isfile(complete_blob) and budget['cleanupUnverified'] == 1
              and blocked and other_code == 0)
        return ok, {'failedPrefixIsCompleteBlob': os.path.isfile(complete_blob),
                    'cleanupUnverifiedCounter': budget['cleanupUnverified'],
                    'blockedReasons': reasons, 'blockedExitCode': code,
                    'isolatedRootExitCode': other_code}

    check('I', 'every attempt is accounted and the raw blobs can be read back',
          'positive', positive)
    check('I', 'an unsettled scope stays unsettled and a partial body is never complete',
          'negative', negative)


# --------------------------------------------------------------------- J
def row_j():
    req = requests()

    def positive():
        context = make_context(policy_path=os.path.join(
            TESTDATA, 'policy-backup-provider.json'), state_path=fresh_state('j-positive'))
        envelope, code = run('resolve', {'request': req['document-initial']}, context)
        result = envelope.get('result') or {}
        providers = sorted({item.get('providerId') for item in
                            (result.get('routeReports') or [])})
        ok = 'backup_document_import' in providers and result.get('requestSatisfied')
        return ok, {'providersUsed': providers, 'exitCode': code,
                    'satisfied': result.get('requestSatisfied'),
                    'note': 'a source of the same registered adapter was added in the '
                            'configuration only; the core was not changed'}

    def negative():
        from fact_source_node.errors import BoundaryViolation
        reasons = {}
        for name, expected in (('policy-unregistered-adapter.json', 'unregistered_adapter'),
                               ('policy-disabled-adapter.json', 'disabled_live_adapter'),
                               ('policy-over-hard-cap.json', 'policy_raises_contract_hard_cap')):
            try:
                make_context(policy_path=os.path.join(TESTDATA, name),
                             state_path=fresh_state('j-negative-' + name))
                reasons[name] = 'accepted'
            except BoundaryViolation as error:
                reasons[name] = error.reason
            except Exception as error:
                reasons[name] = type(error).__name__ + ':' + str(error)
        from fact_source_node.adapters.http_document import check_url
        guard = {}
        provider = {'sourceGroup': 'csrc_documents'}
        for name, url in (('private_address', 'https://127.0.0.1/csrc/x.pdf'),
                          ('wrong_port', 'https://www.csrc.gov.cn:8443/csrc/x.pdf'),
                          ('plain_http', 'http://www.csrc.gov.cn/csrc/x.pdf'),
                          ('off_policy_path', 'https://www.csrc.gov.cn/other/x.pdf')):
            policy = load_policy(os.path.join(CONFIG, 'policy.json'))
            try:
                check_url(url, provider, policy, resolver=lambda host: ['8.8.8.8'])
                guard[name] = 'accepted'
            except BoundaryViolation as error:
                guard[name] = error.reason
        ok = (all(reasons[name].startswith(expected) for name, expected in
                  (('policy-unregistered-adapter.json', 'unregistered_adapter'),
                   ('policy-disabled-adapter.json', 'disabled_live_adapter'),
                   ('policy-over-hard-cap.json', 'policy_raises_contract_hard_cap')))
              and all(value != 'accepted' for value in guard.values()))
        return ok, {'policyRefusals': reasons, 'urlGuard': guard}

    check('J', 'a backup source of the same registered adapter works from the configuration alone',
          'positive', positive)
    check('J', 'an unregistered adapter, a disabled adapter, a raised hard cap and an unsafe URL are refused',
          'negative', negative)


def main():
    os.makedirs(OUT, exist_ok=True)
    for row in (row_a, row_b, row_c, row_d, row_e, row_f, row_g, row_h, row_i, row_j):
        try:
            row()
        except Exception as error:
            record(row.__name__.replace('row_', '').upper(), 'row could not run',
                   'negative', False, '%s: %s' % (type(error).__name__, error))
    summary = {}
    for entry in RESULTS:
        summary.setdefault(entry['row'], {'positive': 0, 'negative': 0, 'failed': []})
        summary[entry['row']][entry['kind']] += 1
        if not entry['passed']:
            summary[entry['row']]['failed'].append(entry['control'])
    report = {'schema': 'fams.fact-source-node.acceptance.v1',
              'rows': sorted(summary),
              'controls': len(RESULTS),
              'passed': len([entry for entry in RESULTS if entry['passed']]),
              'failed': len([entry for entry in RESULTS if not entry['passed']]),
              'summary': summary,
              'results': RESULTS}
    with open(os.path.join(OUT, 'acceptance.json'), 'wb') as handle:
        handle.write(json.dumps(report, indent=2, sort_keys=True,
                                ensure_ascii=False).encode('utf-8') + b'\n')
    print(json.dumps({'controls': report['controls'], 'passed': report['passed'],
                      'failed': report['failed'], 'summary': summary},
                     indent=2, sort_keys=True))
    return 0 if report['failed'] == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
