"""Fixed N001/N002 configuration/terms/counter controls; no public network."""
import copy
import json
import os
import unittest
from pathlib import Path
from nasdaq_authority import (BASE, PREFIX, SOURCES, USE_REVIEW, authorization_inputs,
                              batch_dir, digest, fixed_requests, reservation, validate_review, verify)
from nasdaq_capture import capture

SYNTHETIC_REVIEW = json.dumps({'approved': False, 'synthetic': True, 'allowQualificationAPI': False,
                              'status': 'SYNTHETIC_OFFLINE_USE_REVIEW'}).encode()


class NasdaqControls(unittest.TestCase):
    def test_two_fixed_batches_equal_84_and_refuse_request_drift(self):
        scope = json.loads((Path('/repo') / (BASE + '84_CONSOLIDATED_SUPPLEMENT_SCOPE.json')).read_text())
        for batch, count in (('N001', 2), ('N002', 3)):
            rows = fixed_requests(batch)
            self.assertEqual(len(rows), count)
            ids = {r['id'] for r in rows}
            self.assertEqual([{k: v for k, v in row.items() if k != 'url'} for row in rows],
                             [r for r in scope['marketRequests'] if r['id'] in ids])
            calls = []
            variants = [rows + [rows[0]]]
            for key, value in [('host', 'evil.example'), ('path', '/api/quote/QQQM/historical'), ('params', {'fromdate': '2000-01-01'})]:
                bad = copy.deepcopy(rows)
                bad[0][key] = value
                variants.append(bad)
            for i, bad in enumerate(variants):
                with self.assertRaises(ValueError):
                    capture('/work/nas-drift-' + batch + str(i), bad, lambda r: calls.append(r), batch)
            self.assertEqual(calls, [])
        with self.assertRaises(ValueError): fixed_requests('N003')

    def test_false_or_synthetic_review_cannot_enable_live(self):
        validate_review(SYNTHETIC_REVIEW, fixture=True)
        with self.assertRaises(ValueError): validate_review(SYNTHETIC_REVIEW)
        for raw in (b'{}', b'{"allowQualificationAPI":false}', b'{"approved":false,"synthetic":true,"allowQualificationAPI":true}'):
            with self.assertRaises(ValueError): validate_review(raw)
        with self.assertRaises(ValueError):
            validate_review(b'{"approved":false,"synthetic":true,"allowQualificationAPI":true}', fixture=True)

    def test_counter_not_reset_or_refunded_across_batches_and_partial_preserved(self):
        ledger = json.loads((Path('/repo') / (BASE + '34_CAMPAIGN_NETWORK_LEDGER.json')).read_text())['dataGET']
        prior = reservation(ledger, 'N001', 'synthetic-job')
        self.assertEqual(prior['priorMarketConsumed'], ledger['consumed'])
        self.assertEqual(prior['priorSupplementConsumed'], ledger['supplement']['consumed'])
        for batch in ('N001', 'N002'):
            reset = copy.deepcopy(ledger)
            reset.update(consumed=13, remaining=23)
            reset['events'] = reset['events'][:13]
            reset['supplement'].update(consumed=0, remaining=9)
            with self.assertRaises(ValueError): reservation(reset, batch, 'synthetic-job')
        after = copy.deepcopy(ledger)
        for row in fixed_requests('N001'):
            after['events'].append({'id': row['id'], 'state': 'SYNTHETIC_TEST_ONLY'})
        after['consumed'] += 2
        after['remaining'] -= 2
        after['supplement']['consumed'] += 2
        after['supplement']['remaining'] -= 2
        next_batch = reservation(after, 'N002', 'synthetic-next-job')
        self.assertEqual(next_batch['priorMarketConsumed'], ledger['consumed'] + 2)
        self.assertEqual(next_batch['priorSupplementConsumed'], ledger['supplement']['consumed'] + 2)
        with self.assertRaises(ValueError): reservation(after, 'N001', 'synthetic-replay')
        calls = []
        def send(request):
            calls.append(request)
            return (200 if len(calls) == 1 else 403), {}, iter([b'raw-non-json'])
        result = capture('/work/nas-partial', fixed_requests('N002'), send, 'N002')
        self.assertEqual(result['status'], 'stopped')
        self.assertEqual(len(calls), 2)
        self.assertEqual(result['qualification'], 'RAW_SOURCE_OBSERVATIONS_ONLY')
        self.assertFalse(result['remoteBodyParsed'])
        self.assertTrue(Path('/work/nas-partial/1.consumed.json').exists())
        self.assertFalse(Path('/work/nas-partial/2.consumed.json').exists())
        self.assertEqual(Path('/work/nas-partial/1.raw').read_bytes(), b'raw-non-json')

    def fixture(self, name, batch):
        repo, work = Path('/work') / ('nas-repo-' + name), Path('/work') / ('nas-job-' + name)
        repo.mkdir()
        work.mkdir()
        inputs = authorization_inputs('/repo', batch, fixture=True, review_override=SYNTHETIC_REVIEW)
        for rel, raw in inputs.items():
            at = repo / rel
            at.parent.mkdir(parents=True, exist_ok=True)
            at.write_bytes(raw)
        sources = SOURCES | {PREFIX + 'nasdaq_fixture.py'}
        for rel in sources:
            at = repo / rel
            at.parent.mkdir(parents=True, exist_ok=True)
            at.write_bytes((Path('/repo') / rel).read_bytes())
        st = work.stat()
        ledger = json.loads(inputs[BASE + '34_CAMPAIGN_NETWORK_LEDGER.json'])['dataGET']
        receipt = {'approved': False, 'batchId': batch, 'jobId': work.name, 'stage': 'QQQ-1', 'attempt': 'C0',
                   'maxRequests': len(fixed_requests(batch)), 'requests': fixed_requests(batch),
                   'nativeIdentity': {'device': st.st_dev, 'inode': st.st_ino},
                   'userDecisionEvidence': 'SYNTHETIC_ONLY_NO_USE_APPROVAL',
                   'sources': {p: digest((repo / p).read_bytes()) for p in sources},
                   'plans': {p: digest(raw) for p, raw in inputs.items()},
                   'budgetReservation': reservation(ledger, batch, work.name)}
        folder = batch_dir(batch)
        (repo / (folder + 'RECEIPT.json')).write_text(json.dumps(receipt))
        (repo / (folder + 'GATE.json')).write_text(json.dumps({'status': 'OFFLINE_NASDAQ_FIXTURE_ONLY',
             'batchId': batch, 'jobId': work.name, 'receiptSha256': digest((repo / (folder + 'RECEIPT.json')).read_bytes())}))
        return repo, work

    def test_source_plan_review_native_and_root_authority_drift(self):
        for i, rel in enumerate((BASE + '87_CONSOLIDATED_USER_AUTHORIZATION_RECEIPT.json',
                                BASE + '85_CONSOLIDATED_SUPPLEMENT_MANIFEST.json',
                                BASE + '87_AUTHORIZATION_BASELINE_LEDGER.json',
                                batch_dir('N001') + 'PLAN.json', USE_REVIEW,
                                PREFIX + 'nasdaq_capture.py')):
            repo, work = self.fixture('drift-' + str(i), 'N001')
            verify(repo, work.name, work, 'N001', fixture=True)
            (repo / rel).write_text('{}')
            with self.assertRaises((ValueError, KeyError)): verify(repo, work.name, work, 'N001', fixture=True)
        repo, work = self.fixture('native', 'N002')
        verify(repo, work.name, work, 'N002', fixture=True)
        wrong = Path('/work/nas-wrong-native')
        wrong.mkdir()
        with self.assertRaises(ValueError): verify(repo, work.name, wrong, 'N002', fixture=True)
        with self.assertRaises(ValueError): verify(repo, work.name, work, 'N002', fixture=False)


if __name__ == '__main__':
    if os.environ.get('FAMS_RESEARCH_SANDBOX') != 'offline-v1':
        raise RuntimeError('default offline sandbox required')
    with Path('/work/nasdaq-tests.log').open('x') as log:
        result = unittest.TextTestRunner(stream=log, verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(NasdaqControls))
    print(Path('/work/nasdaq-tests.log').read_text())
    raise SystemExit(0 if result.wasSuccessful() else 1)
