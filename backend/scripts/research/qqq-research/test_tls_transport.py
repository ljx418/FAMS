import signal
import socket
import ssl
import unittest
from tls_transport import FixedTLS, deadline
from source_capture import fixed_requests, HOST


class Sock:
    def __init__(self): self.sent = b''; self.closed = False
    def settimeout(self, value): self.timeout = value
    def connect(self, address): self.address = address
    def sendall(self, wire): self.sent += wire
    def close(self): self.closed = True
    def version(self): return 'TLSv1.3'


class Context:
    check_hostname = True
    verify_mode = ssl.CERT_REQUIRED
    def wrap_socket(self, raw, server_hostname):
        assert server_hostname == HOST
        return raw


class Response:
    status = 200
    headers = [('Content-Type', 'application/json')]
    def __init__(self, sock): self.done = False
    def begin(self): pass
    def getheaders(self): return self.headers
    def read(self, size):
        if self.done: return b''
        self.done = True
        return b'{}'
    def close(self): pass


class TLSControls(unittest.TestCase):
    def make(self, response=Response, ip='8.8.8.8', clock=lambda: 0):
        self.sockets = []
        def sock(*args):
            s = Sock(); self.sockets.append(s); return s
        return FixedTLS(resolver=lambda *a, **k: [(socket.AF_INET, socket.SOCK_STREAM, 6, '', (ip, 443))],
                        make_socket=sock, context=Context(), response_factory=response, clock=clock)

    def test_exact_sequence_tls_and_cleanup(self):
        t = self.make()
        for request in fixed_requests():
            status, headers, chunks = t(request)
            self.assertEqual(b''.join(chunks), b'{}')
            self.assertEqual(status, 200)
        self.assertEqual((t.requests, t.dns, t.tcp), (2, 2, 2))
        self.assertTrue(all(s.closed for s in self.sockets))
        self.assertIn(b'Accept-Encoding: identity', self.sockets[0].sent)
        with self.assertRaises(ValueError): t(fixed_requests()[0])

    def test_private_address_before_socket(self):
        t = self.make(ip='127.0.0.1')
        with self.assertRaises(ValueError): t(fixed_requests()[0])
        self.assertEqual(self.sockets, [])

    def test_error_no_retry_or_redirect(self):
        class Error(Response): status = 429
        t = self.make(response=Error)
        status, _, chunks = t(fixed_requests()[0]); list(chunks)
        self.assertEqual(status, 429)
        with self.assertRaises(ValueError): t(fixed_requests()[1])
        self.assertEqual(t.tcp, 1)

    def test_compressed_bytes_preserved_for_controller_rejection(self):
        class Compressed(Response): headers = [('Content-Encoding', 'gzip')]
        t = self.make(response=Compressed)
        status, headers, chunks = t(fixed_requests()[0])
        self.assertEqual(b''.join(chunks), b'{}')
        self.assertEqual(headers['content-encoding'], 'gzip')
        self.assertTrue(self.sockets[0].closed)

    def test_tls_certificate_failure(self):
        class BadContext(Context):
            def wrap_socket(self, *a, **k): raise ssl.SSLCertVerificationError('test')
        t = self.make(); t.context = BadContext()
        with self.assertRaises(ssl.SSLCertVerificationError): t(fixed_requests()[0])
        self.assertTrue(t.stopped)
        self.assertEqual(t.audit[0]["stage"], "tls")
        self.assertIn("SSLCertVerificationError", t.audit[0]["error"])
        self.assertTrue(self.sockets[0].closed)

    def test_real_deadline(self):
        # Real OS timer, no network or blocking external service.
        with self.assertRaises(TimeoutError):
            with deadline(0.01): signal.pause()
        self.assertEqual(signal.getitimer(signal.ITIMER_REAL), (0.0, 0.0))


if __name__ == '__main__': unittest.main(verbosity=2)
