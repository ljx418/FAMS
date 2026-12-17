import test from 'node:test'
import assert from 'node:assert/strict'
import {MIB,guardBand,evaluateSample} from './b-partition.mjs'
import {DEFAULT_LIMITS,DEFAULT_PATTERNS,DEFAULT_DUMP_ROOTS,TMPFS_MAGIC,V9FS_MAGIC,parseStatus,isBrowser,aggregate,buildSample,summarize,buildReport,listDumps} from './b-monitor.mjs'

const view=(size,free)=>({path:'/x',type:0x01021994,size,free,used:size-free})
const record=(install,profile,browser,nodeRssBytes,verdict,dumps=[])=>({t:0,install,profile,browser,nodeRssBytes,dumps,verdict})
const emptyBrowser={count:0,rssBytes:0,pids:[],exes:[]}

test('分区魔数：tmpfs 与 v9fs 不得混用',()=>{
  assert.equal(TMPFS_MAGIC,0x01021994)
  assert.equal(V9FS_MAGIC,0x01021997)
  assert.notEqual(TMPFS_MAGIC,V9FS_MAGIC)
})

test('parseStatus：解析 Name 与 VmRSS，缺失时 RSS 为 0',()=>{
  const parsed=parseStatus('Name:\tchrome-headless-shell\nVmRSS:\t  12345 kB\nThreads:\t4\n')
  assert.deepEqual(parsed,{name:'chrome-headless-shell',vmRssBytes:12345*1024})
  assert.deepEqual(parseStatus('Name:\tnode\n'),{name:'node',vmRssBytes:0})
  assert.deepEqual(parseStatus('VmRSS:\t1 kB\n'),{name:null,vmRssBytes:1024})
})

test('isBrowser：只按可执行文件或进程名匹配，命令行子串不算',()=>{
  assert.equal(isBrowser({name:'chrome-headless-shell',exe:'/work/chrome/chrome-headless-shell'}),true)
  assert.equal(isBrowser({name:'chrome-headless-shell',exe:null}),true)
  assert.equal(isBrowser({name:'headless_shell',exe:'/x/headless_shell'}),true)
  // 隔离脚本的 bash 命令行里含 chrome 路径，但可执行文件是 bash：不得误计为浏览器进程
  assert.equal(isBrowser({name:'bash',exe:'/usr/bin/bash'}),false)
  assert.equal(isBrowser({name:'node',exe:'/usr/bin/node'}),false)
  assert.equal(isBrowser({name:'chrome-headless-shell',exe:null},['other']),false)
  assert.deepEqual(DEFAULT_PATTERNS,['chrome-headless-shell','headless_shell'])
})

test('aggregate：汇总真实浏览器进程数、PID、RSS 与可执行文件',()=>{
  const procs=[
    {pid:11,name:'chrome-headless-shell',exe:'/work/chrome/chrome-headless-shell',vmRssBytes:100},
    {pid:12,name:'chrome-headless-shell',exe:'/work/chrome/chrome-headless-shell',vmRssBytes:250},
  ]
  assert.deepEqual(aggregate(procs),{count:2,rssBytes:350,pids:[11,12],exes:['/work/chrome/chrome-headless-shell']})
  assert.deepEqual(aggregate([]),{count:0,rssBytes:0,pids:[],exes:[]})
})

test('buildSample：无浏览器进程时 rss 置空，不得以 Node RSS 冒充',()=>{
  assert.deepEqual(buildSample({install:view(1,1),profile:view(1,1),browser:emptyBrowser}),
    {install:view(1,1),profile:view(1,1),rss:null})
  assert.equal(buildSample({install:view(1,1),profile:view(1,1),browser:{count:2,rssBytes:900}}).rss,900)
  const verdict=evaluateSample(buildSample({install:view(176*MIB,160*MIB),profile:view(96*MIB,90*MIB),browser:emptyBrowser}),DEFAULT_LIMITS)
  assert.equal(verdict.ok,true)
  assert.deepEqual(verdict.reasons,[])
})

test('默认守卫带：install 12MiB、profile 8MiB',()=>{
  assert.equal(guardBand(176*MIB,DEFAULT_LIMITS.installFloor,DEFAULT_LIMITS.ratio),12*MIB)
  assert.equal(guardBand(96*MIB,DEFAULT_LIMITS.profileFloor,DEFAULT_LIMITS.ratio),8*MIB)
  assert.equal(DEFAULT_LIMITS.rssCeil,2048*MIB)
})

test('summarize：最小空闲、峰值、浏览器证据与首个风险样本',()=>{
  assert.deepEqual(summarize([]),{
    samples:0,minInstallFree:null,minProfileFree:null,peakTmpfsUsedBytes:0,
    peakBrowserRssBytes:0,peakBrowserCount:0,peakNodeRssBytes:0,
    browserFirst:null,browserPeak:null,dumpsSeen:[],firstRisk:null,
  })
  const ok={ok:true,exitCode:0,reasons:[]}
  const bad={ok:false,exitCode:70,reasons:['x']}
  const b1={count:1,rssBytes:10,pids:[1],exes:['/work/chrome/chrome-headless-shell']}
  const b2={count:2,rssBytes:30,pids:[1,2],exes:['/work/chrome/chrome-headless-shell']}
  const b3={count:3,rssBytes:50,pids:[1,2,3],exes:['/work/chrome/chrome-headless-shell']}
  const samples=[
    record(view(176*MIB,150*MIB),view(96*MIB,80*MIB),b1,100,ok),
    record(view(176*MIB,20*MIB),view(96*MIB,5*MIB),b2,200,bad),
    record(view(176*MIB,10*MIB),view(96*MIB,1*MIB),b3,300,bad,['/work/profile/x.dmp']),
  ]
  const s=summarize(samples)
  assert.equal(s.samples,3)
  assert.equal(s.minInstallFree,10*MIB)
  assert.equal(s.minProfileFree,1*MIB)
  // tmpfs 峰值占用 = max(install.used+profile.used)：42MiB、247MiB、261MiB
  assert.equal(s.peakTmpfsUsedBytes,261*MIB)
  assert.equal(s.peakBrowserRssBytes,50)
  assert.equal(s.peakBrowserCount,3)
  assert.equal(s.peakNodeRssBytes,300)
  assert.deepEqual(s.browserFirst,{t:0,count:1,rssBytes:10,pids:[1],exes:['/work/chrome/chrome-headless-shell']})
  assert.deepEqual(s.browserPeak,{t:0,count:3,rssBytes:50,pids:[1,2,3],exes:['/work/chrome/chrome-headless-shell']})
  assert.deepEqual(s.dumpsSeen,['/work/profile/x.dmp'])
  assert.equal(s.firstRisk,samples[1])
})

test('浏览器 RSS 超上限判定为首次风险（上限键名必须与判定函数一致）',()=>{
  assert.equal('rssCeil' in DEFAULT_LIMITS,true)
  const verdict=evaluateSample(buildSample({install:view(176*MIB,160*MIB),profile:view(96*MIB,90*MIB),browser:{count:1,rssBytes:3000*MIB}}),DEFAULT_LIMITS)
  assert.equal(verdict.ok,false)
  assert.equal(verdict.exitCode,70)
  assert.match(verdict.reasons[0],/RSS/)
})

test('buildReport：保留元信息、摘要与全部样本',()=>{
  const samples=[record(view(1,1),view(1,1),emptyBrowser,1,{ok:true,exitCode:0,reasons:[]})]
  const report=buildReport(samples,{installPath:'/tmp',profilePath:'/work/profile'})
  assert.equal(report.kind,'b-monitor')
  assert.equal(report.installPath,'/tmp')
  assert.equal(report.profilePath,'/work/profile')
  assert.equal(report.summary.samples,1)
  assert.equal(report.samples.length,1)
})

test('listDumps：只按文件名识别 .dmp，不读取内容，缺目录不抛',()=>{
  const io={readdirSync:(dir)=>{
    if(dir==='/r')return [{name:'a.dmp',isDirectory:()=>false},{name:'sub',isDirectory:()=>true},{name:'b.txt',isDirectory:()=>false}]
    if(dir==='/r/sub')return [{name:'c.DMP',isDirectory:()=>false}]
    throw Object.assign(new Error('ENOENT'),{code:'ENOENT'})
  }}
  assert.deepEqual(listDumps(['/r'],io),['/r/a.dmp','/r/sub/c.DMP'])
  assert.deepEqual(listDumps(['/missing'],io),[])
  assert.deepEqual(DEFAULT_DUMP_ROOTS,['/work/profile'])
})
