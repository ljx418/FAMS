"""Fixed capture controller; transport injected. No public network implementation.

Only a separately reviewed relay may implement transport. This module provides
persistent one-shot request accounting and raw-byte preservation.
"""
import hashlib
import ipaddress
import json
import os
import time
from pathlib import Path
from urllib.parse import urlencode
from chart_source import unique_object

HOST = 'query2.finance.yahoo.com'
PARAMS = {'period1': 1388534400, 'period2': 1451606400, 'interval': '1d',
          'events': 'div,splits', 'includeAdjustedClose': 'true'}
LIMIT = 4 * 1024 * 1024


def fixed_requests():
    return [{'id': 'ALT-' + s + '-2014-2015', 'method': 'GET', 'host': HOST, 'port': 443,
             'path': '/v8/finance/chart/' + s, 'params': PARAMS.copy(),
             'url': 'https://' + HOST + '/v8/finance/chart/' + s + '?' + urlencode(PARAMS)}
            for s in ('QQQ', 'SPY')]


def public_address(address):
    ip = ipaddress.ip_address(address)
    if not ip.is_global:
        raise ValueError('nonpublic target address')
    return str(ip)


def write_once(path, payload):
    with path.open('xb') as f:
        f.write(payload)
        f.flush()
        os.fsync(f.fileno())


def capture_fixture(root, requests, transport, clock=time.monotonic, synthetic=True):
    """Exercise exact relay protocol offline. This is NOT a live authorization gate."""
    if requests != fixed_requests():
        raise ValueError('request set differs')
    root = Path(root)
    if not root.resolve().is_relative_to('/work'):
        raise ValueError('native sandbox output only')
    root.mkdir(exist_ok=False)
    started = clock()
    total = 0
    ledger = []
    state = {'status': 'running', 'synthetic': synthetic, 'requests': ledger}
    try:
        for index, request in enumerate(requests):
            if clock() - started >= 180:
                raise TimeoutError('scope deadline')
            # Durable consumption before dispatch: a transport failure is not refunded.
            write_once(root / (str(index) + '.consumed.json'), json.dumps(request).encode())
            entry = {'id': request['id'], 'state': 'consumed', 'bytes': 0}
            journal = root / (str(index) + '.progress.jsonl')
            def persist_progress():
                with journal.open('ab') as progress:
                    progress.write((json.dumps(entry, sort_keys=True) + '\n').encode())
                    progress.flush()
                    os.fsync(progress.fileno())
            persist_progress()
            ledger.append(entry)
            begin = clock()
            status, headers, chunks = transport(request)
            entry['status'] = status
            # Header allowlist: never persist Set-Cookie or authorization.
            entry['headers'] = {k.lower(): v for k, v in headers.items()
                                if k.lower() in ('content-type', 'content-length', 'content-encoding')}
            digest = hashlib.sha256()
            path = root / (str(index) + '.raw')
            try:
                with path.open('xb') as output:
                    try:
                        for chunk in chunks:
                            if clock() - begin >= 30 or clock() - started >= 180:
                                raise TimeoutError('request deadline')
                            if not isinstance(chunk, bytes):
                                raise ValueError('nonbyte response')
                            allowed = min(LIMIT - entry['bytes'], 2 * LIMIT - total)
                            retained = chunk[:allowed]
                            output.write(retained)
                            digest.update(retained)
                            entry['bytes'] += len(retained)
                            total += len(retained)
                            output.flush()
                            os.fsync(output.fileno())
                            entry['sha256'] = digest.hexdigest()
                            persist_progress()
                            if len(chunk) > allowed:
                                raise ValueError('response budget exceeded')
                    finally:
                        output.flush()
                        os.fsync(output.fileno())
            finally:
                entry['sha256'] = digest.hexdigest()
                close = getattr(chunks, 'close', None)
                if close: close()
            if clock() - begin >= 30:
                raise TimeoutError('request deadline')
            if status != 200:
                raise ValueError('HTTP_' + str(status))
            if entry['headers'].get('content-encoding', 'identity').lower() not in ('identity', ''):
                raise ValueError('compressed response not supported')
            # Only synthetic fixture checks parse here. Live relay never parses body.
            if synthetic:
                json.loads(path.read_bytes(), object_pairs_hook=unique_object,
                           parse_constant=lambda value: (_ for _ in ()).throw(ValueError(value)))
            entry['state'] = 'raw_bytes_captured_unqualified'
        state['status'] = 'fixture_captured'
    except Exception as exc:
        state['status'] = 'stopped'
        state['error'] = type(exc).__name__ + ': ' + str(exc)
        raise
    finally:
        state['total_bytes'] = total
        write_once(root / 'capture.json', json.dumps(state, sort_keys=True).encode())
