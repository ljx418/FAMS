"""Read-only issuer fact locator. No absence-to-zero or schedule-to-payment inference."""
import argparse
import hashlib
import html
import json
from pathlib import Path
import re


def issuer_facts(raw,request_id,url):
    assert re.fullmatch(r'https://www\.sec\.gov/Archives/edgar/data/(1067839|884394)/[0-9]+/[^/]+',url)
    t=raw.decode('utf-8');lines=t.splitlines();tables=[];mentions=[]
    assert 'NASDAQ-100 TRUST' in t.upper() if '/1067839/' in url else 'S&P' in t.upper()
    for m in re.finditer(r'<TABLE>.*?</TABLE>',t,re.I|re.S):
        block=m.group()
        if re.search(r'distribution',block,re.I) and re.search(r'net investment income',block,re.I):
            cleaned=html.unescape(re.sub(r'<[^>]+>','',block))
            tables.append({'startLine':t[:m.start()].count('\n')+1,'text':cleaned[:16000]})
    for i,line in enumerate(lines):
        if re.search(r'paid|payable|payment|distribution',line,re.I):
            context='\n'.join(lines[max(0,i-2):i+4])
            if re.search(r'\b(?:19\d\d|200[0-5])\b',context):
                mentions.append({'line':i+1,'context':context[:2000]})
    return {'requestId':request_id,'url':url,'rawBytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest(),
        'distributionTables':tables,'datedMentions':mentions,'noEventAbsenceInferred':False,
        'noPayDateFromQuarterlyRuleInferred':True,'allActionsComplete':False,'QQQ1Accepted':False}


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--manifest',required=True);p.add_argument('--output',required=True);a=p.parse_args()
    entries=json.loads(Path(a.manifest).read_text());out=[]
    for item in entries:
        source=Path('/work/incoming')/item['id'];raw=source.read_bytes()
        assert hashlib.sha256(raw).hexdigest()==item['sha256']
        out.append(issuer_facts(raw,item['id'],item['url']))
    output=Path(a.output);assert output.is_relative_to('/work') and not output.exists()
    output.write_text(json.dumps(out,indent=2)+'\n')
    print(json.dumps([{'id':x['requestId'],'tables':len(x['distributionTables']),'datedMentions':len(x['datedMentions']),
        'tableLines':[v['startLine'] for v in x['distributionTables']],'qualified':False} for x in out]))
