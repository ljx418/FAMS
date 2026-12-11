"""Offline exact-byte Tiingo observation checks. Never asserts full data acceptance."""
import argparse
from datetime import date
from decimal import Decimal
import json
from pathlib import Path
import re
import unicodedata
from urllib.parse import parse_qs, urlsplit
from tiingo_live_authority import fixed_request, loads, sha, require

def iso(value):
    require(isinstance(value, str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}', value), 'DATE')
    return date.fromisoformat(value).isoformat()

def number(value, positive=False):
    require(type(value) in (int, float, str, Decimal), 'NUMBER')
    n = Decimal(str(value))
    require(n.is_finite() and (n > 0 if positive else n >= 0), 'NUMBER_RANGE')
    return n

def normalize(value):
    require(isinstance(value, str), 'NAME')
    return ''.join(c for c in unicodedata.normalize('NFKC', value).casefold()
                   if not c.isspace() and not unicodedata.category(c).startswith('P'))

def metadata(data, symbol):
    require(isinstance(data, dict), 'METADATA_SHAPE')
    require(type(data.get('ticker')) is str and data['ticker'].upper() == symbol, 'TICKER')
    aliases = {'QQQ': ['Invesco QQQ Trust', 'Invesco QQQ Trust Series 1', '纳指100ETF', '纳指100ETF-Invesco'],
               'SPY': ['SPDR S&P 500 ETF Trust', '标普500ETF', '标普500ETF-SPDR']}
    require(normalize(data.get('name')) in [normalize(n) for n in aliases[symbol]], 'NAME_UNVERIFIED')
    require(data.get('exchangeCode') in ('NASDAQ', 'NYSE', 'NYSE ARCA', 'NYSEARCA', 'AMEX', 'NYSE MKT'), 'EXCHANGE')
    start, end = iso(data.get('startDate')), iso(data.get('endDate'))
    require(start <= end, 'DATE_ORDER')
    require(data.get('currency', 'USD') == 'USD', 'CURRENCY')
    return {'symbol': symbol, 'startDate': start, 'endDate': end, 'identityAccepted': True,
            'actualCoverageAccepted': False}

def observation(data, request):
    if request['purpose'] == 'identity_and_account_access':
        return metadata(data, request['symbol'])
    require(isinstance(data, list) and data, 'EMPTY_OR_NONLIST')
    params = parse_qs(urlsplit(request['url']).query)
    seen = set(); previous = ''; pay_missing = 0
    prices = '/prices?' in request['url']
    distributions = '/distributions?' in request['url']
    for row in data:
        require(isinstance(row, dict), 'ROW')
        if prices:
            raw_date = row.get('date')
            require(isinstance(raw_date, str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}T00:00:00(?:\.000)?Z', raw_date), 'SESSION_DATE')
            session = iso(raw_date[:10])
            o, h, l, c = [number(row.get(k), True) for k in ('open', 'high', 'low', 'close')]
            require(l <= o <= h and l <= c <= h, 'OHLC')
            number(row.get('volume'))
            for name in ('adjOpen', 'adjHigh', 'adjLow', 'adjClose', 'splitFactor'):
                number(row.get(name), True)
            number(row.get('divCash')); number(row.get('adjVolume'))
            lo, hi = params['startDate'][0], params['endDate'][0]
        else:
            session = iso(row.get('exDate'))
            lo, hi = params['startExDate'][0], params['endExDate'][0]
            if distributions:
                number(row.get('distribution'))
                pay = row.get('paymentDate')
                if pay is None: pay_missing += 1
                else: require(iso(pay) >= session, 'PAY_DATE_BEFORE_EX')
                for key in ('recordDate', 'declarationDate'):
                    if row.get(key) is not None: iso(row[key])
            else:
                for key in ('splitFrom', 'splitTo', 'splitFactor'): number(row.get(key), True)
        require(lo <= session <= hi, 'OUTSIDE_WINDOW')
        # Multiple distributions on the same ex-date can be legitimate; full event
        # qualification is separate. Preserve them, reject exact duplicated events.
        identity = session if prices else json.dumps(row, sort_keys=True)
        require(identity not in seen and (not prices or session > previous), 'DUPLICATE_OR_ORDER')
        seen.add(identity); previous = session
    return {'rows': len(data), 'earliest': min(r['date'][:10] if prices else r['exDate'] for r in data),
            'latest': max(r['date'][:10] if prices else r['exDate'] for r in data),
            'missingPaymentDates': pay_missing, 'continuousCalendarAccepted': False,
            'independentLineageAccepted': False}

def readback(batch, root):
    root = Path(root)
    report = loads((root/'capture.json').read_bytes())
    request = fixed_request(batch)
    require(report['request'] == request, 'REQUEST_BINDING')
    require(report['state'] == 'RAW_CAPTURED_UNQUALIFIED' and report['httpStatus'] == 200
            and not report.get('rawBodyOmitted'), 'CAPTURE_NOT_SUCCESS')
    require(report['rawFile'] == 'response.raw', 'RAW_FILE')
    raw = (root/'response.raw').read_bytes()
    require(sha(raw) == report['bodySHA256'] and len(raw) == report['bodyBytes'], 'RAW_HASH_OR_SIZE')
    result = observation(loads(raw), request)
    return {'batch': batch, 'requestId': request['id'], 'rawSHA256': sha(raw),
            'evidenceMode': report['evidenceMode'], 'observation': result,
            'QQQ1Accepted': False, 'QQQ2Activated': False}

if __name__ == '__main__':
    p = argparse.ArgumentParser(); p.add_argument('--batch', required=True)
    p.add_argument('--input', required=True); p.add_argument('--output', required=True); a = p.parse_args()
    # Validation/recent values are sealed, never parsed by this development CLI.
    require(a.batch not in ('T015', 'T016', 'T017', 'T018'), 'SEALED_PARTITION')
    result = readback(a.batch, a.input)
    Path(a.output).write_text(json.dumps(result, ensure_ascii=False, sort_keys=True, indent=2)+'\n')
    print(json.dumps({'batch': a.batch, 'readback': 'PASSED', 'QQQ1Accepted': False}))
