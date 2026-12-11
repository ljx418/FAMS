"""Policy-cycle feasibility qualifier: purely offline, structure and citation chain only.

Scope POLICY_DATA_FEASIBILITY_20261120 (contract 1281, work package B, attempt R1).
The qualifier reads a captured body plus Codex evidence fields and reports a proof status.
It never opens a socket, never decides universe completeness, benchmark caliber or domain
independence, and never grants economic admission. Every mandatory check must be true before
a result may be QUALIFIED_FACT, and a required field must be a real typed value: a missing
field is never treated as present through string coercion.
"""
import argparse
import hashlib
import json
import math
import socket
from datetime import date, datetime, timezone
from pathlib import Path

SCOPE = 'POLICY_DATA_FEASIBILITY_20261120'
STATUS_RAW = 'RAW_CAPTURED_UNQUALIFIED'
STATUS_QUALIFIED = 'QUALIFIED_FACT'
STATUS_MISSING = 'MISSING_EVIDENCE'
STATUS_FAILED = 'FAILED'
PRECISIONS = ('second', 'minute', 'hour', 'day')
POLICY_DOMAINS = ('policy',)
# A failure in one of these checks is an integrity failure of the capture itself, not a gap in
# the evidence: the body, the capture record or the scope chain does not hold together.
INTEGRITY_CHECKS = ('capture_succeeded', 'capture_state_raw', 'capture_scope_matches',
                    'capture_bytes_typed', 'capture_sha_typed', 'raw_hash_matches_capture',
                    'raw_length_matches_capture')


class NetworkDisabled(OSError):
    pass


def disable_network():
    """The qualifier is offline by construction; any socket attempt is an error, not a fallback."""

    def blocked(*_args, **_kwargs):
        raise NetworkDisabled('qualifier_is_offline_only')

    socket.socket = blocked
    socket.create_connection = blocked
    socket.getaddrinfo = blocked


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def read_json(path):
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise ValueError('duplicate_json_key')
            result[key] = value
        return result
    return json.loads(Path(path).read_text(), object_pairs_hook=pairs)


def is_text(value):
    """A required text value: a real non-empty string. None and numbers never count."""
    return isinstance(value, str) and value.strip() != ''


def is_hex_sha(value):
    return (isinstance(value, str) and len(value) == 64
            and all(char in '0123456789abcdef' for char in value))


def is_finite_number(value):
    return (type(value) in (int, float) and not isinstance(value, bool)
            and math.isfinite(float(value)))


def parse_published(value):
    """Accept only an explicit-offset timestamp; a naive stamp is not provable."""
    if not isinstance(value, str) or 'T' not in value:
        raise ValueError('published_at_shape')
    text = value[:-1] + '+00:00' if value.endswith('Z') else value
    stamp = datetime.fromisoformat(text)
    if stamp.tzinfo is None:
        raise ValueError('published_at_timezone_missing')
    return stamp


class Checks:
    """Every mandatory check is recorded; a failure always names its reason."""

    def __init__(self):
        self.values = {}
        self.missing = []

    def record(self, name, ok, reason):
        self.values[name] = bool(ok)
        if not ok:
            self.missing.append(reason)
        return bool(ok)

    def ok(self, name, reason):
        return self.record(name, True, reason)

    def fail(self, name, reason):
        return self.record(name, False, reason)


def evaluate(capture, raw_bytes, evidence, scope):
    """Return (status, checks, missing). Nothing here promotes on HTTP 200 alone."""
    checks = Checks()
    request = capture.get('request')
    if not isinstance(request, dict):
        checks.fail('capture_request_present', 'capture_request_missing')
        return STATUS_FAILED, checks.values, checks.missing

    if capture.get('state') == 'FAILED':
        checks.fail('capture_succeeded', 'capture_failed:' + str(capture.get('error', 'unknown')))
        return STATUS_FAILED, checks.values, checks.missing
    checks.ok('capture_succeeded', 'capture_state_not_raw_captured')
    checks.record('capture_state_raw', capture.get('state') == 'RAW_CAPTURED_UNQUALIFIED',
                  'capture_state_not_raw_captured')
    checks.record('capture_scope_matches', capture.get('scopeId') == SCOPE, 'capture_scope_mismatch')
    checks.record('capture_http_success', capture.get('httpStatus') == 200, 'capture_http_not_200')
    checks.record('capture_mode_known', capture.get('mode') in ('fixture', 'live'),
                  'capture_mode_unknown')
    checks.record('capture_scope_argument_matches', capture.get('mode') == scope,
                  'capture_scope_argument_mismatch')
    checks.record('capture_synthetic_typed', type(capture.get('synthetic')) is bool,
                  'capture_synthetic_not_boolean')
    checks.record('capture_synthetic_consistent',
                  capture.get('synthetic') == (capture.get('mode') == 'fixture'),
                  'capture_synthetic_inconsistent')
    retrieved = capture.get('retrievedAt')
    checks.record('capture_retrieval_finite', is_finite_number(retrieved),
                  'capture_retrieval_stamp_missing_or_not_finite')
    checks.record('capture_bytes_typed', type(capture.get('bytes')) is int, 'capture_bytes_not_int')
    checks.record('capture_sha_typed', is_hex_sha(capture.get('sha256')), 'capture_sha_not_hex')

    raw_sha = digest(raw_bytes)
    checks.record('raw_hash_matches_capture', raw_sha == capture.get('sha256'),
                  'tampered_or_truncated_body')
    checks.record('raw_length_matches_capture', len(raw_bytes) == capture.get('bytes'),
                  'tampered_or_truncated_body')
    checks.record('request_id_typed', is_text(request.get('id')), 'request_id_missing')
    checks.record('request_attempt_typed', type(request.get('attempt')) is int
                  and request['attempt'] in (1, 2), 'request_attempt_invalid')
    checks.record('request_provider_typed', is_text(request.get('provider')),
                  'request_provider_missing')

    if evidence is None:
        checks.fail('evidence_present', 'evidence_absent')
        return STATUS_RAW, checks.values, checks.missing
    checks.ok('evidence_present', 'evidence_absent')
    if not isinstance(evidence, dict):
        checks.fail('evidence_typed', 'evidence_not_an_object')
        return STATUS_MISSING, checks.values, checks.missing

    domain = request.get('domain')
    checks.record('evidence_request_id_matches',
                  is_text(evidence.get('requestId')) and evidence['requestId'] == request.get('id'),
                  'evidence_request_id_mismatch')
    checks.record('evidence_attempt_matches',
                  type(evidence.get('attempt')) is int
                  and evidence['attempt'] == request.get('attempt'), 'evidence_attempt_mismatch')
    checks.record('evidence_provider_matches',
                  is_text(evidence.get('provider')) and evidence['provider'] == request.get('provider'),
                  'evidence_provider_mismatch')
    checks.record('evidence_original_sha_matches',
                  is_hex_sha(evidence.get('originalSha256'))
                  and evidence['originalSha256'] == raw_sha, 'original_reference_hash_mismatch')
    checks.record('evidence_scope_matches',
                  is_text(evidence.get('scope')) and evidence['scope'] == capture.get('mode'),
                  'evidence_scope_mismatch')
    checks.record('evidence_synthetic_matches',
                  type(evidence.get('synthetic')) is bool
                  and evidence['synthetic'] == capture.get('synthetic'), 'evidence_synthetic_mismatch')

    citation = evidence.get('citation')
    citation = citation if isinstance(citation, dict) else {}
    checks.record('citation_location_present', is_text(citation.get('location')),
                  'citation_location_missing')
    checks.record('citation_version_present', is_text(citation.get('version')),
                  'citation_version_missing')
    checks.record('doc_kind_present', is_text(evidence.get('docKind')), 'doc_kind_missing')

    published = evidence.get('publishedAt')
    published = published if isinstance(published, dict) else {}
    try:
        stamp = parse_published(published.get('value'))
    except Exception:
        stamp = None
    checks.record('published_at_provable', stamp is not None, 'published_at_not_provable')
    checks.record('published_at_timezone_declared', is_text(published.get('timezone')),
                  'published_at_timezone_missing')
    checks.record('published_at_precision_declared', published.get('precision') in PRECISIONS,
                  'published_at_precision_missing')
    if stamp is not None and is_finite_number(retrieved):
        checks.record('published_at_not_after_retrieval', stamp.timestamp() <= float(retrieved),
                      'published_after_retrieval')
    else:
        checks.record('published_at_not_after_retrieval', False, 'published_after_retrieval')

    event = evidence.get('eventDate')
    event_date = None
    if isinstance(event, str) and event.strip():
        try:
            event_date = date.fromisoformat(event.strip())
        except ValueError:
            event_date = None
    checks.record('event_date_declared', event_date is not None, 'event_date_missing')
    if stamp is not None and event_date is not None:
        checks.record('published_at_not_after_event_date', stamp.date() <= event_date,
                      'post_event_announcement')
    else:
        checks.record('published_at_not_after_event_date', False, 'post_event_announcement')

    exposure = evidence.get('exposure')
    exposure = exposure if isinstance(exposure, dict) else {}
    checks.record('exposure_known', exposure.get('known') is True, 'exposure_unknown')
    checks.record('exposure_ledger_referenced', is_text(exposure.get('ledgerRef')),
                  'exposure_ledger_ref_missing')

    if domain in POLICY_DOMAINS:
        checks.record('policy_full_text', evidence.get('fullText') is True,
                      'policy_full_text_missing')
        checks.record('policy_body_locator', is_text(evidence.get('bodyLocator')),
                      'policy_body_locator_missing')

    integrity = [name for name in INTEGRITY_CHECKS if not checks.values.get(name, True)]
    if integrity:
        return STATUS_FAILED, checks.values, checks.missing
    if checks.missing:
        return STATUS_MISSING, checks.values, checks.missing
    return STATUS_QUALIFIED, checks.values, checks.missing


def qualify(capture_path, raw_path, evidence_path, scope):
    checks = {}
    missing = []
    capture = None
    raw_bytes = b''
    evidence = None
    try:
        capture = read_json(capture_path)
    except Exception as error:
        return record(STATUS_FAILED, {'capture_readable': False},
                      ['capture_unreadable:' + type(error).__name__],
                      capture_path, raw_path, evidence_path, scope, None)
    checks['capture_readable'] = True
    try:
        raw_bytes = Path(raw_path).read_bytes()
        checks['raw_readable'] = True
    except Exception as error:
        checks['raw_readable'] = False
        missing.append('raw_unreadable:' + type(error).__name__)
        return record(STATUS_FAILED, checks, missing, capture_path, raw_path, evidence_path, scope,
                      capture)
    if evidence_path is not None and Path(evidence_path).is_file():
        try:
            evidence = read_json(evidence_path)
            checks['evidence_parsed'] = True
        except Exception as error:
            checks['evidence_parsed'] = False
            missing.append('evidence_unreadable:' + type(error).__name__)
            evidence = None
    status, checks, missing = evaluate(capture, raw_bytes, evidence, scope)
    return record(status, checks, missing, capture_path, raw_path, evidence_path, scope, capture)


def record(status, checks, missing, capture_path, raw_path, evidence_path, scope, capture):
    """Every outcome keeps economic admission false; the parser cannot prove independence."""
    capture = capture or {}
    readback = {
        'rawBytes': None,
        'rawSha256': None,
        'captureSha256': capture.get('sha256'),
        'captureBytes': capture.get('bytes'),
        'captureState': capture.get('state'),
        'captureHttpStatus': capture.get('httpStatus'),
        'captureRetrievedAt': capture.get('retrievedAt'),
        'evidenceSha256': None,
    }
    try:
        raw = Path(raw_path).read_bytes()
        readback['rawBytes'] = len(raw)
        readback['rawSha256'] = digest(raw)
    except Exception:
        pass
    if evidence_path is not None and Path(evidence_path).is_file():
        try:
            readback['evidenceSha256'] = digest(Path(evidence_path).read_bytes())
        except Exception:
            pass
    return {
        'scopeId': SCOPE,
        'proofStatus': status,
        'scope': scope,
        'synthetic': capture.get('synthetic', scope == 'fixture'),
        'checks': checks,
        'missing': missing,
        'readback': readback,
        'economicAdmission': False,
        'economicAdmissionReason': 'independent_domain_not_provable_by_this_parser',
        'capturePath': str(capture_path),
        'evidencePath': str(evidence_path) if evidence_path else None,
        'machineVerifiedOnly': ['structure', 'citation_chain', 'hash_chain', 'typed_field_presence'],
        'requiresCodexReading': ['published_at_semantics', 'full_text_semantics', 'universe_completeness',
                                 'twelve_case_selection', 'benchmark_caliber', 'exposure_independence'],
    }


def main(argv=None):
    disable_network()
    parser = argparse.ArgumentParser(description='Offline policy feasibility qualifier')
    parser.add_argument('--capture', required=True)
    parser.add_argument('--raw', required=True)
    parser.add_argument('--evidence', default=None)
    parser.add_argument('--out', default=None)
    parser.add_argument('--scope', default='fixture', choices=('fixture', 'live'))
    args = parser.parse_args(argv)
    result = qualify(Path(args.capture), Path(args.raw),
                     Path(args.evidence) if args.evidence else None, args.scope)
    payload = json.dumps(result, ensure_ascii=False, sort_keys=True, indent=2)
    if args.out:
        Path(args.out).write_text(payload + '\n')
    print(payload)
    return 0 if result['proofStatus'] in (STATUS_QUALIFIED, STATUS_RAW, STATUS_MISSING) else 1


if __name__ == '__main__':
    raise SystemExit(main())
