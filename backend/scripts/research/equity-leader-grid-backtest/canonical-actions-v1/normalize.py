"""Offline, lossless event grouping. Candidate groups are never booking authority."""
import argparse
from collections import Counter, defaultdict
from decimal import Decimal, InvalidOperation
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import zipfile

SCOPE='LEADER_CANONICAL_ACTIONS_RUNNER_20261116'
INPUT_SHA='ea8d11eeda2772ab9b280041069acdd958b0f66ecf5104094fab45a275a2aff7'
def sha(b):return hashlib.sha256(b).hexdigest()
def encoded(v):return (json.dumps(v,ensure_ascii=False,sort_keys=True,separators=(',',':'))+'\n').encode()
def require(v,s):
    if not v:raise ValueError(s)
def work(value):
    p=Path(value).absolute();require(Path('/work') in p.parents and '..' not in p.parts,'work_path_required');require(not any(x.is_symlink() for x in [p,*p.parents]),'symlink_not_input');return p
def load_plan(path='/work/inputs.json'):
    require(os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1','offline_only')
    raw=work(path).read_bytes();require(sha(raw)==INPUT_SHA,'input_identity');p=json.loads(raw);require(p['stageId']==SCOPE,'stage_identity')
    for source in p['readonlySources']:require(sha((Path('/repo')/source['path']).read_bytes())==source['sha256'],'accepted_source_changed:'+source['path'])
    return p
def decimals(v):
    if not isinstance(v,str) or not v.strip():return None
    try:
        n=Decimal(v);return format(n.normalize(),'f') if n.is_finite() and n>=0 else None
    except InvalidOperation:return None
def iso(v):
    import datetime
    if not isinstance(v,str):return None
    try:return v if datetime.date.fromisoformat(v).isoformat()==v else None
    except ValueError:return None
def quote_module(plan):
    relative='backend/scripts/research/equity-leader-grid-backtest/action-fields-v1/normalize.py';source=next(x for x in plan['readonlySources'] if x['path']==relative);p=Path('/repo')/relative;require(sha(p.read_bytes())==source['sha256'],'quote_source_changed')
    spec=importlib.util.spec_from_file_location('accepted_quote_intervals',p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
def old_observation(e):
    return {'observationId':'bao:'+e['eventId'],'source':'BAOSTOCK_RETAINED_QUERY','type':'DIVIDEND','symbol':e['symbol'],'recordDate':iso(e['recordDate']),'exDate':iso(e['exDate']),'announcementDate':e['original'].get('dividPlanDate') or None,'status':'PROVIDER_ROW_NOT_IMPLEMENTATION_PROOF','sourceRawSha256':e['source']['sha256'],'sourceLocator':e['source'],'sourceOriginal':e['original'],'fields':{'cashPerShare':{'raw':e['cashPerShareBeforeTax'],'denominator':1},'bonusRatio':{'raw':e['bonusRatio'],'denominator':1},'reserveRatio':{'raw':e['reserveRatio'],'denominator':1},'payDate':{'value':iso(e['payDate'])},'listingDate':{'value':iso(e['shareListingDate'])}},'informationTimeProven':False}
def sina_observation(e,r,index):
    unit=e['unitEvidence'];fields={}
    if e['kind']=='DIVIDEND':
        for name,raw,key in [('cashPerShare','cashRaw','cash'),('bonusRatio','bonusRaw','bonus'),('reserveRatio','reserveRaw','reserve')]:
            fields[name]={'raw':e.get(raw),'denominator':10 if unit.get(key)=='EXPLICIT_COLUMN_PER_10' else 1 if unit.get(key)=='EXPLICIT_COLUMN_PER_1' else None}
    else:
        fields['rightsRatio']={'raw':e['ratioRaw'],'denominator':10 if unit.get('ratio')=='EXPLICIT_COLUMN_PER_10' else None}
        fields['subscriptionPrice']={'raw':e['priceRaw'],'denominator':1 if e['priceUnitProven'] else None}
        fields['paymentStart']={'value':iso(e['paymentStart'])};fields['paymentEnd']={'value':iso(e['paymentEnd'])};fields['allotmentDate']={'value':None}
    if e['kind']=='DIVIDEND':fields['payDate']={'value':None}
    fields['listingDate']={'value':iso(e['listingDate'])}
    return {'observationId':'sina:'+sha(encoded([r['sourceRawSha256'],index,e['kind']])),'source':'SINA_IMPLEMENTED_TABLE' if e['kind']=='DIVIDEND' and e['implemented'] else 'SINA_RIGHTS_TABLE_STATE_UNKNOWN','type':e['kind'],'symbol':e['symbol'],'recordDate':iso(e['recordDate']),'exDate':iso(e['exDate']),'announcementDate':e['announcementDate'],'status':e.get('status') or 'UNKNOWN','sourceRawSha256':r['sourceRawSha256'],'sourceLocator':{'eventIndex':index,'request':r['request']},'sourceOriginal':{'headers':e['originalHeaders'],'headerRows':e.get('originalHeaderRows'),'row':e['originalRow']},'fields':fields,'informationTimeProven':False}
def merge_field(observations,name,quotes):
    variants=[]
    for o in observations:
        item=o['fields'].get(name)
        if item is None:continue
        if 'raw' in item:
            q=quotes.quantization_interval(item['raw'],item['denominator']) if item['denominator'] in (1,10) else None
            variants.append({'observationId':o['observationId'],'raw':item['raw'],'unitDenominator':item['denominator'],'value':q['valuePerShare'] if q else None,'interval':q})
        else:variants.append({'observationId':o['observationId'],'value':item.get('value')})
    known=[v for v in variants if v['value'] is not None]
    if not known:return {'state':'UNKNOWN','variants':variants,'value':None}
    intervals=[v['interval'] for v in known if 'interval' in v]
    if intervals:
        low=max(Decimal(q['lower']) for q in intervals);high=min(Decimal(q['upper']) for q in intervals)
        status='QUANTIZATION_COMPATIBLE' if low<=high else 'SOURCE_CONFLICT'
        # Source originals survive; a compatible display quote is NOT an admitted
        # cash amount. Keep the older observed value where available, no overwrite.
        return {'state':status,'variants':variants,'value':known[0]['value'] if status!='SOURCE_CONFLICT' else None,'overwritesSource':False,'intervalIntersection':{'lower':str(low),'upper':str(high)},'economicAmountAdmitted':False}
    values={v['value'] for v in known};return {'state':'OBSERVED_DATE' if len(values)==1 else 'SOURCE_CONFLICT','variants':variants,'value':known[0]['value'] if len(values)==1 else None,'overwritesSource':False}
def group_observations(observations,quotes):
    grouped=defaultdict(list);ids=set()
    for o in observations:
        require(o['observationId'] not in ids,'duplicate_observation_id');ids.add(o['observationId']);grouped[(o['symbol'],o['type'],o['recordDate'],o['exDate'])].append(o)
    groups=[];mapping=[];duplicates=[]
    for key,rows in sorted(grouped.items(),key=lambda p:encoded(p[0])):
        rows=sorted(rows,key=lambda o:(0 if o['source']=='BAOSTOCK_RETAINED_QUERY' else 1,o['observationId']));gid=sha(encoded([SCOPE,'candidate-key',key]));field_names=sorted({name for o in rows for name in o['fields']});fields={name:merge_field(rows,name,quotes) for name in field_names}
        prior=[r for r in rows if r['source']=='BAOSTOCK_RETAINED_QUERY'];payloads=Counter(sha(encoded(r['sourceOriginal'])) for r in prior)
        if len(prior)>1:
            original_keys={name for r in prior for name in r['sourceOriginal']};different={name:sorted({str(r['sourceOriginal'].get(name)) for r in prior}) for name in sorted(original_keys) if len({str(r['sourceOriginal'].get(name)) for r in prior})>1}
            duplicates.append({'candidateId':gid,'key':key,'sourceObservationIds':[r['observationId'] for r in prior],'sourceRowCount':len(prior),'extraSameKeyRows':len(prior)-1,'classification':'IDENTICAL_PROVIDER_PAYLOAD_ALIASES' if len(payloads)==1 else 'SAME_KEY_PROVIDER_VARIANTS_RETAINED','payloadHashes':dict(payloads),'differingProviderFields':different,'economicEventFullyProven':False})
        implemented=[r for r in rows if r['source']=='SINA_IMPLEMENTED_TABLE'];tranches={(r['announcementDate'],sha(encoded(r['sourceOriginal']))) for r in implemented};conflicts=[name for name,v in fields.items() if v['state']=='SOURCE_CONFLICT']
        state='UNRESOLVED_MULTIPLE_IMPLEMENTATION_ROWS' if len(tranches)>1 else 'SOURCE_CONFLICT' if conflicts else 'OBSERVED_FIELDS_NOT_ECONOMIC_ADMISSION'
        required=['cashPerShare','bonusRatio','reserveRatio'] if key[1]=='DIVIDEND' else ['rightsRatio','subscriptionPrice','paymentStart','paymentEnd','allotmentDate','listingDate']
        def positive(name):
            values=[v.get('value') for v in fields.get(name,{}).get('variants',[])];return any(decimals(v) is not None and Decimal(v)>0 for v in values)
        if key[1]=='DIVIDEND' and positive('cashPerShare'):required.append('payDate')
        if key[1]=='DIVIDEND' and (positive('bonusRatio') or positive('reserveRatio')):required.append('listingDate')
        missing=[name for name in required if fields.get(name,{}).get('value') is None]
        implemented_proven=bool(implemented) if key[1]=='DIVIDEND' else False
        facts_ready=bool(key[2] and key[3] and not missing and not conflicts and len(tranches)<=1 and implemented_proven)
        group={'candidateId':gid,'symbol':key[0],'type':key[1],'recordDate':key[2],'exDate':key[3],'observationIds':[r['observationId'] for r in rows],'sourceRowCount':len(rows),'oldProviderRows':len(prior),'positiveNewKey':not prior,'fields':fields,'requiredFields':required,'missingRequiredFields':missing,'implementationProven':implemented_proven,'conflictingFields':conflicts,'state':state,'bookingAllowed':False,'canonicalFactsReady':facts_ready,'informationTimeProven':False}
        groups.append(group);mapping.extend({'observationId':r['observationId'],'candidateId':gid,'disposition':'PRESERVED_IN_CANDIDATE_GROUP_NOT_ADDITIONAL_PAYOUT'} for r in rows)
    return groups,mapping,duplicates
def normalize_archive(plan,path):
    path=work(path);raw=path.read_bytes();pin=plan['acceptedReadbackArchive'];require(len(raw)==pin['bytes'] and sha(raw)==pin['sha256'],'accepted_archive_identity')
    z=zipfile.ZipFile(path,'r');names=z.namelist();require(len(names)==len(set(names)),'archive_duplicate_member');catalog=json.loads(z.read('binding-manifest.json'));require(catalog['sealedManifestSha256']==plan['acceptedMainManifestSha256'],'archive_seal_binding')
    def read(name):
        require(name in catalog['files'],'unbound_archive_member');b=z.read(name);entry=catalog['files'][name];require(len(b)==entry['bytes'] and len(b)<=8388608 and sha(b)==entry['sha256'],'archive_member_identity');return json.loads(b)
    old_raw=z.read('accepted-input/events.jsonl');pin=catalog['files']['accepted-input/events.jsonl'];require(sha(old_raw)==pin['sha256'],'old_inventory_identity');old=[json.loads(line) for line in old_raw.splitlines()];old=[e for e in old if iso(e['exDate']) and '2016-10-28'<=e['exDate']<='2026-10-28'];require(len(old)==1052,'old_source_row_set_changed')
    observations=[old_observation(e) for e in old];records=read('pdf-and-cached/html-pages.json')
    for name in sorted(names):
        if name.startswith('raw/fresh/') and name.endswith('/normalization.json'):records.append(read(name))
    require(len(records)==100 and {r['request']['symbol'] for r in records}==set(plan['fixedMother']),'fixed100_pages')
    for r in records:
        require(r['sourcePageVerified'] and r['sourceMode']=='live','unverified_source_page')
        for index,event in enumerate(r['record'].get('events',[])):
            if event['kind']=='RIGHTS' or event.get('implemented'):observations.append(sina_observation(event,r,index))
    groups,mapping,duplicates=group_observations(observations,quote_module(plan));div=[g for g in groups if g['type']=='DIVIDEND'];rights=[g for g in groups if g['type']=='RIGHTS'];new=[g for g in div if g['positiveNewKey']]
    require(len(div)==1044 and len(rights)==7 and len(new)==14 and sum(d['extraSameKeyRows'] for d in duplicates)==22,'accepted_event_key_counts_changed')
    report={'stageId':SCOPE,'state':'CANONICAL_CANDIDATES_GROUPED_NO_BOOKING_AUTHORITY','oldTargetSourceRows':len(old),'oldEventKeys':len(div)-len(new),'sameKeyExtraOldRows':sum(d['extraSameKeyRows'] for d in duplicates),'duplicateClassification':dict(Counter(d['classification'] for d in duplicates)),'observations':len(observations),'candidateGroups':len(groups),'dividendCandidateKeys':len(div),'additionalDividendKeys':len(new),'rightsCandidateKeys':len(rights),'sourceRowMapCount':len(mapping),'conflictGroups':sum(bool(g['conflictingFields']) for g in groups),'conflictingFieldCounts':dict(Counter(field for g in groups for field in g['conflictingFields'])),'unknownFieldCounts':dict(Counter(name for g in groups for name,f in g['fields'].items() if f['state']=='UNKNOWN')),'missingRequiredFieldCounts':dict(Counter(name for g in groups for name in g['missingRequiredFields'])),'groupsWithLocallyReadyFields':sum(g['canonicalFactsReady'] for g in groups),'canonicalFactsReady':all(g['canonicalFactsReady'] for g in groups),'realEconomicPolicyReady':False,'newEconomicRuns':0,'newNetwork':0,'sourceArchiveSha256':sha(raw)}
    return {'observations':observations,'groups':groups,'mapping':mapping,'sameKeyOldRows':duplicates,'newDividendKeys':new,'rightsKeys':rights,'report':report}
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--archive',default='/work/archive.zip');parser.add_argument('--out',required=True);a=parser.parse_args();plan=load_plan();result=normalize_archive(plan,a.archive);out=work(a.out);out.mkdir()
    for name,rows in result.items():
        p=out/(name+'.json' if name=='report' else name+'.jsonl');p.write_bytes(encoded(rows) if name=='report' else b''.join(encoded(row) for row in rows))
    files={p.name:{'bytes':p.stat().st_size,'sha256':sha(p.read_bytes())} for p in out.iterdir() if p.is_file()};(out/'manifest.json').write_bytes(encoded({'stageId':SCOPE,'inputSha256':INPUT_SHA,'files':files}));print(json.dumps(result['report'],ensure_ascii=False),flush=True)
if __name__=='__main__':main()
