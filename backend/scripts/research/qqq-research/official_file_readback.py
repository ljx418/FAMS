"""Offline bounded workbook/format inspection; no execution of embedded content."""
import hashlib
import io
import json
import re
import time
import zipfile
from datetime import datetime
from decimal import Decimal
import xml.etree.ElementTree as ET
from pathlib import Path

NS={'s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}

def workbook(raw):
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        infos=z.infolist()
        if len(infos)>2048 or sum(i.file_size for i in infos)>64*1024*1024 or max(i.file_size for i in infos)>16*1024*1024:
            raise ValueError('workbook decompression bounds')
        shared=[]
        if 'xl/sharedStrings.xml' in z.namelist():
            for item in ET.fromstring(z.read('xl/sharedStrings.xml')).findall('s:si',NS):
                shared.append(''.join(item.itertext()))
        all_matches=[];sheets=[]
        for name in z.namelist():
            if not re.fullmatch(r'xl/worksheets/sheet\d+\.xml',name):continue
            sheet=ET.fromstring(z.read(name));sample=[];count=0
            for row in sheet.findall('s:sheetData/s:row',NS):
                values={}
                for cell in row.findall('s:c',NS):
                    value=cell.find('s:v',NS);text='' if value is None else value.text or ''
                    if cell.get('t')=='s':text=shared[int(text)]
                    elif cell.get('t')=='inlineStr':text=''.join(cell.find('s:is',NS).itertext())
                    values[cell.get('r')]=text
                count+=1
                if len(sample)<5:sample.append(values)
                if any(re.search(r'\bSPY\b',value) for value in values.values()):all_matches.append({'sheet':name,'cells':values})
            sheets.append({'member':name,'row_count':count,'header_samples':sample})
        return {'sheets':sheets,'spy_match_count':len(all_matches),'spy_rows':all_matches,
                'qualification':'UNMAPPED_SOURCE_ROWS_NOT_YET_LEDGER_READY'}


def main():
    path=Path('/work/incoming');end=time.monotonic()+30
    while not (path/'READY').exists():
        if time.monotonic()>end:raise TimeoutError('transfer')
        time.sleep(.05)
    manifest=json.loads((path/'capture.json').read_text());reports=[]
    for i,item in enumerate(manifest['requests']):
        raw=(path/f'{i}.raw').read_bytes();assert hashlib.sha256(raw).hexdigest()==item['sha256'] and len(raw)==item['bytes']
        report={'id':item['id'],'bytes':len(raw),'sha256':item['sha256']}
        if raw.startswith(b'PK'):
            parsed=workbook(raw);(Path('/work')/'spy-source-rows.json').write_text(json.dumps(parsed,indent=2)+'\n')
            normalized=[];seen=set();excluded=0;issues=[]
            for source in parsed['spy_rows']:
                cells={re.sub(r'\d+$','',k):v.strip() for k,v in source['cells'].items()}
                if cells.get('B')!='SPY':continue
                assert cells['C']=='78462F103','SPY CUSIP differs'
                ex=datetime.strptime(cells['D'],'%m/%d/%Y').date().isoformat()
                record=datetime.strptime(cells['E'],'%m/%d/%Y').date().isoformat()
                pay=datetime.strptime(cells['F'],'%m/%d/%Y').date().isoformat()
                if ex>pay or record>pay:issues.append({'type':'DATE_ORDER_CONFLICT','ex_date':ex,'record_date':record,'pay_date':pay,'source':source})
                dividend=Decimal(cells['G']);assert dividend.is_finite() and dividend>=0
                identity=(ex,record,pay,str(dividend),cells.get('H'),cells.get('I'))
                if identity in seen:issues.append({'type':'DUPLICATE_SOURCE_ROW','source':source})
                seen.add(identity)
                if not '1999-01-01'<=ex<='2026-11-11':excluded+=1;continue
                normalized.append({'symbol':'SPY','cusip':cells['C'],'ex_date':ex,'record_date':record,'pay_date':pay,'dividend_usd':str(dividend),'short_term_gain_source':cells.get('H'),'long_term_gain_source':cells.get('I'),'source_sheet':source['sheet'],'raw_sha256':item['sha256']})
            normalized.sort(key=lambda x:x['ex_date'])
            (Path('/work')/'spy-action-source.json').write_text(json.dumps({'role':'OFFICIAL_SOURCE_COMPONENT_NOT_FULL_EVENT_RECONCILIATION','rows':normalized,'excluded_outside_research_dates':excluded,'quality_issues':issues,'qualification':'BLOCKED_SOURCE_CONFLICT' if issues else 'SOURCE_COMPONENT_UNRECONCILED'},indent=2)+'\n')
            report.update(format='xlsx',sheets=parsed['sheets'],spy_match_count=parsed['spy_match_count'],normalized_rows=len(normalized),first_ex_date=normalized[0]['ex_date'] if normalized else None,last_ex_date=normalized[-1]['ex_date'] if normalized else None,outside_research_dates=excluded,quality_issues=issues)
        elif raw.startswith(b'%PDF-'):
            report.update(format='pdf',status='SIGNATURE_VERIFIED_TEXT_NOT_PARSED')
        else:raise ValueError('unexpected file format')
        reports.append(report)
    (Path('/work')/'file-readback.json').write_text(json.dumps({'offline':True,'documents':reports},indent=2)+'\n')
    print(json.dumps({'documents':len(reports),'formats':[r['format'] for r in reports],'spy_rows':reports[0].get('spy_match_count')}))

if __name__=='__main__':main()
