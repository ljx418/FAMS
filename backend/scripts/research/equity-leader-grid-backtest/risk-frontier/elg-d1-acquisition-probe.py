"""Kernel probes, fixed to disposable private topology; no public resolution."""
import argparse,json,os,signal,socket,subprocess,sys,time

def main():
 p=argparse.ArgumentParser();p.add_argument('--port',type=int,required=True);p.add_argument('--expect-reachable',choices=['yes','no'],required=True);p.add_argument('--sdk',action='store_true');a=p.parse_args()
 if a.sdk:
  sys.path.insert(0,'/software/site');import baostock
 connection=socket.socket();connection.settimeout(0.5);reachable=False
 try:connection.connect(('127.0.0.1',a.port));reachable=True
 except OSError:pass
 finally:connection.close()
 caps=next((x.split(':')[1].strip() for x in open('/proc/self/status') if x.startswith('CapEff:')),None)
 pids=[x for x in os.listdir('/proc') if x.isdigit()]
 checks={'network_boundary':reachable==(a.expect_reachable=='yes'),'sentinel_absent':not os.path.exists('/tmp/egress-private-sentinel'),'business_files_absent':not os.path.exists('/repo/backend/prisma/dev.db') and not os.path.exists('/repo/backend/.env'),'private_pid':len(pids)<=4,'capabilities_dropped':caps=='0000000000000000','empty_credentials':not any(x for x in os.environ if any(k in x.upper() for k in ('TOKEN','SECRET','PASSWORD','API_KEY')))}
 # Exercise termination of one deliberately TERM-ignoring child. This is wholly
 # inside the probe PID namespace; no host process enumeration or signalling.
 child=subprocess.Popen([sys.executable,'-I','-S','-B','-c',"import signal,time;signal.signal(signal.SIGTERM,signal.SIG_IGN);print('ready',flush=True);time.sleep(60)"],stdout=subprocess.PIPE)
 assert child.stdout.readline()==b'ready\n';child.terminate()
 try:child.wait(timeout=0.1);checks['term_ignoring_child_killed']=False
 except subprocess.TimeoutExpired:child.kill();child.wait(timeout=2);checks['term_ignoring_child_killed']=child.poll() is not None
 print(json.dumps({'checks':checks,'ok':all(checks.values()),'reachable':reachable,'sdkLoaded':a.sdk,'pidCount':len(pids)},sort_keys=True))
 return 0 if all(checks.values()) else 1
if __name__=='__main__':sys.exit(main())
