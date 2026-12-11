"""Independent full-array score/label oracle. Standard library, offline /work only.

Does not import the producer or treat its daily metrics as expected values.
Economic accounting, selection targets and portfolio state are intentionally absent.
"""
import argparse
import gzip
import hashlib
import json
import math
import os
from pathlib import Path
import statistics

STAGE = 'LEADER-FIVE-YEAR-SELECTION-DIAGNOSTIC-20261116'
SPEC_SHA = '1afd1ae0f08a41577d426822a195c292cdfe0ecd6553b674f9032a09882b556e'
TOL = 1e-9
HORIZONS = (5, 20, 60)
RUNTIME = {'engine.ts': 'runtime/backend/src/services/investment-workflow/arc1C4SignalEngine.ts',
           'common.ts': 'runtime/backend/scripts/research/equity-leader-grid-backtest/daily-inputs/common.ts'}


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def sha(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(1024 * 1024), b''):
            h.update(block)
    return h.hexdigest()


def load(path):
    with open(path) as f:
        return json.load(f)


def work(path):
    p = Path(os.path.abspath(path))
    require(str(p).startswith('/work/'), 'outside_work')
    for q in (p, *p.parents):
        require(not q.is_symlink(), 'symlink_ancestor')
    return p


def tree(root):
    result = {}
    for base, dirs, names in os.walk(root, followlinks=False):
        for name in dirs + names:
            p = Path(base) / name
            require(not p.is_symlink(), 'descendant_symlink')
        for name in names:
            p = Path(base) / name
            require(p.is_file(), 'non_regular_file')
            result[str(p.relative_to(root))] = sha(p)
    return result


def equal(actual, expected, where='root'):
    # bool is a subclass of int in Python: enforce semantic types before numbers.
    if isinstance(expected, bool) or expected is None or isinstance(expected, str):
        require(type(actual) is type(expected) and actual == expected, 'mismatch:' + where)
    elif isinstance(expected, (float, int)):
        require(type(actual) in (float, int) and math.isfinite(actual), 'nonfinite_or_type:' + where)
        if isinstance(expected, int):
            require(type(actual) is int and actual == expected, 'integer_mismatch:' + where)
        else:
            require(abs(actual - expected) <= TOL, 'numeric_mismatch:' + where)
    elif isinstance(expected, list):
        require(isinstance(actual, list) and len(actual) == len(expected), 'list_shape:' + where)
        for i, (a, e) in enumerate(zip(actual, expected)):
            equal(a, e, where + '/' + str(i))
    elif isinstance(expected, dict):
        require(isinstance(actual, dict) and actual.keys() == expected.keys(), 'object_keys:' + where)
        for k in expected:
            equal(actual[k], expected[k], where + '/' + str(k))
    else:
        raise ValueError('unsupported_expected_type:' + where)


def seqsum(xs):
    # Explicit left fold mirrors the prescribed formula's arithmetic order. Independent
    # full-array indexing avoids depending on the producer's 121-point window builder.
    value = 0.0
    for x in xs:
        value += x
    return value


def mean(xs):
    return seqsum(xs) / len(xs) if xs else None


def number(x):
    return type(x) in (float, int) and math.isfinite(x)


def ranks(xs):
    order = sorted(range(len(xs)), key=lambda i: xs[i])
    result = [0.0] * len(xs)
    start = 0
    while start < len(xs):
        end = start + 1
        while end < len(xs) and xs[order[end]] == xs[order[start]]:
            end += 1
        for j in range(start, end):
            result[order[j]] = (start + 1 + end) / 2
        start = end
    return result


def ic(xs, ys):
    require(len(xs) == len(ys), 'pair_length')
    if len(xs) < 5:
        return {'value': None, 'reason': 'FEWER_THAN_FIVE_PAIRS'}
    a, b = ranks(xs), ranks(ys)
    ma, mb = mean(a), mean(b)
    da, db = [x - ma for x in a], [x - mb for x in b]
    xx, yy, xy = seqsum([x*x for x in da]), seqsum([x*x for x in db]), seqsum([x*y for x, y in zip(da, db)])
    if not xx or not yy:
        return {'value': None, 'reason': 'ZERO_RANK_VARIANCE'}
    return {'value': xy / math.sqrt(xx * yy), 'reason': None}


def moving(values, end, length):
    if end - length < 0:
        raise ValueError('average_window_unavailable')
    points = values[end-length:end]
    if len(points) != length or not all(number(x) for x in points):
        raise ValueError('average_window_has_missing_observation')
    return mean(points)


def ret(values, index, length):
    a, b = values[index], values[index-length]
    if not number(a) or not number(b) or b == 0:
        raise ValueError('return_window_unavailable')
    return a / b - 1


def signal(data, index, config):
    end = index + 1
    bp = data['benchmarkClose']
    br = [ret(bp, index, h) for h in (20, 60, 120)]
    bm = [moving(bp, end, h) for h in (20, 60, 120)]
    lag20, lag60 = moving(bp, end-5, 20), moving(bp, end-5, 60)
    bench = dict(zip(('r20', 'r60', 'r120'), br))
    bench.update(dict(zip(('ma20', 'ma60', 'ma120'), bm)))
    bench.update(priorClose=bp[index], ma20Lag5=lag20, ma60Lag5=lag60)
    stocks = []
    for symbol in data['symbols']:
        try:
            p, v = data['qfqClose'][symbol], data['volume'][symbol]
            close = p[index]
            if not number(close):
                raise ValueError('no_prior_close')
            m20, m60, m20lag = moving(p, end, 20), moving(p, end, 60), moving(p, end-5, 20)
            r20, r60, r120 = [ret(p, index, h) for h in (20, 60, 120)]
            v20, v60 = moving(v, end, 20), moving(v, end, 60)
            close40 = p[end-40:end]
            if len(close40) != 40 or not all(number(x) for x in close40):
                raise ValueError('no_40_session_window')
            returns = [close40[i] / close40[i-1] - 1 for i in range(1, 40)]
            avg = mean(returns)
            std = math.sqrt(seqsum([(x-avg)**2 for x in returns]) / 38)
            vr = v20 / v60 if v60 else 1.0
            base = (r20-br[0])*.20 + (r60-br[1])*.50 + (r120-br[2])*.30 + min(.01, max(-.006, (vr-1)*.006)) - std*.10
            adj = -config.get('stockOverheatPenalty', 0) * max(0, close/m20-1)
            stocks.append(dict(symbol=symbol, groupId=data['groupOf'][symbol], score=base+adj,
                               baseScore=base, overheatAdjustment=adj,
                               eligible=close > m60 and m20 >= m20lag and r60 > .05 and r120 > -.05,
                               above20=close > m20, above60=close > m60, priorClose=close,
                               ma20=m20, ma60=m60, r20=r20, r60=r60, r120=r120, volumeRatio=vr, volatility=std))
        except (ValueError, ZeroDivisionError, TypeError):
            continue
    if not stocks:
        raise ValueError('no_observable_symbol')
    breadth20 = len([s for s in stocks if s['above20']]) / len(stocks)
    breadth60 = len([s for s in stocks if s['above60']]) / len(stocks)
    regime = 'riskOff'
    if breadth60 >= .62 and breadth20 >= .58 and bp[index] > bm[0] and bm[0] >= lag20:
        regime = 'strong'
    elif breadth60 >= .52 or (bp[index] > bm[2] and bm[1] >= lag60 and breadth60 >= .45):
        regime = 'riskOn'
    elif (breadth60 >= .42 and breadth20 >= .48) or (bp[index] > bm[1] and bm[0] >= lag20):
        regime = 'recovery'
    groups = []
    for gid in sorted(data['groupSeries']):
        p = data['groupSeries'][gid]
        r20, r60, r120 = [ret(p, index, h) for h in (20, 60, 120)]
        m20, ml, m60 = moving(p, end, 20), moving(p, end-5, 20), moving(p, end, 60)
        groups.append(dict(groupId=gid, score=(r20-br[0])*.20 + (r60-br[1])*.50 + (r120-br[2])*.30,
                           eligible=p[index] > m60 and m20 >= ml and r60 > .03 and r120 > -.03))
    groups.sort(key=lambda g: (-g['score'], g['groupId']))
    stocks.sort(key=lambda s: (-s['score'], s['symbol']))
    return dict(benchmark=bench, breadth20=breadth20, breadth60=breadth60, regime=regime, groupRanks=groups, stocks=stocks)


def label(data, index, symbol, h, last):
    if index+h > last:
        return dict(status='TAIL_OUTSIDE_WINDOW', endDate=None, value=None, zeroVolumeEndpointCount=None)
    a, b = data['qfqClose'][symbol][index], data['qfqClose'][symbol][index+h]
    if not number(a) or not number(b) or a <= 0 or b <= 0:
        return dict(status='PRICE_ENDPOINT_UNAVAILABLE', endDate=data['calendar'][index+h], value=None, zeroVolumeEndpointCount=None)
    zeros = int(data['volume'][symbol][index] == 0) + int(data['volume'][symbol][index+h] == 0)
    return dict(status='AVAILABLE', endDate=data['calendar'][index+h], value=b/a-1, zeroVolumeEndpointCount=zeros)


def daily_metric(stocks, h, tail):
    def available(ss):
        return [s for s in ss if s['labels'][str(h)]['status'] == 'AVAILABLE']
    all_valid = available(stocks)
    top, bottom = [s for s in stocks if s['cohort'] == 'top'], [s for s in stocks if s['cohort'] == 'bottom']
    tv, bv = available(top), available(bottom)
    vals = lambda ss: [s['labels'][str(h)]['value'] for s in ss]
    tm, bm, pm = mean(vals(tv)), mean(vals(bv)), mean(vals(all_valid))
    rank_ic = ic([s['score'] for s in all_valid], vals(all_valid))
    return dict(horizon=h, tail=tail, observableCount=len(stocks), labelAvailableCount=len(all_valid),
                labelMissingCount=0 if tail else len(stocks)-len(all_valid), topAssignedCount=len(top), topAvailableCount=len(tv),
                bottomAssignedCount=len(bottom), bottomAvailableCount=len(bv), spearmanIc=rank_ic['value'],
                icReason='TAIL_OUTSIDE_WINDOW' if tail else rank_ic['reason'], topMean=tm, bottomMean=bm, poolMean=pm,
                topMinusBottom=None if tm is None or bm is None else tm-bm,
                topMinusPool=None if tm is None or pm is None else tm-pm,
                zeroVolumeEndpointLabels=len([s for s in all_valid if s['labels'][str(h)]['zeroVolumeEndpointCount'] > 0]))


def day(data, index, last, config):
    row = dict(configId=config['id'], decisionDate=data['calendar'][index], sourceIndex=index)
    try:
        sig = signal(data, index, config)
    except ValueError as e:
        return dict(row, status='UNAVAILABLE', reason=str(e), observedUniverseCount=0,
                    unavailableSymbols=[dict(symbol=s, reason='WHOLE_SIGNAL_UNAVAILABLE') for s in data['symbols']],
                    breadth20=None, breadth60=None, regime=None, benchmark=None, groupRanks=[], stocks=[],
                    dailyMetrics=[daily_metric([], h, index+h > last) for h in HORIZONS])
    stocks = sig['stocks']
    n, k = len(stocks), max(1, len(stocks)//5)
    observed = {s['symbol'] for s in stocks}
    for position, s in enumerate(stocks):
        s.update(rank=position+1, cohort='top' if position < k else 'bottom' if position >= n-k else 'middle',
                 labels={str(h): label(data, index, s['symbol'], h, last) for h in HORIZONS})
    return dict(row, **sig, status='AVAILABLE', reason=None, observedUniverseCount=n,
                unavailableSymbols=[dict(symbol=s, reason='ORIGINAL_ENGINE_NOT_OBSERVABLE_INPUT_WINDOW') for s in data['symbols'] if s not in observed],
                dailyMetrics=[daily_metric(stocks, h, index+h > last) for h in HORIZONS])


def summarize(rows, h, year):
    scope = [r for r in rows if year is None or int(r['decisionDate'][:4]) == year]
    ds = [m for r in scope for m in r['dailyMetrics'] if m['horizon'] == h]
    keys = ('spearmanIc', 'topMean', 'bottomMean', 'poolMean', 'topMinusBottom', 'topMinusPool')
    stats = {}
    for key in keys:
        xs = [d[key] for d in ds if number(d[key])]
        stats[key] = dict(mean=mean(xs), median=statistics.median(xs) if xs else None,
                          positiveFraction=len([x for x in xs if x > 0])/len(xs) if xs else None,
                          validDates=len(xs), invalidDates=len(scope)-len(xs))
    nt = [m for m in ds if not m['tail']]
    den, num = sum(m['observableCount'] for m in nt), sum(m['labelAvailableCount'] for m in nt)
    return dict(horizon=h, decisionYear=year, partialYear=year in (2021, 2026), decisionDates=len(scope),
                signalAvailableDates=len([r for r in scope if r['status'] == 'AVAILABLE']), tailDates=sum(m['tail'] for m in ds),
                nonTailObservablePairs=den, availableNonTailPairs=num, labelCoverage=num/den if den else 0,
                meanSpearmanIc=stats['spearmanIc']['mean'], meanTopMinusPool=stats['topMinusPool']['mean'],
                statistics=stats, zeroVolumeEndpointLabels=sum(m['zeroVolumeEndpointLabels'] for m in ds))


def comparison(a, b):
    left, right = {s['symbol']: s for s in a['stocks']}, {s['symbol']: s for s in b['stocks']}
    common = sorted(left.keys() & right.keys())
    lt, rt = {s['symbol'] for s in a['stocks'] if s['cohort'] == 'top'}, {s['symbol'] for s in b['stocks'] if s['cohort'] == 'top'}
    return dict(decisionDate=a['decisionDate'], commonObservableCount=len(common),
                scoreRankCorrelation=ic([left[s]['score'] for s in common], [right[s]['score'] for s in common]),
                topOverlapCount=len(lt & rt), topUnionCount=len(lt | rt), topJaccard=len(lt & rt)/len(lt | rt) if lt | rt else None,
                rankChangedCount=len([s for s in common if left[s]['rank'] != right[s]['rank']]))


def governance(metrics, coverage, mode):
    if mode == 'minimal':
        return dict(status='MINIMAL_ENGINEERING_ONLY', economicQualification=False, reason='THREE_DATES_NOT_FULL_RESEARCH')
    subject = 'c4-overheat-only-stock-ablation'
    whole = [r for r in metrics if r['configId'] == subject and r['decisionYear'] is None]
    suff = all(c['signalDateCoverage'] >= .95 for c in coverage['configs']) and all(r['labelCoverage'] >= .95 for r in metrics if r['decisionYear'] is None)
    def sign(r, positive):
        xs = [r['meanSpearmanIc'], r['meanTopMinusPool']]
        return all(number(x) and (x > 0 if positive else x <= 0) for x in xs)
    counts = []
    for r in whole:
        ys = [x for x in metrics if x['configId'] == subject and x['horizon'] == r['horizon'] and x['decisionYear'] in (2022, 2023, 2024, 2025)]
        counts.append(dict(horizon=r['horizon'], positiveCompleteYears=sum(sign(x, True) for x in ys), nonpositiveCompleteYears=sum(sign(x, False) for x in ys)))
    status = 'INSUFFICIENT_EVIDENCE'
    if suff and len(whole) == 3 and all(sign(r, True) for r in whole) and all(c['positiveCompleteYears'] >= 3 for c in counts):
        status = 'CONTINUE_FORMAL_VALIDATION'
    elif suff and len(whole) == 3 and all(sign(r, False) for r in whole) and all(c['nonpositiveCompleteYears'] >= 3 for c in counts):
        status = 'STOP_ADDITIONAL_INVESTMENT_ON_THIS_SAMPLE'
    return dict(status=status, subject=subject, coverageSufficient=suff, completeYearCounts=counts, economicQualification=False,
                annualFivePercentTwentyPercentGateAssessed=False,
                reason='COVERAGE_BELOW_PREREGISTERED_THRESHOLD' if not suff else 'SIGN_OR_YEAR_STABILITY_RULE_NOT_MET' if status == 'INSUFFICIENT_EVIDENCE' else 'PREREGISTERED_DESCRIPTIVE_RULE_ONLY')


def verify(input_root, output):
    require(os.environ.get('FAMS_RESEARCH_SANDBOX') == 'offline-v1', 'sandbox_required')
    root, out = work(input_root), work(output)
    ti, to = tree(root), tree(out)
    require(set(ti) == {'spec.json', 'daily-input.json', 'accepted-sources/engine.ts', 'accepted-sources/common.ts'}, 'input_exact_set')
    require(ti['spec.json'] == SPEC_SHA, 'spec_changed')
    spec = load(root / 'spec.json')
    require(ti['daily-input.json'] == spec['primary']['sha256'] and (root/'daily-input.json').stat().st_size == spec['primary']['bytes'], 'primary_changed')
    for s in spec['acceptedSourceClosure']:
        require(ti['accepted-sources/'+s['name']] == s['sha256'], 'accepted_source_changed')
    manifest, terminal, owner = [load(out/f) for f in ('manifest.json', 'terminal.json', 'owner.json')]
    mode = manifest['mode']
    require(mode in ('minimal', 'full'), 'mode')
    expected_files = {'daily.jsonl.gz', 'comparison.jsonl.gz', 'metrics.json', 'coverage.json', 'config-diff.json', 'decision.json', 'limitations.json', 'runtime/backend/package.json', *RUNTIME.values()}
    require(set(to) == expected_files | {'manifest.json', 'terminal.json', 'owner.json'}, 'output_exact_set')
    equal(manifest, dict(stageId=STAGE, schemaVersion='leader.selection-diagnostic.result.v1', inputSpecSha256=SPEC_SHA, mode=mode, files={f: to[f] for f in expected_files}), 'manifest')
    equal(terminal, dict(stageId=STAGE, status='DIAGNOSTIC_COMPLETE', exitCode=0, mode=mode), 'terminal')
    equal(set(owner) == {'stageId', 'pid', 'attempt'}, True)
    require(owner['stageId'] == STAGE and type(owner['pid']) is int and owner['pid'] > 0 and owner['attempt'] == 'CODEX_C0_CONTINUATION', 'owner')
    for name, path in RUNTIME.items():
        require(to[path] == ti['accepted-sources/'+name], 'runtime_source_changed')
    require((out/'runtime/backend/package.json').read_bytes() == b'{"type":"module"}\n', 'runtime_scope')
    data = load(root/'daily-input.json')
    ids = [c['id'] for c in data['configs']]
    require(ids == ['r15-band6', 'c4-overheat-only-stock-ablation'], 'config_order')
    indices = [i for i, d in enumerate(data['calendar']) if spec['targetWindow']['start'] <= d <= spec['targetWindow']['end']]
    require(len(indices) == 1212 and len(data['symbols']) == 100, 'fixed_denominators')
    selected = indices if mode == 'full' else [data['calendar'].index(d) for d in spec['minimalDates']]
    last = indices[-1]
    compact = {k: [] for k in ids}
    regimes, scored, comparisons = {}, 0, []
    with gzip.open(out/'daily.jsonl.gz', 'rt') as daily, gzip.open(out/'comparison.jsonl.gz', 'rt') as cross:
        for ordinal, index in enumerate(selected):
            pair = []
            for config in data['configs']:
                expected = day(data, index, last, config)
                line = daily.readline()
                require(bool(line), 'missing_daily_row')
                equal(json.loads(line), expected, 'daily/'+expected['decisionDate']+'/'+config['id'])
                pair.append(expected)
                scored += len(expected['stocks'])
                key = expected['regime'] or 'UNAVAILABLE'
                regimes[key] = regimes.get(key, 0)+1
                compact[config['id']].append({k: expected[k] for k in ('configId', 'decisionDate', 'status', 'observedUniverseCount', 'unavailableSymbols', 'dailyMetrics')})
            comp = comparison(*pair)
            equal(json.loads(cross.readline()), comp, 'comparison/'+pair[0]['decisionDate'])
            comparisons.append(comp)
            if ordinal % 200 == 0:
                print(json.dumps(dict(independentVerifiedDates=ordinal+1, totalDates=len(selected))), flush=True)
        require(not daily.read(1) and not cross.read(1), 'extra_daily_rows')
    metrics = [dict(configId=cid, **summarize(compact[cid], h, year)) for cid in ids for h in HORIZONS for year in (None, 2021, 2022, 2023, 2024, 2025, 2026)]
    equal(load(out/'metrics.json'), dict(stageId=STAGE, mode=mode, unit='fraction', aggregation='EQUAL_AVAILABLE_DATES_OVERLAPPING_LABELS_NOT_INDEPENDENT', rows=metrics), 'metrics')
    covs = []
    for cid in ids:
        rs = compact[cid]
        available = sum(r['status'] == 'AVAILABLE' for r in rs)
        covs.append(dict(configId=cid, signalAvailableDates=available, signalUnavailableDates=[r['decisionDate'] for r in rs if r['status'] != 'AVAILABLE'], signalDateCoverage=available/len(selected), observableStockDatePairs=sum(r['observedUniverseCount'] for r in rs), missingStockDatePairs=sum(100-r['observedUniverseCount'] for r in rs), missingSymbolsByDate=[dict(decisionDate=r['decisionDate'], missing=r['unavailableSymbols']) for r in rs if r['unavailableSymbols']]))
    coverage = dict(stageId=STAGE, mode=mode, fullWindow=mode == 'full', motherCount=100, expectedTargetSessions=1212, processedDecisionSessions=len(selected), expectedMotherDatePairsPerConfig=100*len(selected), scoredRows=scored, regimeCounts=regimes, configs=covs,
                    sourceFlags=dict(profile=data['profile'], economicReady=data['economicReady'], historicalPIT=data['historicalPIT'], listingDerivedNotPIT=data['listingDerivedNotPIT'], derivationPolicyId=data['derivationPolicyId'], volumeUnit='INHERITED_UNKNOWN_NOT_INFERRED', listingDateProof='NOT_PROVEN_FROM_FIRST_PRICE'))
    equal(load(out/'coverage.json'), coverage, 'coverage')
    a, b = data['configs']
    differences = [dict(key=k, r15Present=k in a, c4Present=k in b, r15=a.get(k), c4=b.get(k)) for k in sorted(a.keys() | b.keys()) if a.get(k) != b.get(k) or (k in a) != (k in b)]
    equal(load(out/'config-diff.json'), dict(fullConfigs=data['configs'], fullConfigHashes=spec['originalConfigHashes'], projectedConfigHashes=spec['projectedConfigHashes'], differences=differences, notACompleteStrategyComparison=True), 'config_diff')
    decision = dict(stageId=STAGE, mode=mode, **governance(metrics, coverage, mode), realEconomicProducer=0, newEconomicActivated=0, oldEconomicConsumed=10, newDiagnosticOverallUnits=6 if mode == 'full' else 0)
    equal(load(out/'decision.json'), decision, 'decision')
    equal(load(out/'limitations.json'), dict(stageId=STAGE, retrospectiveFixedPool=True, historicalPit=False, outOfSample=False, fullMarket=False, realTotalReturn=False, portfolioNav=False, afterCostReturn=False, actualDrawdown=False, ordersCreated=0, networkRequests=0, productionAccess=False, overlappingLabels=True, zeroVolumeDoesNotProveTradeability=True, originalActionAdmissionUnchanged=True), 'limitations')
    # Useful report values derived independently, not promoted to portfolio returns.
    return dict(status='VERIFIED', stageId=STAGE, mode=mode, verifiedDates=len(selected), verifiedConfigDates=len(selected)*2, verifiedStockRows=scored,
                overallUnits=6 if mode == 'full' else 0, metricRows=len(metrics), decision=decision['status'],
                meanCrossArmRankCorrelation=mean([c['scoreRankCorrelation']['value'] for c in comparisons if c['scoreRankCorrelation']['value'] is not None]),
                meanTopJaccard=mean([c['topJaccard'] for c in comparisons if c['topJaccard'] is not None]),
                meanRankChangedCount=mean([c['rankChangedCount'] for c in comparisons]),
                manifestSha256=to['manifest.json'])


if __name__ == '__main__':
    p = argparse.ArgumentParser()
    p.add_argument('--input', required=True)
    p.add_argument('--out', required=True)
    args = p.parse_args()
    try:
        print(json.dumps(verify(args.input, args.out), sort_keys=True), flush=True)
    except Exception as e:
        print(json.dumps(dict(status='FAILED', reason=str(e))), flush=True)
        raise SystemExit(1)
