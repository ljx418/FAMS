#!/usr/bin/env python3
"""Command line entry point of the fact source node.

Contract 1365 v1.1 F1 pins the shape:

    python3 -I -B ENTRY.py OP --input /work/request.json \
        --policy /work/config/policy.json --authority /work/anchor/authority.json \
        --state /work/state --output /work/result.json

R1 corrections M1, M2 and M7:

* the input is parsed strictly: a duplicate key, a non finite number and a
  repeated option are refusals, not a silent repair;
* the output is written atomically under a unique name, so that two writers
  never share a temporary file;
* the authority is bound to the hash the Root pinned and the import and
  runtime roots are the fixed ones of the contract, not the ones an editable
  profile asks for;
* the result envelope is the same dictionary that the Python interface
  returns and the exit code is derived from it.
"""
import json
import os
import sys
import uuid

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from fact_source_node.admission import FIXED_IMPORT_ROOT, FIXED_RUNTIME_ROOT
from fact_source_node.authority import load_authority
from fact_source_node.canonical import loads_strict
from fact_source_node.clock import SystemClock
from fact_source_node.errors import BoundaryViolation, InvalidRequest, NodeError
from fact_source_node.ops import NodeContext, dispatch, exit_code_for
from fact_source_node.policy import load_policy, load_root_ticket, resolve_permissions
from fact_source_node.store import Store

OPERATIONS = ('describe_capabilities', 'plan', 'resolve', 'qualify', 'export')
OPTIONS = ('input', 'policy', 'authority', 'state', 'output')

USAGE = ('usage: ENTRY.py OP --input FILE --policy FILE --authority FILE '
         '--state DIR --output FILE\n')


def parse_args(argv):
    if not argv:
        raise SystemExit(USAGE)
    op = argv[0]
    if op not in OPERATIONS:
        raise InvalidRequest('unknown_operation:' + str(op))
    options = {}
    index = 1
    while index < len(argv):
        flag = argv[index]
        if not flag.startswith('--') or index + 1 >= len(argv):
            raise InvalidRequest('malformed_argument:' + str(flag))
        name = flag[2:]
        if name not in OPTIONS:
            raise InvalidRequest('unknown_option:' + str(flag))
        if name in options:
            raise InvalidRequest('repeated_option:' + str(name))
        options[name] = argv[index + 1]
        index += 2
    for name in OPTIONS:
        if name not in options:
            raise InvalidRequest('missing_option:' + name)
    return op, options


def _atomic_write(path, data):
    directory = os.path.dirname(os.path.abspath(path))
    if directory:
        os.makedirs(directory, exist_ok=True)
    tmp = path + '.tmp-' + uuid.uuid4().hex
    try:
        with open(tmp, 'wb') as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                pass


def build_context(options):
    policy = load_policy(options['policy'])
    bindings = policy.document.get('nodeBindings', {})
    import_root = bindings.get('importRoot', FIXED_IMPORT_ROOT)
    runtime_root = bindings.get('runtimeRoot', FIXED_RUNTIME_ROOT)
    if import_root != FIXED_IMPORT_ROOT:
        raise BoundaryViolation('the_import_root_is_not_the_fixed_one')
    if runtime_root != FIXED_RUNTIME_ROOT:
        raise BoundaryViolation('the_runtime_root_is_not_the_fixed_one')
    authority = load_authority(options['authority'])
    store = Store(options['state'])
    ticket = load_root_ticket(bindings.get('rootTicketPath'), policy, authority.hash,
                              binding_path=bindings.get('rootTicketBindingPath'),
                              config_hash=policy.hash, store=store)
    permissions = resolve_permissions(policy, ticket, {
        'http': False, 'sdk': False, 'discovery': False,
        'maxHttp': 0, 'maxSdk': 0, 'maxDiscovery': 0,
    })
    context = NodeContext(
        policy=policy,
        authority=authority,
        store=store,
        clock=SystemClock(),
        transport=None,
        import_root=import_root,
        pypdf_root=runtime_root,
        ticket=ticket,
        permissions=permissions,
        job_plan={'http': False, 'sdk': False, 'discovery': False},
    )
    # Test only control: stop the PDF page cursor after N pages so that a
    # settled checkpoint can be resumed in a fresh job.  It never changes the
    # policy hash and therefore never changes the request identity.
    limit = os.environ.get('FSNS_PDF_PAGE_LIMIT')
    if limit:
        context.pdf_page_limit_override = int(limit)
    return context


def main(argv):
    try:
        op, options = parse_args(argv)
    except InvalidRequest as error:
        sys.stderr.write(USAGE)
        sys.stderr.write(error.reason + '\n')
        return 2
    except SystemExit:
        return 2
    try:
        context = build_context(options)
        with open(options['input'], 'rb') as handle:
            raw = handle.read()
        payload = loads_strict(raw.decode('utf-8')) if raw.strip() else {}
    except NodeError as error:
        envelope = {'schemaVersion': 'fams.fact-source-node.result.v1', 'op': op,
                    'outcome': error.outcome, 'result': None, 'errors': [error.to_dict()]}
        _atomic_write(options['output'] if 'output' in options else '/dev/null',
                      json.dumps(envelope, ensure_ascii=False, sort_keys=True,
                                 indent=2).encode('utf-8') + b'\n')
        return exit_code_for(envelope)
    except Exception as error:
        envelope = {'schemaVersion': 'fams.fact-source-node.result.v1', 'op': op,
                    'outcome': 'invalid', 'result': None,
                    'errors': [{'reason': 'input_not_readable',
                                'detail': type(error).__name__ + ': ' + str(error)[:300]}]}
        _atomic_write(options['output'], json.dumps(envelope, ensure_ascii=False,
                                                    sort_keys=True, indent=2).encode('utf-8') + b'\n')
        return 2
    envelope = dispatch(op, payload, context)
    _atomic_write(options['output'], json.dumps(envelope, ensure_ascii=False,
                                                sort_keys=True, indent=2).encode('utf-8') + b'\n')
    return exit_code_for(envelope)


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
