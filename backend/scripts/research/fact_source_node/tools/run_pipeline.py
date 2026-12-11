#!/usr/bin/env python3
"""Run the four package results through the pinned command line entry point.

For every role the pipeline calls the CLI exactly in the shape the contract
pins, never in process, and records the exit code of every call.  The
promoted document result is produced by the pinned qualify operation with the
Root proof id, so the promotion is a separate, auditable step.
"""
import json
import os
import shutil
import subprocess
import sys

WORK = os.environ.get('FSNS_WORK', '/work')
CONFIG = os.path.join(WORK, 'config')
REQUESTS = os.path.join(CONFIG, 'requests.json')
POLICY = os.path.join(CONFIG, 'policy.json')
AUTHORITY = os.path.join(WORK, 'config', 'authority.json')
STATE = os.path.join(WORK, 'state')
OUT = os.path.join(WORK, 'out')
REQS = os.path.join(WORK, 'requests')
ENTRY = os.path.join(WORK, 'source', 'ENTRY.py')

ROLES = ('document-initial', 'document-promoted', 'membership', 'daily-fixture')
PROOF_IDS = {'document-promoted': ['CSRC_DOCUMENT_IDENTITY_V1']}


def write_json(path, value):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as handle:
        handle.write(json.dumps(value, ensure_ascii=False, sort_keys=True,
                                indent=2).encode('utf-8') + b'\n')
    return path


def run_cli(operation, payload_path, output_name):
    os.makedirs(OUT, exist_ok=True)
    output = os.path.join(OUT, output_name)
    command = ['/usr/bin/python3', '-I', '-B', ENTRY, operation,
               '--input', payload_path, '--policy', POLICY,
               '--authority', AUTHORITY, '--state', STATE, '--output', output]
    completed = subprocess.run(command, capture_output=True, text=True)
    record = {'operation': operation, 'argv': command, 'exitCode': completed.returncode,
              'stdout': completed.stdout[-2000:], 'stderr': completed.stderr[-4000:],
              'output': output}
    if os.path.isfile(output):
        with open(output, 'rb') as handle:
            record['result'] = json.loads(handle.read().decode('utf-8'))
    return record


def main():
    with open(REQUESTS, 'rb') as handle:
        requests = json.loads(handle.read().decode('utf-8'))
    report = {'roles': {}, 'calls': []}
    for role in ROLES:
        request = requests[role]
        request_path = write_json(os.path.join(REQS, role + '.json'),
                                  {'request': request})
        resolve = run_cli('resolve', request_path, role + '-resolve.json')
        report['calls'].append({'role': role, 'operation': 'resolve',
                                'exitCode': resolve['exitCode']})
        bundle = (resolve.get('result') or {}).get('result')
        entry = {'resolveExitCode': resolve['exitCode'],
                 'resolveOutcome': (resolve.get('result') or {}).get('outcome')}
        if bundle is not None and role in PROOF_IDS:
            qualify_input = write_json(
                os.path.join(REQS, role + '-qualify.json'),
                {'request': request, 'bundle': bundle, 'proofIds': PROOF_IDS[role]})
            qualify = run_cli('qualify', qualify_input, role + '-qualify.json')
            report['calls'].append({'role': role, 'operation': 'qualify',
                                    'exitCode': qualify['exitCode']})
            entry['qualifyExitCode'] = qualify['exitCode']
            entry['qualifyOutcome'] = (qualify.get('result') or {}).get('outcome')
            final = (qualify.get('result') or {}).get('result')
        else:
            final = bundle
        if final is not None:
            export_input = write_json(os.path.join(REQS, role + '-export.json'),
                                      {'request': request, 'bundle': final})
            export = run_cli('export', export_input, role + '-export.json')
            report['calls'].append({'role': role, 'operation': 'export',
                                    'exitCode': export['exitCode']})
            entry['exportExitCode'] = export['exitCode']
            export_result = (export.get('result') or {}).get('result') or {}
            entry['exportRoot'] = export_result.get('exportRoot')
            target = os.path.join(OUT, 'package-results', role + '.json')
            os.makedirs(os.path.dirname(target), exist_ok=True)
            write_json(target, final)
        entry['finalStatus'] = final.get('status') if isinstance(final, dict) else None
        entry['requestSatisfied'] = final.get('requestSatisfied') if isinstance(final, dict) else False
        report['roles'][role] = entry
    capabilities = run_cli('describe_capabilities',
                            write_json(os.path.join(REQS, 'capabilities.json'), {}),
                            'capabilities.json')
    report['calls'].append({'role': '*', 'operation': 'describe_capabilities',
                            'exitCode': capabilities['exitCode']})
    capabilities_result = (capabilities.get('result') or {}).get('result')
    if capabilities_result:
        write_json(os.path.join(OUT, 'package-results', 'capabilities.json'),
                   capabilities_result)
    plan = run_cli('plan', write_json(os.path.join(REQS, 'plan.json'),
                                       {'request': requests['document-initial']}),
                   'plan-document-initial.json')
    plan_result = (plan.get('result') or {}).get('result')
    if plan_result:
        write_json(os.path.join(OUT, 'package-results', 'plan-document-initial.json'),
                   plan_result)
    report['calls'].append({'role': 'document-initial', 'operation': 'plan',
                            'exitCode': plan['exitCode']})
    write_json(os.path.join(OUT, 'pipeline-report.json'), report)
    print(json.dumps(report, indent=2, sort_keys=True))
    failures = [call for call in report['calls']
                if call['exitCode'] != (3 if call['role'] == 'document-promoted' and call['operation'] == 'resolve' else 0)]
    incomplete = [role for role in ROLES if report['roles'][role].get('finalStatus') != 'success'
                  or report['roles'][role].get('requestSatisfied') is not True]
    return 1 if failures or incomplete else 0


if __name__ == '__main__':
    sys.exit(main())
