"""Extend the accepted rule-calendar toolchain without shadowing stdlib calendar."""
import sys,json,hashlib,tarfile,traceback,os
from pathlib import Path
sys.path.insert(0,'/usr/lib/python3/dist-packages')
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research')
from deep_free_calendar import verify_system_pytz,install_wheels
ROOT=Path('/work');sha=lambda b:hashlib.sha256(b).hexdigest()
def main():
 m=json.loads(Path('/repo/docs/audits/qqq-research/711_CURRENT_DELTA_CALENDAR_INPUTS.json').read_text());received=set();total=0
 with tarfile.open(fileobj=sys.stdin.buffer,mode='r|') as t:
  for item in t:
   assert item.isfile() and item.name in m['files'] and item.name not in received
   f=m['files'][item.name];total+=item.size;assert total<80*1024*1024 and item.size==f['bytes'];b=t.extractfile(item).read();assert sha(b)==f['sha256'];(ROOT/item.name).write_bytes(b);received.add(item.name)
 assert received==set(m['files'])
 r=json.loads((ROOT/'registry.json').read_text());verify_system_pytz(r['systemPytzBinding']);install_wheels(r,ROOT,ROOT/'site')
 os.environ['OPENBLAS_NUM_THREADS']='1';sys.path.insert(0,str(ROOT/'site'));import exchange_calendars as xc
 assert xc.__version__=='4.13.2';cal=xc.get_calendar('XNYS',start='2025-09-01',end='2027-04-30');rows=[]
 for day,v in cal.schedule.iterrows():
  op,cl=v['open'],v['close'];on,cn=op.tz_convert('America/New_York'),cl.tz_convert('America/New_York')
  rows.append({'date':day.strftime('%Y-%m-%d'),'openUTC':op.isoformat(),'closeUTC':cl.isoformat(),'openNY':on.isoformat(),'closeNY':cn.isoformat(),'earlyClose':cn.hour<16})
 ds=[x['date'] for x in rows];assert ds==sorted(set(ds)) and '2026-11-20' in ds and '2026-11-21' not in ds and '2026-11-26' not in ds and '2027-01-01' not in ds
 old=[json.loads(x) for x in (ROOT/'old-calendar.jsonl').read_bytes().splitlines()];a={x['date']:x for x in old if x['date']>=m['begin']};b={x['date']:x for x in rows if x['date']<='2026-11-11'};assert a==b
 raw=(''.join(json.dumps(x,sort_keys=True,separators=(',',':'))+'\n' for x in rows)).encode();(ROOT/'sessions.jsonl').write_bytes(raw)
 out={'state':'GENERATED_RESEARCH_RULE_CALENDAR_EXTENDED','calendar':'XNYS','library':'exchange_calendars4.13.2','scope':'2025-09-01..2027-04-30','sha256':sha(raw),'sessions':len(rows),'oldOverlapExactMatch':True,'newDownloads':0,'officialNasdaqCompleteCertification':False,'scheduledHolidayCorroborationPending':True,'futureUnexpectedClosuresNotGuaranteed':True}
 (ROOT/'calendar-result.json').write_text(json.dumps(out,indent=2)+'\n');(ROOT/'stdout.log').write_text(json.dumps(out)+'\n');(ROOT/'stderr.log').write_text('');print(json.dumps(out))
if __name__=='__main__':
 try:main()
 except Exception:
  (ROOT/'stderr.log').write_text(traceback.format_exc());raise
