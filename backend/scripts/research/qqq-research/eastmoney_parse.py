"""Offline bounded Eastmoney identity/K-line decoding, not data acceptance."""
import argparse
import copy
import json
import math
import unicodedata
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path
from urllib.parse import urlencode
from eastmoney_authority import BASE, authorization_inputs, digest
from chart_source import unique_object

LIMIT = 4 * 1024 * 1024
NAMES = {
    'QQQ': ('Invesco QQQ Trust', 'Invesco QQQ Trust Series 1', '纳指100ETF', '纳指100ETF-Invesco'),
    'SPY': ('SPDR S&P 500 ETF Trust', '标普500ETF', '标普500ETF-SPDR'),
    'QQQM': ('Invesco NASDAQ 100 ETF', 'Invesco Nasdaq 100 ETF', '纳指100ETF-Invesco QQQM'),
}


def normalized_name(value):
    if not isinstance(value, str):
        raise ValueError('name type')
    return ''.join(c for c in unicodedata.normalize('NFKC', value).casefold()
                   if not c.isspace() and not unicodedata.category(c).startswith('P'))


def decode(raw, expected_sha):
    if not isinstance(raw, bytes) or len(raw) > LIMIT or digest(raw) != expected_sha:
        raise ValueError('raw bytes identity/budget')
    def reject(value):
        raise ValueError('nonfinite JSON constant: ' + value)
    return json.loads(raw, object_pairs_hook=unique_object, parse_constant=reject)


def parse_identity(raw, symbol, expected_sha):
    if symbol not in NAMES:
        raise ValueError('unlisted symbol')
    obj = decode(raw, expected_sha)
    table = obj.get('QuotationCodeTable') if isinstance(obj, dict) else None
    items = table.get('Data') if isinstance(table, dict) else None
    if not isinstance(items, list) or not items or len(items) > 10:
        raise ValueError('legacy identity result shape/limit')
    exact = []
    for row in items:
        if not isinstance(row, dict):
            raise ValueError('legacy identity row shape')
        quote_id, code = row.get('QuoteID'), row.get('Code')
        parts = quote_id.split('.') if isinstance(quote_id, str) else []
        if len(parts) != 2 or parts[0] not in ('105', '106', '107'):
            continue
        if ((isinstance(code, str) and code.isascii() and code.upper() == symbol)
                or parts[1] == symbol):
            exact.append(row)
    if len(exact) != 1:
        raise ValueError('identity absent/ambiguous exact US code')
    row = exact[0]
    code, quote_id = row.get('Code'), row.get('QuoteID')
    market = quote_id.split('.')[0]
    if not isinstance(code, str) or not code.isascii() or code.upper() != symbol or quote_id != market + '.' + symbol:
        raise ValueError('identity Code/QuoteID conflict')
    if 'MktNum' in row and row['MktNum'] is not None:
        if isinstance(row['MktNum'], bool) or str(row['MktNum']) != market:
            raise ValueError('identity market field conflict')
    security_type, classify = row.get('SecurityTypeName'), row.get('Classify')
    if ((security_type not in (None, '', '美股', '基金'))
            or (classify not in (None, '', 'UsStock'))
            or not (security_type in ('美股', '基金') or classify == 'UsStock')):
        raise ValueError('identity security type/classify')
    source_ids = {}
    for key in ('InnerCode', 'ID'):
        value = row.get(key)
        if value is not None and value != '':
            if isinstance(value, bool) or not isinstance(value, (str, int)) or not str(value).strip():
                raise ValueError('invalid source instrument ID')
            source_ids[key] = value
    if not source_ids:
        raise ValueError('source instrument ID absent')
    if normalized_name(row.get('Name')) not in {normalized_name(x) for x in NAMES[symbol]}:
        raise ValueError('identity name not frozen alias')
    actual_id = 'SUP-EM-' + symbol + '-identity'
    return {'symbol': symbol, 'market': market, 'secid': quote_id, 'name': row['Name'],
            'sourceInstrumentId': source_ids,
            'sourceIdentityFields': {k: row[k] for k in ('Code', 'QuoteID', 'Name', 'MktNum', 'SecurityTypeName', 'Classify', 'InnerCode', 'ID') if k in row},
            'rawSha256': expected_sha, 'newRawSha256': expected_sha,
            'sourceRequestId': actual_id, 'newActualRequestId': actual_id,
            'status': 'SOURCE_OBSERVATION_IDENTITY_PENDING_ISSUER_BINDING',
            'limitations': ['ISSUER_IDENTITY_BINDING_REQUIRED', 'NO_PRICE_OR_ACTION_QUALIFICATION']}


BINDING_MAP = {'EM-QQQ-identity': 'SUP-EM-QQQ-identity',
               'EM-SPY-identity': 'SUP-EM-SPY-identity',
               'EM-QQQM-identity': 'SUP-EM-QQQM-identity'}
SCOPE_SHA256 = '281202fa4bd8e4f6635e819294936f6cad60358bf7aa9dc640887b9ced99816e'


def bind_kline_request(template, identity_raw, identity_artifact_sha256,
                       binding_map_raw, binding_map_sha256, new_source_raw):
    """Pure expansion. Actual new identity bytes must support the canonical map."""
    identity = decode(identity_raw, identity_artifact_sha256)
    mapping = decode(binding_map_raw, binding_map_sha256)
    if mapping != {'canonicalIdentityBindingOverrides': BINDING_MAP, 'scopeSha256': SCOPE_SHA256}:
        raise ValueError('authorized canonical binding map required')
    if (not isinstance(identity, dict) or identity.get('status') != 'IDENTITY_ACCEPTED_ISSUER_BOUND'
            or identity.get('symbol') != template.get('symbol')):
        raise ValueError('sealed issuer identity binding required')
    symbol = template['symbol']
    canonical_id = 'EM-' + symbol + '-identity'
    actual_id = BINDING_MAP.get(canonical_id)
    if (identity.get('sourceRequestId') != actual_id or identity.get('newActualRequestId') != actual_id
            or identity.get('rawSha256') != identity.get('newRawSha256')):
        raise ValueError('new actual identity lineage required')
    observed = parse_identity(new_source_raw, symbol, identity.get('newRawSha256'))
    for key in ('symbol', 'market', 'secid', 'name', 'sourceInstrumentId', 'sourceIdentityFields'):
        if identity.get(key) != observed[key]:
            raise ValueError('new identity source/accepted artifact differs')
    issuer_sha = identity.get('issuerEvidenceSha256')
    if not isinstance(issuer_sha, str) or len(issuer_sha) != 64 or any(c not in '0123456789abcdef' for c in issuer_sha):
        raise ValueError('issuer evidence hash required')
    expected = {'bindFrom': canonical_id,
                'rule': 'unique_exact_code_US_market_105_106_107_then_market_dot_code'}
    if (template.get('host') != 'push2his.eastmoney.com' or template.get('port') != 443
            or template.get('path') != '/api/qt/stock/kline/get' or template.get('method') != 'GET'
            or template.get('params', {}).get('secid') != expected):
        raise ValueError('kline template scope')
    result = copy.deepcopy(template)
    result['params']['secid'] = identity['secid']
    result['url'] = 'https://' + result['host'] + result['path'] + '?' + urlencode(result['params'])
    result.update(identityArtifactSha256=identity_artifact_sha256,
                  acceptedIdentityArtifactSha256=identity_artifact_sha256,
                  identityRawSha256=identity['newRawSha256'], newRawSha256=identity['newRawSha256'],
                  newActualRequestId=actual_id, issuerEvidenceSha256=issuer_sha,
                  bindingMapSha256=binding_map_sha256)
    return result

def parse_kline(raw, request, expected_sha, templates, identity_raw, binding_map_raw, new_source_raw):
    matches = [x for x in templates if x.get('id') == request.get('id')]
    if len(matches) != 1:
        raise ValueError('unlisted kline request')
    template = matches[0]
    if 'params' not in template or not isinstance(template['params'].get('secid'), dict):
        raise ValueError('not kline request')
    # Expand from actual sealed identity bytes, not a secid or a receipt-supplied URL.
    if bind_kline_request(template, identity_raw, request.get('acceptedIdentityArtifactSha256'),
                          binding_map_raw, request.get('bindingMapSha256'), new_source_raw) != request:
        raise ValueError('expanded request differs')
    if (not isinstance(request.get('identityRawSha256'), str) or len(request['identityRawSha256']) != 64
            or any(c not in '0123456789abcdef' for c in request['identityRawSha256'])):
        raise ValueError('identity raw hash missing')
    obj = decode(raw, expected_sha)
    if not isinstance(obj, dict) or obj.get('rc') != 0:
        raise ValueError('provider result code')
    data = obj.get('data')
    if not isinstance(data, dict) or data.get('code') != template['symbol']:
        raise ValueError('kline instrument code')
    if 'fqt' in data and str(data['fqt']) != request['params']['fqt']:
        raise ValueError('adjustment parameter mismatch')
    klines = data.get('klines')
    if not isinstance(klines, list) or not klines or len(klines) > 10000:
        raise ValueError('empty/oversized klines')
    begin = date.fromisoformat(request['params']['beg'][:4] + '-' + request['params']['beg'][4:6] + '-' + request['params']['beg'][6:])
    end = date.fromisoformat(request['params']['end'][:4] + '-' + request['params']['end'][4:6] + '-' + request['params']['end'][6:])
    rows, last = [], None
    for line in klines:
        if not isinstance(line, str):
            raise ValueError('kline row type')
        cells = line.split(',')
        if len(cells) != 11:
            raise ValueError('kline row field count')
        session = date.fromisoformat(cells[0])
        if session.isoformat() != cells[0] or not begin <= session <= end or last is not None and session <= last:
            raise ValueError('kline session/order/boundary')
        try:
            nums = [Decimal(x) for x in cells[1:]]
        except InvalidOperation as exc:
            raise ValueError('invalid kline number') from exc
        if any(not x.is_finite() for x in nums):
            raise ValueError('nonfinite kline number')
        opening, close, high, low, volume = nums[:5]
        if (min(opening, close, high, low) <= 0 or volume < 0 or volume != volume.to_integral_value()
                or not low <= min(opening, close) <= max(opening, close) <= high):
            raise ValueError('kline price/volume envelope')
        rows.append({'session': cells[0], 'open': str(opening), 'close': str(close),
                     'high': str(high), 'low': str(low), 'volume': str(volume)})
        last = session
    return {'symbol': template['symbol'], 'requestedFqt': request['params']['fqt'], 'rawSha256': expected_sha,
            'requestSha256': digest(json.dumps(request, sort_keys=True).encode()), 'rows': rows,
            'firstSession': rows[0]['session'], 'lastSession': rows[-1]['session'], 'rowCount': len(rows),
            'status': 'RAW_SEMANTICS_UNVERIFIED',
            'limitations': ['INDEPENDENT_PRICE_ANCHORS_REQUIRED', 'CALENDAR_COVERAGE_NOT_VERIFIED',
                            'PAY_DATES_AND_SPLITS_NOT_PROVIDED', 'NO_STRATEGY_ACCEPTANCE']}


def main():
    p = argparse.ArgumentParser()
    p.add_argument('kind', choices=('identity', 'kline'))
    p.add_argument('--raw', required=True)
    p.add_argument('--sha256', required=True)
    p.add_argument('--symbol', choices=tuple(NAMES))
    p.add_argument('--request')
    p.add_argument('--identity', help='issuer-bound sealed identity artifact for K-line parsing')
    p.add_argument('--binding-map')
    p.add_argument('--new-identity-source')
    p.add_argument('--output', required=True)
    args = p.parse_args()
    output = Path(args.output)
    if not output.resolve().is_relative_to('/work'):
        raise ValueError('output must be /work')
    inputs = authorization_inputs('/repo')
    raw = Path(args.raw).read_bytes()
    if args.kind == 'identity':
        result = parse_identity(raw, args.symbol, args.sha256)
    else:
        if not args.request or not args.identity or not args.binding_map or not args.new_identity_source:
            raise ValueError('expanded request and actual sealed identity files required')
        templates = json.loads(inputs[BASE + '56_EASTMONEY_REQUESTS.json'])['requests']
        result = parse_kline(raw, json.loads(Path(args.request).read_text()), args.sha256, templates,
                             Path(args.identity).read_bytes(), Path(args.binding_map).read_bytes(),
                             Path(args.new_identity_source).read_bytes())
    with output.open('x') as f:
        json.dump(result, f, sort_keys=True, ensure_ascii=False, allow_nan=False)
        f.write('\n')
    print(json.dumps({'status': result['status'], 'symbol': result['symbol']}))


if __name__ == '__main__':
    main()
