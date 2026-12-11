"""Offline chart source qualification. No network or application imports."""
import argparse
import hashlib
import json
import math
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

MAX_BYTES = 4 * 1024 * 1024


def finite(x):
    if isinstance(x, bool) or not isinstance(x, (int, float)) or not math.isfinite(x):
        raise ValueError('invalid numeric value')
    return x


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON key")
        result[key] = value
    return result


def qualify(raw, symbol, expected_sha):
    if symbol not in ('QQQ', 'SPY'):
        raise ValueError('unlisted symbol')
    if len(raw) > MAX_BYTES or hashlib.sha256(raw).hexdigest() != expected_sha:
        raise ValueError('source bytes or identity')
    data = json.loads(raw, object_pairs_hook=unique_object, parse_constant=lambda v: (_ for _ in ()).throw(ValueError(v)))
    chart = data['chart']
    if chart.get('error') is not None or len(chart['result']) != 1:
        raise ValueError('chart result')
    result = chart['result'][0]
    meta = result['meta']
    if meta['symbol'] != symbol or meta['currency'] != 'USD':
        raise ValueError('instrument identity')
    if meta['exchangeTimezoneName'] != 'America/New_York' or not meta.get('exchangeName'):
        raise ValueError('exchange identity')
    tz = ZoneInfo(meta['exchangeTimezoneName'])
    timestamps = result['timestamp']
    quotes = result['indicators']['quote']
    if not timestamps or len(quotes) != 1:
        raise ValueError('empty or ambiguous quotes')
    q = quotes[0]
    if any(len(q[k]) != len(timestamps) for k in ('open', 'high', 'low', 'close', 'volume')):
        raise ValueError('array lengths')
    rows = []
    last = ''
    for i, timestamp in enumerate(timestamps):
        finite(timestamp)
        session = datetime.fromtimestamp(timestamp, tz).date().isoformat()
        if not '2014-01-01' <= session < '2016-01-01' or session <= last:
            raise ValueError('session order or boundary')
        values = {k: finite(q[k][i]) for k in ('open', 'high', 'low', 'close', 'volume')}
        if min(values[k] for k in ('open', 'high', 'low', 'close')) <= 0 or values['volume'] < 0:
            raise ValueError('nonpositive price or negative volume')
        if not values['low'] <= min(values['open'], values['close']) <= max(values['open'], values['close']) <= values['high']:
            raise ValueError('OHLC envelope')
        rows.append(dict(session=session, symbol=symbol, **values))
        last = session
    events = []
    seen = set()
    for kind, entries in result.get('events', {}).items():
        if kind not in ('dividends', 'splits'):
            raise ValueError('unknown event type')
        for key, event in entries.items():
            stamp = finite(event['date'])
            if str(stamp) != key:
                raise ValueError('event identity date mismatch')
            session = datetime.fromtimestamp(stamp, tz).date().isoformat()
            identity = (kind, session)
            if identity in seen or not '2014-01-01' <= session < '2016-01-01':
                raise ValueError('event duplicate or boundary')
            seen.add(identity)
            if kind == 'dividends':
                if finite(event['amount']) < 0:
                    raise ValueError('negative dividend')
            elif finite(event['numerator']) <= 0 or finite(event['denominator']) <= 0:
                raise ValueError('invalid split')
            events.append(dict(kind=kind, session=session, source_id=key, fields=event))
    return {'symbol': symbol, 'rows': rows, 'events': events,
            'source_sha256': expected_sha, 'evidence': 'SOURCE_OBSERVATION_ONLY',
            'limitations': ['CALENDAR_NOT_VERIFIED', 'RAW_PRICE_SEMANTICS_NOT_VERIFIED',
                            'PAY_DATE_MISSING', 'EVENT_COMPLETENESS_NOT_VERIFIED']}


def main():
    p = argparse.ArgumentParser()
    p.add_argument('--raw', required=True)
    p.add_argument('--symbol', required=True)
    p.add_argument('--sha256', required=True)
    p.add_argument('--out', required=True)
    args = p.parse_args()
    if not Path(args.out).resolve().is_relative_to('/work'):
        raise ValueError('output must be /work')
    raw = Path(args.raw).read_bytes()
    report = qualify(raw, args.symbol, args.sha256)
    out = Path(args.out)
    out.mkdir(exist_ok=False)
    (out / 'raw.json').write_bytes(raw)
    (out / 'qualification.json').write_text(json.dumps(report, sort_keys=True, allow_nan=False) + '\n')
    print(json.dumps({'symbol': args.symbol, 'rows': len(report['rows']), 'sha256': args.sha256}))


if __name__ == '__main__':
    main()
