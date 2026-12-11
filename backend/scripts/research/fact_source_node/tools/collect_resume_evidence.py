#!/usr/bin/env python3
"""Host side bookkeeping: turn the two resume jobs into one control report."""
import glob
import json
import os
import sys


def load(path):
    with open(path, 'rb') as handle:
        return json.loads(handle.read().decode('utf-8'))


def checkpoints(job):
    out = []
    for path in sorted(glob.glob(os.path.join(job, 'state', 'checkpoints', '*.json'))):
        out.append(load(path))
    return out


def attempts(job):
    path = os.path.join(job, 'state', 'attempts.jsonl')
    if not os.path.isfile(path):
        return []
    out = []
    with open(path, 'rb') as handle:
        for line in handle:
            line = line.strip()
            if line:
                out.append(json.loads(line.decode('utf-8')))
    return out


def main():
    if len(sys.argv) != 4:
        sys.stderr.write('usage: collect_resume_evidence.py JOB_A JOB_B OUT\n')
        return 2
    first, second, out_path = sys.argv[1:4]
    first_checkpoints = checkpoints(first)
    second_checkpoints = checkpoints(second)
    first_attempts = attempts(first)
    second_attempts = attempts(second)
    result = load(os.path.join(second, 'out', 'document-initial-resolve.json'))
    fields = (result.get('result') or {}).get('fields') or {}

    by_generation = {}
    for checkpoint in second_checkpoints:
        by_generation[checkpoint.get('generation')] = checkpoint
    resumed = by_generation.get(1)
    partial = by_generation.get(0)

    restored_prefix = second_attempts[:len(first_attempts)]
    new_attempts = second_attempts[len(first_attempts):]
    refetched = [item for item in new_attempts
                 if item.get('kind') == 'import' and item.get('consumed')]
    cache_hits = [item for item in new_attempts
                  if item.get('kind') == 'import_cache_hit']
    prefix_unchanged = restored_prefix == first_attempts

    controls = [
        {
            'row': 'H',
            'control': 'the first job stops the page cursor and leaves a settled checkpoint',
            'kind': 'positive',
            'passed': bool(partial) and partial['settlement']['settled'] is True
                      and partial['completedPages'] == [1]
                      and partial['cursor']['nextPage'] == 2,
            'detail': {'job': os.path.basename(first),
                       'generation': partial.get('generation') if partial else None,
                       'completedPages': partial.get('completedPages') if partial else None,
                       'cursor': partial.get('cursor') if partial else None,
                       'settlement': partial.get('settlement') if partial else None},
        },
        {
            'row': 'H',
            'control': 'a fresh job resumes the settled cursor and completes the document',
            'kind': 'positive',
            'passed': bool(resumed) and resumed['completedPages'] == list(
                range(1, resumed['cursor']['pageTotal'] + 1))
                and resumed['previousCheckpointHash'] == partial.get('checkpointHash')
                and (result.get('result') or {}).get('status') == 'success',
            'detail': {'job': os.path.basename(second),
                       'generation': resumed.get('generation') if resumed else None,
                       'completedPages': resumed.get('completedPages') if resumed else None,
                       'previousCheckpointHash': resumed.get('previousCheckpointHash')
                       if resumed else None,
                       'status': (result.get('result') or {}).get('status'),
                       'fields': {name: field.get('value') for name, field in fields.items()}},
        },
        {
            'row': 'H',
            'control': 'the resumed job does not fetch the original again',
            'kind': 'negative',
            'passed': bool(cache_hits) and len(refetched) == 0 and prefix_unchanged,
            'detail': {'cacheHits': [{'role': item.get('role'),
                                       'consumed': item.get('consumed'),
                                       'note': item.get('note')}
                                      for item in cache_hits],
                       'freshFetchesInTheResumedJob': len(refetched),
                       'restoredLogPrefixUnchanged': prefix_unchanged,
                       'restoredAttempts': len(restored_prefix),
                       'newAttempts': len(new_attempts)},
        },
    ]
    report = {'schema': 'fams.fact-source-node.resume.v1',
              'controls': len(controls),
              'passed': len([item for item in controls if item['passed']]),
              'failed': len([item for item in controls if not item['passed']]),
              'results': controls}
    with open(out_path, 'wb') as handle:
        handle.write(json.dumps(report, indent=2, sort_keys=True,
                                ensure_ascii=False).encode('utf-8') + b'\n')
    print(json.dumps({'controls': report['controls'], 'passed': report['passed'],
                      'failed': report['failed']}, indent=2))
    return 0 if report['failed'] == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
