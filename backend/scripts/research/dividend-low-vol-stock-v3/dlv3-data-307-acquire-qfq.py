#!/usr/bin/env python3
"""Acquire a run-owned qfq signal-only corpus for independent E16 reconciliation.

The raw corpus remains the only execution-price source. These rows are never
loaded into execution facts or the cash-dividend ledger; they are an
independent signal-reconciliation source, acquired through the same bounded
BaoStock lifecycle as the other L2 domains.
"""

from __future__ import annotations

import argparse
import json
import os
import sys

from l1_acquisition import (
    OK, VALID_EMPTY, Acquirer, AttemptLedger, BaoStockProvider,
    already_valid, persist,
)

FIELDS = 'date,code,close,adjustflag,tradestatus'


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--run-id', required=True)
    ap.add_argument('--root', required=True)
    ap.add_argument('--from-date', default='2018-01-01')
    ap.add_argument('--to-date', default='2026-09-30')
    args = ap.parse_args()

    bronze = os.path.join(args.root, 'bronze')
    universe_path = os.path.join(bronze, 'universe.json')
    if not os.path.exists(universe_path):
        print('missing bronze/universe.json', file=sys.stderr)
        return 2
    with open(universe_path, encoding='utf-8') as fh:
        symbols = sorted(json.load(fh)['symbols'])

    provider = BaoStockProvider()
    if not provider.login():
        print('BaoStock login failed', file=sys.stderr)
        return 1
    ledger = AttemptLedger(os.path.join(bronze, 'qfq-attempts.jsonl'))
    acquirer = Acquirer(provider, ledger)
    stats = {'expected': len(symbols), 'fetched': 0, 'validEmpty': 0,
             'skippedVerified': 0, 'failed': 0, 'rows': 0}

    def bao(symbol: str) -> str:
        return ('sh.' if symbol.startswith('6') else 'sz.') + symbol

    try:
        for index, symbol in enumerate(symbols, 1):
            shard = os.path.join(bronze, 'qfq-prices', symbol)
            if already_valid(shard) is not None:
                stats['skippedVerified'] += 1
                with open(os.path.join(shard, 'payload.json'), encoding='utf-8') as fh:
                    stats['rows'] += len(json.load(fh).get('rows', []))
                continue
            result, attempt_id = acquirer.fetch(
                'qfq-prices', symbol, 'query_history_k_data_plus', bao(symbol),
                fields=FIELDS, start=args.from_date, end=args.to_date,
                frequency='d', adjustflag='2',
            )
            if result.classification not in (OK, VALID_EMPTY):
                stats['failed'] += 1
                continue
            rows = result.rows
            # BaoStock may mark predecessor / first-listing segments as `3`
            # (unadjusted) even when the query explicitly requests qfq (`2`).
            # Preserve that provider-declared segment and let the independent
            # per-window reconciliation fail it closed; only unknown flags are
            # a malformed response.
            bad = [row for row in rows if str(row.get('adjustflag', '')) not in ('2', '3')]
            if bad:
                stats['failed'] += 1
                continue
            persist(shard, {
                'schemaVersion': 'dividend_low_vol_stock_v3.qfq-signal-shard.v1',
                'symbol': symbol,
                'fields': FIELDS.split(','),
                'rows': rows,
                'valid_empty': result.classification == VALID_EMPTY,
            }, {
                'runId': args.run_id,
                'domain': 'qfq-prices',
                'identity': symbol,
                'provider': 'baostock',
                'endpoint': 'query_history_k_data_plus',
                'adjustflag': '2',
                'responseAdjustflags': sorted({str(row.get('adjustflag', '')) for row in rows}),
                'priceBasis': 'qfq_signal_reconciliation_only',
                'executionEligible': False,
                'attemptId': attempt_id,
            })
            stats['validEmpty' if result.classification == VALID_EMPTY else 'fetched'] += 1
            stats['rows'] += len(rows)
            if index % 25 == 0:
                print(f'  qfq {index}/{len(symbols)} fetched={stats["fetched"]} failed={stats["failed"]}')
    finally:
        try:
            provider.bs.logout()
        except Exception:  # noqa: BLE001
            pass

    materialized = {'expected': len(symbols), 'valid': 0, 'validEmpty': 0,
                    'missing': 0, 'rows': 0}
    for symbol in symbols:
        shard = os.path.join(bronze, 'qfq-prices', symbol)
        if already_valid(shard) is None:
            materialized['missing'] += 1
            continue
        with open(os.path.join(shard, 'payload.json'), encoding='utf-8') as fh:
            payload = json.load(fh)
        rows = payload.get('rows', [])
        materialized['validEmpty' if payload.get('valid_empty') else 'valid'] += 1
        materialized['rows'] += len(rows)

    manifest = {
        'schemaVersion': 'dividend_low_vol_stock_v3.qfq-signal-manifest.v1',
        'runId': args.run_id,
        'window': {'from': args.from_date, 'to': args.to_date},
        'provider': 'baostock',
        'endpoint': 'query_history_k_data_plus',
        'adjustflag': '2',
        'priceBasis': 'qfq_signal_reconciliation_only',
        'executionEligible': False,
        'cashLedgerEligible': False,
        'materializedCorpus': materialized,
        'operationalAttemptLedgerExcludedFromResearchPayload': True,
    }
    with open(os.path.join(bronze, 'qfq-manifest.json'), 'w', encoding='utf-8') as fh:
        json.dump(manifest, fh, ensure_ascii=False, sort_keys=True, indent=2)
        fh.write('\n')
    print(f'qfq acquisition complete: {stats}')
    return 0 if stats['failed'] == 0 and stats['fetched'] + stats['validEmpty'] + stats['skippedVerified'] == stats['expected'] else 1


if __name__ == '__main__':
    sys.exit(main())
