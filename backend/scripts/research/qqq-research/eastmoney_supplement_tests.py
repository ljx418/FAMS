"""Only the approved SUP identity configuration/schema delta; offline fixtures."""
import copy
import json
import os
import sys
import unittest
from pathlib import Path
from eastmoney_authority import (BASE, GATE, RECEIPT, SOURCES, authorization_inputs,
                                 digest, fixed_requests, legacy_fixed_requests, verify)
from eastmoney_capture import capture
from eastmoney_parse import (BINDING_MAP, SCOPE_SHA256, bind_kline_request, parse_identity)


def source(symbol='QQQ'):
    names = {'QQQ': 'Invesco QQQ Trust, Series 1', 'SPY': 'SPDR S&P 500 ETF Trust'}
    return {'QuotationCodeTable': {'Data': [{'Code': symbol, 'QuoteID': '105.' + symbol,
            'MktNum': '105', 'Name': names[symbol], 'Classify': 'UsStock',
            'ID': 'actual-legacy-id', 'InnerCode': 'different-source-field-id'}]}}


class SupplementDelta(unittest.TestCase):
    def test_fixed_supplement_requests_and_old_or_extra_requests_rejected(self):
        requests = fixed_requests()
        scope = json.loads((Path('/repo') / (BASE + '84_CONSOLIDATED_SUPPLEMENT_SCOPE.json')).read_text())
        self.assertEqual([{k: v for k, v in r.items() if k != 'url'} for r in requests], scope['marketRequests'][:2])
        self.assertEqual([r['id'] for r in requests], ['SUP-EM-QQQ-identity', 'SUP-EM-SPY-identity'])
        calls = []
        bad_sets = [legacy_fixed_requests(), requests + [requests[0]]]
        for key, value in [('host', 'evil.example'), ('symbol', 'QQQM'), ('path', '/other')]:
            bad = copy.deepcopy(requests)
            bad[0][key] = value
            bad_sets.append(bad)
        bad = copy.deepcopy(requests)
        bad[0]['params']['callback'] = 'jsonp'
        bad_sets.append(bad)
        for i, bad in enumerate(bad_sets):
            with self.assertRaises(ValueError):
                capture('/work/supplement-drift-' + str(i), bad, lambda r: calls.append(r))
        self.assertEqual(calls, [])

    def test_legacy_identity_unique_US_original_fields_and_fail_closed(self):
        obj = source()
        # A same-code non-US row does not override the one exact US instrument.
        obj['QuotationCodeTable']['Data'].append({'Code': 'QQQ', 'QuoteID': '1.QQQ', 'Name': 'other market'})
        raw = json.dumps(obj).encode()
        result = parse_identity(raw, 'QQQ', digest(raw))
        self.assertEqual(result['newActualRequestId'], 'SUP-EM-QQQ-identity')
        self.assertEqual(result['newRawSha256'], digest(raw))
        self.assertEqual(result['sourceInstrumentId'], {'ID': 'actual-legacy-id', 'InnerCode': 'different-source-field-id'})
        self.assertNotIn('innerCode', result)
        self.assertEqual(result['status'], 'SOURCE_OBSERVATION_IDENTITY_PENDING_ISSUER_BINDING')
        for field, value in [('Code', 'SPY'), ('QuoteID', '105.SPY'), ('MktNum', '106'),
                             ('Name', 'unfrozen alias'), ('Classify', 'AStock'), ('ID', None)]:
            bad = source()
            row = bad['QuotationCodeTable']['Data'][0]
            row[field] = value
            if field == 'ID': row.pop('InnerCode')
            payload = json.dumps(bad).encode()
            with self.subTest(field=field), self.assertRaises(ValueError):
                parse_identity(payload, 'QQQ', digest(payload))
        for quote_id in ('1.QQQ', '105.QQQM', '105.QQQ.extra'):
            bad = source()
            bad['QuotationCodeTable']['Data'][0]['QuoteID'] = quote_id
            payload = json.dumps(bad).encode()
            with self.assertRaises(ValueError): parse_identity(payload, 'QQQ', digest(payload))
        bad = source()
        bad['QuotationCodeTable']['Data'] *= 2
        payload = json.dumps(bad).encode()
        with self.assertRaises(ValueError): parse_identity(payload, 'QQQ', digest(payload))
        for payload in (b'{"result":[]}', b'{"QuotationCodeTable":{"Data":[],"Data":[]}}'):
            with self.assertRaises(ValueError): parse_identity(payload, 'QQQ', digest(payload))
        with self.assertRaises(ValueError): parse_identity(raw, 'QQQ', '0' * 64)

    def test_canonical_dependency_requires_actual_new_raw_and_bound_evidence(self):
        templates = json.loads((Path('/repo') / (BASE + '56_EASTMONEY_REQUESTS.json')).read_text())['requests']
        template = templates[2]
        new_raw = json.dumps(source()).encode()
        accepted = parse_identity(new_raw, 'QQQ', digest(new_raw))
        accepted.update(status='IDENTITY_ACCEPTED_ISSUER_BOUND', issuerEvidenceSha256='2' * 64)
        artifact = json.dumps(accepted, sort_keys=True).encode()
        mapping = json.dumps({'canonicalIdentityBindingOverrides': BINDING_MAP, 'scopeSha256': SCOPE_SHA256}, sort_keys=True).encode()
        expanded = bind_kline_request(template, artifact, digest(artifact), mapping, digest(mapping), new_raw)
        self.assertEqual(expanded['newActualRequestId'], 'SUP-EM-QQQ-identity')
        self.assertEqual(expanded['newRawSha256'], digest(new_raw))
        self.assertEqual(expanded['issuerEvidenceSha256'], '2' * 64)
        self.assertEqual(expanded['bindingMapSha256'], digest(mapping))
        self.assertEqual(expanded['acceptedIdentityArtifactSha256'], digest(artifact))
        self.assertEqual({k: v for k, v in expanded['params'].items() if k != 'secid'},
                         {k: v for k, v in template['params'].items() if k != 'secid'})
        for key, value in [('sourceRequestId', 'EM-QQQ-identity'), ('newActualRequestId', 'EM-QQQ-identity'),
                           ('newRawSha256', '0' * 64), ('secid', '106.QQQ'), ('issuerEvidenceSha256', None)]:
            bad = dict(accepted)
            bad[key] = value
            payload = json.dumps(bad).encode()
            with self.assertRaises(ValueError):
                bind_kline_request(template, payload, digest(payload), mapping, digest(mapping), new_raw)
        failed_old = b'{"code":"404","msg":"Path mismatch","result":null}'
        renamed = dict(accepted, rawSha256=digest(failed_old), newRawSha256=digest(failed_old))
        artifact = json.dumps(renamed).encode()
        with self.assertRaises(ValueError):
            bind_kline_request(template, artifact, digest(artifact), mapping, digest(mapping), failed_old)
        with self.assertRaises(ValueError):
            bind_kline_request(template, artifact, digest(artifact), b'{}', digest(b'{}'), new_raw)

    def fixture(self, name):
        repo, work = Path('/work') / ('supp-repo-' + name), Path('/work') / ('supp-job-' + name)
        repo.mkdir()
        work.mkdir()
        inputs = authorization_inputs('/repo')
        for rel, raw in inputs.items():
            at = repo / rel
            at.parent.mkdir(parents=True, exist_ok=True)
            at.write_bytes(raw)
        for rel in SOURCES:
            at = repo / rel
            at.parent.mkdir(parents=True, exist_ok=True)
            at.write_bytes((Path('/repo') / rel).read_bytes())
        ledger_path = repo / (BASE + '34_CAMPAIGN_NETWORK_LEDGER.json')
        ledger = json.loads(ledger_path.read_text())
        ledger['dataGET'].update(reserved=2, reservedJobId=work.name)
        ledger['dataGET']['supplement'].update(reserved=2, reservedJobId=work.name)
        ledger_path.write_text(json.dumps(ledger))
        inputs = authorization_inputs(repo)
        st = work.stat()
        receipt = {'approved': True, 'jobId': work.name, 'stage': 'QQQ-1', 'attempt': 'C0', 'maxRequests': 2,
                   'nativeIdentity': {'device': st.st_dev, 'inode': st.st_ino},
                   'userDecisionEvidence': 'SYNTHETIC_SUPPLEMENT_ONLY', 'requests': fixed_requests(),
                   'sources': {p: digest((repo / p).read_bytes()) for p in SOURCES},
                   'plans': {p: digest(raw) for p, raw in inputs.items()},
                   'budgetReservation': {'budgetClass': 'supplementMarketGET', 'count': 2,
                                         'requestIds': ['SUP-EM-QQQ-identity', 'SUP-EM-SPY-identity'],
                                         'priorConsumed': 0, 'campaignConsumedBefore': 13}}
        (repo / RECEIPT).write_text(json.dumps(receipt))
        (repo / GATE).write_text(json.dumps({'status': 'USER_AUTHORIZED_EASTMONEY_IDENTITY_GET',
                                           'jobId': work.name, 'receiptSha256': digest((repo / RECEIPT).read_bytes())}))
        return repo, work

    def test_supplement_authority_new_root_and_immutable_baseline(self):
        for name, rel in [('auth', '87_CONSOLIDATED_USER_AUTHORIZATION_RECEIPT.json'),
                          ('baseline', '87_AUTHORIZATION_BASELINE_LEDGER.json'),
                          ('scope', '84_CONSOLIDATED_SUPPLEMENT_SCOPE.json')]:
            repo, work = self.fixture(name)
            verify(repo, work.name, work)
            (repo / (BASE + rel)).write_text('{}')
            with self.assertRaises(ValueError): verify(repo, work.name, work)


if __name__ == '__main__':
    if os.environ.get('FAMS_RESEARCH_SANDBOX') != 'offline-v1':
        raise RuntimeError('default offline sandbox required')
    with Path('/work/supplement-tests.log').open('x') as log:
        result = unittest.TextTestRunner(stream=log, verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(SupplementDelta))
    print(Path('/work/supplement-tests.log').read_text())
    raise SystemExit(0 if result.wasSuccessful() else 1)
