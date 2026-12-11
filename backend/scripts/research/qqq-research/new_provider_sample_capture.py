"""Explicit public demo collector; legacy isolation and transport reused unchanged."""
import argparse
import json
import os
from pathlib import Path
from new_provider_sample_authority import verify, ENTRY_TARGET, PREFIX
from public_capture_accepted import PublicTransport
from tiingo_live_capture import capture
from tiingo_credential_boundary import write_private, close_fd


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--batch', required=True)
    batch = parser.parse_args().batch
    receipt = verify(batch)
    request, mode = receipt['request'], receipt['mode']
    write_private(Path('/work/.egress-consumed'), b'one exact public demo request\n')

    def factory(secret):
        if mode == 'live':
            write_private(Path('/work/attempt.json'), json.dumps({
                'id': request['id'], 'url': request['url'], 'publicDemoOnly': True}).encode())
            return PublicTransport(request)
        class Fixture:
            def __call__(self, actual):
                if actual != request:
                    raise ValueError('fixture scope')
                return 200, {'content-length': '2'}, iter([b'[]'])
            def close(self):
                pass
        return Fixture()

    result = capture(0, request, '/work/output', factory,
                     binding=receipt['credentialBinding'], mode=mode)
    verdict = {
        'batch': batch, 'profile': 'EXACT_PUBLIC_DEMO', 'mode': mode,
        'state': result['state'], 'httpStatus': result.get('httpStatus'),
        'bytes': result['bodyBytes'], 'sha256': result['bodySHA256'],
        'sampleOnly': True, 'demoSymbol': 'AAPL.US',
        'userCredentialLoaded': False, 'QQQ1Accepted': False, 'QQQ2Activated': False,
        'halted429': result.get('httpStatus') == 429,
    }
    write_private(Path('/work/sample-result.json'), json.dumps(verdict).encode())
    if verdict['halted429']:
        write_private(Path('/work/HALT429.json'), b'{"halted429":true}\n')
    if mode == 'fixture':
        denied = []
        for name in ('/repo/'+ENTRY_TARGET, '/work/snapshot/'+ENTRY_TARGET,
                     '/repo/'+PREFIX+'public_capture_accepted.py',
                     '/work/receipt.json', '/work/gate.json', '/work/proof.raw'):
            try:
                fd = os.open(name, os.O_WRONLY)
            except OSError:
                denied.append(name)
            else:
                os.close(fd)
                raise ValueError('readonly failure')
        try:
            os.fstat(0)
        except OSError:
            pass
        else:
            raise ValueError('FD0 still open')
        if Path('/repo/backend/prisma').exists() or Path('/home/administrator/.local/share/fams-research/credentials').exists():
            raise ValueError('host path visible')
        if Path('/proc/net/route').read_text().splitlines()[1:]:
            raise ValueError('fixture routes')
        write_private(Path('/work/fixture-boundary.json'), json.dumps({
            'syntheticOnly': True, 'readonlyDenied': denied, 'FD0Closed': True,
            'routes': 0, 'businessAndCredentialsHidden': True}).encode())
    print(json.dumps(verdict))
    return 0 if result['state'] == 'RAW_CAPTURED_UNQUALIFIED' else 3


if __name__ == '__main__':
    try:
        code = main()
    except BaseException:
        close_fd(0)
        print('{"state":"FAILED","error":"EXACT_DEMO_REJECTED"}')
        code = 2
    raise SystemExit(code)
