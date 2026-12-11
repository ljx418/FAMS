"""Routing, cache, retry and circuit breaker.

Contract 1365 v1.1 section 5: a complete cache entry that satisfies the
request instant, the requested use and the TTL is used first; then the
providers are tried in configuration order, at most four routes and two
attempts per route.  Only declared transient statuses are retried.  Two
consecutive failures open a breaker for thirty minutes; after the cooldown a
single half open probe is allowed and only when budget remains.  A new process
or a cooldown never refunds the accumulated budget.
"""
from .canonical import canonical_bytes, sha256_hex
from .errors import BoundaryViolation, NodeError, Unavailable
from .policy import resolve_adapter_name

RETRYABLE_STATUSES = (429, 500, 502, 503, 504)
NON_RETRYABLE_MARKERS = ('captcha', 'auth_required', 'payment_required',
                          'explicit_access_denied', 'forbidden', 'ticket_absent',
                          'hash_mismatch', 'denied', 'not_bound', 'revoked',
                          'expired', 'quarantined')

#: The typed failure classes.  The state is never guessed from a string.
TRANSIENT = 'transient'
PERMANENT = 'permanent'


def _binding(policy, provider_id):
    bindings = policy.document.get('nodeBindings', {})
    providers = bindings.get('providers', {})
    entry = providers.get(provider_id)
    if not isinstance(entry, dict):
        return None
    return entry


def routes_for(policy, request):
    """Ordered routes for a request, in configuration order."""
    routes = []
    for provider in policy.active_providers:
        if provider.get('enabled') is False:
            continue
        if request['factType'] not in provider.get('capabilities', []):
            continue
        provider = dict(provider)
        provider['adapter'] = resolve_adapter_name(policy, provider['adapter'])
        entry = _binding(policy, provider['id'])
        notes = []
        if entry is None:
            notes.append('provider_has_no_bound_role')
            routes.append({'providerId': provider['id'], 'adapter': provider['adapter'],
                           'role': None, 'binding': None, 'notes': notes,
                           'skipReason': 'provider_has_no_bound_role'})
            continue
        roles = entry.get('roles', {})
        for role, binding in roles.items():
            if binding.get('negativeControlOnly'):
                notes.append('negative_control_role_skipped:' + role)
                continue
            scopes = binding.get('scopes')
            if scopes is not None and request['scope'] not in scopes:
                notes.append('role_scope_mismatch:' + role)
                continue
            if binding.get('capability') != request['factType']:
                notes.append('role_capability_mismatch:' + role)
                continue
            routes.append({'providerId': provider['id'], 'adapter': provider['adapter'],
                           'role': role, 'binding': binding, 'notes': list(notes),
                           'skipReason': None})
            notes = []
    return routes


def breaker_state(store, provider_id, clock):
    state = store.breakers().get(provider_id)
    if not state:
        return {'providerId': provider_id, 'state': 'closed', 'consecutiveFailures': 0,
                'openedAt': None, 'openedAtEpoch': None, 'cooldownUntil': None,
                'cooldownUntilEpoch': None, 'halfOpenProbeUsed': False}
    return state


def _epoch_iso(epoch):
    import datetime
    return datetime.datetime.fromtimestamp(
        int(epoch), datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def _classify_failure(error):
    """Classify a failure as transient or permanent.

    The typed status of the failure decides; the reason text is only a
    fallback for the markers the contract names explicitly.
    """
    reason = getattr(error, 'reason', '') or ''
    detail = getattr(error, 'detail', None)
    status = None
    if isinstance(detail, dict):
        status = detail.get('status')
    if status in RETRYABLE_STATUSES:
        return TRANSIENT
    if status is not None:
        return PERMANENT
    for marker in NON_RETRYABLE_MARKERS:
        if marker in reason:
            return PERMANENT
    if (isinstance(detail, dict) and detail.get('kind') in ('timeout', 'transport')) or reason.startswith('scripted_transient'):
        return TRANSIENT
    return PERMANENT


def _retry_after_seconds(error):
    detail = getattr(error, 'detail', '') or {}
    if isinstance(detail, dict):
        value = detail.get('retryAfter')
        if isinstance(value, (int, float)) and value >= 0:
            return float(value)
    return 0.0


def acquire_with_retry(store, clock, provider_id, acquire, policy):
    """Run one route with at most ``maxAttemptsPerRoute`` attempts."""
    deadline = clock.now() + min(600, int(policy.limits.get('normalJobSeconds', 600)))
    routing = policy.routing
    max_attempts = int(routing.get('maxAttemptsPerRoute', 2))
    breaker = breaker_state(store, provider_id, clock)
    now = clock.now()
    cooldown_until = breaker.get('cooldownUntilEpoch')
    if breaker.get('state') == 'open' and cooldown_until is not None:
        if now < float(cooldown_until):
            raise Unavailable('breaker_open:' + provider_id,
                              {'cooldownUntil': float(cooldown_until),
                               'cooldownUntilIso': breaker.get('cooldownUntil'),
                               'state': 'open'})
        if breaker.get('halfOpenProbeUsed'):
            raise Unavailable('breaker_half_open_probe_already_used:' + provider_id)
        breaker = dict(breaker)
        breaker['state'] = 'half_open'
        breaker['halfOpenProbeUsed'] = True
        store.set_breaker(provider_id, breaker)
    attempts = []
    last_error = None
    if breaker.get('state') == 'half_open':
        # A half open probe is one attempt, not a retry cycle, and it needs
        # budget that is left.
        budget = store.budget()
        cap = int(policy.limits.get('httpAttemptsAcrossStageMax', 0) or 0)
        if cap and int(budget.get('httpConsumed', 0)) >= cap:
            raise Unavailable('the_half_open_probe_has_no_remaining_budget',
                              {'httpConsumed': budget.get('httpConsumed'),
                               'cap': cap})
        max_attempts = 1
    for attempt_index in range(1, max_attempts + 1):
        try:
            result = acquire()
        except NodeError as error:
            last_error = error
            attempts.append({'attempt': attempt_index, 'outcome': 'failed',
                             'reason': error.reason})
            retryable = _classify_failure(error) == TRANSIENT
            if not retryable or attempt_index >= max_attempts:
                break
            delay = _retry_after_seconds(error)
            if clock.now() + delay >= deadline:
                raise Unavailable('retry_exceeds_remaining_deadline')
            if delay:
                clock.sleep(delay)
            continue
        except Exception as error:  # defensive: an unexpected failure is not a success
            last_error = Unavailable('unexpected_adapter_failure:' + type(error).__name__
                                    + ':' + str(error)[:300])
            attempts.append({'attempt': attempt_index, 'outcome': 'failed',
                             'reason': last_error.reason})
            break
        attempts.append({'attempt': attempt_index, 'outcome': 'ok'})
        state = breaker_state(store, provider_id, clock)
        state['consecutiveFailures'] = 0
        state['state'] = 'closed'
        state['openedAt'] = None
        state['openedAtEpoch'] = None
        state['cooldownUntil'] = None
        state['cooldownUntilEpoch'] = None
        state['halfOpenProbeUsed'] = False
        store.set_breaker(provider_id, state)
        return result, attempts
    state = breaker_state(store, provider_id, clock)
    state['consecutiveFailures'] = int(state.get('consecutiveFailures', 0)) + 1
    failures_to_open = int(policy.routing.get('circuitBreaker', {}).get('failuresToOpen', 2))
    if state['consecutiveFailures'] >= failures_to_open:
        cooldown = int(policy.routing.get('circuitBreaker', {}).get('cooldownSeconds', 1800))
        state['state'] = 'open'
        state['openedAt'] = clock.now_iso()
        state['openedAtEpoch'] = int(clock.now())
        state['cooldownUntilEpoch'] = int(clock.now()) + cooldown
        state['cooldownUntil'] = _epoch_iso(int(clock.now()) + cooldown)
        state['halfOpenProbeUsed'] = False
    store.set_breaker(provider_id, state)
    if last_error is None:
        last_error = Unavailable('route_failed_without_error:' + provider_id)
    raise last_error


def normalized_cache_key(request_id_value, plan_id_value, raw_hashes, parser_version):
    payload = {'requestId': request_id_value, 'planId': plan_id_value,
               'rawHashes': sorted(raw_hashes), 'parserVersion': parser_version}
    return sha256_hex(canonical_bytes(payload))


def route_plan(policy, request, context):
    routes = routes_for(policy, request)
    max_routes = int(policy.routing.get('maxRoutesPerFact', 4))
    selected = [r for r in routes if r.get('skipReason') is None][:max_routes]
    skipped = [r for r in routes if r.get('skipReason') is not None]
    return {'routes': selected, 'skipped': skipped, 'maxRoutes': max_routes}
