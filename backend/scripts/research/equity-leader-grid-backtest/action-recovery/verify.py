"""Independent raw-wire oracle. Never imports the recovery producer."""
import argparse
import collections
import datetime
import decimal
import fractions
import hashlib
import importlib.util
import json
import os
import pathlib
import re
import sys
sys.dont_write_bytecode = True

STAGE = 'LEADER-ACTION-RECOVERY-20261116'
VERSION = 'leader.action-fields.v2'
SPEC_SHA = 'b34d200cd7c8e0f8faaec511f1290b040f769cfd128744117d44ef5d6474a3db'
DATA_FILES = ['actions.jsonl', 'query-coverage.jsonl', 'field-gaps.jsonl', 'admission.json', 'recovery-report.json']


def cj(x):
    return json.dumps(x, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)


def sha(b):
    return hashlib.sha256(b).hexdigest()


def jp(p):
    return json.loads(p.read_bytes())


def work(value):
    p = pathlib.Path(os.path.abspath(value))
    if p == pathlib.Path('/work') or pathlib.Path('/work') not in p.parents:
        raise ValueError('path_outside_work')
    if any(x.is_symlink() for x in [p, *p.parents]):
        raise ValueError('symlink_ancestor')
    return p


def inside(root, rel):
    name = pathlib.PurePosixPath(rel)
    assert not name.is_absolute() and '..' not in name.parts, 'unsafe_relative_input'
    return root / name


def source_context(root):
    work(str(root))
    assert not any(p.is_symlink() for p in root.rglob('*')), 'input_descendant_symlink'
    assert {p.name for p in root.iterdir()} == {'spec.json', 'package', 'mother-calendar.json', 'semantics-policy.json', 'document-evidence'}, 'input_exact_set'
    raw = (root / 'spec.json').read_bytes()
    assert sha(raw) == SPEC_SHA, 'fixed_input_spec_mismatch'
    spec = json.loads(raw)
    base = root / spec['priorPackage']['relativePath']
    mraw = (base / 'manifest.json').read_bytes()
    assert sha(mraw) == spec['priorPackage']['manifestSha256'], 'prior_seal_mismatch'
    members = json.loads(mraw)['files']
    payload = base / 'payload'
    assert len(members) == len({m['path'] for m in members}) == 1559
    assert {m['path'] for m in members} == {str(f.relative_to(payload)) for f in payload.rglob('*') if f.is_file()}, 'prior_exact_set'
    for m in members:
        b = inside(payload, m['path']).read_bytes()
        assert len(b) == m['bytes'] and sha(b) == m['sha256'], 'prior_file_changed:' + m['path']
    b = inside(root, spec['motherCalendar']['relativePath']).read_bytes()
    assert sha(b) == spec['motherCalendar']['sha256'] and len(b) == spec['motherCalendar']['bytes']
    facts = json.loads(b)
    assert len(set(facts['symbols'])) == len(facts['symbols']) == 100
    assert facts['calendar'] == sorted(set(facts['calendar']))
    assert spec['targetWindow']['start'] in facts['calendar'] and spec['targetWindow']['end'] in facts['calendar']
    b = inside(root, spec['semantics']['relativePath']).read_bytes()
    assert sha(b) == spec['semantics']['sha256'], 'semantics_changed'
    sem = json.loads(b)
    assert sem['activeDerivedZeroRules'] == [] and sem['reserveBlankPolicy'] == 'UNKNOWN_NOT_ZERO'
    assert not sem['cashSummarySuppliesMissingShareRatios'] and not sem['rightsMayBeInferredFromDividendQuery']
    assert sem['availableAtMayBeInferredFromProviderPlanDates'] is False
    for item in sem['documentationEvidence']:
        b = inside(root / 'document-evidence', item['name']).read_bytes()
        assert sha(b) == item['sha256'] and len(b) == item['bytes']
    codec = pathlib.Path('/repo') / spec['codec']['repoPath']
    assert sha(codec.read_bytes()) == spec['codec']['sha256'], 'codec_changed'
    module_spec = importlib.util.spec_from_file_location('action_recovery_original_frame_codec', codec)
    module = importlib.util.module_from_spec(module_spec)
    sys.modules[module_spec.name] = module
    module_spec.loader.exec_module(module)
    return spec, payload, sorted(facts['symbols']), module


def finite_text(value):
    """Exact base-10 text from a fraction; no Decimal addition/context is reused."""
    if value == 0:
        return '0'
    den = value.denominator
    twos = fives = 0
    while den % 2 == 0:
        twos += 1; den //= 2
    while den % 5 == 0:
        fives += 1; den //= 5
    assert den == 1
    scale = max(twos, fives)
    integer = value.numerator * (10 ** scale // value.denominator)
    if scale == 0:
        return str(integer)
    text = str(integer).zfill(scale + 1)
    return (text[:-scale] + '.' + text[-scale:]).rstrip('0').rstrip('.')


def expected_field(values, source_name, field_type):
    raw = values.get(source_name)
    out = {'raw': raw, 'sourceFields': [source_name], 'value': None, 'kind': 'UNKNOWN', 'reason': None}
    if raw is None or raw == '':
        out['reason'] = 'SOURCE_DATE_EMPTY_OR_ABSENT' if field_type == 'date' else 'SOURCE_NUMBER_EMPTY_OR_ABSENT'
        return out
    if field_type == 'date':
        try:
            assert isinstance(raw, str) and re.fullmatch('[0-9]{4}-[0-9]{2}-[0-9]{2}', raw)
            value = datetime.date.fromisoformat(raw).isoformat()
        except (AssertionError, TypeError, ValueError):
            out.update(kind='INVALID', reason='INVALID_ISO_DATE'); return out
    else:
        try:
            assert isinstance(raw, str) and re.fullmatch(r'[-+]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)', raw.strip())
            d = decimal.Decimal(raw.strip())
            assert d.is_finite() and d >= 0
            value = finite_text(fractions.Fraction(d))
        except (AssertionError, TypeError, ValueError, decimal.InvalidOperation):
            out.update(kind='INVALID', reason='INVALID_NONNEGATIVE_DECIMAL'); return out
    out.update(value=value, kind='OBSERVED_PROVIDER_FIELD')
    return out


def expected_event(fields, values, unit, unit_rel, unit_hash, page, index, spec):
    assert len(fields) == len(set(fields)) == len(values) == 14 and all(isinstance(v, str) for v in values)
    raw = dict(zip(fields, values))
    mapping = [('preNoticeDate', 'dividPreNoticeDate'), ('agmPublicationDate', 'dividAgmPumDate'),
               ('planAnnouncementDate', 'dividPlanAnnounceDate'), ('providerPlanDate', 'dividPlanDate'),
               ('exDate', 'dividOperateDate'), ('payDate', 'dividPayDate'), ('shareListingDate', 'dividStockMarketDate')]
    out = {k: expected_field(raw, source, 'date') for k, source in mapping}
    for key, source in [('grossCash', 'dividCashPsBeforeTax'), ('bonusRatio', 'dividStocksPs'), ('reserveRatio', 'dividReserveToStockPs')]:
        out[key] = expected_field(raw, source, 'number')
    actual, legacy = raw.get('dividRegistDate'), raw.get('dividRegDate')
    if actual not in (None, '') and legacy not in (None, '') and actual != legacy:
        out['recordDate'] = {'raw': [actual, legacy], 'sourceFields': ['dividRegistDate', 'dividRegDate'], 'value': None, 'kind': 'INVALID', 'reason': 'RECORD_DATE_ALIAS_CONFLICT'}
    else:
        chosen = 'dividRegistDate' if actual not in (None, '') or legacy in (None, '') else 'dividRegDate'
        out['recordDate'] = expected_field(raw, chosen, 'date')
    for key, source, kind in [('afterTaxCashSourceOnly', 'dividCashPsAfterTax', 'SOURCE_ONLY_NOT_ACTUAL_TAX'),
                               ('planSummary', 'dividCashStock', 'SOURCE_TEXT_ONLY_NOT_ZERO_OR_COVERAGE_PROOF')]:
        out[key] = {'raw': raw.get(source), 'sourceFields': [source], 'value': raw.get(source), 'kind': kind, 'reason': None}
    required = ['recordDate', 'exDate', 'grossCash', 'bonusRatio', 'reserveRatio']
    cash = out['grossCash']['value']
    if cash is not None and fractions.Fraction(cash) > 0:
        required.append('payDate')
    elif cash == '0' and out['payDate']['kind'] == 'UNKNOWN':
        out['payDate'].update(kind='NOT_REQUIRED', reason='EXPLICIT_ZERO_GROSS_CASH')
    bonus, reserve = out['bonusRatio']['value'], out['reserveRatio']['value']
    source_names = ['dividStocksPs', 'dividReserveToStockPs']
    if bonus is None or reserve is None:
        share = {'value': None, 'kind': 'UNKNOWN', 'sourceFields': source_names}
    else:
        qty = fractions.Fraction(bonus) + fractions.Fraction(reserve)
        share = {'value': finite_text(qty), 'kind': 'DERIVED_EXACT_SUM', 'sourceFields': source_names}
        if qty > 0:
            required.append('shareListingDate')
        elif out['shareListingDate']['kind'] == 'UNKNOWN':
            out['shareListingDate'].update(kind='NOT_REQUIRED', reason='TWO_EXPLICIT_ZERO_SHARE_COMPONENTS')
    gaps = [{'field': k, 'reason': out[k]['reason'] or 'REQUIRED_FIELD_NOT_PROVEN'} for k in sorted(required) if out[k]['kind'] != 'OBSERVED_PROVIDER_FIELD']
    gaps.extend({'field': k, 'reason': v['reason']} for k, v in out.items() if k not in required and v['kind'] == 'INVALID')
    rec, ex, pay, listing = (out[k]['value'] for k in ('recordDate', 'exDate', 'payDate', 'shareListingDate'))
    if rec and ex and rec > ex:
        gaps.append({'field': 'recordDate', 'reason': 'RECORD_AFTER_EX'})
    if cash is not None and fractions.Fraction(cash) > 0 and pay and ex and pay < ex:
        gaps.append({'field': 'payDate', 'reason': 'PAY_BEFORE_EX'})
    if share['value'] is not None and fractions.Fraction(share['value']) > 0 and listing and ex and listing < ex:
        gaps.append({'field': 'shareListingDate', 'reason': 'LISTING_BEFORE_EX'})
    gaps.sort(key=lambda x: (x['field'], x['reason']))
    symbol, year = unit['logicalId'].removeprefix('div-').split('-')
    scope = 'UNKNOWN_DATE' if ex is None else ('TARGET' if spec['targetWindow']['start'] <= ex <= spec['targetWindow']['end'] else 'PRE_TARGET_CONTEXT' if ex < spec['targetWindow']['start'] else 'POST_TARGET')
    return {'schemaVersion': VERSION, 'sourceRowId': sha(cj({'responseSha256': page['responseSha256'], 'rowIndex': index}).encode()),
            'symbol': symbol, 'reportYear': int(year), 'scope': scope, 'fields': out, 'shareRatio': share,
            'lifecycleFieldsReady': len(gaps) == 0, 'lifecycleGaps': gaps,
            'availableAt': {'value': None, 'kind': 'UNKNOWN', 'reason': 'SOURCE_DATES_NOT_PROVEN_AS_PIT_AVAILABILITY'},
            'economicReady': False,
            'remainingEconomicQualification': ['EVENT_SET_AND_RIGHTS_COVERAGE_UNPROVEN', 'INFORMATION_TIMING_NOT_BOUND', 'EXECUTION_ALLOCATION_TAX_BINDINGS_NOT_ADMITTED'],
            'source': {'unit': unit_rel, 'unitSha256': unit_hash, 'response': page['relayReport']['responsePath'],
                       'responseSha256': page['responseSha256'], 'rowIndex': index, 'method': 'query_dividend_data',
                       'code': raw['code'], 'yearType': 'report', 'observationTime': unit['observedAt'],
                       'originalFields': fields, 'originalValues': values, 'qualification': spec['sourceAssurance']}}


def decode_unit(payload, unit_file, codec):
    unit_rel = str(unit_file.relative_to(payload / 'inputs/units'))
    b = unit_file.read_bytes(); u = json.loads(b)
    match = re.fullmatch(r'div-([0-9]{6})-([0-9]{4})', u['logicalId'])
    assert match and len(u['pages']) == 1, 'unit_identity_or_paging'
    symbol, year = match.groups(); page = u['pages'][0]; relay = page['relayReport']
    response = inside(payload / 'inputs', relay['responsePath']).read_bytes()
    assert sha(response) == page['responseSha256'] and len(response) == page['responseBytes']
    frame = codec.decode_response(response, 'FULL_POOL_DIAGNOSTIC_V1_4')
    parts = frame.body.split(codec.MESSAGE_SPLIT)
    assert len(parts) == 11 and parts[0] == '0' and parts[2] == page['method'] == 'query_dividend_data'
    assert parts[7] == ('sh.' if symbol.startswith('6') else 'sz.') + symbol and parts[8] == year and parts[9] == 'report'
    assert parts[4] == '1' and page['page'] == 1 and relay['terminal'] is True
    fields = [x.strip() for x in parts[10].split(',')]
    assert len(fields) == len(set(fields)) == 14
    if parts[6] == '':
        assert u['status'] == page['outcome'] == 'VERIFIED_EMPTY' and relay['rowCount'] == 0
        rows = []
    else:
        rows = json.loads(parts[6])['record']
        assert rows and u['status'] == page['outcome'] == 'SUCCESS' and len(rows) == relay['rowCount']
    for row in rows:
        assert len(row) == 14 and all(isinstance(x, str) for x in row) and row[fields.index('code')] == parts[7]
    return unit_rel, sha(b), u, page, fields, rows


def expected_bundle(root):
    spec, payload, symbols, codec = source_context(root)
    events, queries, observed = [], [], set()
    for f in sorted((payload / 'inputs/units').rglob('*.json')):
        rel, h, unit, page, fields, rows = decode_unit(payload, f, codec)
        assert unit['logicalId'] not in observed, 'duplicate_query'
        observed.add(unit['logicalId'])
        for i, values in enumerate(rows):
            events.append(expected_event(fields, values, unit, rel, h, page, i, spec))
        symbol, year = unit['logicalId'].removeprefix('div-').split('-')
        queries.append({'schemaVersion': VERSION, 'queryId': unit['logicalId'], 'symbol': symbol, 'reportYear': int(year),
            'query': {'method': 'query_dividend_data', 'code': ('sh.' if symbol.startswith('6') else 'sz.') + symbol, 'year': int(year), 'yearType': 'report'},
            'scope': 'PRIOR_REPORT_CONTEXT' if int(year) == 2020 else 'TARGET_REPORT_YEAR',
            'status': 'VERIFIED_EMPTY_QUERY_ONLY' if not rows else 'RETURNED_SOURCE_ROWS', 'rowCount': len(rows),
            'unit': rel, 'unitSha256': h, 'response': page['relayReport']['responsePath'], 'responseSha256': page['responseSha256'],
            'fullCorporateActionCoverage': 'UNKNOWN', 'rightsOtherCoverage': 'UNKNOWN', 'emptyQueryImpliesNoAllActions': False})
    assert observed == {f'div-{symbol}-{year}' for symbol in symbols for year in range(2020, 2027)}, 'full_query_matrix'
    assert len(events) == len({e['sourceRowId'] for e in events}) == 799
    events.sort(key=lambda e: (e['source']['unit'], e['source']['rowIndex'])); queries.sort(key=lambda q: q['queryId'])
    gaps = []
    for e in events:
        for g in e['lifecycleGaps']:
            gaps.append({'sourceRowId': e['sourceRowId'], 'symbol': e['symbol'], 'reportYear': e['reportYear'], 'scope': e['scope'],
                         'exDate': e['fields']['exDate']['value'], **g, 'unit': e['source']['unit'],
                         'responseSha256': e['source']['responseSha256'], 'rowIndex': e['source']['rowIndex']})
    gaps.sort(key=lambda g: (g['sourceRowId'], g['field'], g['reason']))
    target = [e for e in events if e['scope'] == 'TARGET']
    fields = dict(sorted(collections.Counter(g['field'] for g in gaps if g['scope'] == 'TARGET').items()))
    assert len(target) == 609
    report = {'schemaVersion': VERSION, 'sourceRows': len(events), 'targetRows': len(target), 'queries': len(queries),
              'verifiedEmptyQueries': sum(q['status'] == 'VERIFIED_EMPTY_QUERY_ONLY' for q in queries),
              'targetReportYearQueries': sum(q['scope'] == 'TARGET_REPORT_YEAR' for q in queries),
              'contextReportYearQueries': sum(q['scope'] == 'PRIOR_REPORT_CONTEXT' for q in queries),
              'targetRecordDatesRecovered': sum(e['fields']['recordDate']['kind'] == 'OBSERVED_PROVIDER_FIELD' for e in target),
              'targetBothShareComponentsExplicit': sum(e['shareRatio']['kind'] == 'DERIVED_EXACT_SUM' for e in target),
              'targetReserveUnknown': sum(e['fields']['reserveRatio']['kind'] == 'UNKNOWN' for e in target),
              'targetLifecycleFieldsReady': sum(e['lifecycleFieldsReady'] for e in target), 'targetGapCountsByField': fields,
              'allLifecycleFieldGaps': len(gaps), 'sourceScopes': dict(sorted(collections.Counter(e['scope'] for e in events).items())),
              'oldAcceptedBytesChanged': False, 'marketRequests': 0, 'realEconomicProducer': 0}
    blockers = [f'TARGET_SOURCE_FIELD_UNPROVEN:{k}:{v}' for k, v in fields.items()]
    cells = [{'symbol': q['symbol'], 'reportYear': q['reportYear'], 'queryId': q['queryId'], 'required': 'rights_and_other_event_completeness', 'status': 'UNKNOWN'} for q in queries if q['scope'] == 'TARGET_REPORT_YEAR']
    if cells:
        blockers.append('RIGHTS_AND_OTHER_EVENT_COVERAGE_UNPROVEN:' + str(len(cells)))
    blockers += ['POINT_IN_TIME_INFORMATION_BINDING_UNPROVEN', 'EX_REFERENCE_AND_ALLOCATION_BINDING_UNPROVEN']
    admission = {'schemaVersion': VERSION, 'stageId': STAGE,
        'status': 'ACTION_FIELDS_RECOVERED_ECONOMIC_BLOCKED' if blockers else 'ACTION_FIELDS_COMPLETE_ADDITIONAL_BINDINGS_REQUIRED',
        'lifecycleSourceFieldRecoveryComplete': True, 'allActionsEconomicReady': not blockers,
        'strict': {'ready': not (blockers + ['SOURCE_SHARE_TAX_AND_DATED_RULES_UNPROVEN']), 'blockers': blockers + ['SOURCE_SHARE_TAX_AND_DATED_RULES_UNPROVEN']},
        'modelledDiagnostic': {'ready': not blockers, 'blockers': blockers, 'actualShareTax': None},
        'rightsCoverageMissingCells': cells, 'emptyQueryMayProveNoAllActions': False, 'activeDerivedZeroRules': [],
        'sourceScope': spec['sourceAssurance'], 'fullMarketReady': False, 'performanceStatus': 'PERFORMANCE_UNDETERMINED',
        'oldEconomicConsumed': 10, 'newEconomicActivated': 0, 'realEconomicProducer': 0, 'marketRequests': 0}
    return events, queries, gaps, admission, report


def verify_candidate(input_root, candidate):
    work(str(candidate))
    assert not any(p.is_symlink() for p in candidate.rglob('*')), 'candidate_descendant_symlink'
    required_files = set(DATA_FILES + ['owner.json', 'manifest.json', 'terminal.json'])
    assert {p.name for p in candidate.iterdir()} == required_files, 'candidate_exact_set'
    manifest = jp(candidate / 'manifest.json'); terminal = jp(candidate / 'terminal.json')
    assert manifest['stageId'] == STAGE and manifest['schemaVersion'] == VERSION and manifest['inputSpecSha256'] == SPEC_SHA
    assert set(manifest['files']) == set(DATA_FILES)
    assert terminal == {'stageId': STAGE, 'status': 'RECOVERED_WITH_EXPLICIT_ECONOMIC_GAPS', 'exitCode': 0}
    expected = expected_bundle(input_root)
    for name, value in zip(DATA_FILES, expected):
        b = (candidate / name).read_bytes()
        assert sha(b) == manifest['files'][name], 'candidate_hash_mismatch:' + name
        actual = [json.loads(line) for line in b.decode().splitlines()] if name.endswith('.jsonl') else json.loads(b)
        assert cj(actual) == cj(value), 'raw_oracle_mismatch:' + name
    return expected[4]


def main():
    assert os.environ.get('FAMS_RESEARCH_SANDBOX') == 'offline-v1', 'offline_sandbox_required'
    parser = argparse.ArgumentParser(); parser.add_argument('--input', required=True); parser.add_argument('--out', required=True)
    args = parser.parse_args(); candidate = work(args.input); out = work(args.out)
    provenance = jp(candidate / 'owner.json')
    assert provenance['stageId'] == STAGE, 'candidate_owner_stage'
    source = work(provenance['sourceInputRoot'])
    assert out != candidate and out != source and candidate not in out.parents and source not in out.parents and out not in candidate.parents and out not in source.parents, 'input_output_overlap'
    # This administrative locator is never trusted as authority: source_context pins every source byte.
    out.mkdir(); (out / 'owner.json').write_text(cj({'stageId': STAGE, 'pid': os.getpid()}) + '\n')
    try:
        report = verify_candidate(source, candidate)
        result = {'stageId': STAGE, 'status': 'RAW_ORACLE_VERIFIED_WITH_ECONOMIC_GAPS', 'recomputed': report,
                  'sourceNormalizationImported': False, 'rawWireQueriesRecomputed': 700,
                  'realEconomicProducer': 0, 'marketRequests': 0}
        (out / 'verification.json').write_text(cj(result) + '\n')
        (out / 'terminal.json').write_text(cj({'stageId': STAGE, 'status': 'VERIFIED', 'exitCode': 0}) + '\n')
        print(cj(result), flush=True)
    except Exception as error:
        (out / 'terminal.json').write_text(cj({'stageId': STAGE, 'status': 'FAILED', 'exitCode': 1, 'reason': str(error)}) + '\n')
        raise


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(str(error), file=sys.stderr); sys.exit(1)
