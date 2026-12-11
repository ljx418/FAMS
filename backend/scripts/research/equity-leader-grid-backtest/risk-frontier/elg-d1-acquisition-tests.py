"""Private component falsifiers. No system resolver or public socket is used."""
import hashlib,importlib.util,json,os,socket,sys,threading,time
HERE=os.path.dirname(__file__)
def load(name):
 spec=importlib.util.spec_from_file_location('test_'+name,HERE+'/elg-d1-acquisition-'+name+'.py');m=importlib.util.module_from_spec(spec);sys.modules[spec.name]=m;spec.loader.exec_module(m);return m

def run(pipeline):
 relay=load('relay');ipc=load('ipc');wire=load('wire');checks={};details={}
 good=wire.encode_request('00','login\x01anonymous\x01123456\x010')
 checks['closed-anonymous-request-positive']=wire.args_digest_for(wire.decode_request(good))==hashlib.sha256(b'login').hexdigest()
 for label,body in [('extra','login\x01anonymous\x01123456\x010\x01hidden'),('credential','login\x01private-user\x01password\x010'),('option','login\x01anonymous\x01123456\x01api-key')]:
  rejected=False
  try:wire.args_digest_for(wire.decode_request(wire.encode_request('00',body)))
  except wire.WireError:rejected=True
  checks['closed-request-'+label+'-refused']=rejected
 class Paid:
  calls=0
  def call_raw(self,q):self.calls+=1;return {'ok':True,'reservationSeq':self.calls}
 def unit():
  x=relay.Relay.__new__(relay.Relay);x.namespace='fixture';x.mode='public-provider';x.ledger=Paid();x.connection=None;x.resolved_addresses=[];x.resolved_address='';x.counters={k:0 for k in ['dnsCalls','connectAttempts','connectFailures','sendBytes','receiveBytes','wireBytes']};return x
 # The actual first public frame is a fixed evidence fixture, never a special
 # case in the decoder. Validators derive its lengths and CRC independently.
 sample=('00.9.10\x0101\x010000000043'+'0\x01success\x01login\x01anonymous\x0120261109194451818\x014187505422<![CDATA[]]>\n').encode()
 checks['CRC-observed-88-SHA']=hashlib.sha256(sample).hexdigest()=='9cba2cd7ec55357fda2937db04ed42833dfae5e34852f5e7b39a56d067f6bdb6'
 checks['CRC-observed-login-positive']=wire.decode_response(sample).body.split('\x01')[:4]==['0','success','login','anonymous']
 for compressed in [False,True]:
  body=wire.build_body(['0','success','query_history_k_data_plus','anonymous','1','10000',wire.record_json([['中文😀']]),'sh.600000','name'])
  packet=wire.encode_response('96' if compressed else '01',body,compress=compressed,with_crc=True)
  decoded=wire.decode_response(packet)
  checks['CRC-unmodified-body-'+str(compressed)]=decoded.raw==packet and decoded.body==body
  corrupted=bytearray(packet);corrupted[-len(wire.TERMINATOR)-1]^=1;refused=False
  try:wire.decode_response(bytes(corrupted))
  except wire.WireError:refused=True
  checks['CRC-corruption-refused-'+str(compressed)]=refused
 actual=socket.getaddrinfo
 try:
  x=unit();socket.getaddrinfo=lambda *args:[(socket.AF_INET,socket.SOCK_STREAM,6,'',('8.8.8.8',10030))]
  checks['resolver-public-injection-positive']=x.resolve(time.monotonic()+1)=='8.8.8.8' and x.ledger.calls==1
  for label,addresses in [('private',['127.0.0.1']),('mixed',['8.8.8.8','10.0.0.1'])]:
   socket.getaddrinfo=lambda *args,addresses=addresses:[(socket.AF_INET,socket.SOCK_STREAM,6,'',(a,10030)) for a in addresses]
   rejected=False
   try:unit().resolve(time.monotonic()+1)
   except relay.RelayRefusal:rejected=True
   checks['resolver-'+label+'-refused']=rejected
  def hanging(*args):time.sleep(10);return []
  socket.getaddrinfo=hanging;x=unit();start=time.monotonic();rejected=False
  try:x.resolve(start+0.04)
  except relay.RelayRefusal:rejected=True
  checks['dns-deadline-prepaid-child-reaped']=rejected and x.ledger.calls==1 and time.monotonic()-start<1
 finally:socket.getaddrinfo=actual
 # A nonmatching peer is refused after connecting to the checked numeric address.
 actual_socket=socket.socket
 class WrongPeer:
  def settimeout(self,n):pass
  def setblocking(self,value):pass
  def connect_ex(self,target):self.target=target;return 0
  def getsockopt(self,*args):return 0
  def getpeername(self):return ('8.8.4.4',10030)
  def close(self):pass
 try:
  socket.socket=lambda *a,**kw:WrongPeer();x=unit();x.resolved_address='8.8.8.8';x.resolve=lambda deadline:'8.8.8.8';rejected=False
  try:x.connect_provider(time.monotonic()+1)
  except relay.RelayRefusal:rejected=True
  checks['numeric-peer-rebinding-refused']=rejected
 finally:socket.socket=actual_socket
 # Actual local IPC: partial response survives EOF and shared receive deadline.
 for label,close in [('eof',True),('timeout',False)]:
  left,right=socket.socketpair();x=unit();x.connection=left
  def server():
   try:right.recv(65536);right.sendall(b'partial-wire');time.sleep(0.2 if not close else 0)
   finally:right.close()
  thread=threading.Thread(target=server);thread.start();partial=b'';start=time.monotonic()
  try:x.exchange_once({},b'probe',start+0.05)
  except relay.TransientProviderError as error:partial=getattr(error,'partial',b'')
  finally:thread.join(timeout=1);left.close()
  checks['actual-partial-'+label+'-retained']=partial==b'partial-wire' and x.counters['receiveBytes']==12 and time.monotonic()-start<1
 # The actual ledger socket closes: no provider connect/send may follow.
 left,right=socket.socketpair();right.close();x=unit();x.ledger.connection=left;rejected=False
 try:x.accountant_alive()
 except relay.RelayRefusal as error:rejected='accountant_lost' in str(error)
 finally:left.close()
 checks['accountant-EOF-stops-network']=rejected and x.counters['connectAttempts']==0 and x.counters['sendBytes']==0
 # ACK binding and bounded early EOF are real socketpair conversations.
 left,right=socket.socketpair()
 def forged_ack():
  handle=right.makefile('rb');json.loads(handle.readline());right.sendall(b'{"nextSeq":1}\n');request=json.loads(handle.readline());right.sendall((json.dumps({'ok':True,'ackSeq':request['seq'],'requestHash':'f'*64})+'\n').encode());right.close()
 thread=threading.Thread(target=forged_ack);thread.start();rejected=False
 try:ipc.AccountantChannel(left).call({'op':'state'})
 except RuntimeError as error:rejected='ack_binding' in str(error)
 finally:thread.join(timeout=1);left.close()
 checks['forged-ACK-refused']=rejected
 left,right=socket.socketpair();right.sendall(b'{"unfinished":');right.close();rejected=False
 try:ipc.JsonChannel(left).receive()
 except RuntimeError as error:rejected='early_eof' in str(error)
 finally:left.close()
 checks['IPC-early-EOF-refused']=rejected
 # Real accountant channel: channel sequence replay and cross-channel writer ownership.
 channel=pipeline.accounts;request={'op':'state'};channel.call_checked(request)
 with channel.lock:
  seq=channel.sequence-1;channel.send({'seq':seq,'requestHash':hashlib.sha256(ipc.canonical(request).encode()).hexdigest(),'request':request});answer=channel.receive()
 checks['actual-sequence-replay-refused']=answer.get('ok') is False
 path='reports/cross-channel-'+pipeline.invocation+'.bin';channel.call_checked({'op':'write','operation':'open','relativePath':path})
 builder=ipc.AccountantChannel(pipeline.builder_side)
 answer=builder.call({'op':'write','operation':'append','relativePath':path,'offset':0,'payloadHex':'aa'})
 checks['actual-cross-channel-write-refused']=answer.get('ok') is False
 channel.call_checked({'op':'write','operation':'close','relativePath':path})
 # A real reservation is acknowledged, then a disposable copy loses its
 # ledger but retains its durable commitment. The actual accountant must refuse.
 import tempfile,subprocess,shutil
 broker=ipc.AccountantChannel(pipeline.broker_side)
 broker.call_checked({'op':'reserve-wire','namespace':'fixture','logicalId':'reset-control','attempt':1,'page':1,'method':'query_trade_dates','argsDigest':'a'*64})
 with tempfile.TemporaryDirectory(prefix='phase31c-reset-') as temp:
  os.makedirs(temp+'/evidence')
  shutil.copyfile(pipeline.arguments.out+'/evidence/capture-ledger.jsonl',temp+'/evidence/capture-ledger.jsonl')
  shutil.copyfile(pipeline.arguments.out+'/evidence/capture-commitments.jsonl',temp+'/evidence/capture-commitments.jsonl')
  open(temp+'/evidence/capture-ledger.jsonl','w').close()
  left,right=socket.socketpair()
  environment=load('accountant').accountant_environment(write_root=temp,accepted_a_root='/accepted-a',budget_journal=temp+'/disk-budget.jsonl',disk_budget_bytes=10485760,job_id='disposable-reset-negative',channel_roles={'pipeline':right.fileno()},wire_limit=10000,dns_limit=32,ready_file=temp+'/ready.json',namespace='fixture',fixture_wire_limit=10000)
  child=subprocess.run(['node','-e',pipeline.accountant_text()],env={**os.environ,**environment},pass_fds=(right.fileno(),),capture_output=True,timeout=15)
  checks['actual-ledger-reset-refused']=child.returncode!=0 and b'ledger_truncated_below_durable_commitment' in child.stderr and not os.path.exists(temp+'/ready.json')
  left.close();right.close()
 return {'ok':all(checks.values()),'checks':checks,'details':details,'actualPublicDnsCalls':0,'actualPublicSockets':0}
