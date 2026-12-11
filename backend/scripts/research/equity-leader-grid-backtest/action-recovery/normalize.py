"""Versioned source-field recovery only. No trading or economic engine imports."""
import argparse
import collections
import datetime
import decimal
import hashlib
import json
import os
import pathlib
import re
import sys

STAGE = 'LEADER-ACTION-RECOVERY-20261116'
VERSION = 'leader.action-fields.v2'
SPEC_SHA = 'b34d200cd7c8e0f8faaec511f1290b040f769cfd128744117d44ef5d6474a3db'
DATES = {'preNoticeDate': 'dividPreNoticeDate', 'agmPublicationDate': 'dividAgmPumDate',
         'planAnnouncementDate': 'dividPlanAnnounceDate', 'providerPlanDate': 'dividPlanDate',
         'exDate': 'dividOperateDate', 'payDate': 'dividPayDate', 'shareListingDate': 'dividStockMarketDate'}
NUMBERS = {'grossCash': 'dividCashPsBeforeTax', 'bonusRatio': 'dividStocksPs', 'reserveRatio': 'dividReserveToStockPs'}
FILES = ['actions.jsonl', 'query-coverage.jsonl', 'field-gaps.jsonl', 'admission.json', 'recovery-report.json']


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def load(p):
    return json.loads(p.read_bytes())


def path_in_work(value):
    p = pathlib.Path(os.path.abspath(value))
    require(p != pathlib.Path('/work') and pathlib.Path('/work') in p.parents, 'path_outside_work')
    for parent in [p, *p.parents]:
        require(not parent.is_symlink(), 'symlink_ancestor')
    return p


def relative(root, value):
    p = pathlib.PurePosixPath(value)
    require(not p.is_absolute() and '..' not in p.parts, 'input_path_escape')
    return root / p


def read_inputs(root):
    path_in_work(str(root))
    require(not any(p.is_symlink() for p in root.rglob('*')), 'input_descendant_symlink')
    require({p.name for p in root.iterdir()} == {'spec.json', 'package', 'mother-calendar.json', 'semantics-policy.json', 'document-evidence'}, 'input_exact_set')
    spec_raw = (root / 'spec.json').read_bytes()
    require(digest(spec_raw) == SPEC_SHA, 'fixed_input_spec_mismatch')
    spec = json.loads(spec_raw)
    package = root / spec['priorPackage']['relativePath']
    mraw = (package / 'manifest.json').read_bytes()
    require(digest(mraw) == spec['priorPackage']['manifestSha256'], 'prior_seal_mismatch')
    manifest = json.loads(mraw)
    payload = package / 'payload'
    names = [f['path'] for f in manifest['files']]
    require(len(names) == len(set(names)) == 1559, 'prior_file_count')
    require(set(names) == {str(f.relative_to(payload)) for f in payload.rglob('*') if f.is_file()}, 'prior_exact_set')
    for f in manifest['files']:
        p = relative(payload, f['path'])
        raw = p.read_bytes()
        require(len(raw) == f['bytes'] and digest(raw) == f['sha256'], 'prior_file_changed:' + f['path'])
    calendar_raw = relative(root, spec['motherCalendar']['relativePath']).read_bytes()
    require(len(calendar_raw) == spec['motherCalendar']['bytes'] and digest(calendar_raw) == spec['motherCalendar']['sha256'], 'mother_calendar_mismatch')
    facts = json.loads(calendar_raw)
    symbols = sorted(facts['symbols'])
    require(len(symbols) == len(set(symbols)) == 100, 'mother_count')
    calendar = facts['calendar']
    require(calendar == sorted(set(calendar)) and spec['targetWindow']['start'] in calendar and spec['targetWindow']['end'] in calendar, 'calendar_invalid')
    sem_raw = relative(root, spec['semantics']['relativePath']).read_bytes()
    require(digest(sem_raw) == spec['semantics']['sha256'], 'semantics_policy_changed')
    sem = json.loads(sem_raw)
    require(sem['activeDerivedZeroRules'] == [] and sem['reserveBlankPolicy'] == 'UNKNOWN_NOT_ZERO'
            and sem['cashSummarySuppliesMissingShareRatios'] is False
            and sem['rightsMayBeInferredFromDividendQuery'] is False
            and sem['availableAtMayBeInferredFromProviderPlanDates'] is False, 'unproved_semantics_rule')
    for f in sem['documentationEvidence']:
        raw = relative(root / 'document-evidence', f['name']).read_bytes()
        require(len(raw) == f['bytes'] and digest(raw) == f['sha256'], 'document_evidence_changed')
    rows = load(payload / 'action-field-inventory/decoded-source-fields.json')
    units = load(payload / 'action-field-inventory/unit-status-and-coverage.json')
    expected = {f'div-{s}-{y}' for s in symbols for y in spec['sourceReportYears']}
    require(len(units) == 700 and {u['logicalId'] for u in units} == expected
            and len({u['logicalId'] for u in units}) == 700, 'query_denominator_mismatch')
    require(len(rows) == spec['expectedRawSourceRows'], 'decoded_row_count')
    return spec, payload, symbols, rows, units


def field(raw, source, value, kind, reason=None):
    return {'raw': raw, 'sourceFields': [source], 'value': value, 'kind': kind, 'reason': reason}


def date_field(raw, name):
    value = raw.get(name)
    if value is None or value == '':
        return field(value, name, None, 'UNKNOWN', 'SOURCE_DATE_EMPTY_OR_ABSENT')
    try:
        require(isinstance(value, str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}', value) is not None, 'format')
        parsed = datetime.date.fromisoformat(value).isoformat()
        return field(value, name, parsed, 'OBSERVED_PROVIDER_FIELD')
    except (ValueError, TypeError):
        return field(value, name, None, 'INVALID', 'INVALID_ISO_DATE')


def number_field(raw, name):
    value = raw.get(name)
    if value is None or value == '':
        return field(value, name, None, 'UNKNOWN', 'SOURCE_NUMBER_EMPTY_OR_ABSENT')
    try:
        require(isinstance(value, str) and re.fullmatch(r'[+-]?(?:\d+(?:\.\d*)?|\.\d+)', value.strip()) is not None, 'format')
        v = decimal.Decimal(value.strip())
        require(v.is_finite() and v >= 0, 'negative_or_nonfinite')
        text = format(v, 'f')
        if '.' in text:
            text = text.rstrip('0').rstrip('.')
        if v == 0:
            text = '0'
        return field(value, name, text, 'OBSERVED_PROVIDER_FIELD')
    except (ValueError, TypeError, decimal.InvalidOperation):
        return field(value, name, None, 'INVALID', 'INVALID_NONNEGATIVE_DECIMAL')


def recover_fields(raw):
    fields = {key: date_field(raw, source) for key, source in DATES.items()}
    fields.update({key: number_field(raw, source) for key, source in NUMBERS.items()})
    a, b = raw.get('dividRegistDate'), raw.get('dividRegDate')
    if a not in (None, '') and b not in (None, '') and a != b:
        fields['recordDate'] = {'raw': [a, b], 'sourceFields': ['dividRegistDate', 'dividRegDate'],
                                'value': None, 'kind': 'INVALID', 'reason': 'RECORD_DATE_ALIAS_CONFLICT'}
    else:
        name = 'dividRegistDate' if a not in (None, '') or b in (None, '') else 'dividRegDate'
        fields['recordDate'] = date_field(raw, name)
    fields['afterTaxCashSourceOnly'] = field(raw.get('dividCashPsAfterTax'), 'dividCashPsAfterTax',
        raw.get('dividCashPsAfterTax'), 'SOURCE_ONLY_NOT_ACTUAL_TAX')
    fields['planSummary'] = field(raw.get('dividCashStock'), 'dividCashStock', raw.get('dividCashStock'),
                                  'SOURCE_TEXT_ONLY_NOT_ZERO_OR_COVERAGE_PROOF')
    required = {'recordDate', 'exDate', 'grossCash', 'bonusRatio', 'reserveRatio'}
    cash = fields['grossCash']['value']
    if cash is not None and decimal.Decimal(cash) > 0:
        required.add('payDate')
    elif cash == '0' and fields['payDate']['kind'] == 'UNKNOWN':
        fields['payDate'].update(kind='NOT_REQUIRED', reason='EXPLICIT_ZERO_GROSS_CASH')
    bonus, reserve = fields['bonusRatio']['value'], fields['reserveRatio']['value']
    if bonus is not None and reserve is not None:
        with decimal.localcontext() as context:
            context.prec = max(28, len(bonus) + len(reserve) + 2)
            total = decimal.Decimal(bonus) + decimal.Decimal(reserve)
        text = format(total, 'f').rstrip('0').rstrip('.') if '.' in format(total, 'f') else format(total, 'f')
        share = {'value': text or '0', 'kind': 'DERIVED_EXACT_SUM', 'sourceFields': list(NUMBERS.values())[1:]}
        if total > 0:
            required.add('shareListingDate')
        elif fields['shareListingDate']['kind'] == 'UNKNOWN':
            fields['shareListingDate'].update(kind='NOT_REQUIRED', reason='TWO_EXPLICIT_ZERO_SHARE_COMPONENTS')
    else:
        share = {'value': None, 'kind': 'UNKNOWN', 'sourceFields': list(NUMBERS.values())[1:]}
    gaps = [{'field': k, 'reason': fields[k]['reason'] or 'REQUIRED_FIELD_NOT_PROVEN'}
            for k in sorted(required) if fields[k]['kind'] != 'OBSERVED_PROVIDER_FIELD']
    for key, value in fields.items():
        if value['kind'] == 'INVALID' and key not in required:
            gaps.append({'field': key, 'reason': value['reason']})
    rec, ex, pay, listing = [fields[k]['value'] for k in ['recordDate', 'exDate', 'payDate', 'shareListingDate']]
    if rec and ex and rec > ex:
        gaps.append({'field': 'recordDate', 'reason': 'RECORD_AFTER_EX'})
    if cash is not None and decimal.Decimal(cash) > 0 and pay and ex and pay < ex:
        gaps.append({'field': 'payDate', 'reason': 'PAY_BEFORE_EX'})
    if share['value'] is not None and decimal.Decimal(share['value']) > 0 and listing and ex and listing < ex:
        gaps.append({'field': 'shareListingDate', 'reason': 'LISTING_BEFORE_EX'})
    return fields, share, sorted(gaps, key=lambda x: (x['field'], x['reason']))


def make_event(row, unit, spec, unit_sha):
    require(len(row['originalFields']) == len(set(row['originalFields'])) == len(row['originalValues']) == 14, 'source_row_shape')
    require(all(isinstance(v, str) for v in row['originalValues']), 'source_value_type')
    raw = dict(zip(row['originalFields'], row['originalValues']))
    match = re.fullmatch(r'div-(\d{6})-(\d{4})', unit['logicalId'])
    require(match is not None, 'unit_identity')
    symbol, year = match.group(1), int(match.group(2))
    require(raw['code'].split('.')[-1] == symbol, 'row_symbol_mismatch')
    fields, share, gaps = recover_fields(raw)
    ex = fields['exDate']['value']
    scope = ('UNKNOWN_DATE' if ex is None else 'PRE_TARGET_CONTEXT' if ex < spec['targetWindow']['start']
             else 'POST_TARGET' if ex > spec['targetWindow']['end'] else 'TARGET')
    identity = {'responseSha256': row['rawResponseSha256'], 'rowIndex': row['rowIndex']}
    return {'schemaVersion': VERSION, 'sourceRowId': digest(canonical(identity).encode()), 'symbol': symbol,
            'reportYear': year, 'scope': scope, 'fields': fields, 'shareRatio': share,
            'lifecycleFieldsReady': not gaps, 'lifecycleGaps': gaps,
            'availableAt': {'value': None, 'kind': 'UNKNOWN', 'reason': 'SOURCE_DATES_NOT_PROVEN_AS_PIT_AVAILABILITY'},
            'economicReady': False,
            'remainingEconomicQualification': ['EVENT_SET_AND_RIGHTS_COVERAGE_UNPROVEN', 'INFORMATION_TIMING_NOT_BOUND', 'EXECUTION_ALLOCATION_TAX_BINDINGS_NOT_ADMITTED'],
            'source': {'unit': row['sourceUnits'][0], 'unitSha256': unit_sha, 'response': row['rawResponse'],
                       'responseSha256': row['rawResponseSha256'], 'rowIndex': row['rowIndex'],
                       'method': 'query_dividend_data', 'code': raw['code'], 'yearType': 'report',
                       'observationTime': unit['observedAt'], 'originalFields': row['originalFields'],
                       'originalValues': row['originalValues'], 'qualification': spec['sourceAssurance']}}


def make_coverage(unit_ref, unit, rows_count):
    pages = unit['pages']
    require(len(pages) == 1, 'pinned_query_page_count')
    page, relay = pages[0], pages[0]['relayReport']
    require(page['method'] == 'query_dividend_data' and relay['terminal'] is True
            and relay['rowCount'] == rows_count and page['page'] == 1, 'query_page_incomplete_or_wrong_method')
    empty = rows_count == 0
    required_status = 'VERIFIED_EMPTY' if empty else 'SUCCESS'
    require(unit['status'] == page['outcome'] == required_status, 'query_status_not_proven')
    symbol, year = unit['logicalId'].removeprefix('div-').split('-')
    return {'schemaVersion': VERSION, 'queryId': unit['logicalId'], 'symbol': symbol, 'reportYear': int(year),
            'query': {'method': 'query_dividend_data', 'code': ('sh.' if symbol.startswith('6') else 'sz.') + symbol,
                      'year': int(year), 'yearType': 'report'},
            'scope': 'PRIOR_REPORT_CONTEXT' if int(year) == 2020 else 'TARGET_REPORT_YEAR',
            'status': 'VERIFIED_EMPTY_QUERY_ONLY' if empty else 'RETURNED_SOURCE_ROWS', 'rowCount': rows_count,
            'unit': unit_ref['unit'], 'unitSha256': unit_ref['sha256'],
            'response': relay['responsePath'], 'responseSha256': page['responseSha256'],
            'fullCorporateActionCoverage': 'UNKNOWN', 'rightsOtherCoverage': 'UNKNOWN',
            'emptyQueryImpliesNoAllActions': False}


def derive_reports(events, queries, spec):
    gaps = []
    for event in events:
        for item in event['lifecycleGaps']:
            gaps.append({'sourceRowId': event['sourceRowId'], 'symbol': event['symbol'], 'reportYear': event['reportYear'],
                         'scope': event['scope'], 'exDate': event['fields']['exDate']['value'], **item,
                         'unit': event['source']['unit'], 'responseSha256': event['source']['responseSha256'],
                         'rowIndex': event['source']['rowIndex']})
    target = [e for e in events if e['scope'] == 'TARGET']
    target_gaps = [g for g in gaps if g['scope'] == 'TARGET']
    by_field = dict(sorted(collections.Counter(g['field'] for g in target_gaps).items()))
    report = {'schemaVersion': VERSION, 'sourceRows': len(events), 'targetRows': len(target), 'queries': len(queries),
              'verifiedEmptyQueries': sum(q['status'] == 'VERIFIED_EMPTY_QUERY_ONLY' for q in queries),
              'targetReportYearQueries': sum(q['scope'] == 'TARGET_REPORT_YEAR' for q in queries),
              'contextReportYearQueries': sum(q['scope'] == 'PRIOR_REPORT_CONTEXT' for q in queries),
              'targetRecordDatesRecovered': sum(e['fields']['recordDate']['kind'] == 'OBSERVED_PROVIDER_FIELD' for e in target),
              'targetBothShareComponentsExplicit': sum(e['shareRatio']['kind'] == 'DERIVED_EXACT_SUM' for e in target),
              'targetReserveUnknown': sum(e['fields']['reserveRatio']['kind'] == 'UNKNOWN' for e in target),
              'targetLifecycleFieldsReady': sum(e['lifecycleFieldsReady'] for e in target),
              'targetGapCountsByField': by_field, 'allLifecycleFieldGaps': len(gaps),
              'sourceScopes': dict(sorted(collections.Counter(e['scope'] for e in events).items())),
              'oldAcceptedBytesChanged': False, 'marketRequests': 0, 'realEconomicProducer': 0}
    blockers = [f'TARGET_SOURCE_FIELD_UNPROVEN:{key}:{value}' for key, value in by_field.items()]
    rights_cells = [{'symbol': q['symbol'], 'reportYear': q['reportYear'], 'queryId': q['queryId'],
                     'required': 'rights_and_other_event_completeness', 'status': 'UNKNOWN'}
                    for q in queries if q['scope'] == 'TARGET_REPORT_YEAR']
    if rights_cells:
        blockers.append('RIGHTS_AND_OTHER_EVENT_COVERAGE_UNPROVEN:' + str(len(rights_cells)))
    blockers.extend(['POINT_IN_TIME_INFORMATION_BINDING_UNPROVEN', 'EX_REFERENCE_AND_ALLOCATION_BINDING_UNPROVEN'])
    action_ready = not blockers
    admission = {'schemaVersion': VERSION, 'stageId': STAGE, 'status': 'ACTION_FIELDS_RECOVERED_ECONOMIC_BLOCKED' if blockers else 'ACTION_FIELDS_COMPLETE_ADDITIONAL_BINDINGS_REQUIRED',
                 'lifecycleSourceFieldRecoveryComplete': True, 'allActionsEconomicReady': action_ready,
                 'strict': {'ready': not (blockers + ['SOURCE_SHARE_TAX_AND_DATED_RULES_UNPROVEN']), 'blockers': blockers + ['SOURCE_SHARE_TAX_AND_DATED_RULES_UNPROVEN']},
                 'modelledDiagnostic': {'ready': action_ready, 'blockers': blockers, 'actualShareTax': None},
                 'rightsCoverageMissingCells': rights_cells, 'emptyQueryMayProveNoAllActions': False,
                 'activeDerivedZeroRules': [], 'sourceScope': spec['sourceAssurance'],
                 'fullMarketReady': False, 'performanceStatus': 'PERFORMANCE_UNDETERMINED',
                 'oldEconomicConsumed': 10, 'newEconomicActivated': 0, 'realEconomicProducer': 0, 'marketRequests': 0}
    return sorted(gaps, key=lambda g: (g['sourceRowId'], g['field'], g['reason'])), admission, report


def recover(root):
    spec, payload, _symbols, rows, refs = read_inputs(root)
    units = {u['unit']: load(relative(payload / 'inputs/units', u['unit'])) for u in refs}
    references = {u['unit']: u for u in refs}
    events = []
    counts = collections.Counter()
    for row in rows:
        require(len(row['sourceUnits']) == 1, 'source_unit_relation_not_unique')
        rel = row['sourceUnits'][0]
        require(rel in units and row['rawResponse'] in references[rel]['responses'], 'source_unit_relation_changed')
        require(row['rawResponseSha256'] == units[rel]['pages'][0]['responseSha256'], 'source_response_binding_changed')
        events.append(make_event(row, units[rel], spec, references[rel]['sha256']))
        counts[rel] += 1
    require(len({e['sourceRowId'] for e in events}) == len(events), 'duplicate_source_rows')
    events.sort(key=lambda e: (e['source']['unit'], e['source']['rowIndex']))
    queries = [make_coverage(ref, units[ref['unit']], counts[ref['unit']]) for ref in sorted(refs, key=lambda u: u['logicalId'])]
    gaps, admission, report = derive_reports(events, queries, spec)
    require(len(events) == 799 and report['targetRows'] == 609 and len(queries) == 700, 'fixed_denominator_changed')
    return events, queries, gaps, admission, report


def save(root, name, data):
    with (root / name).open('xb') as f:
        f.write(data)


def main():
    require(os.environ.get('FAMS_RESEARCH_SANDBOX') == 'offline-v1', 'offline_sandbox_required')
    parser = argparse.ArgumentParser(); parser.add_argument('--input', required=True); parser.add_argument('--out', required=True)
    args = parser.parse_args()
    source, out = path_in_work(args.input), path_in_work(args.out)
    require(source not in out.parents and out not in source.parents and source != out, 'input_output_overlap')
    out.mkdir()
    save(out, 'owner.json', (canonical({'stageId': STAGE, 'pid': os.getpid(), 'sourceInputRoot': str(source)}) + '\n').encode())
    try:
        events, queries, gaps, admission, report = recover(source)
        objects = [events, queries, gaps, admission, report]
        for name, value in zip(FILES, objects):
            body = ''.join(canonical(row) + '\n' for row in value) if name.endswith('.jsonl') else canonical(value) + '\n'
            save(out, name, body.encode())
        save(out, 'manifest.json', (canonical({'stageId': STAGE, 'schemaVersion': VERSION, 'inputSpecSha256': SPEC_SHA,
            'files': {name: digest((out / name).read_bytes()) for name in FILES}}) + '\n').encode())
        save(out, 'terminal.json', (canonical({'stageId': STAGE, 'status': 'RECOVERED_WITH_EXPLICIT_ECONOMIC_GAPS', 'exitCode': 0}) + '\n').encode())
        print(canonical(report), flush=True)
    except Exception as error:
        save(out, 'terminal.json', (canonical({'stageId': STAGE, 'status': 'FAILED', 'exitCode': 1, 'reason': str(error)}) + '\n').encode())
        raise


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print(str(error), file=sys.stderr); sys.exit(1)
