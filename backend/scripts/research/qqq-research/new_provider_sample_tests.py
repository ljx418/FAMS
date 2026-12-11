"""Negative controls for the exact public-demo boundary; all network is synthetic."""
import copy
import hashlib
import json
import os
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch
import new_provider_sample_authority as a
from tiingo_live_capture import capture


def plan(role='demo_prices', attempt=1, batch='P001'):
    return {'batch': batch, 'owner': 'root', 'profile': 'EXACT_PUBLIC_DEMO',
            'maximumGET': 1, 'retry': 0, 'redirect': 0, 'request': {
                'id': 'NP-'+batch, 'logicalId': role, 'role': role,
                'symbol': 'AAPL.US', 'url': a.URLS[role], 'method': 'GET',
                'class': 'PUBLIC_DEMO', 'maxBodyBytes': 1048576, 'attempt': attempt,
                'sourceEvidence': {'kind': 'literal',
                    'nativeFile': '/home/administrator/.local/share/fams-research/jobs/proof/exact.json',
                    'sha256': a.PROOF_SHA}}}


def ledger():
    return {'goalCreatedAt': 1794649572, 'owner': 'root', 'halted429': False,
            'budgets': {'sampleGET': 4, 'initialSampleGET': 2,
                        'maximumSampleBytesPerGET': 1048576, 'USD': 0},
            'consumed': {'sampleGET': 0, 'initialSampleGET': 0},
            'events': [], 'reserved': 1, 'reservedJobId': 'test-job'}


class Policy(unittest.TestCase):
    def test_exact_requests_and_mutations(self):
        for role in a.URLS:
            good = plan(role)
            a.validate_plan(good, 'P001')
            for key, val in (
                ('url', a.URLS[role].replace('api_token=demo', 'api_token=user-secret')),
                ('url', a.URLS[role].replace('eodhd.com', '127.0.0.1')),
                ('url', a.URLS[role].replace('AAPL.US', 'QQQ.US')),
                ('url', a.URLS[role].replace('2014-', '2015-')),
                ('url', a.URLS[role]+'&extra=1'), ('symbol', 'QQQ'),
                ('method', 'POST'), ('maxBodyBytes', 1048577),
                ('attempt', 3), ('attempt', True), ('class', 'DOC')):
                bad = copy.deepcopy(good)
                bad['request'][key] = val
                with self.subTest(role=role, key=key, value=val):
                    with self.assertRaises(Exception):
                        a.validate_plan(bad, 'P001')
        for mutate in (
            lambda p: p.update(profile='PUBLIC'),
            lambda p: p.update(redirect=1),
            lambda p: p['request']['sourceEvidence'].update(sha256='0'*64),
            lambda p: p['request'].update(unlisted='x')):
            bad = plan()
            mutate(bad)
            with self.assertRaises(Exception):
                a.validate_plan(bad, 'P001')
        with self.assertRaises(Exception):
            a.validate_plan(plan(batch='P999'), 'P999')

    def test_sequence_budget_and_halts(self):
        p, l = plan(), ledger()
        a.validate_ledger(p, l, 'test-job', now=100)
        for mutate in (
            lambda d: d.update(goalCreatedAt=0),
            lambda d: d.update(halted429=True),
            lambda d: d.update(familyHalted=True),
            lambda d: d.update(reserved=0),
            lambda d: d.update(reservedJobId='foreign-job'),
            lambda d: d['consumed'].update(sampleGET=0, initialSampleGET=1),
            lambda d: d['budgets'].update(sampleGET=5)):
            bad = copy.deepcopy(l)
            mutate(bad)
            with self.assertRaises(Exception):
                a.validate_ledger(p, bad, 'test-job', now=100)
        with self.assertRaises(Exception):
            a.validate_ledger(plan('demo_dividends', batch='P002'), l, 'test-job')
        l['demoPriceReadbackAccepted'] = True
        with self.assertRaises(Exception):
            a.validate_ledger(plan('demo_dividends', batch='P002'), l, 'test-job')
        price = {'type': 'sampleGET', 'request': plan()['request'], 'mode': 'live',
                 'jobId': 'qqq-new-provider-live-P001-test', 'httpStatus': 200,
                 'state': 'RAW_CAPTURED_UNQUALIFIED', 'captureSHA256': 'a'*64}
        l['events'] = [price]
        l['consumed'] = {'sampleGET': 1, 'initialSampleGET': 1}
        l['demoPriceReadback'] = {'jobId': price['jobId'], 'requestId': price['request']['id'],
                                 'captureSHA256': 'a'*64, 'readbackSHA256': 'b'*64}
        a.validate_ledger(plan('demo_dividends', batch='P002'), l, 'test-job')
        for change in ({'mode': 'fixture'}, {'state': 'FAILED'}, {'httpStatus': 403},
                       {'captureSHA256': 'c'*64}):
            bad = copy.deepcopy(l)
            bad['events'][0].update(change)
            with self.assertRaises(Exception):
                a.validate_ledger(plan('demo_dividends', batch='P002'), bad, 'test-job')

    def test_retry_cooldown_and_replay(self):
        first = plan()
        l = ledger()
        l['events'] = [{'type': 'sampleGET', 'request': first['request'],
                        'finishedAtUnix': 100, 'retryableTransient': True}]
        l['consumed'] = {'sampleGET': 1, 'initialSampleGET': 1}
        retry = plan(attempt=2, batch='P003')
        a.validate_ledger(retry, l, 'test-job', now=130)
        for p, now in ((retry, 129.99), (first, 140)):
            with self.assertRaises(Exception):
                a.validate_ledger(p, l, 'test-job', now=now)
        l['events'][0]['retryableTransient'] = False
        with self.assertRaises(Exception):
            a.validate_ledger(retry, l, 'test-job', now=140)
        l['events'].append({'type': 'sampleGET', 'request': retry['request'],
                            'finishedAtUnix': 140, 'retryableTransient': True})
        l['consumed']['sampleGET'] = 2
        with self.assertRaises(Exception):
            a.validate_ledger(plan(attempt=2, batch='P004'), l, 'test-job', now=200)


class CaptureCleanup(unittest.TestCase):
    def test_positive_body_cap_and_exception_cleanup(self):
        # Actual accepted capture primitive, in the default offline namespace.
        for kind in ('valid', 'oversize', 'iterator_error'):
            with tempfile.TemporaryDirectory(dir='/work') as tmp:
                root = Path(tmp)
                public = root/'public-fd'
                public.write_bytes(a.PUBLIC_FD)
                public.chmod(0o600)
                fd = os.open(public, os.O_RDONLY)
                st = os.fstat(fd)
                binding = {'fingerprint': hashlib.sha256(a.PUBLIC_FD).hexdigest(),
                           'identity': {'device': st.st_dev, 'inode': st.st_ino,
                                        'mode': stat.S_IMODE(st.st_mode), 'nlink': st.st_nlink}}
                class Transport:
                    closed = False
                    def __call__(self, request):
                        def chunks():
                            if kind == 'iterator_error':
                                raise ValueError('synthetic iterator failure')
                            yield b'[]' if kind == 'valid' else b'x'*1048577
                        return 200, {}, chunks()
                    def close(self):
                        self.closed = True
                transport = Transport()
                with patch.dict(os.environ, {'FAMS_RESEARCH_SANDBOX': 'qqq-tiingo-fixture-v1'}):
                    result = capture(fd, plan()['request'], str(root/'out'),
                                     lambda _: transport, binding=binding, mode='fixture')
                self.assertTrue(transport.closed)
                with self.assertRaises(OSError):
                    os.fstat(fd)
                self.assertLessEqual(result['bodyBytes'], 1048576)
                self.assertEqual(result['state'], 'RAW_CAPTURED_UNQUALIFIED' if kind == 'valid' else 'FAILED')
                persisted = json.loads((root/'out/capture.json').read_text())
                self.assertEqual(persisted, result)


if __name__ == '__main__':
    unittest.main()
