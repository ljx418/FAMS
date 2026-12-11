"""Fixed-host transport primitive. No CLI; not an authorization/namespace boundary.

Only an approved isolated relay may instantiate this class. Tests inject sockets.
"""
import http.client
import signal
import socket
import ssl
import time
from contextlib import contextmanager
from source_capture import HOST, fixed_requests, public_address


@contextmanager
def deadline(seconds):
    def expired(signum, frame):
        raise TimeoutError('transport hard deadline')
    old = signal.getsignal(signal.SIGALRM)
    if signal.getitimer(signal.ITIMER_REAL) != (0.0, 0.0):
        raise RuntimeError('nested timers forbidden')
    signal.signal(signal.SIGALRM, expired)
    signal.setitimer(signal.ITIMER_REAL, seconds)
    try:
        yield
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, old)


class FixedTLS:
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
        if self.stopped or self.requests >= 2 or request != fixed_requests()[self.requests]:
            raise ValueError('transport sequence forbidden')
        self.requests += 1  # failed requests also consumed
        remaining = min(30, 180 - (self.clock() - self.started))
        if remaining <= 0:
            self.stopped = True
            raise TimeoutError('scope deadline')
        call_deadline = self.clock() + remaining
        record = {'host': HOST, 'request': request['id'], 'stage': 'before_dns',
                  'dns_used': self.dns, 'tcp_used': self.tcp}
        self.audit.append(record)
        raw = secure = response = None
        try:
            with deadline(remaining):
                record['stage'] = 'dns'
                self.dns += 1
                record['dns_used'] = self.dns
                if self.dns > 2:
                    raise ValueError('DNS budget')
                addresses = self.resolver(HOST, 443, type=socket.SOCK_STREAM)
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
                if self.tcp > 4:
                    raise ValueError('TCP budget')
                raw = self.make_socket(family, kind, proto)
                raw.settimeout(remaining)
                raw.connect(addr)
                record['stage'] = 'tls'
                secure = self.context.wrap_socket(raw, server_hostname=HOST)
                record['tls'] = secure.version()
                record['stage'] = 'http_headers'
                target = request['url'].split(HOST, 1)[1]
                wire = ('GET ' + target + ' HTTP/1.1\r\nHost: ' + HOST +
                        '\r\nAccept: application/json\r\nAccept-Encoding: identity\r\n'
                        'User-Agent: fams-qqq-source-qualification/1\r\nConnection: close\r\n\r\n')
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
            self.stopped = True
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
                if response.status != 200:
                    self.stopped = True
                record['stage'] = 'body_complete'
            except Exception as exc:
                record['error'] = type(exc).__name__ + ': ' + str(exc)
                self.stopped = True
                raise
            finally:
                response.close()
                secure.close()
                raw.close()
        return response.status, headers, chunks()
