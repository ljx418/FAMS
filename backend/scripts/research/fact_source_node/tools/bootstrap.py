#!/usr/bin/env python3
"""Sandbox bootstrap: verify the transferred archive before anything is used.

R1 correction M1: the archive and its exact set are verified *before* a single
file is installed, and the bootstrap that does the verification is itself hash
pinned before it runs.

The bootstrap

* confirms its own bytes against the hash it was given on the command line;
* reads the manifest out of the archive and confirms the manifest hash;
* confirms that the two admission documents (1366 and 1371) are the pinned
  ones and resolves the expected hash of every pinned original from them, so
  that an editable file can never re-sign an original;
* confirms the exact member set: a missing member, an extra member, a
  duplicate, a link, a device or an unsafe name is a refusal;
* confirms the hash of every member and the hash of the whole source tree;
* confirms that the derived policy still reproduces the effective source
  policy 1377 when its added block is removed;
* and only then installs the files into /work/import, /work/anchor,
  /work/config and /work/source, and unpacks the accepted runtime.
"""
import argparse
import hashlib
import json
import os
import shutil
import sys
import tarfile
import zipfile

PINNED_DOCUMENT_SHA256 = {
    'inputs1366': '904efd00528c897f40a93cbdba34503ec7550ab60489642d787842a0680c5dd6',
    'authority1371': 'f1213023fe3b3a5e696d9b575cce1513be9e74f8684f159cc4dd7e5875c0b4b1',
    'policy1377': '9e8235651e4c9ba220e8d30d8d72f51c5503d0c4b8a1b330426b7047a58c0c40',
    'authorization1376': '326c48802134a25447344ec14ee275fd37d81138bbf25f96d54e0b75cd79dedf',
}
ALLOWED_TARGET_ROOTS = ('import', 'anchor', 'config', 'admission', 'source')


class Refused(Exception):
    pass


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def refuse(reason, detail=None, work=None):
    report = {'ok': False, 'reason': reason}
    if detail is not None:
        report['detail'] = detail
    if work:
        try:
            with open(os.path.join(work, 'bootstrap-report.json'), 'wb') as handle:
                handle.write(json.dumps(report, indent=2, sort_keys=True).encode('utf-8') + b'\n')
        except OSError:
            pass
    sys.stderr.write('bootstrap refused: %s %s\n' % (reason, detail or ''))
    sys.exit(2)


def tree_hash(members):
    """The tree hash of the source snapshot, computed over the archive members."""
    digest = hashlib.sha256()
    for relative in sorted(members):
        digest.update(('%s:%s\n' % (relative, sha256_bytes(members[relative]))).encode('utf-8'))
    return digest.hexdigest()


def read_members(archive_path):
    """Read every member of the archive; refuse links, devices and duplicates."""
    members = {}
    with tarfile.open(archive_path, 'r:') as archive:
        for info in archive.getmembers():
            name = info.name
            if not info.isfile():
                raise Refused('archive_member_is_not_a_regular_file:' + name)
            if name.startswith('/') or '..' in name.split('/'):
                raise Refused('archive_member_name_is_unsafe:' + name)
            if name in members:
                raise Refused('archive_member_is_duplicated:' + name)
            handle = archive.extractfile(info)
            members[name] = handle.read()
    return members


def resolve_admission(members, manifest):
    """Resolve the expected hash of every pinned item from the admission."""
    admission_documents = {}
    for item in manifest.get('items', []):
        if item.get('kind') != 'pinnedAdmission':
            continue
        kind = item.get('documentKind')
        expected = PINNED_DOCUMENT_SHA256.get(kind)
        if expected is None:
            raise Refused('unknown_admission_document:' + str(kind))
        data = members.get('payload/' + item['target'])
        if data is None:
            raise Refused('admission_document_missing:' + str(kind))
        if sha256_bytes(data) != expected:
            raise Refused('admission_document_hash_mismatch:' + str(kind))
        admission_documents[kind] = json.loads(data.decode('utf-8'))
    if 'inputs1366' not in admission_documents or 'authority1371' not in admission_documents:
        raise Refused('the_admission_documents_are_incomplete')

    raw_map = {}
    for entry in admission_documents['inputs1366'].get('rawInputs', []):
        raw_map[entry['role']] = {'sha256': entry['sha256'], 'bytes': entry['bytes'],
                                  'complete': entry.get('complete', True)}
    authority_map = {}
    for entry in admission_documents['authority1371'].get('trustedRawRoles', []):
        authority_map[entry['role']] = {'sha256': entry['sha256'],
                                        'bytes': entry.get('bytes'),
                                        'complete': entry.get('complete', True)}

    expected = {}
    for item in manifest.get('items', []):
        kind = item.get('kind')
        role = item.get('role')
        if kind == 'pinnedAdmission':
            # the admission documents were verified above; their own hash is
            # the pinned one
            document_kind = item.get('documentKind')
            expected[role] = {'sha256': PINNED_DOCUMENT_SHA256.get(document_kind),
                              'complete': True}
            continue
        if kind == 'pinnedRaw':
            record = raw_map.get(role)
            authority_record = authority_map.get(role)
            if record is None and authority_record is None:
                raise Refused('pinned_role_is_not_admitted:' + str(role))
            sha = None
            complete = None
            if authority_record is not None:
                sha = authority_record['sha256']
                complete = authority_record['complete']
            if record is not None:
                if sha is not None and record['sha256'] != sha:
                    raise Refused('admitted_hash_disagreement:' + str(role))
                sha = record['sha256']
                complete = record.get('complete', complete)
            expected[role] = {'sha256': sha, 'complete': True if complete is None else complete}
        elif kind == 'pinnedFile':
            suffix = item.get('inputSuffix')
            found = None
            for entry in admission_documents['inputs1366'].get('files', []):
                if os.path.basename(entry['path']) == suffix:
                    found = entry
                    break
            if found is None:
                raise Refused('pinned_file_is_not_admitted:' + str(suffix))
            expected[role] = {'sha256': found['sha256'], 'complete': True}
        elif kind in ('pinnedAuthority', 'pinnedPolicy', 'pinnedAuthorization'):
            key = {'pinnedAuthority': 'authority1371', 'pinnedPolicy': 'policy1377',
                   'pinnedAuthorization': 'authorization1376'}[kind]
            document = admission_documents.get(key)
            if document is None:
                # the pinned document itself travels as a member and is verified
                # against its own constant below
                expected[role] = {'sha256': PINNED_DOCUMENT_SHA256[key], 'complete': True}
            else:
                expected[role] = {'sha256': PINNED_DOCUMENT_SHA256[key], 'complete': True}
        elif kind in ('derivedPolicy', 'derivedRequests', 'nativeSnapshot'):
            if not item.get('sha256'):
                raise Refused('native_snapshot_hash_missing:' + str(role))
            expected[role] = {'sha256': item['sha256'], 'complete': True}
        else:
            raise Refused('unknown_admission_kind:' + str(kind))
    return expected, admission_documents


NODE_BINDINGS_MARKER = '  "nodeBindings": {'
NODE_BINDINGS_NOTE_MARKER = '  "nodeBindingsNote": '


def check_derivation(policy_bytes, effective_bytes):
    """The derived policy must reproduce the effective policy without its block."""
    text = policy_bytes.decode('utf-8')
    start = text.find(NODE_BINDINGS_MARKER)
    if start < 0:
        raise Refused('the_derived_policy_has_no_node_bindings_block')
    note = text.find(NODE_BINDINGS_NOTE_MARKER, start)
    if note < 0:
        raise Refused('the_derived_policy_has_no_node_bindings_note')
    line_end = text.find('\n', note)
    if line_end < 0:
        raise Refused('the_derived_policy_layout_is_unexpected')
    stripped = text[:start] + text[line_end + 1:]
    if stripped.encode('utf-8') != effective_bytes:
        raise Refused('the_derived_policy_does_not_reproduce_the_effective_policy')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--work', default='/work')
    parser.add_argument('--payload', required=True)
    parser.add_argument('--manifest-sha256', required=True)
    parser.add_argument('--bootstrap-sha256', required=True)
    args = parser.parse_args()
    work = args.work

    try:
        if sha256_bytes(open(os.path.abspath(__file__), 'rb').read()) != args.bootstrap_sha256:
            raise Refused('the_bootstrap_is_not_the_pinned_one')
        if not os.path.isfile(args.payload):
            raise Refused('the_transferred_archive_is_missing')
        members = read_members(args.payload)

        manifest_bytes = members.get('manifest.json')
        if manifest_bytes is None:
            raise Refused('the_manifest_is_missing_from_the_archive')
        if sha256_bytes(manifest_bytes) != args.manifest_sha256:
            raise Refused('the_manifest_hash_does_not_match_the_expectation')
        manifest = json.loads(manifest_bytes.decode('utf-8'))

        expected, admission_documents = resolve_admission(members, manifest)

        # the exact member set: the manifest, one payload member per item and
        # the source tree.  The source tree is pinned by its tree hash.
        wanted = {'manifest.json'}
        for item in manifest.get('items', []):
            target = item.get('target')
            if not target or target.startswith('/') or '..' in target.split('/'):
                raise Refused('the_manifest_target_is_unsafe:' + str(target))
            if target.split('/')[0] not in ALLOWED_TARGET_ROOTS:
                raise Refused('the_manifest_target_is_not_allowed:' + str(target))
            wanted.add('payload/' + target)
        source_members = {name: data for name, data in members.items()
                          if name.startswith('source/')}
        actual = set(members) - set(source_members)
        if actual != wanted:
            raise Refused('the_archive_exact_set_does_not_match',
                          {'missing': sorted(wanted - actual),
                           'unexpected': sorted(actual - wanted)})
        if not source_members:
            raise Refused('the_source_snapshot_is_empty')

        tree = tree_hash({name[len('source/'):]: data
                          for name, data in source_members.items()})
        if manifest.get('sourceTreeSha256') and tree != manifest['sourceTreeSha256']:
            raise Refused('the_source_tree_hash_does_not_match')

        verified = []
        for item in manifest.get('items', []):
            role = item.get('role')
            name = 'payload/' + item['target']
            data = members.get(name)
            if data is None:
                raise Refused('a_manifest_item_is_missing:' + str(role))
            record = expected.get(role)
            if record is None:
                raise Refused('a_manifest_item_has_no_expected_hash:' + str(role))
            if sha256_bytes(data) != record['sha256']:
                raise Refused('a_manifest_item_hash_does_not_match:' + str(role))
            verified.append({'role': role, 'target': item['target'],
                             'sha256': record['sha256'], 'bytes': len(data),
                             'complete': record['complete']})

        policy_item = next((item for item in manifest['items']
                            if item.get('kind') == 'derivedPolicy'), None)
        effective_item = next((item for item in manifest['items']
                               if item.get('kind') == 'pinnedPolicy'), None)
        if policy_item and effective_item:
            check_derivation(members['payload/' + policy_item['target']],
                             members['payload/' + effective_item['target']])

        # -------------------------------------------------------- installation
        for item in manifest.get('items', []):
            target = os.path.join(work, item['target'])
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with open(target, 'wb') as handle:
                handle.write(members['payload/' + item['target']])
        source_target = os.path.join(work, manifest.get('sourceDirectory', 'source'))
        if os.path.exists(source_target):
            shutil.rmtree(source_target)
        os.makedirs(source_target)
        for name, data in source_members.items():
            relative = name[len('source/'):]
            path = os.path.join(source_target, relative)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, 'wb') as handle:
                handle.write(data)

        runtime_files = []
        runtime_item = next((item for item in manifest['items']
                             if item.get('role') == 'pinned_pypdf_runtime'), None)
        if runtime_item:
            runtime_root = os.path.join(work, 'import', 'runtime')
            os.makedirs(runtime_root, exist_ok=True)
            archive_path = os.path.join(work, runtime_item['target'])
            with zipfile.ZipFile(archive_path) as archive:
                for name in archive.namelist():
                    if name.startswith('/') or '..' in name.split('/'):
                        raise Refused('the_runtime_zip_contains_an_unsafe_path:' + name)
                archive.extractall(runtime_root)
            for base, directories, files in os.walk(runtime_root):
                directories[:] = sorted(directories)
                for name in sorted(files):
                    path = os.path.join(base, name)
                    if path.endswith('.zip'):
                        continue
                    with open(path, 'rb') as handle:
                        runtime_files.append({'path': os.path.relpath(path, runtime_root),
                                              'sha256': sha256_bytes(handle.read())})
    except Refused as error:
        refuse(error.args[0], error.args[1] if len(error.args) > 1 else None, work)
    except Exception as error:
        refuse('the_bootstrap_failed:' + type(error).__name__, str(error)[:200], work)

    report = {
        'ok': True,
        'work': work,
        'manifestSha256': args.manifest_sha256,
        'bootstrapSha256': args.bootstrap_sha256,
        'verified': verified,
        'sourceTreeSha256': tree,
        'sourceFileCount': len(source_members),
        'runtimeFiles': runtime_files,
        'admissionDocuments': {kind: PINNED_DOCUMENT_SHA256[kind]
                               for kind in admission_documents},
    }
    with open(os.path.join(work, 'bootstrap-report.json'), 'wb') as handle:
        handle.write(json.dumps(report, indent=2, sort_keys=True).encode('utf-8') + b'\n')
    sys.stdout.write('bootstrap ok: %d items verified, %d source files, source tree %s\n'
                     % (len(verified), len(source_members), tree))
    return 0


if __name__ == '__main__':
    sys.exit(main())
