"""Offline URL/config inventory of an already sealed QQQ issuer HTML, no JS."""
import hashlib
import html
import json
import re
import time
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit

RAW_SHA = '77dd224676a02d3d9047ec414af53a27cefde11b3aeabe090f3e3035baf1af01'


class Configs(HTMLParser):
    def __init__(self):
        super().__init__(); self.matches = []; self.urls = []; self.count = 0
    def handle_starttag(self, tag, attrs):
        for key, value in attrs:
            if not value: continue
            self.count += 1
            if len(value) > 1000000: raise ValueError('attribute bound')
            if re.search(r'api|endpoint|servlet|funddata|fund-data|distribution|dividend|shareclass|isin|cusip', key+' '+value, re.I):
                self.matches.append({'tag': tag, 'attribute': key, 'context': value[:1600]})
            if key in ('href','src') or re.search('url|endpoint',key,re.I):
                self.urls.append(value)


def main():
    incoming = Path('/work/incoming'); end = time.monotonic()+30
    while not (incoming/'READY').exists():
        if time.monotonic()>end: raise TimeoutError('input transfer')
        time.sleep(.05)
    raw = (incoming/'qqq-issuer.raw').read_bytes()
    if len(raw)!=618699 or hashlib.sha256(raw).hexdigest()!=RAW_SHA: raise ValueError('issuer raw identity')
    src = raw.decode('utf-8'); page = Configs(); page.feed(src)
    decoded = html.unescape(src)
    endpoints = re.findall(r'https?://[^\s"\x27<>\\]+', decoded)
    endpoints += re.findall(r'["\x27](/(?:api|bin|us-rest|content)[^"\x27<>\s]{1,500})', decoded)
    links = []
    for value in endpoints+page.urls:
        if len(value)>1000: continue
        parts = urlsplit(value)
        if parts.scheme and parts.scheme not in ('http','https'): continue
        if parts.hostname and not (parts.hostname=='invesco.com' or parts.hostname.endswith('.invesco.com')): continue
        if re.search(r'api|endpoint|servlet|\.json|distribut|dividend|fund-data|funddata|product-detail', value, re.I):
            links.append(value)
    contexts = []
    for m in re.finditer(r'(apiUrl|apiPath|apiEndpoint|endpoint|servlet|distributionHistory|dividendHistory|fundData)', decoded,re.I):
        contexts.append(decoded[max(0,m.start()-100):m.end()+220])
        if len(contexts)>=60: break
    result = {'rawSha256':RAW_SHA,'offline':True,'networkRequests':0,'executedJS':False,
              'attributeCount':page.count,'metadataContexts':page.matches[:80],
              'candidateURLs':list(dict.fromkeys(links))[:100],'sourceContexts':contexts,
              'status':'STATIC_CANDIDATES_ONLY_NO_ENDPOINT_CALLED_OR_ACTIONS_ACCEPTED'}
    Path('/work/issuer-endpoint-inventory.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'sourceHashMatched':True,'candidates':len(result['candidateURLs']),
                      'contexts':len(contexts),'executedJS':False}))


if __name__=='__main__': main()
