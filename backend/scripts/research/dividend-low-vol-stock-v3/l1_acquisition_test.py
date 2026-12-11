#!/usr/bin/env python3
"""DLV3-G2-R1-02 — acquisition lifecycle tests with a FAKE provider.

No network is touched. Each case scripts the provider's responses and asserts
the classification, the retry behaviour, the terminal state and the ledger
entries. A case that is satisfied by "any failure" is not a passing test.
"""

from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile
from typing import Any, Dict, List, Tuple

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from l1_acquisition import (  # noqa: E402
    OK, PERMANENT, SESSION_EXPIRED, TRANSIENT, VALID_EMPTY,
    Acquirer, AttemptLedger, classify, already_valid, persist,
)

CASES: List[Dict[str, Any]] = []


class FakeProvider:
    """Returns scripted results; counts logins so re-login is observable."""

    def __init__(self, script: List[Tuple[str, str, List[Dict[str, str]]]]) -> None:
        self.script = list(script)
        self.calls = 0
        self.relogins = 0

    def query(self, endpoint: str, code: str, **kw: Any) -> Tuple[str, str, List[str], List[Dict[str, str]]]:
        self.calls += 1
        if not self.script:
            return ('0', 'success', [], [])
        ec, msg, rows = self.script.pop(0)
        fields = ['a', 'b'] if rows else []
        return (ec, msg, fields, rows)

    def relogin(self) -> bool:
        self.relogins += 1
        return True


def record(cid: str, name: str, expected: str, ok: bool, observed: str) -> None:
    CASES.append({'id': cid, 'name': name, 'expectedGuard': expected,
                  'observed': observed, 'pass': ok})


def tmpdir() -> str:
    return tempfile.mkdtemp(prefix='dlv3-acq-test-')


def main() -> int:
    out_dir = os.path.dirname(os.path.abspath(__file__))
    log_path = os.path.join(out_dir, 'l1_acquisition_test_result.json')
    sleeps: List[float] = []

    # ---- classify: a non-zero provider code must NEVER be treated as success ----
    cases_classify = [
        ('0', 'success', 3, OK),
        ('0', 'success', 0, VALID_EMPTY),
        ('10002007', '用户未登录', 0, SESSION_EXPIRED),
        ('10002001', 'timeout', 0, TRANSIENT),
        ('10004001', '参数错误', 0, PERMANENT),
        ('10005999', '完全未知的错误', 0, PERMANENT),   # unknown != transient
    ]
    bad = [c for c in cases_classify if classify(c[0], c[1], c[2]).classification != c[3]]
    record('AC-01', 'provider RESULTS are classified, not assumed successful',
           'every code maps to its class', len(bad) == 0,
           f'misclassified={[(c[0], c[3]) for c in bad]}; unknown codes are permanent, never transient')

    # ---- session expiry: bounded re-login then success ----
    d = tmpdir()
    p = FakeProvider([('10002007', '用户未登录', []), ('10002007', '用户未登录', []), ('0', 'success', [{'a': '1', 'b': '2'}])])
    led = AttemptLedger(os.path.join(d, 'attempts.jsonl'))
    res, aid = Acquirer(p, led, sleep=sleeps.append).fetch('prices', '000001|2024', 'query_history_k_data_plus', 'sz.000001')
    entries = led.read()
    relogin_entries = [e for e in entries if e['outcome'] == 'relogin']
    ok = (res.classification == OK and p.relogins == 2 and len(relogin_entries) == 2
          and entries[-1]['outcome'] == 'fetched' and len({e['attemptId'] for e in entries}) == 1)
    record('AC-02', 'session expiry triggers bounded re-login and then succeeds',
           'relogin>=1 then OK, one attemptId', ok,
           f'classification={res.classification} relogins={p.relogins} outcomes={[e["outcome"] for e in entries]} attemptIds={len({e["attemptId"] for e in entries})}')
    shutil.rmtree(d, ignore_errors=True)

    # ---- session expiry beyond the cap: deterministic failure, never a silent success ----
    d = tmpdir()
    p = FakeProvider([('10002007', '用户未登录', [])] * 12)
    led = AttemptLedger(os.path.join(d, 'attempts.jsonl'))
    res, _ = Acquirer(p, led, sleep=sleeps.append, max_relogin=3).fetch('prices', 'x', 'query_history_k_data_plus', 'sz.000001')
    entries = led.read()
    ok = (res.classification == SESSION_EXPIRED and p.relogins == 3
          and entries[-1]['outcome'] == 'failed_session_retry_exhausted')
    record('AC-03', 'session expiry beyond the cap fails deterministically',
           'failed_session_retry_exhausted', ok,
           f'relogins={p.relogins} finalOutcome={entries[-1]["outcome"]}')
    shutil.rmtree(d, ignore_errors=True)

    # ---- transient: bounded backoff then success; the sleeps are observable ----
    d = tmpdir()
    p = FakeProvider([('10002001', 'timeout', []), ('10002001', 'timeout', []), ('0', 'success', [{'a': '1'}])])
    led = AttemptLedger(os.path.join(d, 'attempts.jsonl'))
    sleeps.clear()
    res, _ = Acquirer(p, led, sleep=sleeps.append).fetch('prices', 'x', 'query_history_k_data_plus', 'sz.000001')
    ok = res.classification == OK and len(sleeps) == 2 and sleeps[1] > sleeps[0]
    record('AC-04', 'transient failures back off and then succeed',
           '>=2 backoffs, increasing, then OK', ok, f'backoffs={sleeps} classification={res.classification}')
    shutil.rmtree(d, ignore_errors=True)

    # ---- permanent: must NOT be retried into a success ----
    d = tmpdir()
    p = FakeProvider([('10004001', '参数错误', []), ('0', 'success', [{'a': '1'}])])
    led = AttemptLedger(os.path.join(d, 'attempts.jsonl'))
    res, _ = Acquirer(p, led, sleep=sleeps.append).fetch('prices', 'x', 'query_profit_data', 'sz.000001', year='2024')
    ok = res.classification == PERMANENT and p.calls == 1 and led.read()[-1]['outcome'] == 'permanent_failure'
    record('AC-05', 'a permanent parameter error is never retried into success',
           'exactly 1 provider call, permanent_failure', ok,
           f'calls={p.calls} classification={res.classification} outcome={led.read()[-1]["outcome"]}')
    shutil.rmtree(d, ignore_errors=True)

    # ---- valid_empty: an empty result is distinct from a failure and invents no facts ----
    d = tmpdir()
    p = FakeProvider([('0', 'success', [])])
    led = AttemptLedger(os.path.join(d, 'attempts.jsonl'))
    res, _ = Acquirer(p, led, sleep=sleeps.append).fetch('dividends', '000002|2024', 'query_dividend_data', 'sz.000002', year='2024')
    shard = os.path.join(d, 'shard')
    if res.classification == VALID_EMPTY:
        persist(shard, {'rows': [], 'fields': [], 'valid_empty': True},
                {'provider': 'fake', 'endpoint': 'query_dividend_data'})
    ok = (res.classification == VALID_EMPTY and led.read()[-1]['outcome'] == 'valid_empty'
          and json.load(open(os.path.join(shard, 'payload.json'), encoding='utf-8'))['rows'] == [])
    record('AC-06', 'valid_empty is distinct from failure and fabricates no facts',
           'classification VALID_EMPTY, rows []', ok,
           f'classification={res.classification} outcome={led.read()[-1]["outcome"]}')
    shutil.rmtree(d, ignore_errors=True)

    # ---- resume: the CALLER skips a verified shard and refetches a tampered one ----
    d = tmpdir()
    shard = os.path.join(d, 'shard')
    persist(shard, {'rows': [{'a': '1'}], 'fields': ['a']}, {'provider': 'fake', 'endpoint': 'e'})
    p = FakeProvider([])
    led = AttemptLedger(os.path.join(d, 'attempts.jsonl'))
    # The resume gate is `already_valid`: a non-null digest means the caller
    # must not issue a provider call at all.
    before = already_valid(shard)
    calls_while_valid = 0
    if before is None:
        Acquirer(p, led, sleep=sleeps.append).fetch('prices', 'x', 'query_history_k_data_plus', 'sz.000001')
        calls_while_valid = p.calls
    with open(os.path.join(shard, 'payload.json'), 'a', encoding='utf-8') as fh:
        fh.write(' ')
    after = already_valid(shard)
    calls_after_tamper = 0
    if after is None:
        p.script = [('0', 'success', [{'a': '1', 'b': '2'}])]
        Acquirer(p, led, sleep=sleeps.append).fetch('prices', 'x', 'query_history_k_data_plus', 'sz.000001')
        calls_after_tamper = p.calls
    ok = before is not None and after is None and calls_while_valid == 0 and calls_after_tamper == 1
    record('AC-07', 'resume skips a verified shard and refetches a tampered one',
           '0 provider calls while valid, 1 after tamper', ok,
           f'verifiedBeforeTamper={before is not None} verifiedAfterTamper={after is not None} '
           f'callsWhileValid={calls_while_valid} callsAfterTamper={calls_after_tamper}')
    shutil.rmtree(d, ignore_errors=True)

    # ---- a successful classification MUST carry the rows through ----
    d = tmpdir()
    rows = [{'a': '1', 'b': '2'}, {'a': '3', 'b': '4'}]
    p = FakeProvider([('0', 'success', rows)])
    led = AttemptLedger(os.path.join(d, 'attempts.jsonl'))
    res, _ = Acquirer(p, led, sleep=sleeps.append).fetch('prices', 'x', 'query_history_k_data_plus', 'sz.000001')
    shard = os.path.join(d, 'shard')
    if res.classification == OK:
        persist(shard, {'rows': res.rows, 'fields': res.fields, 'valid_empty': False}, {'provider': 'fake', 'endpoint': 'e'})
    written = json.load(open(os.path.join(shard, 'payload.json'), encoding='utf-8'))['rows'] if os.path.exists(os.path.join(shard, 'payload.json')) else None
    ok = res.classification == OK and len(res.rows) == 2 and written == rows
    record('AC-09', 'a successful classification preserves the rows it received',
           'rows carried through and persisted verbatim', ok,
           f'classification={res.classification} rowsInResult={len(res.rows)} rowsPersisted={len(written) if written is not None else "n/a"}')
    shutil.rmtree(d, ignore_errors=True)

    # ---- ledger is append-only and every identity has a unique final outcome ----
    d = tmpdir()
    led = AttemptLedger(os.path.join(d, 'attempts.jsonl'))
    p1 = FakeProvider([('10002007', '用户未登录', []), ('0', 'success', [{'a': '1'}])])
    Acquirer(p1, led, sleep=sleeps.append).fetch('prices', '000001', 'query_history_k_data_plus', 'sz.000001')
    p2 = FakeProvider([('10004001', '参数错误', [])])
    Acquirer(p2, led, sleep=sleeps.append).fetch('prices', '000002', 'query_history_k_data_plus', 'sz.000002')
    entries = led.read()
    by_identity = {}
    for e in entries:
        by_identity.setdefault(e['identity'], []).append(e)
    finals = {}
    for ident, es in by_identity.items():
        finals[ident] = [e for e in es if e['outcome'] not in ('relogin', 'backoff')][-1]['outcome']
    ok = (len(finals) == 2 and finals['000001'] == 'fetched' and finals['000002'] == 'permanent_failure'
          and all(e['attemptId'] for e in entries))
    record('AC-08', 'ledger is append-only with one final outcome per identity',
           '2 identities, unique final outcomes', ok, f'finals={finals} entries={len(entries)}')
    shutil.rmtree(d, ignore_errors=True)

    passed = sum(1 for c in CASES if c['pass'])
    with open(log_path, 'w', encoding='utf-8') as fh:
        json.dump({'schemaVersion': 'dividend_low_vol_stock_v3.acquisition-lifecycle.v1',
                   'total': len(CASES), 'passed': passed, 'failed': len(CASES) - passed,
                   'networkUsed': False, 'cases': CASES}, fh, ensure_ascii=False, indent=2)
        fh.write('\n')

    print('DLV3-G2-R1-02 acquisition lifecycle (fake provider, no network)')
    print('=========================================================')
    for c in CASES:
        print(f"  {'PASS' if c['pass'] else 'FAIL'}  {c['id']} {c['name']}")
        print(f"        {c['observed']}")
    print(f"  total={len(CASES)} passed={passed} failed={len(CASES) - passed}")
    print(f'  wrote {os.path.relpath(log_path)}')
    return 0 if passed == len(CASES) else 1


if __name__ == '__main__':
    sys.exit(main())
