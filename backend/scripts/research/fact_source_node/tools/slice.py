#!/usr/bin/env python3
"""Run one real slice through the pinned command line entry point.

The slice writes the request payload that belongs to the named role, calls the
CLI exactly in the shape the contract pins, and copies the result out of the
state directory.  It performs no research work of its own.
"""
import json
import os
import subprocess
import sys

WORK = os.environ.get('FSNS_WORK', '/work')
CONFIG = os.path.join(WORK, 'config')
REQUESTS = os.path.join(CONFIG, 'requests.json')
POLICY = os.path.join(CONFIG, 'policy.json')
AUTHORITY = os.path.join(WORK, 'config', 'authority.json')
STATE = os.path.join(WORK, 'state')
OUT = os.path.join(WORK, 'out')
ENTRY = os.path.join(WORK, 'source', 'ENTRY.py')


def write_request(role, payload):
    os.makedirs(os.path.join(WORK, 'requests'), exist_ok=True)
    path = os.path.join(WORK, 'requests', role + '.json')
    with open(path, 'wb') as handle:
        handle.write(json.dumps(payload, ensure_ascii=False, sort_keys=True,
                                indent=2).encode('utf-8') + b'\n')
    return path


def run_cli(operation, request_path, output_name, extra=None):
    os.makedirs(OUT, exist_ok=True)
    output = os.path.join(OUT, output_name)
    command = ['/usr/bin/python3', '-I', '-B', ENTRY, operation,
               '--input', request_path, '--policy', POLICY,
               '--authority', AUTHORITY, '--state', STATE, '--output', output]
    completed = subprocess.run(command, capture_output=True, text=True)
    return {'operation': operation, 'argv': command, 'exitCode': completed.returncode,
            'stdout': completed.stdout[-4000:], 'stderr': completed.stderr[-4000:],
            'output': output}


def main():
    if len(sys.argv) < 2:
        sys.stderr.write('usage: slice.py ROLE [OPERATION]\n')
        return 2
    role = sys.argv[1]
    operation = sys.argv[2] if len(sys.argv) > 2 else 'resolve'
    with open(REQUESTS, 'rb') as handle:
        requests = json.loads(handle.read().decode('utf-8'))
    if role not in requests:
        sys.stderr.write('unknown request role: %s\n' % role)
        return 2
    request = requests[role]
    path = write_request(role, {'request': request})
    report = run_cli(operation, path, role + '-' + operation + '.json')
    print(json.dumps(report, indent=2, sort_keys=True))
    return report['exitCode']


if __name__ == '__main__':
    sys.exit(main())
