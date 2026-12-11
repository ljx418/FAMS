"""Verify six sealed originals without decoding CSV, dates, or market values."""
import hashlib
import json
import time
from pathlib import Path


def main():
    incoming = Path('/work/incoming'); end = time.monotonic()+30
    while not (incoming/'READY').exists():
        if time.monotonic() > end: raise TimeoutError('input transfer')
        time.sleep(.05)
    rows = json.loads((incoming/'capture.json').read_text())['requests']
    expected = [f'{s}-{role}' for s in ('NASDAQXNDX','DTB3','DEXCHUS')
                for role in ('validation','recent_diagnostic')]
    if [x['id'] for x in rows] != expected: raise ValueError('sealed batch identities')
    reports = []
    for i, row in enumerate(rows):
        if row['httpStatus'] != 200: raise ValueError('sealed HTTP status')
        raw = (incoming/f'{i}.raw').read_bytes()
        if len(raw) != row['bytes'] or hashlib.sha256(raw).hexdigest() != row['sha256']:
            raise ValueError('sealed raw identity')
        reports.append({k: row[k] for k in ('id','bytes','sha256')})
    result = {'offline': True, 'independentRawHashesMatched': 6, 'csvDecoded': False,
              'valuesOpened': False, 'qualityAccepted': False,
              'status': 'SEALED_RAW_CAPTURE_ONLY', 'requests': reports}
    Path('/work/sealed-readback.json').write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps({k:v for k,v in result.items() if k != 'requests'}))


if __name__ == '__main__': main()
