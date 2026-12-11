"""Fixed official-document relay. Remote bodies remain unparsed raw bytes."""
import hashlib
import json
import os
import socket
import ssl
import time
import http.client
from pathlib import Path
from urllib.parse import urlsplit
from source_capture import public_address, write_once
from tls_transport import deadline

BASE = 'docs/audits/qqq-research/'
PREFIX = 'backend/scripts/research/qqq-research/'
SOURCES = {PREFIX+n for n in ('official_capture.py','tls_transport.py','source_capture.py','chart_source.py')} | {'scripts/research-qqq-official-documents-sandbox.sh'}
PLANS = {BASE+n for n in ('33_CAMPAIGN_USER_AUTHORIZATION_RECEIPT.json','79_NYSE_HISTORY_CALENDAR_REQUESTS.json','31_OFFICIAL_DOCUMENT_SCOPE.json','30_CAMPAIGN_PROPOSAL_MANIFEST.json','78_NYSE_HISTORY_CALENDAR_DELTA.md')}
URLS = (('NYSE-historical-closings','https://www.nyse.com/pdfs/closings.pdf'),)
LIMIT = 4*1024*1024


def fixed_requests():
    return [{'id':name,'method':'GET','url':url,'maxBodyBytes':LIMIT,'retry':0,'redirect':0,
             'role':'official_document_not_market_price'} for name,url in URLS]


def sha(path):return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def verify(repo, job_id, work, fixture=False):
    repo=Path(repo)
    gate=json.loads((repo/(BASE+'80_NYSE_HISTORY_CALENDAR_GATE.json')).read_text())
    receipt_path=repo/(BASE+'80_NYSE_HISTORY_CALENDAR_RECEIPT.json')
    if gate['status'] != ('OFFLINE_OFFICIAL_FIXTURE_ONLY' if fixture else 'USER_AUTHORIZED_OFFICIAL_DOCUMENT_GET') or gate['jobId']!=job_id:
        raise ValueError('official gate scope')
    if sha(receipt_path)!=gate['receiptSha256']:raise ValueError('receipt hash')
    r=json.loads(receipt_path.read_text())
    if r['approved'] is not (not fixture) or r['jobId']!=job_id or r['stage']!='QQQ-1' or r['attempt']!='C0' or r['maxRequests']!=1:
        raise ValueError('receipt scope')
    st=Path(work).stat()
    if r['nativeIdentity']!={'device':st.st_dev,'inode':st.st_ino}:raise ValueError('native work identity')
    expected_sources=SOURCES | ({PREFIX+'official_fixture.py'} if fixture else set())
    if set(r['sources'])!=expected_sources or set(r['plans'])!=PLANS:raise ValueError('input closure')
    for rel,digest in {**r['sources'],**r['plans']}.items():
        at=repo
        for part in Path(rel).parts:
            at=at/part
            if at.is_symlink():raise ValueError('symlink input')
        if sha(at)!=digest:raise ValueError('input hash')
    campaign=repo/(BASE+'33_CAMPAIGN_USER_AUTHORIZATION_RECEIPT.json')
    c=json.loads(campaign.read_text())
    plan=json.loads((repo/(BASE+'79_NYSE_HISTORY_CALENDAR_REQUESTS.json')).read_text())
    if c['status']!='USER_AUTHORIZED_SERIAL_CAMPAIGN' or not c['userDecisionEvidence']:
        raise ValueError('campaign authority')
    if c['proposalManifestSha256']!=sha(repo/(BASE+'30_CAMPAIGN_PROPOSAL_MANIFEST.json')) or plan['campaignReceiptSha256']!=sha(campaign):
        raise ValueError('campaign linkage')
    if plan['requests']!=fixed_requests() or plan['maxGET']!=1 or plan['budgetClass']!='discoveredOfficialGET':
        raise ValueError('exact official request scope')
    reservation=r['budgetReservation']
    if reservation!={'budgetClass':'discoveredOfficialGET','count':1,'requestIds':[x['id'] for x in fixed_requests()]}:
        raise ValueError('budget reservation')
    if not r['userDecisionEvidence']:raise ValueError('decision evidence')
    return r


class OfficialTLS:
    def __init__(self, resolver=socket.getaddrinfo, make_socket=socket.socket,
                 context=None, response_factory=http.client.HTTPResponse,
                 clock=time.monotonic):
        self.resolver = resolver
        self.make_socket = make_socket
        self.context = context or ssl.create_default_context()
        if not self.context.check_hostname or self.context.verify_mode != ssl.CERT_REQUIRED:
            raise ValueError('TLS verification required')
        self.response_factory = response_factory
        self.clock = clock
        self.started = clock()
        self.requests = self.dns = self.tcp = 0
        self.stopped = False
        self.audit = []

    def __call__(self, request):
        if self.stopped or self.requests >= 1 or request != fixed_requests()[self.requests]:
            raise ValueError('transport sequence forbidden')
        host=urlsplit(request['url']).hostname
        self.requests += 1  # failed requests also consumed
        remaining = min(30, 180 - (self.clock() - self.started))
        if remaining <= 0:
            self.stopped = True
            raise TimeoutError('scope deadline')
        call_deadline = self.clock() + remaining
        record = {'host': host, 'request': request['id'], 'stage': 'before_dns',
                  'dns_used': self.dns, 'tcp_used': self.tcp}
        self.audit.append(record)
        raw = secure = response = None
        try:
            with deadline(remaining):
                record['stage'] = 'dns'
                self.dns += 1
                record['dns_used'] = self.dns
                if self.dns > 1:
                    raise ValueError('DNS budget')
                addresses = self.resolver(host, 443, type=socket.SOCK_STREAM)
                # Validate the whole returned set before using one. No DNS on connect.
                for family, kind, proto, name, addr in addresses:
                    if family not in (socket.AF_INET, socket.AF_INET6):
                        raise ValueError('address family')
                    public_address(addr[0])
                    if addr[1] != 443:
                        raise ValueError('port mismatch')
                if not addresses:
                    raise ValueError('empty DNS answer')
                family, kind, proto, _, addr = addresses[0]
                record['stage'] = 'connect'
                self.tcp += 1
                record['tcp_used'] = self.tcp
                record['address'] = addr[0]
                if self.tcp > 2:
                    raise ValueError('TCP budget')
                raw = self.make_socket(family, kind, proto)
                raw.settimeout(remaining)
                raw.connect(addr)
                record['stage'] = 'tls'
                secure = self.context.wrap_socket(raw, server_hostname=host)
                record['tls'] = secure.version()
                record['stage'] = 'http_headers'
                parts=urlsplit(request['url'])
                target=parts.path + ('?' + parts.query if parts.query else '')
                wire = ('GET ' + target + ' HTTP/1.1\r\nHost: ' + host +
                        '\r\nAccept: text/html,application/pdf;q=0.9,*/*;q=0.1\r\nAccept-Encoding: identity\r\n'
                        'User-Agent: fams-qqq-official-documents/1\r\nConnection: close\r\n\r\n')
                secure.sendall(wire.encode('ascii'))
                response = self.response_factory(secure)
                response.begin()
                headers = {}
                for key, value in response.getheaders():
                    key = key.lower()
                    if key in headers and key in ('content-length', 'content-encoding'):
                        raise ValueError('ambiguous response headers')
                    headers[key] = value
                record['status'] = response.status
                record['stage'] = 'body'
                # Stream under a second timer sharing the original deadline.
            finish_at = call_deadline
        except Exception as exc:
            record['error'] = type(exc).__name__ + ': ' + str(exc)
            self.stopped = False
            if response is not None: response.close()
            if secure is not None: secure.close()
            if raw is not None: raw.close()
            raise

        def chunks():
            try:
                left = finish_at - self.clock()
                if left <= 0:
                    raise TimeoutError('request deadline')
                with deadline(left):
                    while True:
                        chunk = response.read(65536)
                        if not chunk:
                            break
                        yield chunk
                if response.status == 429:
                    self.stopped = True
                record['stage'] = 'body_complete'
            except Exception as exc:
                record['error'] = type(exc).__name__ + ': ' + str(exc)
                self.stopped = False
                raise
            finally:
                response.close()
                secure.close()
                raw.close()
        return response.status, headers, chunks()


def capture(root, requests, transport, clock=time.monotonic):
    if requests!=fixed_requests():raise ValueError('exact request set differs')
    root=Path(root)
    if not root.resolve().is_relative_to('/work'):raise ValueError('output must be native /work')
    root.mkdir(exist_ok=False)
    began=clock();total=0;rows=[]
    summary={'status':'running','requests':rows,'remote_body_parsed':False}
    try:
        for i,request in enumerate(requests):
            if clock()-began>=180:raise TimeoutError('scope deadline')
            write_once(root/f'{i}.consumed.json',json.dumps(request).encode())
            entry={'id':request['id'],'state':'consumed','bytes':0};rows.append(entry)
            def progress():
                with (root/f'{i}.progress.jsonl').open('ab') as f:
                    f.write((json.dumps(entry,sort_keys=True)+'\n').encode());f.flush();os.fsync(f.fileno())
            progress();digest=hashlib.sha256();chunks=None;start=clock()
            try:
                status,headers,chunks=transport(request)
                entry['httpStatus']=status
                entry['headers']={k.lower():v for k,v in headers.items() if k.lower() in ('content-type','content-length','content-encoding','location')}
                with (root/f'{i}.raw').open('xb') as output:
                    try:
                        for chunk in chunks:
                            if clock()-start>=30 or clock()-began>=180:raise TimeoutError('body deadline')
                            if not isinstance(chunk,bytes):raise ValueError('nonbyte body')
                            allowed=min(LIMIT-entry['bytes'],LIMIT-total)
                            part=chunk[:allowed];output.write(part);digest.update(part)
                            entry['bytes']+=len(part);total+=len(part)
                            output.flush();os.fsync(output.fileno());entry['sha256']=digest.hexdigest();progress()
                            if len(chunk)>allowed:raise ValueError('body budget')
                    finally:output.flush();os.fsync(output.fileno())
                if status!=200:raise ValueError('HTTP_'+str(status))
                if entry['headers'].get('content-encoding','identity').lower() not in ('identity',''):
                    raise ValueError('compressed body not supported')
                entry['state']='raw_document_pending_offline_validation'
            except Exception as exc:
                entry['state']='failed';entry['error']=type(exc).__name__+': '+str(exc)
                if entry.get('httpStatus')==429:
                    summary['status']='stopped_http429';break
            finally:
                entry['sha256']=digest.hexdigest();progress()
                if chunks is not None:
                    close=getattr(chunks,'close',None)
                    if close:close()
        else:summary['status']='captured' if all(x['state']=='raw_document_pending_offline_validation' for x in rows) else 'partial'
    except Exception as exc:
        summary['status']='stopped';summary['error']=type(exc).__name__+': '+str(exc)
        raise
    finally:
        summary['totalBytes']=total
        write_once(root/'capture.json',json.dumps(summary,sort_keys=True).encode())
    return summary


def main():
    gate=Path('/repo')/(BASE+'80_NYSE_HISTORY_CALENDAR_GATE.json')
    job_id=json.loads(gate.read_text())['jobId']
    verify('/repo',job_id,'/work')
    write_once(Path('/work/.egress-consumed'),job_id.encode())
    transport=OfficialTLS()
    try:result=capture('/work/capture',fixed_requests(),transport)
    finally:write_once(Path('/work/transport-audit.json'),json.dumps(transport.audit).encode())
    if result['status']!='captured':raise SystemExit(1)


if __name__=='__main__':main()
