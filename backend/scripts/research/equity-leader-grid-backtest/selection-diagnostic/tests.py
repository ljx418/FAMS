"""Bounded contract controls on the three-date real slice, never new research arms."""
import argparse
import copy
import gzip
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

HERE = Path(__file__).resolve().parent
NODE = ['node', '--disable-wasm-trap-handler', '--import', '/repo/backend/node_modules/tsx/dist/loader.mjs']
RUN = str(HERE/'run.ts')
spec = importlib.util.spec_from_file_location('independent_oracle', HERE/'verify.py')
oracle = importlib.util.module_from_spec(spec)
spec.loader.exec_module(oracle)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--input', required=True)
    parser.add_argument('--minimal', required=True)
    parser.add_argument('--out', required=True)
    args = parser.parse_args()
    root, minimal, out = map(oracle.work, (args.input, args.minimal, args.out))
    out.mkdir()
    results = []

    def check(name, ok):
        results.append(dict(name=name, passed=bool(ok)))
        if not ok:
            raise AssertionError(name)

    def rejects(name, call):
        try:
            call()
        except (ValueError, AssertionError):
            check(name, True)
            return
        check(name, False)

    def write(path, value):
        # Atomic replacement preserves every hardlinked accepted input/candidate inode.
        tmp = path.with_name(path.name+'.new')
        tmp.write_text(json.dumps(value, sort_keys=True, separators=(',', ':'))+'\n')
        tmp.replace(path)

    def resign(path):
        manifest = oracle.load(path/'manifest.json')
        manifest['files'] = {f: oracle.sha(path/f) for f in manifest['files']}
        write(path/'manifest.json', manifest)

    def altered(name, file, change):
        target = out/name
        shutil.copytree(minimal, target, copy_function=os.link)
        value = oracle.load(target/file)
        change(value)
        write(target/file, value)
        resign(target)
        rejects('self-resigned '+name+' is independently refused', lambda: oracle.verify(root, target))

    env = dict(os.environ, TSX_DISABLE_CACHE='1')

    def command(input_root, target, mode='minimal'):
        return NODE+[RUN, '--input', str(input_root), '--out', str(target), '--mode', mode]

    def run_control(name, cmd):
        result = subprocess.run(cmd, env=env, capture_output=True, text=True, timeout=90)
        (out/(name+'.stdout')).write_text(result.stdout)
        (out/(name+'.stderr')).write_text(result.stderr)
        return result

    try:
        verified = oracle.verify(root, minimal)
        check('real minimal three dates six config-dates 592 scores independently match', verified['verifiedDates'] == 3 and verified['verifiedStockRows'] == 592)
        check('minimal cannot issue a research qualification', verified['decision'] == 'MINIMAL_ENGINEERING_ONLY')
        check('average ties are arithmetic ranks', oracle.ranks([4, 1, 1, 8]) == [3, 1.5, 1.5, 4])
        check('five monotonic pairs have IC one', oracle.ic([1, 2, 3, 4, 5], [2, 4, 6, 8, 10])['value'] == 1)
        check('four pairs are unavailable not zero', oracle.ic([1]*4, [2]*4)['value'] is None)
        check('zero rank variance is unavailable not zero', oracle.ic([1]*5, list(range(5)))['reason'] == 'ZERO_RANK_VARIANCE')
        rejects('null does not compare equal to zero', lambda: oracle.equal(0, None))
        rejects('boolean does not compare equal to count', lambda: oracle.equal(True, 1))
        rejects('tiny float is not rounded into an integer count', lambda: oracle.equal(1.0000000001, 1))
        fake = dict(qfqClose={'s': [10, 11, 12, 13, 14, None]}, volume={'s': [1, 1, 1, 1, 1, 0]}, calendar=['d'+str(i) for i in range(6)])
        check('missing future price is unknown', oracle.label(fake, 0, 's', 5, 5)['status'] == 'PRICE_ENDPOINT_UNAVAILABLE')
        check('out-of-window future is tail', oracle.label(fake, 1, 's', 5, 5)['status'] == 'TAIL_OUTSIDE_WINDOW')
        # D cohorts are fixed before future availability: the best member is NOT
        # replaced by rank two when its future endpoint is unavailable.
        stocks = [dict(score=6-i, cohort='top' if i == 0 else 'bottom' if i == 5 else 'middle', labels={'5': dict(status='PRICE_ENDPOINT_UNAVAILABLE' if i == 0 else 'AVAILABLE', value=None if i == 0 else i/100, zeroVolumeEndpointCount=None if i == 0 else 0)}) for i in range(6)]
        metric = oracle.daily_metric(stocks, 5, False)
        check('unavailable top member is never refilled', metric['topAssignedCount'] == 1 and metric['topAvailableCount'] == 0 and metric['topMean'] is None and metric['labelAvailableCount'] == 5)

        probe = out/'causal.mts'
        probe.write_text('''import * as p from '/repo/backend/scripts/research/equity-leader-grid-backtest/selection-diagnostic/run.ts';
import {mkdirSync,writeFileSync} from 'node:fs';
const root=process.argv[2], out=process.argv[3];mkdirSync(out);
const {data,spec}=p.readInput(root), {engine,helper}=await p.originalApi(root,out);
const cs=helper.resolveEngineConfigs(new Map(data.configs.map((c:any)=>[c.id,c])));
const checks:any={};
for(const d of spec.minimalDates){const i=data.calendar.indexOf(d);
 for(const c of cs){const short=p.project(engine.computeArc1Signal(p.snapshot(data,i),120,c));
 const long=p.project(engine.computeArc1Signal(p.snapshot(data,i,true),i,c));
 const held=p.project(engine.computeArc1Signal(p.snapshot(data,i),120,c,new Set(data.symbols)));
 checks[d+'/'+c.id+'/prefix']=p.canonical(short)===p.canonical(long);
 checks[d+'/'+c.id+'/held']=p.canonical(short)===p.canonical(held);}}
const i=data.calendar.indexOf(spec.minimalDates[0]), s=data.symbols[0], c=cs[0];
const before=p.canonical(p.project(engine.computeArc1Signal(p.snapshot(data,i),120,c)));
const beforeLabel=p.label(data,i,s,5,data.calendar.length-1).value;
data.qfqClose[s][i+5]*=1.4;
checks.futureDoesNotChangeScore=before===p.canonical(p.project(engine.computeArc1Signal(p.snapshot(data,i),120,c)));
checks.futureChangesLabel=beforeLabel!==p.label(data,i,s,5,data.calendar.length-1).value;
const snap=p.snapshot(data,i);snap.qfqClose.get(s)[120]=NaN;
checks.nullIsNotZero=!engine.computeArc1Signal(snap,120,c).stockRanks.some((r:any)=>r.symbol===s);
checks.originalFixedHashes=data.configs.every((c:any)=>engine.arc1ConfigHash(c)===spec.originalConfigHashes[c.id]);
checks.projectedFixedHashes=cs.every((c:any)=>engine.arc1ConfigHash(c)===spec.projectedConfigHashes[c.id]);
writeFileSync(out+'/checks.json',JSON.stringify(checks));
if(!Object.values(checks).every(Boolean))process.exitCode=1;
''')
        r = run_control('causal', NODE+[str(probe), str(root), str(out/'causal-runtime')])
        check('actual original engine causal and held controls exit zero', r.returncode == 0)
        for name, passed in oracle.load(out/'causal-runtime/checks.json').items():
            check(name, passed)

        altered('metric-drift', 'metrics.json', lambda x: x['rows'][0].__setitem__('meanSpearmanIc', .123456))
        altered('coverage-drift', 'coverage.json', lambda x: x.__setitem__('motherCount', 99))
        altered('judgment-drift', 'decision.json', lambda x: x.__setitem__('status', 'CONTINUE_FORMAL_VALIDATION'))
        altered('partial-year-drift', 'metrics.json', lambda x: x['rows'][1].__setitem__('partialYear', False))
        altered('config-drift', 'config-diff.json', lambda x: x['fullConfigs'][1].__setitem__('stockOverheatPenalty', .14))
        altered('limitation-drift', 'limitations.json', lambda x: x.__setitem__('portfolioNav', True))
        for name, mutate in (
            ('score-drift', lambda row: row['stocks'][0].__setitem__('score', row['stocks'][0]['score']+.01)),
            ('label-drift', lambda row: row['stocks'][0]['labels']['5'].__setitem__('value', .99)),
            ('rank-drift', lambda row: row['stocks'][0].__setitem__('rank', 2)),
            ('daily-denominator-drift', lambda row: row['dailyMetrics'][0].__setitem__('topAssignedCount', 20)),
        ):
            target = out/name
            shutil.copytree(minimal, target, copy_function=os.link)
            lines = gzip.open(target/'daily.jsonl.gz', 'rt').readlines()
            row = json.loads(lines[0]); mutate(row); lines[0] = json.dumps(row)+'\n'
            tmp = target/'daily.new.gz'
            with gzip.open(tmp, 'wt') as f:
                f.writelines(lines)
            tmp.replace(target/'daily.jsonl.gz'); resign(target)
            rejects('self-resigned '+name+' refused', lambda: oracle.verify(root, target))
        target = out/'extra-file'
        shutil.copytree(minimal, target, copy_function=os.link)
        (target/'unexpected').write_text('x')
        rejects('unexpected output file refused', lambda: oracle.verify(root, target))
        target = out/'symlink-output'
        shutil.copytree(minimal, target, copy_function=os.link)
        (target/'alias').symlink_to(target/'metrics.json')
        rejects('output symlink refused', lambda: oracle.verify(root, target))

        # Exercise the real CLI's owned failure terminal and non-owner exclusion.
        bad = out/'bad-input'
        shutil.copytree(root, bad, copy_function=os.link)
        write(bad/'spec.json', {'forged': True})
        failed = out/'owned-failure'
        r = run_control('bad-spec', command(bad, failed))
        check('spec tamper refuses and retains owned failed terminal', r.returncode != 0 and oracle.load(failed/'terminal.json')['status'] == 'FAILED')
        bad2 = out/'bad-primary'
        shutil.copytree(root, bad2, copy_function=os.link)
        write(bad2/'daily-input.json', {'forged': True})
        r = run_control('bad-primary', command(bad2, out/'primary-failure'))
        check('primary tamper refused before metrics', r.returncode != 0 and not (out/'primary-failure/metrics.json').exists())
        existing = out/'existing'
        existing.mkdir(); (existing/'sentinel').write_text('owned elsewhere')
        r = run_control('existing', command(root, existing))
        check('non-owner never creates terminal or changes existing output', r.returncode != 0 and list(existing.iterdir()) == [existing/'sentinel'])
        r = run_control('outside', command(root, Path('/tmp/selection-outside')))
        check('CLI refuses output outside work', r.returncode != 0 and not Path('/tmp/selection-outside').exists())
        alias = out/'input-alias'; alias.symlink_to(root)
        r = run_control('input-alias', command(alias, out/'alias-failure'))
        check('CLI refuses symlink input', r.returncode != 0)

        gate = out/'race-start'
        shared = out/'exclusive-race'
        # Barrier prevents sequential spawn completion masquerading as concurrency.
        wrapper = out/'barrier.py'
        wrapper.write_text('import pathlib,sys,time,os\ng=pathlib.Path(sys.argv[1]);pathlib.Path(sys.argv[2]).touch()\nwhile not g.exists(): time.sleep(.01)\nos.execvpe(sys.argv[3],sys.argv[3:],os.environ)\n')
        children = [subprocess.Popen([sys.executable, '-B', str(wrapper), str(gate), str(out/('ready'+str(i)))]+command(root, shared), env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE) for i in range(2)]
        import time
        deadline = time.monotonic()+20
        while not all((out/('ready'+str(i))).exists() for i in range(2)):
            if time.monotonic() > deadline:
                raise RuntimeError('barrier_timeout')
            time.sleep(.01)
        gate.touch()
        codes = []
        for i, child in enumerate(children):
            stdout, stderr = child.communicate(timeout=90)
            (out/('race'+str(i)+'.stdout')).write_bytes(stdout)
            (out/('race'+str(i)+'.stderr')).write_bytes(stderr)
            codes.append(child.returncode)
        check('two physically concurrent CLI calls have exactly one owner', sorted(codes) == [0, 1])
        race = oracle.verify(root, shared)
        check('winning candidate independently verifies', race['status'] == 'VERIFIED')
        check('same-input two roots have identical economic-free data bytes', all(oracle.sha(shared/f) == oracle.sha(minimal/f) for f in oracle.load(minimal/'manifest.json')['files']))
        # Preregistered governance branches without looking at real full-window results.
        for positive, wanted in ((True, 'CONTINUE_FORMAL_VALIDATION'), (False, 'STOP_ADDITIONAL_INVESTMENT_ON_THIS_SAMPLE')):
            metrics = [dict(configId='c4-overheat-only-stock-ablation', horizon=h, decisionYear=y, meanSpearmanIc=.1 if positive else -.1, meanTopMinusPool=.01 if positive else -.01, labelCoverage=1) for h in (5, 20, 60) for y in (None, 2022, 2023, 2024, 2025)]
            cov = dict(configs=[dict(signalDateCoverage=1)])
            check('governance '+wanted, oracle.governance(metrics, cov, 'full')['status'] == wanted)
            cov['configs'][0]['signalDateCoverage'] = .94
            check('coverage failure blocks '+wanted, oracle.governance(metrics, cov, 'full')['status'] == 'INSUFFICIENT_EVIDENCE')
        report = dict(status='PASSED', checks=results, passed=len(results), failed=0, fullResearchRuns=0, networkRequests=0, productionAccess=False)
        write(out/'report.json', report)
        print(json.dumps(dict(status='PASSED', passed=len(results), failed=0)))
    except Exception as e:
        write(out/'report.json', dict(status='FAILED', checks=results, reason=str(e)))
        raise


if __name__ == '__main__':
    main()
