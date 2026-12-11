"""Candidate external admission of the pinned originals and trust anchors.

R1 correction M1: the expected hash of an original never comes from an editable
file.  It comes from the frozen input document 1366, the Root authority 1371,
the effective source policy 1377 and the resource authorization 1376, whose own
hashes are the constants of this module.  The only extension is a controlled
mechanical snapshot of the authorized native implementation directory, which
may never claim a provenance, a use or a network permission.

The constants below are the ones the stage documents pin.  Root re-verifies
them and, after it has reviewed the actual source, it signs the final binding
outside the candidate; this module never signs anything.
"""
import os

from .canonical import loads_strict, sha256_hex
from .errors import BoundaryViolation

STAGE_ID = 'FACT_SOURCE_NODE_STAGE2_3'

#: The frozen stage documents this node is admitted against.
PINNED_DOCUMENT_SHA256 = {
    'inputs1366': '904efd00528c897f40a93cbdba34503ec7550ab60489642d787842a0680c5dd6',
    'authority1371': 'f1213023fe3b3a5e696d9b575cce1513be9e74f8684f159cc4dd7e5875c0b4b1',
    'policy1377': '9e8235651e4c9ba220e8d30d8d72f51c5503d0c4b8a1b330426b7047a58c0c40',
    'authorization1376': '326c48802134a25447344ec14ee275fd37d81138bbf25f96d54e0b75cd79dedf',
    'policy1382': 'c7b38ce15316dac96b561f2499e3976dc0864d8d82ba7f89aa16151d29fb5df7',
    'authorization1380': 'cecc987674efcad541b3d02975bfb9f24f3dfe697038b4e42c6d65344fbf05bf',
    'contract1365': '37da0ddd7370e064004257571d36edd6dd3a72813d533c8bb05b514b54d23180',
}

#: The contract resource hard caps after the user authorized expansion
#: (1376): only these three values changed; every other cap is unchanged.
AUTHORIZED_RESOURCE_CAPS = {
    'allPersistentAcrossStageMaxBytes': 4294967296,
    'rawAcrossStageMaxBytes': 3221225472,
    'engineeringAcrossStageMaxBytes': 75497472,
}

#: The import and runtime roots are fixed by the contract, not by a profile.
FIXED_IMPORT_ROOT = '/work/import'
FIXED_RUNTIME_ROOT = '/work/import/runtime'

#: The markers of the derived block.  Removing the block from the derived
#: policy reproduces the effective policy byte for byte.
NODE_BINDINGS_MARKER = '  "nodeBindings": {'
NODE_BINDINGS_NOTE_MARKER = '  "nodeBindingsNote": '


def strip_policy_block(text):
    """Remove the derived nodeBindings block from a derived policy text."""
    start = text.find(NODE_BINDINGS_MARKER)
    if start < 0:
        raise BoundaryViolation('the_derived_policy_has_no_node_bindings_block')
    note = text.find(NODE_BINDINGS_NOTE_MARKER, start)
    if note < 0:
        raise BoundaryViolation('the_derived_policy_has_no_node_bindings_note')
    line_end = text.find('\n', note)
    if line_end < 0:
        raise BoundaryViolation('the_derived_policy_layout_is_unexpected')
    return text[:start] + text[line_end + 1:]


#: The byte sizes that the frozen documents already pin for the originals.
FIXED_ORIGINAL_BYTES = {
    'real_document_pdf': 542751,
    'real_document_html': 15894,
    'failed_prefix_negative': 8388608,
    'observed_membership_table': 264509,
    'observed_industry_row': 293,
}

#: The roles whose completeness the Root authority records.
COMPLETE_ROLES = ('real_document_pdf', 'real_document_html',
                  'observed_membership_table', 'observed_industry_row')
INCOMPLETE_ROLES = ('failed_prefix_negative',)


def verify_document(path, kind):
    """Open a pinned stage document and confirm its own hash."""
    expected = PINNED_DOCUMENT_SHA256.get(kind)
    if expected is None:
        raise BoundaryViolation('unknown_admitted_document:' + str(kind))
    if not isinstance(path, str) or not path:
        raise BoundaryViolation('admitted_document_path_missing:' + str(kind))
    try:
        with open(path, 'rb') as handle:
            raw = handle.read()
    except OSError as exc:
        raise BoundaryViolation('admitted_document_unreadable:%s:%s' % (kind, exc))
    digest = sha256_hex(raw)
    if digest != expected:
        raise BoundaryViolation('admitted_document_hash_mismatch:%s' % kind)
    try:
        document = loads_strict(raw.decode('utf-8'))
    except Exception as exc:
        raise BoundaryViolation('admitted_document_not_valid_json:%s:%s'
                                % (kind, type(exc).__name__))
    return {'kind': kind, 'path': path, 'sha256': digest, 'document': document}


def pinned_raw_map(inputs_document):
    """The role -> path/hash/bytes map that the frozen input document pins."""
    out = {}
    for item in inputs_document.get('rawInputs', []):
        out[item['role']] = {'path': item['path'], 'sha256': item['sha256'],
                             'bytes': item['bytes'], 'complete': item.get('complete', True)}
    for item in inputs_document.get('files', []):
        name = os.path.basename(item['path'])
        if name == 'pinned-pdf-runtime.zip':
            out['pinned_pypdf_runtime'] = {'path': item['path'], 'sha256': item['sha256'],
                                           'bytes': item['bytes'], 'complete': True}
    return out


def authority_role_map(authority_document):
    """The role -> hash/complete/family map that the Root authority pins."""
    out = {}
    for item in authority_document.get('trustedRawRoles', []):
        out[item['role']] = {'sha256': item['sha256'], 'bytes': item.get('bytes'),
                             'complete': item.get('complete', True),
                             'family': item.get('verifiedFamily', 'unknown')}
    return out


def admitted_raw(role, raw_map, authority_map):
    """Return the admitted record of a role.

    The hash and the completeness come from the Root authority when the role
    is one it pins, and from the frozen input document otherwise.  Both must
    agree; an editable file may not re-sign an original.
    """
    record = raw_map.get(role)
    authority_record = authority_map.get(role)
    if record is None and authority_record is None:
        raise BoundaryViolation('role_not_admitted:' + str(role))
    sha = None
    complete = None
    source = None
    if authority_record is not None:
        sha = authority_record['sha256']
        complete = authority_record['complete']
        source = 'authority1371'
    if record is not None:
        if sha is not None and record['sha256'] != sha:
            raise BoundaryViolation('admitted_hash_disagreement:' + str(role))
        sha = record['sha256']
        complete = record.get('complete', complete)
        source = 'inputs1366'
    if complete is None:
        complete = True
    if role in FIXED_ORIGINAL_BYTES:
        expected_bytes = FIXED_ORIGINAL_BYTES[role]
        if record is not None and int(record['bytes']) != expected_bytes:
            raise BoundaryViolation('admitted_bytes_disagreement:' + str(role))
    return {'role': role, 'sha256': sha, 'complete': bool(complete),
            'bytes': (record or {}).get('bytes'), 'path': (record or {}).get('path'),
            'authority': source}
