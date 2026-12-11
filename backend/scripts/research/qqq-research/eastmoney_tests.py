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
from eastmoney_authority import (BASE, GATE, RECEIPT, SOURCES, PREFIX,
                                 authorization_inputs, digest, fixed_requests, verify)
from eastmoney_capture import EastmoneyTLS, LIMIT, capture
from eastmoney_parse import bind_kline_request, parse_identity, parse_kline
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


def identity_raw(symbol='QQQ'):
    names = {'QQQ': 'Invesco QQQ Trust, Series 1', 'SPY': 'SPDR S&P 500 ETF Trust'}
    return json.dumps({'result': [{'code': symbol, 'market': '105', 'shortName': names[symbol],
                                 'innerCode': 'identity-1', 'securityTypeName': '美股'}]}).encode()


class Controls(unittest.TestCase):
    def test_identity_positive_and_negative_controls(self):
        raw = identity_raw()
        result = parse_identity(raw, 'QQQ', digest(raw))
        self.assertEqual(result['secid'], '105.QQQ')
        self.assertEqual(result['status'], 'SOURCE_OBSERVATION_IDENTITY_PENDING_ISSUER_BINDING')
        obj = json.loads(raw)
        obj['result'].append(dict(obj['result'][0], market='1'))
        mixed_markets = json.dumps(obj).encode()
        self.assertEqual(parse_identity(mixed_markets, 'QQQ', digest(mixed_markets))['secid'], '105.QQQ')
        for field, bad in [('code', 'QQQM'), ('market', '1'), ('innerCode', ''),
                           ('shortName', 'QQQ similar fund'), ('securityTypeName', '指数')]:
            obj = json.loads(raw)
            obj['result'][0][field] = bad
            changed = json.dumps(obj).encode()
            with self.subTest(field=field), self.assertRaises(ValueError):
                parse_identity(changed, 'QQQ', digest(changed))
        obj = json.loads(raw)
        obj['result'] *= 2
        changed = json.dumps(obj).encode()
        with self.assertRaises(ValueError): parse_identity(changed, 'QQQ', digest(changed))
        with self.assertRaises(ValueError): parse_identity(raw, 'QQQ', '0' * 64)
        bad = b'{"result":[],"result":[]}'
        with self.assertRaises(ValueError): parse_identity(bad, 'QQQ', digest(bad))

    def test_kline_scope_semantics_and_negative_controls(self):
        templates = json.loads((Path('/repo') / (BASE + '56_EASTMONEY_REQUESTS.json')).read_text())['requests']
        template = templates[2]
        raw_identity = identity_raw()
        identity = parse_identity(raw_identity, 'QQQ', digest(raw_identity))
        with self.assertRaises(ValueError): bind_kline_request(template, identity, '1' * 64)
        identity['status'] = 'IDENTITY_ACCEPTED_ISSUER_BOUND'
        identity['issuerRawSha256'] = '2' * 64
        bound_identity_raw = json.dumps(identity, sort_keys=True).encode()
        request = bind_kline_request(template, bound_identity_raw, digest(bound_identity_raw))
        obj = {'rc': 0, 'data': {'code': 'QQQ', 'klines': ['2014-01-02,10,11,12,9,100,1000,1,1,1,1']}}
        raw = json.dumps(obj).encode()
        result = parse_kline(raw, request, digest(raw), templates, bound_identity_raw)
        self.assertEqual(result['rowCount'], 1)
        self.assertEqual(result['status'], 'RAW_SEMANTICS_UNVERIFIED')
        for bad_line in ['2014-01-02,,11,12,9,100,1000,1,1,1,1',
                         '2014-01-02,13,11,12,9,100,1000,1,1,1,1',
                         '2014-01-02,NaN,11,12,9,100,1000,1,1,1,1',
                         '2014-01-02,10,11,12,9,-1,1000,1,1,1,1',
                         '2013-12-31,10,11,12,9,100,1000,1,1,1,1']:
            bad = copy.deepcopy(obj)
            bad['data']['klines'] = [bad_line]
            data = json.dumps(bad).encode()
            with self.assertRaises(ValueError): parse_kline(data, request, digest(data), templates, bound_identity_raw)
        for key, value in [('code', 'SPY'), ('fqt', '1')]:
            bad = copy.deepcopy(obj)
            bad['data'][key] = value
            data = json.dumps(bad).encode()
            with self.assertRaises(ValueError): parse_kline(data, request, digest(data), templates, bound_identity_raw)
        bad = copy.deepcopy(obj)
        bad['data']['klines'] *= 2
        data = json.dumps(bad).encode()
        with self.assertRaises(ValueError): parse_kline(data, request, digest(data), templates, bound_identity_raw)
        for key in ('host', 'url'):
            bad_request = copy.deepcopy(request)
            bad_request[key] = 'https://evil.example/'
            with self.assertRaises(ValueError): parse_kline(raw, bad_request, digest(raw), templates, bound_identity_raw)
        bad_request = copy.deepcopy(request)
        bad_request['params']['fqt'] = '1'
        with self.assertRaises(ValueError): parse_kline(raw, bad_request, digest(raw), templates, bound_identity_raw)

    def test_capture_raw_bytes_replay_and_request_drift(self):
        calls = []
        def send(request):
            calls.append(request)
            return 200, {'Set-Cookie': 'SECRET', 'content-length': '4'}, iter([b'raw!'])
        root = Path('/work/em-positive')
        result = capture(root, fixed_requests(), send)
        self.assertEqual(result['status'], 'captured')
        self.assertEqual(len(calls), 2)
        self.assertFalse(result['remoteBodyParsed'])
        self.assertNotIn('SECRET', (root / 'capture.json').read_text())
        for i in range(2):
            self.assertEqual(digest((root / f'{i}.raw').read_bytes()), result['requests'][i]['sha256'])
        with self.assertRaises(FileExistsError): capture(root, fixed_requests(), send)
        for i, field in enumerate(('host', 'path', 'url', 'params')):
            requests = copy.deepcopy(fixed_requests())
            requests[0][field] = 'bad'
            with self.assertRaises(ValueError): capture('/work/em-drift-' + str(i), requests, send)
        self.assertEqual(len(calls), 2)

    def test_capture_failure_stop_partial_and_budgets(self):
        for status in (301, 403, 429):
            calls = []
            def send(request):
                calls.append(request)
                return status, {}, iter([b'error-body'])
            root = Path('/work/em-http-' + str(status))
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
        root = Path('/work/em-partial')
        result = capture(root, fixed_requests(), partial)
        self.assertEqual(result['status'], 'stopped')
        self.assertEqual(result['requests'][0]['sha256'], digest(b'partial'))
        self.assertIn('TimeoutError', (root / '0.progress.jsonl').read_text())
        huge = capture('/work/em-huge', fixed_requests(), lambda request: (200, {}, iter([b'x' * (LIMIT + 1)])))
        self.assertEqual(huge['totalBytes'], LIMIT)
        self.assertEqual(len(huge['requests']), 1)
        for name, headers in [('gzip', {'content-encoding': 'gzip'}), ('length', {'content-length': '20'})]:
            result = capture('/work/em-' + name, fixed_requests(), lambda request: (200, headers, iter([b'x'])))
            self.assertEqual(result['status'], 'stopped')
        now = [0]
        def late(request):
            now[0] += 31
            return 200, {}, iter([b'x'])
        result = capture('/work/em-late', fixed_requests(), late, clock=lambda: now[0])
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
        transport = EastmoneyTLS(resolver=resolver, make_socket=factory, context=context, response_factory=Response)
        for request in fixed_requests():
            status, headers, chunks = transport(request)
            self.assertEqual(b''.join(chunks), b'{"raw":true}')
            self.assertEqual(context.host, 'search-codetable.eastmoney.com')
            self.assertIn(b'Host: search-codetable.eastmoney.com', sockets[-1].sent)
        self.assertEqual((transport.requests, transport.dns, transport.tcp), (2, 2, 2))
        self.assertTrue(all(x.closed for x in sockets))
        with self.assertRaises(ValueError): transport(fixed_requests()[0])
        made = []
        private = EastmoneyTLS(resolver=lambda *a, **k: [(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('127.0.0.1', 443))],
                               make_socket=lambda *a: made.append(a), context=Context())
        with self.assertRaises(ValueError): private(fixed_requests()[0])
        self.assertEqual(made, [])
        bad = Context()
        bad.check_hostname = False
        with self.assertRaises(ValueError): EastmoneyTLS(context=bad)
        with self.assertRaises(TimeoutError):
            with deadline(.03): time.sleep(.06)

    def fixture(self, name):
        repo, work = Path('/work') / ('em-repo-' + name), Path('/work') / ('em-job-' + name)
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
        ledger['dataGET'].update(reserved=2, reservedJobId=work.name)
        ledger['dataGET']['eastmoney'].update(reserved=2, reservedJobId=work.name)
        ledger_path.write_text(json.dumps(ledger))
        inputs = authorization_inputs(repo)
        st = work.stat()
        receipt = {'approved': True, 'jobId': work.name, 'stage': 'QQQ-1', 'attempt': 'C0', 'maxRequests': 2,
                   'nativeIdentity': {'device': st.st_dev, 'inode': st.st_ino},
                   'userDecisionEvidence': 'SYNTHETIC_TEST_ONLY', 'requests': fixed_requests(),
                   'sources': {p: digest((repo / p).read_bytes()) for p in SOURCES},
                   'plans': {p: digest(raw) for p, raw in inputs.items()},
                   'budgetReservation': {'budgetClass': 'eastmoneyGET', 'count': 2,
                                         'requestIds': ['EM-QQQ-identity', 'EM-SPY-identity'],
                                         'priorConsumed': 0, 'campaignConsumedBefore': 2}}
        (repo / RECEIPT).write_text(json.dumps(receipt))
        (repo / GATE).write_text(json.dumps({'status': 'USER_AUTHORIZED_EASTMONEY_IDENTITY_GET',
                                           'jobId': work.name, 'receiptSha256': digest((repo / RECEIPT).read_bytes())}))
        return repo, work

    def test_authority_positive_source_drift_wrong_root_and_plan_closure(self):
        repo, work = self.fixture('authority')
        verify(repo, work.name, work)
        with self.assertRaises(ValueError): verify(repo, 'wrong-job', work)
        other = Path('/work/em-other-root')
        other.mkdir()
        with self.assertRaises(ValueError): verify(repo, work.name, other)
        source = repo / (PREFIX + 'eastmoney_capture.py')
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
        script = (Path('/repo/scripts/research-qqq-eastmoney-sandbox.sh')).read_text()
        bootstrap = script.split("<<'EASTMONEY_FREEZE'\n", 1)[1].split('\nEASTMONEY_FREEZE', 1)[0]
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
        (repo / (PREFIX + 'eastmoney_capture.py')).write_text('drift')
        result = subprocess.run([sys.executable, '-I', '-S', '-B', '-', str(repo), str(work), work.name, 'live'],
                                input=bootstrap.encode(), capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((work / 'snapshot').exists())


if __name__ == '__main__':
    if os.environ.get('FAMS_RESEARCH_SANDBOX') != 'offline-v1':
        raise RuntimeError('tests require default offline research sandbox')
    unittest.main(verbosity=2)
