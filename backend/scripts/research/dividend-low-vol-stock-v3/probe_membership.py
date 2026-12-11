#!/usr/bin/env python3
"""
DLV3-101 / DLV3-102: Historical 沪深300000 (HS300) constituent membership probe.

Live HTTP-free probe against baostock's public `query_hs300_stocks` endpoint
(no token required). Captures a content-addressed JSON snapshot per
`decisionDate` so the TypeScript validator can verify it offline.

Outputs:
  backend/data/research/dividend-low-vol-stock-v3/snapshots/membership/cs300/baostock_query_hs300_stocks/<date>/
    payload.json     # raw baostock response (object with rows[])
    metadata.json    # provenance: provider, endpoint, sha256, fetchedAt, decisionDate, updateDate

Exits 0 on full success, 1 on any failure.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

import baostock as bs


REPO_ROOT = Path(__file__).resolve().parents[4]
SNAPSHOT_ROOT = REPO_ROOT / 'backend' / 'data' / 'research' / 'dividend-low-vol-stock-v3' / 'snapshots'


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3] + 'Z'


def sha256_bytes(value: str) -> str:
    return hashlib.sha256(value.encode('utf-8')).hexdigest()


def sha256_json(value: Any) -> str:
    return sha256_bytes(json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2) + '\n')


def probe_one(login_state, decision_date: str) -> Dict[str, Any]:
    """Call baostock.query_hs300_stocks(date=...) and return rows + metadata."""
    rs = bs.query_hs300_stocks(date=decision_date)
    if rs.error_code != '0':
        raise RuntimeError(
            f"baostock query_hs300_stocks({decision_date}) failed: "
            f"err={rs.error_code} msg={rs.error_msg}"
        )
    rows: List[List[str]] = []
    while rs.error_code == '0' and rs.next():
        rows.append(rs.get_row_data())
    if not rows:
        raise RuntimeError(f"baostock returned 0 rows for date={decision_date}")
    if len(rows) != 300:
        # Non-fatal but flagged. We still capture, then decide later.
        pass
    update_date_set = sorted({r[0] for r in rows})
    update_date = update_date_set[0] if len(update_date_set) == 1 else update_date_set
    return {
        'provider': 'baostock',
        'providerVersion': bs.__version__,
        'endpoint': 'query_hs300_stocks',
        'requestedDate': decision_date,
        'fields': list(rs.fields),
        'rowCount': len(rows),
        'rows': rows,
        'effectiveUpdateDate': update_date,
    }


def persist(snapshot_dir: Path, payload: Dict[str, Any], metadata: Dict[str, Any]) -> Dict[str, str]:
    snapshot_dir.mkdir(parents=True, exist_ok=True)
    payload_path = snapshot_dir / 'payload.json'
    metadata_path = snapshot_dir / 'metadata.json'
    payload_text = json.dumps(payload, ensure_ascii=False, sort_keys=True, indent=2) + '\n'
    metadata_text = json.dumps(metadata, ensure_ascii=False, sort_keys=True, indent=2) + '\n'
    payload_path.write_text(payload_text, encoding='utf-8')
    metadata_path.write_text(metadata_text, encoding='utf-8')
    payload_sha = sha256_bytes(payload_text)
    metadata_sha = sha256_bytes(metadata_text)
    return {
        'payload_path': str(payload_path),
        'metadata_path': str(metadata_path),
        'payload_sha256': payload_sha,
        'metadata_sha256': metadata_sha,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description='DLV3-101 historical CSI300 membership probe')
    parser.add_argument(
        '--decision-dates',
        nargs='+',
        default=[
            '2018-06-30', '2018-12-31',
            '2019-06-30', '2019-12-31',
            '2020-06-30', '2020-12-31',
            '2021-06-30', '2021-12-31',
            '2022-06-30', '2022-12-31',
            '2023-06-30', '2023-12-31',
            '2024-06-30', '2024-12-31',
            '2025-06-30', '2025-12-31',
            '2026-06-22',
        ],
        help='Decision dates to capture (YYYY-MM-DD).',
    )
    parser.add_argument(
        '--out-dir',
        type=Path,
        default=SNAPSHOT_ROOT / 'membership' / 'cs300' / 'baostock_query_hs300_stocks',
        help='Output directory for content-addressed snapshots.',
    )
    parser.add_argument(
        '--provider',
        default='baostock',
        help='Provider label written into metadata.',
    )
    parser.add_argument(
        '--expected-row-count',
        type=int,
        default=300,
        help='Expected row count per probe (HS300 = 300).',
    )
    args = parser.parse_args()

    fetched_at = utc_now_iso()
    print(f'DLV3-101 historical CSI300 membership probe')
    print(f'  provider: {args.provider} (baostock {bs.__version__})')
    print(f'  out_dir: {args.out_dir}')
    print(f'  decision_dates: {len(args.decision_dates)}')
    print(f'  fetchedAt: {fetched_at}')

    args.out_dir.mkdir(parents=True, exist_ok=True)

    login = bs.login()
    if login.error_code != '0':
        print(f'  login FAILED: {login.error_msg}')
        return 1

    summary: List[Dict[str, Any]] = []
    failures = 0
    try:
        for date in args.decision_dates:
            try:
                payload = probe_one(login, date)
                row_count = payload['rowCount']
                effective = payload['effectiveUpdateDate']
                if row_count != args.expected_row_count:
                    print(f'  WARN  {date}: rowCount={row_count} (expected {args.expected_row_count}); effective={effective}')
                snapshot_dir = args.out_dir / date
                metadata = {
                    'provider': args.provider,
                    'providerVersion': bs.__version__,
                    'endpoint': 'query_hs300_stocks',
                    'requestedDate': date,
                    'effectiveUpdateDate': effective,
                    'fetchedAt': fetched_at,
                    'expectedRowCount': args.expected_row_count,
                    'actualRowCount': row_count,
                    'sourceUrl': 'http://baostock.com/baostock/index.htm',
                    'contentType': 'application/json',
                    'liveCall': True,
                    'noTokenRequired': True,
                    'notes': 'Effective date is the most recent HS300 rebalance effective on or before requestedDate. The CSI 300 rebalance is semi-annual (around June and December).',
                }
                hashes = persist(snapshot_dir, payload, metadata)
                summary.append({
                    'decisionDate': date,
                    'effectiveUpdateDate': effective,
                    'rowCount': row_count,
                    'payloadSha256': hashes['payload_sha256'],
                    'metadataSha256': hashes['metadata_sha256'],
                    'payloadPath': hashes['payload_path'],
                    'metadataPath': hashes['metadata_path'],
                })
                print(f'  OK    {date}: rowCount={row_count} effective={effective} payloadSha={hashes["payload_sha256"][:16]}...')
            except Exception as e:
                failures += 1
                print(f'  FAIL  {date}: {e}')
    finally:
        bs.logout()

    # Write a global summary
    summary_path = args.out_dir / 'SUMMARY.json'
    summary_doc = {
        'schemaVersion': 'dividend_low_vol_stock_v3.membership.probe.v1',
        'generatedAt': utc_now_iso(),
        'provider': args.provider,
        'endpoint': 'query_hs300_stocks',
        'expectedRowCount': args.expected_row_count,
        'fetchedAt': fetched_at,
        'probeCount': len(args.decision_dates),
        'successCount': len(args.decision_dates) - failures,
        'failureCount': failures,
        'probes': summary,
    }
    summary_path.write_text(json.dumps(summary_doc, ensure_ascii=False, sort_keys=True, indent=2) + '\n', encoding='utf-8')
    print(f'  summary: {summary_path}')
    print(f'  summary sha256: {sha256_json(summary_doc)}')

    if failures > 0:
        print(f'FAIL: {failures} probe(s) failed')
        return 1
    print(f'PASS: DLV3-101 membership probe captured {len(args.decision_dates)} dates')
    return 0


if __name__ == '__main__':
    sys.exit(main())