"""Versioned research-only public action candidates. No network or application imports."""
import hashlib,json,re,math
from pathlib import Path
from html.parser import HTMLParser
from datetime import date
from decimal import Decimal,InvalidOperation
from tiingo_credential_boundary import write_private
SCHEMA='qqq.alternative-action-candidate.v1'
class Rejected(ValueError):pass
def require(v,code):
    if not v:raise Rejected(code)
def sha(b):return hashlib.sha256(b).hexdigest()
def canonical(x):return (json.dumps(x,sort_keys=True,ensure_ascii=False,allow_nan=False)+'\n').encode()
def iso(x):
    try:require(isinstance(x,str) and date.fromisoformat(x).isoformat()==x,'DATE');return x
    except (ValueError,TypeError):raise Rejected('DATE') from None
def number(x):
    require(isinstance(x,str) and re.fullmatch(r'\d+(?:\.\d+)?',x) is not None,'AMOUNT')
    d=Decimal(x);require(d.is_finite() and d>=0,'AMOUNT');return d
class Tables(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True);self.tables=[];self.table=None;self.row=None;self.cell=None;self.heading=None;self.last_heading='';self.table_heading='';self.ignore=0
    def handle_starttag(self,tag,attrs):
        if tag in ('script','style'):self.ignore+=1
        if self.ignore:return
        if tag in ('h1','h2'):require(self.heading is None,'HEADING_NEST');self.heading=[]
        if tag=='table':
            require(self.table is None and self.row is None and self.cell is None,'NESTED_TABLE');self.table=[];self.table_heading=self.last_heading
        if tag=='tr' and self.table is not None:require(self.row is None and self.cell is None,'TRUNCATED_ROW');self.row=[]
        if tag in ('th','td') and self.row is not None:require(self.cell is None,'TRUNCATED_CELL');self.cell=[]
    def handle_data(self,data):
        if self.ignore:return
        if self.heading is not None:self.heading.append(data)
        if self.cell is not None:self.cell.append(data)
    def handle_endtag(self,tag):
        if tag in ('script','style'):self.ignore=max(0,self.ignore-1);return
        if self.ignore:return
        if tag in ('h1','h2') and self.heading is not None:self.last_heading=' '.join(' '.join(self.heading).split());self.heading=None
        if tag in ('th','td') and self.table is not None:
            require(self.cell is not None and self.row is not None,'CELL_STRUCTURE');self.row.append(' '.join(' '.join(self.cell).split()));self.cell=None
        if tag=='tr' and self.table is not None:
            require(self.row is not None and self.cell is None,'TRUNCATED_CELL');self.table.append(self.row);self.row=None
        if tag=='table':
            require(self.table is not None and self.row is None and self.cell is None,'TRUNCATED_TABLE');self.tables.append((self.table,self.table_heading));self.table=None
    def close(self):
        super().close();require(self.table is None and self.row is None and self.cell is None,'TRUNCATED_HTML')

def table_identity(heading,symbol):
    if symbol=='QQQ':return re.search(r'\bQQQ\b',heading) is not None and re.search(r'\bSPY\b',heading) is None
    return (re.search(r'\bSPY\b',heading) is not None or 'State Street SPDR S&P 500 ETF Dividends' in heading) and re.search(r'\bQQQ\b',heading) is None

def parse(raw,provider,symbol,url):
    require((provider,symbol) in (('ChartExchange','QQQ'),('Digrin','SPY')),'IDENTITY')
    require(url=={'ChartExchange':'https://chartexchange.com/symbol/nasdaq-qqq/historical/dividends/','Digrin':'https://www.digrin.com/stocks/detail/SPY/'}[provider],'SOURCE_URL')
    p=Tables()
    try:p.feed(raw.decode('utf-8-sig'));p.close()
    except (UnicodeError,AssertionError):raise Rejected('HTML') from None
    clean=lambda s:re.sub('[^a-z]','',s.lower())
    exnames={'exdate','exdividenddate'};amountnames={'cashamount','dividendamountchange','dividendamount'};paynames={'paydate','payabledate'};recordnames={'record','recorddate'}
    matches=[]
    for table,heading in p.tables:
        if not table:continue
        header=[clean(x) for x in table[0]]
        def idx(names):return next((i for i,x in enumerate(header) if x in names),None)
        indexes=(idx(exnames),idx(amountnames),idx(paynames),idx(recordnames))
        if all(i is not None for i in indexes[:3]):
            require(table_identity(heading,symbol),'TABLE_IDENTITY');matches.append((table,indexes))
    require(len(matches)==1,'ACTION_TABLE');table,(ei,ai,pi,ri)=matches[0]
    rows=[];seen=set();outside=0
    for cells in table[1:]:
        if not cells:continue
        require(len(cells)>max(i for i in (ei,ai,pi,ri) if i is not None),'ROW_SHAPE')
        ex=iso(cells[ei]);require(ex not in seen,'DUPLICATE_EXDATE');seen.add(ex)
        if not '1999-01-01'<=ex<='2015-12-31':outside+=1;continue
        pattern=r'\$\s*([0-9]+(?:\.[0-9]+)?)' if provider=='ChartExchange' else r'([0-9]+(?:\.[0-9]+)?)\s+USD(?:\s+\(\s*[+-]?[0-9]+(?:\.[0-9]+)?%\s*\))?(?:\s+Special)?'
        amount=re.fullmatch(pattern,cells[ai]);require(amount is not None,'AMOUNT_OR_CURRENCY')
        native=amount[1];number(native)
        pay=None if cells[pi] in ('','—','-','None','N/A') else iso(cells[pi])
        record=None if ri is None or cells[ri] in ('','—','-','None','N/A') else iso(cells[ri])
        require(pay is None or pay>=ex,'PAY_BEFORE_EX')
        require(pay is None or record is None or pay>=record,'PAY_BEFORE_RECORD')
        rows.append({'exDate':ex,'recordDate':record,'paymentDate':pay,'cashAmountObserved':native,'amountDecimals':len(native.split('.')[1]) if '.' in native else 0,'currency':'USD','currencyBasis':'source USD text' if 'USD' in cells[ai] else 'US-listed symbol dollar sign; unqualified','provenance':{'sourceURL':url,'rawSHA256':sha(raw),'provider':provider,'precision':'DISPLAYED_NOT_LEDGER_QUALIFIED'}})
    require(rows,'NO_DEVELOPMENT_ACTIONS');rows.sort(key=lambda r:r['exDate'])
    result={'schema':SCHEMA,'provider':provider,'symbol':symbol,'window':['1999-01-01','2015-12-31'],'rawSHA256':sha(raw),'sourceURL':url,'outsideWindowRowsNotImported':outside,'rows':rows,'qualification':{'selectionQualified':False,'nominalExecutionQualified':False,'QQQ1Accepted':False,'rights':'NOT_FORMALLY_ACCEPTED','independentLineage':'UNPROVEN','historyCompleteness':'UNPROVEN'}}
    validate_candidate(result);return result

def validate_candidate(a):
    require(isinstance(a,dict) and set(a)=={'schema','provider','symbol','window','rawSHA256','sourceURL','outsideWindowRowsNotImported','rows','qualification'},'CANDIDATE_SCHEMA')
    require(a['schema']==SCHEMA and (a['provider'],a['symbol']) in (('ChartExchange','QQQ'),('Digrin','SPY')),'CANDIDATE_IDENTITY')
    require(a['sourceURL']=={'ChartExchange':'https://chartexchange.com/symbol/nasdaq-qqq/historical/dividends/','Digrin':'https://www.digrin.com/stocks/detail/SPY/'}[a['provider']] and a['window']==['1999-01-01','2015-12-31'],'CANDIDATE_SOURCE_WINDOW')
    require(re.fullmatch('[0-9a-f]{64}',a['rawSHA256']) is not None and type(a['outsideWindowRowsNotImported']) is int and a['outsideWindowRowsNotImported']>=0,'CANDIDATE_METADATA')
    require(a['qualification']=={'selectionQualified':False,'nominalExecutionQualified':False,'QQQ1Accepted':False,'rights':'NOT_FORMALLY_ACCEPTED','independentLineage':'UNPROVEN','historyCompleteness':'UNPROVEN'},'QUALIFICATION')
    require(isinstance(a['rows'],list) and a['rows'],'ROWS');prior=''
    for r in a['rows']:
        require(isinstance(r,dict) and set(r)=={'exDate','recordDate','paymentDate','cashAmountObserved','amountDecimals','currency','currencyBasis','provenance'},'ROW_SCHEMA')
        ex=iso(r['exDate']);require(prior<ex and '1999-01-01'<=ex<='2015-12-31','ROW_ORDER_WINDOW');prior=ex;number(r['cashAmountObserved'])
        require(type(r['amountDecimals']) is int and r['amountDecimals']==(len(r['cashAmountObserved'].split('.')[1]) if '.' in r['cashAmountObserved'] else 0),'PRECISION')
        require(r['currency']=='USD' and r['currencyBasis']==('source USD text' if a['provider']=='Digrin' else 'US-listed symbol dollar sign; unqualified'),'CURRENCY_BASIS')
        pay=r['paymentDate'];record=r['recordDate']
        if pay is not None:iso(pay);require(pay>=ex,'PAY_BEFORE_EX')
        if record is not None:iso(record);require(pay is None or pay>=record,'PAY_BEFORE_RECORD')
        require(r['provenance']=={'sourceURL':a['sourceURL'],'rawSHA256':a['rawSHA256'],'provider':a['provider'],'precision':'DISPLAYED_NOT_LEDGER_QUALIFIED'},'ROW_PROVENANCE')
    return a

def compare(candidate,alpha):
    validate_candidate(candidate)
    require(alpha['symbol']==candidate['symbol'] and isinstance(alpha['data'],list),'ALPHA_IDENTITY')
    expected={};observed={r['exDate']:r for r in candidate['rows']}
    for r in alpha['data']:
        ex=r['ex_dividend_date']
        if not '1999-01-01'<=ex<='2015-12-31':continue
        iso(ex);require(ex not in expected,'ALPHA_DUPLICATE');expected[ex]=r
    mapped=[]
    for ex,r in sorted(expected.items()):
        c=observed.get(ex)
        if c is None:mapped.append({'exDate':ex,'state':'MISSING'});continue
        delta=number(c['cashAmountObserved'])-number(r['amount'])
        mapped.append({'exDate':ex,'state':'MATCHED_DATE_CANDIDATE_ONLY','alphaAmount':r['amount'],'candidateAmount':c['cashAmountObserved'],'amountDelta':str(delta),'amountExact':delta==0,'recordDateCandidate':c['recordDate'],'paymentDateCandidate':c['paymentDate'],'alphaPaymentDate':r.get('payment_date'),'paymentConflict':r.get('payment_date') not in (None,'','None') and r['payment_date']!=c['paymentDate']})
    return {'symbol':candidate['symbol'],'expectedKnownDividends':len(expected),'candidateRows':len(observed),'mappedRows':mapped,'missingExDates':sorted(set(expected)-set(observed)),'extraExDates':sorted(set(observed)-set(expected)),'exactAmountMatches':sum(r.get('amountExact',False) for r in mapped),'missingRecordCandidates':sum(r.get('recordDateCandidate') is None for r in mapped),'missingPayCandidates':sum(r.get('paymentDateCandidate') is None for r in mapped),'candidateOnly':True}

def seal(root,artifacts):
    root=Path(root);require(root.is_absolute() and root.is_relative_to('/work') and '..' not in root.parts and not root.exists() and not any(p.is_symlink() for p in (root,*root.parents)),'OUTPUT')
    root.mkdir(mode=0o700);entries={}
    for a in artifacts:
        validate_candidate(a)
        n=a['symbol']+'.json';require(n in ('QQQ.json','SPY.json') and n not in entries,'SYMBOL')
        require(a['schema']==SCHEMA and all(a['qualification'].get(k) is False for k in ('selectionQualified','nominalExecutionQualified','QQQ1Accepted')),'QUALIFICATION')
        b=canonical(a);write_private(root/n,b);entries[n]={'bytes':len(b),'sha256':sha(b)}
    m=canonical({'schema':'qqq.alternative-action-seal.v1','artifacts':entries,'selectionQualified':False});write_private(root/'manifest.json',m);return sha(m)
def read_sealed(root,manifest_hash):
    root=Path(root);require(root.is_absolute() and root.is_relative_to('/work') and not any(p.is_symlink() for p in (root,*root.parents)),'PATH')
    p=root/'manifest.json';require(not p.is_symlink(),'SYMLINK');b=p.read_bytes();require(sha(b)==manifest_hash,'MANIFEST_HASH');m=json.loads(b)
    require(m['schema']=='qqq.alternative-action-seal.v1' and m['selectionQualified'] is False and set(m['artifacts'])<={'QQQ.json','SPY.json'},'MANIFEST_SCHEMA')
    out=[]
    for name,v in m['artifacts'].items():
        p=root/name;require(not p.is_symlink(),'SYMLINK');b=p.read_bytes();require(len(b)==v['bytes'] and sha(b)==v['sha256'],'ARTIFACT_HASH');a=json.loads(b)
        validate_candidate(a)
        require(a['schema']==SCHEMA and a['symbol']+'.json'==name and all(a['qualification'].get(k) is False for k in ('selectionQualified','nominalExecutionQualified','QQQ1Accepted')),'ARTIFACT_SCHEMA_OR_QUALIFICATION');out.append(a)
    return out

def audit_bundle(payload,root):
    """Offline stdin payload only: exhaustive known-event audit, never auto-promotion."""
    import base64
    require(set(payload['alpha'])=={'A001','A002','A003','A004'},'ALPHA_INPUT_SET')
    root=Path(root);require(root.is_relative_to('/work') and not root.exists(),'AUDIT_OUTPUT');root.mkdir(mode=0o700)
    alpha={};inputs={}
    for key,v in payload['alpha'].items():
        raw=base64.b64decode(v['base64'],validate=True);require(sha(raw)==v['sha256'],'INPUT_HASH');inputs[key]=sha(raw);alpha[key]=json.loads(raw)
    require(alpha['A001']['symbol']=='QQQ' and alpha['A002']['symbol']=='SPY' and alpha['A003']['symbol']=='QQQ' and alpha['A004']['symbol']=='SPY','ALPHA_SYMBOLS')
    audits=[];artifacts=[];source_facts=[]
    for key,aid,provider,symbol in [('N001','A001','ChartExchange','QQQ'),('N002','A002','Digrin','SPY')]:
        item=payload['sources'][key];raw=None;candidate=None;error=item['result']['applicationState']
        if item.get('base64') is not None:
            raw=base64.b64decode(item['base64'],validate=True);require(sha(raw)==item['result']['bodySHA256'],'INPUT_HASH');inputs[key]=sha(raw)
            if item['result']['httpStatus']==200 and item['result']['captureState']=='RAW_CAPTURED_UNQUALIFIED':
                try:candidate=parse(raw,provider,symbol,item['url']);error=None
                except Rejected as e:error=str(e)
        if candidate is not None:artifacts.append(candidate);a=compare(candidate,alpha[aid])
        else:
            expected=[r for r in alpha[aid]['data'] if '1999-01-01'<=r['ex_dividend_date']<='2015-12-31']
            a={'symbol':symbol,'expectedKnownDividends':len(expected),'candidateRows':0,'mappedRows':[{'exDate':r['ex_dividend_date'],'state':'SOURCE_BLOCKED'} for r in expected],'missingExDates':sorted(r['ex_dividend_date'] for r in expected),'extraExDates':[],'candidateOnly':True}
        audits.append(a);source_facts.append({'id':key,'symbol':symbol,'provider':provider,'httpStatus':item['result']['httpStatus'],'usableDevelopmentActionTable':candidate is not None,'error':error,'sourceQualified':False})
    splits=[r for r in alpha['A003']['data'] if '1999-01-01'<=r['effective_date']<='2015-12-31']
    require(len(splits)==1 and splits[0]['effective_date']=='2000-03-20' and Decimal(splits[0]['split_factor'])==Decimal('2'),'FROZEN_QQQ_SPLIT')
    seal_hash=seal(root/'candidates',artifacts);read_sealed(root/'candidates',seal_hash)
    report={'schema':'qqq.alternative-full-validation.v1','inputHashes':inputs,'sourceFacts':source_facts,'dividendChecks':sum(a['expectedKnownDividends'] for a in audits),'qqqSplitChecks':1,'totalKnownEventChecks':1+sum(a['expectedKnownDividends'] for a in audits),'SPYEmptySplitObservation':alpha['A004']['data']==[],'SPYSplitCompletenessProven':False,'actions':audits,'candidateManifestSHA256':seal_hash,'selection':{'preferredDateCandidates':{a['symbol']:a['provider'] for a in artifacts},'qualifiedPrimarySource':None,'selectionQualified':False,'reason':'event evidence only; raw OHLCV, lineage, rights, complete actions/calendar and original gates not accepted'},'TiingoValidationPerformed':False,'QQQ1Accepted':False}
    write_private(root/'audit.json',canonical(report));return report
