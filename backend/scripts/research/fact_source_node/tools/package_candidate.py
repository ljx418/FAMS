#!/usr/bin/env python3
"""Host side bookkeeping: assemble the sealed candidate package.

The layout is the one the contract pins:

    package/inputs/<five roles>.raw
    package/config/{policy,authority,requests}.json
    package/results/{document-initial,document-promoted,membership,daily-fixture}.json
    package/evidence/{attempts,checkpoint,capabilities,acceptance}.json
    package/source/<reviewed source relative path>
    package/manifest.json

The manifest lists every physical file with its path, byte count, SHA256 and
role.  It is a proposal for the Root owner, who checks the actual code and
signs an external binding; the candidate never signs its own binding.
"""
import hashlib
import json
import os
import shutil
import sys

INPUT_ROLES = ('real_document_pdf', 'real_document_html', 'failed_prefix_negative',
               'observed_membership_table', 'observed_industry_row')
CONFIG_ROLES = ('policy', 'authority', 'requests')
RESULT_ROLES = ('document-initial', 'document-promoted', 'membership', 'daily-fixture')
EVIDENCE_ROLES = ('attempts', 'checkpoint', 'capabilities', 'acceptance')


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, 'rb') as handle:
        while True:
            chunk = handle.read(1024 * 1024)
            if not chunk:
                break
            digest.update(chunk)
    return digest.hexdigest()


def copy_into(source, target, items, role, root=None):
    os.makedirs(os.path.dirname(target), exist_ok=True)
    shutil.copyfile(source, target)
    items.append({'path': os.path.relpath(target, root or os.path.dirname(target)),
                  'bytes': os.path.getsize(target), 'sha256': sha256_file(target),
                  'role': role})


def main():
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('job')
    parser.add_argument('out')
    parser.add_argument('source')
    parser.add_argument('--extra-acceptance', nargs=2, action='append',
                        metavar=('LABEL', 'FILE'), default=[])
    parser.add_argument('--move-source', action='store_true', help='Move this disposable job source rather than duplicating it')
    parsed = parser.parse_args()
    job, out, source_dir = parsed.job, parsed.out, parsed.source
    extra = [(label, path) for label, path in parsed.extra_acceptance]
    if os.path.exists(out):
        raise RuntimeError('package_destination_already_exists')
    os.makedirs(out)
    items = []

    for role in INPUT_ROLES:
        copy_into(os.path.join(job, 'import', role + '.raw'),
                  os.path.join(out, 'inputs', role + '.raw'), items, 'input:' + role, out)
    config_sources = {'policy': os.path.join(job, 'config', 'policy.json'),
                      'requests': os.path.join(job, 'config', 'requests.json'),
                      'authority': os.path.join(job, 'config', 'authority.json')}
    for role in CONFIG_ROLES:
        name = role + '.json'
        copy_into(config_sources[role],
                  os.path.join(out, 'config', name), items, 'config:' + role, out)
    for role in RESULT_ROLES:
        copy_into(os.path.join(job, 'out', 'package-results', role + '.json'),
                  os.path.join(out, 'results', role + '.json'), items, 'result:' + role, out)

    attempts_path = os.path.join(job, 'state', 'attempts.jsonl')
    attempts = []
    if os.path.isfile(attempts_path):
        with open(attempts_path, 'rb') as handle:
            for line in handle:
                line = line.strip()
                if line:
                    attempts.append(json.loads(line.decode('utf-8')))
    _write(os.path.join(out, 'evidence', 'attempts.json'), attempts)
    items.append(_item(out, 'evidence/attempts.json', 'evidence:attempts'))

    checkpoints = []
    checkpoint_dir = os.path.join(job, 'state', 'checkpoints')
    if os.path.isdir(checkpoint_dir):
        for name in sorted(os.listdir(checkpoint_dir)):
            if name.endswith('.json'):
                with open(os.path.join(checkpoint_dir, name), 'rb') as handle:
                    checkpoints.append(json.loads(handle.read().decode('utf-8')))
    _write(os.path.join(out, 'evidence', 'checkpoint.json'), checkpoints)
    items.append(_item(out, 'evidence/checkpoint.json', 'evidence:checkpoint'))

    copy_into(os.path.join(job, 'out', 'package-results', 'capabilities.json'),
              os.path.join(out, 'evidence', 'capabilities.json'), items,
              'evidence:capabilities', out)
    acceptance_path = os.path.join(job, 'out', 'acceptance.json')
    with open(acceptance_path, 'rb') as handle:
        acceptance = json.loads(handle.read().decode('utf-8'))
    supplemental = []
    for label, path in extra:
        with open(path, 'rb') as handle:
            payload = json.loads(handle.read().decode('utf-8'))
        controls = int(payload.get('controls', 0))
        passed = payload.get('passed')
        failed = payload.get('failed')
        if passed is None and 'unsafeObserved' in payload:
            # the Root counterexample report counts the unsafe behaviours
            failed = int(payload.get('unsafeObserved', 0))
            passed = controls - int(payload.get('unsafeObserved', 0))
        supplemental.append({'label': label, 'controls': controls,
                             'passed': int(passed or 0), 'failed': int(failed or 0),
                             'results': payload.get('results', [])})
    if supplemental:
        acceptance['supplementalControls'] = supplemental
        acceptance['controls'] = int(acceptance.get('controls', 0)) + sum(
            int(item['controls']) for item in supplemental)
        acceptance['passed'] = int(acceptance.get('passed', 0)) + sum(
            int(item['passed']) for item in supplemental)
        acceptance['failed'] = int(acceptance.get('failed', 0)) + sum(
            int(item['failed']) for item in supplemental)
    _write(os.path.join(out, 'evidence', 'acceptance.json'), acceptance)
    items.append(_item(out, 'evidence/acceptance.json', 'evidence:acceptance'))

    if parsed.move_source:
        os.rename(source_dir, os.path.join(out, 'source'))
        source_dir = os.path.join(out, 'source')
    for base, directories, files in os.walk(source_dir):
        directories[:] = sorted(d for d in directories
                                if d not in ('__pycache__', '.git', 'candidate-package',
                                             'candidate-package-r1', 'transfer'))
        for name in sorted(files):
            if name.endswith(('.pyc', '.pyo')) or name in (
                    'C0_CANDIDATE_REPORT.md', 'R1_CANDIDATE_REPORT.md'):
                continue
            path = os.path.join(base, name)
            relative = os.path.relpath(path, source_dir).replace(os.sep, '/')
            target = os.path.join(out, 'source', relative)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            if not parsed.move_source:
                shutil.copyfile(path, target)
            items.append({'path': 'source/' + relative, 'bytes': os.path.getsize(target),
                          'sha256': sha256_file(target), 'role': 'source'})

    manifest = {
        'schema': 'fams.fact-source-node.package-manifest.v1',
        'stageId': 'FACT_SOURCE_NODE_STAGE2_3',
        'packageRoot': os.path.basename(os.path.abspath(out)),
        'proposedBy': 'claude-c0-candidate',
        'bindingNote': ('this manifest is a proposal; the Root owner checks the actual '
                        'source and signs an external binding outside this package'),
        'items': sorted(items, key=lambda item: item['path']),
    }
    _write(os.path.join(out, 'manifest.json'), manifest)
    total = sum(item['bytes'] for item in items)
    print(json.dumps({'package': os.path.abspath(out), 'files': len(items),
                      'bytes': total, 'manifestSha256': sha256_file(
                          os.path.join(out, 'manifest.json'))}, indent=2))
    return 0


def _write(path, value):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as handle:
        handle.write(json.dumps(value, ensure_ascii=False, sort_keys=True,
                                indent=2).encode('utf-8') + b'\n')


def _item(out, relative, role):
    path = os.path.join(out, relative)
    return {'path': relative, 'bytes': os.path.getsize(path),
            'sha256': sha256_file(path), 'role': role}


if __name__ == '__main__':
    sys.exit(main())
