"""Real certificate/SNI handshake over a local socketpair, no IP networking."""
import socket
import ssl
import subprocess
import threading
import unittest
from pathlib import Path
from tls_transport import FixedTLS
from source_capture import fixed_requests, HOST


class ConnectedSocket:
    def __init__(self, sock): self.sock=sock
    def settimeout(self, value): self.sock.settimeout(value)
    def connect(self, address): pass  # Already connected AF_UNIX fixture transport.
    def close(self): self.sock.close()
    def __getattr__(self, name): return getattr(self.sock,name)


class RealTLSControl(unittest.TestCase):
    def test_real_certificate_sni_http_and_cleanup(self):
        root=Path('/work/real-tls');root.mkdir()
        subprocess.run(['openssl','req','-config','/dev/null','-x509','-newkey','rsa:2048','-nodes','-days','1',
                        '-subj','/CN='+HOST,'-addext','subjectAltName=DNS:'+HOST,
                        '-keyout',str(root/'key.pem'),'-out',str(root/'cert.pem')],
                       stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,check=True)
        server=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        server.load_cert_chain(root/'cert.pem',root/'key.pem')
        names=[];errors=[]
        server.set_servername_callback(lambda sock,name,ctx:names.append(name))
        client,peer=socket.socketpair()
        def serve():
            try:
                with server.wrap_socket(peer,server_side=True) as secured:
                    request=b''
                    while b'\r\n\r\n' not in request:request+=secured.recv(4096)
                    self.assertIn(('Host: '+HOST).encode(),request)
                    secured.sendall(b'HTTP/1.1 200 OK\r\nContent-Length: 2\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{}')
            except Exception as exc:errors.append(str(exc))
        thread=threading.Thread(target=serve);thread.start()
        context=ssl.create_default_context(cafile=str(root/'cert.pem'))
        transport=FixedTLS(resolver=lambda *a,**k:[(socket.AF_INET,socket.SOCK_STREAM,6,'',('8.8.8.8',443))],
                           make_socket=lambda *a:ConnectedSocket(client),context=context)
        status,headers,chunks=transport(fixed_requests()[0])
        self.assertEqual(b''.join(chunks),b'{}');self.assertEqual(status,200)
        thread.join(5);self.assertFalse(thread.is_alive());self.assertEqual(errors,[])
        self.assertEqual(names,[HOST]);self.assertEqual(transport.audit[0]['stage'],'body_complete')
        (root/'result.json').write_text(__import__('json').dumps({'sni':names,'audit':transport.audit,'external_network':False}))


if __name__=='__main__':unittest.main(verbosity=2)
