#!/usr/bin/env python3
"""New process readback of a sealed candidate package.

R1 correction M8: the verifier consumes an *external* expectation that the
Root owner produced outside the candidate.  The expectation names the fixed
payload paths and roles, the derivation documents and, where a file has no
byte identity of its own, the semantic checks that must hold for it.

The candidate may propose its own expectation for the acceptance matrix, but
that proposal is clearly labelled as a fixture and it never replaces the Root
binding.
"""
import argparse
import hashlib
import json
import os
import sys

FIXTURE_MARKER = 'FIXTURE_EXPECTATION_NOT_THE_ROOT_BINDING'


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as handle:
        while True:
            chunk = handle.read(1024 * 1024)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


class Refused(Exception):
    pass


def fail(reason, detail=None):
    payload = {'ok': False, 'reason': reason}
    if detail is not None:
        payload['detail'] = detail
    print(json.dumps(payload, ensure_ascii=False, sort_keys=True, indent=2))
    sys.exit(3)


def load_json(path):
    with open(path, 'rb') as handle:
        return json.loads(handle.read().decode('utf-8'))


def check_evidence_reference(role, digest, input_hashes, fixture_hashes):
    """Every evidence reference must resolve to a pinned original or a fixture.

    An unknown role is a refusal; it is never counted as a fixture.
    """
    if role in input_hashes:
        if input_hashes[role] != digest:
            raise Refused('evidence_reference_hash_does_not_match_the_original:' + str(role))
        return True
    if role in fixture_hashes:
        if fixture_hashes[role] != digest:
            raise Refused('evidence_reference_hash_does_not_match_the_fixture:' + str(role))
        return True
    raise Refused('evidence_reference_does_not_resolve_to_an_admitted_original:' + str(role))


def physical_files(root):
    found = {}
    for base, directories, files in os.walk(root):
        for name in directories:
            if os.path.islink(os.path.join(base, name)):
                raise Refused('package_contains_a_linked_directory:' + name)
        directories[:] = sorted(directories)
        for name in sorted(files):
            path = os.path.join(base, name)
            if os.path.islink(path):
                raise Refused('package_contains_a_symlink:' + os.path.relpath(path, root))
            found[os.path.relpath(path, root).replace(os.sep, '/')] = path
    return found


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--package', default='/work/package')
    parser.add_argument('--expectation', required=True)
    parser.add_argument('--source', default='/work/source')
    parser.add_argument('--runtime', default='/work/import/runtime')
    parser.add_argument('--output', default=None)
    args = parser.parse_args()

    package = args.package
    expectation = load_json(args.expectation)
    if expectation.get('schema') != 'fams.fact-source-node.external-expectations.v1':
        fail('the_expectation_has_the_wrong_schema')
    is_fixture = bool(expectation.get('fixture')) or FIXTURE_MARKER in json.dumps(expectation)

    manifest_path = os.path.join(package, 'manifest.json')
    if not os.path.isfile(manifest_path):
        fail('the_package_has_no_manifest')
    if not is_fixture:
        if not expectation.get('manifestSha256') or sha256_file(manifest_path) != expectation['manifestSha256']:
            fail('the_manifest_does_not_match_the_root_binding')
    manifest = load_json(manifest_path)
    items = manifest.get('items', [])
    files = physical_files(package)

    # 1. the fixed payload set of the external expectation
    expected = {}
    for item in expectation.get('fixedPayloads', []):
        expected[item['path']] = item
    if len(expected) != len(expectation.get('fixedPayloads', [])):
        fail('duplicate_expected_payload')
    sources = expectation.get('sourceFiles') or []
    if not is_fixture and not sources:
        fail('the_root_binding_has_no_source_set')
    if sources:
        pinned_sources = {'source/' + item['path']: item for item in sources}
        actual_sources = {p for p in files if p.startswith('source/')}
        if len(pinned_sources) != len(sources) or actual_sources != set(pinned_sources):
            fail('source_set_differs_from_root_binding')
        for path, pin in pinned_sources.items():
            if sha256_file(files[path]) != pin['sha256'] or os.path.getsize(files[path]) != pin['bytes']:
                fail('source_identity_differs_from_root_binding', path)
        if os.path.realpath(args.source) != os.path.realpath(os.path.join(package, 'source')):
            fail('readback_must_use_the_bound_packaged_source')
    present = {path for path in files if not path.startswith('source/')
               and path != 'manifest.json'}
    if present != set(expected):
        fail('the_physical_payload_set_does_not_match_the_external_expectation',
             {'missing': sorted(set(expected) - present),
              'unexpected': sorted(present - set(expected))})
    if expectation.get('mustVerifyPhysicalExactSet') and present != set(expected):
        fail('the_physical_payload_set_does_not_match_the_external_expectation')

    # 2. every payload file has the byte identity the expectation gives
    for path, item in sorted(expected.items()):
        file_path = files[path]
        if item.get('sha256'):
            digest = sha256_file(file_path)
            if digest != item['sha256']:
                fail('the_payload_hash_does_not_match_the_expectation',
                     {'path': path, 'expected': item['sha256'], 'actual': digest})
            if item.get('bytes') is not None and os.path.getsize(file_path) != int(item['bytes']):
                fail('the_payload_size_does_not_match_the_expectation', path)

    # 3. the manifest of the candidate must agree with the physical set
    listed = {item['path'] for item in items}
    if len(listed) != len(items):
        fail('duplicate_manifest_entry')
    for item in items:
        pin = expected.get(item['path'])
        if not is_fixture and pin and item.get('role') != pin.get('role'):
            fail('manifest_role_differs_from_root_binding', item['path'])
    if listed != set(files) - {'manifest.json'}:
        fail('the_candidate_manifest_does_not_cover_the_physical_set',
             {'missing': sorted(listed - (set(files) - {'manifest.json'})),
              'unexpected': sorted((set(files) - {'manifest.json'}) - listed)})
    for item in items:
        path = files[item['path']]
        if os.path.getsize(path) != int(item['bytes']):
            fail('the_manifest_size_does_not_match_the_file', item['path'])
        if sha256_file(path) != item['sha256']:
            fail('the_manifest_hash_does_not_match_the_file', item['path'])

    # 4. the derivation documents of the expectation
    derivation = expectation.get('derivation', {})
    config = os.path.join(package, 'config')
    policy_path = os.path.join(config, 'policy.json')
    authority_path = os.path.join(config, 'authority.json')
    for key, path in (('authority', authority_path), ('inputs', None)):
        entry = derivation.get(key)
        if not entry or not path:
            continue
        if sha256_file(path) != entry.get('sha256'):
            fail('the_packaged_%s_does_not_match_the_derivation' % key, key)
    if derivation.get('policy'):
        expected_policy = derivation['policy'].get('sha256')
        actual_policy = sha256_file(policy_path)
        if expected_policy and actual_policy != expected_policy:
            # The Root owner may still pin the frozen source policy while the
            # candidate ships the derived one; that is a refusal with a clear
            # reason, not a silent acceptance.
            fail('the_packaged_policy_does_not_match_the_expected_policy',
                 {'expected': expected_policy, 'actual': actual_policy,
                  'note': 'the Root owner updates the config binding of the expectation '
                          'for the derived configuration'})

    authority = load_json(authority_path)
    requests = load_json(os.path.join(config, 'requests.json'))

    # 5. the semantic checks of the expectation
    input_hashes = {}
    for path, item in expected.items():
        if path.startswith('inputs/') and item.get('sha256'):
            input_hashes[os.path.basename(path)[:-4]] = item['sha256']
    fixture_hashes = {}
    fixtures_dir = os.path.join(args.source, 'fixtures')
    if os.path.isdir(fixtures_dir):
        for name in sorted(os.listdir(fixtures_dir)):
            path = os.path.join(fixtures_dir, name)
            if os.path.isfile(path):
                fixture_hashes[name] = sha256_file(path)
    # the roles of the fixture sources are bound to their file by the policy
    policy_document = load_json(policy_path)
    for provider in policy_document.get('nodeBindings', {}).get('providers', {}).values():
        for role, binding in (provider.get('roles') or {}).items():
            if binding.get('admission') != 'nativeSnapshot':
                continue
            name = binding.get('path')
            path = os.path.join(fixtures_dir, name) if name else None
            if path and os.path.isfile(path):
                fixture_hashes[role] = sha256_file(path)

    policy_hash = sha256_file(policy_path)
    authority_hash = sha256_file(authority_path)
    sys.path.insert(0, args.source)
    from fact_source_node.protocol import (fact_id as compute_fact_id,
                                           normalize_request,
                                           request_id as compute_request_id)

    semantic_results = []
    for path, item in sorted(expected.items()):
        for check_text in item.get('semanticChecks', []):
            outcome = run_semantic_check(check_text, path, package, files, requests,
                                         authority, policy_hash, authority_hash,
                                         input_hashes, fixture_hashes,
                                         compute_fact_id, compute_request_id,
                                         normalize_request)
            semantic_results.append({'path': path, 'check': check_text,
                                     'passed': outcome['passed'], 'detail': outcome['detail']})
            if not outcome['passed']:
                fail('a_semantic_check_of_the_expectation_failed',
                     {'path': path, 'check': check_text, 'detail': outcome['detail']})

    # 6. the values and the locators are re-derived from the sealed originals
    readback = {}
    try:
        from fact_source_node.parsers import html_doc, pdf_doc
    except Exception as error:
        fail('the_verifier_could_not_load_the_parsers:' + type(error).__name__)
    pdf_path = os.path.join(package, 'inputs', 'real_document_pdf.raw')
    html_path = os.path.join(package, 'inputs', 'real_document_html.raw')
    if os.path.isfile(pdf_path) and os.path.isfile(html_path):
        with open(pdf_path, 'rb') as handle:
            pdf_data = handle.read()
        with open(html_path, 'rb') as handle:
            html_data = handle.read()
        pdf_parsed = pdf_doc.extract_pdf_document(pdf_data, args.runtime)
        html_parsed = html_doc.extract_html_document(html_data)
        texts = {'real_document_pdf': pdf_parsed.get('text'),
                 'real_document_html': html_parsed.get('text')}
        page_hashes = pdf_parsed.get('pageTextSha256', {})
        for path, item in sorted(expected.items()):
            if not path.startswith('results/'):
                continue
            bundle = load_json(files[path])
            if bundle.get('scope') != 'standard_document_identity_only':
                continue
            for name, field in (bundle.get('fields') or {}).items():
                for observation in field.get('observations') or []:
                    locator = observation.get('locator') or {}
                    role = observation.get('sourceRole')
                    if role == 'real_document_html':
                        if not locator.get('bodyTextSha256') or locator.get('kind') != 'html_body':
                            fail('the_locator_text_hash_does_not_match_the_original', path)
                        if locator.get('bodyTextSha256') and texts.get(role):
                            if locator['bodyTextSha256'] != hashlib.sha256(
                                    texts[role].encode('utf-8')).hexdigest():
                                fail('the_locator_text_hash_does_not_match_the_original',
                                     {'result': path, 'field': name, 'role': role})
                    elif role == 'real_document_pdf':
                        page = str(locator.get('page'))
                        if not locator.get('pageTextSha256') or page not in page_hashes or locator.get('kind') != 'pdf_page':
                            fail('the_locator_text_hash_does_not_match_the_original', path)
                        if locator.get('pageTextSha256') and page in page_hashes:
                            if locator['pageTextSha256'] != page_hashes[page]:
                                fail('the_locator_text_hash_does_not_match_the_original',
                                     {'result': path, 'field': name, 'role': role})
                    elif not locator.get('kind'):
                        fail('an_observation_has_no_locator', {'result': path, 'field': name})
                    parsed = html_parsed if role == 'real_document_html' else pdf_parsed
                    matched = [o for o in parsed.get('observations', [])
                               if o.get('field') == name and o.get('value') == observation.get('value')
                               and o.get('locator') == locator]
                    if not matched:
                        fail('the_locator_text_hash_does_not_match_the_original', {'result': path, 'field': name})
                    if observation.get('sourceSha256') != input_hashes.get(role):
                        fail('observation_source_hash_differs', path)
            values = authority.get('proofs', [])
            readback[path] = {'documentObservationsRederived': True, 'pageCount': pdf_parsed.get('pageTotal')} 

    # Re-decode all table cells from the bound originals, not the bundle's samples.
    for result_role in ('membership', 'daily-fixture'):
        path = 'results/' + result_role + '.json'
        try:
            readback[path] = rederive_table(load_json(files[path]), requests[result_role], policy_document, authority, package, args.source)
        except Refused as error:
            fail('table_readback_refused', str(error))

    # 7. the evidence references of every result
    closed = 0
    for path, item in sorted(expected.items()):
        if not path.startswith('results/'):
            continue
        bundle = load_json(files[path])
        for name, field in (bundle.get('fields') or {}).items():
            refs = field.get('evidenceRefs') or []
            if field.get('grantedUse') != 'discovery_only' and not refs:
                fail('usable_field_has_no_evidence_reference', {'path': path, 'field': name})
            for ref in refs:
                try:
                    check_evidence_reference(ref.get('role'), ref.get('sha256'),
                                            input_hashes, fixture_hashes)
                except Refused as error:
                    fail('an_evidence_reference_is_not_closed', str(error))
                closed += 1

    report = {
        'ok': True,
        'package': os.path.abspath(package),
        'expectationIsAFixture': is_fixture,
        'files': len(files),
        'closedEvidenceReferences': closed,
        'readback': readback,
        'semanticChecks': semantic_results,
        'note': ('the values were re-derived from the sealed originals in this process; '
                 'the expectation comes from outside the package'),
    }
    if args.output:
        with open(args.output, 'wb') as handle:
            handle.write(json.dumps(report, indent=2, sort_keys=True,
                                    ensure_ascii=False).encode('utf-8') + b'\n')
    print(json.dumps(report, ensure_ascii=False, sort_keys=True, indent=2))
    return 0



def rederive_table(bundle, request, policy, authority, package, source):
    from fact_source_node.parsers import tables
    from fact_source_node.sealed import baostock_decode
    contract = request['tableContract']; decoded = {}
    for provider in policy.get('nodeBindings', {}).get('providers', {}).values():
        for role, binding in provider.get('roles', {}).items():
            if request['scope'] not in binding.get('scopes', []):
                continue
            if binding.get('admission') == 'nativeSnapshot':
                file_path = os.path.join(source, 'fixtures', binding['path'])
            else:
                file_path = os.path.join(package, 'inputs', role + '.raw')
            if not os.path.isfile(file_path):
                raise Refused('table_original_missing:' + role)
            raw = open(file_path, 'rb').read()
            if hashlib.sha256(raw).hexdigest() != binding['sha256']:
                raise Refused('table_original_hash_differs:' + role)
            if binding.get('frameId'):
                frame = authority['frameDescriptors'][binding['frameId']]
                data = baostock_decode.decode(raw, frame)
                if data.get('errorCode') != '0':
                    raise Refused('table_frame_redecode_failed')
                parsed = {'rows': [{k: {'value': str(v)} for k,v in zip(data['fields'], row)} for row in data['rows']]}
            elif binding.get('mediaType') == 'text/csv':
                parsed = tables.parse_csv_table(raw, binding.get('columnTypes'))
            else:
                parsed = tables.parse_json_table(raw, binding.get('columnTypes'))
            if parsed.get('rejectedRows'):
                raise Refused('table_redecode_has_rejected_rows')
            decoded[role] = parsed['rows']
    seen = set(); actual_rows = (bundle.get('rows') or {}).get('rows') or []
    expected_keys = set()
    for source_rows in decoded.values():
        for row in source_rows:
            if contract.get('dateColumn') and row.get(contract['dateColumn'], {}).get('value') != contract.get('date'):
                continue
            if contract.get('entity') is not None and row.get(contract['entityColumn'], {}).get('value') != contract['entity']:
                continue
            expected_keys.add(tuple(row[k]['value'] for k in contract['rowKeys']))
    for row in actual_rows:
        key = tuple(row['rowKey'])
        if key in seen or key not in expected_keys:
            raise Refused('table_row_key_is_duplicate_or_not_in_original')
        seen.add(key)
        for role in row['sourceRoles']:
            index = row['rowIndexBySource'].get(role)
            if role not in decoded or not isinstance(index, int) or not 0 <= index < len(decoded[role]):
                raise Refused('table_locator_does_not_resolve')
            cells = decoded[role][index]
            if tuple(cells[k]['value'] for k in contract['rowKeys']) != key:
                raise Refused('table_locator_key_differs')
            for field in request['requiredFields']:
                if field not in cells or cells[field]['value'] != row['cells'].get(field):
                    raise Refused('table_cell_differs_from_original:' + field)
    row_report = bundle.get('rows') or {}
    if row_report.get('selectedRowCount') != len(expected_keys):
        raise Refused('table_selected_count_differs')
    if not row_report.get('rowsTruncated') and seen != expected_keys:
        raise Refused('table_rows_omitted_without_truncation')
    for field, field_data in bundle['fields'].items():
        for obs in field_data.get('observations', []):
            loc = obs.get('locator') or {}; role = obs.get('sourceRole'); index = loc.get('rowIndex')
            if role not in decoded or not isinstance(index, int) or not 0 <= index < len(decoded[role]):
                raise Refused('table_field_locator_missing')
            original = decoded[role][index].get(field, {}).get('value')
            if loc.get('column') != field or original != obs.get('rawValue') or original != obs.get('value'):
                raise Refused('table_field_observation_differs_from_original')
    return {'allSelectedKeysRederived': len(expected_keys), 'publishedRowsVerified': len(actual_rows)}


def run_semantic_check(text, path, package, files, requests, authority, policy_hash,
                       authority_hash, input_hashes, fixture_hashes, compute_fact_id,
                       compute_request_id, normalize_request):
    lowered = text.lower()
    if 'equal1371' in lowered or 'fixed requests' in lowered:
        problems = []
        for role, key in (('document-initial', 'factRequestInitial'),
                          ('document-promoted', 'factRequestPromoted')):
            expected = authority.get(key)
            actual = requests.get(role)
            if actual != expected:
                problems.append({'role': role, 'expected': expected, 'actual': actual})
        return {'passed': not problems, 'detail': {'problems': problems}}
    if 'provider_observed_scope' in lowered:
        request = requests.get('membership') or {}
        scope = request.get('scope', '')
        return {'passed': scope.startswith('provider_observed'),
                'detail': {'scope': scope}}
    if 'non-economic' in lowered or 'non_economic' in lowered:
        request = requests.get('daily-fixture') or {}
        scope = request.get('scope', '')
        return {'passed': scope == 'synthetic_daily_fixture_scope',
                'detail': {'scope': scope}}
    if 'identity preserved' in lowered:
        role = path.split('/')[-1].replace('.json', '')
        request = requests.get(role)
        if request is None:
            return {'passed': False, 'detail': {'reason': 'the request is not packaged'}}
        bundle = load_json(files[path])
        normalized = normalize_request(request)
        fields = set(bundle.get('fields') or {})
        required = set(normalized['requiredFields'])
        return {'passed': (bundle.get('factId') == compute_fact_id(normalized)
                           and bundle.get('requestId')
                           == compute_request_id(normalized, policy_hash)
                           and bundle.get('authorityHash') == authority_hash
                           and bundle.get('requestedUse') == normalized['requestedUse']
                           and fields == required),
                'detail': {'factId': bundle.get('factId'),
                           'requestId': bundle.get('requestId'),
                           'missingFields': sorted(required - fields),
                           'unexpectedFields': sorted(fields - required)}}
    if 'refs closed' in lowered:
        bundle = load_json(files[path])
        problems = []
        for name, field in (bundle.get('fields') or {}).items():
            for ref in field.get('evidenceRefs') or []:
                try:
                    check_evidence_reference(ref.get('role'), ref.get('sha256'),
                                            input_hashes, fixture_hashes)
                except Refused as error:
                    problems.append(str(error))
        return {'passed': not problems, 'detail': {'problems': problems}}
    if 'no unauthorized uses' in lowered:
        bundle = load_json(files[path])
        requested = bundle.get('requestedUse')
        allowed = bundle.get('allowedUses') or []
        order = ['discovery_only', 'engineering_scoped', 'current_verified',
                 'historical_pit']
        problems = []
        if requested in ('current_verified', 'historical_pit') and requested in allowed:
            proof = (bundle.get('proofs') or {})
            promoted = any(report.get('promotable') for report in proof.values())
            if not promoted:
                problems.append('the_requested_use_is_granted_without_a_promotable_proof')
        for name, field in (bundle.get('fields') or {}).items():
            granted = field.get('grantedUse')
            if requested in order and granted in order:
                if order.index(granted) > order.index(requested):
                    problems.append('a_field_exceeds_the_requested_use:' + name)
        return {'passed': not problems, 'detail': {'problems': problems,
                                                  'requestedUse': requested,
                                                  'allowedUses': allowed}}
    return {'passed': False, 'detail': {'reason': 'unimplemented_required_semantic_check'}}


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Refused as error:
        fail('the_verifier_refused', str(error))
