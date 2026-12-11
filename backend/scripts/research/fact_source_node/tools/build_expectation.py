#!/usr/bin/env python3
"""Host side bookkeeping: build the fixture external expectation.

This is the candidate's own proposal for the acceptance matrix.  It is clearly
labelled as a fixture and it never replaces the Root binding, which the Root
owner signs outside the candidate.  Its shape is the shape of the Root
expectation so that the verifier code is the same in both cases.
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


SEMANTIC = {
    'results/document-initial.json': [
        'original request identity preserved',
        'field refs closed over fixed raw roles',
        'no unauthorized uses'],
    'results/document-promoted.json': [
        'original request identity preserved',
        'field refs closed over fixed raw roles',
        'no unauthorized uses'],
    'results/membership.json': [
        'original request identity preserved',
        'field refs closed over fixed raw roles',
        'no unauthorized uses'],
    'results/daily-fixture.json': [
        'original request identity preserved',
        'field refs closed over fixed raw roles',
        'no unauthorized uses'],
    'config/requests.json': [
        'initial and promoted requests must equal1371 fixed requests',
        'membership provider_observed_scope only',
        'daily fixture explicitly non-economic'],
}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--package', required=True)
    parser.add_argument('--authority', required=True)
    parser.add_argument('--inputs', required=True)
    parser.add_argument('--contract', default=None)
    parser.add_argument('--out', required=True)
    args = parser.parse_args()
    payloads = []
    for base, directories, files in os.walk(args.package):
        directories[:] = sorted(directories)
        for name in sorted(files):
            path = os.path.join(base, name)
            relative = os.path.relpath(path, args.package).replace(os.sep, '/')
            if relative == 'manifest.json' or relative.startswith('source/'):
                continue
            item = {'path': relative, 'role': relative.split('/')[-1].replace('.json', '')}
            if relative.startswith('inputs/'):
                item['sha256'] = sha256_file(path)
                item['bytes'] = os.path.getsize(path)
                item['complete'] = relative != 'inputs/failed_prefix_negative.raw'
            elif relative in SEMANTIC:
                item['semanticChecks'] = SEMANTIC[relative]
            payloads.append(item)
    expectation = {
        'schema': 'fams.fact-source-node.external-expectations.v1',
        'stageId': 'FACT_SOURCE_NODE_STAGE2_3',
        'owner': 'candidate_fixture_expectation_not_root',
        'fixture': True,
        'note': 'FIXTURE_EXPECTATION_NOT_THE_ROOT_BINDING; the Root owner signs the real binding outside the candidate',
        'derivation': {
            'contract': ({'path': os.path.basename(args.contract),
                          'sha256': sha256_file(args.contract)}
                         if args.contract and os.path.isfile(args.contract) else None),
            'inputs': {'path': os.path.basename(args.inputs),
                       'sha256': sha256_file(args.inputs)},
            'policy': {'path': 'config/policy.json',
                       'sha256': sha256_file(os.path.join(args.package, 'config', 'policy.json'))},
            'authority': {'path': 'config/authority.json',
                          'sha256': sha256_file(os.path.join(args.package, 'config', 'authority.json'))},
        },
        'fixedPayloads': sorted(payloads, key=lambda item: item['path']),
        'manifestRelativePath': 'manifest.json',
        'sourceSetRule': 'the Root owner inventories the actually reviewed sources separately',
        'sourceSetStatus': 'PENDING_ACTUAL_IMPLEMENTATION_REVIEW',
        'finalBindingStatus': 'NOT_SIGNED',
        'mustVerifyPhysicalExactSet': True,
        'mustVerifyAllReferenceTargetsAndRoles': True,
        'mustReadBackInNewOfflineProcess': True,
        'liveClaims': 'not authorized by this expectations file',
        'secondGateActivated': False,
    }
    with open(args.out, 'wb') as handle:
        handle.write(json.dumps(expectation, ensure_ascii=False, sort_keys=True,
                                indent=2).encode('utf-8') + b'\n')
    print(json.dumps({'out': args.out, 'payloads': len(payloads),
                      'sha256': sha256_file(args.out)}, sort_keys=True))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
