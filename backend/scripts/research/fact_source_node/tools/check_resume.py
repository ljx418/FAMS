#!/usr/bin/env python3
"""Host side mechanical check before a state tree is carried into a new job.

R1 correction M6: a previous state tree may only be restored when the previous
scope is provably inactive and dead, the last checkpoint is settled, the
checkpoint chain is intact and no pending lease exists.  A numeric process id
that the host cannot see is never a proof of death, and an unknown holder is
never deleted.
"""
import json
import os
import sys


def _read_json(path):
    with open(path, 'rb') as handle:
        return json.loads(handle.read().decode('utf-8'))


def _scope_exit_proof(job_dir):
    """The wrapper records the real scope state after the job ended."""
    path = os.path.join(job_dir, 'host-logs', 'scope-state.txt')
    if not os.path.isfile(path):
        return False, 'no_scope_state_recorded'
    with open(path, 'rb') as handle:
        text = handle.read().decode('utf-8', 'replace')
    if 'ActiveState=inactive' not in text or 'SubState=dead' not in text:
        return False, 'the_scope_is_not_provably_inactive_and_dead'
    return True, 'the_scope_state_proves_the_exit'


def _lease_problems(job_dir, state):
    lease_dir = os.path.join(state, 'lease')
    if not os.path.isdir(lease_dir):
        return []
    proven, reason = _scope_exit_proof(job_dir)
    holder = None
    holder_path = os.path.join(lease_dir, 'holder.json')
    if os.path.isfile(holder_path):
        try:
            holder = _read_json(holder_path)
        except Exception:
            holder = None
    if holder is None:
        return ['pending_lease_with_an_unknown_holder:' + reason]
    if not proven:
        return ['pending_lease_without_an_exit_proof:' + reason]
    pid = holder.get('pid')
    alive = True
    if isinstance(pid, int) and pid > 0:
        try:
            os.kill(pid, 0)
        except OSError:
            alive = False
    if alive:
        return ['pending_lease_with_a_live_holder']
    return ['pending_lease_that_must_be_released_by_the_owner']


def _checkpoint_problems(state):
    problems = []
    checkpoint_dir = os.path.join(state, 'checkpoints')
    if not os.path.isdir(checkpoint_dir):
        return ['no_checkpoint_to_resume']
    checkpoints = []
    for name in sorted(os.listdir(checkpoint_dir)):
        if not name.endswith('.json'):
            continue
        try:
            checkpoints.append(_read_json(os.path.join(checkpoint_dir, name)))
        except Exception:
            problems.append('a_checkpoint_is_not_readable:' + name)
    if not checkpoints:
        problems.append('no_checkpoint_to_resume')
        return problems
    ordered = sorted(checkpoints, key=lambda item: int(item.get('generation', 0)))
    for index, item in enumerate(ordered):
        if index == 0:
            if item.get('previousCheckpointHash') not in (None, ''):
                problems.append('the_first_checkpoint_has_a_previous_hash')
            continue
        previous = ordered[index - 1]
        if item.get('previousCheckpointHash') != previous.get('checkpointHash'):
            problems.append('the_checkpoint_chain_is_broken_at_generation_%s'
                            % item.get('generation'))
        if int(item.get('generation', 0)) != int(previous.get('generation', 0)) + 1:
            problems.append('the_checkpoint_generations_are_not_consecutive')
    latest = ordered[-1]
    if not latest.get('settlement', {}).get('settled'):
        problems.append('the_last_checkpoint_is_not_settled')
    return problems


def check(job_dir):
    problems = []
    state = os.path.join(job_dir, 'state')
    if not os.path.isdir(state):
        return ['state_root_missing']
    root_path = os.path.join(state, 'root.json')
    if not os.path.isfile(root_path):
        problems.append('state_root_id_missing')
    else:
        try:
            root = _read_json(root_path)
        except Exception:
            root = {}
        if not root.get('stateRootId'):
            problems.append('state_root_id_missing')
    problems.extend(_lease_problems(job_dir, state))
    problems.extend(_checkpoint_problems(state))
    return problems


def main():
    if len(sys.argv) != 2:
        sys.stderr.write('usage: check_resume.py JOB_DIR\n')
        return 2
    problems = check(sys.argv[1])
    report = {'job': os.path.basename(sys.argv[1].rstrip('/')),
              'resumable': not problems, 'problems': problems}
    print(json.dumps(report, sort_keys=True))
    return 0 if not problems else 2


if __name__ == '__main__':
    sys.exit(main())
