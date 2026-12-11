#!/usr/bin/env python3
"""Host side bookkeeping: pack the admitted inputs and the source snapshot into
one tar stream that is handed to a fresh sandbox job through stdin.

R1 correction M1: nothing is opened before it is admitted.

* A pinned original is opened through the frozen input document 1366 or the
  Root authority 1371, whose own hashes are the constants of
  ``fact_source_node/admission.py``.  The manifest may only name the role; it
  may never carry a host path and a hash it computed itself.
* A native source or fixture snapshot may only come from the authorized native
  implementation directory, must be a regular file, must not be reached
  through a link and must stay inside the engineering budget.
* Every member of the tar is a plain file; no member is a link and no member
  carries an absolute path or a parent reference.
"""
import hashlib
import json
import os
import sys
import tarfile

# The host must never import the node package: the packing tool is purely
# mechanical and carries the same pinned constants as
# ``fact_source_node/admission.py``.  The two are compared inside the sandbox.
PINNED_DOCUMENT_SHA256 = {
    'inputs1366': '904efd00528c897f40a93cbdba34503ec7550ab60489642d787842a0680c5dd6',
    'authority1371': 'f1213023fe3b3a5e696d9b575cce1513be9e74f8684f159cc4dd7e5875c0b4b1',
    'policy1377': '9e8235651e4c9ba220e8d30d8d72f51c5503d0c4b8a1b330426b7047a58c0c40',
    'authorization1376': '326c48802134a25447344ec14ee275fd37d81138bbf25f96d54e0b75cd79dedf',
    'contract1365': '37da0ddd7370e064004257571d36edd6dd3a72813d533c8bb05b514b54d23180',
}

SKIP_DIRS = {'__pycache__', '.git', '.pytest_cache', 'candidate-package',
             'candidate-package-r1', 'transfer'}
SKIP_SUFFIXES = ('.pyc', '.pyo')
# The candidate report is a delivery document, not liftable source.
SKIP_FILES = {'C0_CANDIDATE_REPORT.md', 'R1_CANDIDATE_REPORT.md'}
MAX_ENGINEERING_BYTES = 67108864
MAX_NATIVE_FILE_BYTES = 67108864


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as handle:
        while True:
            chunk = handle.read(1024 * 1024)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def assert_regular_no_link(path, label):
    """A file may only be opened when it is a regular file behind no link."""
    if not isinstance(path, str) or not path:
        raise SystemExit('admitted path missing: %s' % label)
    if os.path.islink(path):
        raise SystemExit('admitted path is a link: %s' % label)
    current = os.path.abspath(path)
    while True:
        if os.path.islink(current):
            raise SystemExit('admitted path has a link ancestor: %s' % label)
        parent = os.path.dirname(current)
        if parent == current:
            break
        current = parent
    if not os.path.isfile(path):
        raise SystemExit('admitted path is not a regular file: %s' % label)
    return os.path.realpath(path)


def verify_document(path, kind):
    """Open a pinned stage document and confirm its own hash."""
    expected = PINNED_DOCUMENT_SHA256.get(kind)
    if expected is None:
        raise SystemExit('unknown admitted document: %s' % kind)
    with open(path, 'rb') as handle:
        raw = handle.read()
    digest = sha256_bytes(raw)
    if digest != expected:
        raise SystemExit('admitted document hash mismatch: %s' % kind)
    return {'kind': kind, 'path': path, 'sha256': digest,
            'document': json.loads(raw.decode('utf-8'))}


def pinned_raw_map(inputs_document):
    out = {}
    for item in inputs_document.get('rawInputs', []):
        out[item['role']] = {'path': item['path'], 'sha256': item['sha256'],
                             'bytes': item['bytes'], 'complete': item.get('complete', True)}
    for item in inputs_document.get('files', []):
        if os.path.basename(item['path']) == 'pinned-pdf-runtime.zip':
            out['pinned_pypdf_runtime'] = {'path': item['path'], 'sha256': item['sha256'],
                                           'bytes': item['bytes'], 'complete': True}
    return out


def authority_role_map(authority_document):
    out = {}
    for item in authority_document.get('trustedRawRoles', []):
        out[item['role']] = {'sha256': item['sha256'], 'bytes': item.get('bytes'),
                             'complete': item.get('complete', True),
                             'family': item.get('verifiedFamily', 'unknown')}
    return out


def admitted_raw(role, raw_map, authority_map):
    record = raw_map.get(role)
    authority_record = authority_map.get(role)
    if record is None and authority_record is None:
        raise SystemExit('role not admitted: %s' % role)
    sha = None
    complete = None
    if authority_record is not None:
        sha = authority_record['sha256']
        complete = authority_record['complete']
    if record is not None:
        if sha is not None and record['sha256'] != sha:
            raise SystemExit('admitted hash disagreement: %s' % role)
        sha = record['sha256']
        complete = record.get('complete', complete)
    return {'path': (record or {}).get('path'), 'sha256': sha,
            'bytes': (record or {}).get('bytes'),
            'complete': True if complete is None else bool(complete)}


def tree_entries(root):
    entries = []
    for base, directories, files in os.walk(root, followlinks=False):
        directories[:] = sorted(d for d in directories if d not in SKIP_DIRS)
        for name in sorted(files):
            if name.endswith(SKIP_SUFFIXES) or name in SKIP_FILES:
                continue
            path = os.path.join(base, name)
            if os.path.islink(path):
                raise SystemExit('source snapshot contains a link: %s' % path)
            entries.append((os.path.relpath(path, root).replace(os.sep, '/'), path))
    return entries


def tree_hash(entries):
    """The tree hash of a source snapshot, ordered by the relative path.

    The bootstrap computes the same hash over the archive members, so both
    sides use exactly the same order.
    """
    digest = hashlib.sha256()
    for relative, path in sorted(entries, key=lambda item: item[0]):
        digest.update(('%s:%s\n' % (relative, sha256_file(path))).encode('utf-8'))
    return digest.hexdigest()


def resolve_items(manifest):
    """Resolve every manifest item through the admission.

    Returns a list of (role, kind, source path, target, expected hash, bytes).
    """
    admission = manifest.get('admissionDocuments', {})
    resolved = []
    documents = {}
    for kind, entry in admission.items():
        expected = PINNED_DOCUMENT_SHA256.get(kind)
        if expected is None or entry.get('sha256') != expected:
            raise SystemExit('admission document is not the pinned one: %s' % kind)
        documents[kind] = verify_document(entry['path'], kind)
    raw_map = pinned_raw_map(documents['inputs1366']['document'])
    authority_map = authority_role_map(documents['authority1371']['document'])
    native_root = manifest.get('nativeRoot')
    if not native_root:
        raise SystemExit('native root missing from the manifest')

    for item in manifest.get('items', []):
        kind = item.get('kind')
        role = item.get('role')
        target = item.get('target')
        if kind in ('pinnedRaw', 'pinnedFile'):
            if kind == 'pinnedRaw':
                record = admitted_raw(role, raw_map, authority_map)
                path = record['path']
            else:
                suffix = item.get('inputSuffix')
                record = None
                path = None
                for candidate in raw_map.values():
                    if candidate['path'].endswith(suffix):
                        record = candidate
                        path = candidate['path']
                        break
                if record is None:
                    raise SystemExit('pinned file not found in 1366: %s' % suffix)
            path = assert_regular_no_link(path, role)
            resolved.append({'role': role, 'kind': kind, 'path': path, 'target': target,
                             'sha256': record['sha256'], 'bytes': record['bytes'],
                             'complete': record.get('complete', True)})
        elif kind == 'pinnedAdmission':
            document_kind = item.get('documentKind')
            entry = admission.get(document_kind)
            if entry is None:
                raise SystemExit('the admission document is not declared: %s' % document_kind)
            path = assert_regular_no_link(entry['path'], role)
            resolved.append({'role': role, 'kind': kind, 'path': path, 'target': target,
                             'sha256': entry['sha256'], 'bytes': os.path.getsize(path),
                             'complete': True})
        elif kind in ('pinnedAuthority', 'pinnedPolicy', 'pinnedAuthorization'):
            key = {'pinnedAuthority': 'authority1371', 'pinnedPolicy': 'policy1377',
                   'pinnedAuthorization': 'authorization1376'}[kind]
            document = documents[key]
            path = assert_regular_no_link(document['path'], role)
            resolved.append({'role': role, 'kind': kind, 'path': path, 'target': target,
                             'sha256': document['sha256'],
                             'bytes': os.path.getsize(path), 'complete': True})
        elif kind in ('derivedPolicy', 'derivedRequests', 'nativeSnapshot'):
            relative = item.get('nativeRelative')
            if not relative:
                mapping = {'derivedPolicy': 'config/policy.json',
                           'derivedRequests': 'config/requests.json'}
                relative = mapping[kind]
            path = assert_regular_no_link(os.path.join(native_root, relative), role)
            if os.path.getsize(path) > MAX_NATIVE_FILE_BYTES:
                raise SystemExit('native file exceeds the engineering budget: %s' % role)
            resolved.append({'role': role, 'kind': kind, 'path': path, 'target': target,
                             'sha256': sha256_file(path),
                             'bytes': os.path.getsize(path), 'complete': True,
                             'nativeRelative': relative})
        else:
            raise SystemExit('unknown admission kind: %s' % kind)
    return resolved, documents


def main():
    arguments = sys.argv[1:]
    dry_run = '--dry-run' in arguments
    arguments = [value for value in arguments if value != '--dry-run']
    if len(arguments) != 4:
        sys.stderr.write('usage: make_input_tar.py [--dry-run] MANIFEST SOURCE_DIR OUT_TAR SIDECAR\n')
        return 2
    manifest_path, source_dir, out_tar, sidecar_path = arguments
    with open(manifest_path, 'rb') as handle:
        manifest = json.loads(handle.read().decode('utf-8'))
    resolved, documents = resolve_items(manifest)
    source_entries = tree_entries(source_dir)
    bootstrap_path = os.path.join(source_dir, 'tools', 'bootstrap.py')
    bootstrap_hash = sha256_file(assert_regular_no_link(bootstrap_path, 'bootstrap'))

    members = []
    # The packed manifest pins the source tree, so the bootstrap can confirm
    # the whole snapshot before it installs a single file.
    manifest = dict(manifest)
    manifest['sourceTreeSha256'] = tree_hash(source_entries)
    manifest['sourceFileCount'] = len(source_entries)
    manifest_bytes = json.dumps(manifest, ensure_ascii=False, sort_keys=True,
                                 indent=2).encode('utf-8') + b'\n'
    members.append(('manifest.json', manifest_bytes))
    if dry_run:
        for item in resolved:
            with open(item['path'], 'rb') as handle:
                data = handle.read()
            if sha256_bytes(data) != item['sha256']:
                raise SystemExit('admitted bytes disagree with the admission: %s' % item['role'])
        print(json.dumps({'dryRun': True, 'items': len(resolved),
                          'sourceFiles': len(source_entries),
                          'sourceTreeSha256': tree_hash(source_entries),
                          'bootstrapSha256': sha256_file(
                              assert_regular_no_link(os.path.join(source_dir, 'tools', 'bootstrap.py'),
                                                     'bootstrap'))}, sort_keys=True))
        return 0
    for item in resolved:
        with open(item['path'], 'rb') as handle:
            data = handle.read()
        if sha256_bytes(data) != item['sha256']:
            raise SystemExit('admitted bytes disagree with the admission: %s' % item['role'])
        members.append(('payload/' + item['target'], data))
    for relative, path in source_entries:
        with open(path, 'rb') as handle:
            data = handle.read()
        members.append(('source/' + relative, data))

    names = [name for name, _ in members]
    if len(set(names)) != len(names):
        raise SystemExit('the tar would contain a duplicate member')
    for name in names:
        if name.startswith('/') or '..' in name.split('/'):
            raise SystemExit('unsafe tar member name: %s' % name)

    with tarfile.open(out_tar, 'w', format=tarfile.GNU_FORMAT) as archive:
        for name, data in members:
            info = tarfile.TarInfo(name)
            info.size = len(data)
            info.mode = 0o600
            info.mtime = 0
            info.uid = 0
            info.gid = 0
            info.uname = 'root'
            info.gname = 'root'
            info.type = tarfile.REGTYPE
            archive.addfile(info, _BytesReader(data))

    sidecar = {
        'manifestSha256': sha256_bytes(manifest_bytes),
        'sourceTreeSha256': tree_hash(source_entries),
        'sourceFileCount': len(source_entries),
        'bootstrapSha256': bootstrap_hash,
        'bootstrapPath': 'source/tools/bootstrap.py',
        'tarSha256': sha256_file(out_tar),
        'tarBytes': os.path.getsize(out_tar),
        'memberCount': len(members),
        'admittedRoles': sorted(item['role'] for item in resolved),
        'admissionDocuments': {kind: document['sha256'] for kind, document in documents.items()},
    }
    with open(sidecar_path, 'wb') as handle:
        handle.write(json.dumps(sidecar, indent=2, sort_keys=True).encode('utf-8') + b'\n')
    sys.stdout.write(json.dumps(sidecar, sort_keys=True) + '\n')
    return 0


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


class _BytesReader:
    def __init__(self, data):
        self._data = data
        self._offset = 0

    def read(self, size):
        chunk = self._data[self._offset:self._offset + size]
        self._offset += len(chunk)
        return chunk


if __name__ == '__main__':
    sys.stderr.write('retired untrusted host pack entry; use Root-admitted sandbox wrapper\n')
    sys.exit(2)
