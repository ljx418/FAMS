#!/usr/bin/env python3
"""Host side bookkeeping: derive the runnable copy of the Root counterexamples.

The Root reference script builds the detail of its eighth control from the
checkpoint it expects to be wrongly reused.  When the defect is fixed the
script raises a TypeError before it can record the outcome, so the script can
only run against a defective implementation.

This tool copies the Root script unchanged except for that one detail
expression, which is made safe.  The provenance of both files is recorded so
that the difference is visible.
"""
import argparse
import hashlib
import json
import os

OLD = ("record('cursor_authority_plan_not_checked',found is not None,"
       "{'authorityHash':found['authorityHash'],'planId':found['planId']})")
NEW = ("record('cursor_authority_plan_not_checked',found is not None,"
       "{'authorityHash':found['authorityHash'] if found else None,"
       "'planId':found['planId'] if found else None})")


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--source', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--provenance', required=True)
    args = parser.parse_args()
    with open(args.source, 'rb') as handle:
        original = handle.read()
    text = original.decode('utf-8')
    if OLD not in text:
        raise SystemExit('the Root control script does not contain the expected detail')
    guarded = text.replace(OLD, NEW, 1)
    with open(args.out, 'wb') as handle:
        handle.write(guarded.encode('utf-8'))
    record = {
        'schema': 'fams.fact-source-node.root-controls-provenance.v1',
        'rootScript': args.source,
        'rootScriptSha256': sha256_bytes(original),
        'guardedCopy': args.out,
        'guardedCopySha256': sha256_bytes(guarded.encode('utf-8')),
        'difference': 'the detail of the eighth control is built safely so that the '
                      'script can also run against a fixed implementation',
        'changedLine': {'before': OLD, 'after': NEW},
    }
    with open(args.provenance, 'wb') as handle:
        handle.write(json.dumps(record, indent=2, sort_keys=True).encode('utf-8') + b'\n')
    print(json.dumps({'out': args.out,
                      'sha256': record['guardedCopySha256']}, sort_keys=True))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
