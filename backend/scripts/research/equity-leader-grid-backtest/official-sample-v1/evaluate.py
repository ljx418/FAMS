"""Offline-only directory selection. A directory entry never qualifies an economic fact."""
from pathlib import Path
import datetime,hashlib,json,os,re,sys
from urllib.parse import urlsplit

def select(raw,plan):
 def pairs(xs):
  d={}
  for k,v in xs:
   if k in d:raise ValueError('duplicate_key')
   d[k]=v
  return d
 data=json.loads(raw,object_pairs_hook=pairs)
 if not isinstance(data,dict) or data.get('hasMore') is not False:raise ValueError('incomplete_or_non_directory_response')
 rows=data.get('announcements')
 if not isinstance(rows,list) or len(rows)>30:raise ValueError('directory_rows_invalid')
 out=[]
 for r in rows:
  if not isinstance(r,dict) or r.get('secCode')!='600482':continue
  title=re.sub('<[^>]*>','',str(r.get('announcementTitle','')))
  if not all(k in title for k in ('权益分派','实施公告')) or any(k in title for k in ('更正','取消')):continue
  stamp=r.get('announcementTime')
  if type(stamp) is not int:raise ValueError('missing_publication_timestamp')
  date=datetime.datetime.fromtimestamp(stamp/1000,datetime.timezone(datetime.timedelta(hours=8))).date().isoformat()
  if not '2024-11-01'<=date<='2024-11-22':continue
  path=r.get('adjunctUrl','');u=urlsplit('https://static.cninfo.com.cn/'+path.lstrip('/'))
  if not re.fullmatch(plan['pdfSelection']['pathRegex'],u.path) or u.query or u.fragment or u.netloc!='static.cninfo.com.cn':raise ValueError('unsafe_adjunct_path')
  out.append({'symbol':'600482','title':title,'publishedDate':date,'announcementTime':stamp,'announcementId':str(r.get('announcementId','')),'url':u.geturl(),'metadataSizeUnverified':r.get('adjunctSize'),'originalRow':r,'economicFactQualified':False})
 return sorted(out,key=lambda r:(r['announcementTime'],r['announcementId']))[:2]

def main():
 assert os.environ.get('FAMS_RESEARCH_SANDBOX')=='offline-v1';w=Path('/work');n=int(sys.stdin.buffer.readline(32));assert 0<n<=262144;raw=sys.stdin.buffer.read(n);assert len(raw)==n
 plan=json.loads((Path('/repo/docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/1246_OFFICIAL_SAMPLE_REQUEST_PLAN.json')).read_bytes());out={'rawSha256':hashlib.sha256(raw).hexdigest(),'economicDataReady':False,'newEconomicRuns':0}
 try:out.update(state='DIRECTORY_QUALIFIED_METADATA_ONLY',selected=select(raw,plan))
 except Exception as e:out.update(state='DIRECTORY_UNQUALIFIED',selected=[],error=type(e).__name__+':'+str(e))
 with (w/'directory-selection.json').open('x') as f:json.dump(out,f,ensure_ascii=False,indent=2)
 print(json.dumps(out,ensure_ascii=False));return 0 if out['state']=='DIRECTORY_QUALIFIED_METADATA_ONLY' else 2
if __name__=='__main__':raise SystemExit(main())
