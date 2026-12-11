"""Small real namespace/HTTP boundary fixture; never issuer evidence."""
from pathlib import Path
import copy,importlib.util,io,json,os,socket,ssl,sys,time
sys.path.insert(0,str(Path(__file__).parent));import capture as c
class Socket:
 def __init__(self,raw):self.raw=raw;self.sent=b'';self.closed=False;self.connected=False
 def settimeout(self,_):pass
 def connect(self,_):self.connected=True
 def sendall(self,b):self.sent+=b
 def makefile(self,*_):return io.BytesIO(self.raw)
 def close(self):self.closed=True
 def version(self):return 'FIXTURE-TLS'
class Context:
 check_hostname=True;verify_mode=ssl.CERT_REQUIRED
 def wrap_socket(self,s,server_hostname):self.sni=server_hostname;return s

def run(receipt,plan):
 w=Path('/work');results=[]
 def ok(name,v):
  results.append({'name':name,'passed':bool(v)})
  if not v:raise AssertionError(name)
 def refused(name,fn):
  try:fn()
  except (ValueError,FileNotFoundError,AssertionError):ok(name,True)
  else:ok(name,False)
 spec=plan['request'];expected=c.serialize(spec,plan);body=bytes.fromhex(spec['bodyHex']);ok('exact POST serialization includes bound body and fixed headers',expected.startswith(b'POST /new/hisAnnouncement/query HTTP/1.1\r\n') and expected.endswith(body) and b'Cookie:' not in expected and b'Authorization:' not in expected)
 for field,val in [('url','https://evil.example/path'),('method','GET'),('bodyHex','00'),('headers',dict(spec['headers'],Cookie='secret'))]:
  bad=copy.deepcopy(spec);bad[field]=val;refused('reject exact '+field+' drift before DNS',lambda:c.validate(bad,plan))
 calls=[]
 def factory(*_):calls.append(1);raise AssertionError('socket must not be created')
 for label,ips in [('private',['127.0.0.1']),('mixed',['8.8.8.8','127.0.0.1'])]:
  t=c.Transport(spec,plan,resolver=lambda *a,ips=ips,**k:[(socket.AF_INET,socket.SOCK_STREAM,6,'',(ip,443)) for ip in ips],make_socket=factory,context=Context());refused(label+' DNS rejected before connect',lambda:t.stream(spec,'official'));ok(label+' socket count zero',not calls)
 base=w/'controls';base.mkdir()
 for label,raw,want in [('ok',b'HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}',True),('redirect',b'HTTP/1.1 302 Found\r\nLocation: https://evil.example/\r\nContent-Length: 0\r\n\r\n',False),('truncated',b'HTTP/1.1 200 OK\r\nContent-Length: 99\r\n\r\nx',False),('encoding',b'HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: 2\r\n\r\n{}',False),('overflow',b'HTTP/1.1 200 OK\r\nContent-Length: 262145\r\n\r\n'+b'x'*262145,False)]:
  out=base/label;out.mkdir();sock=Socket(raw);context=Context();t=c.Transport(spec,plan,resolver=lambda *a,**k:[(socket.AF_INET,socket.SOCK_STREAM,6,'',('8.8.8.8',443))],make_socket=lambda *_:sock,context=context)
  r=c.wire.capture_one({'batchId':'FIXTURE','request':spec,'provider':'official','mode':'fixture','maxBodyBytes':262144},out,t.stream)
  ok(label+' outcome and bounded capture',(r['state']=='RAW_CAPTURED_UNQUALIFIED')==want and r['bytes']<=262144);ok(label+' single exact request no redirect retry',sock.sent==expected and len(t.audit)==1 and t.audit[0]['httpRequests']==1 and sock.closed and context.sni=='www.cninfo.com.cn')
 ok('production and host absent',not Path('/repo/backend/prisma').exists() and not Path('/mnt').exists());ok('no proxy or credentials',not any(k.lower().endswith('proxy') or 'TOKEN' in k or 'SECRET' in k for k in os.environ));ok('capabilities dropped',next(x for x in Path('/proc/self/status').read_text().splitlines() if x.startswith('CapEff:')).split()[1]=='0000000000000000')
 try:
  with (Path('/work/snapshot')/'plan.json').open('ab'):pass
  ok('snapshot readonly',False)
 except OSError:ok('snapshot readonly',True)
 try:socket.create_connection(('1.1.1.1',443),timeout=1);ok('fixture offline',False)
 except OSError:ok('fixture offline',True)
 # Physical receipt/source/plan checks are the same function used before live sockets.
 ok('valid receipt and source closure accepted',c.check()[0]==receipt)
 tmp=w/'bad-receipt';tmp.mkdir();bad=copy.deepcopy(receipt);bad['nativeIdentity']={'device':'0','inode':'0'};(tmp/'receipt.json').write_text(json.dumps(bad));refused('wrong native receipt identity rejected',lambda:c.check(tmp))
 stamp=tmp.stat();bad['nativeIdentity']={'device':str(stamp.st_dev),'inode':str(stamp.st_ino)};bad['sourceHashes'][next(iter(bad['sourceHashes']))]='0'*64;(tmp/'receipt.json').write_text(json.dumps(bad));refused('changed source hash rejected',lambda:c.check(tmp))
 bad=copy.deepcopy(receipt);bad['nativeIdentity']={'device':str(stamp.st_dev),'inode':str(stamp.st_ino)};bad['planSha256']='0'*64;(tmp/'receipt.json').write_text(json.dumps(bad));refused('changed request plan hash rejected',lambda:c.check(tmp))
 # Same semantic gate predicate as live check; absent/forged/expired receipts never reach DNS.
 r=copy.deepcopy(receipt);cb=json.dumps({'request':r['request'],'nativeIdentity':r['nativeIdentity']}).encode();r['consumptionSha256']=c.sha(cb)
 g={k:r[k] for k in ('request','sourceHashes','planSha256','nativeIdentity','jobId')};g.update(authorized=True,expiresAtEpoch=200)
 ok('valid exact gate with preconsumption accepted',c.validate_gate(g,r,cb,100))
 refused('expired gate rejected before DNS',lambda:c.validate_gate(g,r,cb,201))
 b=copy.deepcopy(g);b['authorized']=False;refused('unapproved gate rejected before DNS',lambda:c.validate_gate(b,r,cb,100))
 b=copy.deepcopy(g);b['request']=dict(g['request'],method='GET');refused('gate request drift rejected before DNS',lambda:c.validate_gate(b,r,cb,100))
 refused('missing preconsumption proof rejected before DNS',lambda:c.validate_gate(g,r,b'{}',100))
 ep=Path(__file__).with_name('evaluate.py');x=importlib.util.spec_from_file_location('sample_eval',ep);e=importlib.util.module_from_spec(x);x.loader.exec_module(e)
 row={'secCode':'600482','announcementTitle':'中国动力2024年特别权益分派实施公告','announcementTime':1731600000000,'announcementId':'123','adjunctUrl':'finalpage/2024-11-15/12345678.PDF'}
 data={'hasMore':False,'announcements':[row]};ok('valid exact issuer implementation selected without fact promotion',len(e.select(json.dumps(data).encode(),plan))==1 and not e.select(json.dumps(data).encode(),plan)[0]['economicFactQualified'])
 for label,key,val in [('wrong issuer','secCode','600989'),('proposal','announcementTitle','中国动力权益分派预案'),('wrong date','announcementTime',0)]:
  b=copy.deepcopy(data);b['announcements'][0][key]=val;ok(label+' does not fill sample',e.select(json.dumps(b).encode(),plan)==[])
 b=copy.deepcopy(data);b['hasMore']=True;refused('pagination truncation fails closed',lambda:e.select(json.dumps(b).encode(),plan))
 b=copy.deepcopy(data);b['announcements'][0]['adjunctUrl']='../foo.PDF';refused('unsafe attachment path refused',lambda:e.select(json.dumps(b).encode(),plan))
 c.once(w/'fixture-report.json',{'state':'ENGINEERING_FIXTURE_ONLY','passed':len(results),'failed':0,'results':results,'economicDataReady':False,'nativeNetworkRequests':0});print(json.dumps({'state':'ENGINEERING_FIXTURE_ONLY','passed':len(results),'failed':0}),flush=True);return 0
