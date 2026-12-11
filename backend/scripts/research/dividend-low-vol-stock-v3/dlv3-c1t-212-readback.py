"""Offline readback of the selected and already sealed C1-T disclosure extracts."""
import hashlib
import json
import os
import re
import sys
import tarfile
from pathlib import Path

SEAL = '4c5032339fcd74b7f003273618a2a18d9b6cab08417ab7122048fbd411d74c59'
IDS = ('1224130169', '1223379150', '1224104328', '1222949712', '1223955577', '1223158170',
       '1223952725', '1222952304', '1221360272', '1221224551', '1221088789')
names = {'SHA256SUMS', 'bodies-result.json', *('pdf-'+n+'.text.json' for n in IDS)}
rows = {}
assert os.getenv('FAMS_RESEARCH_SANDBOX') == 'offline-v1'
with tarfile.open(fileobj=sys.stdin.buffer, mode='r|') as tar:
    for m in tar:
        assert m.isfile() and m.name in names and m.name not in rows and 0 < m.size <= 8*1048576
        rows[m.name] = tar.extractfile(m).read()
assert rows.keys() == names
h = lambda b: hashlib.sha256(b).hexdigest()
assert h(rows['SHA256SUMS']) == SEAL
pins = dict((n, s) for s, n in (line.split('  ', 1) for line in rows['SHA256SUMS'].decode().splitlines()))
for n in names - {'SHA256SUMS'}:
    assert h(rows[n]) == pins[n]

transport = json.loads(rows['bodies-result.json'])
assert transport['actualMarketValueOpens'] == transport['replayRuns'] == transport['annualSlotsConsumed'] == 0
assert len(transport['pdfResults']) == len(IDS) and {r['item']['id'] for r in transport['pdfResults']} == set(IDS)
terms = re.compile(r'年度|半年度|中期|归属.{0,3}母|归属.{0,4}上市|净利润|股本|A股|H股|A 股|H 股|分配|分派|派发|股权登记|到账|除权|每\s*(股|10\s*股)|回购|币')
out = []
for r in transport['pdfResults']:
    n = r['item']['id']
    assert r['state'] == 'EXTRACTED_UNADMITTED'
    pages = json.loads(rows['pdf-'+n+'.text.json'])
    assert len(pages) == r['pages'] and [p['page'] for p in pages] == list(range(1, r['pages']+1))
    evidence = []
    for p in pages:
        lines = p['text'].splitlines()
        take = {i for j, l in enumerate(lines) if terms.search(l) for i in range(max(0, j-1), min(len(lines), j+2))}
        evidence.append({'page': p['page'], 'lines': [{'line': i+1, 'text': lines[i]} for i in sorted(take)]})
    out.append({'id': n, 'evidence': evidence, 'source': r['item'], 'pdfSha256': r['transport']['sha256']})
path = Path('/work/issuer-anchors.json')
with path.open('x') as fh:
    json.dump(out, fh, ensure_ascii=False, indent=2, sort_keys=True)
    fh.write('\n')
print('Verified', len(IDS), 'sealed disclosure extracts; issuer-anchors.json sha256', h(path.read_bytes()))
