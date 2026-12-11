#!/usr/bin/env python3
"""Host side bookkeeping: extend the input manifest for a transfer job.

Two extra transfers are supported:

* ``--package DIR`` adds the sealed package as the payload of the job, so that
  a new process can read it back.
* ``--resume-state DIR`` adds a previous state tree, so that a settled
  checkpoint can be restored in a fresh job.  The mechanical preconditions are
  checked by tools/check_resume.py before this is run.
"""
import argparse
import hashlib
import json
import os


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as handle:
        while True:
            chunk = handle.read(1024 * 1024)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def tree_files(root):
    out = []
    for base, directories, files in os.walk(root):
        directories[:] = sorted(directories)
        for name in sorted(files):
            path = os.path.join(base, name)
            if os.path.islink(path):
                continue
            out.append((os.path.relpath(path, root).replace(os.sep, '/'), path))
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--manifest', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--package', default=None)
    parser.add_argument('--resume-state', default=None)
    args = parser.parse_args()
    with open(args.manifest, 'rb') as handle:
        manifest = json.loads(handle.read().decode('utf-8'))
    items = list(manifest.get('items', []))
    if args.package:
        for relative, path in tree_files(args.package):
            items.append({'role': 'package:' + relative, 'sourcePath': path,
                          'sha256': sha256_file(path),
                          'bytes': os.path.getsize(path),
                          'target': 'package/' + relative})
        # the expected manifest hash travels outside the package, so that the
        # verifier never derives its own expectation from the package
        expectation = os.path.join(os.path.dirname(args.out),
                                   'expected-package-manifest-sha256.txt')
        with open(expectation, 'wb') as handle:
            handle.write((sha256_file(os.path.join(args.package, 'manifest.json'))
                          + '\n').encode('utf-8'))
        items.append({'role': 'external_expectation', 'sourcePath': expectation,
                      'sha256': sha256_file(expectation),
                      'bytes': os.path.getsize(expectation),
                      'target': 'config/expected-package-manifest-sha256.txt'})
    if args.resume_state:
        for relative, path in tree_files(args.resume_state):
            items.append({'role': 'resume:' + relative, 'sourcePath': path,
                          'sha256': sha256_file(path),
                          'bytes': os.path.getsize(path),
                          'target': 'state/' + relative})
    manifest['items'] = items
    with open(args.out, 'wb') as handle:
        handle.write(json.dumps(manifest, ensure_ascii=False, sort_keys=True,
                                indent=2).encode('utf-8') + b'\n')
    print(json.dumps({'manifest': args.out, 'items': len(items),
                      'sha256': sha256_file(args.out)}, sort_keys=True))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
