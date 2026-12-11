"""FactRequest / FactBundle protocol, validation and identity computation.

Contract 1365 v1.1 F1 pins the request shape, the identity inputs and the
canonical rules.  The identity of a fact is provider independent; the identity
of a request additionally binds the requested use and the policy; a plan
additionally binds the ordered provider/adapter versions and the authority.
"""
import datetime
import re

from .canonical import canonical_bytes, sha256_hex
from .errors import InvalidRequest

SCHEMA_VERSION = 'fams.fact-request.v1'
BUNDLE_SCHEMA_VERSION = 'fams.fact-bundle.v1'

FACT_TYPES = ('document', 'membership', 'daily')
REQUESTED_USES = ('discovery_only', 'engineering_scoped', 'current_verified',
                  'historical_pit')
USE_ORDER = {name: index for index, name in enumerate(REQUESTED_USES)}

QUALITY_DIMENSIONS = ('authority', 'vintage_proof', 'coverage', 'freshness',
                      'field_validity', 'independent_families', 'conflicts',
                      'license')

_DATE_RE = re.compile(r'^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
_ASOF_RE = re.compile(r'^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$')
_CODE_KEY_RE = re.compile(r'[^A-Z0-9]')


def _require_str(value, name):
    if not isinstance(value, str) or not value.strip():
        raise InvalidRequest('field_not_a_non_empty_string:' + name)
    return value


def _require_date(value, name):
    if not isinstance(value, str) or not _DATE_RE.match(value):
        raise InvalidRequest('field_not_iso_date:' + name)
    try:
        datetime.date.fromisoformat(value)
    except ValueError:
        raise InvalidRequest('field_not_iso_date:' + name)
    return value


def _require_asof(value, name):
    if not isinstance(value, str) or not _ASOF_RE.match(value):
        raise InvalidRequest('field_not_utc_rfc3339:' + name)
    try:
        datetime.datetime.strptime(value, '%Y-%m-%dT%H:%M:%SZ')
    except ValueError:
        raise InvalidRequest('field_not_utc_rfc3339:' + name)
    return value


def _no_float(value, path):
    if isinstance(value, float):
        raise InvalidRequest('float_not_allowed:' + path)
    if isinstance(value, dict):
        for key, item in value.items():
            _no_float(item, path + '.' + str(key))
    elif isinstance(value, (list, tuple)):
        for index, item in enumerate(value):
            _no_float(item, path + '[' + str(index) + ']')
    return value


def normalize_request(payload):
    """Validate a FactRequest mapping and return a normalized copy."""
    if not isinstance(payload, dict):
        raise InvalidRequest('request_not_an_object')
    _no_float(payload, 'request')
    for key in payload:
        if not isinstance(key, str):
            raise InvalidRequest('request_key_not_a_string')

    schema_version = payload.get('schemaVersion')
    if schema_version != SCHEMA_VERSION:
        raise InvalidRequest('unsupported_schemaVersion:' + str(schema_version))
    fact_type = payload.get('factType')
    if fact_type not in FACT_TYPES:
        raise InvalidRequest('unsupported_factType:' + str(fact_type))
    subject = _require_str(payload.get('subject'), 'subject')

    period = payload.get('period')
    if not isinstance(period, dict):
        raise InvalidRequest('period_not_an_object')
    start = _require_date(period.get('start'), 'period.start')
    end = _require_date(period.get('end'), 'period.end')
    if end < start:
        raise InvalidRequest('period_end_before_start')

    as_of = _require_asof(payload.get('asOf'), 'asOf')
    scope = _require_str(payload.get('scope'), 'scope')
    requested_use = payload.get('requestedUse')
    if requested_use not in REQUESTED_USES:
        raise InvalidRequest('unsupported_requestedUse:' + str(requested_use))

    required_fields = payload.get('requiredFields')
    if not isinstance(required_fields, list) or not required_fields:
        raise InvalidRequest('requiredFields_empty_or_not_a_list')
    seen = []
    for item in required_fields:
        name = _require_str(item, 'requiredFields[]')
        if name in seen:
            raise InvalidRequest('duplicate_requiredField:' + name)
        seen.append(name)

    table_contract = payload.get('tableContract')
    if fact_type == 'document':
        if table_contract is not None:
            raise InvalidRequest('document_must_not_carry_tableContract')
    else:
        if not isinstance(table_contract, dict):
            raise InvalidRequest('table_required_for_' + fact_type)
        for key in ('entity', 'date', 'rowKeys', 'units', 'basis', 'calendar'):
            if key not in table_contract:
                raise InvalidRequest('tableContract_missing:' + key)
        if table_contract['entity'] is not None and not isinstance(table_contract['entity'], str):
            raise InvalidRequest('tableContract_entity_must_be_a_string_or_null')
        if not isinstance(table_contract['rowKeys'], list) or not table_contract['rowKeys']:
            raise InvalidRequest('tableContract_rowKeys_empty')
        for key in ('entityColumn', 'dateColumn'):
            value = table_contract.get(key)
            if value is not None and not isinstance(value, str):
                raise InvalidRequest('tableContract_' + key + '_must_be_a_string_or_null')
        if table_contract['entity'] is not None and not table_contract.get('entityColumn'):
            raise InvalidRequest('tableContract_entity_needs_an_entity_column')
        _require_date(table_contract['date'], 'tableContract.date')
        if not start <= table_contract['date'] <= end or table_contract['date'] > as_of[:10]:
            raise InvalidRequest('table_date_outside_period_or_asof')

    normalized = {
        'schemaVersion': schema_version,
        'factType': fact_type,
        'subject': subject,
        'period': {'start': start, 'end': end},
        'asOf': as_of,
        'scope': scope,
        'requiredFields': sorted(seen),
        'requestedUse': requested_use,
        'tableContract': table_contract,
    }
    return normalized


def fact_id(request):
    payload = {
        'schemaVersion': request['schemaVersion'],
        'factType': request['factType'],
        'subject': request['subject'],
        'period': request['period'],
        'scope': request['scope'],
        'tableContract': request['tableContract'],
    }
    return sha256_hex(canonical_bytes(payload))


def request_id(request, policy_hash):
    payload = {
        'factId': fact_id(request),
        'asOf': request['asOf'],
        'requiredFields': sorted(request['requiredFields']),
        'requestedUse': request['requestedUse'],
        'policyHash': policy_hash,
    }
    return sha256_hex(canonical_bytes(payload))


def plan_id(request_id_value, providers, authority_hash):
    payload = {
        'requestId': request_id_value,
        'providers': [
            {'id': item['id'], 'adapter': item['adapter'],
             'adapterVersion': item['adapterVersion']}
            for item in providers
        ],
        'authorityHash': authority_hash,
    }
    return sha256_hex(canonical_bytes(payload))


def code_key(text):
    """Normalization key for a standard code, used only for matching a body
    observation to the requested subject.  The value itself always comes from
    the document body, never from the subject."""
    return _CODE_KEY_RE.sub('', str(text).upper())


def subject_code_key(subject):
    key = code_key(subject)
    for prefix in ('CNSRC', 'CNCSRC', 'CN'):
        if key.startswith(prefix) and len(key) > len(prefix):
            return key[len(prefix):]
    return key


def use_at_least(granted, required):
    """True when the granted use is at least as strong as the required use."""
    return USE_ORDER.get(granted, -1) >= USE_ORDER.get(required, 99)


def use_min(left, right):
    return left if USE_ORDER.get(left, -1) <= USE_ORDER.get(right, -1) else right
