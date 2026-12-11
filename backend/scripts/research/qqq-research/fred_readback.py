"""Offline readback of the authorized three FRED development originals."""
import csv
import hashlib
import io
import json
import time
from pathlib import Path
from fred_authority import fixed_requests
from fred_parse import parse_csv


def main():
    incoming = Path('/work/incoming'); deadline = time.monotonic()+30
    while not (incoming/'READY').exists():
        if time.monotonic() > deadline: raise TimeoutError('input transfer')
        time.sleep(.05)
    capture = json.loads((incoming/'capture.json').read_text())
    rows = []
    if len(capture['requests']) != 3: raise ValueError('batch count')
    for i, (item, request) in enumerate(zip(capture['requests'], fixed_requests())):
        if item['id'] != request['id'] or item['httpStatus'] != 200: raise ValueError('source identity/status')
        raw = (incoming/f'{i}.raw').read_bytes(); sha = hashlib.sha256(raw).hexdigest()
        if sha != item['sha256'] or len(raw) != item['bytes']: raise ValueError('raw hash/size')
        parsed = parse_csv(raw, request, sha)
        # Separate record/NA count, independent of the producer normalization loop.
        records = list(csv.reader(io.StringIO(raw.decode('utf-8-sig'))))
        if len(records)-1 != parsed['rowCount']: raise ValueError('independent CSV row count')
        if sum(x[1] in ('', '.') for x in records[1:]) != parsed['missingCount']:
            raise ValueError('independent missing count')
        Path('/work', request['id']+'.json').write_text(json.dumps(parsed,sort_keys=True)+'\n')
        rows.append({k: parsed[k] for k in ('series','requestId','rowCount','validCount','missingCount','firstDate','lastDate','rawSha256','status','limitations')})
    summary = {'offline': True, 'network_requests': 0, 'rawHashesMatched': 3,
               'independentRecordCountsMatched': True, 'series': rows,
               'qualification': 'FRED_DEVELOPMENT_SOURCE_COMPONENTS_ONLY',
               'qqqPriceGateAccepted': False, 'cashRateProfileChanged': False}
    Path('/work/fred-readback.json').write_text(json.dumps(summary,indent=2)+'\n')
    print(json.dumps(summary))


if __name__ == '__main__': main()
