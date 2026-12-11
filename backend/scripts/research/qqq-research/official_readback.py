"""Offline, static HTML source inspection. Never executes page scripts or follows URLs."""
import hashlib
import json
import re
import time
from html.parser import HTMLParser
from pathlib import Path


class StaticText(HTMLParser):
    def __init__(self):
        super().__init__();self.hidden=0;self.text=[];self.links=[];self.title=False;self.titles=[]
    def handle_starttag(self,tag,attrs):
        if tag in ('script','style'):self.hidden+=1
        if tag=='title':self.title=True
        if tag=='a':
            href=dict(attrs).get('href','')
            if href:self.links.append(href)
    def handle_endtag(self,tag):
        if tag in ('script','style') and self.hidden:self.hidden-=1
        if tag=='title':self.title=False
    def handle_data(self,data):
        if not self.hidden:
            self.text.append(data)
            if self.title:self.titles.append(data)


def main():
    incoming=Path('/work/incoming');deadline=time.monotonic()+30
    while not (incoming/'READY').exists():
        if time.monotonic()>deadline:raise TimeoutError('input transfer')
        time.sleep(.05)
    manifest=json.loads((incoming/'capture.json').read_text())
    rows=[]
    for i,entry in enumerate(manifest['requests']):
        raw=(incoming/f'{i}.raw').read_bytes()
        assert len(raw)==entry['bytes'] and hashlib.sha256(raw).hexdigest()==entry['sha256']
        parser=StaticText();parser.feed(raw.decode('utf-8'))
        text=' '.join(' '.join(parser.text).split())
        tokens={term:len(re.findall(re.escape(term),text,re.I)) for term in ('ex-date','pay date','payable date','historical distributions','2026','2014','2015')}
        selected=[url for url in parser.links if any(s in url.lower() for s in ('distribut','dividend','calendar','histor','xlsx'))]
        rows.append({'id':entry['id'],'raw_sha256':entry['sha256'],'title':' '.join(parser.titles).strip(),'visible_text_chars':len(text),'label_occurrences':tokens,'candidate_links':list(dict.fromkeys(selected)),
                     'status':'STATIC_DOCUMENT_ONLY_HISTORY_COVERAGE_UNVERIFIED'})
    (Path('/work')/'readback.json').write_text(json.dumps({'independent_raw_hash_check':True,'executed_js':False,'fetched_links':False,'documents':rows},indent=2)+'\n')
    print(json.dumps({'raw_documents_read_back':len(rows),'market_data_accepted':False}))


if __name__=='__main__':main()
