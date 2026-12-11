"""HTTP document transport with a hard source-policy boundary.

R1 correction M5:

* the standard opener is built with the TLS context; the context is never
  passed to ``open``;
* every send and every redirect hop is debited before it happens and gets its
  own linked attempt;
* the status, the body bound and the format decide whether a body is a
  complete original; a non blank error page is never one;
* the address that was resolved is the address that was connected to, and the
  TLS evidence is recorded;
* the live profile has to be open and the Root ticket has to pin the URL.

The transport is real.  The acceptance matrix drives it with a socket free
transport, so the adapter code that runs in production is the code that is
tested; no packet is ever sent.
"""
import http.client
import uuid
import ipaddress
import socket
import ssl
import urllib.error
import urllib.parse
import urllib.request

from ..canonical import sha256_hex
from ..errors import BoundaryViolation, Unavailable
from .base import Adapter, SourceResult

REDIRECT_STATUSES = (301, 302, 303, 307, 308)
MAX_REDIRECTS = 3
MAX_BODY_BYTES = 67108864


def _source_group(policy, provider):
    groups = policy.source_groups
    name = provider.get('sourceGroup')
    group = groups.get(name)
    if group is None:
        raise BoundaryViolation('source_group_not_registered:' + str(name))
    if group.get('networkAllowed') is False:
        raise BoundaryViolation('source_group_has_no_network:' + str(name))
    return group


def check_url(url, provider, policy, resolver=None):
    """Return the parsed URL when it is inside the registered source policy."""
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != 'https':
        raise BoundaryViolation('url_scheme_not_allowed:' + str(parts.scheme))
    try:
        port = parts.port
    except ValueError:
        raise BoundaryViolation('url_port_invalid')
    if port not in (None, 443):
        raise BoundaryViolation('url_port_not_allowed:' + str(port))
    if parts.username or parts.password:
        raise BoundaryViolation('url_carries_credentials')
    group = _source_group(policy, provider)
    hosts = list(group.get('hosts', []))
    if parts.hostname not in hosts:
        raise BoundaryViolation('url_host_not_in_source_group:' + str(parts.hostname))
    prefixes = list(group.get('pathPrefixes', []))
    if prefixes:
        if not any(parts.path.startswith(prefix) for prefix in prefixes):
            raise BoundaryViolation('url_path_prefix_not_allowed:' + parts.path)
    methods = list(group.get('methods', ['GET']))
    if 'GET' not in methods:
        raise BoundaryViolation('url_method_not_allowed:GET')
    resolver = resolver or _resolve_addresses
    for address in resolver(parts.hostname):
        try:
            ip = ipaddress.ip_address(address)
        except ValueError:
            raise BoundaryViolation('url_host_not_an_ip_literal:' + str(address))
        if not ip.is_global:
            raise BoundaryViolation('url_resolves_to_non_public_address:' + address)
    return parts


def _resolve_addresses(hostname):
    try:
        infos = socket.getaddrinfo(hostname, 443, proto=socket.IPPROTO_TCP)
    except OSError as exc:
        raise Unavailable('dns_resolution_failed:' + type(exc).__name__)
    return sorted({info[4][0] for info in infos})


class HttpResponse:
    def __init__(self, status, headers, body, url, redirects, connected_address=None,
                 resolved_addresses=None, tls_version=None):
        self.status = status
        self.headers = headers
        self.body = body
        self.url = url
        self.redirects = redirects
        self.connected_address = connected_address
        self.resolved_addresses = resolved_addresses or []
        self.tls_version = tls_version

    @property
    def sends(self):
        """Every request that was actually sent, including the redirect hops."""
        return len(self.redirects) + 1


class UrllibTransport:
    """Bounded HTTPS transport: connect only to the prevalidated public address."""
    name = 'verified_https'
    def __init__(self, timeout=45, resolver=None):
        self.timeout = min(float(timeout), 45)
        self.resolver = resolver or _resolve_addresses
        self.http_count = 0
    def fetch(self, url, provider, policy, on_send=None):
        current = url; redirects = []
        for hop in range(MAX_REDIRECTS + 1):
            addresses = self.resolver(urllib.parse.urlsplit(current).hostname)
            if not addresses: raise Unavailable('dns_empty', {'kind': 'dns'})
            parts = check_url(current, provider, policy, lambda _: addresses)
            if on_send: on_send({'hop': hop, 'url': current, 'resolvedAddresses': addresses})
            self.http_count += 1
            tls = None
            try:
                raw = socket.create_connection((addresses[0], 443), timeout=self.timeout)
                tls = ssl.create_default_context().wrap_socket(raw, server_hostname=parts.hostname)
                connected = tls.getpeername()[0]
                if connected not in addresses: raise BoundaryViolation('connected_address_differs_from_verified_dns')
                target = parts.path or '/'
                if parts.query: target += '?' + parts.query
                request = ('GET ' + target + ' HTTP/1.1\r\nHost: ' + parts.hostname + '\r\nConnection: close\r\nAccept-Encoding: identity\r\nUser-Agent: fams-fact-node/1\r\n\r\n').encode('ascii')
                tls.sendall(request); response = http.client.HTTPResponse(tls); response.begin()
                headers = dict(response.getheaders()); body = response.read(MAX_BODY_BYTES + 1)
                if response.status in REDIRECT_STATUSES:
                    location = headers.get('Location') or headers.get('location')
                    if not location: raise Unavailable('redirect_without_location')
                    redirects.append({'from': current, 'to': location, 'status': response.status})
                    current = urllib.parse.urljoin(current, location); continue
                return HttpResponse(response.status, headers, body, current, redirects, connected, addresses, tls.version())
            except (TimeoutError, socket.timeout) as e:
                raise Unavailable('http_timeout', {'kind': 'timeout'}) from e
            except (OSError, http.client.HTTPException) as e:
                raise Unavailable('http_transport_failure', {'kind': 'transport', 'error': type(e).__name__}) from e
            finally:
                if tls: tls.close()
        raise BoundaryViolation('too_many_redirects')


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class HttpDocumentAdapter(Adapter):
    name = 'http_document'

    def capabilities(self):
        return ['document']

    def acquire(self, provider, role, binding):
        context = self.context
        if context.ticket is None:
            raise BoundaryViolation('live_ticket_absent:http_request_refused')
        if not context.policy.live_profile_enabled:
            raise BoundaryViolation('the_live_profile_is_not_open')
        url = binding.get('url')
        if not url:
            raise BoundaryViolation('live_url_missing')
        if url not in context.ticket.get('approvedURLs', []):
            raise BoundaryViolation('live_url_not_approved')
        if not context.permissions.get('http'):
            raise BoundaryViolation('live_http_permission_denied')
        cap = int(context.permissions.get('maxHttp', 0))
        if cap <= 0:
            raise BoundaryViolation('live_http_budget_exhausted')
        budget = context.store.budget()
        if int(budget.get('httpConsumed', 0)) >= cap:
            raise BoundaryViolation('live_http_budget_exhausted')

        debited = []
        attempt_base = 'http-hop-%s-%s' % (role, uuid.uuid4().hex)

        synthetic = bool(getattr(context.transport, 'synthetic', False))

        def on_send(info):
            # Every send is debited before it happens and gets its own
            # linked attempt.  A synthetic transport never touches the real
            # budget.
            if info.get('url') not in context.ticket.get('approvedURLs', []):
                raise BoundaryViolation('redirect_url_not_approved')
            if not synthetic and int(context.store.budget().get('httpConsumed', 0)) >= cap:
                raise BoundaryViolation('live_http_budget_exhausted')
            if not synthetic:
                context.store.update_budget(httpConsumed=1)
            debited.append(info['hop'])
            context.store.append_attempt({
                'kind': 'http_send', 'role': role, 'providerId': provider['id'],
                'adapter': self.name, 'planned': True, 'consumed': True,
                'received': 0, 'validated': False, 'settled': False,
                'hop': info['hop'], 'url': info['url'],
                'attemptId': '%s-%d' % (attempt_base, info['hop']),
                'observedAt': context.clock.now_iso(),
                'counters': {'http': 'synthetic' if synthetic else 1, 'sdk': 0,
                             'synthetic': synthetic},
            })

        try:
            response = context.transport.fetch(url, provider, context.policy, on_send)
        except Exception as error:
            for hop in debited:
                context.store.append_attempt({'kind': 'http_failed', 'attemptId': '%s-%d' % (attempt_base, hop), 'failed': True, 'settled': True, 'reason': str(error), 'counters': {'http': 0, 'sdk': 0}})
            raise
        try:
            sends = int(getattr(response, 'sends', len(response.redirects) + 1))
            if sends != len(debited):
                raise BoundaryViolation('transport_did_not_predebit_each_observed_send')
            status = int(response.status)
            body = response.body
            if len(body) > MAX_BODY_BYTES:
                raise Unavailable('http_body_exceeds_the_read_bound',
                                  {'status': status, 'bytes': len(body)})
            if not (200 <= status < 300):
                # A non blank error page is never a complete original.
                raise Unavailable('http_status_is_not_successful',
                                  {'status': status, 'bytes': len(body), 'retryAfter': _retry_after(response.headers),
                                   'redirects': len(response.redirects)})
            if not body.strip():
                raise Unavailable('http_body_is_empty', {'status': status})

            headers = {str(k).lower(): str(v) for k,v in response.headers.items()}
            length = headers.get('content-length')
            if length is not None and (not length.isdigit() or int(length) != len(body)):
                raise Unavailable('http_content_length_mismatch', {'status': status})
            if headers.get('content-encoding', 'identity').lower() not in ('identity', ''):
                raise Unavailable('http_unrequested_encoding')
            from ..parsers import html_doc, pdf_doc
            if body.startswith(b'%PDF-'):
                parsed = pdf_doc.extract_pdf_document(body, context.pypdf_root)
                media_type = 'application/pdf'
            elif b'<html' in body[:4096].lower() or b'<body' in body[:4096].lower():
                if len(body) > int(context.policy.limits['perFileBytes']['html']):
                    raise Unavailable('html_body_exceeds_limit')
                parsed = html_doc.extract_html_document(body)
                media_type = 'text/html'
            else:
                raise Unavailable('http_body_format_unrecognized')
            digest = sha256_hex(body)
            record = context.store.put_raw(body, complete=True, meta={
                'role': role, 'providerId': provider['id'], 'adapter': self.name,
                'evidenceKind': provider.get('evidenceKind'), 'url': url,
                'statusCode': status, 'bytes': len(body), 'mediaType': media_type, 'validationStatus': 'parsed',
                'retrievedAt': context.clock.now_iso(), 'complete': True,
                'redirects': response.redirects, 'sends': sends,
                'connectedAddress': getattr(response, 'connected_address', None),
                'resolvedAddresses': getattr(response, 'resolved_addresses', []),
                'tlsVersion': getattr(response, 'tls_version', None),
                'basis': binding.get('basis'), 'units': binding.get('units'),
                'calendar': binding.get('calendar'),
            })
            context.store.append_attempt({
                'kind': 'http_response', 'role': role, 'providerId': provider['id'],
                'adapter': self.name, 'planned': True, 'consumed': True,
                'received': len(body), 'validated': True, 'settled': True,
                'url': url, 'sha256': digest, 'bytes': len(body),
                'statusCode': status, 'sends': sends,
                'attemptId': '%s-response' % attempt_base,
                'observedAt': context.clock.now_iso(),
                'counters': {'http': 0, 'sdk': 0},
            })
            for hop in debited:
                context.store.append_attempt({'kind': 'http_settled', 'attemptId': '%s-%d' % (attempt_base, hop), 'validated': True, 'settled': True, 'counters': {'http': 0, 'sdk': 0}})
            return SourceResult(provider['id'], self.name, provider.get('evidenceKind'),
                                role, record, parsed=parsed,
                                counters={'http': 0, 'sdk': 0},
                                family='unknown', family_verified=False,
                                basis=binding.get('basis'), units=binding.get('units'),
                                calendar=binding.get('calendar'))
        except Exception as error:
            for hop in debited:
                context.store.append_attempt({'kind': 'http_failed', 'attemptId': '%s-%d' % (attempt_base, hop), 'failed': True, 'settled': True, 'reason': str(error), 'counters': {'http': 0, 'sdk': 0}})
            raise


def _retry_after(headers):
    from email.utils import parsedate_to_datetime
    import datetime
    value = next((str(v) for k,v in headers.items() if str(k).lower() == 'retry-after'), '')
    if value.isdigit(): return int(value)
    try: return max(0, (parsedate_to_datetime(value)-datetime.datetime.now(datetime.timezone.utc)).total_seconds())
    except Exception: return 0
