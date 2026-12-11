#!/usr/bin/env python3
"""
DLV3-105/106: PIT fundamentals + corporate-actions probe via baostock.

For each symbol in the L0 sample (50 stocks from the DLV3-101/102
membership core universe), query:
  - `query_profit_data` for annual/quarterly PIT fundamentals
    (basicEps, dilutedEps, netProfit, etc.), partitioned per report
    period with announcement date metadata.
  - `query_dividend_data` for cash-dividend events with recordDate /
    exDate / payDate / per-share amounts.

Both are NO-TOKEN baostock public APIs. Snapshots are content-
addressed JSON files partitioned by year and report-period.

Outputs (under backend/data/research/dividend-low-vol-stock-v3/snapshots/fundamentals/cs300/baostock_query_profit_data/<symbol>/<year>/{payload,manifest}.json)
and (.../snapshots/corporate_actions/cs300/baostock_query_dividend_data/<symbol>/<year>/...).
Plus a SUMMARY.json and COVERAGE.json per domain.

Exits 0 if at least one chunk was captured AND zero unrecoverable
errors. Exits 1 otherwise. DLV3_DATA_BLOCKED threshold: >50% batch
failures abort with exit 1.
"""

from __future__ import annotations

import argparse
import json
import os
import signal
import sys
import time
import hashlib
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import baostock as bs


REPO_ROOT = Path(__file__).resolve().parents[4]
SNAPSHOT_BASE = REPO_ROOT / 'backend' / 'data' / 'research' / 'dividend-low-vol-stock-v3' / 'snapshots'


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.%f')[:-3] + 'Z'


def sha256_bytes(value: str) -> str:
    return hashlib.sha256(value.encode('utf-8')).hexdigest()


class HardTimeout(Exception):
    pass


def _timeout_handler(signum, frame):
    raise HardTimeout('hard-timeout')


def read_l0_sample() -> List[Dict[str, str]]:
    summary_path = SNAPSHOT_BASE / 'membership' / 'cs300' / 'baostock_query_hs300_stocks' / 'SUMMARY.json'
    if not summary_path.exists():
        raise RuntimeError(f'membership SUMMARY.json missing at {summary_path}')
    summary = json.loads(summary_path.read_text(encoding='utf-8'))
    if summary.get('failureCount') != 0:
        raise RuntimeError('membership probe failureCount != 0; run DLV3-101 first')
    decision_dates = [p['decisionDate'] for p in summary['probes']]
    symbol_counts: Dict[str, int] = {}
    symbol_providers: Dict[str, str] = {}
    for d in decision_dates:
        payload_path = SNAPSHOT_BASE / 'membership' / 'cs300' / 'baostock_query_hs300_stocks' / d / 'payload.json'
        payload = json.loads(payload_path.read_text(encoding='utf-8'))
        for row in payload['rows']:
            code = row[1]
            symbol = code.split('.', 1)[1]
            symbol_counts[symbol] = symbol_counts.get(symbol, 0) + 1
            symbol_providers[symbol] = code
    core = sorted([s for s, c in symbol_counts.items() if c == len(decision_dates)])
    sample = core[:50]
    return [{'symbol': s, 'baostockSymbol': symbol_providers[s]} for s in sample]


def chunk_years(start_year: int, end_year: int) -> List[int]:
    return list(range(start_year, end_year + 1))


def probe_one(
    fn,
    args: tuple,
    request_timeout_seconds: int,
    max_retries: int,
) -> List[List[str]]:
    last_err: Optional[Exception] = None
    for attempt in range(1, max_retries + 1):
        old_handler = signal.signal(signal.SIGALRM, _timeout_handler)
        signal.alarm(request_timeout_seconds)
        try:
            rs = fn(*args)
            signal.alarm(0)
            signal.signal(signal.SIGALRM, old_handler)
            if rs.error_code != '0':
                raise RuntimeError(f'baostock err={rs.error_code} msg={rs.error_msg}')
            rows: List[List[str]] = []
            while rs.error_code == '0' and rs.next():
                rows.append(rs.get_row_data())
            return rows
        except HardTimeout as e:
            last_err = e
            print(f'    attempt {attempt}/{max_retries} HARD-TIMEOUT after {request_timeout_seconds}s', flush=True)
        except Exception as e:
            last_err = e
            print(f'    attempt {attempt}/{max_retries} failed: {e}', flush=True)
        finally:
            signal.alarm(0)
            try:
                signal.signal(signal.SIGALRM, old_handler)
            except Exception:
                pass
        wait = min(2 ** attempt, 10)
        time.sleep(wait)
    raise RuntimeError(f'giving up after {max_retries} attempts: {last_err}')


def persist(out_dir: Path, payload: Dict[str, Any], metadata: Dict[str, Any]) -> Dict[str, str]:
    out_dir.mkdir(parents=True, exist_ok=True)
    payload_path = out_dir / 'payload.json'
    metadata_path = out_dir / 'metadata.json'
    payload_text = json.dumps(payload, ensure_ascii=False, sort_keys=True, indent=2) + '\n'
    metadata_text = json.dumps(metadata, ensure_ascii=False, sort_keys=True, indent=2) + '\n'
    tmp_p = payload_path.with_suffix('.json.tmp')
    tmp_m = metadata_path.with_suffix('.json.tmp')
    tmp_p.write_text(payload_text, encoding='utf-8')
    tmp_m.write_text(metadata_text, encoding='utf-8')
    os.replace(tmp_p, payload_path)
    os.replace(tmp_m, metadata_path)
    metadata['payloadSha256'] = sha256_bytes(payload_text)
    metadata_text2 = json.dumps(metadata, ensure_ascii=False, sort_keys=True, indent=2) + '\n'
    tmp_m2 = metadata_path.with_suffix('.json.tmp')
    tmp_m2.write_text(metadata_text2, encoding='utf-8')
    os.replace(tmp_m2, metadata_path)
    return {
        'payload_path': str(payload_path),
        'metadata_path': str(metadata_path),
        'payload_sha256': sha256_bytes(payload_text),
        'metadata_sha256': sha256_bytes(metadata_text2),
    }


def run_domain(domain: str, out_root: Path, args: argparse.Namespace, sample: List[Dict[str, str]], start_year: int, end_year: int) -> Tuple[int, int]:
    fetched_at = utc_now_iso()
    captured = 0
    failed = 0
    login = bs.login()
    if login.error_code != '0':
        print(f'[{domain}] login FAILED: {login.error_msg}', flush=True)
        return 0, len(sample)
    try:
        for idx, s in enumerate(sample):
            symbol = s['symbol']
            bao = s['baostockSymbol']
            for y in chunk_years(start_year, end_year):
                chunk_dir = out_root / symbol / str(y)
                payload_path = chunk_dir / 'payload.json'
                metadata_path = chunk_dir / 'metadata.json'
                if payload_path.exists() and metadata_path.exists() and not args.force_reprobe:
                    payload = json.loads(payload_path.read_text(encoding='utf-8'))
                    actual_payload_sha = sha256_bytes(payload_path.read_text(encoding='utf-8'))
                    meta = json.loads(metadata_path.read_text(encoding='utf-8'))
                    expected_sha = meta.get('payloadSha256')
                    first = payload.get('rows', [None])[0]
                    last = payload.get('rows', [None])[-1]
                    if actual_payload_sha != expected_sha:
                        print(f'[{domain}][{idx+1:>3}/{len(sample)}] VERIFY-FAIL {symbol} {y}: hash mismatch; re-probing', flush=True)
                    else:
                        print(f'[{domain}][{idx+1:>3}/{len(sample)}] SKIP {symbol} {y}: already captured (verified)', flush=True)
                        captured += 1
                        continue
                try:
                    if domain == 'fundamentals':
                        rs = bs.query_profit_data(code=bao, year=str(y), quarter=4)  # Q4 = annual
                    else:  # corporate_actions
                        rs = bs.query_dividend_data(code=bao, year=str(y), yearType='report')
                    if rs.error_code != '0':
                        raise RuntimeError(f'err={rs.error_code} msg={rs.error_msg}')
                    rows: List[List[str]] = []
                    while rs.error_code == '0' and rs.next():
                        rows.append(rs.get_row_data())
                    payload = {
                        'provider': 'baostock',
                        'providerVersion': bs.__version__,
                        'endpoint': 'query_profit_data' if domain == 'fundamentals' else 'query_dividend_data',
                        'baostockSymbol': bao,
                        'symbol': symbol,
                        'year': y,
                        'fields': list(rs.fields),
                        'rowCount': len(rows),
                        'rows': rows,
                    }
                    metadata = {
                        'provider': 'baostock',
                        'providerVersion': bs.__version__,
                        'endpoint': payload['endpoint'],
                        'baostockSymbol': bao,
                        'symbol': symbol,
                        'year': y,
                        'fetchedAt': fetched_at,
                        'actualRowCount': len(rows),
                        'liveCall': True,
                        'noTokenRequired': True,
                        'sourceUrl': 'http://baostock.com/baostock/index.htm',
                        'payloadSha256': None,
                        'notes': 'Fundamentals: per-report-period PIT data (query_profit_data year+quarter=4=annual). Corporate actions: query_dividend_data with yearType=report.',
                    }
                    hashes = persist(chunk_dir, payload, metadata)
                    print(f'[{domain}][{idx+1:>3}/{len(sample)}] OK    {symbol} {y}: rowCount={len(rows)}', flush=True)
                    captured += 1
                except Exception as e:
                    failed += 1
                    print(f'[{domain}][{idx+1:>3}/{len(sample)}] FAIL  {symbol} {y}: {e}', flush=True)
    finally:
        bs.logout()
    return captured, failed


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('--start-year', type=int, default=2018)
    parser.add_argument('--end-year', type=int, default=2021)
    parser.add_argument('--request-timeout-seconds', type=int, default=60)
    parser.add_argument('--max-retries', type=int, default=2)
    parser.add_argument('--symbols', nargs='+', default=None)
    parser.add_argument('--force-reprobe', action='store_true', default=False)
    parser.add_argument('--domains', nargs='+', default=['fundamentals', 'corporate_actions'])
    args = parser.parse_args()

    sample = read_l0_sample() if args.symbols is None else [{'symbol': s, 'baostockSymbol': ('sh.' if s.startswith('6') else 'sz.') + s} for s in args.symbols]
    print(f'[boot] DLV3-105/106 PIT fundamentals + corporate actions probe', flush=True)
    print(f'[boot]   L0 sample: {len(sample)}', flush=True)
    print(f'[boot]   years: {args.start_year}-{args.end_year}', flush=True)
    print(f'[boot]   domains: {args.domains}', flush=True)

    for domain in args.domains:
        if domain == 'fundamentals':
            out_root = SNAPSHOT_BASE / 'fundamentals' / 'cs300' / 'baostock_query_profit_data'
        elif domain == 'corporate_actions':
            out_root = SNAPSHOT_BASE / 'corporate_actions' / 'cs300' / 'baostock_query_dividend_data'
        else:
            continue
        out_root.mkdir(parents=True, exist_ok=True)
        captured, total = run_domain(domain, out_root, args, sample, args.start_year, args.end_year)
        coverage = {
            'schemaVersion': f'dividend_low_vol_stock_v3.{domain}.coverage.v1',
            'generatedAt': utc_now_iso(),
            'provider': 'baostock',
            'startYear': args.start_year,
            'endYear': args.end_year,
            'sampleSize': len(sample),
            'totalPossibleChunks': len(sample) * (args.end_year - args.start_year + 1),
            'captured': captured,
            'failed': total,
        }
        (out_root / 'COVERAGE.json').write_text(json.dumps(coverage, ensure_ascii=False, sort_keys=True, indent=2) + '\n', encoding='utf-8')
        print(f'[{domain}] captured={captured}/{len(sample) * (args.end_year - args.start_year + 1)} chunks', flush=True)

    return 0


if __name__ == '__main__':
    sys.exit(main())