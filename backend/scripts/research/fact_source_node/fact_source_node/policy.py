"""Policy loading, adapter registration, the ticket gate and the permissions.

R1 corrections M5 and M7:

* Only the known built-in adapters may be registered.  An alias may only name
  a built-in adapter, and the alias is resolved once and used by the plan and
  by the acquisition.
* The route and attempt limits are typed hard caps; a profile may lower them
  but never raise them.
* The live profile has to be open before a ticket means anything, and a ticket
  is only accepted when a Root binding outside the candidate pins its hash,
  the source, the configuration, the authority, the approved URLs, the expiry
  and the ledger sequence.  A self declared issuer is not an authorization and
  a sequence may not be replayed.
"""
import os

from .admission import AUTHORIZED_RESOURCE_CAPS
from .canonical import canonical_bytes, loads_strict, sha256_hex
from .errors import BoundaryViolation, InvalidRequest

BUILTIN_ADAPTERS = (
    'http_document',
    'file_import',
    'json_table',
    'csv_table',
    'sealed_sdk_return',
    'scripted_transport_for_tests_only',
)

DISABLED_LIVE_ADAPTERS = (
    'arbitrary_sdk',
    'browser',
    'akshare_live',
    'baostock_live',
    'xlsx_without_validated_parser',
)

#: The contract hard caps.  The three resource values are the ones the user
#: authorized in 1376; every other value is unchanged.
CONTRACT_HARD_CAP = {
    'httpAttemptsAcrossStageMax': 80,
    'sdkMethodCallsAcrossStageMax': 12,
    'discoveryQueriesAcrossStageMax': 24,
    'rawAcrossStageMaxBytes': AUTHORIZED_RESOURCE_CAPS['rawAcrossStageMaxBytes'],
    'allPersistentAcrossStageMaxBytes': AUTHORIZED_RESOURCE_CAPS['allPersistentAcrossStageMaxBytes'],
    'engineeringAcrossStageMaxBytes': AUTHORIZED_RESOURCE_CAPS['engineeringAcrossStageMaxBytes'],
    'perFileBytes': {
        'html': 8388608,
        'pdf': 67108864,
        'explicit_bulk': 268435456,
    },
    'memoryBytes': 2147483648,
    'swapBytes': 0,
    'cpuCores': 1,
    'normalJobSeconds': 600,
}

#: The typed routing hard caps; a profile may lower them but never raise them.
ROUTING_HARD_CAP = {
    'maxRoutesPerFact': 4,
    'maxAttemptsPerRoute': 2,
}

SUPPORTED_POLICY_SCHEMA = 'fams.fact-source-node.policy.v1'
TICKET_SCHEMA = 'fams.fact-source-node.live-ticket.v1'
BINDING_SCHEMA = 'fams.fact-source-node.root-ticket-binding.v1'


class Policy:
    def __init__(self, raw_bytes, document):
        self.raw_bytes = raw_bytes
        self.document = document
        self.hash = sha256_hex(raw_bytes)
        self.canonical_hash = sha256_hex(canonical_bytes(document))

    @property
    def routing(self):
        return self.document.get('routing', {})

    @property
    def limits(self):
        return self.document.get('limits', {})

    @property
    def network(self):
        return self.document.get('network', {})

    @property
    def source_groups(self):
        return self.network.get('sourceGroups', {})

    @property
    def qualification(self):
        return self.document.get('qualification', {})

    @property
    def store(self):
        return self.document.get('store', {})

    @property
    def active_providers(self):
        return list(self.document.get('activeProviders', []))

    @property
    def live_profile_enabled(self):
        return bool(self.document.get('stageFirstGate', {}).get('rootLiveProfileEnabled', False))


def load_policy(path):
    try:
        with open(path, 'rb') as handle:
            raw = handle.read()
    except OSError as exc:
        raise InvalidRequest('policy_unreadable:' + str(exc))
    try:
        document = loads_strict(raw.decode('utf-8'))
    except Exception as exc:
        raise InvalidRequest('policy_not_valid_json:' + type(exc).__name__)
    if not isinstance(document, dict):
        raise InvalidRequest('policy_not_an_object')
    schema = document.get('schema')
    if schema != SUPPORTED_POLICY_SCHEMA:
        raise InvalidRequest('unsupported_policy_schema:' + str(schema))
    policy = Policy(raw, document)
    _check_hard_cap(policy)
    _check_registered_adapters(policy)
    _check_routing_hard_cap(policy)
    return policy


def _check_hard_cap(policy):
    limits = policy.limits
    for key, cap in CONTRACT_HARD_CAP.items():
        if key == 'perFileBytes':
            per_file = limits.get('perFileBytes', {})
            for name, value in per_file.items():
                if name not in cap or type(value) is not int or value < 0 or value > cap[name]:
                    raise BoundaryViolation('policy_raises_contract_hard_cap:perFileBytes.' + name)
            continue
        value = limits.get(key)
        if type(value) is not int or value < 0 or value > cap:
            raise BoundaryViolation('policy_raises_contract_hard_cap:' + key)


def _check_routing_hard_cap(policy):
    routing = policy.routing
    for key, cap in ROUTING_HARD_CAP.items():
        value = routing.get(key)
        if type(value) is not int or value < 0 or value > cap:
            raise BoundaryViolation('policy_raises_the_routing_hard_cap:' + key)


def _check_registered_adapters(policy):
    aliases = policy.document.get('adapterAliases', {})
    if not isinstance(aliases, dict):
        raise BoundaryViolation('the_adapter_aliases_are_not_an_object')
    for name, value in aliases.items():
        if name in DISABLED_LIVE_ADAPTERS:
            raise BoundaryViolation('disabled_adapter_aliased:' + name)
        if value not in BUILTIN_ADAPTERS:
            # an alias may only name a known built-in adapter
            raise BoundaryViolation('the_alias_does_not_name_a_built_in_adapter:' + str(name))
    allowed = set(BUILTIN_ADAPTERS)
    for provider in policy.active_providers:
        adapter = provider.get('adapter')
        if not isinstance(adapter, str):
            raise BoundaryViolation('provider_missing_adapter:' + str(provider.get('id')))
        if adapter in DISABLED_LIVE_ADAPTERS:
            raise BoundaryViolation('disabled_live_adapter_registered:' + adapter)
        if adapter not in allowed and adapter not in aliases:
            raise BoundaryViolation('unregistered_adapter:' + adapter)
        for key in ('id', 'capabilities', 'sourceGroup', 'evidenceKind', 'claimedFamily'):
            if key not in provider:
                raise BoundaryViolation('provider_missing_' + key + ':' + str(provider.get('id')))
        if not isinstance(provider.get('capabilities'), list) or not provider['capabilities']:
            raise BoundaryViolation('provider_without_capabilities:' + str(provider.get('id')))
    for provider in policy.document.get('providers', []):
        alias = provider.get('adapter')
        if alias in DISABLED_LIVE_ADAPTERS:
            raise BoundaryViolation('disabled_live_adapter_registered:' + str(alias))


def resolve_adapter_name(policy, adapter_name):
    """Explicit alias resolution only; an unknown alias is never guessed."""
    aliases = policy.document.get('adapterAliases', {})
    if adapter_name in aliases:
        return aliases[adapter_name]
    if adapter_name in BUILTIN_ADAPTERS:
        return adapter_name
    raise BoundaryViolation('unregistered_adapter:' + str(adapter_name))


def active_providers_for(policy, fact_type):
    """Enabled providers whose registered capabilities cover the fact type."""
    selected = []
    for provider in policy.active_providers:
        if provider.get('enabled') is False:
            continue
        if fact_type not in provider.get('capabilities', []):
            continue
        spec = dict(provider)
        spec['adapter'] = resolve_adapter_name(policy, provider['adapter'])
        spec['adapterVersion'] = adapter_version(spec['adapter'])
        selected.append(spec)
    return selected


def adapter_version(adapter_name):
    from .adapters.base import ADAPTER_VERSIONS
    return ADAPTER_VERSIONS.get(adapter_name, '0')


def resolve_permissions(policy, ticket, job_plan):
    """Deny wins across contract hard cap, active profile, Root ticket and plan."""
    contract = {
        'http': True,
        'sdk': False,
        'discovery': False,
        'maxHttp': CONTRACT_HARD_CAP['httpAttemptsAcrossStageMax'],
        'maxSdk': CONTRACT_HARD_CAP['sdkMethodCallsAcrossStageMax'],
        'maxDiscovery': CONTRACT_HARD_CAP['discoveryQueriesAcrossStageMax'],
    }
    first_gate = policy.document.get('stageFirstGate', {})
    profile = {
        'http': bool(policy.live_profile_enabled),
        'sdk': False,
        'discovery': False,
        'maxHttp': int(first_gate.get('maxHttpAcrossFirstGate', 0) or 0),
        'maxSdk': int(first_gate.get('maxSdkAcrossFirstGate', 0) or 0),
        'maxDiscovery': int(first_gate.get('maxDiscoveryAcrossFirstGate', 0) or 0),
    }
    if profile['maxSdk'] == 0:
        profile['sdk'] = False
    if profile['maxDiscovery'] == 0:
        profile['discovery'] = False

    ticket_permissions = {'http': False, 'sdk': False, 'discovery': False,
                           'maxHttp': 0, 'maxSdk': 0, 'maxDiscovery': 0,
                           'ticket': None}
    if ticket is not None:
        ticket_permissions = {
            'http': True,
            'sdk': int(ticket.get('maxSdk', 0) or 0) > 0,
            'discovery': int(ticket.get('maxDiscovery', 0) or 0) > 0,
            'maxHttp': int(ticket.get('maxHttp', 0) or 0),
            'maxSdk': int(ticket.get('maxSdk', 0) or 0),
            'maxDiscovery': int(ticket.get('maxDiscovery', 0) or 0),
            'ticket': ticket,
        }

    plan = {
        'http': bool(job_plan.get('http')),
        'sdk': bool(job_plan.get('sdk')),
        'discovery': bool(job_plan.get('discovery')),
        'maxHttp': int(job_plan.get('maxHttp', 0) or 0),
        'maxSdk': int(job_plan.get('maxSdk', 0) or 0),
        'maxDiscovery': int(job_plan.get('maxDiscovery', 0) or 0),
    }

    merged = {}
    merged['http'] = (contract['http'] and profile['http'] and ticket_permissions['http']
                      and plan['http'])
    merged['sdk'] = (contract['sdk'] and profile['sdk'] and ticket_permissions['sdk']
                     and plan['sdk'])
    merged['discovery'] = (contract['discovery'] and profile['discovery']
                            and ticket_permissions['discovery'] and plan['discovery'])
    merged['maxHttp'] = min(contract['maxHttp'], profile['maxHttp'],
                            ticket_permissions['maxHttp'], plan['maxHttp'])
    merged['maxSdk'] = min(contract['maxSdk'], profile['maxSdk'],
                           ticket_permissions['maxSdk'], plan['maxSdk'])
    merged['maxDiscovery'] = min(contract['maxDiscovery'], profile['maxDiscovery'],
                                 ticket_permissions['maxDiscovery'],
                                 plan['maxDiscovery'])
    if merged['maxHttp'] <= 0:
        merged['http'] = False
    merged['ticket'] = ticket_permissions['ticket']
    return merged


def load_root_ticket(path, policy, authority_hash, binding_path=None,
                      source_hash=None, config_hash=None, store=None, expected_binding_hash=None):
    """Load and verify a Root execution ticket.

    A ticket is only meaningful when a Root binding outside the candidate pins
    its own hash and the source, the configuration, the authority, the approved
    URLs, the expiry and the ledger sequence.  A ticket that declares itself
    as issued by the Root is not an authorization, and a ledger sequence that
    was already used may not be replayed.
    """
    if not path:
        return None
    if not os.path.isfile(path):
        raise BoundaryViolation('ticket_file_missing')
    with open(path, 'rb') as handle:
        raw = handle.read()
    ticket = loads_strict(raw.decode('utf-8'))
    required = ('stageId', 'ticketId', 'sourceHash', 'configHash', 'authorityHash',
                'approvedURLs', 'expiry', 'maxHttp', 'maxSdk', 'maxDiscovery',
                'ledgerSequence', 'previousLedgerHash')
    for key in required:
        if key not in ticket:
            raise BoundaryViolation('ticket_missing:' + key)
    if ticket.get('stageId') != policy.document.get('stageId'):
        raise BoundaryViolation('ticket_stage_mismatch')
    if not policy.live_profile_enabled:
        raise BoundaryViolation('the_live_profile_is_not_open')
    if int(ticket.get('maxHttp', 0)) > 8:
        raise BoundaryViolation('ticket_http_cap_exceeded')
    if int(ticket.get('maxSdk', 0)) != 0:
        raise BoundaryViolation('ticket_sdk_not_zero')
    if int(ticket.get('maxDiscovery', 0)) != 0:
        raise BoundaryViolation('ticket_discovery_not_zero')
    if not isinstance(ticket.get('approvedURLs'), list):
        raise BoundaryViolation('ticket_approved_urls_not_a_list')
    if ticket.get('authorityHash') != authority_hash:
        raise BoundaryViolation('ticket_authority_hash_mismatch')
    if config_hash is not None and ticket.get('configHash') != config_hash:
        raise BoundaryViolation('ticket_config_hash_mismatch')
    if source_hash is not None and ticket.get('sourceHash') != source_hash:
        raise BoundaryViolation('ticket_source_hash_mismatch')

    if not binding_path:
        raise BoundaryViolation('the_root_ticket_binding_is_missing')
    if not os.path.isfile(binding_path):
        raise BoundaryViolation('the_root_ticket_binding_is_missing')
    with open(binding_path, 'rb') as handle:
        binding_raw = handle.read()
    if expected_binding_hash is None or sha256_hex(binding_raw) != expected_binding_hash:
        raise BoundaryViolation('root_binding_not_independently_admitted')
    if source_hash is None:
        raise BoundaryViolation('ticket_source_identity_missing')
    binding = loads_strict(binding_raw.decode('utf-8'))
    if binding.get('schema') != BINDING_SCHEMA:
        raise BoundaryViolation('the_root_ticket_binding_has_the_wrong_schema')
    if binding.get('ticketSha256') != sha256_hex(raw):
        raise BoundaryViolation('the_ticket_hash_does_not_match_the_root_binding')
    for key in ('sourceHash', 'configHash', 'authorityHash', 'ledgerSequence',
                'previousLedgerHash', 'approvedURLs'):
        if binding.get(key) != ticket.get(key):
            raise BoundaryViolation('the_ticket_does_not_match_the_root_binding:' + key)
    if store is not None:
        used = store.budget().get('lastLedgerSequence', 0) or 0
        if int(ticket.get('ledgerSequence', 0)) <= int(used):
            raise BoundaryViolation('the_ticket_ledger_sequence_was_already_used')
    import datetime
    try:
        expiry = datetime.datetime.strptime(ticket['expiry'], '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=datetime.timezone.utc)
    except Exception:
        raise BoundaryViolation('ticket_expiry_invalid')
    if datetime.datetime.now(datetime.timezone.utc) >= expiry:
        raise BoundaryViolation('ticket_expired')
    if store is None or binding.get('stateRootId') != store.state_root_id:
        raise BoundaryViolation('ticket_state_root_not_bound')
    store.set_budget({'lastLedgerSequence': int(ticket['ledgerSequence'])})
    return ticket
