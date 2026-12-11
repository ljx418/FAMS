"""Synthetic offline controls; not market data."""
import copy
import hashlib
import json
import subprocess
import sys
import unittest
from pathlib import Path
from chart_source import qualify


def fixture(symbol='QQQ'):
    return {'chart': {'error': None, 'result': [{'meta': {
        'symbol': symbol, 'currency': 'USD', 'exchangeTimezoneName': 'America/New_York',
        'exchangeName': 'NMS'}, 'timestamp': [1388696400, 1388782800],
        'indicators': {'quote': [{'open': [100, 101], 'high': [102, 103],
        'low': [99, 100], 'close': [101, 102], 'volume': [0, 10]}]},
        'events': {'dividends': {'1388696400': {'date': 1388696400, 'amount': 1}}}}]}}


def run(data, symbol='QQQ'):
    raw = json.dumps(data).encode()
    return qualify(raw, symbol, hashlib.sha256(raw).hexdigest())


class Controls(unittest.TestCase):
    def test_positive(self):
        for symbol in ('QQQ', 'SPY'):
            result = run(fixture(symbol), symbol)
            self.assertEqual(len(result['rows']), 2)
            self.assertIn('PAY_DATE_MISSING', result['limitations'])

    def test_invalid_fields(self):
        changes = [lambda r: r['meta'].update(symbol='XXX'),
                   lambda r: r['meta'].update(currency='CNY'),
                   lambda r: r['meta'].pop('exchangeTimezoneName'),
                   lambda r: r['indicators']['quote'][0]['open'].__setitem__(0, None),
                   lambda r: r['timestamp'].reverse(),
                   lambda r: r['timestamp'].__setitem__(1, r['timestamp'][0]),
                   lambda r: r['timestamp'].__setitem__(0, 0),
                   lambda r: r['indicators']['quote'][0]['high'].__setitem__(0, 1),
                   lambda r: r['indicators']['quote'][0]['open'].pop(),
                   lambda r: r['events']['dividends']['1388696400'].update(date=1),
                   lambda r: r['indicators']['quote'][0]['close'].__setitem__(0, float('nan'))]
        for i, change in enumerate(changes):
            data = fixture()
            change(data['chart']['result'][0])
            with self.subTest(i=i), self.assertRaises((ValueError, KeyError, TypeError)):
                run(data)

    def test_identity_and_duplicate_keys(self):
        raw = json.dumps(fixture()).encode()
        with self.assertRaises(ValueError):
            qualify(raw, 'QQQ', '0' * 64)
        raw = b'{"chart":{},"chart":{}}'
        with self.assertRaises(ValueError):
            qualify(raw, 'QQQ', hashlib.sha256(raw).hexdigest())
        with self.assertRaises(ValueError):
            run(fixture(), 'QQQM')

    def test_cli_persistence_and_fresh_process(self):
        for symbol in ('QQQ', 'SPY'):
            raw = json.dumps(fixture(symbol)).encode()
            source = Path('/work') / (symbol + '.synthetic.json')
            source.write_bytes(raw)
            target = '/work/' + symbol + '-persisted'
            command = [sys.executable, '-B', str(Path(__file__).with_name('chart_source.py')),
                       '--raw', str(source), '--symbol', symbol,
                       '--sha256', hashlib.sha256(raw).hexdigest(), '--out', target]
            subprocess.run(command, check=True)
            verifier = '''import json,hashlib,sys
from pathlib import Path
p=Path(sys.argv[1]);r=json.loads((p/'qualification.json').read_text())
assert hashlib.sha256((p/'raw.json').read_bytes()).hexdigest()==r['source_sha256']
d=json.loads((p/'raw.json').read_text())['chart']['result'][0]
assert len(r['rows'])==len(d['timestamp'])==2
for i,row in enumerate(r['rows']):
 for key in ['open','high','low','close','volume']: assert row[key]==d['indicators']['quote'][0][key][i]
assert r['evidence']=='SOURCE_OBSERVATION_ONLY'
'''
            subprocess.run([sys.executable, '-B', '-c', verifier, target], check=True)
            self.assertNotEqual(subprocess.run(command, capture_output=True).returncode, 0)


if __name__ == '__main__':
    unittest.main(verbosity=2)
