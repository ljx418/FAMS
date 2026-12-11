"""Policy-cycle feasibility capture: opaque bytes only; called only by the isolated launcher.

Scope POLICY_DATA_FEASIBILITY_20261120 (contract 1281, work package B, attempt R1).
The collector never judges a fact. It validates the frozen request shape and the whole authority
chain from the bytes, performs at most one logical attempt, persists the raw bytes verbatim and
records what actually happened, including the real transport audit on success and on failure.
"""
import contextlib
import hashlib
import http.client
import ipaddress
import json
import math
import os
import re
import signal
import socket
import ssl
import time
from pathlib import Path
from urllib.parse import urlsplit

SCOPE = 'POLICY_DATA_FEASIBILITY_20261120'
CONTRACT_SHA = '85804d337029a23ba72a74fe8783247cad494eb9797635a0a0073c67dcdad41a'
PREFIX = 'backend/scripts/research/policy-cycle-leader/feasibility/'
SOURCES = [PREFIX + name for name in ('capture.py', 'qualify.py', 'tests.py')] + [
    'scripts/research-policy-cycle-feasibility-sandbox.sh'
]
DOC = 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/'
CONTRACT_REL = DOC + '1281_POLICY_DATA_FEASIBILITY_CONTRACT.md'
PROVIDERS = {
    'gov': 'www.gov.cn',
    'ndrc': 'www.ndrc.gov.cn',
    'xinhuanet': 'www.xinhuanet.com',
    'miit': 'www.miit.gov.cn',
    'moe': 'www.moe.gov.cn',
    'cnfin': 'www.cnfin.com',
}
DOMAINS = ('policy', 'universe', 'fundamental', 'benchmark')
LIVE_DOMAINS = ('policy',)
REQUEST_FIELDS = ('id', 'method', 'url', 'attempt', 'provider', 'domain', 'maxBodyBytes', 'round',
                   'purpose')
# Contract ceilings. A ledger may only tighten these, never loosen them.
CONTRACT_MAX_ATTEMPTS = 128
CONTRACT_MAX_BODY_BYTES_TOTAL = 100663296
CONTRACT_ENGINEERING_BYTES = 25165824
CONTRACT_MAX_ROUNDS = 2
MAX_BODY_BYTES = 8388608
ATTEMPT_DEADLINE_SECONDS = 30
PRECISIONS = ('second', 'minute', 'hour', 'day')


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def require(value, reason):
    if not value:
        raise ValueError(reason)


def read_json(path):
    def pairs(items):
        result = {}
        for key, value in items:
            require(key not in result, 'duplicate_json_key')
            result[key] = value
        return result
    return json.loads(Path(path).read_text(), object_pairs_hook=pairs)


def once(path, value):
    with Path(path).open('xb') as handle:
        handle.write((json.dumps(value, ensure_ascii=False, sort_keys=True) + '\n').encode())
        handle.flush()
        os.fsync(handle.fileno())


def is_finite_number(value):
    return (type(value) in (int, float) and not isinstance(value, bool)
            and math.isfinite(float(value)))


def cap_effective():
    for line in Path('/proc/self/status').read_text().splitlines():
        if line.startswith('CapEff:'):
            return line.split()[1]
    return 'unknown'


def public_address(value):
    address = ipaddress.ip_address(value)
    require(address.is_global and not address.is_multicast and not address.is_unspecified
            and not address.is_reserved, 'non_public_address')
    if isinstance(address, ipaddress.IPv6Address) and address.ipv4_mapped:
        public_address(str(address.ipv4_mapped))
    return address


def text_field(value):
    """A required text field: a real string. None, numbers and blanks never pass."""
    return isinstance(value, str) and value.strip() != ''


def validate_request(request, mode):
    """Fixed request shape; no arbitrary command, no arbitrary host, no query or traversal."""
    require(isinstance(request, dict), 'request_type')
    if mode == 'live':
        require(tuple(sorted(request)) == tuple(sorted(REQUEST_FIELDS)), 'request_exact_fields')
    require(request.get('method') == 'GET', 'fixed_get_only')
    require(text_field(request.get('id')), 'request_id')
    require(re.fullmatch(r'[A-Z][A-Z0-9_]{1,31}', request['id']), 'request_id_shape')
    require(type(request.get('attempt')) is int and request['attempt'] in (1, 2), 'attempt_limit')
    provider = request.get('provider')
    require(provider in PROVIDERS, 'provider_allowlist')
    require(request.get('domain') in DOMAINS, 'domain_allowlist')
    if mode == 'live':
        require(request['domain'] in LIVE_DOMAINS, 'live_policy_domain_only')
    url = request.get('url')
    require(text_field(url), 'unsafe_url')
    require(url.isascii() and 0 < len(url) < 3000, 'unsafe_url')
    require(not any(ord(char) < 33 for char in url) and '\\' not in url, 'unsafe_url')
    split = urlsplit(url)
    require(split.scheme == 'https', 'https_only')
    require(split.hostname == PROVIDERS[provider], 'provider_host_mismatch')
    require(split.port in (None, 443), 'https_port_only')
    require(split.username is None and split.password is None, 'userinfo_forbidden')
    require(not split.fragment, 'fragment_forbidden')
    require(not split.query, 'query_forbidden')
    require(not re.search(r'%|\.\.', split.path), 'encoded_or_traversal_path')
    require(split.path.startswith('/') and len(split.path) > 1, 'path_shape')
    limit = request.get('maxBodyBytes')
    require(type(limit) is int and 0 < limit <= MAX_BODY_BYTES, 'body_limit')
    require(type(request.get('round')) is int and request['round'] in (1, CONTRACT_MAX_ROUNDS),
            'round_limit')
    require(text_field(request.get('purpose')) and len(request['purpose']) <= 200, 'purpose')
    return split


def validate_stage_ledger(ledger, scope):
    """Strict ledger schema plus the contract ceilings. Adjustable limits never widen a ceiling."""
    require(isinstance(ledger, dict), 'ledger_type')
    require(ledger.get('scopeId') == scope, 'ledger_stage_identity')
    require(ledger.get('immutableStage') is True, 'ledger_not_immutable')
    require(type(ledger.get('maxAttempts')) is int, 'ledger_max_attempts_type')
    require(type(ledger.get('maxBodyBytesTotal')) is int, 'ledger_max_body_total_type')
    require(type(ledger.get('maxRounds')) is int, 'ledger_max_rounds_type')
    require(type(ledger.get('roundsUsed')) is int, 'ledger_rounds_used_type')
    require(ledger['maxAttempts'] <= CONTRACT_MAX_ATTEMPTS, 'ledger_limit_exceeds_contract')
    require(ledger['maxBodyBytesTotal'] <= CONTRACT_MAX_BODY_BYTES_TOTAL,
            'ledger_limit_exceeds_contract')
    require(ledger['maxRounds'] <= CONTRACT_MAX_ROUNDS, 'ledger_limit_exceeds_contract')
    require(0 <= ledger['roundsUsed'] < ledger['maxRounds'], 'ledger_rounds_exhausted')
    require(isinstance(ledger.get('priorRequestHistory'), list), 'ledger_history_type')
    return ledger


def validate_live_authority(scope, contract_sha, source_hashes, request, request_bytes,
                            activation, activation_bytes, acceptance, acceptance_bytes,
                            manifest, manifest_bytes, gate, ledger, job_identity, now):
    """Recompute the whole authority chain from the bytes. A boolean in a document is never
    trusted and a caller supplied digest is never trusted either."""
    request_file_sha = digest(request_bytes)
    activation_sha = digest(activation_bytes)
    acceptance_sha = digest(acceptance_bytes)
    manifest_sha = digest(manifest_bytes)
    validate_stage_ledger(ledger, scope)
    require(ledger.get('networkLeaseOpen') is True, 'network_lease_closed')
    require(isinstance(activation, dict), 'activation_type')
    require(activation.get('stageId') == scope, 'activation_stage')
    require(activation.get('contractSha256') == contract_sha, 'activation_contract')
    require(activation.get('sourceHashes') == source_hashes, 'activation_source_hashes')
    require(activation.get('sourceAcceptanceSha256') == acceptance_sha, 'activation_acceptance_sha')
    require(activation.get('requestManifestSha256') == manifest_sha, 'activation_manifest_sha')
    require(isinstance(acceptance, dict), 'acceptance_type')
    require(acceptance.get('accepted') is True, 'engineering_not_accepted')
    require(acceptance.get('deterministicAccepted') is True, 'engineering_not_deterministic')
    require(acceptance.get('sourceHashes') == source_hashes, 'acceptance_source_hashes')
    require(isinstance(manifest, dict) and isinstance(manifest.get('requests'), list),
            'manifest_type')
    rows = [row for row in manifest['requests'] if row.get('id') == request.get('id')]
    require(len(rows) == 1, 'request_manifest_row')
    require(rows[0].get('sha256') == request_file_sha, 'request_manifest_row_hash')
    require(isinstance(gate, dict), 'gate_type')
    require(gate.get('authorized') is True, 'gate_not_authorized')
    require(gate.get('stageId') == scope, 'gate_stage')
    require(gate.get('requestId') == request.get('id'), 'gate_request_id')
    require(gate.get('requestFileSha256') == request_file_sha, 'gate_request_file')
    require(gate.get('activationSha256') == activation_sha, 'gate_activation_file')
    require(gate.get('engineeringAcceptanceSha256') == acceptance_sha, 'gate_acceptance_file')
    require(gate.get('sourceHashes') == source_hashes, 'gate_source_hashes')
    require(gate.get('attempt') == request.get('attempt'), 'gate_attempt')
    require(gate.get('jobNativeIdentity') == job_identity, 'gate_job_identity')
    expiry = gate.get('expiresAtEpoch')
    require(type(expiry) in (int, float) and math.isfinite(float(expiry)), 'gate_expiry_type')
    require(float(expiry) > float(now), 'gate_expired')
    return True


def validate_consumption_set(entries, settled):
    """Identity and hash validation of the whole consumed/settled set. Any unsettled consumption
    blocks every new request under this stage."""
    for entry in entries:
        require(isinstance(entry, dict), 'consumption_type')
        debit = entry.get('debitUnits', 1)
        require(type(debit) is int and debit > 0, 'consumption_debit_units')
        require(text_field(entry.get('fileName')), 'consumption_file_name')
        require(text_field(entry.get('jobId')), 'consumption_job_id')
        require(isinstance(entry.get('request'), dict), 'consumption_request')
        require(text_field(entry['request'].get('id')), 'consumption_request_id')
        require(type(entry['request'].get('attempt')) is int, 'consumption_request_attempt')
        require(text_field(entry['request'].get('url')), 'consumption_request_url')
        require(text_field(entry.get('consumptionSha256')), 'consumption_hash_missing')
        settlement = settled.get(entry['fileName'])
        require(settlement is not None, 'unsettled_consumption_blocks_stage')
        require(isinstance(settlement, dict), 'settlement_type')
        require(settlement.get('consumptionSha256') == entry['consumptionSha256'],
                'settlement_consumption_hash_mismatch')
        require(settlement.get('state') in ('RAW_CAPTURED_UNQUALIFIED', 'FAILED'),
                'settlement_state_invalid')
    return True


def plan_consumption(entries, settled, ledger, request, job_identity, used_bytes,
                     reserve, job_id, mode):
    """Decide the single permitted consumption for this request. Every refusal happens
    before DNS; a consumed attempt is never refunded."""
    validate_consumption_set(entries, settled)
    same = [entry for entry in entries
            if entry['request']['id'] == request['id']
            and entry['request']['attempt'] == request['attempt']]
    require(not same, 'duplicate_request_attempt')
    if request['attempt'] == 2:
        first = [entry for entry in entries
                 if entry['request']['id'] == request['id']
                 and entry['request']['attempt'] == 1]
        require(len(first) == 1, 'attempt2_without_attempt1')
        require(first[0]['fileName'] in settled, 'attempt2_before_settlement')
        require(settled[first[0]['fileName']].get('retryAllowed') is True, 'attempt1_not_retryable')
    history = ledger.get('priorRequestHistory')
    require(history is not None, 'unknown_request_history')
    url_count = sum(1 for entry in entries if entry['request']['url'] == request['url'])
    url_count += sum(1 for row in history if row.get('url') == request['url'])
    require(url_count < 2, 'url_retry_limit')
    require(sum(entry.get('debitUnits', 1) for entry in entries) + 1
            <= min(CONTRACT_MAX_ATTEMPTS, int(ledger['maxAttempts'])),
            'attempt_budget_exhausted')
    total = min(CONTRACT_MAX_BODY_BYTES_TOTAL, int(ledger['maxBodyBytesTotal']))
    require(used_bytes + reserve <= total, 'body_budget_exhausted')
    name = '%04d.json' % (len(entries) + 1)
    consumption = {
        'request': request, 'jobId': job_id, 'fileName': name,
        'nativeIdentity': job_identity, 'allocatedBefore': used_bytes, 'reservation': reserve,
        'at': time.time(), 'mode': mode, 'retryAllowed': False,
    }
    return name, consumption


def check_stage_budget(engineering_used, stage_used, reserve, engineering_reserve=None):
    """The contract ceilings. The engineering budget and the whole stage budget are both
    enforced and both include the historical usage that was already spent."""
    require(is_finite_number(engineering_used) and is_finite_number(stage_used)
            and is_finite_number(reserve), 'budget_not_numeric')
    engineering_reserve = reserve if engineering_reserve is None else engineering_reserve
    require(is_finite_number(engineering_reserve) and engineering_reserve >= 0,
            'engineering_reserve_invalid')
    require(engineering_used + engineering_reserve <= CONTRACT_ENGINEERING_BYTES,
            'engineering_byte_budget_exhausted')
    require(stage_used + reserve <= CONTRACT_MAX_BODY_BYTES_TOTAL,
            'stage_byte_budget_exhausted')
    return True


def measure_tree(root):
    """Exact byte usage of one tree. Symlinks are never followed."""
    total = 0
    root = Path(root)
    if not root.exists():
        return 0
    for base, _dirs, files in os.walk(root, followlinks=False):
        for name in files:
            path = Path(base)/name
            if path.is_symlink():
                continue
            try:
                total += path.stat().st_size
            except OSError:
                continue
    return total


@contextlib.contextmanager
def deadline(seconds):
    def stop(_signum, _frame):
        raise TimeoutError('attempt_deadline')
    require(signal.getitimer(signal.ITIMER_REAL) == (0.0, 0.0), 'nested_deadline')
    previous = signal.signal(signal.SIGALRM, stop)
    signal.setitimer(signal.ITIMER_REAL, seconds)
    try:
        yield
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, previous)


def build_wire(split):
    """The exact request line. Fixed GET, fixed Host, identity encoding, no query, no redirect."""
    return ('GET ' + split.path + ' HTTP/1.1\r\nHost: ' + split.hostname
            + '\r\nAccept: text/html,application/xhtml+xml,application/pdf\r\n'
            + 'Accept-Encoding: identity\r\n'
            + 'User-Agent: fams-policy-feasibility/1\r\nConnection: close\r\n\r\n')


class FixedTLS:
    """One logical attempt: public DNS, one public address, verified TLS, fixed GET, no redirect.
    The audit is kept whatever happens, so a failure is as auditable as a success."""

    def __init__(self, resolver=socket.getaddrinfo, make_socket=socket.socket, context=None):
        self.resolver = resolver
        self.make_socket = make_socket
        self.context = context or ssl.create_default_context()
        self.audit = []
        require(self.context.check_hostname and self.context.verify_mode == ssl.CERT_REQUIRED,
                'tls_verification_required')

    def stream(self, request):
        split = urlsplit(request['url'])
        raw = secure = response = None
        began = time.monotonic()
        log = {'host': split.hostname, 'port': 443, 'stage': 'before_dns', 'dns': 0, 'tcp': 0,
               'network': True, 'connections': 0, 'retries': 0}
        self.audit.append(log)
        try:
            with deadline(ATTEMPT_DEADLINE_SECONDS):
                log.update(stage='dns', dns=1)
                addresses = self.resolver(split.hostname, 443, type=socket.SOCK_STREAM)
                require(bool(addresses), 'empty_dns')
                log['resolvedAddresses'] = [entry[4][0] for entry in addresses]
                for family, kind, proto, _canonical, addr in addresses:
                    require(family in (socket.AF_INET, socket.AF_INET6) and addr[1] == 443,
                            'dns_family_port')
                    public_address(addr[0])
                family, kind, proto, _canonical, addr = addresses[0]
                log.update(stage='tcp', tcp=1, address=addr[0])
                log['connections'] = 1
                raw = self.make_socket(family, kind, proto)
                raw.settimeout(ATTEMPT_DEADLINE_SECONDS)
                raw.connect(addr)
                log['stage'] = 'tls'
                secure = self.context.wrap_socket(raw, server_hostname=split.hostname)
                log.update(stage='headers', tls=secure.version())
                wire = build_wire(split)
                secure.sendall(wire.encode('ascii'))
                response = http.client.HTTPResponse(secure)
                response.begin()
                headers = {}
                for key, value in response.getheaders():
                    key = key.lower()
                    require(key not in headers or key not in ('content-length', 'content-encoding'),
                            'ambiguous_headers')
                    headers[key] = value
                log.update(stage='body', httpStatus=response.status)
            log['elapsedSeconds'] = round(time.monotonic() - began, 3)

            def chunks():
                try:
                    left = ATTEMPT_DEADLINE_SECONDS - (time.monotonic() - began)
                    require(left > 0, 'attempt_deadline')
                    with deadline(left):
                        while True:
                            part = response.read(65536)
                            if not part:
                                break
                            yield part
                    log['stage'] = 'body_complete'
                finally:
                    for handle in (response, secure, raw):
                        if handle is not None:
                            handle.close()

            return response.status, headers, chunks(), self.audit
        except Exception as error:
            log['error'] = type(error).__name__ + ':' + str(error)
            log['elapsedSeconds'] = round(time.monotonic() - began, 3)
            for handle in (response, secure, raw):
                if handle is not None:
                    handle.close()
            raise


def fixture_transport(request, work):
    """Offline replay of a synthetic opaque body: real file bytes, real hash, real streaming."""
    profile = request.get('fixtureProfile', 'ok')
    require(profile in ('ok', 'oversize', 'compressed', 'content_length_mismatch', 'http_error',
                        'redirect', 'streamerror'), 'fixture_profile')
    original = Path('/repo') / 'fixture-control' / 'originals' / (request['id'] + '.raw')
    require(original.is_file() and not original.is_symlink(), 'fixture_original_missing')
    payload = original.read_bytes()
    require(digest(payload) == request['fixtureOriginal']['sha256'], 'fixture_original_identity')
    require(len(payload) == request['fixtureOriginal']['bytes'], 'fixture_original_length')
    headers = {'content-length': str(len(payload)), 'content-type': 'text/html; charset=utf-8',
               'content-encoding': 'identity'}
    status = 200
    if profile == 'compressed':
        headers['content-encoding'] = 'gzip'
    elif profile == 'content_length_mismatch':
        headers['content-length'] = str(len(payload) + 17)
    elif profile == 'http_error':
        status = 404
    elif profile == 'redirect':
        status = 302
        headers['location'] = 'https://www.gov.cn/fixture/redirect-target'
    body = payload
    audit = {'host': 'www.gov.cn', 'port': 443, 'stage': 'fixture', 'dns': 0, 'tcp': 0,
             'network': False, 'connections': 0, 'retries': 0, 'fixtureProfile': profile,
             'resolvedAddresses': [], 'address': None, 'tls': None}

    def chunks():
        if profile == 'streamerror':
            yield body[:1024]
            raise OSError('midstream_failure')
        for offset in range(0, len(body), 65536):
            yield body[offset:offset + 65536]
        if profile == 'oversize':
            yield b'X' * 4096

    return status, headers, chunks(), audit


def namespace_checks(work):
    """Real assertions taken inside the isolated namespace; never mocked."""
    checks = {
        'productionPrismaNotVisible': not Path('/repo/backend/prisma').exists(),
        'hostPathNotMounted': not Path('/mnt/c').exists(),
        'noCredentialEnvironment': not any(
            'TOKEN' in key.upper() or 'SECRET' in key.upper() or 'PASSWORD' in key.upper()
            or key.lower().endswith('proxy') for key in os.environ),
        'capabilitiesDropped': cap_effective() == '0000000000000000',
        'sourceSnapshotReadOnly': True,
        'offlineSocketBlocked': False,
        'businessSourceNotMounted': not Path('/repo/backend/src').exists(),
        'snapshotNotAliasedInWork': not Path('/work/snapshot').exists(),
        'controlInputsNotAliasedInWork': not Path('/work/fixture-control/originals').exists()
        and not Path('/work/fixture-control/evidence').exists(),
        'outputAreaWritable': False,
    }
    try:
        with (Path('/repo') / SOURCES[0]).open('ab'):
            pass
        checks['sourceSnapshotReadOnly'] = False
    except OSError:
        pass
    try:
        probe = Path('/work')/'.namespace-write-probe'
        probe.write_bytes(b'probe')
        probe.unlink()
        checks['outputAreaWritable'] = True
    except OSError:
        pass
    try:
        socket.create_connection(('1.1.1.1', 443), timeout=1)
    except OSError:
        checks['offlineSocketBlocked'] = True
    return checks


def persist_body(chunks, work, limit, state):
    """Stream to disk once; never duplicate the response into the envelope. The byte count and
    the running hash always describe what is actually on disk, even when the stream breaks."""
    hasher = hashlib.sha256()
    state.update({'bytes': 0, 'sha256': digest(b''), 'truncated': False, 'prefixBytes': 0})
    with (work / 'response.raw').open('xb') as output:
        for chunk in chunks:
            require(isinstance(chunk, bytes), 'nonbyte_body')
            room = max(0, limit - state['bytes'])
            part = chunk[:room]
            if part:
                output.write(part)
                hasher.update(part)
                state['bytes'] += len(part)
                state['sha256'] = hasher.hexdigest()
                state['prefixBytes'] = state['bytes']
            if len(part) != len(chunk):
                state['truncated'] = True
                break
        output.flush()
        os.fsync(output.fileno())
    state['sha256'] = hasher.hexdigest()
    return state


def capture_one(receipt, work, transport):
    request = receipt['request']
    once(work / 'attempt.json', {'request': request, 'mode': receipt['mode'],
                                  'state': 'consumed_before_dns'})
    result = {
        'scopeId': SCOPE,
        'mode': receipt['mode'],
        'synthetic': receipt['mode'] == 'fixture',
        'request': request,
        'jobId': receipt.get('jobId'),
        'state': 'CONSUMED',
        'bytes': 0,
        'sha256': digest(b''),
        'rawFile': 'response.raw',
        'retrievedAt': time.time(),
        'httpStatus': None,
        'economicReady': False,
        'economicAdmission': False,
    }
    chunks = None
    # Keep the bound transport's actual audit list even if DNS/TLS fails before a response.
    audit = getattr(getattr(transport, '__self__', None), 'audit', [])
    state = {'bytes': 0, 'sha256': digest(b''), 'truncated': False, 'prefixBytes': 0}
    began = time.monotonic()
    try:
        status, headers, chunks, audit = transport(request)
        result['httpStatus'] = status
        result['headers'] = {key: value for key, value in headers.items()
                             if key in ('content-length', 'content-encoding', 'content-type', 'transfer-encoding', 'location')}
        # The body is read and persisted first so that an error response keeps a bounded prefix.
        state = persist_body(chunks, work, request['maxBodyBytes'], state)
        result['bytes'] = state['bytes']
        result['sha256'] = state['sha256']
        result['prefixBytes'] = state['prefixBytes']
        result['truncated'] = state['truncated']
        require(not state['truncated'], 'body_limit_exceeded')
        require(status == 200, 'HTTP_' + str(status))
        require(not headers.get('location'), 'redirect_forbidden')
        require(headers.get('content-encoding', 'identity').lower() in ('identity', ''),
                'compressed_body')
        # HTTPResponse already decodes transfer framing; chunked is not content compression.
        if 'content-length' in headers:
            length = headers['content-length']
            require(length.isascii() and length.isdecimal() and int(length) == state['bytes'],
                    'content_length_mismatch')
        result['state'] = 'RAW_CAPTURED_UNQUALIFIED'
    except Exception as error:
        result.update(state='FAILED', error=type(error).__name__ + ':' + str(error))
        result['bytes'] = state['bytes']
        result['sha256'] = state['sha256']
        result['prefixBytes'] = state['prefixBytes']
        result['truncated'] = state['truncated']
    finally:
        if chunks is not None and hasattr(chunks, 'close'):
            chunks.close()
        result['elapsedSeconds'] = round(time.monotonic() - began, 3)
        once(work / 'capture.json', result)
        once(work / 'transport-audit.json', {'audit': audit, 'mode': receipt['mode'],
                                             'requestId': request['id'],
                                             'attempt': request['attempt']})
    return result


def main():
    work = Path('/work')
    repo = Path('/repo')
    receipt = read_json(repo / 'receipt.json')
    require(receipt.get('scopeId') == SCOPE, 'scope')
    mode = receipt.get('mode')
    require(mode in ('fixture', 'live'), 'mode')
    require(os.environ.get('FAMS_RESEARCH_SANDBOX') == 'policy-feasibility-' + mode + '-v1',
            'isolated_entry_required')
    hashes = {}
    for relative in SOURCES:
        path = repo / relative
        require(path.is_file() and not path.is_symlink(), 'source_missing')
        hashes[relative] = digest(path.read_bytes())
    require(hashes == receipt['sourceHashes'], 'source_hash_mismatch')
    contract = repo / CONTRACT_REL
    require(contract.is_file() and digest(contract.read_bytes()) == CONTRACT_SHA, 'contract_identity')
    require(receipt['contractSha256'] == CONTRACT_SHA, 'receipt_contract_mismatch')
    request = receipt['request']
    validate_request(request, mode)
    request_file = repo / 'request.json'
    require(request_file.is_file(), 'request_snapshot_missing')
    require(digest(request_file.read_bytes()) == receipt['requestFileSha256'],
            'request_file_binding')
    require(all(read_json(request_file).get(field) == request.get(field) for field in REQUEST_FIELDS),
            'request_content_binding')
    if mode == 'fixture':
        checks = namespace_checks(work)
        once(work / 'namespace-checks.json', checks)
        require(all(checks.values()), 'namespace_fixture_failed')
        transport = lambda request_spec: fixture_transport(request_spec, work)
    else:
        transport = FixedTLS().stream
    result = capture_one(receipt, work, transport)
    print(json.dumps({'state': result['state'], 'bytes': result['bytes'], 'sha256': result['sha256'],
                      'mode': mode, 'synthetic': result['synthetic']}, ensure_ascii=False), flush=True)
    return 0 if result['state'] == 'RAW_CAPTURED_UNQUALIFIED' else 1


if __name__ == '__main__':
    raise SystemExit(main())
