#!/usr/bin/env python3
"""Host side bookkeeping: derive the executable configuration and the input
manifest from the frozen stage documents.

R1 correction M1: the manifest no longer carries a host path and a hash that
it computed itself.  It names a role and an admission kind; the expected hash
of an original comes from 1366 or 1371, whose own hashes are the constants of
``fact_source_node/admission.py``.  The only extension is a controlled
mechanical snapshot of the authorized native implementation directory.

* ``config/policy.json`` is the effective source policy 1377 plus one
  ``nodeBindings`` block.  Removing that block reproduces 1377 byte for byte.
* ``config/authority.json`` is a byte identical copy of 1371.
* ``config/requests.json`` holds the two 1371 document requests and the two
  explicitly labelled membership and daily fixture requests.
* ``fact_source_node/inputs/input-manifest.json`` pins every file that is
  handed into a sandbox job.
"""
import hashlib
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DOC = ('/mnt/c/workSpace/financial-asset-manager/docs/audits/'
       '2026-11-01-equity-leader-grid-backtest-fams-ux/')
NATIVE = ('/home/administrator/.local/share/fams-research/documents/'
          'fact-source-node-20261121/')
JOBS = '/home/administrator/.local/share/fams-research/jobs/'

SOURCE_POLICY = DOC + '1377_FACT_SOURCE_NODE_EFFECTIVE_SOURCE_POLICY.json'
AUTHORITY = DOC + '1371_FACT_SOURCE_NODE_ROOT_AUTHORITY.json'
INPUTS = DOC + '1366_FACT_SOURCE_NODE_IMPLEMENTATION_INPUTS.json'
AUTHORIZATION = DOC + '1376_FACT_SOURCE_NODE_RESOURCE_AUTHORIZATION.json'

PINNED = {
    'inputs1366': ('904efd00528c897f40a93cbdba34503ec7550ab60489642d787842a0680c5dd6',
                   INPUTS),
    'authority1371': ('f1213023fe3b3a5e696d9b575cce1513be9e74f8684f159cc4dd7e5875c0b4b1',
                      AUTHORITY),
    'policy1377': ('9e8235651e4c9ba220e8d30d8d72f51c5503d0c4b8a1b330426b7047a58c0c40',
                   SOURCE_POLICY),
    'authorization1376': ('326c48802134a25447344ec14ee275fd37d81138bbf25f96d54e0b75cd79dedf',
                          AUTHORIZATION),
}

RAW_ROLES = ('real_document_pdf', 'real_document_html', 'failed_prefix_negative',
             'observed_membership_table', 'observed_industry_row')
FIXTURE_FILES = ('daily_prices_fixture.json', 'daily_prices_fixture.csv',
                 'daily_prices_percent_fixture.csv', 'daily_prices_conflict_fixture.csv',
                 'conflicting_document_fixture.html')


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def sha256_file(path):
    with open(path, 'rb') as handle:
        return sha256_bytes(handle.read())


def write_json(path, value):
    data = (json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2) + '\n').encode('utf-8')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as handle:
        handle.write(data)
    return data


def _derive_policy_text(original_bytes, bindings):
    """Insert the nodeBindings block textually before the last top level key.

    The effective source policy is not re-serialised, so every original byte
    survives.  Removing exactly the inserted block restores the document byte
    for byte, which the runtime check of the node repeats.
    """
    text = original_bytes.decode('utf-8')
    if not text.endswith('}\n'):
        raise SystemExit('unexpected source policy layout')
    note = ('nodeBindings binds the registered providers to the pinned originals and to '
            'the fixed controlled import root; removing this block and '
            'nodeBindingsNote reproduces the effective source policy 1377 byte for byte')
    document = json.loads(text)
    last_key = list(document.keys())[-1]
    marker = '  %s' % json.dumps(last_key, ensure_ascii=False)
    position = text.rfind(marker)
    if position < 0:
        raise SystemExit('the last key of the effective policy was not found')
    block = ('  "nodeBindings": '
             + json.dumps(bindings, ensure_ascii=False, sort_keys=True, indent=2)
             + ',\n  "nodeBindingsNote": '
             + json.dumps(note, ensure_ascii=False)
             + ',\n')
    derived = text[:position] + block + text[position:]
    json.loads(derived)
    return derived, block


def build_bindings(policy, authority, inputs):
    trusted = {item['role']: item for item in authority['trustedRawRoles']}
    bindings = {
        'importRoot': '/work/import',
        'runtimeRoot': '/work/import/runtime',
        'rootTicketPath': None,
        'rootExpectationPath': None,
        'providers': {
            'csrc_document': {
                'roles': {},
                'note': ('live only; no local original is bound in the first gate and no '
                         'Root execution ticket exists'),
            },
            'sealed_document_import': {
                'roles': {
                    'real_document_pdf': {
                        'path': 'real_document_pdf.raw',
                        'sha256': trusted['real_document_pdf']['sha256'],
                        'bytes': trusted['real_document_pdf']['bytes'],
                        'mediaType': 'application/pdf',
                        'capability': 'document',
                        'scopes': ['standard_document_identity_only'],
                        'basis': 'standard_document_identity_only',
                        'admission': 'pinnedRaw',
                    },
                    'real_document_html': {
                        'path': 'real_document_html.raw',
                        'sha256': trusted['real_document_html']['sha256'],
                        'bytes': trusted['real_document_html']['bytes'],
                        'mediaType': 'text/html',
                        'capability': 'document',
                        'scopes': ['standard_document_identity_only'],
                        'basis': 'standard_document_identity_only',
                        'admission': 'pinnedRaw',
                    },
                    'failed_prefix_negative': {
                        'path': 'failed_prefix_negative.raw',
                        'sha256': trusted['failed_prefix_negative']['sha256'],
                        'bytes': trusted['failed_prefix_negative']['bytes'],
                        'mediaType': 'application/pdf',
                        'capability': 'document',
                        'scopes': ['standard_document_identity_only'],
                        'negativeControlOnly': True,
                        'basis': 'standard_document_identity_only',
                        'admission': 'pinnedRaw',
                        'note': ('an 8388608 byte failed prefix; it may never serve as a '
                                 'complete original and it is never selected as a route'),
                    },
                },
            },
            'sealed_membership_import': {
                'roles': {
                    'observed_membership_table': {
                        'path': 'observed_membership_table.raw',
                        'sha256': trusted['observed_membership_table']['sha256'],
                        'bytes': trusted['observed_membership_table']['bytes'],
                        'mediaType': 'application/octet-stream',
                        'capability': 'membership',
                        'scopes': ['provider_observed_listing_scope'],
                        'frameId': 'PF_UNIVERSE_2026',
                        'basis': 'provider_observed_listing_frame',
                        'units': 'count_of_listed_codes',
                        'calendar': 'provider_frame_argument_echo',
                        'columnTypes': {'code': 'string', 'code_name': 'string',
                                        'tradeStatus': 'string'},
                        'admission': 'pinnedRaw',
                    },
                    'observed_industry_row': {
                        'path': 'observed_industry_row.raw',
                        'sha256': trusted['observed_industry_row']['sha256'],
                        'bytes': trusted['observed_industry_row']['bytes'],
                        'mediaType': 'application/octet-stream',
                        'capability': 'membership',
                        'scopes': ['provider_observed_industry_row_scope'],
                        'frameId': 'PF_INDUSTRY_2026',
                        'basis': 'provider_observed_industry_frame',
                        'units': 'classification_label',
                        'calendar': 'provider_frame_argument_echo',
                        'columnTypes': {'updateDate': 'date', 'code': 'string',
                                        'code_name': 'string', 'industry': 'string',
                                        'industryClassification': 'string'},
                        'admission': 'pinnedRaw',
                    },
                },
            },
            'json_table_import': {
                'roles': {
                    'daily_json_fixture': {
                        'path': 'daily_prices_fixture.json',
                        'sha256': _fixture_hash('daily_prices_fixture.json'),
                        'bytes': _fixture_size('daily_prices_fixture.json'),
                        'mediaType': 'application/json',
                        'capability': 'daily',
                        'scopes': ['synthetic_daily_fixture_scope'],
                        'fixture': True,
                        'basis': 'unadjusted_close',
                        'units': 'price_points',
                        'calendar': 'FIXTURE',
                        'columnTypes': {'date': 'date', 'entity': 'string',
                                        'close': 'decimal', 'label': 'string',
                                        'price_basis': 'string', 'unit': 'string'},
                        'admission': 'nativeSnapshot',
                    },
                },
            },
            'csv_table_import': {
                'roles': {
                    'daily_csv_fixture': {
                        'path': 'daily_prices_fixture.csv',
                        'sha256': _fixture_hash('daily_prices_fixture.csv'),
                        'bytes': _fixture_size('daily_prices_fixture.csv'),
                        'mediaType': 'text/csv',
                        'capability': 'daily',
                        'scopes': ['synthetic_daily_fixture_scope'],
                        'fixture': True,
                        'basis': 'unadjusted_close',
                        'units': 'price_points',
                        'calendar': 'FIXTURE',
                        'columnTypes': {'date': 'date', 'entity': 'string',
                                        'close': 'decimal', 'label': 'string',
                                        'price_basis': 'string', 'unit': 'string'},
                        'admission': 'nativeSnapshot',
                    },
                },
            },
        },
    }
    bindings['cacheTtlSeconds'] = 3600
    return bindings


def build_requests(authority):
    return {
        'schema': 'fams.fact-source-node.requests.v1',
        'note': ('the two document requests are the Root authority requests; the '
                 'membership request uses the captured provider frame at the provider '
                 'observed scope; the daily request uses an explicitly synthetic '
                 'fixture and is not market data'),
        'document-initial': authority['factRequestInitial'],
        'document-promoted': authority['factRequestPromoted'],
        'membership': {
            'schemaVersion': 'fams.fact-request.v1',
            'factType': 'membership',
            'subject': 'CN.BAOSTOCK.PROVIDER.OBSERVED.LISTING',
            'period': {'start': '2026-03-16', 'end': '2026-03-16'},
            'asOf': '2026-11-21T00:00:00Z',
            'scope': 'provider_observed_listing_scope',
            'tableContract': {
                'entity': None,
                'entityColumn': 'code',
                'date': '2026-03-16',
                'dateColumn': None,
                'rowKeys': ['code'],
                'units': 'count_of_listed_codes',
                'basis': 'provider_observed_listing_frame',
                'calendar': 'provider_frame_argument_echo',
            },
            'requiredFields': ['code', 'code_name', 'tradeStatus'],
            'requestedUse': 'engineering_scoped',
        },
        'daily-fixture': {
            'schemaVersion': 'fams.fact-request.v1',
            'factType': 'daily',
            'subject': 'FIXTURE.DAILY.SYNTHETIC',
            'period': {'start': '2026-03-16', 'end': '2026-03-20'},
            'asOf': '2026-11-21T00:00:00Z',
            'scope': 'synthetic_daily_fixture_scope',
            'tableContract': {
                'entity': None,
                'entityColumn': 'entity',
                'date': '2026-03-16',
                'dateColumn': 'date',
                'rowKeys': ['entity', 'date'],
                'units': 'price_points',
                'basis': 'unadjusted_close',
                'calendar': 'FIXTURE',
            },
            'requiredFields': ['date', 'entity', 'close', 'label'],
            'requestedUse': 'engineering_scoped',
        },
    }


def build_manifest(policy_bytes, authority_bytes, requests_bytes, policy_document):
    items = []
    # The two admission documents travel with the job so that the bootstrap can
    # resolve the expected hash of every pinned original on its own.
    items.append({'role': 'inputs1366', 'kind': 'pinnedAdmission',
                  'documentKind': 'inputs1366', 'target': 'admission/inputs-1366.json'})
    items.append({'role': 'authority1371', 'kind': 'pinnedAdmission',
                  'documentKind': 'authority1371',
                  'target': 'admission/authority-1371.json'})
    for role in RAW_ROLES:
        items.append({'role': role, 'kind': 'pinnedRaw', 'target': 'import/' + role + '.raw'})
    items.append({'role': 'pinned_pypdf_runtime', 'kind': 'pinnedFile',
                  'inputSuffix': 'pinned-pdf-runtime.zip',
                  'target': 'import/runtime/pinned-pdf-runtime.zip'})
    for name in FIXTURE_FILES:
        items.append({'role': name, 'kind': 'nativeSnapshot',
                      'nativeRelative': 'fixtures/' + name,
                      'target': 'import/' + name,
                      'sha256': _fixture_hash(name), 'bytes': _fixture_size(name)})
    items.append({'role': 'policy', 'kind': 'derivedPolicy', 'target': 'config/policy.json',
                  'sha256': sha256_file(os.path.join(ROOT, 'config', 'policy.json')),
                  'bytes': os.path.getsize(os.path.join(ROOT, 'config', 'policy.json'))})
    items.append({'role': 'authority', 'kind': 'pinnedAuthority',
                  'target': 'config/authority.json'})
    items.append({'role': 'requests', 'kind': 'derivedRequests', 'target': 'config/requests.json',
                  'sha256': sha256_bytes(requests_bytes), 'bytes': len(requests_bytes)})
    items.append({'role': 'effective_policy_1377', 'kind': 'pinnedPolicy',
                  'target': 'config/effective-policy-1377.json'})
    items.append({'role': 'resource_authorization_1376', 'kind': 'pinnedAuthorization',
                  'target': 'config/resource-authorization-1376.json'})
    manifest = {
        'schema': 'fams.fact-source-node.input-manifest.v2',
        'stageId': 'FACT_SOURCE_NODE_STAGE2_3',
        'sourceDirectory': 'source',
        'nativeRoot': ROOT,
        'admissionDocuments': {
            kind: {'path': path, 'sha256': digest} for kind, (digest, path) in PINNED.items()
        },
        'items': items,
    }
    return manifest


def _fixture_hash(name):
    return sha256_file(os.path.join(ROOT, 'fixtures', name))


def _fixture_size(name):
    return os.path.getsize(os.path.join(ROOT, 'fixtures', name))


def main():
    for kind, (digest, path) in PINNED.items():
        actual = sha256_file(path)
        if actual != digest:
            raise SystemExit('pinned document hash mismatch: %s' % kind)
    policy_bytes = open(SOURCE_POLICY, 'rb').read()
    authority_bytes = open(AUTHORITY, 'rb').read()
    policy_document = json.loads(policy_bytes.decode('utf-8'))
    authority = json.loads(authority_bytes.decode('utf-8'))
    inputs = json.loads(open(INPUTS, 'rb').read().decode('utf-8'))

    bindings = build_bindings(policy_document, authority, inputs)
    derived_text, block = _derive_policy_text(policy_bytes, bindings)
    config_dir = os.path.join(ROOT, 'config')
    os.makedirs(config_dir, exist_ok=True)
    policy_out = os.path.join(config_dir, 'policy.json')
    with open(policy_out, 'wb') as handle:
        handle.write(derived_text.encode('utf-8'))
    with open(os.path.join(config_dir, 'authority.json'), 'wb') as handle:
        handle.write(authority_bytes)
    with open(os.path.join(config_dir, 'effective-policy-1377.json'), 'wb') as handle:
        handle.write(policy_bytes)
    with open(os.path.join(config_dir, 'resource-authorization-1376.json'), 'wb') as handle:
        handle.write(open(AUTHORIZATION, 'rb').read())
    requests_bytes = write_json(os.path.join(config_dir, 'requests.json'),
                                 build_requests(authority))

    derivation_ok = derived_text.replace(block, '', 1).encode('utf-8') == policy_bytes
    if not derivation_ok:
        raise SystemExit('the derived policy does not reproduce the effective policy')

    manifest = build_manifest(derived_text.encode('utf-8'), authority_bytes,
                              requests_bytes, policy_document)
    inputs_dir = os.path.join(ROOT, 'fact_source_node', 'inputs')
    os.makedirs(inputs_dir, exist_ok=True)
    manifest_bytes = write_json(os.path.join(inputs_dir, 'input-manifest.json'), manifest)

    report = {
        'effectivePolicySha256': sha256_bytes(policy_bytes),
        'derivedPolicySha256': sha256_file(policy_out),
        'derivationReproducesEffectivePolicy': derivation_ok,
        'authoritySha256': sha256_bytes(authority_bytes),
        'requestsSha256': sha256_bytes(requests_bytes),
        'inputManifestSha256': sha256_bytes(manifest_bytes),
        'manifestItems': len(manifest['items']),
    }
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0 if derivation_ok else 1


if __name__ == '__main__':
    sys.exit(main())
