"""Exact four-source intake; only selected QQQ O/C are numeric inputs."""
import csv,hashlib,io,json,stat,zipfile
from datetime import date
from decimal import Decimal
from pathlib import PurePosixPath
from engine import require,D,iso

START='2014-01-02';END='2015-12-31';MEMBER='QQQ_day_none_2003-09-10_2015-12-31.csv'
def sha(b):return hashlib.sha256(b).hexdigest()
def project(raws,identities):
    require(set(raws)==set(identities),'INPUT_SET')
    for name,raw in raws.items():require(sha(raw)==identities[name]['sha256'] and len(raw)==identities[name]['bytes'],'INPUT_HASH')
    with zipfile.ZipFile(io.BytesIO(raws['prices.zip'])) as z:
        infos=z.infolist();names=[x.filename for x in infos];require(len(names)==len(set(names)) and 0<len(names)<=16,'ZIP_MEMBERS')
        require(MEMBER in names and sum(x.file_size for x in infos)<=64*1024*1024,'ZIP_SIZE_OR_MEMBER')
        for info in infos:
            p=PurePosixPath(info.filename);require(not p.is_absolute() and '..' not in p.parts and '\\' not in info.filename and not stat.S_ISLNK(info.external_attr>>16) and not info.flag_bits&1,'ZIP_UNSAFE')
            require(info.file_size<=max(1,info.compress_size)*200,'ZIP_RATIO')
        reader=csv.DictReader(io.StringIO(z.read(MEMBER).decode('utf-8-sig')));require({'date','open','close'}<=set(reader.fieldnames),'PRICE_FIELDS');prices=[]
        for r in reader:
            if START<=r['date']<=END:
                iso(r['date']);require(D(r['open'])>0 and D(r['close'])>0,'PRICE_NOT_POSITIVE');prices.append({k:r[k] for k in ('date','open','close')})
    dates=[p['date'] for p in prices];require(dates==sorted(set(dates)) and dates and dates[0]==START and dates[-1]==END,'PRICE_DATES')
    calendar=[json.loads(b)['date'] for b in raws['calendar.jsonl'].splitlines() if b];sessions=[d for d in calendar if START<=d<=END]
    require(sessions==sorted(set(sessions)) and dates==sessions,'PRICE_CALENDAR_EXACT_SET')
    source=json.loads(raws['actions.json']);require(source['knownEventsOnlyNotCompletenessProof'] and source['QQQ1Accepted'] is False,'ACTION_SOURCE_SCOPE');dividends=[]
    for r in source['rows']:
        if r['symbol']=='QQQ' and START<=r['exDate']<=END:
            require(r['currency'] in ('USD','USD_CANDIDATE_BASIS_PENDING') and D(str(r['amount']))>0,'ACTION_FIELDS');iso(r['exDate']);require(r['exDate'] in dates,'EX_SESSION')
            pay=r['paymentDate']
            if pay is not None:iso(pay);require(pay>=r['exDate'],'PAY_BEFORE_EX_UNSUPPORTED')
            dividends.append({'id':'QQQ:DIV:'+r['exDate'],'symbol':'QQQ','currency':'USD','ex_date':r['exDate'],'amount':str(r['amount']),'payment_date':pay,'record_date':r['recordDate'],'field_sources':r['fieldSources'],'source_record':r})
    dividends.sort(key=lambda e:(e['ex_date'],e['id']));require(len({d['id'] for d in dividends})==len(dividends),'DUPLICATE_DIVIDEND')
    split=json.loads(raws['split-receipt.json']);require(split['symbol']=='QQQ' and split['verdict']=='ACCEPTED' and split['acceptedScope']=='INDEPENDENT_ISSUER_SPLIT_FACT_COMPONENT_ONLY','SPLIT_SOURCE')
    require(not START<=split['issuerEffectedDate']<=END,'NEW_SPLIT_REQUIRES_EXPLICIT_CATALOG')
    return {'schema':'fams.qqq.g1.projected.v1','symbol':'QQQ','currency':'USD','start':START,'end':END,'prices':prices,'sessions':sessions,'dividends':dividends,'splits':[],
            'source_identities':{k:{'sha256':v['sha256'],'bytes':v['bytes']} for k,v in sorted(identities.items())},
            'assumptions':{'event_model':'LISTED_CATALOG_CONDITIONAL','event_completeness_proven':False,'unmodelled_event_effect':'unquantified','price_basis':'VENDOR_DECLARED_NONE_DAILY_OC','currency_basis':'USD_RESEARCH_PROFILE_NOT_FORMAL_CSV_UNIT_QUALIFICATION','execution_price_assumption':'VENDOR_SESSION_BAR_NOT_VERIFIED_RTH','cash_amount_basis':'LISTED_CANDIDATE_USD_PER_SHARE_ASSUMPTION_NOT_FORMAL_QUALIFICATION','receivables':'NOMINAL_UNDISCOUNTED_NO_WRITEOFF_OR_INTEREST','historical_venue_and_early_close_fully_verified':False,'formal_price_qualification':False,'QQQ1Accepted':False,'QQQ2Activated':False},
            'known_split_receipt':{'sha256':identities['split-receipt.json']['sha256'],'issuerEffectedDate':split['issuerEffectedDate'],'window_applied':False,'original_ledger_application_allowed':split['ledgerApplicationAllowed']}}
