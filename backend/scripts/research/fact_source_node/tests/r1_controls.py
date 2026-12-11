#!/usr/bin/env python3
"""The controls of the nine findings M1 to M9.

Every control exercises the implementation that ships.  A negative control is a
real refusal; a positive control proves the behaviour that the contract asks
for.  The findings are addressed one at a time, so that a refusal can be
attributed to exactly one cause.
"""
import copy
import hashlib
import io
import json
import os
import subprocess
import sys
import tarfile

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fact_source_node.adapters.base import SourceResult
from fact_source_node.adapters.http_document import HttpDocumentAdapter, HttpResponse
from fact_source_node.authority import load_authority
from fact_source_node.clock import ManualClock
from fact_source_node.errors import BoundaryViolation, NodeError, Unavailable
from fact_source_node.ops import NodeContext, dispatch, exit_code_for
from fact_source_node.policy import load_policy
from fact_source_node.qualify import build_bundle
from fact_source_node.protocol import normalize_request
from fact_source_node.store import Store

WORK = os.environ.get('FSNS_WORK', '/work')
SOURCE = os.path.join(WORK, 'source')
CONFIG = os.path.join(WORK, 'config')
ANCHOR = os.path.join(WORK, 'config', 'authority.json')
IMPORT = os.path.join(WORK, 'import')
RUNTIME = os.path.join(WORK, 'import', 'runtime')
TESTDATA = os.path.join(SOURCE, 'tests', 'data')

RESULTS = []


def record(finding, control, kind, passed, detail):
    RESULTS.append({'finding': finding, 'control': control, 'kind': kind,
                     'passed': bool(passed), 'detail': detail})


def check(finding, control, kind, fn):
    try:
        passed, detail = fn()
    except Exception as error:
        passed, detail = False, '%s: %s' % (type(error).__name__, error)
    record(finding, control, kind, passed, detail)
    return passed


def context(name, policy_path=None, state_path=None, clock=None, transport=None):
    policy = load_policy(policy_path or os.path.join(CONFIG, 'policy.json'))
    authority = load_authority(ANCHOR)
    store = Store(state_path or os.path.join(WORK, 'checks', name))
    return NodeContext(policy=policy, authority=authority, store=store,
                       clock=clock or ManualClock(), transport=transport,
                       import_root=IMPORT, pypdf_root=RUNTIME)


def requests():
    with open(os.path.join(CONFIG, 'requests.json'), 'rb') as handle:
        return json.loads(handle.read().decode('utf-8'))


def run(op, payload, ctx):
    envelope = dispatch(op, payload, ctx)
    return envelope, exit_code_for(envelope)


# ------------------------------------------------------------------- M1
def m1_controls():
    def import_root_fixed():
        sys.path.insert(0, SOURCE)
        import ENTRY as entry
        with open(os.path.join(CONFIG, 'policy.json'), 'rb') as handle:
            document = json.loads(handle.read().decode('utf-8'))
        document['nodeBindings']['importRoot'] = '/tmp/somewhere-else'
        path = os.path.join(WORK, 'checks', 'm1-policy.json')
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'wb') as handle:
            handle.write(json.dumps(document, ensure_ascii=False, sort_keys=True,
                                    indent=2).encode('utf-8'))
        refused = False
        reason = ''
        try:
            entry.build_context({'policy': path, 'authority': ANCHOR,
                                 'state': os.path.join(WORK, 'checks', 'm1-entry')})
        except BoundaryViolation as error:
            refused = True
            reason = error.reason
        return (refused and reason == 'the_import_root_is_not_the_fixed_one',
                {'reason': reason})

    def archive_refuses_a_link():
        sys.path.insert(0, os.path.join(SOURCE, 'tools'))
        import bootstrap
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode='w') as archive:
            info = tarfile.TarInfo('payload/import/x.raw')
            info.type = tarfile.SYMTYPE
            info.linkname = '/etc/passwd'
            info.size = 0
            archive.addfile(info)
        buffer.seek(0)
        with tarfile.open(fileobj=buffer, mode='r') as archive:
            refused = False
            reason = ''
            try:
                bootstrap.read_members('/dev/null')
            except Exception:
                refused = True
        # the archive with a link member must be refused by the member reader
        path = os.path.join(WORK, 'checks', 'm1-link.tar')
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'wb') as handle:
            handle.write(buffer.getvalue())
        try:
            bootstrap.read_members(path)
            refused = False
            reason = 'accepted'
        except bootstrap.Refused as error:
            refused = True
            reason = error.args[0]
        return refused, {'reason': reason}

    def admitted_hash_wins_over_the_binding():
        ctx = context('m1-admission')
        binding = copy.deepcopy(ctx.policy.document['nodeBindings']['providers'][
            'sealed_document_import']['roles']['real_document_html'])
        binding['sha256'] = '0' * 64
        provider = {'id': 'sealed_document_import', 'adapter': 'file_import',
                    'evidenceKind': 'captured_original'}
        from fact_source_node.adapters.imports import FileImportAdapter
        refused = False
        try:
            FileImportAdapter(ctx).acquire(provider, 'real_document_html', binding)
        except BoundaryViolation as error:
            refused = 'admitted_original' in error.reason
        return refused, {'refused': refused}

    check('M1', 'the import root is the fixed one and an editable profile cannot move it',
          'negative', import_root_fixed)
    check('M1', 'the archive refuses a link member before anything is unpacked',
          'negative', archive_refuses_a_link)
    check('M1', 'an editable binding cannot re-sign an admitted original',
          'negative', admitted_hash_wins_over_the_binding)


# ------------------------------------------------------------------- M2
def m2_controls():
    def authority_is_bound():
        path = os.path.join(WORK, 'checks', 'm2-authority.json')
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(ANCHOR, 'rb') as handle:
            raw = handle.read()
        with open(path, 'wb') as handle:
            handle.write(raw.replace(b'CN.CSRC.JRT0020-2024', b'CN.CSRC.JRT0020-2025'))
        refused = False
        reason = ''
        try:
            load_authority(path)
        except BoundaryViolation as error:
            refused = True
            reason = error.reason
        return refused, {'reason': reason}

    def proof_must_bind_the_root_request():
        ctx = context('m2-binding')
        req = requests()['document-promoted']
        moved = copy.deepcopy(req)
        moved['period'] = {'start': '2024-11-21', 'end': '2024-11-21'}
        envelope, code = run('resolve', {'request': moved}, ctx)
        bundle = envelope.get('result')
        qualify, qualify_code = run('qualify', {
            'request': moved, 'bundle': bundle,
            'proofIds': ['CSRC_DOCUMENT_IDENTITY_V1']}, ctx)
        result = qualify.get('result') or {}
        proof = (result.get('proofs') or {}).get('CSRC_DOCUMENT_IDENTITY_V1') or {}
        uses = sorted({field.get('grantedUse') for field in
                       (result.get('fields') or {}).values()})
        return (proof.get('boundToRequest') is False
                and proof.get('promotable') is False
                and 'current_verified' not in uses,
                {'boundToRequest': proof.get('boundToRequest'),
                 'bindingReason': proof.get('bindingReason'),
                 'promotable': proof.get('promotable'),
                 'grantedUses': uses})

    def two_families_are_counted():
        ctx = context('m2-families')
        proof = ctx.authority.proof('CSRC_DOCUMENT_IDENTITY_V1')
        declared = dict(proof['fields'])
        sources = []
        for role, family in (('real_document_pdf', 'FAMILY_ONE'),
                              ('real_document_html', 'FAMILY_TWO')):
            observations = [{'field': field, 'value': value,
                             'pairedCode': 'JR/T 0020-2024',
                             'method': 'pdf_issue_and_effective_line'
                             if field == 'effectiveDate' else 'fixture_observation',
                             'locator': {'kind': 'fixture'}}
                            for field, value in declared.items()]
            trusted = ctx.authority.trusted_role(role) or {}
            sources.append(SourceResult('fixture', 'file_import', 'captured_original',
                                        role, {'sha256': trusted.get('sha256'),
                                               'complete': True},
                                        parsed={'observations': observations,
                                                'text': ' '.join(
                                                    ctx.authority.document_anchors[role]['contains'])},
                                        family=family, family_verified=True))
        req = copy.deepcopy(requests()['document-promoted'])
        bundle = build_bundle(normalize_request(req), sources, ctx,
                              proof_ids=['CSRC_DOCUMENT_IDENTITY_V1'])
        families = sorted({field['quality']['independent_families']
                           for field in bundle['fields'].values()})
        same = []
        for role in ('real_document_pdf', 'real_document_html'):
            observations = [{'field': field, 'value': value,
                             'pairedCode': 'JR/T 0020-2024',
                             'method': 'pdf_issue_and_effective_line'
                             if field == 'effectiveDate' else 'fixture_observation',
                             'locator': {'kind': 'fixture'}}
                            for field, value in declared.items()]
            trusted = ctx.authority.trusted_role(role) or {}
            same.append(SourceResult('fixture', 'file_import', 'captured_original',
                                     role, {'sha256': trusted.get('sha256'),
                                            'complete': True},
                                     parsed={'observations': observations,
                                             'text': ' '.join(
                                                 ctx.authority.document_anchors[role]['contains'])},
                                     family='ONE_FAMILY', family_verified=True))
        same_bundle = build_bundle(normalize_request(req), same, ctx,
                                   proof_ids=['CSRC_DOCUMENT_IDENTITY_V1'])
        same_families = sorted({field['quality']['independent_families']
                                for field in same_bundle['fields'].values()})
        unknown = []
        for role in ('real_document_pdf', 'real_document_html'):
            observations = [{'field': field, 'value': value,
                             'pairedCode': 'JR/T 0020-2024',
                             'method': 'pdf_issue_and_effective_line'
                             if field == 'effectiveDate' else 'fixture_observation',
                             'locator': {'kind': 'fixture'}}
                            for field, value in declared.items()]
            trusted = ctx.authority.trusted_role(role) or {}
            unknown.append(SourceResult('fixture', 'file_import', 'captured_original',
                                        role, {'sha256': trusted.get('sha256'),
                                               'complete': True},
                                        parsed={'observations': observations,
                                                'text': ' '.join(
                                                    ctx.authority.document_anchors[role]['contains'])},
                                        family='unknown', family_verified=False))
        unknown_bundle = build_bundle(normalize_request(req), unknown, ctx,
                                      proof_ids=['CSRC_DOCUMENT_IDENTITY_V1'])
        unknown_families = sorted({str(field['quality']['independent_families'])
                                    for field in unknown_bundle['fields'].values()})
        return (families == [2] and same_families == [1] and unknown_families == ['unknown'],
                {'twoVerifiedFamilies': families, 'sameFamily': same_families,
                 'unknownFamily': unknown_families,
                 'note': 'the fixture lives in the isolated test namespace only'})

    def unproved_field_keeps_the_request_unsatisfied():
        ctx = context('m2-unproved')
        req = copy.deepcopy(requests()['document-promoted'])
        req['requiredFields'] = sorted(req['requiredFields'] + ['extraUnproved'])
        envelope, code = run('resolve', {'request': req}, ctx)
        result = envelope.get('result') or {}
        proof = ctx.authority.proof('CSRC_DOCUMENT_IDENTITY_V1')
        declared = dict(proof['fields'])
        from fact_source_node.ops import _rebuild_sources
        sources = _rebuild_sources(result, ctx)
        for source in sources:
            source.parsed['observations'].append({
                'field': 'extraUnproved', 'value': 'SYNTHETIC',
                'pairedCode': 'JR/T 0020-2024', 'method': 'fixture_observation',
                'locator': {'kind': 'fixture'}})
        bundle = build_bundle(normalize_request(req), sources, ctx,
                              proof_ids=['CSRC_DOCUMENT_IDENTITY_V1'])
        uses = {name: field['grantedUse'] for name, field in bundle['fields'].items()}
        return (bundle['requestSatisfied'] is False
                and uses.get('extraUnproved') == 'engineering_scoped'
                and uses.get('title') == 'current_verified',
                {'grantedUses': uses, 'requestSatisfied': bundle['requestSatisfied']})

    check('M2', 'the runtime authority is bound to the hash the Root pinned',
          'negative', authority_is_bound)
    check('M2', 'a proof that does not bind the Root fact, scope and period cannot promote',
          'negative', proof_must_bind_the_root_request)
    check('M2', 'two verified families are counted as two, one family as one and an unknown as none',
          'positive', two_families_are_counted)
    check('M2', 'a field the proof does not declare keeps the request unsatisfied',
          'negative', unproved_field_keeps_the_request_unsatisfied)


# ------------------------------------------------------------------- M3
def m3_controls():
    def missing_entity_column():
        ctx = context('m3-entity')
        req = copy.deepcopy(requests()['daily-fixture'])
        req['requiredFields'] = ['close', 'date', 'label']
        req['tableContract']['entity'] = 'MISSING.ENTITY'
        table = {'parser': 'table.v1', 'schema': ['close', 'date', 'label'],
                 'rows': [{'close': {'value': '10'}, 'date': {'value': '2026-03-16'},
                            'label': {'value': 'SYNTHETIC_FIXTURE'}}]}
        source = SourceResult('fixture', 'json_table', 'import', 'fixture',
                               {'sha256': 'a' * 64, 'complete': True},
                               parsed={'table': table})
        bundle = build_bundle(normalize_request(req), [source], ctx)
        return (bundle['requestSatisfied'] is False
                and bundle['status'] != 'success',
                {'status': bundle['status'], 'notes': bundle.get('notes')})

    def a_wrong_document_does_not_substitute():
        ctx = context('m3-wrong-document')
        req = copy.deepcopy(requests()['document-initial'])
        req['subject'] = 'CN.CSRC.JRT9999-2024'
        envelope, code = run('resolve', {'request': req}, ctx)
        result = envelope.get('result') or {}
        fields = result.get('fields') or {}
        return (result.get('requestSatisfied') is False
                and (fields.get('standardCode') or {}).get('value') is None,
                {'status': result.get('status'), 'missing': result.get('missing')})

    def a_basis_that_does_not_match():
        ctx = context('m3-basis')
        req = copy.deepcopy(requests()['daily-fixture'])
        req['tableContract']['basis'] = 'a_basis_the_source_does_not_declare'
        envelope, code = run('resolve', {'request': req}, ctx)
        result = envelope.get('result') or {}
        return (result.get('requestSatisfied') is False,
                {'status': result.get('status'), 'notes': result.get('notes')})

    def a_csv_row_with_too_many_cells():
        from fact_source_node.parsers import tables
        refused = False
        reason = ''
        try:
            tables.parse_csv_table(b'a,b\n1,2,3\n')
        except Unavailable as error:
            refused = True
            reason = error.reason
        return refused, {'reason': reason}

    def an_illegal_cell_rejects_its_row():
        from fact_source_node.parsers import tables
        table = tables.parse_csv_table(b'date,entity,close\n2026-03-16,SYN.A,not-a-number\n',
                                       {'close': 'decimal'})
        return (table['rowCount'] == 0 and table['rejectedRows'],
                {'rowCount': table['rowCount'], 'rejectedRows': table['rejectedRows']})

    check('M3', 'a declared entity whose column is absent never satisfies the request',
          'negative', missing_entity_column)
    check('M3', 'a document that does not describe the requested subject never substitutes',
          'negative', a_wrong_document_does_not_substitute)
    check('M3', 'a basis that the source does not declare never satisfies the request',
          'negative', a_basis_that_does_not_match)
    check('M3', 'a CSV row with more cells than the header is refused',
          'negative', a_csv_row_with_too_many_cells)
    check('M3', 'a cell that does not match the declared type rejects its row',
          'negative', an_illegal_cell_rejects_its_row)


# ------------------------------------------------------------------- M4
def m4_controls():
    def a_poisoned_cache_entry_is_refused():
        from fact_source_node.adapters.imports import FileImportAdapter
        ctx = context('m4-poison')
        binding = copy.deepcopy(ctx.policy.document['nodeBindings']['providers'][
            'sealed_document_import']['roles']['real_document_html'])
        provider = {'id': 'sealed_document_import', 'adapter': 'file_import',
                    'evidenceKind': 'captured_original'}
        adapter = FileImportAdapter(ctx)
        data, record, media = adapter._read(provider, 'real_document_html', binding)
        target = ctx.store.raw_path(record['sha256'])
        with open(target, 'wb') as handle:
            handle.write(b'X' + data[1:])
        refused = False
        reason = ''
        try:
            adapter._read(provider, 'real_document_html', binding)
        except BoundaryViolation as error:
            refused = True
            reason = error.reason
        return refused, {'reason': reason,
                         'quarantined': [item['sha256'] for item in ctx.store.quarantined()]}

    def an_expired_cache_entry_is_not_used():
        from fact_source_node.adapters.imports import FileImportAdapter
        ctx = context('m4-expired', clock=ManualClock())
        binding = copy.deepcopy(ctx.policy.document['nodeBindings']['providers'][
            'sealed_document_import']['roles']['real_document_html'])
        provider = {'id': 'sealed_document_import', 'adapter': 'file_import',
                    'evidenceKind': 'captured_original'}
        adapter = FileImportAdapter(ctx)
        adapter._read(provider, 'real_document_html', binding)
        ctx.clock.advance(int(ctx.cache_ttl_seconds()) + 60)
        data, record, media = adapter._read(provider, 'real_document_html', binding)
        kinds = [item.get('kind') for item in ctx.store.attempts()]
        return ('import_cache_expired' in kinds and 'import_cache_hit' not in kinds,
                {'attemptKinds': kinds})

    def a_not_successful_status_is_never_complete():
        ctx = context('m4-status',
                      policy_path=os.path.join(TESTDATA, 'policy-live-profile.json'))
        url = 'https://www.csrc.gov.cn/csrc/c100103/test.shtml'
        ctx.ticket = {'approvedURLs': [url]}
        ctx.permissions = {'http': True, 'maxHttp': 8}
        provider = next(item for item in ctx.policy.active_providers
                        if item['id'] == 'csrc_document')
        def denied_fetch(*args, **kwargs):
            args[3]({'hop': 0, 'url': url})
            return HttpResponse(403, {}, b'<html>forbidden</html>', url, [])
        transport = type('T', (), {'fetch': staticmethod(denied_fetch)})()
        ctx.transport = transport
        refused = False
        reason = ''
        try:
            HttpDocumentAdapter(ctx).acquire(provider, 'live', {'url': url})
        except Unavailable as error:
            refused = True
            reason = error.reason
        complete = [item for item in ctx.store.attempts()
                    if item.get('kind') == 'http_response']
        return (refused and not complete,
                {'reason': reason, 'completedAttempts': len(complete)})

    check('M4', 'a poisoned cache entry is refused and quarantined',
          'negative', a_poisoned_cache_entry_is_refused)
    check('M4', 'an expired cache entry is not used',
          'negative', an_expired_cache_entry_is_not_used)
    check('M4', 'a status that is not successful never becomes a complete original',
          'negative', a_not_successful_status_is_never_complete)


# ------------------------------------------------------------------- M5
def m5_controls():
    def every_hop_is_debited():
        ctx = context('m5-hops',
                      policy_path=os.path.join(TESTDATA, 'policy-live-profile.json'))
        url = 'https://www.csrc.gov.cn/csrc/c100103/test.shtml'
        ctx.ticket = {'approvedURLs': [url]}
        ctx.permissions = {'http': True, 'maxHttp': 8}
        provider = next(item for item in ctx.policy.active_providers
                        if item['id'] == 'csrc_document')
        def observed_fetch(*args, **kwargs):
            callback = args[3]
            for hop in range(3): callback({'hop': hop, 'url': url})
            return HttpResponse(403, {}, b'<html>forbidden</html>', url, [{'status': 302}, {'status': 302}])
        transport = type('T', (), {'fetch': staticmethod(observed_fetch)})()
        ctx.transport = transport
        try:
            HttpDocumentAdapter(ctx).acquire(provider, 'live', {'url': url})
        except NodeError:
            pass
        budget = ctx.store.budget()
        sends = [item for item in ctx.store.attempts() if item.get('kind') == 'http_send']
        return (int(budget.get('httpConsumed', 0)) == 3 and len(sends) == 3,
                {'httpConsumed': budget.get('httpConsumed'), 'sends': len(sends)})

    def a_ticket_without_the_root_binding_is_refused():
        from fact_source_node.policy import load_root_ticket
        ctx = context('m5-ticket')
        ticket = {'schema': 'fams.fact-source-node.live-ticket.v1',
                  'stageId': ctx.policy.document.get('stageId'),
                  'ticketId': 'synthetic', 'sourceHash': 'a' * 64,
                  'configHash': ctx.policy.hash, 'authorityHash': ctx.authority.hash,
                  'approvedURLs': [], 'expiry': '2027-01-01T00:00:00Z',
                  'maxHttp': 1, 'maxSdk': 0, 'maxDiscovery': 0,
                  'ledgerSequence': 1, 'previousLedgerHash': '0' * 64,
                  'issuedBy': 'root-outside-candidate'}
        path = os.path.join(WORK, 'checks', 'm5-ticket.json')
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'wb') as handle:
            handle.write(json.dumps(ticket).encode('utf-8'))
        refused = False
        reason = ''
        try:
            load_root_ticket(path, ctx.policy, ctx.authority.hash,
                             binding_path=None, config_hash=ctx.policy.hash, store=ctx.store)
        except BoundaryViolation as error:
            refused = True
            reason = error.reason
        return refused, {'reason': reason}

    def the_live_profile_is_closed():
        from fact_source_node.policy import load_root_ticket
        ctx = context('m5-profile')
        ticket = {'schema': 'fams.fact-source-node.live-ticket.v1',
                  'stageId': ctx.policy.document.get('stageId'),
                  'ticketId': 'synthetic', 'sourceHash': 'a' * 64,
                  'configHash': ctx.policy.hash, 'authorityHash': ctx.authority.hash,
                  'approvedURLs': [], 'expiry': '2027-01-01T00:00:00Z',
                  'maxHttp': 1, 'maxSdk': 0, 'maxDiscovery': 0,
                  'ledgerSequence': 1, 'previousLedgerHash': '0' * 64}
        path = os.path.join(WORK, 'checks', 'm5-profile-ticket.json')
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'wb') as handle:
            handle.write(json.dumps(ticket).encode('utf-8'))
        binding = {'schema': 'fams.fact-source-node.root-ticket-binding.v1',
                   'ticketSha256': hashlib.sha256(open(path, 'rb').read()).hexdigest(),
                   'sourceHash': ticket['sourceHash'], 'configHash': ticket['configHash'],
                   'authorityHash': ticket['authorityHash'],
                   'ledgerSequence': ticket['ledgerSequence'],
                   'previousLedgerHash': ticket['previousLedgerHash'],
                   'approvedURLs': ticket['approvedURLs']}
        binding_path = os.path.join(WORK, 'checks', 'm5-profile-binding.json')
        with open(binding_path, 'wb') as handle:
            handle.write(json.dumps(binding).encode('utf-8'))
        refused = False
        reason = ''
        try:
            load_root_ticket(path, ctx.policy, ctx.authority.hash,
                             binding_path=binding_path, config_hash=ctx.policy.hash,
                             store=ctx.store)
        except BoundaryViolation as error:
            refused = True
            reason = error.reason
        return (refused and reason == 'the_live_profile_is_not_open',
                {'reason': reason, 'liveProfileEnabled': ctx.policy.live_profile_enabled})

    def the_sealed_decode_is_not_a_real_sdk_call():
        ctx = context('m5-sdk')
        envelope, code = run('resolve', {'request': requests()['membership']}, ctx)
        result = envelope.get('result') or {}
        budget = ctx.store.budget()
        real_sdk_calls = [item for item in ctx.store.attempts()
                          if int((item.get('counters') or {}).get('sdk', 0) or 0) > 0]
        roles = sorted({source.get('role') for source in
                        (result.get('provenance') or {}).get('sources', [])})
        return (int(budget.get('sdkConsumed', 0)) == 0 and not real_sdk_calls
                and 'observed_membership_table' in roles,
                {'sdkConsumed': budget.get('sdkConsumed'),
                 'realSdkCalls': len(real_sdk_calls),
                 'observedRoles': roles,
                 'note': 'the decoded provider frame is a decoded frame, not a live call'})

    check('M5', 'every redirect hop and every failure is debited and linked',
          'positive', every_hop_is_debited)
    check('M5', 'a ticket without the Root binding is refused',
          'negative', a_ticket_without_the_root_binding_is_refused)
    check('M5', 'a closed live profile refuses even a bound ticket',
          'negative', the_live_profile_is_closed)
    check('M5', 'the decoded provider return is never counted as a real SDK call',
          'positive', the_sealed_decode_is_not_a_real_sdk_call)


# ------------------------------------------------------------------- M6
def m6_controls():
    def the_drain_keeps_one_mebibyte():
        command = [sys.executable, '-I', '-B', '-c',
                   'import sys;sys.stdout.write("x"*3000000)']
        outdir = os.path.join(WORK, 'checks', 'm6-drain')
        os.makedirs(outdir, exist_ok=True)
        completed = subprocess.run(
            [sys.executable, '-I', '-B', os.path.join(SOURCE, 'tools', 'run_bounded.py'),
             '--outdir', outdir, '--prefix', 'drain', '--timeout', '60',
             '--'] + command, capture_output=True, text=True)
        meta = json.loads(completed.stdout.strip().splitlines()[-1])
        return (meta['stdoutRetainedBytes'] == 1048576
                and meta['stdoutOverflowBytes'] == 3000000 - 1048576
                and meta['stdoutTruncated'] is True,
                {'retained': meta['stdoutRetainedBytes'],
                 'overflow': meta['stdoutOverflowBytes'],
                 'truncated': meta['stdoutTruncated']})

    def the_resume_refuses_a_pending_lease():
        sys.path.insert(0, os.path.join(SOURCE, 'tools'))
        import check_resume
        job = os.path.join(WORK, 'checks', 'm6-resume')
        state = os.path.join(job, 'state')
        os.makedirs(os.path.join(state, 'lease'), exist_ok=True)
        os.makedirs(os.path.join(state, 'checkpoints'), exist_ok=True)
        with open(os.path.join(state, 'root.json'), 'wb') as handle:
            handle.write(json.dumps({'stateRootId': 'fixture-root'}).encode('utf-8'))
        with open(os.path.join(state, 'lease', 'holder.json'), 'wb') as handle:
            handle.write(json.dumps({'pid': 2147483647}).encode('utf-8'))
        with open(os.path.join(state, 'checkpoints', 'one.json'), 'wb') as handle:
            handle.write(json.dumps({'generation': 0,
                                     'settlement': {'settled': True}}).encode('utf-8'))
        problems = check_resume.check(job)
        return (bool(problems), {'problems': problems})

    def the_cursor_may_not_cross_the_plan_or_the_authority():
        ctx = context('m6-cursor')
        ctx.store.write_checkpoint({'requestId': 'request', 'sourceHash': 'raw',
                                    'parserVersion': 'v1', 'authorityHash': 'OLD',
                                    'planId': 'OLD', 'generation': 0,
                                    'settlement': {'settled': True}})
        same = ctx.store.find_checkpoint('request', 'raw', 'v1', 'OLD', 'OLD')
        other_plan = ctx.store.find_checkpoint('request', 'raw', 'v1', 'NEW', 'OLD')
        other_authority = ctx.store.find_checkpoint('request', 'raw', 'v1', 'OLD', 'NEW')
        return (same is not None and other_plan is None and other_authority is None,
                {'sameIdentityFound': same is not None,
                 'otherPlanFound': other_plan is not None,
                 'otherAuthorityFound': other_authority is not None})

    def three_resumptions():
        import shutil
        state = os.path.join(WORK, 'checks', 'm6-chain-0')
        ctx = context('m6-chain-0', state_path=state)
        ctx.pdf_page_limit_override = 1
        run('resolve', {'request': requests()['document-initial']}, ctx)
        ctx.pdf_page_limit_override = None
        first = ctx.store.latest_checkpoint()
        generations = []
        current = ctx
        for step in range(3):
            target = os.path.join(WORK, 'checks', 'm6-chain-%d' % (step + 1))
            if os.path.exists(target):
                shutil.rmtree(target)
            shutil.copytree(current.store.path, target)
            current = context('m6-chain-%d' % (step + 1), state_path=target)
            envelope, code = run('resolve', {'request': requests()['document-initial']},
                                 current)
            latest = current.store.latest_checkpoint()
            generations.append({
                'generation': latest.get('generation') if latest else None,
                'completedPages': len((latest or {}).get('completedPages', [])),
                'previousCheckpointHash': (latest or {}).get('previousCheckpointHash'),
                'status': (envelope.get('result') or {}).get('status'),
                'exitCode': code,
            })
        chain_ok = all(generations[index]['generation'] == index + 1
                        for index in range(3))
        pages_ok = generations[-1]['completedPages'] == 48
        hash_ok = all(item['previousCheckpointHash'] for item in generations)
        return (chain_ok and pages_ok and hash_ok,
                {'firstGeneration': (first or {}).get('generation'),
                 'generations': generations,
                 'note': 'each resumption continues the chain of the previous one'})

    check('M6', 'three resumptions continue the chain of the latest checkpoint',
          'positive', three_resumptions)
    check('M6', 'the bounded drain keeps one mebibyte and counts the overflow',
          'positive', the_drain_keeps_one_mebibyte)
    check('M6', 'a pending lease whose holder is not visible refuses the resume',
          'negative', the_resume_refuses_a_pending_lease)
    check('M6', 'a cursor may not cross the plan or the authority',
          'negative', the_cursor_may_not_cross_the_plan_or_the_authority)


# ------------------------------------------------------------------- M7
def m7_controls():
    def the_alias_is_resolved_once():
        ctx = context('m7-alias')
        envelope, code = run('plan', {'request': requests()['document-initial']}, ctx)
        result = envelope.get('result') or {}
        adapters = sorted({item['adapter'] for item in result.get('providers', [])})
        routes = sorted({item['adapter'] for item in result.get('routes', [])})
        ok = ('file_import' in adapters and 'registered_file_import' not in adapters
              and 'registered_file_import' not in routes
              and set(routes).issubset(set(adapters)))
        return ok, {'planAdapters': adapters, 'routeAdapters': routes}

    def a_raised_route_limit_is_refused():
        refused = False
        reason = ''
        try:
            load_policy(os.path.join(TESTDATA, 'policy-over-routes.json'))
        except BoundaryViolation as error:
            refused = True
            reason = error.reason
        return refused, {'reason': reason}

    def the_input_is_parsed_strictly():
        sys.path.insert(0, SOURCE)
        import ENTRY as entry
        refused = False
        reason = ''
        try:
            entry.parse_args(['resolve', '--input', 'a', '--input', 'b',
                              '--policy', 'c', '--authority', 'd',
                              '--state', 'e', '--output', 'f'])
        except Exception as error:
            refused = True
            reason = getattr(error, 'reason', type(error).__name__)
        duplicate_key = False
        try:
            from fact_source_node.canonical import loads_strict
            loads_strict('{"a":1,"a":2}')
        except Exception:
            duplicate_key = True
        return (refused and duplicate_key,
                {'repeatedOption': reason, 'duplicateKeyRefused': duplicate_key})

    def the_dispatch_returns_the_same_dictionary():
        ctx = context('m7-dispatch')
        envelope = dispatch('describe_capabilities', {}, ctx)
        return (isinstance(envelope, dict) and 'schemaVersion' in envelope
                and 'outcome' in envelope and 'result' in envelope
                and 'errors' in envelope,
                {'keys': sorted(envelope) if isinstance(envelope, dict) else None})

    def the_promoted_layout_is_inside_the_allowed_paths():
        allowed = ('backend/scripts/research/fact_source_node/', 'scripts/')
        mapping = {
            'fact_source_node/': 'backend/scripts/research/fact_source_node/fact_source_node/',
            'README.md': 'backend/scripts/research/fact_source_node/README.md',
            'ENTRY.py': 'backend/scripts/research/fact_source_node/ENTRY.py',
            'tools/': 'backend/scripts/research/fact_source_node/tools/',
            'tests/': 'backend/scripts/research/fact_source_node/tests/',
            'fixtures/': 'backend/scripts/research/fact_source_node/fixtures/',
            'config/': 'backend/scripts/research/fact_source_node/config/',
            'research-fact-source-node-sandbox.sh':
                'scripts/research-fact-source-node-sandbox.sh',
        }
        outside = []
        mapped = 0
        for base, directories, files in os.walk(SOURCE):
            directories[:] = sorted(d for d in directories
                                    if d not in ('__pycache__', 'candidate-package',
                                                 'candidate-package-r1', 'transfer'))
            for name in sorted(files):
                relative = os.path.relpath(os.path.join(base, name), SOURCE).replace(os.sep, '/')
                if relative.endswith('.pyc'):
                    continue
                target = None
                for prefix, promoted in mapping.items():
                    if relative.startswith(prefix):
                        target = promoted + relative[len(prefix):]
                        break
                if target is None:
                    outside.append(relative)
                elif not target.startswith(allowed):
                    outside.append(relative + ' -> ' + target)
                else:
                    mapped += 1
        return (not outside, {'outsideTheAllowedPaths': outside, 'mappedFiles': mapped})

    check('M7', 'the alias is resolved once and the plan and the routes agree',
          'positive', the_alias_is_resolved_once)
    check('M7', 'a route limit above the hard cap is refused', 'negative',
          a_raised_route_limit_is_refused)
    check('M7', 'a repeated option and a duplicate JSON key are refusals',
          'negative', the_input_is_parsed_strictly)
    check('M7', 'the dispatch returns the same dictionary the command line serializes',
          'positive', the_dispatch_returns_the_same_dictionary)
    check('M7', 'every file of the promoted layout is inside the two allowed paths',
          'positive', the_promoted_layout_is_inside_the_allowed_paths)


# ------------------------------------------------------------------- M8
def m8_controls():
    def an_unknown_reference_is_refused():
        sys.path.insert(0, os.path.join(SOURCE, 'tools'))
        import verify_package
        package = os.path.join(WORK, 'checks', 'm8-package')
        os.makedirs(os.path.join(package, 'results'), exist_ok=True)
        with open(os.path.join(package, 'manifest.json'), 'wb') as handle:
            handle.write(json.dumps({'schema': 'fams.fact-source-node.package-manifest.v1',
                                     'items': []}).encode('utf-8'))
        refused = False
        reason = ''
        try:
            verify_package.check_evidence_reference('an-unknown-role', 'a' * 64,
                                                    input_hashes={}, fixture_hashes={})
        except Exception as error:
            refused = True
            reason = str(error)
        return refused, {'reason': reason}

    def the_fixture_references_are_closed():
        sys.path.insert(0, os.path.join(SOURCE, 'tools'))
        import verify_package
        fixture_hashes = {}
        for name in os.listdir(os.path.join(SOURCE, 'fixtures')):
            path = os.path.join(SOURCE, 'fixtures', name)
            with open(path, 'rb') as handle:
                fixture_hashes[name] = hashlib.sha256(handle.read()).hexdigest()
        closed = verify_package.check_evidence_reference(
            'daily_prices_fixture.csv', fixture_hashes['daily_prices_fixture.csv'],
            input_hashes={}, fixture_hashes=fixture_hashes)
        return (closed is True, {'closed': closed})

    check('M8', 'an unknown evidence reference is refused instead of being counted as a fixture',
          'negative', an_unknown_reference_is_refused)
    check('M8', 'a fixture reference is closed over the allowed fixture path and hash',
          'positive', the_fixture_references_are_closed)


# ------------------------------------------------------------------- M9
def m9_controls():
    def the_budget_reflects_the_real_attempts():
        ctx = context('m9-budget')
        run('resolve', {'request': requests()['document-initial']}, ctx)
        budget = ctx.store.budget()
        attempts = ctx.store.attempts()
        return (int(budget.get('attemptsConsumed', 0)) >= len(attempts)
                and int(budget.get('httpConsumed', 0)) == 0
                and int(budget.get('sdkConsumed', 0)) == 0,
                {'budget': {key: budget[key] for key in sorted(budget)},
                 'attempts': len(attempts)})

    def the_pipeline_does_not_mask_a_failure():
        case = os.path.join(WORK, 'checks', 'pipeline-failure-control')
        os.makedirs(case, exist_ok=True)
        bad = os.path.join(case, 'bad.json')
        with open(bad, 'w') as h: h.write('{"request":null}')
        output = os.path.join(case, 'result.json')
        cmd = [sys.executable, '-I', '-B', os.path.join(SOURCE, 'ENTRY.py'), 'resolve', '--input', bad, '--policy', os.path.join(CONFIG, 'policy.json'), '--authority', ANCHOR, '--state', os.path.join(case, 'state'), '--output', output]
        ran = subprocess.run(cmd, capture_output=True, text=True)
        result = json.load(open(output)) if os.path.isfile(output) else {}
        return ran.returncode != 0 and result.get('outcome') != 'ok', {'exitCode': ran.returncode, 'outcome': result.get('outcome')}

    check('M9', 'the budget moves with the attempts that really happened',
          'positive', the_budget_reflects_the_real_attempts)
    check('M9', 'the pipeline reports a failure instead of masking it',
          'positive', the_pipeline_does_not_mask_a_failure)


def main():
    os.makedirs(os.path.join(WORK, 'out'), exist_ok=True)
    for group in (m1_controls, m2_controls, m3_controls, m4_controls, m5_controls,
                  m6_controls, m7_controls, m8_controls, m9_controls):
        try:
            group()
        except Exception as error:
            record(group.__name__.replace('_controls', '').upper(),
                   'the control group could not run', 'negative', False,
                   '%s: %s' % (type(error).__name__, error))
    report = {'schema': 'fams.fact-source-node.r1-controls.v1',
              'controls': len(RESULTS),
              'passed': len([item for item in RESULTS if item['passed']]),
              'failed': len([item for item in RESULTS if not item['passed']]),
              'results': RESULTS}
    with open(os.path.join(WORK, 'out', 'r1-controls.json'), 'wb') as handle:
        handle.write(json.dumps(report, indent=2, sort_keys=True,
                                ensure_ascii=False).encode('utf-8') + b'\n')
    print(json.dumps({'controls': report['controls'], 'passed': report['passed'],
                      'failed': report['failed']}, indent=2))
    for item in RESULTS:
        if not item['passed']:
            print('FAIL', item['finding'], item['control'],
                  json.dumps(item['detail'], ensure_ascii=False)[:400])
    return 0 if report['failed'] == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
