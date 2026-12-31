// Offline only. Re-score CAP185, CAP242 or installed CAP331/CAP340; never launches a service
// or a browser. A timing result is not release or business acceptance.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync as read } from 'node:fs'
import { controlManifest, decodeAssembly } from '../controller/verify.mjs'
import { captureProfile } from '../controller/history-target.mjs'
import { pages } from './guard.mjs'
import { positionChecks } from './position-checks.mjs'
import { browserMonitor } from './browser-audit.mjs'
import { pairedBuild } from './paired-prepare.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const src = path => read(new URL(path,import.meta.url))
const asModule = bytes => 'data:text/javascript;base64,' + Buffer.from(bytes).toString('base64')

// Use exactly the guard loaded by the paired journey, not a K11 ledger.
// Import the checked bytes, not an unchecked file or its relative imports.
async function loadPlan(guard, target) {
  const approved = target === 'CAP340' ? '356c339d647bb591c13fa42db46309071b4b2161b4c1d44e6759b59cd519a786' : target === 'CAP331'
    ? 'e417df67aa8badadc269376a3d7a57fce6a4cf2a4d56479427ee586877ff04c1'
    : pairedBuild(target).guard
  assert.equal(sha(guard),approved)
  const code = src('plan.mjs')
  assert.equal(sha(code),'219038a14ad806082b25ccccd6d87973cb60307b0fd5b857b52564577174ec71')
  assert.equal(sha(src('position-checks.mjs')),'b38c2e45450331ec58105279065c575a4c87281cb2e9f98ed8c464b8718f4f4e')
  const text = code.toString().replace("'./guard.mjs'",JSON.stringify(asModule(guard)))
    .replace("'./position-checks.mjs'",JSON.stringify(new URL('position-checks.mjs',import.meta.url).href))
  return import(asModule(text))
}

export function auditNavigation(guard, pipes, expectedDigest, target = 'CAP185') {
  return audit(guard,pipes,expectedDigest,target,false)
}

export function auditSameTab(guard, pipes, expectedDigest, target = 'CAP185') {
  return audit(guard,pipes,expectedDigest,target,true)
}

async function audit(guard, pipes, expectedDigest, target, sameTab) {
  assert.equal(pipes.length,sameTab?11:12)
  const pipeSet = sha(JSON.stringify(pipes.map(sha)))
  assert.equal(pipeSet,expectedDigest,'ordered original pipe digests')
  const {plan,score} = await loadPlan(guard, target)
  const wanted=plan(target), reports=[], rows=[],tids=new Set(),docs=new Set()
  const H=o=>sha(JSON.stringify(o))
  const digest=s=>assert.match(s,/^[0-9a-f]{64}$/)
  const one=a=>{assert.equal(a.length,1);return a[0]}
  // Sorted paths relative to frontend/dist/ in the frozen C tree, not the mixed slot.
  const candidatePaths = {
    CAP185: '029e88fb50d4493b83d9c3ddee0e0e926c6f7fe7897049284f1c7c79ee704fbf',
    CAP242: '517572aaf6c6b0ec2ee6cc5189687245d735fe4247fefddf3ee657dd161dd091',
    CAP331: '89e10571037433082e45f6b4cca0d4769877be7167ef50ba9da37f653e432dd3',
    CAP340: '764786dcbdb72da7065e30f95e27496703a33886acb9675444928ccad1c0201f'
  }[target]
  const { indexC } = (['CAP331','CAP340'].includes(target) ? controlManifest(target) : captureProfile(target)).web
  digest(candidatePaths)
  digest(indexC)
  const readiness = H([
    { role:'N', index:'95f53d55e753ef205ad6ecccdd39e43b9d92ea785394c33afdf59f1d78a21f1d', tables:99, healthWrites:1, calls:13 },
    { role:'C', index:indexC, tables:99, healthWrites:0, calls:13 }
  ])
  const installs = [
    "2c375a518e095f9cde11ad7675571763622aaa3856b92d86ed5d76c36d4ef50a",
    "b9383e3ebb20666bcd8a01a07c67aa19616821b24bf4e2cff6c3dc1a1dfe378b"
  ]
  let expected
  function readPass(pipe,index) {
    const pass = index ? (sameTab ? index : index-1) : 'check'
    const rawSha = sha(pipe)
    const {lines,peak,raw}=decodeAssembly(pipe,target,'navigation')
    assert.equal(raw,rawSha)
    const take=p=>lines.filter(l=>l.startsWith(p+' ')).map(l=>JSON.parse(l.slice(p.length+1)))
    assert.deepEqual(one(take('E48_NAV_EXIT')),{clean:true})
    const backup = one(take('E48_NAV_BACKUP'))
    assert.equal(backup.role,'N')
    assert(backup.bytes > 0)
    digest(backup.digest)
    const mount=take('E48_NAV_INSTALL')
    assert.deepEqual(mount.map(m=>m.role),['N','C'])
    assert.deepEqual(mount.map(m=>m.adapter),installs)
    assert.deepEqual(take('E48_NAV_ASSETS'),[
      { role:'N', count:54, paths:'274ad57f0e539ee2eeb1af71f5503e6cb982287a641dc40f516d81e79f50e29b' },
      { role:'C', count:62, paths:candidatePaths }
    ])
    const reads=take('E48_NAV_READS')
    assert.deepEqual(reads.map(m=>[m.role,m.tables,m.healthWrites,m.calls]),[['N',99,1,13],['C',99,0,13]])
    assert.equal(readiness,H(reads))
    assert.deepEqual(take('E48_NAV_SESSION'),['N','C'].map(role=>({role,replies:[401,403,401,...Array(11).fill(200),401]})))
    assert.deepEqual(take('E48_NAV_RETURN'),sameTab ? [{mode:'same-tab'}] : [])
    const pair=one(take('E48_NAV_PAIR'))
    assert.deepEqual(pair.roles,['N','C'])
    assert.deepEqual(pair.accounts,['alipay','tonghuashun'])
    assert.equal(H(pair.expected),'425db205e81d9ed5fa7e38331f2d3e40495b3059dd2e04a6fbee3cd970a55597')
    if(!expected)expected=pair.expected
    assert.deepEqual(pair.expected,expected)
    const samples=take('E48_NAV_SAMPLE'),warm=take('E48_NAV_WARM')
    assert(!reports.some(r=>r.rawSha===rawSha))
    const report={pass,rawSha,peak}
    reports.push(report)
    if(pass==='check'){
      assert.deepEqual([...take('E48_B_START'),...take('E48_B_EXIT'),...samples,...warm,...take('E48_NAV_BATCH')],[])
      return
    }
    report.browser = browserMonitor(pipe,'live',false).report.peakBrowserRssBytes
    const ids=wanted.slice(pass*30,pass*30+30).map(k=>k.seq)
    const batch = {pass,samples:30,warmups:pass?30:0}
    if (sameTab) batch.mode = 'same-tab'
    assert.deepEqual(one(take('E48_NAV_BATCH')),batch)
    assert.deepEqual(warm.map(r=>r.seq),pass&&!sameTab?ids:[])
    assert.deepEqual(samples.map(r=>r.seq),ids)
    for(const t of [...warm,...samples]){
      digest(t.traceId);assert(!tids.has(t.traceId));tids.add(t.traceId)
    }
    for(const {traceId,...s} of samples){
      assert.equal(H(s),traceId)
      const t=wanted[s.seq-1],k=pages.indexOf(s.path)
      assert.deepEqual([s.role,s.path,s.width],[t.client,t.page,t.width])
      digest(s.shot);digest(s.ledger)
      assert(Number.isSafeInteger(s.health)&&Number.isSafeInteger(s.assets)&&Number.isSafeInteger(s.badges)&&s.badges>=0)
      assert(s.assets>1&&s.health>0)
      assert.equal(s.commits,t.client==='N'?s.health:0)
      // The sealed wire rejects any other request or asset. Keep physical writes visible.
      const checks = { noReplay:true, identity:true, zeroWrite:s.commits===0,
        assetsVerified:true, cleanExit:true, warmed:!!pass, freshProfile:!pass }
      if(!k){
        const v=positionChecks(expected,s.position.capabilities,s.position.result,s.position.visibleRows)
        assert(v.boundAccount&&v.holdingsVisible&&s.badges>0)
        Object.assign(checks,v)
      }else{
        digest(s.doc);digest(s.trace);assert(!docs.has(s.doc));docs.add(s.doc)
        const id=k===2?'vol':'buy'
        assert.deepEqual([s.client,s.server,s.held,s.link],[s.role,s.role,sameTab?'return':false,H([id,'op-'+id])])
        assert.equal(s.calls.length,k===3?4:3);assert(s.calls.every(x=>Number.isInteger(x)&&x>=1))
        assert.equal(s.clock.over,s.over);assert(s.bytes>0)
        if(k===3)Object.assign(checks,{taskList:true,scheduler:true,freshness:true,opBuyDetail:true})
        else Object.assign(checks,{listAndDetail:true,workflowSameId:true,buyIdentity:k===1,volIdentity:k===2,reviewList:k===4,firstVisibleId:k===4})
      }
      if (sameTab) {
        const {setup,start,timeOrigin,readyMs,contentMs} = s.clock
        assert.equal(setup.timeOrigin,timeOrigin)
        assert.equal(readyMs,contentMs)
        assert(Number.isFinite(start)&&setup.readyMs>0&&setup.contentMs>=setup.readyMs&&start>setup.contentMs)
        assert(Number.isFinite(setup.over)&&setup.over<=0)
      } else {
        assert(!('setup' in s.clock || 'start' in s.clock))
      }
      assert(Number.isFinite(s.clock.over)&&Number.isFinite(s.clock.contentMs))
      assert(s.clock.timeOrigin>0 && s.clock.contentMs>=s.clock.readyMs&&s.clock.readyMs>0)
      rows.push({target:t,traceId,checks,position:s.position,readyMs:s.clock.readyMs,
        contentMs:s.clock.contentMs,over:s.clock.over,commits:s.commits,error:null})
    }
  }

  pipes.forEach(readPass)
  assert.equal(rows.length,sameTab?300:330)
  assert.equal(tids.size,sameTab?300:630)
  // A return trip has no cold arm; never fill the missing arm with other trials.
  const strict = sameTab ? null : score(rows,expected,target)
  const physical = rows.filter(r=>r.commits).map(r=>r.target.seq)
  if (strict) assert.deepEqual(strict.failures.filter(f=>f.missing?.includes('zeroWrite')).map(f=>f.seq),physical)
  // Original N's /health produces one profile timestamp update per health call.
  // Keep strict failures; measure content independently without calling them passes.
  const metrics = pages.map(page=>{
    const rank = role=>{
      const values = rows.filter(({target:t})=>t.phase==='hot'&&t.page===page&&t.client===role)
        .map(row=>row.contentMs).sort((a,b)=>a-b)
      assert.equal(values.length,30)
      return values[28]
    }
    const N=rank('N'), C=rank('C')
    return {page,N,C,limit:Math.min(1000,N*1.2)}
  })
  const cold = rows.filter(r=>r.target.phase==='cold').map(r=>[r.target.seq,r.readyMs,r.contentMs])
  const overflow = rows.filter(r=>r.over>0).map(r=>[r.target.seq,r.over])
  const coldMax = sameTab ? null : Math.max(...cold.map(v=>v[1]))
  return {
    reports, pipeSet, readiness, installs, expected:H(expected), traceSet:H([...tids]), cold, coldMax, metrics, overflow,
    physical:physical.length, candidateWrites:rows.filter(r=>r.target.client==='C'&&r.commits).length,
    strictFailures:strict?.failures.length ?? null, strictPassed:strict?.timingsWithinBudget ?? null,
    otherFailures:strict?.failures.filter(f=>f.missing?.length!==1||f.missing[0]!=='zeroWrite') ?? null,
    timeOnly:(sameTab||coldMax<=3000)&&metrics.every(r=>r.C<=r.limit)
  }
}
