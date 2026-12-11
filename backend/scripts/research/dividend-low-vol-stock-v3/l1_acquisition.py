#!/usr/bin/env python3
"""DLV3-G2-R1-02 — acquisition lifecycle for the L1 window.

The previous driver wrapped only *raised* exceptions in its retry helper, but
BaoStock reports session and provider failures through ``rs.error_code``. Every
``用户未登录`` therefore sailed straight through the retry path, the session was
never re-established, and 1,432 shards were recorded as failures that looked
like "the source lacks this security" when they were in fact a client lifecycle
defect. This module classifies provider RESULTS, not exceptions.

Classes:
    OK                 the call returned data (possibly zero rows)
    VALID_EMPTY        a successful call that legitimately returned no rows
    SESSION_EXPIRED    `用户未登录` / session invalid -> bounded logout+login
    TRANSIENT          timeout / connection reset / server busy -> bounded backoff
    PERMANENT          parameter or permission error -> fail closed, never retried

Everything is injected through a `Provider` protocol so the lifecycle is tested
with a fake provider and NO network access.
"""

from __future__ import annotations

import hashlib
import json
import os
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional, Protocol, Tuple

OK = 'OK'
VALID_EMPTY = 'VALID_EMPTY'
SESSION_EXPIRED = 'SESSION_EXPIRED'
TRANSIENT = 'TRANSIENT'
PERMANENT = 'PERMANENT'

SESSION_MARKERS = ('用户未登录', '10002007', 'session', 'login')
TRANSIENT_MARKERS = ('timeout', 'timed out', 'connection', '10002001', 'busy', 'reset', 'temporarily')
PERMANENT_MARKERS = ('参数', 'invalid', 'not found', '不存在', 'permission', '无权限')

MAX_SESSION_RELOGIN = 5
MAX_TRANSIENT = 5


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3] + 'Z'


def sha256_text(v: str) -> str:
    return hashlib.sha256(v.encode('utf-8')).hexdigest()


@dataclass
class Result:
    classification: str
    rows: List[Dict[str, str]] = field(default_factory=list)
    fields: List[str] = field(default_factory=list)
    error_code: str = ''
    error_msg: str = ''

    @property
    def ok(self) -> bool:
        return self.classification in (OK, VALID_EMPTY)


def classify(error_code: str, error_msg: str, row_count: int, rows: Optional[List[Dict[str, str]]] = None) -> Result:
    """Classify a PROVIDER RESULT. This is the function the old driver lacked.

    The rows MUST be carried through: a successful classification that drops
    them writes an empty shard, which is indistinguishable from a real empty
    observation and silently discards the data the source actually returned.
    """
    if error_code not in ('0', '', None):
        msg = (error_msg or '').lower()
        joined = f'{error_code} {error_msg}'.lower()
        if any(m.lower() in joined for m in SESSION_MARKERS):
            return Result(SESSION_EXPIRED, error_code=str(error_code), error_msg=error_msg)
        if any(m.lower() in joined for m in TRANSIENT_MARKERS):
            return Result(TRANSIENT, error_code=str(error_code), error_msg=error_msg)
        if any(m.lower() in joined for m in PERMANENT_MARKERS):
            return Result(PERMANENT, error_code=str(error_code), error_msg=error_msg)
        # An unrecognised non-zero provider code is NOT assumed transient: an
        # unknown error is treated as permanent so it can never burn a budget.
        del msg
        return Result(PERMANENT, error_code=str(error_code), error_msg=error_msg)
    if row_count == 0:
        return Result(VALID_EMPTY, [], [])
    return Result(OK, rows if rows is not None else [], [])


class Provider(Protocol):
    def query(self, endpoint: str, code: str, start: str = '', end: str = '', **kw: Any) -> Tuple[str, str, List[str], List[Dict[str, str]]]:
        """Return (error_code, error_msg, fields, rows)."""
    def relogin(self) -> bool:
        ...


class BaoStockProvider:
    """The real provider. Every call goes through `classify`."""

    def __init__(self) -> None:
        import baostock as bs
        self.bs = bs
        self.logged_in = False

    def login(self) -> bool:
        lg = self.bs.login()
        self.logged_in = lg.error_code == '0'
        return self.logged_in

    def relogin(self) -> bool:
        try:
            self.bs.logout()
        except Exception:  # noqa: BLE001
            pass
        return self.login()

    def query(self, endpoint: str, code: str, start: str = '', end: str = '', **kw: Any) -> Tuple[str, str, List[str], List[Dict[str, str]]]:
        bs = self.bs
        if endpoint == 'query_history_k_data_plus':
            rs = bs.query_history_k_data_plus(code, kw['fields'], start_date=start, end_date=end,
                                             frequency=kw.get('frequency', 'd'), adjustflag=kw.get('adjustflag', '3'))
        elif endpoint == 'query_hs300_stocks':
            rs = bs.query_hs300_stocks(date=start)
        elif endpoint == 'query_profit_data':
            rs = bs.query_profit_data(code=code, year=kw['year'], quarter=kw.get('quarter', ''))
        elif endpoint == 'query_cash_flow_data':
            rs = bs.query_cash_flow_data(code=code, year=kw['year'], quarter=kw.get('quarter', ''))
        elif endpoint == 'query_dividend_data':
            rs = bs.query_dividend_data(code=code, year=kw['year'], yearType=kw.get('yearType', 'report'))
        elif endpoint == 'query_stock_industry':
            rs = bs.query_stock_industry(code=code)
        elif endpoint == 'query_stock_basic':
            rs = bs.query_stock_basic(code=code)
        else:
            raise ValueError(f'unknown endpoint {endpoint}')
        rows: List[Dict[str, str]] = []
        # baostock populates `rs.fields` only AFTER the first next(), so it must
        # be read inside the loop. Hoisting it yields empty fields AND zero
        # rows, which looks like an empty shard rather than a broken adapter.
        fields: List[str] = []
        while rs.error_code == '0' and rs.next():
            if not fields:
                fields = list(getattr(rs, 'fields', []) or [])
            rows.append(dict(zip(fields, rs.get_row_data())))
        return rs.error_code, rs.error_msg, fields, rows


class AttemptLedger:
    """Append-only. One final, uniquely explainable outcome per identity."""

    def __init__(self, path: str) -> None:
        self.path = path
        os.makedirs(os.path.dirname(path), exist_ok=True)

    def append(self, attempt_id: str, domain: str, identity: str, classification: str,
               error_code: str, retry_index: int, started_at: str, completed_at: str,
               outcome: str, rows: int) -> None:
        with open(self.path, 'a', encoding='utf-8') as fh:
            fh.write(json.dumps({
                'attemptId': attempt_id, 'domain': domain, 'identity': identity,
                'classification': classification, 'errorCode': error_code,
                'retryIndex': retry_index, 'startedAt': started_at,
                'completedAt': completed_at, 'outcome': outcome, 'rows': rows,
            }, ensure_ascii=False) + '\n')

    def read(self) -> List[Dict[str, Any]]:
        if not os.path.exists(self.path):
            return []
        with open(self.path, encoding='utf-8') as fh:
            return [json.loads(l) for l in fh if l.strip()]


@dataclass
class ShardOutcome:
    identity: str
    status: str                 # 'verified' | 'fetched' | 'valid_empty' | 'failed' | 'permanent'
    classification: str
    rows: int
    attempt_id: str


class Acquirer:
    """Drives one shard to a single, explainable terminal state."""

    def __init__(self, provider: Provider, ledger: AttemptLedger, sleep: Callable[[float], None] = time.sleep,
                 max_relogin: int = MAX_SESSION_RELOGIN, max_transient: int = MAX_TRANSIENT) -> None:
        self.provider = provider
        self.ledger = ledger
        self.sleep = sleep
        self.max_relogin = max_relogin
        self.max_transient = max_transient

    def fetch(self, domain: str, identity: str, endpoint: str, code: str,
              **kw: Any) -> Tuple[Result, str]:
        attempt_id = str(uuid.uuid4())
        started = utc_now()
        relogins = 0
        transients = 0
        while True:
            ec, em, fields, rows = self.provider.query(endpoint, code, **kw)
            res = classify(ec, em, len(rows), rows)
            if res.classification == SESSION_EXPIRED:
                if relogins >= self.max_relogin:
                    self.ledger.append(attempt_id, domain, identity, res.classification, ec, relogins,
                                       started, utc_now(), 'failed_session_retry_exhausted', 0)
                    return res, attempt_id
                relogins += 1
                self.ledger.append(attempt_id, domain, identity, res.classification, ec, relogins,
                                   started, utc_now(), 'relogin', 0)
                self.provider.relogin()
                continue
            if res.classification == TRANSIENT:
                if transients >= self.max_transient:
                    self.ledger.append(attempt_id, domain, identity, res.classification, ec, transients,
                                       started, utc_now(), 'failed_transient_exhausted', 0)
                    return res, attempt_id
                transients += 1
                self.ledger.append(attempt_id, domain, identity, res.classification, ec, transients,
                                   started, utc_now(), 'backoff', 0)
                self.sleep(min(0.05 * (2 ** transients), 5.0))
                continue
            outcome = 'valid_empty' if res.classification == VALID_EMPTY else ('fetched' if res.ok else 'permanent_failure')
            self.ledger.append(attempt_id, domain, identity, res.classification, ec,
                               relogins + transients, started, utc_now(), outcome, len(rows))
            return res, attempt_id


def persist(dir_path: str, payload: Dict[str, Any], metadata: Dict[str, Any]) -> Tuple[str, int]:
    """Atomic append-only write: a half-written shard is never marked valid."""
    os.makedirs(dir_path, exist_ok=True)
    body = json.dumps(payload, ensure_ascii=False, sort_keys=True, indent=2) + '\n'
    tmp_p = os.path.join(dir_path, 'payload.json.tmp')
    with open(tmp_p, 'w', encoding='utf-8') as fh:
        fh.write(body)
    digest = sha256_text(body)
    meta = dict(metadata)
    meta['payloadSha256'] = digest
    tmp_m = os.path.join(dir_path, 'metadata.json.tmp')
    with open(tmp_m, 'w', encoding='utf-8') as fh:
        fh.write(json.dumps(meta, ensure_ascii=False, sort_keys=True, indent=2) + '\n')
    os.replace(tmp_p, os.path.join(dir_path, 'payload.json'))
    os.replace(tmp_m, os.path.join(dir_path, 'metadata.json'))
    return digest, len(body)


def already_valid(dir_path: str) -> Optional[str]:
    """Resume gate: BOTH files present AND the recorded hash still matches."""
    p = os.path.join(dir_path, 'payload.json')
    m = os.path.join(dir_path, 'metadata.json')
    if not (os.path.exists(p) and os.path.exists(m)):
        return None
    try:
        with open(m, encoding='utf-8') as fh:
            meta = json.load(fh)
        with open(p, encoding='utf-8') as fh:
            body = fh.read()
    except Exception:  # noqa: BLE001
        return None
    return meta['payloadSha256'] if meta.get('payloadSha256') == sha256_text(body) else None
