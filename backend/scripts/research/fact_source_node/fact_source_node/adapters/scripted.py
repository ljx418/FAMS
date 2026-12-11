"""Socket free transport for the tests.

R1 correction M5: the acceptance matrix drives the *real* HTTP adapter with
this transport, so the adapter code that would run in production is the code
that is exercised.  The transport never opens a socket, it applies exactly the
same source policy guard as the real transport and every count it produces is
synthetic: it never touches the real HTTP budget.
"""
from ..errors import BoundaryViolation, Unavailable
from .base import Adapter, SourceResult
from .http_document import MAX_REDIRECTS, REDIRECT_STATUSES, HttpResponse, check_url

SYNTHETIC = 'synthetic'


class ScriptedTransport:
    """Serves prepared responses; every count is marked synthetic."""

    name = 'scripted'
    synthetic = True

    def __init__(self, script=None, resolver=None):
        self.script = script or []
        # The socket free transport never asks a resolver for a name.
        self.resolver = resolver or (lambda host: ['8.8.8.8'])
        self.requests = []
        self._cursor = {}

    def fetch(self, url, provider, policy, on_send=None):
        current = url
        redirects = []
        for _ in range(MAX_REDIRECTS + 1):
            check_url(current, provider, policy, self.resolver)
            # every url has its own sequence, so a retry sees the next
            # prepared response instead of the first one again
            candidates = [candidate for candidate in self.script
                          if candidate.get('url') == current]
            if not candidates:
                raise Unavailable('scripted_response_missing')
            index = min(self._cursor.get(current, 0), len(candidates) - 1)
            self._cursor[current] = index + 1
            entry = candidates[index]
            if on_send is not None:
                on_send({'hop': len(redirects), 'url': current, 'status': None})
            self.requests.append({'url': current, 'synthetic': True})
            status = int(entry.get('status', 200))
            body = entry.get('body', b'')
            if isinstance(body, str):
                body = body.encode('utf-8')
            headers = entry.get('headers', {})
            if status in REDIRECT_STATUSES:
                location = headers.get('Location')
                if not location:
                    raise Unavailable('redirect_without_location')
                redirects.append({'from': current, 'to': location, 'status': status})
                from urllib.parse import urljoin
                current = urljoin(current, location)
                continue
            return HttpResponse(status, headers, body, current, redirects,
                                connected_address=entry.get('connectedAddress', '8.8.8.8'),
                                resolved_addresses=entry.get('resolvedAddresses', ['8.8.8.8']),
                                tls_version=entry.get('tlsVersion', 'TLSv1.3'))
        raise BoundaryViolation('too_many_redirects')


class ScriptedTransportAdapter(Adapter):
    name = 'scripted_transport_for_tests_only'

    def capabilities(self):
        return ['document']

    def acquire(self, provider, role, binding):
        context = self.context
        url = binding.get('url')
        if not url:
            raise BoundaryViolation('scripted_url_missing')
        response = context.transport.fetch(url, provider, context.policy)
        body = response.body
        status = int(response.status)
        if not (200 <= status < 300):
            # the typed status decides whether the router may retry
            context.store.append_attempt({
                'kind': 'scripted_http_failed', 'role': role,
                'providerId': provider['id'], 'adapter': self.name,
                'planned': True, 'consumed': True, 'received': len(body),
                'validated': False, 'settled': True, 'failed': True,
                'outcome': 'failed', 'url': url, 'statusCode': status,
                'observedAt': context.clock.now_iso(),
                'counters': {'http': SYNTHETIC, 'sdk': 0, 'synthetic': True},
            })
            raise Unavailable('scripted_status_is_not_successful',
                              {'status': status, 'bytes': len(body)})
        if not body.strip():
            raise Unavailable('scripted_body_is_empty', {'status': status})
        complete = True
        record = context.store.put_raw(body, complete=complete, meta={
            'role': role, 'providerId': provider['id'], 'adapter': self.name,
            'evidenceKind': provider.get('evidenceKind'), 'url': url,
            'statusCode': status, 'bytes': len(body),
            'retrievedAt': context.clock.now_iso(), 'complete': complete,
            'synthetic': True, 'redirects': response.redirects,
        })
        context.store.append_attempt({
            'kind': 'scripted_http', 'role': role, 'providerId': provider['id'],
            'adapter': self.name, 'planned': True, 'consumed': True,
            'received': len(body), 'validated': True, 'settled': True,
            'url': url, 'sha256': record.get('sha256'), 'bytes': len(body),
            'statusCode': status, 'observedAt': context.clock.now_iso(),
            'counters': {'http': SYNTHETIC, 'sdk': 0, 'synthetic': True},
        })
        from ..parsers import html_doc
        parsed = html_doc.extract_html_document(body)
        return SourceResult(provider['id'], self.name, provider.get('evidenceKind'),
                            role, record, parsed=parsed,
                            counters={'http': SYNTHETIC, 'sdk': 0, 'synthetic': True},
                            notes=['scripted_transport_counts_are_synthetic'],
                            family='unknown', family_verified=False,
                            basis=binding.get('basis'), units=binding.get('units'),
                            calendar=binding.get('calendar'))
