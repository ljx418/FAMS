"""Second partition of the same C1-T 212 authority; no fresh discovery."""
import base64
import gzip
import importlib.util
import io
import re
import signal
import sys
from datetime import datetime, timezone
from pathlib import Path

spec = importlib.util.spec_from_file_location('index', Path(__file__).with_name('dlv3-c1t-212.py'))
c = importlib.util.module_from_spec(spec)
spec.loader.exec_module(c)
W, M, check = c.W, c.M, c.check


def extract_pdf(path, item, PdfReader):
    with path.open('rb') as fh:
        check(fh.read(5) == b'%PDF-', 'PDF_SIGNATURE')
    reader = PdfReader(path)
    check(not reader.is_encrypted and 0 < len(reader.pages) <= 480, 'PDF_BOUNDED')
    # Keep page text isolated. A human-readable evidence report must cite actual pages,
    # not rely on regex matches alone to infer fiscal periods or completeness.
    text = []
    for n, p in enumerate(reader.pages, 1):
        t = p.extract_text()
        check(len(t) <= M, 'PDF_TEXT_PAGE_CAP')
        text.append({'page': n, 'text': t})
    check(sum(len(p['text']) for p in text) <= 8*M, 'PDF_TEXT_CAP')
    c.save('pdf-' + item['id'] + '.text.json', text)
    return len(text)


def archive_evidence(tr, candidates):
    rows = []
    for i, (name, item) in enumerate(sorted(candidates.items())):
        check(name in c.FILES and item['url'] == c.ORIGIN + name, 'ARCHIVE_ORIGINAL')
        filename, timestamp = item['filename'], item['timestamp']
        check(re.fullmatch(r'crawl-data/CC-MAIN-2025-(47|51)/segments/[\w.-]+/warc/[\w.-]+\.warc\.gz', filename)
              and re.fullmatch(r'[0-9]{14}', timestamp) and timestamp < '20251231070000'
              and re.fullmatch(r'[A-Z2-7]{32}', item['digest']), 'ARCHIVE_POINTER')
        length, offset = int(item['length']), int(item['offset'])
        check(0 < length <= 24*M and 0 <= offset < 2**40, 'ARCHIVE_RANGE')
        if length > tr.left:
            rows.append(dict(original=item['url'], state='BLOCKED_AGGREGATE_CAP'))
            continue
        label = 'warc-' + str(i)
        end = offset + length - 1
        c.save(label + '.range-plan.json', dict(index=item, url='https://data.commoncrawl.org/'+filename, start=offset, end=end))
        body, rec = tr.fetch(label, 'https://data.commoncrawl.org/'+filename, cap=length,
                             headers=(f'Range: bytes={offset}-{end}', 'Accept-Encoding: identity'))
        result = dict(original=item['url'], state='UNVERIFIED', receipt=rec)
        rows.append(result)
        try:
            check(body is not None and rec['status'] == '206' and rec['bytes'] == length, 'REQUIRE_EXACT_206')
            headers = (W/(label+'.http')).read_text(encoding='latin1')
            parsed = re.findall(r'^Content-Range: bytes (\d+)-(\d+)/(\d+)\s*$', headers, re.M | re.I)
            check(len(parsed) == 1 and tuple(map(int, parsed[0][:2])) == (offset, end)
                  and int(parsed[0][2]) > end, 'CONTENT_RANGE')
            with gzip.GzipFile(fileobj=io.BytesIO(body.read_bytes())) as f:
                raw = f.read(24*M+1)
            check(len(raw) <= 24*M and raw.startswith(b'WARC/'), 'WARC_BOUNDED')
            warc, cut, rest = raw.partition(b'\r\n\r\n')
            check(bool(cut) and len(warc) < 65536, 'WARC_HEADERS')
            h = dict((k.strip().lower(), v.strip()) for k, _, v in (ln.partition(':') for ln in warc.decode().splitlines()[1:]))
            stamp = datetime.fromisoformat(h['warc-date']).astimezone(timezone.utc).strftime('%Y%m%d%H%M%S')
            check(h['warc-type'] == 'response' and h['warc-target-uri'] == item['url']
                  and stamp == timestamp and h['warc-payload-digest'] == 'sha1:'+item['digest']
                  and 'warc-truncated' not in h, 'WARC_IDENTITY')
            n = int(h['content-length'])
            check(0 < n <= len(rest) and not rest[n:].strip(), 'WARC_BODY_LENGTH')
            hh, _, payload = rest[:n].partition(b'\r\n\r\n')
            check(re.match(rb'HTTP/1\.[01] 200\b', hh) and
                  base64.b32encode(c.hashlib.sha1(payload).digest()).decode() == item['digest']
                  and payload.startswith((b'\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1', b'PK\x03\x04')), 'WARC_PAYLOAD')
            with (W/(label+'-'+name)).open('xb') as fh:
                fh.write(payload)
            result.update(state='VERIFIED_ARCHIVED_BYTES_NOT_PIT_ADMISSION', payloadSha256=c.digest(W/(label+'-'+name)))
        except (ValueError, TypeError, KeyError, OSError, EOFError) as e:
            result['reason'] = str(e)[:300]
    return rows


def main():
    phase, pin = sys.argv[1:]
    check(phase == 'bodies', 'PHASE')
    activation_path = c.D/'213_C1T_LONG_RUN_ACTIVATION_bodies.json'
    check(c.digest(activation_path) == pin, 'ACTIVATION_HASH')
    a = c.read(activation_path)
    check(a['goalSha256'] == c.GOAL == c.digest(c.D/'212_C1T_LONG_RUN_EVIDENCE_AND_ADMISSION_GOAL.md')
          and a['phase'] == phase and a['owner'] == 'Codex', 'GOAL_OWNER')
    cp = (c.AUDIT/'CURRENT_STAGE_CHECKPOINT.md').read_text().split('\nc1tQualification2026:\n')[1]
    current = re.split(r'\n(?=\S)', cp, maxsplit=1)[0].splitlines()
    for row in (f'selfAcquisitionLongRunBodiesActivationSha256: {pin}', 'selfAcquisitionLongRunAuthorized: true',
                'actualValueOpenAllowed: false', 'realNetworkAllowed: false', 'productionAndTradingAllowed: false'):
        check('  '+row in current, 'CHECKPOINT_'+row)
    for key, p in {'collector':__file__, 'transport':c.__file__, 'curl':'/usr/bin/curl', 'python':sys.executable, 'ca':c.CA,
                   'launcher':'/repo/scripts/research-c1t-212-bodies-sandbox.sh'}.items():
        check(c.digest(p) == a['hashes'][key], 'SOURCE_CLOSURE:'+key)
    previous = Path('/previous')
    v = previous/'SHA256SUMS'
    check(c.digest(v) == a['indexSeal'], 'INDEX_SEAL')
    seals = c.seal_entries(v)
    for name in ('body-plan.json', 'index-result.json'):
        check(c.digest(previous/name) == seals[name], 'INDEX_OUTPUT_HASH')
    plan = c.read(previous/'body-plan.json')
    ix = c.read(previous/'index-result.json')
    check(ix['attempts'] <= 23 and ix['bodyBytes'] <= 16*M and
          c.digest(previous/'body-plan.json') == a['indexPlan'] == ix['bodyPlanSha256'], 'INDEX_BUDGET_OR_LINK')
    shortlist = set(a['selectedIds'])
    screened = plan['pdfs'] + plan['deferred']
    pdfs = [r for r in screened if r['id'] in shortlist]
    check({r['id'] for r in pdfs} == shortlist and 0 < len(pdfs) <= 24
          and len(shortlist) == len(pdfs), 'PDF_COUNT')
    for r in pdfs:
        check(r['symbol'] in c.PAGES and re.fullmatch(r'\d{10}', r['id'])
              and re.fullmatch(r'https://static.cninfo.com.cn/finalpage/\d{4}-\d{2}-\d{2}/'+r['id']+r'\.PDF', r['url']), 'PDF_IDENTITY')
    cap_plans = plan['captureCandidates']
    check(not cap_plans and a['rangeRequestsAllowed'] == 0, 'NO_ELIGIBLE_ARCHIVE_CAPTURE')
    parser = Path('/parser')
    package = parser/'pypdf'
    jar = ''.join(c.digest(f)+'  '+str(f.relative_to(package))+'\n' for f in sorted(package.rglob('*.py')))
    check(c.hashlib.sha256(jar.encode()).hexdigest() == a['parserSha256'], 'PDF_PARSER_CLOSURE')
    sys.path.insert(0, str(parser))
    from pypdf import PdfReader
    def timed_out(*_):
        raise TimeoutError('DNS_TIMEOUT')
    signal.signal(signal.SIGALRM, timed_out)
    c.save('activation.json', a)
    c.save('exact-body-plan.json', dict(pdfs=pdfs, ranges=cap_plans,
                                       excluded=[r for r in screened if r['id'] not in shortlist]))
    pdf_transport = c.Transport(24, 64*M, 225)
    warc_transport = c.Transport(2, 32*M, 262)
    indexed = archive_evidence(warc_transport, cap_plans)
    results = []
    for item in pdfs:
        label = 'pdf-' + item['id']
        path, receipt = pdf_transport.fetch(label, item['url'], cap=16*M)
        row = dict(item=item, transport=receipt, state='TRANSPORT_OR_BODY_MISSING')
        results.append(row)
        if path is not None and receipt['status'] == '200':
            try:
                row.update(state='EXTRACTED_UNADMITTED', pages=extract_pdf(path, item, PdfReader))
            except Exception as e:
                row.update(state='EXTRACTION_FAILED', reason=str(e)[:300])
    c.save('bodies-result.json', dict(pdfResults=results, archiveResults=indexed, issuerIndex=ix['issuers'],
                                    totalAttempts=ix['attempts']+len(pdf_transport.rows)+len(warc_transport.rows),
                                    totalBytes=ix['bodyBytes']+96*M-pdf_transport.left-warc_transport.left,
                                    actualMarketValueOpens=0, replayRuns=0, annualSlotsConsumed=0))
    c.seal()
    print('SEALED bodies', c.digest(W/'SHA256SUMS'), flush=True)


if __name__ == '__main__':
    main()
