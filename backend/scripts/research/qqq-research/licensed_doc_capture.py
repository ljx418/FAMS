"""User-authorized licensed-document batches; bodies remain uninterpreted bytes."""
import hashlib
import http.client
import json
import os
import socket
import ssl
import time
from pathlib import Path
from urllib.parse import urlsplit
from licensed_doc_authority import batch_paths, fixed_requests, verify
from source_capture import public_address, write_once
from tls_transport import deadline

LIMIT = 8 * 1024 * 1024


from supplement_doc_capture import DocumentTLS


def capture(root, requests, transport, batch, repo='/repo', clock=time.monotonic):
    if requests != fixed_requests(repo,batch):
        raise ValueError('fixed licensed document request set')
    root = Path(root)
    if not root.resolve().is_relative_to('/work'):
        raise ValueError('output must be /work')
    root.mkdir(exist_ok=False)
    began, total = clock(), 0
    result = {'status': 'running', 'requests': [], 'remoteBodyParsed': False}
    try:
        for i, request in enumerate(requests):
            if clock() - began >= 180:
                raise TimeoutError('scope deadline')
            write_once(root / f'{i}.consumed.json', json.dumps(request, sort_keys=True).encode())
            entry = {'id': request['id'], 'url': request['url'], 'budgetTrack': request['budgetTrack'], 'state': 'consumed', 'bytes': 0,
                     'sha256': hashlib.sha256(b'').hexdigest()}
            result['requests'].append(entry)
            def progress():
                with (root / f'{i}.progress.jsonl').open('ab') as output:
                    output.write((json.dumps(entry, sort_keys=True) + '\n').encode())
                    output.flush()
                    os.fsync(output.fileno())
            progress()
            chunks = None
            hasher, start = hashlib.sha256(), clock()
            try:
                status, headers, chunks = transport(request)
                entry['httpStatus'] = status
                entry['headers'] = {k.lower(): v for k, v in headers.items()
                                    if k.lower() in ('content-type', 'content-length', 'content-encoding', 'location')}
                with (root / f'{i}.raw').open('xb') as output:
                    try:
                        for chunk in chunks:
                            if clock() - start >= 30 or clock() - began >= 180:
                                raise TimeoutError('body deadline')
                            if not isinstance(chunk, bytes):
                                raise ValueError('nonbyte body')
                            allowed = min(request['maxBodyBytes'] - entry['bytes'], sum(r['maxBodyBytes'] for r in requests) - total)
                            part = chunk[:allowed]
                            output.write(part)
                            hasher.update(part)
                            entry['bytes'] += len(part)
                            total += len(part)
                            output.flush()
                            os.fsync(output.fileno())
                            entry['sha256'] = hasher.hexdigest()
                            progress()
                            if len(chunk) > allowed:
                                raise ValueError('response body budget')
                    finally:
                        output.flush()
                        os.fsync(output.fileno())
                if clock() - start >= 30:
                    raise TimeoutError('request deadline')
                if status != 200:
                    raise ValueError('HTTP_' + str(status))
                if entry['headers'].get('content-encoding', 'identity').lower() not in ('identity', ''):
                    raise ValueError('compressed response not supported')
                if 'content-length' in entry['headers']:
                    length = entry['headers']['content-length']
                    if not length.isascii() or not length.isdecimal() or int(length) != entry['bytes']:
                        raise ValueError('response content length mismatch')
                entry['state'] = 'raw_bytes_captured_unqualified'
            except Exception as exc:
                entry.update(state='failed', error=type(exc).__name__ + ': ' + str(exc))
                result['status'] = 'stopped_http429' if entry.get('httpStatus') == 429 else 'stopped'
                break
            finally:
                entry['sha256'] = hasher.hexdigest()
                if chunks is not None:
                    close = getattr(chunks, 'close', None)
                    if close:
                        close()
                progress()
        else:
            result['status'] = 'captured'
    except Exception as exc:
        result.update(status='stopped', error=type(exc).__name__ + ': ' + str(exc))
    finally:
        result['totalBytes'] = total
        write_once(root / 'capture.json', json.dumps(result, sort_keys=True).encode())
    return result


def main():
    import argparse
    parser=argparse.ArgumentParser()
    parser.add_argument('--batch',required=True)
    args=parser.parse_args()
    root=Path('/work');paths=batch_paths(args.batch)
    gate=json.loads((Path('/repo')/paths['GATE']).read_text())
    job_id=gate['jobId']
    receipt=verify('/repo',args.batch,job_id,root)
    if os.environ.get('FAMS_RESEARCH_SANDBOX')!='qqq-licensed-doc-relay-v1':
        raise ValueError('fixed relay boundary missing')
    write_once(root/'.egress-consumed',job_id.encode())
    transport=DocumentTLS(receipt['requests'])
    try:
        result=capture(root/'capture',receipt['requests'],transport,args.batch)
    finally:
        write_once(root/'transport-audit.json',json.dumps(transport.audit,sort_keys=True).encode())
    print(json.dumps({'status':result['status'],'requests':len(result['requests']),'bytes':result['totalBytes']}))
    if result['status']!='captured':raise SystemExit(1)


if __name__=='__main__':main()
