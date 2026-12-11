"""Offline pinned dependency lock, safe wheel extraction and US-calendar candidate."""
import argparse
import base64
import csv
import hashlib
import importlib.metadata
import importlib.util
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import sys
import zipfile


def sha(data):return hashlib.sha256(data).hexdigest()
def norm(name):return name.lower().replace('_','-').replace('.','-')
def version(value):return tuple(int(x) for x in re.findall(r'\d+',value))


def system_pytz_binding():
    distribution=importlib.metadata.distribution('pytz')
    package=Path(importlib.util.find_spec('pytz').origin).parent
    metadata=Path(distribution._path)
    files={};visited=set();total=0
    roots=[package,metadata]
    # Debian's pytz also consults system zoneinfo instead of bundled resources.
    if Path('/usr/share/zoneinfo').is_dir():roots.append(Path('/usr/share/zoneinfo'))
    for base in roots:
        for current,dirs,names in os.walk(base,followlinks=True):
            resolved=Path(current).resolve()
            assert resolved.is_relative_to('/usr')
            if resolved in visited:dirs[:]=[];continue
            visited.add(resolved)
            for name in sorted(names):
                path=Path(current)/name;target=path.resolve()
                if path.is_symlink() and (not target.is_relative_to('/usr') or not target.is_file()):
                    # System-local timezone is deliberately absent from this sandbox;
                    # pytz excludes localtime and this generator uses explicit NY/UTC.
                    assert str(path)=='/usr/share/zoneinfo/localtime'
                    files[str(path)]={'resolvedPath':str(target),'symlink':os.readlink(path),
                        'unavailableOutsideSandbox':True}
                    continue
                assert target.is_relative_to('/usr') and target.is_file()
                data=path.read_bytes();total+=len(data)
                assert total<=33554432 and len(files)<10000
                files[str(path)]={'resolvedPath':str(target),'bytes':len(data),'sha256':sha(data)}
    assert files
    manifest=[{'path':p,**v} for p,v in sorted(files.items())]
    return {'name':'pytz','version':distribution.version,'source':'read-only system /usr distribution',
        'roots':[str(p) for p in roots],'files':manifest,
        'treeSHA256':sha(json.dumps(manifest,sort_keys=True,separators=(',',':')).encode())}


def verify_system_pytz(expected):
    actual=system_pytz_binding()
    assert actual==expected,'system pytz distribution drift'
    return actual
def compare(left,op,right):
    n=max(len(left),len(right));a=left+(0,)*(n-len(left));b=right+(0,)*(n-len(right))
    return {'>=':a>=b,'<=':a<=b,'>':a>b,'<':a<b,'==':a==b,'!=':a!=b}[op]


def active_requirement(text):
    body,sep,marker=text.partition(';')
    if sep:
        if re.fullmatch(r'\s*extra\s*==\s*[\"\'][^\"\']+[\"\']\s*',marker):return None
        m=re.fullmatch(r'\s*python_version\s*(>=|<=|==|!=|<|>)\s*[\"\']([\d.]+)[\"\']\s*',marker)
        if not m:raise ValueError('unsupported dependency marker: '+marker)
        if not compare(sys.version_info[:2],m[1],version(m[2])):return None
    m=re.fullmatch(r'\s*([A-Za-z0-9_.-]+)\s*(.*?)\s*',body)
    if not m:raise ValueError('dependency syntax')
    return norm(m[1]),m[2].strip('() ')


def satisfies(actual,spec):
    for term in spec.split(','):
        if not term.strip():continue
        wildcard=re.fullmatch(r'\s*(==|!=)\s*([\d.]+)\.\*\s*',term)
        if wildcard:
            prefix=version(wildcard[2]);matches=version(actual)[:len(prefix)]==prefix
            if (matches if wildcard[1]=='!=' else not matches):return False
            continue
        m=re.fullmatch(r'\s*(>=|<=|==|!=|<|>)\s*([\d.]+(?:post\d+)?)\s*',term)
        if not m:raise ValueError('unsupported version constraint: '+term)
        if not compare(version(actual),m[1],version(m[2])):return False
    return True


def lock(metadata_dir):
    packages={};available={'pytz':importlib.metadata.version('pytz')}
    for p in sorted(Path(metadata_dir).glob('*.raw')):
        d=json.loads(p.read_text());info=d['info'];name=info['name'];key=norm(name)
        assert key not in {norm(k) for k in packages}
        assert satisfies('.'.join(map(str,sys.version_info[:3])),info.get('requires_python') or '')
        wheels=[u for u in d['urls'] if not u.get('yanked') and u['filename'].endswith('.whl') and
            (u['filename'].endswith(('-py3-none-any.whl','-py2.py3-none-any.whl')) or
             ('-cp312-cp312-manylinux' in u['filename'] and 'x86_64' in u['filename']))]
        assert wheels,name
        u=sorted(wheels,key=lambda x:x['filename'])[0]
        license=info.get('license_expression') or info.get('license') or ''
        classifiers=[c for c in info.get('classifiers') or [] if c.startswith('License')]
        assert any(x in license+' '.join(classifiers) for x in ('Apache','BSD','MIT','Python Software Foundation')),name
        deps=[r for text in info.get('requires_dist') or [] if (r:=active_requirement(text)) is not None]
        canonical='exchange_calendars' if key=='exchange-calendars' else ('korean_lunar_calendar' if key=='korean-lunar-calendar' else name)
        packages[canonical]={'name':name,'version':info['version'],'artifactURL':u['url'],
            'artifactSHA256':u['digests']['sha256'],'artifactBytes':u['size'],'filename':u['filename'],
            'license':license,'licenseClassifiers':classifiers,'licenseReviewed':True,
            'runtimeDependencyApproved':False,'requiresDist':info.get('requires_dist') or [],
            'activeDependencies':deps,'metadataSHA256':sha(p.read_bytes()),'inputFilename':p.name}
        available[key]=info['version']
    assert len(packages)<=12 and sum(p['artifactBytes'] for p in packages.values())<=201326592
    graph={norm(k):p['activeDependencies'] for k,p in packages.items()}
    visited=set();pending=['exchange-calendars']
    while pending:
        key=pending.pop()
        if key in visited:continue
        visited.add(key)
        for dep,spec in graph.get(key,[]):
            assert dep in available and satisfies(available[dep],spec),(key,dep,spec)
            pending.append(dep)
    assert set(available)==visited,(set(available)-visited,visited-set(available))
    for p in packages.values():p['runtimeDependencyApproved']=True
    return {'state':'LOCKED_READY_FOR_WHEELS','packages':packages,'systemPytzVersion':available['pytz'],
        'systemPytzBinding':system_pytz_binding(),
        'runtimeClosure':sorted(visited),'wheelBytes':sum(p['artifactBytes'] for p in packages.values()),
        'softwareLicenseScope':'metadata reviewed; preserve and inspect exact wheel notices before loading'}


def install_wheels(registry,wheels_dir,site):
    root=Path(site);root.mkdir();expanded=0;count=0;notices=[]
    for name,p in registry['packages'].items():
        raw=(Path(wheels_dir)/p['filename']).read_bytes()
        assert len(raw)==p['artifactBytes'] and sha(raw)==p['artifactSHA256'],name
        with zipfile.ZipFile(io.BytesIO(raw)) as z:
            members=z.infolist();names=[m.filename for m in members]
            assert len(names)==len(set(names)) and len(names)<=20000
            assert sum(m.file_size for m in members)<=536870912
            records=[n for n in names if n.endswith('.dist-info/RECORD')];assert len(records)==1
            record={r[0]:r[1:] for r in csv.reader(io.StringIO(z.read(records[0]).decode()))}
            for m in members:
                path=PurePosixPath(m.filename)
                assert not path.is_absolute() and '..' not in path.parts and '\\' not in m.filename
                assert not stat.S_ISLNK(m.external_attr>>16) and not m.flag_bits&1
                assert not m.filename.endswith('.pth') and not any(x.endswith('.data') for x in path.parts)
                if m.is_dir():continue
                data=z.read(m);expanded+=len(data);count+=1
                assert expanded<=1073741824 and count<=30000
                assert m.filename in record
                digest,size=record[m.filename]
                if digest:
                    kind,encoded=digest.split('=',1);assert kind=='sha256'
                    assert base64.urlsafe_b64encode(hashlib.sha256(data).digest()).rstrip(b'=').decode()==encoded
                    assert len(data)==int(size)
                else:assert m.filename==records[0]
                target=root/str(path);target.parent.mkdir(parents=True,exist_ok=True)
                with target.open('xb') as f:f.write(data)
                if any(t in path.name.lower() for t in ('license','copying','notice')):
                    notices.append({'package':name,'path':str(path),'sha256':sha(data)})
    assert notices
    return {'files':count,'expandedBytes':expanded,'licenseNotices':notices}


def validate_calendar(rows):
    dates=[r['date'] for r in rows];assert dates==sorted(set(dates))
    lookup={r['date']:r for r in rows}
    closed=['2001-09-11','2001-09-12','2001-09-13','2001-09-14','2004-06-11','2007-01-02',
        '2012-10-29','2012-10-30','2018-12-05','2025-01-09']
    assert all(d not in lookup for d in closed)
    assert lookup['2014-01-02']['openNY'][11:16]=='09:30'
    for d in ('2014-12-24','2025-07-03'):assert lookup[d]['closeNY'][11:16]=='13:00'
    for d,h in [('2006-03-31','14:30'),('2006-04-03','13:30'),('2007-03-09','14:30'),('2007-03-12','13:30')]:
        assert lookup[d]['openUTC'][11:16]==h
    for r in rows:
        assert r['date']>='1999-01-01' and r['date']<='2026-11-11'
        assert r['openUTC']<r['closeUTC'] and r['openNY'][11:16]=='09:30'
        assert r['closeNY'][11:16] in ('13:00','16:00')
    return {'closedDatesChecked':closed,'DSTChecked':True,'earlyCloseChecked':True}


def generate(registry,wheels_dir,output):
    pytz=verify_system_pytz(registry['systemPytzBinding'])
    out=Path(output);out.mkdir();install=install_wheels(registry,wheels_dir,out/'site')
    os.environ['OPENBLAS_NUM_THREADS']='1';sys.path.insert(0,str(out/'site'))
    import exchange_calendars as xcals
    assert xcals.__version__=='4.13.2'
    c=xcals.get_calendar('XNYS',start='1999-01-01',end='2026-11-11')
    assert c.is_session('2014-01-02') and not c.is_session('2025-01-09')
    rows=[]
    for day,row in c.schedule.iterrows():
        op,cl=row['open'],row['close'];on,cn=op.tz_convert('America/New_York'),cl.tz_convert('America/New_York')
        rows.append({'date':day.strftime('%Y-%m-%d'),'openUTC':op.isoformat(),'closeUTC':cl.isoformat(),
            'openNY':on.isoformat(),'closeNY':cn.isoformat(),'earlyClose':cn.hour<16})
    checks=validate_calendar(rows)
    bad=[dict(r) for r in rows];bad[0]['openNY']='1999-01-04T01:00:00-05:00'
    try:validate_calendar(bad)
    except AssertionError:pass
    else:raise AssertionError('negative calendar accepted')
    payload=('\n'.join(json.dumps(r,sort_keys=True,separators=(',',':')) for r in rows)+'\n').encode()
    (out/'sessions.jsonl').write_bytes(payload)
    result={'status':'GENERATED_RULE_CALENDAR_CANDIDATE','libraryVersion':xcals.__version__,'exchange':'XNYS',
        'rows':len(rows),'first':rows[0]['date'],'last':rows[-1]['date'],'sha256':sha(payload),
        'earlyCloseRows':sum(r['earlyClose'] for r in rows),'checks':checks,'install':install,
        'actualExchangeHistoryQualified':False,'note':'official exceptional-date corroboration separate; XNYS does not by itself prove NASDAQ identity',
        'systemPytzTreeSHA256':pytz['treeSHA256'],
        'QQQ1Accepted':False,'QQQ2Activated':False}
    (out/'calendar-result.json').write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps({k:v for k,v in result.items() if k!='install'}))


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('mode',choices=['lock','generate']);p.add_argument('--input',required=True);p.add_argument('--wheels');p.add_argument('--output',required=True)
    a=p.parse_args()
    if a.mode=='lock':
        r=lock(a.input);Path(a.output).write_text(json.dumps(r,indent=2)+'\n');print(json.dumps({'packages':len(r['packages']),'runtimeClosure':r['runtimeClosure'],'wheelBytes':r['wheelBytes']}))
    else:generate(json.loads(Path(a.input).read_text()),a.wheels,a.output)
