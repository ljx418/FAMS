"""Import adapters: file_import, json_table, csv_table, sealed_sdk_return.

All of them read only from the controlled import root.  A path that escapes
the root, a symlink anywhere on the path, a business database file name or a
hash that does not match the pinned manifest is refused before any byte is
used as evidence.
"""
import os

from ..canonical import sha256_hex
from ..errors import BoundaryViolation, Unavailable
from ..parsers import pdf_doc, tables
from ..sealed import baostock_decode
from .base import Adapter, SourceResult

DENIED_SUFFIXES = ('.db', '.sqlite', '.sqlite3', '.db-wal', '.db-shm', '.db-journal')
DENIED_NAME_TOKENS = ('dev.db', 'prisma', 'business', 'production', 'live.db')


def _safe_join(import_root, relative):
    if not isinstance(relative, str) or not relative:
        raise BoundaryViolation('import_path_missing')
    if relative.startswith('/') or '\\' in relative:
        raise BoundaryViolation('import_path_not_relative:' + relative)
    parts = relative.split('/')
    if any(part in ('', '.', '..') for part in parts):
        raise BoundaryViolation('import_path_escapes_root:' + relative)
    lowered = relative.lower()
    for suffix in DENIED_SUFFIXES:
        if lowered.endswith(suffix):
            raise BoundaryViolation('import_path_denied_business_file:' + relative)
    for token in DENIED_NAME_TOKENS:
        if token in lowered:
            raise BoundaryViolation('import_path_denied_business_alias:' + relative)
    root = os.path.realpath(import_root)
    candidate = os.path.join(root, *parts)
    current = root
    for part in parts:
        current = os.path.join(current, part)
        if os.path.islink(current):
            raise BoundaryViolation('import_path_contains_symlink:' + relative)
    if not os.path.isfile(candidate):
        raise BoundaryViolation('import_file_missing:' + relative)
    resolved = os.path.realpath(candidate)
    if resolved != candidate:
        raise BoundaryViolation('import_path_not_canonical:' + relative)
    if not resolved.startswith(root + os.sep):
        raise BoundaryViolation('import_path_escapes_root:' + relative)
    return resolved


def _media_limit(policy, media_type):
    limits = policy.limits.get('perFileBytes', {})
    if media_type == 'application/pdf':
        key = 'pdf'
    elif media_type == 'text/html':
        key = 'html'
    else:
        key = 'explicit_bulk'
    return int(limits.get(key, limits.get('explicit_bulk', 0)))


class ImportAdapter(Adapter):
    def _read(self, provider, role, binding):
        context = self.context
        expected_hash = binding.get('sha256')
        expected_bytes = binding.get('bytes')
        # The identity and the completeness of an original come from the
        # admitted state; the binding may not re-sign it.
        admitted = context.admission.get(role)
        if admitted is not None:
            if admitted.get('sha256') != expected_hash:
                raise BoundaryViolation(
                    'the_binding_does_not_match_the_admitted_original:%s' % role)
            if not admitted.get('complete'):
                raise BoundaryViolation('the_admitted_original_is_not_complete:%s' % role)
            expected_bytes = admitted.get('bytes', expected_bytes)

        cached = context.store.raw_record(expected_hash) if expected_hash else None
        if cached and cached.get('complete') and context.store.has_raw(expected_hash):
            ttl = context.cache_ttl_seconds()
            age = context.clock.now() - float(cached.get('storedAtEpoch', 0) or 0)
            if ttl is None or age <= ttl:
                data = context.store.read_raw(expected_hash)
                actual = sha256_hex(data)
                if actual != expected_hash:
                    # the stored blob was changed under the store; it is not a
                    # cache entry any more and it is never served
                    context.store.quarantine_blob(expected_hash, actual, role)
                    raise BoundaryViolation('the_cached_blob_hash_does_not_match:%s' % role)
                if expected_bytes is not None and len(data) != int(expected_bytes):
                    context.store.quarantine_blob(expected_hash, actual, role)
                    raise BoundaryViolation('the_cached_blob_size_does_not_match:%s' % role)
                media_type = binding.get('mediaType', 'application/octet-stream')
                limit = _media_limit(context.policy, media_type)
                if limit and len(data) > limit:
                    raise BoundaryViolation('cached_body_exceeds_current_limit')
                compatible = all(cached.get(k) == binding.get(k) for k in ('basis','units','calendar')) and cached.get('role') == role
                if not compatible:
                    cached = None
                if not compatible or cached.get('validationStatus') != 'parsed':
                    # Complete bytes are not proof of a validated parse.
                    data = None
                if data is not None:
                    context.store.append_attempt({
                    'kind': 'import_cache_hit', 'role': role, 'providerId': provider['id'],
                    'adapter': self.name, 'planned': False, 'consumed': False,
                    'received': len(data), 'validated': True, 'settled': True,
                    'sha256': expected_hash, 'bytes': len(data),
                    'observedAt': context.clock.now_iso(),
                    'counters': {'http': 0, 'sdk': 0, 'cacheHit': True},
                    'note': 'the complete blob was re-hashed and reused; the original was '
                            'not fetched again',
                })
                    return data, cached, binding.get('mediaType', 'application/octet-stream')
            context.store.append_attempt({
                'kind': 'import_cache_expired', 'role': role, 'providerId': provider['id'],
                'adapter': self.name, 'planned': False, 'consumed': False,
                'received': 0, 'validated': False, 'settled': True,
                'observedAt': context.clock.now_iso(),
                'counters': {'http': 0, 'sdk': 0, 'cacheExpired': True},
                'note': 'the cache entry was older than the declared time to live',
            })

        relative = binding.get('path')
        path = _safe_join(context.import_root, relative)
        with open(path, 'rb') as handle:
            data = handle.read()
        if expected_bytes is not None and len(data) != int(expected_bytes):
            raise BoundaryViolation('import_bytes_mismatch:%s' % role)
        actual_hash = sha256_hex(data)
        if expected_hash and actual_hash != expected_hash:
            raise BoundaryViolation('import_hash_mismatch:%s' % role)
        media_type = binding.get('mediaType', 'application/octet-stream')
        limit = _media_limit(context.policy, media_type)
        if limit and len(data) > limit:
            raise BoundaryViolation('import_over_size_limit:%s' % role)
        record = context.store.put_raw(data, complete=True, meta={
            'role': role, 'providerId': provider['id'],
            'adapter': self.name, 'mediaType': media_type,
            'evidenceKind': provider.get('evidenceKind'),
            'importPath': relative, 'retrievedAt': context.clock.now_iso(),
            'complete': True, 'validationStatus': 'unparsed',
            'basis': binding.get('basis'), 'units': binding.get('units'),
            'calendar': binding.get('calendar'), 'frameId': binding.get('frameId'),
            'roleKind': binding.get('admission', 'nativeSnapshot'),
        })
        context.store.append_attempt({
            'kind': 'import', 'role': role, 'providerId': provider['id'],
            'adapter': self.name, 'planned': True, 'consumed': True,
            'received': len(data), 'validated': True, 'settled': True,
            'sha256': actual_hash, 'bytes': len(data),
            'observedAt': context.clock.now_iso(), 'counters': {'http': 0, 'sdk': 0},
        })
        return data, record, media_type


class FileImportAdapter(ImportAdapter):
    name = 'file_import'

    def capabilities(self):
        return ['document']

    def acquire(self, provider, role, binding):
        if binding.get('negativeControlOnly'):
            raise BoundaryViolation('negative_control_role_not_selectable:' + str(role))
        data, record, media_type = self._read(provider, role, binding)
        context = self.context
        if media_type == 'application/pdf':
            parsed = self._extract_pdf(data, record, role)
        elif media_type == 'text/html':
            from ..parsers import html_doc
            parsed = html_doc.extract_html_document(data)
        else:
            raise BoundaryViolation('file_import_media_type_not_supported:' + str(media_type))
        family = context.authority.role_family(role)
        verified = context.authority.family_is_verified(role, family) and family != 'unknown'
        return SourceResult(provider['id'], self.name, provider.get('evidenceKind'),
                            role, record, parsed=parsed,
                            counters={'http': 0, 'sdk': 0},
                            family=family, family_verified=verified,
                            basis=binding.get('basis'), units=binding.get('units'),
                            calendar=binding.get('calendar'))

    def _extract_pdf(self, data, record, role):
        """Extract a PDF with a page cursor.

        A settled checkpoint of the same request, the same blob hash and the
        same parser version is reused, so a resumed run neither re-extracts a
        finished page nor re-fetches the original.
        """
        context = self.context
        source_hash = record.get('sha256')
        parser_version = pdf_doc.PARSER_VERSION
        request_id = getattr(context, 'request_id_value', None)
        known_pages = {}
        previous = None
        if request_id:
            previous = context.store.find_checkpoint(
                request_id, source_hash, parser_version,
                plan_id=getattr(context, 'plan_id_value', None),
                authority_hash=context.authority.hash)
        if previous:
            known_pages = dict(previous.get('pageText', {}))
            context.resume_state = {'pages': known_pages,
                                     'resumedFromCheckpoint': previous.get('checkpointHash'),
                                     'resumedPages': sorted(int(k) for k in known_pages)}
        limit = context.pdf_page_limit()
        if limit is not None and previous:
            already = len(known_pages)
            limit = max(0, int(limit) - already)
        parsed = pdf_doc.extract_pdf_document(data, context.pypdf_root,
                                              known_pages=known_pages, page_limit=limit)
        if request_id:
            self._write_checkpoint(request_id, source_hash, parser_version, parsed, previous)
        return parsed

    def _write_checkpoint(self, request_id, source_hash, parser_version, parsed, previous):
        context = self.context
        generation = 0
        previous_hash = None
        if previous:
            generation = int(previous.get('generation', 0)) + 1
            previous_hash = previous.get('checkpointHash')
        completed = sorted(int(page) for page in parsed.get('pagesExtracted', []))
        next_page = (max(completed) + 1) if completed else 1
        checkpoint = {
            'schema': 'fams.fact-source-node.checkpoint.v1',
            'stateRootId': context.store.state_root_id,
            'generation': generation,
            'previousCheckpointHash': previous_hash,
            'requestId': request_id,
            'planId': getattr(context, 'plan_id_value', None),
            'sourceHash': source_hash,
            'configHash': context.policy.hash,
            'authorityHash': context.authority.hash,
            'rawHashes': [source_hash],
            'parserVersion': parser_version,
            'completedPages': completed,
            'cursor': {'nextPage': next_page,
                       'pageTotal': parsed.get('pageTotal')},
            'pageText': {str(page): text for page, text in parsed.get('pageText', {}).items()},
            'pageTextSha256': parsed.get('pageTextSha256', {}),
            'breakers': context.store.breakers(),
            'attempts': context.store.budget(),
            'settlement': {'settled': True, 'at': context.clock.now_iso(),
                           'partial': bool(parsed.get('stoppedEarly'))},
        }
        context.store.write_checkpoint(checkpoint)
        return checkpoint


class JsonTableAdapter(ImportAdapter):
    name = 'json_table'

    def capabilities(self):
        return ['membership', 'daily']

    def acquire(self, provider, role, binding):
        data, record, _ = self._read(provider, role, binding)
        parsed = tables.parse_json_table(data, binding.get('columnTypes'))
        return SourceResult(provider['id'], self.name, provider.get('evidenceKind'),
                            role, record, parsed={'table': parsed},
                            counters={'http': 0, 'sdk': 0},
                            family='unknown', family_verified=False,
                            basis=binding.get('basis'), units=binding.get('units'),
                            calendar=binding.get('calendar'))


class CsvTableAdapter(ImportAdapter):
    name = 'csv_table'

    def capabilities(self):
        return ['membership', 'daily']

    def acquire(self, provider, role, binding):
        data, record, _ = self._read(provider, role, binding)
        parsed = tables.parse_csv_table(data, binding.get('columnTypes'))
        return SourceResult(provider['id'], self.name, provider.get('evidenceKind'),
                            role, record, parsed={'table': parsed},
                            counters={'http': 0, 'sdk': 0},
                            family='unknown', family_verified=False,
                            basis=binding.get('basis'), units=binding.get('units'),
                            calendar=binding.get('calendar'))


class SealedSdkReturnAdapter(ImportAdapter):
    """Decode an already captured provider frame with the sealed strict decoder.

    The frame descriptor comes from the Root authority; the decoder is the
    byte identical copy of the accepted helper.  The SDK return is a decoded
    frame, never an observed HTTP body.
    """

    name = 'sealed_sdk_return'

    def capabilities(self):
        return ['membership']

    def acquire(self, provider, role, binding):
        data, record, _ = self._read(provider, role, binding)
        context = self.context
        frame_id = binding.get('frameId')
        descriptor = context.authority.frame_descriptors.get(frame_id)
        if descriptor is None:
            raise BoundaryViolation('frame_descriptor_not_trusted:' + str(frame_id))
        try:
            decoded = baostock_decode.decode(data, descriptor)
        except Exception as exc:
            raise Unavailable('sealed_frame_decode_failed:' + type(exc).__name__ + ':' + str(exc))
        if decoded.get('errorCode') != '0':
            raise Unavailable('sealed_frame_error:' + str(decoded.get('errorCode')))
        columns = list(decoded.get('fields', []))
        rows = []
        for index, raw_row in enumerate(decoded.get('rows', [])):
            cells = {}
            for column_index, column in enumerate(columns):
                value = raw_row[column_index] if column_index < len(raw_row) else None
                if value is None:
                    cells[column] = {'value': None, 'reason': 'cell_absent'}
                elif isinstance(value, bool):
                    cells[column] = {'value': 'true' if value else 'false', 'kind': 'boolean'}
                elif isinstance(value, float):
                    from ..canonical import canonical_decimal
                    cells[column] = {'value': canonical_decimal(str(value)), 'kind': 'decimal'}
                else:
                    cells[column] = {'value': str(value), 'kind': 'string'}
            rows.append(cells)
        table = {
            'parser': 'sealed-sdk-return.v1',
            'schema': columns,
            'rows': rows,
            'rowCount': len(rows),
            'extractionCoverage': 'decoded_provider_frame_rows_only; no paging beyond the captured frame',
        }
        family = context.authority.role_family(role)
        return SourceResult(provider['id'], self.name, provider.get('evidenceKind'),
                            role, record,
                            parsed={'table': table,
                                    'frameId': frame_id,
                                    'observedPerPage': decoded.get('observedPerPage'),
                                    'rawFrameSha256': record.get('sha256')},
                            counters={'http': 0, 'sdk': 0, 'sdkDecodedReturn': 1,
                                      'wire': 'unknown'},
                            notes=['the_decoded_provider_return_is_not_a_real_sdk_method_call',
                                   'the_wire_counters_are_unknown'],
                            family=family,
                            family_verified=family != 'unknown',
                            basis=binding.get('basis'), units=binding.get('units'),
                            calendar=binding.get('calendar'))
