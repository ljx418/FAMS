"""The five node operations and the dispatch entry point.

R1 corrections M2, M6 and M7:

* ``dispatch`` returns the same dictionary that the command line serializes;
  the exit code is derived from the envelope, never from a second return
  value, and an exception never escapes the envelope.
* The identity, the completeness and the family of a source are rebuilt from
  the admitted state; the caller never supplies them.
* The state root is created and the export is written under the execution
  lease, and an export never overwrites an earlier version.
"""
import json
import os
import shutil

from .adapters import base as adapter_base
from .authority import load_authority
from .canonical import sha256_hex
from .clock import SystemClock
from .errors import (BoundaryViolation, InvalidRequest, NodeError, OUTCOME_ALREADY_RUNNING,
                     OUTCOME_INVALID, OUTCOME_OK, Unavailable)
from .policy import active_providers_for, load_policy
from .protocol import (fact_id as compute_fact_id, normalize_request,
                       plan_id as compute_plan_id, request_id as compute_request_id)
from .qualify import build_bundle
from .router import acquire_with_retry, normalized_cache_key, route_plan
from .store import Store

SCHEMA_VERSION = 'fams.fact-source-node.result.v1'
OPERATIONS = ('describe_capabilities', 'plan', 'resolve', 'qualify', 'export')

PARSER_VERSIONS = {
    'html-announcement.v1',
    'pdf-standard.v1',
    'table.v1',
    'sealed-sdk-return.v1',
}


def exit_code_for(envelope):
    """The exit code that belongs to an envelope."""
    outcome = envelope.get('outcome')
    if outcome == OUTCOME_OK:
        return 0
    if outcome == OUTCOME_INVALID:
        return 2
    if outcome == OUTCOME_ALREADY_RUNNING:
        return 75
    if outcome in ('partial', 'conflicted', 'unavailable'):
        return 3
    return 2


def admission_from_authority(authority):
    """The admitted record of every role the Root authority pins."""
    out = {}
    for item in authority.trusted_raw_roles:
        out[item['role']] = {'sha256': item['sha256'], 'complete': item.get('complete', True),
                             'bytes': item.get('bytes'),
                             'family': item.get('verifiedFamily', 'unknown'),
                             'allowedUse': item.get('allowedUse', 'discovery_only')}
    return out


class NodeContext:
    """Everything the operations need: policy, authority, state root, clock and
    transport, plus the pinned import root and the accepted runtime root."""

    def __init__(self, policy, authority, store, clock=None, transport=None,
                 import_root=None, pypdf_root=None, ticket=None, permissions=None,
                 job_plan=None, admission=None):
        self.policy = policy
        self.authority = authority
        self.store = store
        self.clock = clock or SystemClock()
        store.clock = self.clock
        self.transport = transport
        self.import_root = import_root or '/work/import'
        self.pypdf_root = pypdf_root or '/work/import/runtime'
        self.ticket = ticket
        self.permissions = permissions or {}
        self.job_plan = job_plan or {}
        self.admission = admission if admission is not None else admission_from_authority(authority)
        self.resume_state = None
        self.request_id_value = None
        self.plan_id_value = None
        self.pdf_page_limit_override = None

    def fact_id(self, request):
        return compute_fact_id(request)

    def request_id(self, request):
        return compute_request_id(request, self.policy.hash)

    def plan_id(self, request, providers):
        return compute_plan_id(self.request_id(request), providers,
                               self.authority.hash)

    def cache_ttl_seconds(self):
        bindings = self.policy.document.get('nodeBindings') or {}
        value = bindings.get('cacheTtlSeconds')
        if value is None:
            return None
        try:
            return int(value)
        except (TypeError, ValueError):
            return None

    def resume_pages(self):
        if not self.resume_state:
            return {}
        return self.resume_state.get('pages', {})

    def pdf_page_limit(self):
        if self.pdf_page_limit_override is not None:
            return self.pdf_page_limit_override
        if not self.resume_state:
            return None
        return self.resume_state.get('pageLimit')


def _write_atomic(path, data):
    directory = os.path.dirname(os.path.abspath(path))
    os.makedirs(directory, exist_ok=True)
    tmp = path + '.tmp'
    with open(tmp, 'wb') as handle:
        handle.write(data)
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(tmp, path)


def _json_bytes(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2).encode('utf-8') + b'\n'


# ---------------------------------------------------------------- operations
def op_describe_capabilities(payload, context):
    policy = context.policy
    adapters = []
    for name in adapter_base.ADAPTER_NAMES:
        entry = {'adapter': name, 'version': adapter_base.ADAPTER_VERSIONS[name],
                 'implemented': True}
        adapters.append(entry)
    matrix = {
        'factTypes': {
            'document': {'implemented': True, 'mediaTypes': ['text/html', 'application/pdf'],
                         'parsers': ['html-announcement.v1', 'pdf-standard.v1']},
            'membership': {'implemented': True, 'mediaTypes': ['application/json', 'text/csv'],
                           'parsers': ['table.v1', 'sealed-sdk-return.v1']},
            'daily': {'implemented': True, 'mediaTypes': ['application/json', 'text/csv'],
                      'parsers': ['table.v1']},
        },
        'operations': list(OPERATIONS),
        'adapters': adapters,
        'disabledCapabilities': [
            {'capability': 'live_http_execution', 'state': 'disabled',
             'reason': 'no Root execution ticket exists in the first gate; the adapter refuses every request'},
            {'capability': 'live_sdk_calls', 'state': 'disabled',
             'reason': 'the first gate allows zero SDK calls; only an already captured frame is decoded'},
            {'capability': 'http_byte_range_resume', 'state': 'disabled',
             'reason': 'not implemented; a resume restarts from zero and costs another attempt'},
            {'capability': 'table_pagination_resume', 'state': 'disabled',
             'reason': 'not implemented; the captured frame is decoded in one pass'},
            {'capability': 'browser_adapter', 'state': 'disabled',
             'reason': 'disabled live adapter in the frozen source policy'},
            {'capability': 'xlsx_reader', 'state': 'disabled',
             'reason': 'no validated parser is installed'},
            {'capability': 'historical_pit_use', 'state': 'disabled',
             'reason': 'no historical point in time evidence was obtained'},
            {'capability': 'a_second_independent_family', 'state': 'not_obtained',
             'reason': ('the two observed originals share one issuer family; the counter '
                        'would report two only for two different verified families, and '
                        'an editable profile can never make a claim into a family')},
            {'capability': 'official_industry_membership', 'state': 'disabled',
             'reason': 'only a provider observed scope was captured'},
        ],
        'implementedCapabilities': [
            {'capability': 'document_extraction_html', 'state': 'implemented'},
            {'capability': 'document_extraction_pdf', 'state': 'implemented'},
            {'capability': 'pdf_page_cursor_resume', 'state': 'implemented'},
            {'capability': 'member_table_from_sealed_frame', 'state': 'implemented'},
            {'capability': 'daily_table_json_csv', 'state': 'implemented'},
            {'capability': 'content_addressed_raw_store', 'state': 'implemented'},
            {'capability': 'append_only_attempt_log', 'state': 'implemented'},
            {'capability': 'per_field_qualification', 'state': 'implemented'},
            {'capability': 'root_proof_promotion', 'state': 'implemented'},
            {'capability': 'local_downgrade_on_expiry_or_revocation', 'state': 'implemented'},
            {'capability': 'conflict_quarantine', 'state': 'implemented'},
            {'capability': 'retry_on_transient_status', 'state': 'implemented'},
            {'capability': 'circuit_breaker_with_half_open', 'state': 'implemented'},
            {'capability': 'single_writer_execution_lease', 'state': 'implemented'},
            {'capability': 'ssrf_and_redirect_guard', 'state': 'implemented'},
            {'capability': 'evidence_package_export', 'state': 'implemented'},
            {'capability': 'new_process_readback_verifier', 'state': 'implemented'},
        ],
        'parserVersions': sorted(PARSER_VERSIONS),
        'policyHash': policy.hash,
        'authorityHash': context.authority.hash,
        'stateRootId': context.store.state_root_id,
        'networkStatus': {
            'httpAttempts': int(context.store.budget().get('httpConsumed', 0)),
            'sdkCalls': int(context.store.budget().get('sdkConsumed', 0)),
            'discoveryQueries': int(context.store.budget().get('discoveryConsumed', 0)),
            'liveExecution': 'not_run',
            'note': 'the first gate performs no network request at all',
        },
    }
    return matrix


def op_plan(payload, context):
    request = normalize_request(payload.get('request'))
    providers = active_providers_for(context.policy, request['factType'])
    plan = route_plan(context.policy, request, context)
    plan_id = context.plan_id(request, providers)
    return {
        'factId': context.fact_id(request),
        'requestId': context.request_id(request),
        'planId': plan_id,
        'request': request,
        'providers': [{'id': p['id'], 'adapter': p['adapter'],
                       'adapterVersion': p['adapterVersion'],
                       'capabilities': p['capabilities'],
                       'sourceGroup': p['sourceGroup'],
                       'evidenceKind': p['evidenceKind'],
                       'claimedFamily': p['claimedFamily'],
                       'enabled': p.get('enabled', True)} for p in providers],
        'routes': plan['routes'],
        'skippedRoutes': plan['skipped'],
        'maxRoutes': plan['maxRoutes'],
        'maxAttemptsPerRoute': context.policy.routing.get('maxAttemptsPerRoute'),
        'policyHash': context.policy.hash,
        'authorityHash': context.authority.hash,
    }


def _acquire_sources(request, context):
    plan = route_plan(context.policy, request, context)
    sources = []
    route_reports = []
    for route in plan['routes']:
        provider = None
        for candidate in context.policy.active_providers:
            if candidate['id'] == route['providerId']:
                provider = dict(candidate)
                provider['adapter'] = route['adapter']
                break
        if provider is None:
            route_reports.append({'providerId': route['providerId'], 'role': route['role'],
                                  'outcome': 'skipped', 'reason': 'provider_not_in_policy'})
            continue
        adapter = adapter_base.get_adapter(context, provider['adapter'])
        try:
            result, attempts = acquire_with_retry(
                context.store, context.clock, provider['id'],
                lambda: adapter.acquire(provider, route['role'], route['binding']),
                context.policy)
        except NodeError as error:
            context.store.append_attempt({
                'kind': 'route_failed', 'role': route['role'],
                'providerId': provider['id'], 'adapter': provider['adapter'],
                'planned': True, 'consumed': True, 'received': 0, 'validated': False,
                'settled': True, 'failed': True, 'outcome': 'failed',
                'reason': error.reason, 'observedAt': context.clock.now_iso(),
                'counters': {'http': 0, 'sdk': 0},
            })
            route_reports.append({'providerId': provider['id'], 'role': route['role'],
                                  'outcome': 'failed', 'reason': error.reason,
                                  'detail': error.detail, 'attempts': []})
            continue
        record = dict(result.raw_record)
        record['validationStatus'] = 'parsed'
        result.raw_record = context.store.put_raw(context.store.read_raw(record['sha256']), complete=True, meta=record)
        sources.append(result)
        route_reports.append({'providerId': provider['id'], 'role': route['role'],
                              'outcome': 'ok', 'attempts': attempts,
                              'sha256': result.raw_record.get('sha256')})
    return sources, route_reports


def op_resolve(payload, context):
    request = normalize_request(payload.get('request'))
    unsettled = int(context.store.budget().get('cleanupUnverified', 0))
    if unsettled:
        # A cleanup that could not be proven keeps the state root unsettled and
        # blocks its new requests.  The counter is never cleared by the node; a
        # new, isolated state root is the only way forward.
        raise Unavailable('cleanup_unverified_blocks_this_state_root',
                          {'cleanupUnverified': unsettled})
    lease = context.store.acquire_lease(context.request_id(request))
    try:
        context.request_id_value = context.request_id(request)
        providers = active_providers_for(context.policy, request['factType'])
        context.plan_id_value = context.plan_id(request, providers)
        sources, route_reports = _acquire_sources(request, context)
        transform_parts = [__file__, __file__.replace('ops.py', 'qualify.py'), __file__.replace('ops.py', 'compare.py')]
        transform = sha256_hex(b''.join(open(p, 'rb').read() for p in transform_parts))
        key = normalized_cache_key(context.request_id_value, context.plan_id_value, [x.raw_record['sha256'] for x in sources], transform)
        cached = context.store.get_normalized(key)
        if cached and cached.get('requestId') == context.request_id_value and cached.get('policyHash') == context.policy.hash and cached.get('authorityHash') == context.authority.hash:
            bundle = cached
            bundle['normalizedCacheHit'] = True
        else:
            bundle = build_bundle(request, sources, context)
            bundle['normalizedCacheHit'] = False
        lease.assert_current()
        context.store.put_normalized(key, bundle)
        bundle['routeReports'] = route_reports
        bundle['resolution'] = {
            'routeCount': len(route_reports),
            'successfulRoutes': [r for r in route_reports if r['outcome'] == 'ok'],
            'failedRoutes': [r for r in route_reports if r['outcome'] == 'failed'],
        }
        return bundle
    finally:
        lease.release()


def op_qualify(payload, context):
    request = normalize_request(payload.get('request'))
    bundle = payload.get('bundle')
    if not isinstance(bundle, dict):
        raise InvalidRequest('qualify_requires_a_bundle')
    proof_ids = payload.get('proofIds', [])
    if not isinstance(proof_ids, list):
        raise InvalidRequest('proofIds_not_a_list')
    expected_request_id = context.request_id(request)
    if bundle.get('requestId') != expected_request_id:
        raise InvalidRequest('bundle_request_id_does_not_match_the_request')
    if bundle.get('requestedUse') != request['requestedUse']:
        raise InvalidRequest('bundle_requested_use_does_not_match_the_request')
    sources = _rebuild_sources(bundle, context)
    requalified = build_bundle(request, sources, context, proof_ids=proof_ids)
    requalified['routeReports'] = bundle.get('routeReports', [])
    requalified['resolution'] = bundle.get('resolution', {})
    requalified['requalifiedFrom'] = {
        'bundleRequestId': bundle.get('requestId'),
        'proofIds': proof_ids,
        'note': 'the fields were recomputed from the pinned originals and the passed '
                'request; no value, tier or allowed use was inherited from the bundle',
    }
    return requalified


def _rebuild_sources(bundle, context):
    """Rebuild the sources from the admitted state.

    The identity, the completeness, the family, the adapter, the basis, the
    units and the calendar come from the Root authority and from the store;
    nothing is taken from the bundle.
    """
    from .adapters.base import SourceResult
    from .parsers import html_doc, pdf_doc, tables
    from .sealed import baostock_decode

    sources = []
    for entry in bundle.get('provenance', {}).get('sources', []):
        digest = entry.get('sha256')
        if not digest:
            continue
        record = context.store.raw_record(digest)
        if record is None:
            continue
        if not record.get('complete'):
            continue
        try:
            data = context.store.read_raw(digest)
        except OSError:
            continue
        if sha256_hex(data) != digest:
            continue
        if record.get('role') != entry.get('role'):
            raise BoundaryViolation('caller_role_does_not_match_stored_original')
        trusted = context.authority.trusted_role(record.get('role')) or {}
        admitted = context.admission.get(entry.get('role')) or {}
        if admitted.get('sha256') and admitted['sha256'] != digest:
            raise BoundaryViolation('the_original_is_not_the_admitted_one:' + str(entry.get('role')))
        adapter = record.get('adapter')
        media_type = record.get('mediaType')
        frame_id = record.get('frameId')
        parsed = {}
        if media_type == 'application/pdf':
            parsed = pdf_doc.extract_pdf_document(data, context.pypdf_root)
        elif media_type == 'text/html':
            parsed = html_doc.extract_html_document(data)
        elif adapter == 'sealed_sdk_return':
            descriptor = context.authority.frame_descriptors.get(frame_id)
            if descriptor is None:
                raise BoundaryViolation('frame_descriptor_not_trusted:' + str(frame_id))
            decoded = baostock_decode.decode(data, descriptor)
            columns = list(decoded.get('fields', []))
            rows = []
            for raw_row in decoded.get('rows', []):
                cells = {}
                for column_index, column in enumerate(columns):
                    value = raw_row[column_index] if column_index < len(raw_row) else None
                    if value is None:
                        cells[column] = {'value': None, 'reason': 'cell_absent'}
                    elif isinstance(value, float):
                        from .canonical import canonical_decimal
                        cells[column] = {'value': canonical_decimal(str(value)), 'kind': 'decimal'}
                    else:
                        cells[column] = {'value': str(value), 'kind': 'string'}
                rows.append(cells)
            parsed = {'table': {'parser': 'sealed-sdk-return.v1', 'schema': columns,
                                'rows': rows, 'rowCount': len(rows),
                                'extractionCoverage': 'decoded_provider_frame_rows_only'},
                      'frameId': frame_id}
        elif adapter == 'json_table':
            parsed = {'table': tables.parse_json_table(data, record.get('columnTypes'))}
        elif adapter == 'csv_table':
            parsed = {'table': tables.parse_csv_table(data, record.get('columnTypes'))}
        else:
            raise BoundaryViolation('cannot_rebuild_source:' + str(adapter))
        source = SourceResult(
            record.get('providerId'), adapter, record.get('evidenceKind'),
            record.get('role'),
            {'sha256': digest, 'bytes': record.get('bytes'), 'complete': True,
             'mediaType': media_type},
            parsed=parsed, notes=entry.get('notes', []),
            family=trusted.get('verifiedFamily', 'unknown'),
            family_verified=trusted.get('verifiedFamily', 'unknown') != 'unknown',
            basis=record.get('basis'), units=record.get('units'),
            calendar=record.get('calendar'))
        sources.append(source)
    return sources


def op_export(payload, context):
    request = normalize_request(payload.get('request'))
    bundle = payload.get('bundle')
    if not isinstance(bundle, dict):
        raise InvalidRequest('export_requires_a_bundle')
    if bundle.get('requestId') != context.request_id(request):
        raise InvalidRequest('bundle_request_id_does_not_match_the_request')
    if bundle.get('requestedUse') != request['requestedUse']:
        raise InvalidRequest('bundle_requested_use_does_not_match_the_request')
    lease = context.store.acquire_lease(context.request_id(request))
    try:
        # The export re-verifies the originals, the fields, the identity and the
        # use before it writes anything.
        sources = _rebuild_sources(bundle, context)
        proof_ids = (bundle.get('requalifiedFrom') or {}).get('proofIds', [])
        rebuilt = build_bundle(request, sources, context, proof_ids=proof_ids)
        if set(bundle.get('fields') or {}) != set(request['requiredFields']):
            raise BoundaryViolation('export_required_field_set_mismatch')
        for name, field in (bundle.get('fields') or {}).items():
            other = (rebuilt.get('fields') or {}).get(name) or {}
            if field.get('value') != other.get('value'):
                raise BoundaryViolation('the_exported_field_does_not_match_the_evidence:' + name)
            if field.get('grantedUse') != other.get('grantedUse'):
                raise BoundaryViolation('the_exported_use_does_not_match_the_evidence:' + name)
        if bundle.get('factId') != rebuilt.get('factId'):
            raise BoundaryViolation('the_exported_fact_id_does_not_match_the_evidence')
        for key in ('policyHash', 'authorityHash', 'status', 'requestSatisfied'):
            if bundle.get(key) != rebuilt.get(key):
                raise BoundaryViolation('export_metadata_mismatch:' + key)
        bundle = rebuilt
        exports_root = context.store.path_for('exports', context.request_id(request))
        if not os.path.abspath(exports_root).startswith(
                os.path.abspath(context.store.path) + os.sep):
            raise BoundaryViolation('the_export_path_escapes_the_state_root')
        lease.assert_current()
        generation = _next_generation(exports_root)
        export_root = os.path.join(exports_root, 'v%03d' % generation)
        os.makedirs(export_root)
        items = []
        _write_atomic(os.path.join(export_root, 'result.json'), _json_bytes(bundle))
        items.append({'path': 'result.json',
                      'bytes': os.path.getsize(os.path.join(export_root, 'result.json')),
                      'sha256': sha256_bytes_file(os.path.join(export_root, 'result.json')),
                      'role': 'result'})
        sources_dir = os.path.join(export_root, 'sources')
        os.makedirs(sources_dir)
        for entry in bundle.get('provenance', {}).get('sources', []):
            digest = entry.get('sha256')
            if not digest:
                continue
            target = os.path.join(sources_dir, str(entry.get('role')) + '.raw')
            shutil.copyfile(context.store.raw_path(digest), target)
            items.append({'path': 'sources/' + str(entry.get('role')) + '.raw',
                          'bytes': os.path.getsize(target),
                          'sha256': sha256_bytes_file(target),
                          'role': 'raw:' + str(entry.get('role'))})
        attempts = context.store.attempts()
        _write_atomic(os.path.join(export_root, 'attempts.json'), _json_bytes(attempts))
        items.append({'path': 'attempts.json',
                      'bytes': os.path.getsize(os.path.join(export_root, 'attempts.json')),
                      'sha256': sha256_bytes_file(os.path.join(export_root, 'attempts.json')),
                      'role': 'attempts'})
        checkpoints = context.store.checkpoints()
        _write_atomic(os.path.join(export_root, 'checkpoints.json'), _json_bytes(checkpoints))
        items.append({'path': 'checkpoints.json',
                      'bytes': os.path.getsize(os.path.join(export_root, 'checkpoints.json')),
                      'sha256': sha256_bytes_file(os.path.join(export_root, 'checkpoints.json')),
                      'role': 'checkpoint'})
        capabilities = op_describe_capabilities({}, context)
        _write_atomic(os.path.join(export_root, 'capabilities.json'), _json_bytes(capabilities))
        items.append({'path': 'capabilities.json',
                      'bytes': os.path.getsize(os.path.join(export_root, 'capabilities.json')),
                      'sha256': sha256_bytes_file(os.path.join(export_root, 'capabilities.json')),
                      'role': 'capabilities'})
        manifest = {
            'schema': 'fams.fact-source-node.export-manifest.v1',
            'requestId': context.request_id(request),
            'factId': context.fact_id(request),
            'generation': generation,
            'exportRoot': export_root,
            'items': sorted(items, key=lambda item: item['path']),
        }
        _write_atomic(os.path.join(export_root, 'manifest.json'), _json_bytes(manifest))
        return {'exportRoot': export_root, 'generation': generation, 'manifest': manifest}
    finally:
        lease.release()


def _next_generation(exports_root):
    if not os.path.isdir(exports_root):
        return 1
    generations = []
    for name in os.listdir(exports_root):
        if name.startswith('v') and name[1:].isdigit():
            generations.append(int(name[1:]))
    return (max(generations) + 1) if generations else 1


def sha256_bytes_file(path):
    digest = sha256_hex(open(path, 'rb').read())
    return digest


# ----------------------------------------------------------------- dispatch
def dispatch(op, payload, context):
    """Run one operation and return the result envelope.

    The command line serializes exactly this dictionary; the exit code is
    derived from it.  No exception leaves this function.
    """
    if op not in OPERATIONS:
        return _error_envelope(op, InvalidRequest('unknown_operation:' + str(op)))
    if payload is None:
        payload = {}
    if not isinstance(payload, dict):
        return _error_envelope(op, InvalidRequest('payload_not_an_object'))
    handler = {
        'describe_capabilities': op_describe_capabilities,
        'plan': op_plan,
        'resolve': op_resolve,
        'qualify': op_qualify,
        'export': op_export,
    }[op]
    try:
        result = handler(payload, context)
    except NodeError as error:
        return _error_envelope(op, error)
    except Exception as error:
        return _error_envelope(op, RuntimeError(
            'unexpected_failure:' + type(error).__name__ + ': ' + str(error)[:400]))
    outcome = OUTCOME_OK
    if isinstance(result, dict) and result.get('status') in ('partial', 'conflicted', 'unavailable'):
        outcome = result['status']
    return {
        'schemaVersion': SCHEMA_VERSION,
        'op': op,
        'outcome': outcome,
        'result': result,
        'errors': [],
    }


def _error_envelope(op, error):
    if isinstance(error, NodeError):
        detail = error.to_dict()
    else:
        detail = {'reason': 'unexpected_error',
                  'detail': type(error).__name__ + ': ' + str(error)[:400]}
    return {
        'schemaVersion': SCHEMA_VERSION,
        'op': op,
        'outcome': getattr(error, 'outcome', OUTCOME_INVALID),
        'result': None,
        'errors': [detail],
    }
