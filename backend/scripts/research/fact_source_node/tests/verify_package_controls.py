#!/usr/bin/env python3
"""K and L controls: the sealed package readback and the tamper refusals.

The positive control reads the sealed package in a new process with the
external expectation and re-derives the values from the sealed originals.
Every negative control tampers with a copy of the package, re-signs the
candidate manifest as an attacker would and requires the verifier to refuse
with the *specific* reason; a refusal for an unrelated cause is not a pass.
"""
import hashlib
import json
import os
import shutil
import subprocess
import sys

WORK = os.environ.get('FSNS_WORK', '/work')
SOURCE = os.path.join(WORK, 'source')
PACKAGE = os.environ.get('FSNS_PACKAGE', os.path.join(WORK, 'package'))
TAMPER = os.path.join(WORK, 'tamper')
EXPECTATION = os.environ.get('FSNS_EXPECTATION',
                             os.path.join(WORK, 'config', 'expected-expectation.json'))
VERIFIER = os.path.join(SOURCE, 'tools', 'verify_package.py')

RESULTS = []


def record(row, control, kind, passed, detail):
    RESULTS.append({'row': row, 'control': control, 'kind': kind,
                     'passed': bool(passed), 'detail': detail})


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as handle:
        while True:
            chunk = handle.read(1024 * 1024)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def resign(package):
    """Re-sign the manifest of a tampered package, as an attacker would."""
    manifest_path = os.path.join(package, 'manifest.json')
    with open(manifest_path, 'rb') as handle:
        manifest = json.loads(handle.read().decode('utf-8'))
    items = []
    for item in manifest.get('items', []):
        path = os.path.join(package, item['path'])
        items.append({'path': item['path'], 'bytes': os.path.getsize(path),
                      'sha256': sha256_file(path), 'role': item['role']})
    manifest['items'] = items
    with open(manifest_path, 'wb') as handle:
        handle.write(json.dumps(manifest, ensure_ascii=False, sort_keys=True,
                                indent=2).encode('utf-8') + b'\n')
    return sha256_file(manifest_path)


def run_verifier(package, expectation=EXPECTATION):
    command = [sys.executable, '-I', '-B', VERIFIER, '--package', package,
               '--expectation', expectation, '--source', SOURCE,
               '--runtime', os.path.join(WORK, 'import', 'runtime')]
    completed = subprocess.run(command, capture_output=True, text=True)
    try:
        payload = json.loads(completed.stdout)
    except Exception:
        payload = {'stdout': completed.stdout[-1500:],
                   'stderr': completed.stderr[-1500:]}
    return completed.returncode, payload


def tamper_copy(name):
    target = os.path.join(TAMPER, name)
    if os.path.exists(target):
        shutil.rmtree(target)
    shutil.copytree(PACKAGE, target)
    return target


def main():
    os.makedirs(os.path.join(WORK, 'out'), exist_ok=True)
    if not os.path.isfile(EXPECTATION):
        record('K', 'the external expectation is present', 'positive', False,
               {'reason': 'the expectation was not delivered'})
        _write()
        return 1

    code, payload = run_verifier(PACKAGE)
    record('L', 'a new process reads the sealed package and re-derives the values',
           'positive', code == 0 and payload.get('ok') is True,
           {'exitCode': code, 'report': payload})
    record('K', 'the package readback confirms the closed evidence references',
           'positive',
           code == 0 and int(payload.get('closedEvidenceReferences', 0)) > 0
           and bool(payload.get('semanticChecks')),
           {'closedEvidenceReferences': payload.get('closedEvidenceReferences'),
            'semanticChecks': payload.get('semanticChecks')})

    def replace_pdf(package):
        source = os.path.join(WORK, 'import', 'failed_prefix_negative.raw')
        shutil.copyfile(source, os.path.join(package, 'inputs', 'real_document_pdf.raw'))
        return 'the pdf was replaced with the failed prefix'

    def drop_field(package):
        path = os.path.join(package, 'results', 'document-promoted.json')
        with open(path, 'rb') as handle:
            bundle = json.loads(handle.read().decode('utf-8'))
        bundle['fields'].pop('standardCode', None)
        with open(path, 'wb') as handle:
            handle.write(json.dumps(bundle, ensure_ascii=False, sort_keys=True,
                                    indent=2).encode('utf-8') + b'\n')
        return 'a required field was dropped from the promoted result'

    def change_use(package):
        path = os.path.join(package, 'results', 'document-promoted.json')
        with open(path, 'rb') as handle:
            bundle = json.loads(handle.read().decode('utf-8'))
        bundle['requestedUse'] = 'historical_pit'
        bundle['requestSatisfied'] = True
        with open(path, 'wb') as handle:
            handle.write(json.dumps(bundle, ensure_ascii=False, sort_keys=True,
                                    indent=2).encode('utf-8') + b'\n')
        return 'the requested use of the promoted result was changed'

    def change_locator(package):
        path = os.path.join(package, 'results', 'document-initial.json')
        with open(path, 'rb') as handle:
            bundle = json.loads(handle.read().decode('utf-8'))
        for field in bundle.get('fields', {}).values():
            for observation in field.get('observations', []):
                locator = observation.get('locator')
                if isinstance(locator, dict) and locator.get('pageTextSha256'):
                    locator['pageTextSha256'] = '0' * 64
                    break
        with open(path, 'wb') as handle:
            handle.write(json.dumps(bundle, ensure_ascii=False, sort_keys=True,
                                    indent=2).encode('utf-8') + b'\n')
        return 'a locator of the document result was changed'

    modes = {'replace-pdf-with-the-failed-prefix': (replace_pdf,
                 'the_payload_hash_does_not_match_the_expectation'),
             'drop-a-required-field': (drop_field,
                 'a_semantic_check_of_the_expectation_failed'),
             'change-the-requested-use': (change_use,
                 'a_semantic_check_of_the_expectation_failed'),
             'change-a-locator': (change_locator,
                 'the_locator_text_hash_does_not_match_the_original')}

    for name, (mutate, expected_reason) in modes.items():
        package = tamper_copy(name.replace(' ', '_'))
        description = mutate(package)
        resigned = resign(package)
        code, payload = run_verifier(package)
        reason = payload.get('reason')
        passed = code != 0 and reason == expected_reason
        record('K', 'the tamper is refused with the specific reason: %s' % name,
               'negative', passed,
               {'description': description, 'exitCode': code, 'reason': reason,
                'expectedReason': expected_reason,
                'resignedManifestSha256': resigned})

    _write()
    return 0 if all(item['passed'] for item in RESULTS) else 1


def _write():
    report = {'schema': 'fams.fact-source-node.package-controls.v1',
              'controls': len(RESULTS),
              'passed': len([item for item in RESULTS if item['passed']]),
              'failed': len([item for item in RESULTS if not item['passed']]),
              'results': RESULTS}
    with open(os.path.join(WORK, 'out', 'package-controls.json'), 'wb') as handle:
        handle.write(json.dumps(report, indent=2, sort_keys=True,
                                ensure_ascii=False).encode('utf-8') + b'\n')
    print(json.dumps({'controls': report['controls'], 'passed': report['passed'],
                      'failed': report['failed']}, indent=2))
    for item in RESULTS:
        if not item['passed']:
            print('FAIL', item['row'], item['control'],
                  json.dumps(item['detail'], ensure_ascii=False)[:600])


if __name__ == '__main__':
    sys.exit(main())
