"""Adapter base types and the registered adapter registry.

Only the built-in adapters registered by the policy may run.  There is no
dynamic import path, no eval and no shell: an adapter name that is not
registered is refused before any work happens.
"""
from ..errors import BoundaryViolation

ADAPTER_VERSIONS = {
    'http_document': 'http-document.v1',
    'file_import': 'file-import.v1',
    'json_table': 'json-table.v1',
    'csv_table': 'csv-table.v1',
    'sealed_sdk_return': 'sealed-sdk-return.v1',
    'scripted_transport_for_tests_only': 'scripted-transport.v1',
}

ADAPTER_NAMES = tuple(sorted(ADAPTER_VERSIONS))


class SourceResult:
    """One acquired source: the immutable raw blob plus its parse result."""

    def __init__(self, provider_id, adapter, evidence_kind, role, raw_record,
                 parsed=None, counters=None, notes=None, family_verified=None,
                 family=None, basis=None, units=None, calendar=None):
        self.provider_id = provider_id
        self.adapter = adapter
        self.evidence_kind = evidence_kind
        self.role = role
        self.raw_record = raw_record
        self.parsed = parsed or {}
        self.counters = counters or {}
        self.notes = notes or []
        self.family_verified = family_verified
        self.family = family
        # The upstream basis, units and calendar are declared by the role
        # binding; they are never inferred from the data.
        self.basis = basis
        self.units = units
        self.calendar = calendar

    def to_dict(self):
        return {
            'providerId': self.provider_id,
            'adapter': self.adapter,
            'adapterVersion': ADAPTER_VERSIONS.get(self.adapter),
            'evidenceKind': self.evidence_kind,
            'role': self.role,
            'rawSha256': self.raw_record.get('sha256'),
            'rawBytes': self.raw_record.get('bytes'),
            'complete': self.raw_record.get('complete'),
            'parsed': self.parsed,
            'counters': self.counters,
            'notes': self.notes,
            'family': self.family,
            'familyVerified': self.family_verified,
            'basis': self.basis,
            'units': self.units,
            'calendar': self.calendar,
        }


class Adapter:
    name = None

    def __init__(self, context):
        self.context = context

    def capabilities(self):
        raise NotImplementedError

    def acquire(self, provider, role, binding):
        raise NotImplementedError

    def describe(self):
        return {'adapter': self.name, 'version': ADAPTER_VERSIONS.get(self.name),
                'capabilities': self.capabilities(), 'implemented': True}


def get_adapter(context, name):
    from . import imports, http_document, scripted
    table = {
        'file_import': imports.FileImportAdapter,
        'json_table': imports.JsonTableAdapter,
        'csv_table': imports.CsvTableAdapter,
        'sealed_sdk_return': imports.SealedSdkReturnAdapter,
        'http_document': http_document.HttpDocumentAdapter,
        'scripted_transport_for_tests_only': scripted.ScriptedTransportAdapter,
    }
    if name not in table:
        raise BoundaryViolation('unregistered_adapter:' + str(name))
    return table[name](context)
