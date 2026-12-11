#!/usr/bin/env python3
"""H control: two writers on one state root.

The first control holds the execution lease and lets a second writer try to
resolve the same fact.  The second writer must be told that the state is
already running and must not touch the state.  The third control starts two
writers at the same time and records which of them took the execution right.
"""
import json
import os
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fact_source_node.clock import ManualClock
from fact_source_node.ops import NodeContext, dispatch
from fact_source_node.policy import load_policy
from fact_source_node.authority import load_authority
from fact_source_node.store import Store

WORK = os.environ.get('FSNS_WORK', '/work')
SOURCE = os.path.join(WORK, 'source')
CONFIG = os.path.join(WORK, 'config')
ANCHOR = os.path.join(WORK, 'anchor', 'authority.json')
IMPORT = os.path.join(WORK, 'import')
RUNTIME = os.path.join(WORK, 'import', 'runtime')
STATE = os.path.join(WORK, 'state', 'concurrency')
ENTRY = os.path.join(SOURCE, 'ENTRY.py')
REQUEST = os.path.join(WORK, 'requests', 'document-initial.json')


def context(state_path):
    policy = load_policy(os.path.join(CONFIG, 'policy.json'))
    authority = load_authority(ANCHOR)
    store = Store(state_path)
    return NodeContext(policy=policy, authority=authority, store=store,
                       clock=ManualClock(), transport=None,
                       import_root=IMPORT, pypdf_root=RUNTIME)


def main():
    os.makedirs(os.path.join(WORK, 'out'), exist_ok=True)
    with open(os.path.join(CONFIG, 'requests.json'), 'rb') as handle:
        request = json.loads(handle.read().decode('utf-8'))['document-initial']
    payload = {'request': request}
    os.makedirs(os.path.dirname(REQUEST), exist_ok=True)
    with open(REQUEST, 'wb') as handle:
        handle.write(json.dumps(payload, ensure_ascii=False, sort_keys=True,
                                indent=2).encode('utf-8') + b'\n')

    results = []

    # 1. a writer holds the lease, a second writer must be refused
    state_path = os.path.join(STATE, 'held')
    ctx = context(state_path)
    lease = ctx.store.acquire_lease(ctx.request_id(request))
    command = ['/usr/bin/python3', '-I', '-B', ENTRY, 'resolve',
               '--input', REQUEST, '--policy', os.path.join(CONFIG, 'policy.json'),
               '--authority', ANCHOR, '--state', state_path,
               '--output', os.path.join(WORK, 'out', 'concurrency-held.json')]
    completed = subprocess.run(command, capture_output=True, text=True)
    with open(os.path.join(WORK, 'out', 'concurrency-held.json'), 'rb') as handle:
        envelope = json.loads(handle.read().decode('utf-8'))
    refused = (completed.returncode == 75
               and envelope.get('outcome') == 'already_running')
    results.append({'control': 'a second writer is refused while the lease is held',
                    'kind': 'negative', 'passed': refused,
                    'detail': {'exitCode': completed.returncode,
                               'outcome': envelope.get('outcome'),
                               'errors': envelope.get('errors')}})
    lease.release()

    # 2. after the release the same writer may work again
    completed = subprocess.run(command, capture_output=True, text=True)
    results.append({'control': 'the writer may work again after the release',
                    'kind': 'positive', 'passed': completed.returncode == 0,
                    'detail': {'exitCode': completed.returncode}})

    # 3. two writers started at the same time
    state_path = os.path.join(STATE, 'race')
    os.makedirs(state_path, exist_ok=True)
    command = ['/usr/bin/python3', '-I', '-B', ENTRY, 'resolve',
               '--input', REQUEST, '--policy', os.path.join(CONFIG, 'policy.json'),
               '--authority', ANCHOR, '--state', state_path,
               '--output', os.path.join(WORK, 'out', 'race-%d.json')]
    def race_command(index):
        return ['/usr/bin/python3', '-I', '-B', ENTRY, 'resolve',
                '--input', REQUEST, '--policy', os.path.join(CONFIG, 'policy.json'),
                '--authority', ANCHOR, '--state', state_path,
                '--output', os.path.join(WORK, 'out', 'race-%d.json' % index)]
    processes = [subprocess.Popen(race_command(index),
                                  stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                 for index in (0, 1)]
    codes = []
    for process in processes:
        process.communicate()
        codes.append(process.returncode)
    outcomes = []
    for index in (0, 1):
        path = os.path.join(WORK, 'out', 'race-%d.json' % index)
        if os.path.isfile(path):
            with open(path, 'rb') as handle:
                outcomes.append(json.loads(handle.read().decode('utf-8')).get('outcome'))
        else:
            outcomes.append('no_result')
    legal = set(codes) <= {0, 75}
    lease_left = os.path.isdir(os.path.join(state_path, 'lease'))
    attempts = []
    attempts_path = os.path.join(state_path, 'attempts.jsonl')
    if os.path.isfile(attempts_path):
        with open(attempts_path, 'rb') as handle:
            attempts = [json.loads(line.decode('utf-8'))
                        for line in handle if line.strip()]
    results.append({'control': 'two simultaneous writers never corrupt the state root',
                    'kind': 'positive',
                    'passed': bool(legal and not lease_left and attempts),
                    'detail': {'exitCodes': codes, 'outcomes': outcomes,
                               'leaseLeftBehind': lease_left,
                               'attemptCount': len(attempts),
                               'note': ('one writer takes the execution right; the other is '
                                        'either refused with already_running or it runs '
                                        'after the first one released the lease')}})

    report = {'schema': 'fams.fact-source-node.concurrency.v1',
              'controls': len(results),
              'passed': len([item for item in results if item['passed']]),
              'failed': len([item for item in results if not item['passed']]),
              'results': results}
    with open(os.path.join(WORK, 'out', 'concurrency.json'), 'wb') as handle:
        handle.write(json.dumps(report, indent=2, sort_keys=True,
                                ensure_ascii=False).encode('utf-8') + b'\n')
    print(json.dumps({'controls': report['controls'], 'passed': report['passed'],
                      'failed': report['failed']}, indent=2))
    for item in results:
        if not item['passed']:
            print('FAIL', item['control'], json.dumps(item['detail'], ensure_ascii=False)[:600])
    return 0 if report['failed'] == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
