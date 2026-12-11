"""Targeted deterministic controls. Run only inside research-sandbox.sh."""
import copy
import hashlib
import json
import os
import socket
import ssl
import subprocess
import sys
import time
import unittest
from pathlib import Path
from fred_authority import (BASE, GATE, RECEIPT, SOURCES, PREFIX,
                                 authorization_inputs, digest, fixed_requests, verify)
from fred_capture import FredTLS, LIMIT, capture
from fred_parse import parse_csv
from tls_transport import deadline


class Sock:
    def __init__(self):
        self.closed, self.sent = False, b''
    def settimeout(self, value): pass
    def connect(self, address): pass
    def sendall(self, data): self.sent += data
    def close(self): self.closed = True
    def version(self): return 'TLSv1.3'


class Context:
    check_hostname = True
    verify_mode = ssl.CERT_REQUIRED
    def wrap_socket(self, sock, server_hostname):
        self.host = server_hostname
        return sock


class Response:
    status = 200
    def __init__(self, sock): self.done = False
    def begin(self): pass
    def getheaders(self): return [('Content-Type', 'application/json')]
    def read(self, size):
        if self.done: return b''
        self.done = True
        return b'{"raw":true}'
    def close(self): pass


class Controls(unittest.TestCase):
    def test_CSV_positive_missing_negative_rate_and_boundaries(self):
        request = fixed_requests()[1]
        raw = b"\xef\xbb\xbfobservation_date,DTB3\r\n2014-01-02,-0.05\r\n2014-01-03,.\r\n2014-01-06,\r\n2014-01-07,0\r\n"
        result = parse_csv(raw, request, digest(raw))
        self.assertEqual((result["rowCount"],result["validCount"],result["missingCount"]),(4,2,2))
        self.assertEqual(result["rows"][0]["value"],"-0.05")
        self.assertIsNone(result["rows"][1]["value"])
        self.assertIsNone(result["rows"][2]["value"])
        self.assertEqual(result["status"],"UNVERIFIED_SOURCE_COMPONENT")
        invalid = [
            b"DATE,OTHER\n2014-01-02,1\n",
            b"DATE,DTB3\n2014-01-02,1",
            b"DATE,DTB3\n2014-01-02,NaN\n",
            b"DATE,DTB3\n2014-01-02,Infinity\n",
            b"DATE,DTB3\n2014-01-02,1\n2014-01-02,2\n",
            b"DATE,DTB3\n2016-01-04,1\n",
            b"DATE,DTB3\n2014-01-02,1,2\n",
            b"DATE,DTB3\n2014-01-02,.\n",
        ]
        for changed in invalid:
            with self.subTest(raw=changed), self.assertRaises(ValueError):
                parse_csv(changed, request, digest(changed))
        with self.assertRaises(ValueError): parse_csv(raw, request, "0"*64)
        bad = copy.deepcopy(request); bad["params"]["coed"]="2016-01-01"
        with self.assertRaises(ValueError): parse_csv(raw, bad, digest(raw))
        for request in (fixed_requests()[0], fixed_requests()[2]):
            series=request["params"]["id"]
            for value in ("0","-1"):
                changed=("DATE,"+series+"\n2014-01-02,"+value+"\n").encode()
                with self.assertRaises(ValueError): parse_csv(changed, request, digest(changed))

    def test_capture_raw_bytes_replay_and_request_drift(self):
        calls = []
        def send(request):
            calls.append(request)
            return 200, {'Set-Cookie': 'SECRET', 'content-length': '4'}, iter([b'raw!'])
        root = Path('/work/fred-positive')
        result = capture(root, fixed_requests(), send)
        self.assertEqual(result['status'], 'captured')
        self.assertEqual(len(calls), 3)
        self.assertFalse(result['remoteBodyParsed'])
        self.assertNotIn('SECRET', (root / 'capture.json').read_text())
        for i in range(3):
            self.assertEqual(digest((root / f'{i}.raw').read_bytes()), result['requests'][i]['sha256'])
        with self.assertRaises(FileExistsError): capture(root, fixed_requests(), send)
        for i, field in enumerate(('host', 'path', 'url', 'params')):
            requests = copy.deepcopy(fixed_requests())
            requests[0][field] = 'bad'
            with self.assertRaises(ValueError): capture('/work/fred-drift-' + str(i), requests, send)
        self.assertEqual(len(calls), 3)

    def test_capture_failure_stop_partial_and_budgets(self):
        for status in (301, 403, 429):
            calls = []
            def send(request):
                calls.append(request)
                return status, {}, iter([b'error-body'])
            root = Path('/work/fred-http-' + str(status))
            result = capture(root, fixed_requests(), send)
            self.assertEqual(len(calls), 1)
            self.assertNotEqual(result['status'], 'captured')
            self.assertTrue((root / '0.consumed.json').exists())
            self.assertFalse((root / '1.consumed.json').exists())
            self.assertEqual((root / '0.raw').read_bytes(), b'error-body')
        def partial(request):
            def body():
                yield b'partial'
                raise TimeoutError('injected timeout')
            return 200, {}, body()
        root = Path('/work/fred-partial')
        result = capture(root, fixed_requests(), partial)
        self.assertEqual(result['status'], 'stopped')
        self.assertEqual(result['requests'][0]['sha256'], digest(b'partial'))
        self.assertIn('TimeoutError', (root / '0.progress.jsonl').read_text())
        huge = capture('/work/fred-huge', fixed_requests(), lambda request: (200, {}, iter([b'x' * (LIMIT + 1)])))
        self.assertEqual(huge['totalBytes'], LIMIT)
        self.assertEqual(len(huge['requests']), 1)
        for name, headers in [('gzip', {'content-encoding': 'gzip'}), ('length', {'content-length': '20'})]:
            result = capture('/work/fred-' + name, fixed_requests(), lambda request: (200, headers, iter([b'x'])))
            self.assertEqual(result['status'], 'stopped')
        now = [0]
        def late(request):
            now[0] += 31
            return 200, {}, iter([b'x'])
        result = capture('/work/fred-late', fixed_requests(), late, clock=lambda: now[0])
        self.assertEqual(result['status'], 'stopped')

    def test_TLS_sequence_host_SNI_private_IP_and_disabled_validation(self):
        sockets, hosts = [], []
        context = Context()
        def factory(*args):
            sock = Sock()
            sockets.append(sock)
            return sock
        def resolver(host, port, **kwargs):
            hosts.append(host)
            return [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('8.8.8.8', 443))]
        transport = FredTLS(resolver=resolver, make_socket=factory, context=context, response_factory=Response)
        for request in fixed_requests():
            status, headers, chunks = transport(request)
            self.assertEqual(b''.join(chunks), b'{"raw":true}')
            self.assertEqual(context.host, 'fred.stlouisfed.org')
            self.assertIn(b'Host: fred.stlouisfed.org', sockets[-1].sent)
        self.assertEqual((transport.requests, transport.dns, transport.tcp), (3, 3, 3))
        self.assertTrue(all(x.closed for x in sockets))
        with self.assertRaises(ValueError): transport(fixed_requests()[0])
        made = []
        private = FredTLS(resolver=lambda *a, **k: [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('127.0.0.1', 443))],
                               make_socket=lambda *a: made.append(a), context=Context())
        with self.assertRaises(ValueError): private(fixed_requests()[0])
        self.assertEqual(made, [])
        bad = Context()
        bad.check_hostname = False
        with self.assertRaises(ValueError): FredTLS(context=bad)
        with self.assertRaises(TimeoutError):
            with deadline(.03): time.sleep(.06)

    def fixture(self, name):
        repo, work = Path('/work') / ('fred-repo-' + name), Path('/work') / ('fred-job-' + name)
        repo.mkdir()
        work.mkdir()
        inputs = authorization_inputs('/repo')
        for rel, data in inputs.items():
            at = repo / rel
            at.parent.mkdir(parents=True, exist_ok=True)
            at.write_bytes(data)
        for rel in SOURCES:
            at = repo / rel
            at.parent.mkdir(parents=True, exist_ok=True)
            at.write_bytes((Path('/repo') / rel).read_bytes())
        ledger_path = repo / (BASE + '34_CAMPAIGN_NETWORK_LEDGER.json')
        ledger = json.loads(ledger_path.read_text())
        ledger['dataGET'].update(reserved=3, reservedJobId=work.name)
        ledger['dataGET']['fred'].update(reserved=3, reservedJobId=work.name)
        ledger_path.write_text(json.dumps(ledger))
        inputs = authorization_inputs(repo)
        st = work.stat()
        receipt = {'approved': True, 'jobId': work.name, 'stage': 'QQQ-1', 'attempt': 'C0', 'maxRequests': 3,
                   'nativeIdentity': {'device': st.st_dev, 'inode': st.st_ino},
                   'userDecisionEvidence': 'SYNTHETIC_TEST_ONLY', 'requests': fixed_requests(),
                   'sources': {p: digest((repo / p).read_bytes()) for p in SOURCES},
                   'plans': {p: digest(raw) for p, raw in inputs.items()},
                   'budgetReservation': {'budgetClass': 'fredGET', 'count': 3,
                                         'requestIds': [x['id'] for x in fixed_requests()],
                                         'priorConsumed': 0, 'campaignConsumedBefore': 4}}
        (repo / RECEIPT).write_text(json.dumps(receipt))
        (repo / GATE).write_text(json.dumps({'status': 'USER_AUTHORIZED_FRED_DEVELOPMENT_GET',
                                           'jobId': work.name, 'receiptSha256': digest((repo / RECEIPT).read_bytes())}))
        return repo, work

    def test_authority_positive_source_drift_wrong_root_and_plan_closure(self):
        repo, work = self.fixture('authority')
        verify(repo, work.name, work)
        with self.assertRaises(ValueError): verify(repo, 'wrong-job', work)
        other = Path('/work/fred-other-root')
        other.mkdir()
        with self.assertRaises(ValueError): verify(repo, work.name, other)
        source = repo / (PREFIX + 'fred_capture.py')
        source.write_text('drift')
        with self.assertRaises(ValueError): verify(repo, work.name, work)
        repo, work = self.fixture('receipt')
        receipt = json.loads((repo / RECEIPT).read_text())
        receipt['sources']['scripts/not-allowed.sh'] = '0' * 64
        (repo / RECEIPT).write_text(json.dumps(receipt))
        gate = json.loads((repo / GATE).read_text())
        gate['receiptSha256'] = digest((repo / RECEIPT).read_bytes())
        (repo / GATE).write_text(json.dumps(gate))
        with self.assertRaises(ValueError): verify(repo, work.name, work)
        repo, work = self.fixture('authorization')
        (repo / (BASE + '59_EASTMONEY_USER_AUTHORIZATION_RECEIPT.json')).write_text('{}')
        with self.assertRaises(ValueError): verify(repo, work.name, work)

    def test_metadata_bootstrap_positive_and_source_drift(self):
        script = (Path('/repo/scripts/research-qqq-fred-sandbox.sh')).read_text()
        bootstrap = script.split("<<'FRED_FREEZE'\n", 1)[1].split('\nFRED_FREEZE', 1)[0]
        repo, work = self.fixture('bootstrap-positive')
        result = subprocess.run([sys.executable, '-I', '-S', '-B', '-', str(repo), str(work), work.name, 'live'],
                                input=bootstrap.encode(), capture_output=True)
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        self.assertTrue((work / '.launch-consumed').exists())
        verify(work / 'snapshot', work.name, work)
        result = subprocess.run([sys.executable, '-I', '-S', '-B', '-', str(repo), str(work), work.name, 'live'],
                                input=bootstrap.encode(), capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        repo, work = self.fixture('bootstrap-drift')
        (repo / (PREFIX + 'fred_capture.py')).write_text('drift')
        result = subprocess.run([sys.executable, '-I', '-S', '-B', '-', str(repo), str(work), work.name, 'live'],
                                input=bootstrap.encode(), capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((work / 'snapshot').exists())


if __name__ == '__main__':
    if os.environ.get('FAMS_RESEARCH_SANDBOX') != 'offline-v1':
        raise RuntimeError('tests require default offline research sandbox')
    unittest.main(verbosity=2)
