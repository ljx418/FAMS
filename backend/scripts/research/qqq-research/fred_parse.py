"""Offline bounded FRED CSV qualification; no strategy or account valuation."""
import argparse
import csv
import hashlib
import io
import json
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path
from fred_authority import fixed_requests

LIMIT = 4 * 1024 * 1024


def parse_csv(raw, request, expected_sha256):
    if request not in fixed_requests():
        raise ValueError('unlisted FRED request')
    if (not isinstance(raw, bytes) or not raw or len(raw) > LIMIT
            or hashlib.sha256(raw).hexdigest() != expected_sha256):
        raise ValueError('raw identity or byte budget')
    if not raw.endswith(b'\n'):
        raise ValueError('incomplete CSV record terminator')
    text = raw.decode('utf-8-sig')
    reader = csv.reader(io.StringIO(text, newline=''), strict=True)
    header = next(reader, None)
    series = request['params']['id']
    if header not in (['DATE', series], ['observation_date', series]):
        raise ValueError('wrong CSV series/header')
    first = date.fromisoformat(request['startInclusive'])
    last = date.fromisoformat(request['endInclusive'])
    rows, previous, valid, missing = [], None, 0, 0
    for cells in reader:
        if len(cells) != 2 or len(rows) >= 10000 or len(cells[0]) != 10 or len(cells[1]) > 128:
            raise ValueError('CSV row shape/bounds')
        day = date.fromisoformat(cells[0])
        if (day.isoformat() != cells[0] or not first <= day <= last
                or previous is not None and day <= previous):
            raise ValueError('CSV date boundary/order')
        previous = day
        if cells[1] in ('', '.'):
            value = None
            missing += 1
        else:
            if cells[1] != cells[1].strip():
                raise ValueError('unexpected numeric whitespace')
            try:
                value = Decimal(cells[1])
            except InvalidOperation as exc:
                raise ValueError('invalid CSV numeric value') from exc
            if not value.is_finite() or series != 'DTB3' and value <= 0:
                raise ValueError('invalid series value semantics')
            valid += 1
            value = str(value)
        rows.append({'date': day.isoformat(), 'value': value, 'missing': value is None})
    if not rows or not valid:
        raise ValueError('no valid observations')
    return {'series': series, 'role': request['role'], 'rawSha256': expected_sha256,
            'requestId': request['id'], 'rowCount': len(rows), 'validCount': valid,
            'missingCount': missing, 'firstDate': rows[0]['date'], 'lastDate': rows[-1]['date'],
            'rows': rows, 'status': 'UNVERIFIED_SOURCE_COMPONENT',
            'limitations': ['NO_CALENDAR_OR_FULL_COVERAGE_ACCEPTANCE',
                            'NOT_QQQ_EXECUTION_PRICE_OR_REALIZED_CASH_OR_EXECUTABLE_FX']}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--raw', required=True)
    parser.add_argument('--id', choices=[x['id'] for x in fixed_requests()], required=True)
    parser.add_argument('--sha256', required=True)
    parser.add_argument('--output', required=True)
    args = parser.parse_args()
    output = Path(args.output)
    if not output.resolve().is_relative_to('/work'):
        raise ValueError('output must be /work')
    request = next(x for x in fixed_requests() if x['id'] == args.id)
    result = parse_csv(Path(args.raw).read_bytes(), request, args.sha256)
    with output.open('x') as handle:
        json.dump(result, handle, sort_keys=True)
        handle.write('\n')
    print(json.dumps({k: result[k] for k in ('series','status','rowCount','validCount','missingCount')}))


if __name__ == '__main__': main()
