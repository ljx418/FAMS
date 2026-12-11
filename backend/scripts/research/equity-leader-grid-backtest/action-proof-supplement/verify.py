"""Fixed public-document proof supplement. No market, price or engine imports."""
import argparse
import hashlib
import json
import os
import pathlib
import re
import sys
from fractions import Fraction

STAGE = 'LEADER-ACTION-PROOF-SUPPLEMENT-20261116'
SPEC_SHA = '8642a51ae537dcfbd5af929277ca20e0c58bdd959610b3918f5e6c53f730d2ed'
OUTPUTS = ['propositions.json', 'remaining-field-gaps.jsonl', 'execution-binding-gaps.jsonl',
           'admission.json', 'scope-report.json']


def canonical(x):
    return json.dumps(x, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False)


def sha(b):
    return hashlib.sha256(b).hexdigest()


def load(p):
    return json.loads(p.read_bytes())


def work(value):
    p = pathlib.Path(os.path.abspath(value))
    assert p != pathlib.Path('/work') and pathlib.Path('/work') in p.parents, 'outside_work'
    assert not any(x.is_symlink() for x in [p, *p.parents]), 'symlink_ancestor'
    return p


def no_links(root):
    assert not any(p.is_symlink() for p in root.rglob('*')), 'descendant_symlink'


def safe(root, name):
    rel = pathlib.PurePosixPath(name)
    assert not rel.is_absolute() and '..' not in rel.parts, 'relative_escape'
    return root / rel


def document(text, url, method):
    assert isinstance(text, str), 'not_tool_extraction'
    sections = text.split('--------------------------------------------------------------------------------')
    found = [s for s in sections if s.lstrip().startswith('(' + url + ')')
             and 'Source: ' + method + '(' in s and 'Content type: application/pdf' in s]
    assert len(found) == 1, 'document_open_or_find_not_established'
    return found[0]


def compact(doc):
    return re.sub(r'\s+', '', re.sub(r'(?m)^L\d+@P[0-9-]+: ?', '', doc))


def validate_notice_a(doc, event):
    body = compact(doc)
    assert event['symbol'] == '000002' and event['reportYear'] == 2022
    assert event['fields']['exDate']['value'] == '2022-08-25'
    assert event['fields']['recordDate']['value'] == '2022-08-24'
    for text in ['2021年度A股股份分红派息实施公告', '证券代码：000002、299903',
                 '不送红股，不以公积金转增股本', '本次实施的分配方案与股东大会审议通过的分配方案一致',
                 '2022年8月24日', '2022年8月25日', '9.761257',
                 '股权登记日收盘价-0.968802', '二〇二二年八月十八日']:
        assert text in body, 'A_notice_identity_or_term_missing:' + text
    assert '9.761257' in event['fields']['planSummary']['raw'], 'per_ten_cash_summary_mismatch'
    return {'reserveRatio': '0', 'bonusRatio': '0', 'grossCashPerTenShares': '9.761257',
            'grossCashPerShareExact': '0.9761257', 'exReferenceCashAdjustmentPerShare': '0.968802',
            'recordDate': '2022-08-24', 'exDate': '2022-08-25', 'cashPayDate': '2022-08-25',
            'documentStatedDate': '2022-08-18'}


def read_inputs(root):
    work(str(root)); no_links(root)
    assert {p.name for p in root.iterdir()} == {'accepted', 'representative-samples.json', 'request-ledger.json', 'web-evidence', 'spec.json'}, 'input_exact_set'
    raw = (root / 'spec.json').read_bytes(); assert sha(raw) == SPEC_SHA, 'fixed_spec_changed'
    spec = json.loads(raw); accepted = root / 'accepted'; payload = accepted / 'payload'
    raw = (accepted / 'manifest.json').read_bytes()
    assert sha(raw) == spec['acceptedManifestSha256'], 'accepted_manifest_changed'
    manifest = json.loads(raw)
    assert len(manifest['files']) == len({f['path'] for f in manifest['files']}) == 1635
    assert {str(p.relative_to(payload)) for p in payload.rglob('*') if p.is_file()} == {f['path'] for f in manifest['files']}, 'accepted_payload_set'
    for f in manifest['files']:
        b = safe(payload, f['path']).read_bytes()
        assert len(b) == f['bytes'] and sha(b) == f['sha256'], 'accepted_member_changed:' + f['path']
    raw = (root / 'representative-samples.json').read_bytes()
    assert sha(raw) == spec['selectionSha256'], 'selection_changed'
    selection = json.loads(raw)
    raw = (root / 'request-ledger.json').read_bytes()
    assert sha(raw) == spec['requestLedgerSha256'], 'request_ledger_changed'
    ledger = json.loads(raw)
    assert ledger['logicalBudgetClosed'] and ledger['logicalRequestsUsed'] == len(ledger['requests']) == 10
    assert ledger['searchQueriesUsed'] == 4 and ledger['openItemsUsed'] == 4 and ledger['findItemsUsed'] == 2
    assert ledger['closedUnusedLogicalRequests'] == 6 and ledger['pdfOriginalFilesCaptured'] == 0
    assert ledger['priceRequests'] == ledger['realEconomicProducer'] == 0
    assert {p.name for p in (root / 'web-evidence').iterdir()} == {f['name'] for f in spec['retainedEvidenceFiles']}
    docs = {}
    for f in spec['retainedEvidenceFiles']:
        raw = safe(root / 'web-evidence', f['name']).read_bytes()
        assert len(raw) == f['bytes'] and sha(raw) == f['sha256'], 'tool_evidence_changed'
        docs[f['name']] = json.loads(raw)
    assert sum(f['bytes'] for f in spec['retainedEvidenceFiles']) == ledger['retainedJsonBytes'] < 2097152
    return spec, payload, selection, ledger, docs


def assess(root):
    spec, payload, selection, ledger, docs = read_inputs(root)
    events = [json.loads(l) for l in (payload / 'candidate/actions.jsonl').read_text().splitlines()]
    queries = [json.loads(l) for l in (payload / 'candidate/query-coverage.jsonl').read_text().splitlines()]
    events.sort(key=lambda e: (e['symbol'], e['reportYear'], e['fields']['exDate']['value'] or '', e['sourceRowId']))
    a = next(e for e in events if e['scope'] == 'TARGET' and e['fields']['reserveRatio']['kind'] == 'UNKNOWN')
    b = next(e for e in events if e['scope'] == 'TARGET' and e['shareRatio']['kind'] == 'DERIVED_EXACT_SUM' and e['lifecycleFieldsReady'])
    c = next(q for q in sorted(queries, key=lambda q: (q['symbol'], q['reportYear'], q['queryId'])) if q['scope'] == 'TARGET_REPORT_YEAR' and q['status'] == 'VERIFIED_EMPTY_QUERY_ONLY')
    assert selection['samples'] == {'A_blank_reserve': a, 'B_explicit_shares': b, 'C_empty_query': c}, 'non_deterministic_selection'
    target = [e for e in events if e['scope'] == 'TARGET']
    assert len(events) == 799 and len(target) == 609 and len(queries) == 700
    doc_a = document(docs['tool-call-02.json'], spec['sourceUrls']['A'], 'open')
    values_a = validate_notice_a(doc_a, a)
    doc_b = document(docs['tool-call-04.json'], spec['sourceUrls']['B'], 'find')
    text_b = compact(doc_b)
    for text in ['中航光电科技股份有限公司2022年年度报告全文', '每10股派发现金红利5.50元',
                 '每10股转增4股', '2022年6月13日完成2021年度权益分派实施',
                 '2022年6月6日披露', '每10股转增3股']:
        assert text in text_b, 'B_retrospective_or_separate_plan_context_missing:' + text
    assert b['symbol'] == '002179' and b['fields']['reserveRatio']['value'] == '0.4' and b['fields']['grossCash']['value'] == '0.55'
    doc_c = document(docs['tool-call-03.json'], spec['sourceUrls']['C'], 'open')
    assert '2024年度报告' in compact(doc_c) and '2025年3月31日' in compact(doc_c)
    assert '预案还需提交公司年度股东大会审议批准' in compact(doc_c)
    assert 'not accessible via this tool' in docs['tool-call-03.json']
    assert 'Timeout fetching' in docs['tool-call-04.json']
    propositions = {'schemaVersion': 'leader.action-proof.propositions.v1', 'stageId': STAGE,
        'A': {'sourceRowId': a['sourceRowId'], 'symbol': a['symbol'], 'sourceUrl': spec['sourceUrls']['A'],
              'evidenceFile': 'web-evidence/tool-call-02.json', 'evidenceLevel': 'DOCUMENT_EXTRACT_EVIDENCE',
              'status': 'PROVEN_BY_EXPLICIT_DOCUMENT_EXTRACT', 'values': values_a,
              'sourceRole': 'IMPLEMENTATION_NOTICE_MATCHED_TO_EXACT_A_SHARE_EVENT',
              'oldReserveFieldUnchanged': a['fields']['reserveRatio'], 'economicFieldAdmitted': False,
              'originalPdfBytes': 'ORIGINAL_BYTES_NOT_CAPTURED', 'historicalAvailableAt': None,
              'precisionNote': {'providerGrossCashPerShare': a['fields']['grossCash']['value'],
                                'noticeGrossCashPerShareExact': values_a['grossCashPerShareExact'],
                                'differenceEqualsThreeTenMillionths': Fraction(a['fields']['grossCash']['value']) - Fraction(values_a['grossCashPerShareExact']) == Fraction(3, 10000000)},
              'exReferenceFormulaFoundButDatedPriceBinding': 'UNPROVEN',
              'dividendCashEqualsExReferenceAdjustment': False, 'scopeExtendsToOtherEvents': False},
        'B': {'sourceRowId': b['sourceRowId'], 'symbol': b['symbol'], 'sourceUrl': spec['sourceUrls']['B'],
              'evidenceFile': 'web-evidence/tool-call-04.json', 'evidenceLevel': 'RETROSPECTIVE_DOCUMENT_EXTRACT',
              'status': 'PROVEN_BY_EXPLICIT_DOCUMENT_EXTRACT',
              'provenScope': '2023_PUBLISHED_ANNUAL_REPORT_CORROBORATES_2022_CASH_0_55_AND_RESERVE_0_4',
              'implementationNoticeOriginalCaptured': False, 'allocationAndFractionalShares': 'UNPROVEN',
              'adjacentNewProfitYearPlanRatio': '0.3', 'adjacentPlanMayReplace2022Ratio': False,
              'historicalAvailableAt': None, 'economicFieldAdmitted': False},
        'C': {'queryId': c['queryId'], 'symbol': c['symbol'], 'sourceUrl': spec['sourceUrls']['C'],
              'evidenceFile': 'web-evidence/tool-call-03.json', 'evidenceLevel': 'DOCUMENT_EXTRACT_EVIDENCE',
              'status': 'UNPROVEN', 'reportScope': '2024_ANNUAL_REPORT_PUBLISHED_2025_WITH_PENDING_PLAN',
              'noDividendEqualsNoAllRights': False, 'fullCorporateActionCoverage': 'UNKNOWN',
              'exact2024ProviderQueryCoverageEstablished': False, 'economicFieldAdmitted': False}}
    gaps = [json.loads(l) for l in (payload / 'candidate/field-gaps.jsonl').read_text().splitlines()]
    for gap in gaps:
        gap['newDocumentExtractEvidence'] = 'A_EXPLICIT_ZERO_EXTRACT_NOT_ECONOMICALLY_ADMITTED' if gap['sourceRowId'] == a['sourceRowId'] and gap['field'] == 'reserveRatio' else 'NONE'
        gap['economicMissing'] = True
    cells = [{'symbol': q['symbol'], 'reportYear': q['reportYear'], 'queryId': q['queryId'], 'required': 'rights_and_other_event_completeness', 'status': 'UNKNOWN'} for q in sorted(queries, key=lambda q: q['queryId']) if q['scope'] == 'TARGET_REPORT_YEAR']
    bindings = [{'sourceRowId': e['sourceRowId'], 'symbol': e['symbol'], 'exDate': e['fields']['exDate']['value'],
                 'availableAt': 'UNPROVEN', 'exReferenceAndAllocationBinding': 'UNPROVEN',
                 'documentExtractFormulaOnly': e['sourceRowId'] == a['sourceRowId']} for e in target]
    missing = sum(g['scope'] == 'TARGET' for g in gaps)
    assert missing == 583 and len(cells) == 600 and len(bindings) == 609 and len(gaps) == 756
    reasons = []
    if missing: reasons.append('REQUIRED_TARGET_ACTION_FIELDS_NOT_ECONOMICALLY_ADMITTED:' + str(missing))
    if cells: reasons.append('RIGHTS_OTHER_COMPLETENESS_UNPROVEN:' + str(len(cells)))
    if bindings: reasons.append('INFORMATION_AND_EXECUTION_BINDINGS_UNPROVEN:' + str(len(bindings)))
    if ledger['pdfOriginalFilesCaptured'] == 0: reasons.append('ORIGINAL_DOCUMENT_BYTES_NOT_CAPTURED')
    admission = {'stageId': STAGE, 'strict': {'ready': not (reasons + ['ACTUAL_SHARE_TAX_AND_DATED_RULES_UNPROVEN']), 'blockers': reasons + ['ACTUAL_SHARE_TAX_AND_DATED_RULES_UNPROVEN']},
                 'modelledDiagnostic': {'ready': not reasons, 'blockers': reasons},
                 'rightsCoverageMissingCells': cells, 'economicFieldsAdmittedFromSupplement': 0,
                 'economicProducerActivated': 0, 'performance': None, 'oldEconomicConsumed': 10,
                 'newEconomicConsumed': 0, 'fullMarketReady': False}
    report = {'stageId': STAGE, 'status': 'REPRESENTATIVE_DOCUMENT_PROOFS_DELIVERED_ECONOMIC_BLOCKED',
              'targetEvents': len(target), 'queries': len(queries), 'sourceRows': len(events),
              'targetReserveMissingEconomicProof': missing, 'targetReserveExplicitZeroExtracts': 1,
              'targetReserveWithoutExplicitZeroExtract': missing - 1,
              'targetLifecycleReadyInUnchangedV2': sum(e['lifecycleFieldsReady'] for e in target),
              'rightsTargetCellsUnproven': len(cells), 'targetExecutionBindingGaps': len(bindings),
              'actualImplementationNoticeExtracts': 1, 'originalPdfFilesCaptured': 0,
              'logicalRequestsUsed': 10, 'unusedRequestsClosed': 6, 'fullPoolAcquisitionActivated': False,
              'scaleStopReasons': ['B_IMPLEMENTATION_AND_ALLOCATION_NOT_PROVEN', 'NO_FULL_ACTION_RIGHTS_COVERAGE_SOURCE', 'EXTRACT_IS_NOT_ORIGINAL_BYTES_OR_PIT_BINDING'],
              'priceRequests': 0, 'realEconomicProducer': 0, 'oldAcceptedArtifactsChanged': False}
    return propositions, gaps, bindings, admission, report


def main():
    assert os.environ.get('FAMS_RESEARCH_SANDBOX') == 'offline-v1', 'offline_sandbox_required'
    p = argparse.ArgumentParser(); p.add_argument('--input', required=True); p.add_argument('--out', required=True)
    args = p.parse_args(); root, out = work(args.input), work(args.out)
    assert root != out and root not in out.parents and out not in root.parents, 'input_output_overlap'
    out.mkdir(); (out / 'owner.json').write_text(canonical({'stageId': STAGE, 'pid': os.getpid()}) + '\n')
    try:
        objects = assess(root)
        for name, value in zip(OUTPUTS, objects):
            body = ''.join(canonical(row) + '\n' for row in value) if name.endswith('.jsonl') else canonical(value) + '\n'
            with (out / name).open('x') as f: f.write(body)
        (out / 'manifest.json').write_text(canonical({'stageId': STAGE, 'inputSpecSha256': SPEC_SHA, 'files': {name: sha((out / name).read_bytes()) for name in OUTPUTS}}) + '\n')
        (out / 'terminal.json').write_text(canonical({'stageId': STAGE, 'status': 'PROOFS_DELIVERED_ECONOMIC_BLOCKED', 'exitCode': 0}) + '\n')
        print(canonical(objects[-1]), flush=True)
    except Exception as error:
        (out / 'terminal.json').write_text(canonical({'stageId': STAGE, 'status': 'FAILED', 'reason': str(error), 'exitCode': 1}) + '\n')
        raise


if __name__ == '__main__':
    try: main()
    except Exception as error:
        print(str(error), file=sys.stderr); sys.exit(1)
