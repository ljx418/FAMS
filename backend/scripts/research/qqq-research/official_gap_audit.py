"""Bounded offline inspection of the six already captured official originals."""
import hashlib
import json
import re
import time
import zlib
from pathlib import Path
from html.parser import HTMLParser
from official_file_readback import workbook

EXPECTED = {
    'QQQ-distributions': '77dd224676a02d3d9047ec414af53a27cefde11b3aeabe090f3e3035baf1af01',
    'SPY-distributions': '5b2275c8212d5125fed7a4dbb2229d0cfb58ae7f2fd38c53d58782586147ad28',
    'exchange-calendar': 'ea84fbcbca2f17dcc6dd6a40cdba0d38ec95e18ce4500308bdbf6e2b2e58f629',
    'SPY-history-xlsx': '4add18439e505ba6c114bea5d352ac68b1ea5420bc99abdf2e21500dd6f1faa2',
    'calendar-2025': 'fb761082d449ef76461d2ca8448ccebb79862a0acd124fad2e914469c9086037',
    'calendar-2024': '5a417265c706abe1e2eaa24e0c1fde1787e79fdd472eca105466a019f8ff1101',
}


class Page(HTMLParser):
    def __init__(self):
        super().__init__(); self.hidden = 0; self.text = []; self.links = []; self.metadata = []
    def handle_starttag(self, tag, attrs):
        if tag in ('script', 'style'): self.hidden += 1
        for k, v in attrs:
            if k in ('href', 'src') and v: self.links.append(v)
        if tag == 'meta': self.metadata.append(dict(attrs))
    def handle_endtag(self, tag):
        if tag in ('script', 'style') and self.hidden: self.hidden -= 1
    def handle_data(self, data):
        if not self.hidden: self.text.append(data)


def pdf_hints(raw):
    # Deliberately only hints: handles simple literals, not fonts/CMaps/layout.
    texts = []; total = 0; streams = list(re.finditer(rb'stream\r?\n', raw))
    if len(streams) > 128: raise ValueError('PDF stream count')
    for m in streams:
        end = raw.find(b'endstream', m.end())
        if end < 0: raise ValueError('unterminated stream')
        payload = raw[m.end():end].rstrip(b'\r\n')
        head = raw[max(0, m.start()-350):m.start()]
        if b'FlateDecode' in head:
            try:
                dec = zlib.decompressobj(); payload = dec.decompress(payload, 2*1024*1024+1)
                if len(payload) > 2*1024*1024 or dec.unconsumed_tail: raise ValueError('PDF expansion bound')
            except zlib.error:
                continue
        total += len(payload)
        if total > 8*1024*1024: raise ValueError('PDF aggregate bound')
        literals = re.findall(rb'\(([^()]{0,1000})\)', payload)
        texts.extend(s.decode('latin1', errors='replace') for s in literals)
    return {'streams': len(streams), 'literal_text_preview': ' '.join(texts)[:8000],
            'status': 'PARTIAL_LITERAL_HINTS_ONLY_NOT_A_SESSION_CALENDAR'}


def inspect(incoming):
    reports = []; seen = set()
    for batch in ('pages', 'files'):
        root = incoming/batch
        capture = json.loads((root/'capture.json').read_text())
        for i, item in enumerate(capture['requests']):
            name = item['id']
            if name in seen or name not in EXPECTED: raise ValueError('source identity')
            seen.add(name); raw = (root/f'{i}.raw').read_bytes()
            actual = hashlib.sha256(raw).hexdigest()
            if len(raw) > 8*1024*1024 or len(raw) != item['bytes'] or actual != item['sha256'] or actual != EXPECTED[name]:
                raise ValueError('raw hash/size mismatch')
            row = {'id': name, 'sha256': actual, 'bytes': len(raw)}
            if raw.startswith(b'PK'):
                result = workbook(raw)
                row.update(format='xlsx', sheets=result['sheets'], spy_text_matches=result['spy_match_count'],
                           status='ACTION_SOURCE_NOT_NOMINAL_OHLC_ANCHORS')
            elif raw.startswith(b'%PDF-'):
                row.update(format='pdf', **pdf_hints(raw))
            else:
                page = Page(); source = raw.decode('utf-8'); page.feed(source)
                text = ' '.join(' '.join(page.text).split())
                selected = [s for s in page.links if re.search(r'distribut|dividend|calendar|histor|split|api|product-data|\.xlsx|fact.?sheet|\.pdf|\.js', s, re.I)]
                contexts = []
                for m in re.finditer('distribut|dividend|split|payable|2014|2015', text, re.I):
                    contexts.append(text[max(0,m.start()-100):m.end()+180])
                    if len(contexts) >= 35: break
                script_contexts = []
                for m in re.finditer('QQQ|distribution[A-Za-z_]*|dividend[A-Za-z_]*|splitHistory|historicalPrice', source, re.I):
                    script_contexts.append(source[max(0,m.start()-100):m.end()+180])
                    if len(script_contexts) >= 25: break
                row.update(format='html', visible_chars=len(text), candidate_links=list(dict.fromkeys(selected))[:100],
                           page_metadata=page.metadata[:100],
                           visible_contexts=contexts, unexecuted_source_contexts=script_contexts,
                           status='STATIC_HINTS_NOT_VALIDATED_PRICE_OR_EVENT_ROWS')
            reports.append(row)
    if seen != set(EXPECTED): raise ValueError('six-source closure')
    return {'offline': True, 'network_requests': 0, 'executed_js': False,
            'hashes_matched': 6, 'documents': reports,
            'independent_price_anchors_accepted': 0,
            'calendar_accepted': False, 'complete_actions_accepted': False,
            'qualification': 'EVIDENCE_INVENTORY_ONLY_NOT_DATA_GATE'}


def main():
    root = Path('/work/incoming'); end = time.monotonic()+30
    while not (root/'READY').exists():
        if time.monotonic() > end: raise TimeoutError('input transfer')
        time.sleep(.05)
    result = inspect(root)
    (Path('/work')/'official-gap-audit.json').write_text(json.dumps(result, ensure_ascii=False, indent=2)+'\n')
    print(json.dumps({k: v for k,v in result.items() if k != 'documents'}))


if __name__ == '__main__': main()
