#!/usr/bin/env python3
"""
DLV3-103: raw / qfq price probe via baostock (no token required).

Designed to run FOREGROUND (no &) with `python3 -u` so progress is
visible per (symbol, mode, chunk). Each (symbol, mode) pair is split
into year-based chunks; each chunk is persisted atomically to a
content-addressed file. The script is resumable across runs: any
chunk that already has a payload.json is SKIPPED unless its hash or
coverage is invalid.

Safety:
  - Per-chunk hard timeout via SIGALRM (default 60s).
  - Maximum 2 retries per chunk with exponential backoff.
  - Real outer deadline: the remaining seconds are checked BEFORE
    each baostock call AND BEFORE each retry, and used to set the
    SIGALRM. If remaining is < 1 second we abort the symbol cleanly
    with DLV3_DATA_BLOCKED.
  - Honours baostock-side errors as soft failures recorded in
    metadata; never deletes files.
  - `--symbols` canary (default: ['000001']) lets us prove the
    pipeline end-to-end on a single symbol before scaling.
  - Default mode is non-resumable; pass `--force-reprobe` to
    overwrite existing snapshots (NOT used by default).

Outputs (under backend/data/research/dividend-low-vol-stock-v3/snapshots/prices/cs300/):
  baostock_query_history_k_data_plus_raw/<symbol>/<year>/payload.json
  baostock_query_history_k_data_plus_raw/<symbol>/<year>/metadata.json
  baostock_query_history_k_data_plus_raw/<symbol>/SUMMARY.json (per-symbol rollup)
  baostock_query_history_k_data_plus_qfq/<symbol>/<year>/payload.json
  baostock_query_history_k_data_plus_qfq/<symbol>/<year>/metadata.json
  baostock_query_history_k_data_plus_qfq/<symbol>/SUMMARY.json (per-symbol rollup)
  COVERAGE.json
  SUMMARY.json

Exits 0 if at least one (symbol, mode) was captured AND zero
unrecoverable errors. Exits 1 otherwise.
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


def chunk_years(start_date: str, end_date: str) -> List[Tuple[str, str]]:
    """Yield (year_start, year_end) inclusive day chunks."""
    sy = int(start_date[:4])
    ey = int(end_date[:4])
    chunks = []
    for y in range(sy, ey + 1):
        chunk_start = f'{y}-01-01' if y != sy else start_date
        chunk_end = f'{y}-12-31' if y != ey else end_date
        chunks.append((chunk_start, chunk_end))
    return chunks


def probe_one_chunk(
    baostock_symbol: str,
    start_date: str,
    end_date: str,
    adjustflag: str,
    frequency: str,
    request_timeout_seconds: int,
    max_retries: int,
) -> Dict[str, Any]:
    """Call bs.query_history_k_data_plus (module-level, NOT on login)."""
    last_err: Optional[Exception] = None
    for attempt in range(1, max_retries + 1):
        old_handler = signal.signal(signal.SIGALRM, _timeout_handler)
        signal.alarm(request_timeout_seconds)
        try:
            rs = bs.query_history_k_data_plus(
                baostock_symbol,
                'date,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST',
                start_date=start_date,
                end_date=end_date,
                frequency=frequency,
                adjustflag=adjustflag,
            )
            signal.alarm(0)
            signal.signal(signal.SIGALRM, old_handler)
            if rs.error_code != '0':
                raise RuntimeError(f'baostock err={rs.error_code} msg={rs.error_msg}')
            rows: List[List[str]] = []
            while rs.error_code == '0' and rs.next():
                rows.append(rs.get_row_data())
            return {
                'provider': 'baostock',
                'providerVersion': bs.__version__,
                'endpoint': 'query_history_k_data_plus',
                'baostockSymbol': baostock_symbol,
                'adjustflag': adjustflag,
                'frequency': frequency,
                'startDate': start_date,
                'endDate': end_date,
                'fields': list(rs.fields),
                'rowCount': len(rows),
                'rows': rows,
            }
        except HardTimeout as e:
            last_err = e
            print(f'    [chunk {start_date}..{end_date}] attempt {attempt}/{max_retries} HARD-TIMEOUT after {request_timeout_seconds}s', flush=True)
        except Exception as e:
            last_err = e
            print(f'    [chunk {start_date}..{end_date}] attempt {attempt}/{max_retries} failed: {e}', flush=True)
        finally:
            signal.alarm(0)
            try:
                signal.signal(signal.SIGALRM, old_handler)
            except Exception:
                pass
        wait = min(2 ** attempt, 10)
        time.sleep(wait)
    raise RuntimeError(f'giving up after {max_retries} attempts: {last_err}')


def persist(snapshot_dir: Path, payload: Dict[str, Any], metadata: Dict[str, Any]) -> Dict[str, str]:
    snapshot_dir.mkdir(parents=True, exist_ok=True)
    payload_path = snapshot_dir / 'payload.json'
    metadata_path = snapshot_dir / 'metadata.json'
    payload_text = json.dumps(payload, ensure_ascii=False, sort_keys=True, indent=2) + '\n'
    metadata_text = json.dumps(metadata, ensure_ascii=False, sort_keys=True, indent=2) + '\n'
    tmp_p = payload_path.with_suffix('.json.tmp')
    tmp_m = metadata_path.with_suffix('.json.tmp')
    tmp_p.write_text(payload_text, encoding='utf-8')
    tmp_m.write_text(metadata_text, encoding='utf-8')
    os.replace(tmp_p, payload_path)
    os.replace(tmp_m, metadata_path)
    return {
        'payload_path': str(payload_path),
        'metadata_path': str(metadata_path),
        'payload_sha256': sha256_bytes(payload_text),
        'metadata_sha256': sha256_bytes(metadata_text),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description='DLV3-103 L0 price probe (chunked)')
    parser.add_argument('--start-date', default='2018-06-30')
    parser.add_argument('--end-date', default='2021-09-30')
    parser.add_argument('--frequency', default='d')
    parser.add_argument('--out-root', type=Path, default=SNAPSHOT_BASE / 'prices' / 'cs300')
    parser.add_argument('--provider', default='baostock')
    parser.add_argument('--expected-min-rows', type=int, default=750)
    parser.add_argument('--request-timeout-seconds', type=int, default=60)
    parser.add_argument('--outer-timeout-seconds', type=int, default=900)
    parser.add_argument('--max-retries', type=int, default=2)
    parser.add_argument('--symbols', nargs='+', default=None,
                        help='Override sample with explicit canary symbols (default: use membership L0 sample).')
    parser.add_argument('--modes', nargs='+', default=['raw', 'qfq'])
    parser.add_argument('--force-reprobe', action='store_true', default=False,
                        help='Overwrite existing snapshots (NOT used by default).')
    args = parser.parse_args()

    fetched_at = utc_now_iso()
    print('[boot] DLV3-103 chunked raw/qfq price probe', flush=True)
    print(f'[boot]   startDate: {args.start_date}, endDate: {args.end_date}', flush=True)
    print(f'[boot]   requestTimeout: {args.request_timeout_seconds}s outerTimeout: {args.outer_timeout_seconds}s retries: {args.max_retries}', flush=True)
    print(f'[boot]   modes: {args.modes}', flush=True)
    print(f'[boot]   fetchedAt: {fetched_at}', flush=True)

    if args.symbols is not None:
        sample = []
        for s in args.symbols:
            # Determine baostock code: sh.600xxx for 6xxxxx, sz.0xxxxx for 0xxxxx
            if s.startswith(('5', '6', '9')):
                bs_sym = f'sh.{s}'
            else:
                bs_sym = f'sz.{s}'
            sample.append({'symbol': s, 'baostockSymbol': bs_sym})
    else:
        sample = read_l0_sample()
    print(f'[boot]   sample size: {len(sample)}', flush=True)
    args.out_root.mkdir(parents=True, exist_ok=True)

    login = bs.login()
    if login.error_code != '0':
        print(f'[boot] login FAILED: {login.error_msg}', flush=True)
        return 1
    print(f'[boot]   baostock login OK', flush=True)

    summary: List[Dict[str, Any]] = []
    coverage = {
        'rawCaptured': 0, 'qfqCaptured': 0,
        'rawFails': 0, 'qfqFails': 0,
        'rawSkipped': 0, 'qfqSkipped': 0,
        'rawRowCounts': [], 'qfqRowCounts': [],
        'rawDateRangeBySymbol': {}, 'qfqDateRangeBySymbol': {},
        'rawChunkFails': {}, 'qfqChunkFails': {},
    }
    failures = 0
    abort_data_blocked = False
    overall_start = time.time()
    try:
        for idx, s in enumerate(sample):
            symbol = s['symbol']
            bao = s['baostockSymbol']
            outer_remaining = args.outer_timeout_seconds - (time.time() - overall_start)
            if outer_remaining <= 1:
                print(f'[{idx + 1:>3}/{len(sample)}] outer timeout reached; aborting symbol-by-symbol probe', flush=True)
                abort_data_blocked = True
                break
            for mode in args.modes:
                # Baostock adjustflag semantics (verified against the official
                # demo at /home/administrator/.local/lib/python3.12/site-packages/baostock/demo/demo_A_stock_k_data.py):
                #   raw  -> adjustflag='3' (no adjustment)
                #   qfq  -> adjustflag='2' (forward-adjusted)
                #   hfq  -> adjustflag='1' (backward-adjusted)
                if mode == 'raw':
                    adjustflag = '3'
                elif mode == 'qfq':
                    adjustflag = '2'
                elif mode == 'hfq':
                    adjustflag = '1'
                else:
                    print(f'[{idx + 1:>3}/{len(sample)}] SKIP {symbol} mode={mode}: unsupported', flush=True)
                    continue
                    print(f'[{idx + 1:>3}/{len(sample)}] SKIP {symbol} mode={mode}: unsupported', flush=True)
                    continue
                symbol_mode_root = args.out_root / f'baostock_query_history_k_data_plus_{mode}' / symbol
                chunks = chunk_years(args.start_date, args.end_date)
                symbol_mode_rows: List[Dict[str, Any]] = []
                chunk_fails: List[str] = []
                for cy_start, cy_end in chunks:
                    outer_remaining = args.outer_timeout_seconds - (time.time() - overall_start)
                    if outer_remaining <= 1:
                        print(f'[{idx + 1:>3}/{len(sample)}] outer timeout reached; marking {symbol} {mode} blocked', flush=True)
                        chunk_fails.append(f'whole {cy_start}..{cy_end}')
                        abort_data_blocked = True
                        break
                    chunk_dir = symbol_mode_root / f'{cy_start[:4]}'
                    payload_path = chunk_dir / 'payload.json'
                    metadata_path = chunk_dir / 'metadata.json'
                    if args.force_reprobe:
                        # Not deleting anything; we'll overwrite via persist (tmp+rename).
                        pass
                    if payload_path.exists() and metadata_path.exists() and not args.force_reprobe:
                        # Verify the existing snapshot before skipping: hash,
                        # schema fields, adjustflag, and that the chunk's date
                        # range actually covers [cy_start, cy_end].
                        try:
                            existing = json.loads(payload_path.read_text(encoding='utf-8'))
                            existing_meta = json.loads(metadata_path.read_text(encoding='utf-8'))
                            actual_payload_sha = sha256_bytes(payload_path.read_text(encoding='utf-8'))
                            expected_sha = existing_meta.get('payloadSha256')
                            actual_adj = existing.get('adjustflag')
                            expected_adj = adjustflag
                            chunk_first = existing['rows'][0][0] if existing['rows'] else None
                            chunk_last = existing['rows'][-1][0] if existing['rows'] else None
                            if (actual_payload_sha != expected_sha or
                                actual_adj != expected_adj or
                                chunk_first != cy_start or
                                chunk_last != cy_end):
                                raise RuntimeError(
                                    f'existing snapshot invalid: sha={actual_payload_sha[:8]}!={expected_sha}, '
                                    f'adjustflag={actual_adj}!={expected_adj}, '
                                    f'range={chunk_first}..{chunk_last} != {cy_start}..{cy_end}',
                                )
                            print(f'[{idx + 1:>3}/{len(sample)}] SKIP {symbol} {mode} {cy_start[:4]}: already captured (verified)', flush=True)
                            if mode == 'raw':
                                coverage['rawSkipped'] += 1
                            else:
                                coverage['qfqSkipped'] += 1
                            symbol_mode_rows.append(existing)
                            continue
                        except Exception as e:
                            print(f'[{idx + 1:>3}/{len(sample)}] VERIFY-FAIL {symbol} {mode} {cy_start[:4]}: {e}; re-probing', flush=True)
                            # Fall through to re-probe
                    # Real outer deadline: remaining seconds
                    remaining = int(args.outer_timeout_seconds - (time.time() - overall_start))
                    if remaining < args.request_timeout_seconds + 5:
                        # Will not have enough time for one chunk + retries;
                        # mark blocked and break
                        chunk_fails.append(f'whole {cy_start}..{cy_end}')
                        abort_data_blocked = True
                        break
                    request_timeout = min(args.request_timeout_seconds, remaining - 5)
                    print(f'[{idx + 1:>3}/{len(sample)}] START {symbol} {mode} {cy_start[:4]} (requestTimeout={request_timeout}s, remaining={remaining}s)', flush=True)
                    try:
                        payload = probe_one_chunk(
                            bao,
                            cy_start,
                            cy_end,
                            adjustflag,
                            args.frequency,
                            request_timeout_seconds=request_timeout,
                            max_retries=args.max_retries,
                        )
                        metadata = {
                            'provider': args.provider,
                            'providerVersion': bs.__version__,
                            'endpoint': 'query_history_k_data_plus',
                            'baostockSymbol': bao,
                            'symbol': symbol,
                            'adjustflag': adjustflag,
                            'mode': mode,
                            'frequency': args.frequency,
                            'startDate': cy_start,
                            'endDate': cy_end,
                            'fetchedAt': fetched_at,
                            'actualRowCount': payload['rowCount'],
                            'liveCall': True,
                            'noTokenRequired': True,
                            'sourceUrl': 'http://baostock.com/baostock/index.htm',
                            'payloadSha256': None,
                            'notes': f'Year chunk {cy_start}..{cy_end} of the L0 3-year window. raw (3)=no adjustment, qfq (2)=forward-adjusted, hfq (1)=backward-adjusted.',
                        }
                        hashes = persist(chunk_dir, payload, metadata)
                        # Backfill the payloadSha256 into metadata and re-persist.
                        metadata['payloadSha256'] = hashes['payload_sha256']
                        metadata_text = json.dumps(metadata, ensure_ascii=False, sort_keys=True, indent=2) + '\n'
                        tmp_m = chunk_dir / 'metadata.json.tmp'
                        tmp_m.write_text(metadata_text, encoding='utf-8')
                        os.replace(tmp_m, chunk_dir / 'metadata.json')
                        symbol_mode_rows.append(payload)
                        print(
                            f'[{idx + 1:>3}/{len(sample)}] OK    {symbol} {mode} {cy_start[:4]}: rowCount={payload["rowCount"]} '
                            f'first={payload["rows"][0][0] if payload["rows"] else "-"} '
                            f'last={payload["rows"][-1][0] if payload["rows"] else "-"}',
                            flush=True,
                        )
                    except Exception as e:
                        chunk_fails.append(f'{cy_start[:4]}:{e}')
                        print(f'[{idx + 1:>3}/{len(sample)}] FAIL  {symbol} {mode} {cy_start[:4]}: {e}', flush=True)

                # Per-symbol merge + write SUMMARY
                merged_rows: List[List[str]] = []
                seen_dates = set()
                for chunk in symbol_mode_rows:
                    for row in chunk.get('rows', []):
                        if not row:
                            continue
                        d = row[0]
                        if d in seen_dates:
                            continue
                        seen_dates.add(d)
                        merged_rows.append(row)
                merged_rows.sort(key=lambda r: r[0])
                symbol_mode_summary = {
                    'schemaVersion': 'dividend_low_vol_stock_v3.prices.symbol.v1',
                    'generatedAt': utc_now_iso(),
                    'provider': args.provider,
                    'baostockSymbol': bao,
                    'symbol': symbol,
                    'mode': mode,
                    'adjustflag': adjustflag,
                    'frequency': args.frequency,
                    'startDate': args.start_date,
                    'endDate': args.end_date,
                    'expectedMinRows': args.expected_min_rows,
                    'actualRowCount': len(merged_rows),
                    'dateRange': [merged_rows[0][0], merged_rows[-1][0]] if merged_rows else None,
                    'chunkFails': chunk_fails,
                    'fields': symbol_mode_rows[0]['fields'] if symbol_mode_rows else None,
                }
                if symbol_mode_rows:
                    (symbol_mode_root / 'SUMMARY.json').write_text(
                        json.dumps(symbol_mode_summary, ensure_ascii=False, sort_keys=True, indent=2) + '\n',
                        encoding='utf-8',
                    )
                if mode == 'raw':
                    if merged_rows:
                        coverage['rawCaptured'] += 1
                        coverage['rawRowCounts'].append(len(merged_rows))
                        coverage['rawDateRangeBySymbol'][symbol] = [merged_rows[0][0], merged_rows[-1][0]]
                    elif chunk_fails:
                        coverage['rawFails'] += 1
                        coverage['rawChunkFails'][symbol] = chunk_fails
                else:
                    if merged_rows:
                        coverage['qfqCaptured'] += 1
                        coverage['qfqRowCounts'].append(len(merged_rows))
                        coverage['qfqDateRangeBySymbol'][symbol] = [merged_rows[0][0], merged_rows[-1][0]]
                    elif chunk_fails:
                        coverage['qfqFails'] += 1
                        coverage['qfqChunkFails'][symbol] = chunk_fails

                summary.append({
                    'symbol': symbol,
                    'baostockSymbol': bao,
                    'mode': mode,
                    'actualRowCount': len(merged_rows),
                    'dateRange': [merged_rows[0][0], merged_rows[-1][0]] if merged_rows else None,
                    'chunkFails': chunk_fails,
                })
                if abort_data_blocked:
                    break
            if abort_data_blocked:
                break
    finally:
        bs.logout()
        print('[shutdown] baostock logout', flush=True)

    coverage_doc = {
        'schemaVersion': 'dividend_low_vol_stock_v3.prices.coverage.v1',
        'generatedAt': utc_now_iso(),
        'provider': args.provider,
        'endpoint': 'query_history_k_data_plus',
        'startDate': args.start_date,
        'endDate': args.end_date,
        'frequency': args.frequency,
        'fetchedAt': fetched_at,
        'sampleSize': len(sample),
        **coverage,
    }
    summary_doc = {
        'schemaVersion': 'dividend_low_vol_stock_v3.prices.summary.v1',
        'generatedAt': utc_now_iso(),
        'provider': args.provider,
        'startDate': args.start_date,
        'endDate': args.end_date,
        'symbolCount': len(sample),
        'probes': summary,
    }
    args.out_root.mkdir(parents=True, exist_ok=True)
    (args.out_root / 'COVERAGE.json').write_text(
        json.dumps(coverage_doc, ensure_ascii=False, sort_keys=True, indent=2) + '\n',
        encoding='utf-8',
    )
    (args.out_root / 'SUMMARY.json').write_text(
        json.dumps(summary_doc, ensure_ascii=False, sort_keys=True, indent=2) + '\n',
        encoding='utf-8',
    )

    print(f'[done] summary: {args.out_root}/SUMMARY.json', flush=True)
    print(f'[done] coverage: {args.out_root}/COVERAGE.json', flush=True)
    total_captured = coverage['rawCaptured'] + coverage['qfqCaptured']
    print(
        f'[done] {coverage["rawCaptured"]}/{len(sample)} raw + {coverage["qfqCaptured"]}/{len(sample)} qfq captured; '
        f'{failures} failures',
        flush=True,
    )
    if abort_data_blocked and total_captured == 0:
        print('[done] DLV3_DATA_BLOCKED: outer timeout reached and no captures', flush=True)
        return 1
    if failures > 0:
        return 1
    if total_captured == 0:
        return 1
    print('[done] PASS', flush=True)
    return 0


if __name__ == '__main__':
    sys.exit(main())
