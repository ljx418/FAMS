"""C1-T 212: exclusive, journaled, exact-scope evidence collection."""
import hashlib
import importlib.util
import ipaddress
import json
import os
import re
import signal
import socket
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlencode

AUDIT = Path('/repo/docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3')
D = AUDIT / 'productization-2026-10-26'
W = Path('/work')
OLD = Path(__file__).with_name('dlv3-c1t-209-index.py')
GOAL = '50761c3c64d6c6ed93607c9f2edaf4d68cd033bb1350f35f2364d3b32595ef98'
PRIOR_SEAL = '1ed2a589272cc2a92f0b00ae069864bf599d194a363a4ecff133bc24ca552f7d'
PAGES = {'000100': (15, 428), '002460': (14, 412), '600460': (9, 257), '601238': (13, 362)}
HIST = 'https://www.cninfo.com.cn/new/hisAnnouncement/query'
ORIGIN = 'https://www.swsresearch.com/swindex/pdf/SwClass2021/'
FILES = ('StockClassifyUse_stock.xls', 'SwClassCode_2021.xls')
CA = '/etc/ssl/certs/ca-certificates.crt'
M = 1048576
CST = timezone(timedelta(hours=8))


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def digest(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def save(name, obj):
    with (W / name).open('x', encoding='utf-8') as f:
        f.write(obj if isinstance(obj, str) else json.dumps(obj, ensure_ascii=False, sort_keys=True, indent=2) + '\n')
        f.flush()
        os.fsync(f.fileno())
    fd = os.open(W, os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def read(path):
    return json.loads(path.read_bytes())


def seal_entries(path):
    return {row.split('  ', 1)[1]: row.split('  ', 1)[0] for row in path.read_text().splitlines()}


def seal():
    save('SHA256SUMS', ''.join(digest(p) + '  ' + p.name + '\n' for p in sorted(W.iterdir()) if p.is_file()))


class Transport:
    def __init__(self, count, limit, limit_seconds=275):
        self.seen = set()
        self.left = limit
        self.max = count
        self.until = time.monotonic() + limit_seconds
        self.rows = []

    def fetch(self, label, url, form=None, cap=M, headers=()):
        key = (url, urlencode(form or {}), tuple(headers))
        check(key not in self.seen and len(self.rows) < self.max, 'REPEAT_OR_REQUEST_CAP')
        self.seen.add(key)
        if self.left == 0 or time.monotonic() + 2 >= self.until:
            return None, {'reason': 'BYTE_OR_WALL_CAP'}
        lim = min(self.left, cap)
        row = dict(label=label, url=url, form=form, headers=list(headers), bytes=0)
        self.rows.append(row)
        body, http = W / (label + '.body'), W / (label + '.http')
        try:
            host = re.match(r'https://([a-z0-9.]+)/', url)[1]
            check(host in ('www.cninfo.com.cn', 'static.cninfo.com.cn', 'index.commoncrawl.org', 'data.commoncrawl.org'), 'HOST')
            signal.setitimer(signal.ITIMER_REAL, 3)
            try:
                ips = sorted({x[4][0] for x in socket.getaddrinfo(host, 443, socket.AF_INET, socket.SOCK_STREAM)
                              if ipaddress.ip_address(x[4][0]).is_global})
            finally:
                signal.setitimer(signal.ITIMER_REAL, 0)
            check(ips, 'PUBLIC_IP_REQUIRED')
            row['peer'] = ips[0]
            seconds = min(8, max(.1, self.until - time.monotonic() - 1))
            args = ['/usr/bin/curl', '-q', '--silent', '--show-error', '--proto', '=https', '--max-redirs', '0',
                    '--proxy', '', '--retry', '0', '--ipv4', '--max-time', str(seconds), '--connect-timeout', '5',
                    '--cacert', CA, '--resolve', host + ':443:' + ips[0], '--max-filesize', str(lim),
                    '--output', str(body), '--dump-header', str(http), '--write-out', '%{http_code}']
            if form is not None:
                args += ['--data', urlencode(form), '-H', 'Origin: https://www.cninfo.com.cn',
                         '-H', 'Referer: https://www.cninfo.com.cn/']
            for h in headers:
                args += ['-H', h]
            save(label + '.dispatched.json', row)
            print('START', label, flush=True)
            r = subprocess.run(args + [url], stdin=subprocess.DEVNULL, capture_output=True, timeout=seconds + .5)
            row.update(exitCode=r.returncode, status=r.stdout.decode('ascii', 'replace'),
                       stderr=r.stderr.decode('utf-8', 'replace')[:500])
        except (ValueError, OSError, subprocess.TimeoutExpired) as e:
            row['error'] = str(e)[:500]
        if body.exists():
            row['bytes'] = body.stat().st_size
            check(row['bytes'] <= lim, 'CAP_VIOLATION')
            self.left -= row['bytes']
            row['sha256'] = digest(body)
        save(label + '.receipt.json', row)
        print('DONE', label, row.get('status'), row.get('exitCode'), row['bytes'], flush=True)
        return (body if row.get('exitCode') == 0 and row.get('status') in ('200', '206') and body.exists() else None), row


def pages(tr):
    prior = Path('/prior')
    check(digest(prior / 'SHA256SUMS') == PRIOR_SEAL, '209_SEAL')
    sealed = seal_entries(prior / 'SHA256SUMS')
    spec = importlib.util.spec_from_file_location('old', OLD)
    old = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(old)

    def before(name):
        p = prior / (name + '.body')
        check(digest(p) == sealed[p.name], '209_FILE')
        return read(p)

    results, candidates = {}, {}
    for sym, (tail, total) in PAGES.items():
        oid = old.identity(before(sym + '-identity'), sym)
        seen, rows, issues = set(), [], []
        prev = None
        for n in range(1, tail + 1):
            name = f'{sym}-page-{n}'
            if n <= 8:
                try:
                    page = before(name)
                except (ValueError, OSError) as e:
                    issues.append([n, str(e)])
                    continue
            else:
                form = {**old.form(sym, oid, 8), 'pageNum': str(n)}
                path, receipt = tr.fetch(name, HIST, form)
                try:
                    check(path is not None and receipt['status'] == '200', 'TRANSPORT')
                    page = read(path)
                except (ValueError, OSError) as e:
                    issues.append([n, str(e)])
                    continue
            try:
                check(page.get('totalAnnouncement') == total, 'TOTAL_DRIFT')
                entries = page['announcements']
                check(isinstance(entries, list) and len(entries) == min(30, total - (n - 1) * 30)
                      and page.get('hasMore') is (n < tail), 'COUNT_OR_TAIL')
                for r in entries:
                    aid, stamp = r['announcementId'], r['announcementTime']
                    check(r['secCode'] == sym and isinstance(aid, str) and aid not in seen
                          and type(stamp) is int and (prev is None or stamp <= prev), 'ISSUER_REPEAT_OR_ORDER')
                    seen.add(aid)
                    prev = stamp
                    rows.append(r)
            except (ValueError, KeyError, AttributeError, TypeError) as e:
                issues.append([n, str(e)])
        candidates[sym] = rows
        results[sym] = dict(expected=total, unique=len(seen), issues=issues, complete=not issues and len(seen) == total)
    return results, candidates


def common_crawl(tr):
    good, results = {}, []
    for series in ('2025-51', '2025-47'):
        for i, name in enumerate(FILES):
            url = 'https://index.commoncrawl.org/CC-MAIN-' + series + '-index?' + urlencode(
                dict(url=ORIGIN + name, matchType='exact', output='json'))
            path, row = tr.fetch(f'cc-{series}-{i}', url)
            result = dict(series=series, original=ORIGIN+name, state='TRANSPORT', hits=0)
            results.append(result)
            if path is None:
                continue
            result['state'] = 'NO_ELIGIBLE_RECORD'
            try:
                valid = []
                for line in path.read_bytes().splitlines():
                    x = json.loads(line)
                    ts = x.get('timestamp', '')
                    length, offset = int(x.get('length', '-1')), int(x.get('offset', '-1'))
                    if (x.get('url') == ORIGIN+name and x.get('status') == '200'
                            and re.fullmatch(r'[0-9]{14}', ts) and ts < '20251231070000'
                            and re.fullmatch(r'[A-Z2-7]{32}', x.get('digest', ''))
                            and re.fullmatch(r'crawl-data/CC-MAIN-' + series + r'/segments/[\w.-]+/warc/[\w.-]+\.warc\.gz', x.get('filename', ''))
                            and 0 < length <= 24*M and 0 <= offset < 2**40):
                        valid.append(x)
                if valid:
                    result.update(state='ELIGIBLE_CAPTURE', hits=len(valid))
                    best = max(valid, key=lambda x: x['timestamp'])
                    if name not in good or best['timestamp'] > good[name]['timestamp']:
                        good[name] = best
            except (TypeError, ValueError, AttributeError):
                result['state'] = 'UNVERIFIED_INDEX_SCHEMA'
    return results, good


def find_attachments(rows):
    already = {'1223379178', '1222949700', '1223158152', '1222952284'}
    out = []
    for sym, entries in rows.items():
        for r in entries:
            aid, title = r['announcementId'], r.get('announcementTitle', '')
            day = datetime.fromtimestamp(r['announcementTime']/1000, CST).date().isoformat()
            if aid in already or day >= '2025-12-31' or '2024' not in title or any(w in title for w in ('英文', '摘要', 'H股公告')):
                continue
            correction = any(w in title for w in ('更正', '修订', '重述', '会计差错', '追溯调整', '撤销'))
            dividend = any(w in title for w in ('利润分配', '权益分派', '分红', '派息', '股利'))
            if not (correction or dividend):
                continue
            pointer = r.get('adjunctUrl', '')
            good = isinstance(pointer, str) and re.fullmatch(r'finalpage/\d{4}-\d{2}-\d{2}/' + re.escape(aid) + r'\.PDF', pointer)
            out.append(dict(symbol=sym, id=aid, title=title, date=day, reportPeriod='FY2024 or FY2024 interim; verify text',
                            url='https://static.cninfo.com.cn/'+pointer if good else None,
                            fields=['resolutionOrChange', 'reportPeriod', 'execution', 'shareBase', 'class', 'cashPerShare'] if dividend
                            else ['affectedReportPeriod', 'disclosureVersion', 'profitAttributable', 'endingShares'],
                            priority=0 if correction or '实施' in title else 1))
    out.sort(key=lambda x: (x['priority'], x['date'], x['symbol'], x['id']))
    selected, deferred, seen = [], [], set()
    for item in out:
        if item['url'] and len(selected) < 24 and item['id'] not in seen:
            selected.append(item)
            seen.add(item['id'])
        else:
            deferred.append(item)
    return selected, deferred


def main():
    phase, pin = sys.argv[1:]
    check(phase in ('index', 'bodies'), 'PHASE')
    a = D / ('213_C1T_LONG_RUN_ACTIVATION_' + phase + '.json')
    check(digest(a) == pin, 'ACTIVATION_HASH')
    activation = read(a)
    check(activation['goalSha256'] == GOAL and activation['phase'] == phase and activation['owner'] == 'Codex', 'ACTIVATION_SCOPE')
    cp = (AUDIT / 'CURRENT_STAGE_CHECKPOINT.md').read_text().split('\nc1tQualification2026:\n')[1]
    cp = re.split(r'\n(?=\S)', cp, maxsplit=1)[0]
    for entry in ('selfAcquisitionLongRunAuthorized: true', f'selfAcquisitionLongRun{phase.title()}ActivationSha256: {pin}',
                  'actualValueOpenAllowed: false', 'realNetworkAllowed: false', 'productionAndTradingAllowed: false'):
        check(('  '+entry) in cp.splitlines(), 'CP_REJECT: '+entry)
    check(digest(D / '212_C1T_LONG_RUN_EVIDENCE_AND_ADMISSION_GOAL.md') == GOAL, 'GOAL')
    for name, path in {'collector':__file__, 'legacyForm':OLD, 'curl':'/usr/bin/curl', 'python':sys.executable, 'ca':CA,
                       'launcher':'/repo/scripts/research-c1t-212-sandbox.sh'}.items():
        check(digest(path) == activation['hashes'][name], 'CLOSURE: '+name)
    check(not Path('/repo/backend/data').exists() and not Path('/repo/backend/prisma').exists(), 'ISOLATION')
    def timed_out(*_):
        raise TimeoutError('DNS_TIMEOUT')
    signal.signal(signal.SIGALRM, timed_out)
    save('activation.json', activation)
    if phase == 'index':
        tr = Transport(23, 16*M)
        archives, captures = common_crawl(tr)
        issuers, rows = pages(tr)
        selected, deferred = find_attachments(rows)
        save('body-plan.json', dict(pdfs=selected, deferred=deferred, captureCandidates=captures))
        save('index-result.json', dict(issuers=issuers, archives=archives, attempts=len(tr.rows), bodyBytes=16*M-tr.left,
                                      bodyPlanSha256=digest(W/'body-plan.json'), transport=tr.rows))
    else:
        raise ValueError('BODIES_NOT_ENABLED')
    seal()
    print('SEALED', phase, digest(W/'SHA256SUMS'), flush=True)


if __name__ == '__main__':
    main()
