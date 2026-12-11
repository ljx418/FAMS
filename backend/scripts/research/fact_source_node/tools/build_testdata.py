#!/usr/bin/env python3
"""Host side bookkeeping: generate the fixtures and the alternative policies
that the acceptance matrix needs.

The alternative policies are derived from the shipped policy so that they stay
in sync with it.  Each one changes exactly one thing, so that a refusal can be
attributed to that one change.
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
CONFIG = os.path.join(ROOT, 'config')
FIXTURES = os.path.join(ROOT, 'fixtures')
TESTDATA = os.path.join(ROOT, 'tests', 'data')

DAILY_ROWS = [
    ('2026-03-16', 'SYN.A', '100.00'),
    ('2026-03-17', 'SYN.A', '101.50'),
    ('2026-03-16', 'SYN.B', '50.25'),
    ('2026-03-17', 'SYN.B', '50.75'),
]


def write_text(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as handle:
        handle.write(text.encode('utf-8'))
    return path


def write_json(path, value):
    return write_text(path, json.dumps(value, ensure_ascii=False, sort_keys=True,
                                       indent=2) + '\n')


def build_fixtures():
    rows = []
    for date, entity, close in DAILY_ROWS:
        rows.append({'date': date, 'entity': entity, 'close': close,
                     'label': 'SYNTHETIC_FIXTURE', 'price_basis': 'unadjusted_close',
                     'unit': 'points'})
    write_json(os.path.join(FIXTURES, 'daily_prices_fixture.json'), {
        'fixture': True,
        'fixtureId': 'daily-prices-synthetic-20261121',
        'label': 'SYNTHETIC_FIXTURE_NOT_MARKET_DATA',
        'statement': ('Every value in this file is synthetic. It is not market data, it '
                      'is not an economic observation and it must never be used for '
                      'performance, ranking, NAV or any economic claim.'),
        'priceBasis': 'unadjusted_close',
        'calendar': 'FIXTURE',
        'rows': rows,
    })
    csv_lines = ['date,entity,close,label,price_basis,unit']
    for date, entity, close in DAILY_ROWS:
        csv_lines.append('%s,%s,%s,SYNTHETIC_FIXTURE,unadjusted_close,points'
                         % (date, entity, close))
    write_text(os.path.join(FIXTURES, 'daily_prices_fixture.csv'),
               '\n'.join(csv_lines) + '\n')

    # the same quantity expressed in percent; only a declared conversion may
    # reconcile it with the points fixture
    percent_lines = ['date,entity,close,label,price_basis,unit']
    for date, entity, close in DAILY_ROWS:
        scaled = '%.2f' % (float(close) * 100.0)
        percent_lines.append('%s,%s,%s,SYNTHETIC_FIXTURE,unadjusted_close,percent'
                             % (date, entity, scaled))
    write_text(os.path.join(FIXTURES, 'daily_prices_percent_fixture.csv'),
               '\n'.join(percent_lines) + '\n')

    # a conflicting close for one entity, used by the conflict quarantine control
    conflict_lines = ['date,entity,close,label,price_basis,unit',
                      '2026-03-16,SYN.A,999.99,SYNTHETIC_FIXTURE,unadjusted_close,points',
                      '2026-03-16,SYN.B,50.25,SYNTHETIC_FIXTURE,unadjusted_close,points']
    write_text(os.path.join(FIXTURES, 'daily_prices_conflict_fixture.csv'),
               '\n'.join(conflict_lines) + '\n')


def load_policy():
    with open(os.path.join(CONFIG, 'policy.json'), 'rb') as handle:
        return json.loads(handle.read().decode('utf-8'))


def variant(name, mutate):
    policy = load_policy()
    mutate(policy)
    path = os.path.join(TESTDATA, name)
    write_json(path, policy)
    return path


def main():
    phase = sys.argv[1] if len(sys.argv) > 1 else 'all'
    if phase in ('all', 'fixtures'):
        build_fixtures()
    if phase in ('all', 'policies'):
        build_policies()
    print(json.dumps({'phase': phase,
                      'testDataDirectory': TESTDATA,
                      'fixtures': sorted(os.listdir(FIXTURES)),
                      'policies': sorted(os.listdir(TESTDATA))}, indent=2))
    return 0


def build_policies():
    os.makedirs(TESTDATA, exist_ok=True)

    def add_provider(policy, provider_id, adapter, roles, note):
        policy['activeProviders'].append({
            'id': provider_id, 'adapter': adapter,
            'capabilities': ['document'] if adapter == 'file_import' else ['daily'],
            'sourceGroup': 'controlled_import', 'evidenceKind': 'captured_original',
            'claimedFamily': 'unknown', 'enabled': True,
            'credentialStatus': 'not_required',
        })
        policy['nodeBindings']['providers'][provider_id] = {'roles': roles, 'note': note}

    # C / D: the first route fails because the pinned hash does not match, a
    # backup provider of the same registered adapter serves the same original.
    def backup(policy):
        roles = policy['nodeBindings']['providers']['sealed_document_import']['roles']
        roles['real_document_pdf']['sha256'] = '0' * 64
        add_provider(policy, 'backup_document_import', 'file_import',
                     {'real_document_pdf': {
                         'path': 'real_document_pdf.raw',
                         'sha256': '407e8f6f7cee18a68783da6ff1b06bf723149f889a25f7a86232ac0ab27ea507',
                         'bytes': 542751, 'mediaType': 'application/pdf',
                         'capability': 'document',
                         'scopes': ['standard_document_identity_only']}},
                     'backup source of the same registered adapter')
    variant('policy-backup-provider.json', backup)

    # D: the html original is bound with a wrong hash only.
    def tampered_html(policy):
        roles = policy['nodeBindings']['providers']['sealed_document_import']['roles']
        roles['real_document_html']['sha256'] = '1' * 64
    variant('policy-tampered-html.json', tampered_html)

    # F: a second csv source that carries a different close for the same row key.
    def conflict(policy):
        add_provider(policy, 'csv_conflict_import', 'csv_table',
                     {'daily_csv_conflict_fixture': {
                         'path': 'daily_prices_conflict_fixture.csv',
                         'sha256': _hash('daily_prices_conflict_fixture.csv'),
                         'bytes': _size('daily_prices_conflict_fixture.csv'),
                         'mediaType': 'text/csv', 'capability': 'daily',
                         'scopes': ['synthetic_daily_fixture_scope'], 'fixture': True,
                         'admission':'nativeSnapshot', 'basis':'unadjusted_close',
                         'units':'price_points', 'calendar':'FIXTURE',
                         'columnTypes':{'close':'decimal','date':'date','entity':'string','label':'string','price_basis':'string','unit':'string'}}},
                     'a second csv source with a conflicting close')
    variant('policy-conflict-provider.json', conflict)

    # F: the same two sources, but the unit conversion is declared in advance.
    def unit_conversion(policy):
        add_provider(policy, 'csv_percent_import', 'csv_table',
                     {'daily_csv_percent_fixture': {
                         'path': 'daily_prices_percent_fixture.csv',
                         'sha256': _hash('daily_prices_percent_fixture.csv'),
                         'bytes': _size('daily_prices_percent_fixture.csv'),
                         'mediaType': 'text/csv', 'capability': 'daily',
                         'scopes': ['synthetic_daily_fixture_scope'], 'fixture': True,
                         'admission':'nativeSnapshot', 'basis':'unadjusted_close',
                         'units':'price_points', 'calendar':'FIXTURE',
                         'columnTypes':{'close':'decimal','date':'date','entity':'string','label':'string','price_basis':'string','unit':'string'}}},
                     'the same quantity expressed in percent')
        policy['comparisonProfile'] = {
            'note': ('the conversion and the tolerance are declared in advance for the '
                     'field close; no threshold may be chosen after seeing the values'),
            'fields': {
                'close': {
                    'canonicalUnit': 'points',
                    'tolerance': '0',
                    'conversions': [{'fromUnit': 'percent', 'toUnit': 'points',
                                     'factor': '0.01'}],
                },
            },
        }
    variant('policy-unit-comparison.json', unit_conversion)

    # F negative control: the same sources without any declared conversion.
    def unit_no_conversion(policy):
        add_provider(policy, 'csv_percent_import', 'csv_table',
                     {'daily_csv_percent_fixture': {
                         'path': 'daily_prices_percent_fixture.csv',
                         'sha256': _hash('daily_prices_percent_fixture.csv'),
                         'bytes': _size('daily_prices_percent_fixture.csv'),
                         'mediaType': 'text/csv', 'capability': 'daily',
                         'scopes': ['synthetic_daily_fixture_scope'], 'fixture': True,
                         'admission':'nativeSnapshot', 'basis':'unadjusted_close',
                         'units':'price_points', 'calendar':'FIXTURE',
                         'columnTypes':{'close':'decimal','date':'date','entity':'string','label':'string','price_basis':'string','unit':'string'}}},
                     'the same quantity expressed in percent without a declared conversion')
    variant('policy-unit-no-comparison.json', unit_no_conversion)

    # E negative control: an editable profile claims authority and a family.
    def self_claimed(policy):
        provider = policy['activeProviders'][0]
        provider['claimedFamily'] = 'CSRC_JRT0020_2024_ISSUER'
        provider['authority'] = 'self_declared_true'
        provider['upstreamFamily'] = 'CSRC_JRT0020_2024_ISSUER'
        policy['nodeBindings']['providers']['sealed_document_import']['note'] = (
            'the editable profile claims a family and an authority; only the Root '
            'authority may grant a use beyond engineering scope')
    variant('policy-self-claimed-authority.json', self_claimed)

    # J negative controls: an unregistered adapter, a disabled adapter and a
    # profile that tries to raise a contract hard cap.
    def unregistered(policy):
        add_provider(policy, 'rogue_provider', 'file_import',
                     {'rogue': {'path': 'daily_prices_fixture.csv',
                                'sha256': _hash('daily_prices_fixture.csv'),
                                'bytes': _size('daily_prices_fixture.csv'),
                                'mediaType': 'text/csv', 'capability': 'daily',
                                'scopes': ['synthetic_daily_fixture_scope']}},
                     'a provider of an adapter that is not registered')
        policy['activeProviders'][-1]['adapter'] = 'registered_rogue_module'
    variant('policy-unregistered-adapter.json', unregistered)

    def disabled(policy):
        policy['activeProviders'].append({
            'id': 'rogue_live_provider', 'adapter': 'baostock_live',
            'capabilities': ['membership'], 'sourceGroup': 'controlled_import',
            'evidenceKind': 'sdk_return', 'claimedFamily': 'unknown', 'enabled': True,
            'credentialStatus': 'not_required',
        })
    variant('policy-disabled-adapter.json', disabled)

    def live_profile(policy):
        # A test profile with the live profile open; the Root ticket gate and
        # the Root binding still decide whether a request may be sent, and no
        # packet is ever sent by the acceptance matrix.
        policy['stageFirstGate']['rootLiveProfileEnabled'] = True
        policy['stageFirstGate']['maxHttpAcrossFirstGate'] = 8
    variant('policy-live-profile.json', live_profile)

    def over_routes(policy):
        policy['routing']['maxRoutesPerFact'] = 8
        policy['routing']['maxAttemptsPerRoute'] = 4
    variant('policy-over-routes.json', over_routes)

    def over_cap(policy):
        policy['limits']['httpAttemptsAcrossStageMax'] = 800
        policy['limits']['perFileBytes']['pdf'] = 67108864 * 4
    variant('policy-over-hard-cap.json', over_cap)

    return 0


def _hash(name):
    import hashlib
    with open(os.path.join(FIXTURES, name), 'rb') as handle:
        return hashlib.sha256(handle.read()).hexdigest()


def _size(name):
    return os.path.getsize(os.path.join(FIXTURES, name))


if __name__ == '__main__':
    raise SystemExit(main())
