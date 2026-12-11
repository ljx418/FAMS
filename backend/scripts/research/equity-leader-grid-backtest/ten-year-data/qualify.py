"""Offline raw-table evidence projection. Never a full economic admission gate."""
import argparse
import datetime
from decimal import Decimal, InvalidOperation
import hashlib
from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re

def digest(b):return hashlib.sha256(b).hexdigest()
def require(value,reason):
    if not value:raise ValueError(reason)
def work_path(value):
    p=Path(value).absolute();require(p!=Path('/work') and Path('/work') in p.parents,'work_path_required')
    for a in [p,*p.parents]:require(not a.is_symlink(),'symlink_input')
    return p
def number(value):
    s=value.strip().replace(',','')
    if s in ('','--','-','—','暂无','不适用'):return None
    try:
        x=Decimal(s);return x if x.is_finite() and x>=0 else None
    except InvalidOperation:return None
def date(value):
    s=value.strip().replace('/','-')
    if re.fullmatch(r'\d{4}-\d{2}-\d{2} 00:00:00',s):s=s[:10]
    try:return s if datetime.date.fromisoformat(s).isoformat()==s else None
    except ValueError:return None

class Tables(HTMLParser):
    def __init__(self):super().__init__(convert_charrefs=True);self.stack=[];self.tables=[]
    def handle_starttag(self,tag,attrs):
        if tag=='table':self.stack.append({'attributes':dict(attrs),'rows':[],'row':None,'cell':None})
        elif self.stack:
            t=self.stack[-1]
            if tag=='tr':t['row']=[]
            elif tag in ('td','th') and t['row'] is not None:t['cell']={'text':[],'attributes':dict(attrs)}
            elif tag=='br' and t['cell'] is not None:t['cell']['text'].append(' ')
    def handle_data(self,text):
        if self.stack and self.stack[-1]['cell'] is not None:self.stack[-1]['cell']['text'].append(text)
    def handle_endtag(self,tag):
        if not self.stack:return
        t=self.stack[-1]
        if tag in ('td','th') and t['cell'] is not None:
            c=t['cell'];t['row'].append({'text':re.sub(r'\s+',' ',''.join(c['text'])).strip(),'attributes':c['attributes']});t['cell']=None
        elif tag=='tr' and t['row'] is not None:
            if t['row']:t['rows'].append(t['row'])
            t['row']=None;t['cell']=None
        elif tag=='table':self.tables.append(self.stack.pop())

def column(headers,patterns):
    matches=[i for i,h in enumerate(headers) if any(re.search(p,h) for p in patterns)]
    return matches[0] if len(matches)==1 else None
def decode(raw):
    head=raw[:4096].decode('ascii','ignore').lower()
    declared=re.search(r'charset\s*=\s*["\']?\s*([a-z0-9_-]+)',head)
    order=['gb18030','utf-8'] if declared and declared[1] in ('gbk','gb2312','gb18030') else ['utf-8','gb18030']
    for encoding in order:
        try:return raw.decode(encoding),encoding
        except UnicodeDecodeError:pass
    raise ValueError('unknown_encoding')

def dividend_header_projection(table):
    """Flatten only the observed explicit three-child dividend span, not arbitrary spans.

    The raw two header rows remain evidence. The per10 label applies ONLY to the
    three children of that span; it never leaks into another column or table.
    """
    for i,parent in enumerate(table['rows'][:-1]):
        spans=[c for c in parent if c['attributes'].get('colspan')=='3' and re.fullmatch(r'分红方案\(每10股\)',c['text'])]
        if len(spans)!=1 or not any(c['text']=='公告日期' for c in parent):continue
        child=table['rows'][i+1]
        if [c['text'] for c in child]!=['送股(股)','转增(股)','派息(税前)(元)']:continue
        if any(c['attributes'].get('colspan','1')!='1' or c['attributes'].get('rowspan','1')!='1' for c in child):continue
        valid=all((c is spans[0]) or (c['attributes'].get('colspan','1')=='1' and c['attributes'].get('rowspan')=='2') for c in parent)
        if not valid:continue
        expanded=[]
        for c in parent:
            if c is spans[0]:expanded.extend({'text':d['text']+' '+c['text'],'attributes':{}} for d in child)
            else:expanded.append({'text':c['text'],'attributes':{}})
        return {**table,'rows':table['rows'][:i]+[expanded]+table['rows'][i+2:],'originalHeaderRows':[[c['text'] for c in r] for r in (parent,child)],'projection':'explicit_dividend_colspan3_per10_only'}
    return table

def classify(raw,metadata):
    status=metadata.get('httpStatus');request=metadata['request'];symbol=request['symbol']
    result={'requestId':request['id'],'requestAttempt':request['attempt'],'symbol':symbol,'rawSha256':digest(raw),'httpStatus':status,'rawBytes':len(raw),'sourceMode':metadata.get('mode','unknown'),'economicReady':False,'completeActionDomainProven':False,'sampleQualified':False,'realSampleQualified':False,'providerMayContinue':False,'transportRetryMayBeConsidered':False,'events':[],'issues':[]}
    if status in (401,403,407,429):result.update(state='PROVIDER_STOP',reason='HTTP_AUTH_OR_RATE_LIMIT');return result
    if metadata.get('state')!='RAW_CAPTURED_UNQUALIFIED':
        result.update(state='CAPTURE_FAILED',reason=metadata.get('error','capture_failed'),transportRetryMayBeConsidered=status is None and request['attempt']<2);return result
    require(len(raw)==metadata['bytes'] and digest(raw)==metadata['sha256'],'capture_body_identity')
    if raw.startswith(b'%PDF'):
        result.update(state='OFFICIAL_PDF_CAPTURED_NEEDS_OFFLINE_EXTRACTION',providerMayContinue=True,reason='original_bytes_are_not_parsed_action_facts');return result
    text,encoding=decode(raw);result['encoding']=encoding
    if re.search(r'captcha|验证码|人机验证|访问验证|访问过于频繁|waf\s*(?:error|block|\.tencent)|access\s+denied',text,re.I):
        result.update(state='PROVIDER_STOP',reason='OFFLINE_CHALLENGE_OR_DENIAL_PAGE');return result
    if not re.search(r'(?<!\d)'+re.escape(symbol)+r'(?!\d)',text):result.update(state='UNVERIFIED_BODY',reason='symbol_not_bound_in_body');return result
    parser=Tables();parser.feed(text);table_notes=[]
    for original_table in parser.tables:
        table=dividend_header_projection(original_table)
        header_index=None;kind=None
        for i,row in enumerate(table['rows']):
            joined=' '.join(c['text'] for c in row)
            if '公告日期' in joined and all(w in joined for w in ['送股','转增','派息']):header_index=i;kind='DIVIDEND';break
            if '公告日期' in joined and '配股' in joined and ('配股价' in joined or '配股价格' in joined):header_index=i;kind='RIGHTS';break
        if header_index is None:continue
        header_cells=table['rows'][header_index];headers=[c['text'] for c in header_cells]
        def scale_at(at):
            if at is None:return None
            h=headers[at]
            per10=bool(re.search(r'(?<!\d)10股',h));per1='每股' in h
            if per10 and per1:return None
            if per10:return Decimal(10)
            if per1:return Decimal(1)
            return None
        header_ambiguous=any(c['attributes'].get('colspan','1')!='1' or c['attributes'].get('rowspan','1')!='1' for c in header_cells)
        columns={'announcementDate':column(headers,['公告日期']),'exDate':column(headers,['除权除息日','除权日']),'recordDate':column(headers,['股权登记日']),'listingDate':column(headers,['红股上市日','配股上市日']),'status':column(headers,['进度'])}
        if kind=='DIVIDEND':columns.update(bonus=column(headers,['送股']),reserve=column(headers,['转增']),cash=column(headers,['派息']))
        else:columns.update(ratio=column(headers,['配股方案','配股比例']),price=column(headers,['配股价格','配股价']),paymentStart=column(headers,['缴款起始日']),paymentEnd=column(headers,['缴款终止日']))
        scales={key:scale_at(columns.get(key)) for key in (('bonus','reserve','cash') if kind=='DIVIDEND' else ('ratio',))}
        table_notes.append({'kind':kind,'headers':headers,'originalHeaderRows':table.get('originalHeaderRows'),'projection':table.get('projection'),'perColumnDenominator':{key:str(v) if v is not None else None for key,v in scales.items()},'headerAmbiguous':header_ambiguous})
        for row in table['rows'][header_index+1:]:
            values=[c['text'] for c in row]
            if not values or not date(values[0]):continue
            if len(values)!=len(headers) or header_ambiguous or any(c['attributes'].get('colspan','1')!='1' or c['attributes'].get('rowspan','1')!='1' for c in row):
                result['issues'].append({'reason':'ambiguous_row_or_header_width','kind':kind,'originalRow':values});continue
            def value(key):
                at=columns.get(key);return values[at] if at is not None else ''
            ex=date(value('exDate'));record=date(value('recordDate'));announcement=date(value('announcementDate'))
            event={'kind':kind,'symbol':symbol,'announcementDate':announcement,'exDate':ex,'recordDate':record,'listingDate':date(value('listingDate')),'originalHeaders':headers,'originalRow':values,'unitEvidence':{key:'EXPLICIT_COLUMN_PER_'+str(v) if v is not None else 'UNPROVEN' for key,v in scales.items()},'informationTimeProven':False,'completeActionDomainProven':False}
            event['originalHeaderRows']=table.get('originalHeaderRows');event['headerProjection']=table.get('projection')
            if kind=='DIVIDEND':
                for key in ('bonus','reserve','cash'):
                    x=number(value(key));scale=scales[key];event[key+'Raw']=value(key);event[key+'PerShare']=str(x/scale) if x is not None and scale is not None else None
                event['status']=value('status');event['implemented']=event['status']=='实施'
                event['eventType']='SHARE_ISSUANCE' if any(number(event[k+'Raw']) is not None and number(event[k+'Raw'])>0 for k in ('bonus','reserve')) else 'CASH_CANDIDATE'
                event['numericFieldsProven']=all(event[k+'PerShare'] is not None for k in ('bonus','reserve','cash'))
            else:
                ratio=number(value('ratio'));price=number(value('price'));scale=scales['ratio'];price_at=columns['price'];price_unit=price_at is not None and bool(re.search(r'元\s*[/／]\s*股|每股.*元',headers[price_at]));event.update(ratioRaw=value('ratio'),ratioPerShare=str(ratio/scale) if ratio is not None and scale is not None else None,priceRaw=value('price'),priceUnitProven=price_unit,pricePerShare=str(price) if price is not None and price_unit else None,paymentStart=date(value('paymentStart')),paymentEnd=date(value('paymentEnd')),status=value('status'),implemented=value('status')=='实施',eventType='RIGHTS',executionSupport='UNPROVEN_NOT_EXECUTED',rightsProcessingRuleProven=False)
                event['numericFieldsProven']=event['ratioPerShare'] is not None and event['pricePerShare'] is not None
            event['dateOrderValid']=bool(ex and record and record<=ex and announcement and announcement<=ex)
            event['sampleFieldsQualified']=bool(event['implemented'] and event['numericFieldsProven'] and event['dateOrderValid'])
            if kind=='RIGHTS':event['sampleFieldsQualified']=bool(event['sampleFieldsQualified'] and event['paymentStart'] and event['paymentEnd'] and event['listingDate'] and record<=event['paymentStart']<=event['paymentEnd']<=event['listingDate'])
            event['fieldParseQualified']=event['sampleFieldsQualified']
            if kind=='RIGHTS':event['sampleFieldsQualified']=event['sampleFieldsQualified'] and event['rightsProcessingRuleProven']
            if ex and '2016-10-28'<=ex<='2026-10-28':result['events'].append(event)
    anchor=request.get('anchorExDate');expected=request.get('expectedType','')
    def expected_event(e):
        if 'RIGHTS' in expected:return e['kind']=='RIGHTS'
        if 'TRANSFER' in expected:return e['eventType']=='SHARE_ISSUANCE'
        if 'CASH' in expected:return e['kind']=='DIVIDEND' and e['eventType']=='CASH_CANDIDATE' and number(e['cashRaw']) is not None and number(e['cashRaw'])>0
        return False
    selected=[e for e in result['events'] if (anchor is None or e['exDate']==anchor) and expected_event(e)]
    conflicts=[]
    grouped={}
    for e in result['events']:
        key=(e['kind'],e['exDate'],e['recordDate'],e['announcementDate']);economic=tuple(e.get(k) for k in ('bonusPerShare','reservePerShare','cashPerShare','ratioPerShare','pricePerShare','status','listingDate','paymentStart','paymentEnd'))
        grouped.setdefault(key,set()).add(economic)
    for key,values in grouped.items():
        if len(values)>1:conflicts.append({'kind':key[0],'exDate':key[1],'reason':'CONFLICTING_IMPLEMENTED_ROWS_NO_RECONCILIATION'})
    result['conflicts']=conflicts
    result['tables']=table_notes;result['sampleQualified']=not conflicts and any(e['sampleFieldsQualified'] for e in selected)
    result['liveEvidenceChainVerified']=False
    result.update(state='QUALIFIED_SAMPLE_FIELDS_ONLY' if result['sampleQualified'] else 'PARTIAL_OR_UNPROVEN_SAMPLE',providerMayContinue=bool(table_notes),reason=None if result['sampleQualified'] else 'units_event_or_date_evidence_incomplete')
    return result

def main():
    require(os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1','offline_required')
    parser=argparse.ArgumentParser();parser.add_argument('--input',required=True);parser.add_argument('--out',required=True);args=parser.parse_args()
    inp=work_path(args.input);out=work_path(args.out);require(out!=inp and out not in inp.parents,'input_output_overlap');manifest=json.loads(inp.read_text());out.mkdir()
    records=[]
    for row in manifest['files']:
        body=work_path(row['bodyPath']);metadata_path=work_path(row['metadataPath']);meta_bytes=metadata_path.read_bytes();require(digest(meta_bytes)==row['metadataSha256'],'capture_metadata_changed');metadata=json.loads(meta_bytes)
        raw=body.read_bytes() if body.is_file() else b''
        require(digest(raw)==row['sha256'],'raw_manifest_changed');record=classify(raw,metadata)
        # A self-declared mode string is not proof of a real consumed request.
        verified=False
        if metadata.get('mode')=='live' and row.get('liveEvidence'):
            evidence=row['liveEvidence'];objects={}
            for key in ('receipt','consumption'):
                bound=evidence[key];b=work_path(bound['path']).read_bytes();require(digest(b)==bound['sha256'],'live_'+key+'_identity');objects[key]=json.loads(b)
            receipt=objects['receipt'];consumed=objects['consumption'];gate=receipt['gate']
            require(receipt['mode']=='live' and receipt['hostConsumptionRecorded'] is True and gate['authorized'] is True,'live_root_gate')
            require(receipt['request']==metadata['request']==consumed['request']==gate['request'],'live_consumption_request_binding')
            require(receipt['batchId']==metadata['batchId']==consumed['batch'] and gate['jobId']==Path(consumed['jobPath']).name,'live_consumption_job_binding')
            require(receipt['nativeIdentity']==gate['nativeIdentity'] and receipt['sources']==gate['sources'],'live_receipt_gate_binding')
            current=digest(Path(__file__).read_bytes());original=receipt['sources']['backend/scripts/research/equity-leader-grid-backtest/ten-year-data/qualify.py']
            if current!=original:
                revision=manifest['parserRevision'];require(revision['sha256']==current,'parser_revision_identity')
                require(digest(work_path(revision['captureOriginalQualifierPath']).read_bytes())==original,'original_capture_parser_identity')
            record['normalizationSourceSha256']=current;record['captureQualifierSourceSha256']=original
            verified=True
        record['liveEvidenceChainVerified']=verified;record['realSampleQualified']=bool(record['sampleQualified'] and verified)
        records.append(record)
    payload={'state':'OFFLINE_QUALIFICATION_COMPLETE','economicReady':False,'sourceManifestSha256':digest(inp.read_bytes()),'records':records}
    data=(json.dumps(payload,ensure_ascii=False,sort_keys=True)+'\n').encode();(out/'qualification.json').write_bytes(data);(out/'manifest.json').write_text(json.dumps({'qualification.json':{'bytes':len(data),'sha256':digest(data)},'economicReady':False})+'\n');print(json.dumps({'records':len(records),'economicReady':False,'states':[r['state'] for r in records]}),flush=True)

if __name__=='__main__':main()
