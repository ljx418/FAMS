"""Hash-first offline HTML locator readback. No price/performance calculations."""
import os,json,hashlib,re
from pathlib import Path
from html.parser import HTMLParser
from urllib.parse import urljoin
assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
r=Path('/work');receipt=json.loads((r/'capture-result.json').read_text());b=(r/'response.raw').read_bytes();assert receipt['state']=='RAW_CAPTURED_UNQUALIFIED' and len(b)==receipt['bytes'] and hashlib.sha256(b).hexdigest()==receipt['sha256'];declared=re.search(br'charset\s*=\s*[\"\']?([a-zA-Z0-9_-]+)',b,re.I);encoding=declared.group(1).decode('ascii').lower() if declared else 'utf-8';encoding='gb18030' if encoding in ('gb2312','gbk') else encoding;assert encoding in ('utf-8','gb18030','iso-8859-1');
try:s=b.decode(encoding,errors='strict')
except UnicodeDecodeError:
 assert declared is None,'DECLARED_ENCODING_INVALID';encoding='gb18030';s=b.decode(encoding,errors='strict')
class P(HTMLParser):
 def __init__(self):super().__init__();self.links=[];self.fragments=[];self.in_script=False;self.models=[];self.textitems=[];self.skip=0;self.scriptparts=[]
 def handle_starttag(self,tag,attrs):
  a=dict(attrs)
  if tag=='meta' and a.get('http-equiv','').lower()=='refresh':
   target=re.search(r'url\s*=\s*(.+)',a.get('content',''),re.I)
   if target:self.links.append({'tag':'meta','attribute':'refresh','literal':target.group(1).strip("\"' "),'resolved':urljoin(receipt['url'],target.group(1).strip("\"' "))})
  if tag in ('script','style'):self.skip+=1
  for key,value in attrs:
   if value and value.lstrip().startswith(('{','[')):
    try:self.models.append({'attribute':key,'model':json.loads(value)})
    except (ValueError,TypeError):pass
  for k in ('href','src'):
   if a.get(k):self.links.append({'tag':tag,'attribute':k,'literal':a[k],'resolved':urljoin(receipt['url'],a[k])})
  for k,v in attrs:
   if v and any(t in k.lower() for t in ('distribution','dividend','cusip','productid','product-id','api','url')):self.fragments.append({'tag':tag,'attribute':k,'value':v[:500]})
 def handle_endtag(self,tag):
  if tag in ('script','style'):self.skip=max(0,self.skip-1)
 def handle_data(self,data):
  if not self.skip:self.textitems.append(data)
  else:self.scriptparts.append(data)
p=P();p.feed(s)
visible=' '.join(' '.join(p.textitems).split());legal=[]
for term in ('免责声明','版权','仅供','非商业','商业','个人使用','许可','Terms of Use'):
 for match in list(re.finditer(re.escape(term),visible,re.I))[:4]:legal.append({'term':term,'text':visible[max(0,match.start()-80):match.end()+160]})
links=[v for v in p.links if any(t in v['resolved'].lower() for t in ('distribution','dividend','terms','disclaimer','privacy','qqq','product-detail','clientlib','bundle','etf'))]
patterns=[]
for needle in ('distribution','dividend','2016-03-18','03/18/2016','2016/03/18','legal','terms of use'):
 matches=list(re.finditer(re.escape(needle),s,re.I));items=[]
 for a in matches[:8]:
  # Locator text only. Snippets are not qualified event fields.
  items.append({'charOffset':a.start(),'text':s[max(0,a.start()-100):a.end()+180]})
 patterns.append({'needle':needle,'matches':len(matches),'locatorSnippets':items})
event_locators=[]
for term in ('March 18','March18','0.3178','2016-03-18','payment date','payable','paid on'):
 for match in list(re.finditer(re.escape(term),visible,re.I))[:8]:event_locators.append({'term':term,'visibleCharOffset':match.start(),'text':visible[max(0,match.start()-150):match.end()+240]})
refs=[]
def walk(v,kp):
 if isinstance(v,dict):
  for k,x in v.items():walk(x,kp+[k])
 elif isinstance(v,list):
  for i,x in enumerate(v):walk(x,kp+[str(i)])
 elif isinstance(v,str) and (('url' in '.'.join(kp).lower() or 'endpoint' in '.'.join(kp).lower() or 'cusip' in '.'.join(kp).lower()) or v.startswith(('https://','/us-rest/'))):
  refs.append({'path':'.'.join(kp),'literal':v[:1500]})
for model in p.models:walk(model['model'],[model['attribute']])
report={'state' :'DOCUMENT_LOCATOR_READBACK_PASSED','sourceURL':receipt['url'],'rawSHA256':receipt['sha256'],'bytes':len(b),'encoding':encoding,'visibleTextLength':len(visible),'inlineScriptIndicators':{k:sum(k.lower() in part.lower() for part in p.scriptparts) for k in ('document.cookie','location','captcha','challenge','document.write','unescape','atob','版权','免责声明')},'inlineScriptPreview':(' '.join(p.scriptparts))[:600],'visibleTextPreview':visible[:600],'title':(re.search(r'<title[^>]*>(.*?)</title>',s,re.I|re.S).group(1) if re.search(r'<title[^>]*>(.*?)</title>',s,re.I|re.S) else None),'legalLocatorText':legal,'targetEventLocatorText':event_locators,'allLinks':p.links,'links':links,'modelReferences':refs,'attributes':p.fragments,'patterns':patterns,'qualifiedEventFacts':0,'priceValuesConsumed':False,'qualificationAccepted':False}
(r/'document-readback.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n');print(json.dumps({'state':report['state'],'links':len(links),'modelReferenceCount':len(refs),'attributes':p.fragments[:12],'patterns':[{'needle':x['needle'],'matches':x['matches']} for x in patterns]},ensure_ascii=False))
