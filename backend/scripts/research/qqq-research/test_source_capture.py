import copy
import json
import unittest
from pathlib import Path
from source_capture import capture_fixture, fixed_requests, public_address, LIMIT


class CaptureControls(unittest.TestCase):
    def transport(self, status=200, body=b'{}', headers=None):
        calls = []
        def send(request):
            calls.append(request)
            return status, headers or {}, iter([body])
        return calls, send

    def test_two_requests_persist_and_no_restart(self):
        calls, send = self.transport(headers={'Set-Cookie': 'SECRET'})
        root = '/work/capture-ok'
        capture_fixture(root, fixed_requests(), send)
        self.assertEqual(len(calls), 2)
        r = json.loads(Path(root, 'capture.json').read_text())
        self.assertEqual(r['status'], 'fixture_captured')
        self.assertNotIn('SECRET', Path(root, 'capture.json').read_text())
        with self.assertRaises(FileExistsError):
            capture_fixture(root, fixed_requests(), send)
        self.assertEqual(len(calls), 2)

    def test_exact_request_set(self):
        for i, mutate in enumerate([
            lambda r: r.append(r[0]), lambda r: r[0].update(host='elsewhere'),
            lambda r: r[0]['params'].update(period2=0),
            lambda r: r[0].update(path='/v8/finance/chart/QQQM')]):
            req = copy.deepcopy(fixed_requests()); mutate(req)
            calls, send = self.transport()
            with self.assertRaises(ValueError):
                capture_fixture('/work/bad-set-' + str(i), req, send)
            self.assertEqual(calls, [])

    def test_stop_without_retry(self):
        for status in (301, 401, 429, 500):
            calls, send = self.transport(status=status)
            root = '/work/status-' + str(status)
            with self.assertRaises(ValueError):
                capture_fixture(root, fixed_requests(), send)
            self.assertEqual(len(calls), 1)
            self.assertEqual(Path(root, '0.raw').read_bytes(), b'{}')
            self.assertEqual(json.loads(Path(root, 'capture.json').read_text())['status'], 'stopped')

    def test_invalid_and_oversized(self):
        for i, body in enumerate((b'<html/>', b'{"x":1,"x":2}', b'x' * (LIMIT + 1))):
            calls, send = self.transport(body=body)
            root = '/work/body-' + str(i)
            with self.assertRaises(ValueError):
                capture_fixture(root, fixed_requests(), send)
            self.assertEqual(len(calls), 1)
            self.assertLessEqual(Path(root, '0.raw').stat().st_size, LIMIT)

    def test_live_body_is_not_parsed(self):
        calls, send = self.transport(body=b'not JSON')
        capture_fixture('/work/raw-only', fixed_requests(), send, synthetic=False)
        report = json.loads(Path('/work/raw-only/capture.json').read_text())
        self.assertFalse(report['synthetic'])
        self.assertEqual(len(calls), 2)

    def test_partial_hash_on_exception(self):
        import hashlib
        def send(request):
            def chunks():
                yield b'partial'
                raise TimeoutError('fixture')
            return 200, {}, chunks()
        with self.assertRaises(TimeoutError):
            capture_fixture('/work/partial', fixed_requests(), send)
        r = json.loads(Path('/work/partial/capture.json').read_text())
        self.assertEqual(r['requests'][0]['sha256'], hashlib.sha256(b'partial').hexdigest())
        self.assertEqual(Path('/work/partial/0.raw').read_bytes(), b'partial')

    def test_timeout(self):
        now = [0]
        def send(request):
            now[0] = 31
            return 200, {}, iter([b'{}'])
        with self.assertRaises(TimeoutError):
            capture_fixture('/work/timeout', fixed_requests(), send, clock=lambda: now[0])

    def test_nonpublic_addresses(self):
        for address in ('127.0.0.1', '10.1.1.1', '169.254.1.1', '::1', '::ffff:127.0.0.1'):
            with self.assertRaises(ValueError):
                public_address(address)
        self.assertEqual(public_address('8.8.8.8'), '8.8.8.8')


if __name__ == '__main__':
    unittest.main(verbosity=2)
