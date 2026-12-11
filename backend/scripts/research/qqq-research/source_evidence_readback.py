"""Offline document evidence inventory: raw identity, visible snippets, no JS."""
import hashlib
import importlib.util
import json
import re
import time
from html.parser import HTMLParser
from pathlib import Path


class Document(HTMLParser):
    def __init__(self):
        super().__init__();self.hidden=0;self.text=[];self.links=[];self.tables=[];self.rows=[]
    def handle_starttag(self,tag,attrs):
        if tag in ('script','style'):self.hidden+=1
        if tag=='a':
            href=dict(attrs).get('href')
            if href:self.links.append(href)
        if tag=='tr':self.rows.append({'cells':[],'cell':None})
        if tag in ('td','th') and self.rows:self.rows[-1]['cell']=[]
    def handle_endtag(self,tag):
        if tag in ('script','style') and self.hidden:self.hidden-=1
        if tag in ('td','th') and self.rows and self.rows[-1]['cell'] is not None:
            self.rows[-1]['cells'].append(' '.join(' '.join(self.rows[-1]['cell']).split()));self.rows[-1]['cell']=None
        if tag=='tr' and self.rows:
            row=self.rows.pop()
            if row['cells']:self.tables.append(row['cells'])
    def handle_data(self,value):
        if not self.hidden:
            self.text.append(value)
            if self.rows and self.rows[-1]['cell'] is not None:self.rows[-1]['cell'].append(value)


def excerpts(text,pattern,maximum=12):
    result=[]
    for match in re.finditer(pattern,text,re.I):
        result.append(text[max(0,match.start()-180):match.end()+420])
        if len(result)>=maximum:break
    return result


def main():
    incoming=Path('/work/incoming');end=time.monotonic()+30
    while not (incoming/'READY').exists():
        if time.monotonic()>end:raise TimeoutError('input transfer')
        time.sleep(.05)
    cap=json.loads((incoming/'capture.json').read_text());reports=[]
    for i,item in enumerate(cap['requests']):
        raw=(incoming/f'{i}.raw').read_bytes();sha=hashlib.sha256(raw).hexdigest()
        if len(raw)!=item['bytes'] or sha!=item['sha256']:raise ValueError('raw identity')
        row={k:item[k] for k in ('id','bytes','sha256','httpStatus','url') if k in item}
        if item['httpStatus']!=200:
            row['status']='HTTP_FAILURE_NOT_SOURCE_EVIDENCE';reports.append(row);continue
        if raw.startswith(b'%PDF-'):
            row.update(format='pdf',status='PDF_SIGNATURE_ONLY_TEXT_NOT_QUALIFIED')
            for module in ('pypdf','PyPDF2','fitz'):
                row['available_'+module]=importlib.util.find_spec(module) is not None
        else:
            parsed=Document();decoded=raw.decode('utf-8',errors='replace');parsed.feed(decoded)
            text=' '.join(' '.join(parsed.text).split())
            Path('/work',str(i)+'-visible.txt').write_text(text)
            row.update(format='html',replacementCount=decoded.count('\ufffd'),visibleChars=len(text),
                       termsLinks=list(dict.fromkeys(x for x in parsed.links if re.search('terms|legal|copyright|privacy',x,re.I)))[:30],
                       actionLinks=list(dict.fromkeys(x for x in parsed.links if re.search('dividen|distribut|split|2000|2006',x,re.I)))[:40],
                       specificSplitContexts=excerpts(text,r'(?:march.{0,15}20.{0,15}2000|2000.{0,30}split|2.for.1|two.for.one)',12),
                       datePolicyContexts=excerpts(text,r'(?:dividend.{0,20}(?:payment|record)|payment.{0,15}dates?|ex.dividend)',18),
                       historicalLimitContexts=excerpts(text,r'(?:10 years|ten years|personal.{0,25}use|automated|scrap)',10),
                       targetDividendRows=[r for r in parsed.tables if any('0.55547' in c for c in r)][:20],
                       status='VISIBLE_TEXT_INVENTORY_NOT_ACCEPTED_ACTION_LEDGER')
        reports.append(row)
    result={'offline':True,'networkRequests':0,'executedJS':False,'rawHashesMatched':len(reports),
            'documents':reports,'completeDataGateAccepted':False}
    Path('/work/evidence-readback.json').write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps({'rawHashesMatched':len(reports),'formats':[x.get('format') for x in reports],
                      'completeDataGateAccepted':False}))


if __name__=='__main__':main()
