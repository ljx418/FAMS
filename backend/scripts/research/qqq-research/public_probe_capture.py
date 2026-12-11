"""Frozen public diagnostic probe batches; bodies remain uninterpreted bytes."""
import hashlib
import http.client
import json
import os
import socket
import ssl
import time
from pathlib import Path
from urllib.parse import urlsplit
from public_probe_authority import batch_paths, fixed_requests, verify, canonical_url, validate_headers
from source_capture import public_address, write_once
from tls_transport import deadline

LIMIT = 4 * 1024 * 1024


def probe_wire(request):
    canonical_url(request['url']);validate_headers(request['headers'])
    parts=urlsplit(request['url']);target=parts.path+('?' + parts.query if parts.query else '')
    lines=['GET '+target+' HTTP/1.1','Host: '+parts.hostname]
    for key in ('User-Agent','Referer','Accept','Accept-Encoding'):
        if key in request['headers']:lines.append(key+': '+request['headers'][key])
    lines.extend(['Connection: close','',''])
    return '\r\n'.join(lines).encode('ascii')

class ProbeTLS:
    def __init__(self, requests, resolver=socket.getaddrinfo, make_socket=socket.socket,
                 context=None, response_factory=http.client.HTTPResponse, clock=time.monotonic):
        self.expected = requests
        self.resolver, self.make_socket = resolver, make_socket
        self.context = context or ssl.create_default_context()
        if not self.context.check_hostname or self.context.verify_mode != ssl.CERT_REQUIRED:
            raise ValueError('TLS verification required')
        self.response_factory, self.clock = response_factory, clock
        self.started = clock()
        self.requests = self.dns = self.tcp = 0
        self.stopped = False
        self.audit = []

    def __call__(self, request):
        if self.stopped or self.requests >= len(self.expected) or request != self.expected[self.requests]:
            raise ValueError('fixed transport sequence')
        self.requests += 1
        host = urlsplit(request['url']).hostname
        remaining = min(30, 180 - (self.clock() - self.started))
        if remaining <= 0:
            self.stopped = True
            raise TimeoutError('scope deadline')
        finish_at = self.clock() + remaining
        entry = {'requestId': request['id'], 'host': host, 'stage': 'before_dns'}
        self.audit.append(entry)
        raw = secure = response = None
        try:
            with deadline(remaining):
                entry['stage'] = 'dns'
                self.dns += 1
                entry['dnsUsed'] = self.dns
                if self.dns > len(self.expected):
                    raise ValueError('DNS budget')
                addresses = self.resolver(host, 443, type=socket.SOCK_STREAM)
                if not addresses:
                    raise ValueError('empty DNS')
                for family, kind, proto, _, addr in addresses:
                    if family not in (socket.AF_INET, socket.AF_INET6) or addr[1] != 443:
                        raise ValueError('address family/port')
                    public_address(addr[0])
                family, kind, proto, _, addr = addresses[0]
                entry.update(stage='connect', address=addr[0])
                self.tcp += 1
                entry['tcpUsed'] = self.tcp
                if self.tcp > 2*len(self.expected):
                    raise ValueError('TCP budget')
                raw = self.make_socket(family, kind, proto)
                raw.settimeout(remaining)
                raw.connect(addr)
                entry['stage'] = 'tls'
                secure = self.context.wrap_socket(raw, server_hostname=host)
                entry.update(tls=secure.version(), stage='http_headers')
                secure.sendall(probe_wire(request))
                response = self.response_factory(secure)
                response.begin()
                headers = {}
                for key, value in response.getheaders():
                    key = key.lower()
                    if key in headers and key in ('content-length', 'content-encoding'):
                        raise ValueError('ambiguous response headers')
                    headers[key] = value
                entry.update(status=response.status, stage='body')
        except Exception as exc:
            self.stopped = True
            entry['error'] = type(exc).__name__ + ': ' + str(exc)
            for handle in (response, secure, raw):
                if handle is not None:
                    handle.close()
            raise

        def chunks():
            try:
                left = finish_at - self.clock()
                if left <= 0:
                    raise TimeoutError('body deadline')
                with deadline(left):
                    while True:
                        chunk = response.read(65536)
                        if not chunk:
                            break
                        yield chunk
                if response.status != 200:
                    self.stopped = True
                entry['stage'] = 'body_complete'
            except Exception as exc:
                self.stopped = True
                entry['error'] = type(exc).__name__ + ': ' + str(exc)
                raise
            finally:
                for handle in (response, secure, raw):
                    handle.close()
        return response.status, headers, chunks()




def capture(root, requests, transport, batch, repo='/repo', clock=time.monotonic):
    if requests != fixed_requests(repo,batch):
        raise ValueError('fixed public probe request set')
    root = Path(root)
    if not root.resolve().is_relative_to('/work'):
        raise ValueError('output must be /work')
    root.mkdir(exist_ok=False)
    began, total = clock(), 0
    result = {'status': 'running', 'requests': [], 'remoteBodyParsed': False}
    try:
        for i, request in enumerate(requests):
            if clock() - began >= 180:
                raise TimeoutError('scope deadline')
            write_once(root / f'{i}.consumed.json', json.dumps(request, sort_keys=True).encode())
            entry = {'id': request['id'], 'url': request['url'], 'budgetTrack': 'public_probe', 'state': 'consumed', 'bytes': 0,
                     'sha256': hashlib.sha256(b'').hexdigest()}
            result['requests'].append(entry)
            def progress():
                with (root / f'{i}.progress.jsonl').open('ab') as output:
                    output.write((json.dumps(entry, sort_keys=True) + '\n').encode())
                    output.flush()
                    os.fsync(output.fileno())
            progress()
            chunks = None
            hasher, start = hashlib.sha256(), clock()
            try:
                status, headers, chunks = transport(request)
                entry['httpStatus'] = status
                entry['headers'] = {k.lower(): v for k, v in headers.items()
                                    if k.lower() in ('content-type', 'content-length', 'content-encoding', 'location')}
                with (root / f'{i}.raw').open('xb') as output:
                    try:
                        for chunk in chunks:
                            if clock() - start >= 30 or clock() - began >= 180:
                                raise TimeoutError('body deadline')
                            if not isinstance(chunk, bytes):
                                raise ValueError('nonbyte body')
                            allowed = min(request['maxBodyBytes'] - entry['bytes'], sum(r['maxBodyBytes'] for r in requests) - total)
                            part = chunk[:allowed]
                            output.write(part)
                            hasher.update(part)
                            entry['bytes'] += len(part)
                            total += len(part)
                            output.flush()
                            os.fsync(output.fileno())
                            entry['sha256'] = hasher.hexdigest()
                            progress()
                            if len(chunk) > allowed:
                                raise ValueError('response body budget')
                    finally:
                        output.flush()
                        os.fsync(output.fileno())
                if clock() - start >= 30:
                    raise TimeoutError('request deadline')
                if status != 200:
                    raise ValueError('HTTP_' + str(status))
                if entry['headers'].get('content-encoding', 'identity').lower() not in ('identity', ''):
                    raise ValueError('compressed response not supported')
                if 'content-length' in entry['headers']:
                    length = entry['headers']['content-length']
                    if not length.isascii() or not length.isdecimal() or int(length) != entry['bytes']:
                        raise ValueError('response content length mismatch')
                entry['state'] = 'raw_bytes_captured_unqualified'
            except Exception as exc:
                entry.update(state='failed', error=type(exc).__name__ + ': ' + str(exc))
                result['status'] = 'stopped_http429' if entry.get('httpStatus') == 429 else 'stopped'
                break
            finally:
                entry['sha256'] = hasher.hexdigest()
                if chunks is not None:
                    close = getattr(chunks, 'close', None)
                    if close:
                        close()
                progress()
        else:
            result['status'] = 'captured'
    except Exception as exc:
        result.update(status='stopped', error=type(exc).__name__ + ': ' + str(exc))
    finally:
        result['totalBytes'] = total
        write_once(root / 'capture.json', json.dumps(result, sort_keys=True).encode())
    return result


def main():
    import argparse
    parser=argparse.ArgumentParser()
    parser.add_argument('--batch',required=True)
    args=parser.parse_args()
    root=Path('/work');paths=batch_paths(args.batch)
    gate=json.loads((Path('/repo')/paths['GATE']).read_text())
    job_id=gate['jobId']
    receipt=verify('/repo',args.batch,job_id,root)
    if os.environ.get('FAMS_RESEARCH_SANDBOX')!='qqq-public-probe-relay-v1':
        raise ValueError('fixed relay boundary missing')
    write_once(root/'.egress-consumed',job_id.encode())
    transport=ProbeTLS(receipt['requests'])
    try:
        result=capture(root/'capture',receipt['requests'],transport,args.batch)
    finally:
        write_once(root/'transport-audit.json',json.dumps(transport.audit,sort_keys=True).encode())
    print(json.dumps({'status':result['status'],'requests':len(result['requests']),'bytes':result['totalBytes']}))
    if result['status']!='captured':raise SystemExit(1)


if __name__=='__main__':main()
