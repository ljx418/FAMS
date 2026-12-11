"""Bounded real-source slice and falsifying controls; offline sandbox only."""
import argparse
import copy
import hashlib
import importlib.util
import json
import os
import pathlib
import subprocess
import sys
import time
sys.dont_write_bytecode = True


def module(name):
    spec = importlib.util.spec_from_file_location(name, pathlib.Path(__file__).with_name(name + '.py'))
    obj = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(obj)
    return obj


def main():
    assert os.environ.get('FAMS_RESEARCH_SANDBOX') == 'offline-v1'
    p = argparse.ArgumentParser()
    p.add_argument('--input', required=True); p.add_argument('--out', required=True)
    p.add_argument('--candidate')
    args = p.parse_args()
    n, v = module('normalize'), module('verify')
    source, out = n.path_in_work(args.input), n.path_in_work(args.out)
    assert source != out and source not in out.parents and out not in source.parents
    out.mkdir()
    checks = []

    def check(name, condition):
        checks.append({'name': name, 'passed': bool(condition)})
        assert condition, name

    def refuses(name, fn):
        try:
            fn()
        except (ValueError, AssertionError, KeyError, FileExistsError, FileNotFoundError):
            check(name, True)
            return
        check(name, False)

    try:
        spec, payload, symbols, rows, refs = n.read_inputs(source)
        oracle_spec, oracle_payload, oracle_symbols, codec = v.source_context(source)
        check('independent input identities agree', spec == oracle_spec and symbols == oracle_symbols and payload == oracle_payload)
        chosen = {}
        for row in rows:
            raw = dict(zip(row['originalFields'], row['originalValues']))
            if spec['targetWindow']['start'] <= raw['dividOperateDate'] <= spec['targetWindow']['end']:
                if raw['dividReserveToStockPs'] == '':
                    chosen.setdefault('blank_reserve', row)
                if raw['dividReserveToStockPs'] != '' and raw['dividStocksPs'] != '':
                    chosen.setdefault('explicit_shares', row)
        samples = []
        for label, row in chosen.items():
            rel = row['sourceUnits'][0]
            path = payload / 'inputs/units' / rel
            r, h, unit, page, fields, values = v.decode_unit(payload, path, codec)
            actual = n.make_event(row, unit, spec, h)
            expected = v.expected_event(fields, values[row['rowIndex']], unit, r, h, page, row['rowIndex'], spec)
            check('raw frame independent slice: ' + label, actual == expected)
            samples.append({'representative': label, 'event': actual})
        check('both real event representatives found', set(chosen) == {'blank_reserve', 'explicit_shares'})
        empty_ref = next(ref for ref in refs if ref['status'] == 'VERIFIED_EMPTY')
        rel, h, unit, page, fields, values = v.decode_unit(payload, payload / 'inputs/units' / empty_ref['unit'], codec)
        empty = n.make_coverage(empty_ref, unit, len(values))
        check('real empty query creates coverage only', not values and empty['status'] == 'VERIFIED_EMPTY_QUERY_ONLY' and empty['fullCorporateActionCoverage'] == 'UNKNOWN')
        samples.append({'representative': 'empty_query', 'coverage': empty})
        (out / 'minimal-real-slice.json').write_text(n.canonical(samples) + '\n')
        check('real slice persisted and read back', json.loads((out / 'minimal-real-slice.json').read_text()) == samples)
        base = {'dividRegistDate': '2026-05-01', 'dividOperateDate': '2026-05-02', 'dividCashPsBeforeTax': '0', 'dividStocksPs': '0', 'dividReserveToStockPs': '0'}
        f, share, gaps = n.recover_fields(base)
        check('explicit zero lifecycle requires no invented dates', not gaps and f['payDate']['kind'] == f['shareListingDate']['kind'] == 'NOT_REQUIRED')
        raw = dict(base, dividReserveToStockPs='')
        f, share, gaps = n.recover_fields(raw)
        check('blank reserve never zero or no-share proof', f['reserveRatio']['kind'] == 'UNKNOWN' and share['value'] is None and f['shareListingDate']['kind'] == 'UNKNOWN' and gaps)
        f, _, gaps = n.recover_fields(dict(base, dividRegDate='2026-05-03'))
        check('alias conflict refused', f['recordDate']['kind'] == 'INVALID' and bool(gaps))
        for value in ['-1', 'NaN', 'Infinity', '1e-3', 'n/a']:
            check('invalid number rejected: ' + value, n.number_field({'x': value}, 'x')['kind'] == 'INVALID')
        check('invalid calendar date rejected', n.date_field({'x': '2026-02-30'}, 'x')['kind'] == 'INVALID')
        for a, b in [('0.1', '0.2'), ('123456789012345678901234567890.123456789', '0.000000001')]:
            _, share, _ = n.recover_fields(dict(base, dividStocksPs=a, dividReserveToStockPs=b))
            exact = v.finite_text(v.fractions.Fraction(a) + v.fractions.Fraction(b))
            check('exact share sum: ' + a, share['value'] == exact)
        for mutation in ['failed', 'incomplete', 'wrong_method']:
            changed = copy.deepcopy(unit)
            if mutation == 'failed': changed['status'] = 'FAILED'
            if mutation == 'incomplete': changed['pages'][0]['relayReport']['terminal'] = False
            if mutation == 'wrong_method': changed['pages'][0]['method'] = 'other'
            refuses('empty query rejects ' + mutation, lambda: n.make_coverage(empty_ref, changed, 0))
        refuses('work path escape refused', lambda: n.path_in_work('/repo/output'))
        link = out / 'alias'; link.symlink_to(source, target_is_directory=True)
        refuses('symlink ancestor refused', lambda: n.path_in_work(str(link / 'child')))

        if args.candidate:
            candidate = n.path_in_work(args.candidate)
            report = v.verify_candidate(source, candidate)
            check('all original raw frames verified', report['sourceRows'] == 799 and report['queries'] == 700)
            expected = v.expected_bundle(source)
            # Every tamper gets an exclusive root, complete original metadata and a
            # re-signed manifest. The raw oracle, rather than its own hash, must reject it.
            for name in ['blank_to_zero', 'delete_row', 'duplicate_row', 'fake_ready', 'false_no_rights', 'false_empty']:
                target = out / name; target.mkdir()
                for f in candidate.iterdir(): os.link(f, target / f.name)
                objects = copy.deepcopy(list(expected))
                if name == 'blank_to_zero':
                    event = next(e for e in objects[0] if e['scope'] == 'TARGET' and e['fields']['reserveRatio']['kind'] == 'UNKNOWN')
                    event['fields']['reserveRatio'].update(value='0', kind='OBSERVED_PROVIDER_FIELD')
                if name == 'delete_row': objects[0].pop()
                if name == 'duplicate_row': objects[0].append(copy.deepcopy(objects[0][0]))
                if name == 'fake_ready': objects[0][0]['lifecycleFieldsReady'] = not objects[0][0]['lifecycleFieldsReady']; objects[3]['modelledDiagnostic']['ready'] = True
                if name == 'false_no_rights': objects[3]['rightsCoverageMissingCells'] = []
                if name == 'false_empty': objects[1][0]['emptyQueryImpliesNoAllActions'] = True
                for filename, value in zip(n.FILES, objects):
                    dest = target / filename; dest.unlink()
                    body = ''.join(n.canonical(x) + '\n' for x in value) if filename.endswith('.jsonl') else n.canonical(value) + '\n'
                    dest.write_text(body)
                manifest = json.loads((candidate / 'manifest.json').read_text())
                manifest['files'] = {filename: hashlib.sha256((target / filename).read_bytes()).hexdigest() for filename in n.FILES}
                (target / 'manifest.json').unlink(); (target / 'manifest.json').write_text(n.canonical(manifest) + '\n')
                refuses('self-resigned tamper: ' + name, lambda: v.verify_candidate(source, target))
            before = {f.name: v.sha(f.read_bytes()) for f in candidate.iterdir()}
            cmd = [sys.executable, str(pathlib.Path(__file__).with_name('normalize.py')), '--input', str(source), '--out', str(candidate)]
            result = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
            (out / 'same-root.stderr').write_text(result.stderr)
            check('same root rerun refused with zero overwrite', result.returncode != 0 and before == {f.name: v.sha(f.read_bytes()) for f in candidate.iterdir()})
            # Change exactly one physical input after detaching the hardlink;
            # sealed original inodes must never be written through.
            for name in ['spec', 'unit', 'calendar', 'extra', 'missing']:
                changed = out / ('input-' + name)
                subprocess.run(['cp', '-al', str(source), str(changed)], check=True)
                if name == 'spec': path = changed / 'spec.json'
                elif name == 'calendar': path = changed / 'mother-calendar.json'
                else: path = next((changed / 'package/payload/inputs/units').rglob('*.json'))
                if name == 'extra': (changed / 'package/payload/extra.json').write_text('{}')
                elif name == 'missing': path.unlink()
                else:
                    data = path.read_bytes(); path.unlink(); path.write_bytes(data + b'\n')
                refuses('changed source rejected: ' + name, lambda: n.read_inputs(changed))
                refuses('independent oracle rejects changed source: ' + name, lambda: v.source_context(changed))
            fail_out = out / 'failure-evidence'
            badcmd = [sys.executable, str(pathlib.Path(__file__).with_name('normalize.py')), '--input', str(out / 'input-spec'), '--out', str(fail_out)]
            failure = subprocess.run(badcmd, capture_output=True, text=True, timeout=120)
            (out / 'failure.stderr').write_text(failure.stderr)
            check('owned failure keeps explicit terminal and no fabricated data', failure.returncode != 0 and json.loads((fail_out / 'terminal.json').read_text())['status'] == 'FAILED' and not (fail_out / 'actions.jsonl').exists())
            overlapcmd = [sys.executable, str(pathlib.Path(__file__).with_name('normalize.py')), '--input', str(source), '--out', str(source / 'illegal-output')]
            overlap = subprocess.run(overlapcmd, capture_output=True, text=True, timeout=120)
            (out / 'overlap.stderr').write_text(overlap.stderr)
            check('nested output refused before source mutation', overlap.returncode != 0 and not (source / 'illegal-output').exists())
            # Two real subprocesses reach a filesystem barrier before attempting
            # the same exclusive mkdir. Neither writes the losing owner's root.
            race_root = out / 'race-candidate'
            worker = "import pathlib,runpy,sys,time; p=pathlib.Path(sys.argv[1]); p.write_text(str(__import__('os').getpid())); release=pathlib.Path(sys.argv[2]);\nwhile not release.exists(): time.sleep(.01)\nsys.argv=[sys.argv[3],'--input',sys.argv[4],'--out',sys.argv[5]]; runpy.run_path(sys.argv[0],run_name='__main__')"
            processes = []
            for i in range(2):
                processes.append(subprocess.Popen([sys.executable, '-B', '-c', worker, str(out / ('ready-' + str(i))), str(out / 'release'), str(pathlib.Path(__file__).with_name('normalize.py')), str(source), str(race_root)], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True))
            deadline = time.monotonic() + 30
            while not all((out / ('ready-' + str(i))).exists() for i in range(2)):
                assert time.monotonic() < deadline, 'race_barrier_timeout'
                time.sleep(.01)
            (out / 'release').write_text('release')
            codes = []
            for i, process in enumerate(processes):
                stdout, stderr = process.communicate(timeout=120)
                (out / ('race-' + str(i) + '.stdout')).write_text(stdout)
                (out / ('race-' + str(i) + '.stderr')).write_text(stderr)
                codes.append(process.returncode)
            owner = json.loads((race_root / 'owner.json').read_text())
            check('actual concurrent barrier has exactly one owner', sorted(codes) == [0, 1] and processes[0].pid != processes[1].pid and owner['pid'] == processes[codes.index(0)].pid)
            check('independent roots have identical data bytes', all((race_root / name).read_bytes() == (candidate / name).read_bytes() for name in n.FILES))
            check('race winner independently verified from original wire', v.verify_candidate(source, race_root) == report)
        (out / 'checks.json').write_text(n.canonical(checks) + '\n')
        (out / 'terminal.json').write_text(n.canonical({'status': 'PASSED', 'checks': len(checks), 'realEconomicProducer': 0}) + '\n')
        print(n.canonical({'status': 'PASSED', 'checks': len(checks)}), flush=True)
    except Exception as error:
        (out / 'checks.json').write_text(n.canonical(checks) + '\n')
        (out / 'terminal.json').write_text(n.canonical({'status': 'FAILED', 'reason': str(error)}) + '\n')
        raise


if __name__ == '__main__':
    main()
