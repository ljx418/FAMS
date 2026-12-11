"""Exact-scope C1-T 220 HKEX issuer-document intake; never an input admission."""
import hashlib
import importlib.util
import ipaddress
import re
import signal
import socket
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit

spec = importlib.util.spec_from_file_location('extract', Path(__file__).with_name('dlv3-c1t-212-bodies.py'))
extract = importlib.util.module_from_spec(spec)
spec.loader.exec_module(extract)
c = extract.c
W, M, check = c.W, c.M, c.check
DRAFT = '220_C1T_HKEX_DISCLOSURE_CHAIN_INTAKE_DRAFT.json'
PIN = 'd90f65770e35f5ca2bbf975285b004f83485e524cae65e68b644c6637f2aafbb'
HOSTS = {'www.hkexnews.hk', 'www1.hkexnews.hk'}


def check_item(item):
    url = urlsplit(item['url'])
    check(url.scheme == 'https' and url.netloc in HOSTS and not url.query and not url.fragment
          and (item['a'], item['h']) in {('002460', '01772'), ('601238', '02238')}, 'EXACT_SOURCE_SCOPE')
    date = item['date']
    check(re.fullmatch(r'202[45]-\d\d-\d\d', date) and date < '2025-12-31', 'FILING_DAY')
    uid = item['id']
    check(re.fullmatch(r'\d{13}(_c)?', uid) and uid.startswith(date.replace('-', ''))
          and url.path == '/listedco/listconews/sehk/'+date[:4]+'/'+date[5:].replace('-', '')+'/'+uid+'.pdf', 'HKEX_PATH')
    return url.netloc


def fetch(item, label, cap, deadline):
    row = dict(item=item, bytes=0)
    body = W/(label+'.body')
    check(not body.exists() and cap > 0, 'FRESH_BODY_AND_BUDGET')
    host = check_item(item)
    try:
        signal.setitimer(signal.ITIMER_REAL, 3)
        try:
            ips = sorted({i[4][0] for i in socket.getaddrinfo(host,443,socket.AF_INET,socket.SOCK_STREAM)
                          if ipaddress.ip_address(i[4][0]).is_global})
        finally:
            signal.setitimer(signal.ITIMER_REAL, 0)
        check(bool(ips), 'NO_PUBLIC_IPV4')
        seconds = min(12, deadline-time.monotonic())
        check(seconds > 1, 'WALL_LIMIT')
        row['peer'] = ips[0]
        c.save(label+'.dispatched.json', row)
        print('START', item['id'], flush=True)
        cmd = ['/usr/bin/curl','-q','--silent','--show-error','--request','GET','--proto','=https',
               '--max-redirs','0','--proxy','','--retry','0','--ipv4','--connect-timeout','5',
               '--max-time',str(seconds),'--cacert',c.CA,'--resolve',host+':443:'+ips[0],
               '--max-filesize',str(cap),'--output',str(body),'--dump-header',str(W/(label+'.http')),
               '--write-out','%{http_code}',item['url']]
        r = subprocess.run(cmd, stdin=subprocess.DEVNULL, capture_output=True, timeout=seconds+.5)
        row.update(status=r.stdout.decode('ascii','replace'), exitCode=r.returncode,
                   stderr=r.stderr.decode('utf8','replace')[:1500])
    except (ValueError, OSError, subprocess.TimeoutExpired) as e:
        row['error'] = str(e)[:500]
    if body.exists():
        row['bytes'] = body.stat().st_size
        check(row['bytes'] <= cap, 'RESPONSE_CAP')
        row['sha256'] = c.digest(body)
    c.save(label+'.receipt.json', row)
    return row


def main():
    phase, activation_pin = sys.argv[1:]
    activation = c.D/'221_C1T_HKEX_DISCLOSURE_CHAIN_ACTIVATION.json'
    check(phase == 'capture' and c.digest(activation)==activation_pin, 'ACTIVATION')
    a = c.read(activation)
    d = c.D/DRAFT
    check(c.digest(d)==a['draftSha256']==PIN and a['owner']=='Codex' and a['authorizedBy']=='user', 'APPROVAL')
    cp = re.split(r'\n(?=\S)', (c.AUDIT/'CURRENT_STAGE_CHECKPOINT.md').read_text().split('\nc1tQualification2026:\n')[1], 1)[0].splitlines()
    for line in ('hkexDisclosureIntakeAuthorized: true', 'hkexDisclosureIntakeOwner: Codex',
                 'hkexDisclosureIntakeDraftSha256: '+PIN,
                 'hkexDisclosureIntakeActivationSha256: '+activation_pin,
                 'actualValueOpenAllowed: false','productionAndTradingAllowed: false','formalAttemptsConsumed: 0'):
        check(cp.count('  '+line)==1, 'CHECKPOINT_'+line)
    for field,p in {
        'engine':__file__, 'extractor':extract.__file__, 'library':c.__file__,
        'launcher':'/repo/scripts/research-c1t-220-sandbox.sh','curl':'/usr/bin/curl',
        'python':sys.executable,'ca':c.CA,'priorPdfSeal':'/previous/SHA256SUMS','issuer203':'/previous/203.md', 'prior216Seal':'/previous/216-seal'
    }.items():
        check(c.digest(p)==a['hashes'][field], 'CLOSURE_'+field)
    plan = c.read(d)
    items = plan['filingAllowlist']
    check(len(items)==len({e['id'] for e in items})==len({e['url'] for e in items})==8, 'EXACT_COUNT')
    check({check_item(i) for i in items}==HOSTS and not Path('/repo/backend/prisma').exists()
          and not Path('/repo/backend/data').exists(), 'ISOLATION')
    prior = {h for n,h in c.seal_entries(Path('/previous/SHA256SUMS')).items() if n.endswith('.body')}
    prior.update(re.findall(r'`([0-9a-f]{64})`', Path('/previous/203.md').read_text()))
    prior.update(h for n,h in c.seal_entries(Path('/previous/216-seal')).items() if n.endswith('.body'))
    pkg = Path('/parser/pypdf')
    jar = ''.join(c.digest(f)+'  '+str(f.relative_to(pkg))+'\n' for f in sorted(pkg.rglob('*.py')))
    check(hashlib.sha256(jar.encode()).hexdigest()==a['parserSha256'], 'PARSER_CLOSURE')
    sys.path.insert(0, '/parser')
    from pypdf import PdfReader
    def timeout(*_):
        raise TimeoutError('DNS_TIMEOUT')
    signal.signal(signal.SIGALRM, timeout)
    marker = W/'activation.json'
    if marker.exists():
        check(c.read(marker)==a, 'SAME_BATCH')
    else:
        c.save('activation.json', a)
    prior_bytes, captures = 0, []
    for i in items:
        path = W/('pdf-'+i['id']+'.body')
        if path.exists():
            prior_bytes += path.stat().st_size
    check(prior_bytes <= 8*M, 'BODY_AGGREGATE')
    deadline = time.monotonic()+242
    for i in items:
        label = 'pdf-'+i['id']
        body, receipt, dispatched = [W/(label+s) for s in ('.body','.receipt.json','.dispatched.json')]
        if receipt.exists():
            row = c.read(receipt)
            check(row['item']==i and (not body.exists() or c.digest(body)==row['sha256']), 'DURABLE_RECEIPT')
        elif dispatched.exists():
            check(c.read(dispatched)['item']==i,'DURABLE_DISPATCH')
            row = dict(item=i, bytes=body.stat().st_size if body.exists() else 0, error='INTERRUPTED_NO_RETRY')
            if body.exists():
                row['sha256'] = c.digest(body)
            c.save(label+'.receipt.json', row)
        elif prior_bytes >= 8*M or time.monotonic()+8>=deadline:
            row = dict(item=i, bytes=0, error='CAP_OR_WALL_LIMIT_NO_DISPATCH')
            c.save(label+'.receipt.json', row)
        else:
            row = fetch(i,label,min(2*M,8*M-prior_bytes),deadline)
            prior_bytes += row['bytes']
        result = dict(transport=row, state='TRANSPORT_OR_BODY_MISSING')
        captures.append(result)
        if row.get('status')=='200' and row.get('exitCode')==0 and body.exists():
            if row['sha256'] in prior:
                result['state']='DUPLICATE_BYTES_NOT_NEW'
            else:
                prior.add(row['sha256'])
                try:
                    text = W/(label+'.text.json')
                    n = len(c.read(text)) if text.exists() else extract.extract_pdf(body, i, PdfReader)
                    result.update(state='EXTRACTED_UNADMITTED',pages=n)
                except Exception as e:
                    result.update(state='EXTRACTION_FAILED',reason=str(e)[:400])
        print('DONE', i['id'], row.get('status'), row['bytes'], result['state'], flush=True)
    c.save('capture-result.json', dict(captures=captures, httpsDispatched=len(list(W.glob('*.dispatched.json'))),
           bodyBytes=prior_bytes, industryRequests=0, otherMarketOrStrategyInputOriginals=0, replayRuns=0,
           annualSlotsConsumed=0, admittedInputs=0))
    c.seal()
    print('SEALED', c.digest(W/'SHA256SUMS'), flush=True)


if __name__ == '__main__':
    main()
