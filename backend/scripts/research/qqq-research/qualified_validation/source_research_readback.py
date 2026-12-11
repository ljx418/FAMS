"""Hash-first candidate field or dataset metadata readback, not economic acceptance."""
import os,json,hashlib,re,sys
from pathlib import Path
from html.parser import HTMLParser
from decimal import Decimal
from datetime import date
assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1'
r=Path('/work');raw=(r/'response.raw').read_bytes();cap=json.loads((r/'capture-result.json').read_text());assert cap['state']=='RAW_CAPTURED_UNQUALIFIED' and cap['bytes']==len(raw) and hashlib.sha256(raw).hexdigest()==cap['sha256'];mode=sys.argv[1]
base={'rawSHA256':cap['sha256'],'url':cap['url'],'qualificationAccepted':False,'formalFAccepted':False,'newEconomicExecutions':0,'synthetic':False,'sourceIndependence':'UNPROVEN'}
if mode=='FINDX':
 class Rows(HTMLParser):
  def __init__(self):super().__init__();self.rows=[];self.row=None;self.cell=None
  def flush_cell(self):
   if self.row is not None and self.cell is not None:self.row.append(' '.join(''.join(self.cell).split()));self.cell=None
  def flush_row(self):
   self.flush_cell()
   if self.row is not None:self.rows.append(self.row);self.row=None
  def handle_starttag(self,tag,attrs):
   if tag=='tr':self.flush_row();self.row=[]
   if tag in ('td','th') and self.row is not None:self.flush_cell();self.cell=[]
  def handle_data(self,x):
   if self.cell is not None:self.cell.append(x)
  def handle_endtag(self,tag):
   if tag in ('td','th'):self.flush_cell()
   if tag in ('tr','table'):self.flush_row()
 def target(s):
  p=Rows();p.feed(s);xs=[x for x in p.rows if x and x[0]=='2016-03-18'];(r/'target-structure.json').write_text(json.dumps({'matchingRows':len(xs),'tableRows':len(p.rows),'targetAmountSnippets':[s[max(0,a.start()-180):a.end()+220] for a in list(re.finditer(r'0\.3178',s))[:4]],'targetDateSnippets':[s[max(0,a.start()-90):a.end()+120] for a in list(re.finditer('2016-03-18',s))[:3]]},ensure_ascii=False,indent=2)+'\n');assert len(xs)==1,'TARGET_ROW_NOT_UNIQUE_OR_ABSENT';x=xs[0];assert len(x)==3,'TARGET_ROW_SCHEMA';assert Decimal(x[2].replace('$','').replace(',',''))==Decimal('0.3178'),'TARGET_AMOUNT';pay=x[1];assert date.fromisoformat(pay).isoformat()==pay and pay>='2016-03-18','TARGET_PAY_DATE';return {'symbol':'QQQ','exDate':x[0],'paymentDate':pay,'amount':str(Decimal(x[2].replace('$','').replace(',',''))),'source':'FINDX_PUBLISHED_TABLE','status':'NEW_VENDOR_REPORTED_FIELD_CANDIDATE_NOT_APPLIED','issuerOfficial':False}
 if True:
  good='<table><tr><td>2016-03-18</td><td>2016-04-29</td><td>0.3178</td></tr></table>';assert target(good)['paymentDate']=='2016-04-29'
  for bad in [good.replace('2016-03-18','2016-03-19'),good.replace('0.3178','0'),good.replace('2016-04-29',''),good+good]:
   try:target(bad)
   except (AssertionError,ValueError):pass
   else:raise AssertionError('BAD_TARGET_ACCEPTED')
  optional='<table><tr><td>2016-03-18<td>2016-04-29<td>0.3178</table>';assert target(optional)['paymentDate']=='2016-04-29'
  base['targetGuardControls']='closed/optional-end HTML positive, wrong-date/amount/missing-pay/duplicate rejected'
 event=target(raw.decode('utf-8'));a=(r/'A001.raw').read_bytes();assert hashlib.sha256(a).hexdigest()=='e531ba868a187cf9121eafd7e8fb02c6b3aa5635c931e1e8eb7de4c0c3471178';doc=json.loads(a);xs=[x for x in doc['data'] if x.get('ex_dividend_date')==event['exDate']];assert len(xs)==1 and Decimal(xs[0]['amount'])==Decimal(event['amount'])
 base.update(state='EXACT_TARGET_FIELD_CANDIDATE_CAPTURED',event=event,existingAlphaExAmountMatch=True,oldCatalogModified=False,otherRowsNumericValuesConsumed=False,completeCatalogProven=False)
elif mode=='HF_METADATA':
 doc=json.loads(raw);assert doc['id']=='defeatbeta/yahoo-finance-data';sha=doc['sha'];assert re.fullmatch('[0-9a-f]{40}',sha);names=[x['rfilename'] for x in doc.get('siblings',[])];targets=[x for x in names if x in ('README.md','spec.json','data/US/stock_prices.parquet','data/US/stock_split_events.parquet','data/US/stock_dividend_events.parquet')];base.update(state='ACTUAL_HF_REVISION_METADATA_CAPTURED',revision=sha,targetFiles=targets,publisherLicense=doc.get('cardData',{}).get('license'),QQQSPYPhysicalPresenceProven=False,marketValuesConsumed=False)
elif mode=='HF_SPEC':
 doc=json.loads(raw);assert isinstance(doc.get('files'),dict) and isinstance(doc.get('hashes'),dict) and isinstance(doc.get('footer_index'),dict);rev=re.search(r'/(?:resolve|raw)/([a-f0-9]{40})/spec.json',cap['url']);assert rev,'IMMUTABLE_REVISION_REQUIRED';targets={}
 for n in ('US/stock_prices.parquet','US/stock_split_events.parquet','US/stock_dividend_events.parquet'):
  assert n in doc['files'] and re.fullmatch('[a-f0-9]{64}',doc['hashes'][n]);idx=doc['footer_index'][n];assert 0<idx['footer_size']<idx['file_size'];targets[n]={'publishedUpdate':doc['files'][n],'sha256':doc['hashes'][n],**idx}
 base.update(state='PINNED_HF_SPEC_METADATA_CAPTURED',revision=rev.group(1),files=targets,QQQSPYPhysicalPresenceProven=False,marketValuesConsumed=False)
else:raise AssertionError('MODE')
(r/'candidate-readback.json').write_text(json.dumps(base,ensure_ascii=False,indent=2)+'\n');print(json.dumps(base,ensure_ascii=False),flush=True)
