"""Offline independent raw-hash readback and bounded identity error inventory."""
import hashlib
import json
import time
import argparse
from pathlib import Path
from eastmoney_parse import parse_identity
from chart_source import unique_object


def main():
    args = argparse.ArgumentParser()
    args.add_argument('--supplement', action='store_true')
    options = args.parse_args()
    incoming = Path('/work/incoming'); end = time.monotonic()+30
    while not (incoming/'READY').exists():
        if time.monotonic() > end: raise TimeoutError('input transfer')
        time.sleep(.05)
    capture = json.loads((incoming/'capture.json').read_text())
    reports = []
    for i, row in enumerate(capture['requests']):
        symbol = ('QQQ', 'SPY')[i]
        prefix = 'SUP-EM' if options.supplement else 'EM'
        if row['id'] != f'{prefix}-{symbol}-identity': raise ValueError('request order')
        raw = (incoming/f'{i}.raw').read_bytes()
        sha = hashlib.sha256(raw).hexdigest()
        if len(raw) != row['bytes'] or sha != row['sha256']: raise ValueError('raw identity')
        result = {'symbol': symbol, 'id': row['id'], 'sha256': sha, 'bytes': len(raw),
                  'httpStatus': row['httpStatus']}
        try:
            result['parsed'] = parse_identity(raw, symbol, sha)
            result['status'] = 'SOURCE_OBSERVATION_IDENTITY_PENDING_ISSUER_BINDING'
        except Exception as exc:
            result['status'] = 'IDENTITY_UNVERIFIED'
            result['failure'] = type(exc).__name__+': '+str(exc)
            if options.supplement:
                result['rawTextPreview'] = raw.decode('utf-8', errors='replace')[:1200]
            try:
                obj = json.loads(raw, object_pairs_hook=unique_object)
                if isinstance(obj, dict):
                    result['responseKeys'] = list(obj)[:20]
                    result['errorFields'] = {k: v if isinstance(v, (str,int,float,bool,type(None))) else type(v).__name__
                                             for k,v in obj.items() if k.lower() in ('code','rc','message','msg','success','error','errorcode','result')}
                    for k,v in result['errorFields'].items():
                        if isinstance(v, str): result['errorFields'][k] = v[:500]
                    if options.supplement:
                        result['legacyTableSummary'] = {}
                        for key, value in obj.items():
                            if isinstance(value, dict):
                                result['legacyTableSummary'][key] = {
                                    'keys': list(value)[:20],
                                    'scalarFields': {k:v for k,v in value.items() if isinstance(v,(str,int,float,bool,type(None)))},
                                    'recordCounts': {k:len(v) for k,v in value.items() if isinstance(v,list)}}
            except Exception as parse_error:
                result['jsonFailure'] = str(parse_error)[:250]
        reports.append(result)
    output = {'offline': True, 'network_requests': 0, 'hashes_matched': len(reports),
              'identities': reports, 'dataGateAccepted': False,
              'status': 'IDENTITY_UNVERIFIED' if any(x['status']=='IDENTITY_UNVERIFIED' for x in reports)
                        else 'IDENTITY_SOURCE_OBSERVATIONS_PENDING_ISSUER_BINDING'}
    Path('/work/identity-readback.json').write_text(json.dumps(output,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(output,ensure_ascii=False))
    if output['status']=='IDENTITY_UNVERIFIED': raise SystemExit(1)


if __name__ == '__main__': main()
