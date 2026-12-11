#!/usr/bin/env python3
"""Host side bookkeeping: select the manifest items one job actually needs.

The pinned inputs are large; a job that only exercises the document parser
must not carry the eight mebibyte failed prefix.  The selection never changes
what is admitted: every item keeps its admission kind and its expected hash,
and the admission documents always travel with the job.
"""
import argparse
import json
import os

ALWAYS = ('inputs1366', 'authority1371', 'policy', 'authority', 'requests',
          'effective_policy_1377', 'resource_authorization_1376')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('manifest')
    parser.add_argument('out')
    parser.add_argument('--roles', required=True)
    args = parser.parse_args()
    with open(args.manifest, 'rb') as handle:
        manifest = json.loads(handle.read().decode('utf-8'))
    wanted = set(role.strip() for role in args.roles.split(',') if role.strip())
    selected = []
    for item in manifest.get('items', []):
        role = item.get('role')
        if role in wanted or role in ALWAYS:
            selected.append(item)
    missing = wanted - set(item.get('role') for item in selected)
    if missing:
        raise SystemExit('unknown manifest roles: %s' % ','.join(sorted(missing)))
    manifest['items'] = selected
    manifest['selectedRoles'] = sorted(wanted)
    with open(args.out, 'wb') as handle:
        handle.write(json.dumps(manifest, ensure_ascii=False, sort_keys=True,
                                indent=2).encode('utf-8') + b'\n')
    print(json.dumps({'out': args.out, 'items': len(selected),
                      'roles': sorted(wanted)}, sort_keys=True))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
