#!/usr/bin/env python3
"""Summarise one suite run.

The summary only covers what was really asserted: every control that was
executed is listed with its outcome, and a stage that did not run is reported
as missing instead of being counted as a pass.
"""
import json
import os

OUT = os.environ.get('FSNS_WORK', '/work') + '/out'


def load(name):
    path = os.path.join(OUT, name)
    if not os.path.isfile(path):
        return None
    try:
        with open(path, 'rb') as handle:
            return json.loads(handle.read().decode('utf-8'))
    except Exception:
        return None


def main():
    report = {'schema': 'fams.fact-source-node.suite-summary.v1', 'stages': {}}

    root = load('root-counterexamples.json')
    if root is None:
        report['stages']['rootCounterexamples'] = {'ran': False,
                                                   'note': 'the stage produced no report'}
    else:
        unsafe = [item for item in root.get('results', []) if item.get('unsafeBehaviorObserved')]
        report['stages']['rootCounterexamples'] = {
            'ran': True, 'controls': root.get('controls'),
            'unsafeObserved': root.get('unsafeObserved'),
            'unsafeControls': [item['control'] for item in unsafe],
            'detail': root.get('results'),
        }

    r1 = load('r1-controls.json')
    if r1 is None:
        report['stages']['r1Controls'] = {'ran': False,
                                          'note': 'the stage produced no report'}
    else:
        report['stages']['r1Controls'] = {
            'ran': True, 'controls': r1.get('controls'), 'passed': r1.get('passed'),
            'failed': r1.get('failed'),
            'failedControls': [item['control'] for item in r1.get('results', [])
                               if not item.get('passed')],
        }

    matrix = load('acceptance.json')
    if matrix is None:
        report['stages']['acceptanceMatrix'] = {'ran': False,
                                                'note': 'the stage produced no report'}
    else:
        report['stages']['acceptanceMatrix'] = {
            'ran': True, 'controls': matrix.get('controls'), 'passed': matrix.get('passed'),
            'failed': matrix.get('failed'),
            'summary': matrix.get('summary'),
        }

    pipeline = load('pipeline-report.json')
    if pipeline is None:
        report['stages']['pipeline'] = {'ran': False, 'note': 'the stage produced no report'}
    else:
        report['stages']['pipeline'] = {
            'ran': True,
            'calls': [{'role': call.get('role'), 'operation': call.get('operation'),
                       'exitCode': call.get('exitCode')} for call in pipeline.get('calls', [])],
            'roles': pipeline.get('roles'),
        }

    total = 0
    failed = 0
    for stage in report['stages'].values():
        if not stage.get('ran'):
            failed += 1
            continue
        if 'passed' in stage:
            total += int(stage.get('controls') or 0)
            failed += int(stage.get('failed') or 0)
        elif 'unsafeObserved' in stage:
            total += int(stage.get('controls') or 0)
            failed += int(stage.get('unsafeObserved') or 0)
    report['totals'] = {'controls': total, 'failed': failed}
    with open(os.path.join(OUT, 'suite-summary.json'), 'wb') as handle:
        handle.write(json.dumps(report, indent=2, sort_keys=True,
                                ensure_ascii=False).encode('utf-8') + b'\n')
    print(json.dumps(report['totals'], sort_keys=True))
    return 0 if failed == 0 else 1


if __name__ == '__main__':
    raise SystemExit(main())
