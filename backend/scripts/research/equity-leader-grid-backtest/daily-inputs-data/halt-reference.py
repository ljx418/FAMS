"""CG01 source-bound halt reference inputs; no execution, network or economics."""
import argparse
import copy
import hashlib
import importlib.util
import json
import math
import os
import sys
from decimal import Decimal
from pathlib import Path

PLAN_SHA = 'e4647c480748b7b43f46873c7575b2b4ccf2920d150dd361c049e0b263d9e332'
PROFILE = 'FIXED100_FIVE_YEAR_HALT_REFERENCE_DERIVED_DIAGNOSTIC_V1'
POLICY = 'observed_provider_halt_blank_volume_to_zero.v1'
BASE_SIGNAL = 'backend/data/research/equity-leader-grid-backtest/accepted/LEADER-SIGNAL-MINIMAL-20261114/CODEX_AUDIT/7af98cce3de881ecbe6461564d5f01ef9dccb673e6327fcf76a3ce275f8371d6/canonical-signal-input.json'
BASE_LISTING = BASE_SIGNAL.replace('canonical-signal-input.json', 'canonical-listing-evidence.json')


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def digest(b):
    return hashlib.sha256(b).hexdigest()


def read_json(p):
    return json.loads(p.read_bytes())


def canonical(x):
    return json.dumps(x, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def save(root, name, obj):
    b = (canonical(obj) + '\n').encode()
    with (root / name).open('xb') as f:
        f.write(b)
    return digest(b)


def work_path(value):
    p = Path(os.path.abspath(value))
    require(p != Path('/work') and Path('/work') in p.parents, 'path_outside_work')
    for parent in [p, *p.parents]:
        require(not parent.is_symlink(), 'symlink_path_refused')
    return p


def positive(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) and x > 0


def normalize(row):
    """Only the predeclared empty-volume, flat reference quote on an observed halt."""
    require(row.get('tradestatus') == '0', 'halt_status_required')
    require(row.get('volume') == '', 'original_blank_volume_required')
    values = [Decimal(row[k]) for k in ['open', 'high', 'low', 'close', 'preclose']]
    require(all(v.is_finite() and v > 0 for v in values), 'positive_reference_required')
    require(all(v == values[0] for v in values), 'flat_halt_reference_required')
    result = {k: float(Decimal(row[k])) for k in ['open', 'high', 'low', 'close']}
    require(all(positive(v) for v in result.values()), 'finite_reference_required')
    return {**result, 'volume': 0, 'date': row['date']}


def rebuild_groups(facts, listing):
    dates = facts['calendar']
    groups = sorted(set(facts['groupOf'].values()))
    result = {}
    for g in groups:
        members = sorted(s for s in facts['symbols'] if facts['groupOf'][s] == g)
        chain = [100.0]
        for i in range(1, len(dates)):
            returns = []
            for symbol in members:
                info = listing[symbol]
                require(bool(info.get('listingDate')), 'listing_evidence_missing')
                if dates[i - 1] < info['listingDate']:
                    continue
                if info.get('delistingDate') and dates[i - 1] > info['delistingDate']:
                    continue
                a, b = facts['qfqClose'][symbol][i - 1:i + 1]
                require(positive(a) and positive(b), 'uncovered_group_fact:' + symbol + ':' + dates[i])
                returns.append(b / a - 1)
            require(bool(returns), 'group_without_contributors:' + g + ':' + dates[i])
            chain.append(chain[-1] * (1 + sum(returns) / len(returns)))
        result[g] = chain
    return result


def prepare(input_root, out, plan):
    baseline = input_root / 'baseline'
    require(digest((baseline / 'manifest.json').read_bytes()) == plan['baselineManifest']['sha256'], 'baseline_manifest_changed')
    for f in plan['baselineFiles']:
        b = (baseline / 'repo' / f['path']).read_bytes()
        require(len(b) == f['bytes'] and digest(b) == f['sha256'], 'baseline_file_changed:' + f['path'])
    units_raw = (input_root / 'original-units-manifest.json').read_bytes()
    require(digest(units_raw) == plan['originalUnitsManifest']['sha256'], 'unit_manifest_changed')
    units = {}
    for f in json.loads(units_raw)['units']:
        b = (input_root / 'units' / f['name']).read_bytes()
        require(digest(b) == f['sha256'], 'original_unit_changed')
        units[f['name']] = json.loads(b)
    codec = Path('/repo') / plan['codec']['repoPath']
    require(digest(codec.read_bytes()) == plan['codec']['sha256'], 'codec_changed')
    spec = importlib.util.spec_from_file_location('cg01_accepted_wire', codec)
    wire = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = wire
    spec.loader.exec_module(wire)
    targets = {(x['symbol'], x['date']) for x in plan['fixedTargets']}
    require(len(targets) == 101, 'target_set_changed')
    overlay, seen = [], set()
    for f in plan['originalResponses']:
        b = (input_root / 'responses' / f['name']).read_bytes()
        require(len(b) == f['bytes'] and digest(b) == f['sha256'], 'wire_response_changed')
        frame = wire.decode_response(b, plan['acceptedDecoderProfile'])
        a = frame.body.split(wire.MESSAGE_SPLIT)
        require(a[0] == '0' and a[2] == 'query_history_k_data_plus', 'response_method_changed')
        fields = [x.strip() for x in a[8].split(',')]
        require(len(fields) == len(set(fields)), 'duplicate_fields')
        basis, symbol = f['unitName'].removesuffix('.json').split('-', 1)
        require(a[12] == {'qfq': '2', 'raw': '3'}[basis], 'basis_changed')
        unit = units[f['unitName']]
        require(any(p['responseSha256'] == f['sha256'] for p in unit['pages']), 'unit_wire_binding_changed')
        for row_index, values in enumerate(json.loads(a[6])['record']):
            require(len(values) == len(fields), 'row_width_changed')
            row = dict(zip(fields, values))
            if (symbol, row['date']) not in targets:
                continue
            require(row['code'].split('.')[-1] == symbol, 'source_symbol_changed')
            key = (basis, symbol, row['date'])
            require(key not in seen, 'duplicate_source_row')
            seen.add(key)
            payload = normalize(row)
            record = {
                'schemaVersion': 'fams.elg-risk-frontier.er0.v1', 'axis': basis + '_daily_bars',
                'symbol': symbol, 'sessionDate': row['date'], 'adjustType': basis,
                'payload': payload, 'valueKind': 'DERIVED', 'grade': 'MODEL_SOURCE_BOUND',
                'sourcePath': 'cg01/original-responses/' + f['name'], 'sourceSha256': f['sha256'],
                'observationTime': unit['observedAt'], 'executionAllowed': False,
                'priceReferenceOnly': True, 'volumeUnit': 'UNKNOWN', 'derivationPolicyId': POLICY,
                'fieldProvenance': {'prices': 'OBSERVED_PROVIDER_HALT_REFERENCE', 'volume': 'DERIVED_ZERO'},
                'derivation': {'tradeStatus': row['tradestatus'], 'originalVolume': row['volume'],
                               'rawResponseSha256': f['sha256'], 'rowIndex': row_index,
                               'originalFields': fields, 'originalValues': values,
                               'checksumAssurance': frame.checksum_assurance},
            }
            record['unitId'] = digest(canonical(record).encode())
            overlay.append(record)
        print(canonical({'wireFilesVerified': len({x['sourcePath'] for x in overlay}), 'overlayRows': len(overlay)}), flush=True)
    require(seen == {(b, s, d) for s, d in targets for b in ['qfq', 'raw']}, 'source_row_set_incomplete')
    overlay.sort(key=lambda x: (x['axis'], x['symbol'], x['sessionDate']))
    original = read_json(baseline / 'repo' / BASE_SIGNAL)
    listing = read_json(baseline / 'repo' / BASE_LISTING)
    facts = copy.deepcopy(original)
    indexes = {d: i for i, d in enumerate(facts['calendar'])}
    for symbol, date in targets:
        i = indexes[date]
        require(original['qfqClose'][symbol][i] is None and original['rawClose'][symbol][i] is None
                and original['volume'][symbol][i] is None, 'would_overwrite_observed_value')
    for row in overlay:
        s, i = row['symbol'], indexes[row['sessionDate']]
        facts['qfqClose' if row['adjustType'] == 'qfq' else 'rawClose'][s][i] = row['payload']['close']
        facts['volume'][s][i] = 0
    rebuilt = rebuild_groups(facts, listing)
    compared = 0
    for group, values in original['groupSeries'].items():
        for i, v in enumerate(values):
            if v is not None:
                require(rebuilt[group][i] == v, 'old_group_prefix_changed:' + group + ':' + facts['calendar'][i])
                compared += 1
    facts['groupSeries'] = rebuilt
    facts['profile'] = PROFILE
    facts['upstreamDiagnosticSelection'] = {k: facts.pop(k) for k in ['startIndex', 'endIndex', 'observability'] if k in facts}
    facts['startIndex'] = indexes[plan['targetWindow']['start']]
    facts['endIndex'] = indexes[plan['targetWindow']['end']] - 1
    facts['derivationPolicyId'] = POLICY
    facts['economicReady'] = False
    facts['historicalPIT'] = False
    overlay_bytes = ''.join(canonical(row) + '\n' for row in overlay).encode()
    with (out / 'halt-reference-overlay.jsonl').open('xb') as f:
        f.write(overlay_bytes)
    hashes = {'halt-reference-overlay.jsonl': digest(overlay_bytes)}
    hashes['derived-signal-input.json'] = save(out, 'derived-signal-input.json', facts)
    report = {'profile': PROFILE, 'policy': POLICY, 'overlayRows': len(overlay), 'haltSymbolDates': len(targets),
              'oldNonNullGroupNodesComparedExactly': compared, 'origin': facts['calendar'][0],
              'groupCount': len(rebuilt), 'motherCount': len(facts['symbols']), 'economicReady': False,
              'fullMarketReady': False, 'inputCoverageNotYetAccepted': True,
              'volume': 'DERIVED_ZERO_WITH_ORIGINAL_EMPTY_VALUE_RETAINED',
              'price': 'ORIGINAL_PROVIDER_REFERENCE_NOT_EXECUTABLE', 'network': 0, 'economicProducer': 0,
              'sourceInputManifestSha256': PLAN_SHA}
    hashes['derivation-report.json'] = save(out, 'derivation-report.json', report)
    save(out, 'derivation-manifest.json', {'stageId': 'LEADER-DAILY-INPUTS-GOAL1-20261116', 'contractGap': 'CG01',
                                        'inputsSha256': PLAN_SHA, 'outputs': hashes, 'counts': report})
    return report


def main():
    require(os.environ.get('FAMS_RESEARCH_SANDBOX') == 'offline-v1', 'offline_sandbox_required')
    parser = argparse.ArgumentParser()
    parser.add_argument('--input', required=True)
    parser.add_argument('--out', required=True)
    args = parser.parse_args()
    source, out = work_path(args.input), work_path(args.out)
    raw = (source / 'manifest.json').read_bytes()
    require(digest(raw) == PLAN_SHA, 'cg01_input_manifest_changed')
    out.mkdir()  # Exclusive: never clean up another invocation's root.
    try:
        result = prepare(source, out, json.loads(raw))
        save(out, 'terminal.json', {'status': 'CANDIDATE_CREATED_NOT_ACCEPTED', 'exitCode': 0})
        print(canonical(result))
    except Exception as error:
        save(out, 'terminal.json', {'status': 'FAILED', 'exitCode': 1, 'reason': str(error)})
        raise


if __name__ == '__main__':
    main()
