#!/usr/bin/env python3
"""DLV3-DATA-202 (R1) — resumable Bronze acquisition driven by the classified lifecycle.

G2-R1-02 closures over the previous driver:
  * provider RESULTS are classified (`用户未登录` -> bounded re-login, transient ->
    bounded backoff, permanent parameter error -> fail closed and never retried);
  * the benchmark shard key is `sh.000300` everywhere (acquisition, normalization
    and the source manifest agree);
  * every attempt is appended to an attempt ledger carrying attemptId, domain,
    identity, errorCode, classification, retry index, timestamps and outcome;
  * a verified shard is skipped, a failed one is safely recoverable, and an
    empty success is recorded as `valid_empty`, never as a failure;
  * failures are never double counted: each identity ends in one explainable state.
"""

from __future__ import annotations

import argparse
import calendar
import json
import os
import shutil
import sys
from typing import Any, Dict, List

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from l1_acquisition import (  # noqa: E402
    OK, SESSION_EXPIRED, TRANSIENT, VALID_EMPTY,
    Acquirer, AttemptLedger, BaoStockProvider, already_valid, persist, utc_now,
)

# L1 defaults; --scope-ceiling / --decision-to move the SAME lifecycle to L2.
SCOPE_CEILING = '2024-09-30'
WARMWUP_FROM = '2018-01-01'
HOLDOUT_FROM = '2025-10-01'
ANCHOR_DATE = '2021-09-30'
BENCHMARK_CODE = 'sh.000300'      # ONE canonical code
BENCHMARK_SHARD = 'sh.000300'     # ... and ONE canonical shard key
PRICE_FIELDS = 'date,code,open,high,low,close,preclose,volume,amount,tradestatus,pctChg,isST'


def month_ends(start: str, end: str) -> List[str]:
    y, m = int(start[:4]), int(start[5:7])
    ey, em = int(end[:4]), int(end[5:7])
    out: List[str] = []
    while True:
        out.append(f'{y:04d}-{m:02d}-{calendar.monthrange(y, m)[1]:02d}')
        if (y, m) >= (ey, em):
            break
        m += 1
        if m > 12:
            m, y = 1, y + 1
    return out


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--run-id', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--domains', default='membership,prices,fundamentals,cashflow,dividends,industry,basic,benchmark')
    ap.add_argument('--reuse-from', default='', help='append-only bronze to copy VERIFIED shards from')
    ap.add_argument('--skip-prices', action='store_true')
    ap.add_argument('--scope-ceiling', default='')
    ap.add_argument('--warmup-from', default='')
    ap.add_argument('--decision-from', default='')
    ap.add_argument('--decision-to', default='')
    ap.add_argument('--holdout-from', default='')
    ap.add_argument('--anchor-date', default='')
    args = ap.parse_args()
    global SCOPE_CEILING, WARMWUP_FROM, DECISION_FROM, DECISION_TO, HOLDOUT_FROM, ANCHOR_DATE
    SCOPE_CEILING = args.scope_ceiling or SCOPE_CEILING
    WARMWUP_FROM = args.warmup_from or WARMWUP_FROM
    DECISION_FROM = args.decision_from or DECISION_FROM
    DECISION_TO = args.decision_to or DECISION_TO
    HOLDOUT_FROM = args.holdout_from or HOLDOUT_FROM
    ANCHOR_DATE = args.anchor_date or ANCHOR_DATE

    bronze = args.out
    os.makedirs(bronze, exist_ok=True)
    ledger = AttemptLedger(os.path.join(bronze, 'attempts.jsonl'))

    if args.reuse_from and os.path.isdir(args.reuse_from):
        reused = 0
        for domain in sorted(os.listdir(args.reuse_from)):
            src = os.path.join(args.reuse_from, domain)
            dst = os.path.join(bronze, domain)
            if not os.path.isdir(src):
                continue
            for key in sorted(os.listdir(src)):
                s, t = os.path.join(src, key), os.path.join(dst, key)
                if not os.path.isdir(s):
                    continue
                if os.path.exists(t) and already_valid(t) is not None:
                    continue
                if already_valid(s) is not None:
                    shutil.copytree(s, t, dirs_exist_ok=True)
                    reused += 1
        print(f'reused {reused} verified shards from {args.reuse_from}')

    provider = BaoStockProvider()
    if not provider.login():
        print('FATAL: initial login failed')
        return 2
    acq = Acquirer(provider, ledger, sleep=lambda s: None)
    stats: Dict[str, Dict[str, int]] = {}
    domains = {d.strip() for d in args.domains.split(',') if d.strip()}

    def st(domain: str) -> Dict[str, int]:
        if domain not in stats:
            stats[domain] = {'fetched': 0, 'validEmpty': 0, 'skippedVerified': 0,
                             'sessionFailed': 0, 'transientFailed': 0, 'permanentFailed': 0}
        return stats[domain]

    def handle(domain: str, res, rows, endpoint: str, extra: Dict[str, Any], shard: str) -> None:
        s = st(domain)
        if res.classification == OK:
            persist(shard, {'rows': rows, 'fields': res.fields, 'valid_empty': False},
                    {'provider': 'baostock', 'endpoint': endpoint, 'params': extra,
                     'fetchedAt': utc_now(), 'license': 'baostock public terms, no token required'})
            s['fetched'] += 1
        elif res.classification == VALID_EMPTY:
            # A legitimate empty observation is PERSISTED so it is distinguishable
            # from a failure and is never re-fetched as if it were missing.
            persist(shard, {'rows': [], 'fields': res.fields, 'valid_empty': True},
                    {'provider': 'baostock', 'endpoint': endpoint, 'params': extra,
                     'fetchedAt': utc_now(), 'license': 'baostock public terms, no token required'})
            s['validEmpty'] += 1
        elif res.classification == SESSION_EXPIRED:
            s['sessionFailed'] += 1
        elif res.classification == TRANSIENT:
            s['transientFailed'] += 1
        else:
            s['permanentFailed'] += 1

    if 'membership' in domains:
        for d in month_ends(ANCHOR_DATE, SCOPE_CEILING):
            shard = os.path.join(bronze, 'membership', d)
            st('membership')
            if already_valid(shard) is not None:
                stats['membership']['skippedVerified'] += 1
                continue
            res, _ = acq.fetch('membership', d, 'query_hs300_stocks', '', start=d)
            handle('membership', res, res.rows, 'query_hs300_stocks', {'date': d}, shard)

    universe: set[str] = set()
    mem_root = os.path.join(bronze, 'membership')
    if os.path.isdir(mem_root):
        for d in sorted(os.listdir(mem_root)):
            pp = os.path.join(mem_root, d, 'payload.json')
            if not os.path.exists(pp):
                continue
            try:
                for r in json.load(open(pp, encoding='utf-8')).get('rows', []):
                    c = str(r.get('code', ''))
                    if '.' in c:
                        universe.add(c.split('.')[1])
            except Exception:  # noqa: BLE001
                continue
    symbols = sorted(universe)
    with open(os.path.join(bronze, 'universe.json'), 'w', encoding='utf-8') as fh:
        json.dump({'symbols': symbols, 'rule': 'union of acquired month-end membership snapshots incl. the anchor',
                   'anchorDate': ANCHOR_DATE}, fh, ensure_ascii=False, indent=2)
        fh.write('\n')
    print(f'universe: {len(symbols)} symbols')

    def bao(sym: str) -> str:
        return ('sh.' if sym.startswith('6') else 'sz.') + sym

    years = list(range(int(WARMWUP_FROM[:4]), int(SCOPE_CEILING[:4]) + 1))

    if 'prices' in domains and not args.skip_prices:
        for s in symbols:
            shard = os.path.join(bronze, 'prices', s)
            st('prices')
            if already_valid(shard) is not None:
                stats['prices']['skippedVerified'] += 1
                continue
            res, _ = acq.fetch('prices', s, 'query_history_k_data_plus', bao(s),
                               fields=PRICE_FIELDS, start=WARMWUP_FROM, end=SCOPE_CEILING)
            handle('prices', res, res.rows, 'query_history_k_data_plus',
                   {'code': bao(s), 'start': WARMWUP_FROM, 'end': SCOPE_CEILING,
                    'frequency': 'd', 'adjustflag': '3'}, shard)

    for dom, endpoint in (('fundamentals', 'query_profit_data'),
                          ('cashflow', 'query_cash_flow_data'),
                          ('dividends', 'query_dividend_data')):
        if dom not in domains:
            continue
        for s in symbols:
            for y in years:
                shard = os.path.join(bronze, dom, s, str(y))
                st(dom)
                if already_valid(shard) is not None:
                    stats[dom]['skippedVerified'] += 1
                    continue
                res, _ = acq.fetch(dom, f'{s}|{y}', endpoint, bao(s), year=str(y))
                handle(dom, res, res.rows, endpoint, {'code': bao(s), 'year': str(y)}, shard)

    for dom, endpoint in (('industry', 'query_stock_industry'), ('basic', 'query_stock_basic')):
        if dom not in domains:
            continue
        for s in symbols:
            shard = os.path.join(bronze, dom, s)
            st(dom)
            if already_valid(shard) is not None:
                stats[dom]['skippedVerified'] += 1
                continue
            res, _ = acq.fetch(dom, s, endpoint, bao(s))
            handle(dom, res, res.rows, endpoint, {'code': bao(s)}, shard)

    if 'benchmark' in domains:
        shard = os.path.join(bronze, 'benchmark', BENCHMARK_SHARD)
        st('benchmark')
        if already_valid(shard) is not None:
            stats['benchmark']['skippedVerified'] += 1
        else:
            res, _ = acq.fetch('benchmark', BENCHMARK_SHARD, 'query_history_k_data_plus', BENCHMARK_CODE,
                               fields='date,code,close,tradestatus', start=WARMWUP_FROM,
                               end=SCOPE_CEILING, frequency='d', adjustflag='3')
            handle('benchmark', res, res.rows, 'query_history_k_data_plus',
                   {'code': BENCHMARK_CODE, 'adjustflag': '3', 'basis': 'price_only_not_total_return'}, shard)

    manifest = {
        'schemaVersion': 'dividend_low_vol_stock_v3.bronze-manifest.v1',
        'runId': args.run_id, 'dataLevel': 'L1', 'gateId': 'G2',
        'scopeCeiling': SCOPE_CEILING, 'holdoutFrom': HOLDOUT_FROM,
        'benchmarkCode': BENCHMARK_CODE, 'benchmarkBasis': 'price_only_not_total_return',
        'provider': {'name': 'baostock', 'credentialsRequired': False, 'paid': False},
        'lifecycle': {'sessionReclassified': True, 'boundedRelogin': True,
                      'permanentNotRetried': True, 'validEmptyDistinct': True},
        'universe': {'count': len(symbols), 'anchorDate': ANCHOR_DATE},
        'domains': stats,
        'attemptLedger': {'path': 'attempts.jsonl', 'entries': len(ledger.read())},
        'finishedAt': utc_now(),
    }
    with open(os.path.join(bronze, 'bronze-manifest.json'), 'w', encoding='utf-8') as fh:
        json.dump(manifest, fh, ensure_ascii=False, indent=2)
        fh.write('\n')

    print(f'bronze acquisition {args.run_id}: {len(symbols)} symbols')
    for d, s in sorted(stats.items()):
        print(f'  {d:<13} fetched={s["fetched"]:>5} validEmpty={s["validEmpty"]:>4} skipped={s["skippedVerified"]:>5} '
              f'sessionFailed={s["sessionFailed"]:>4} transientFailed={s["transientFailed"]:>3} permanentFailed={s["permanentFailed"]:>4}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
