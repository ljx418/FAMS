import assert from 'node:assert/strict'
import { controlManifest, decodeAssembly, verifyStop } from '../controller/verify.mjs'
import { isCaptureTarget } from '../controller/history-target.mjs'
import { browserMonitor } from './browser-audit.mjs'
import { checkStopEvidenceLines } from './history-position-stop.mjs'
import { checkInitialPageGate } from './bplus-audit.mjs'

function checkRestarts(lines,pids,digest) {
  // 成功证据行由 checkStopEvidenceLines 单独复判，不进入观察序列的顺序走查。
  const events = lines.filter(l=>/^E48_(OBSERVATION |POSITION_)/.test(l) && !l.startsWith('E48_POSITION_STOP '))
  let seq=0, last=0n
  const commands = new Set()
  const marker = tag=>assert.equal(events.shift()?.split(' ')[0],'E48_POSITION_'+tag)
  function take(leg,event,evidence) {
    const line = events.shift()
    assert(line?.startsWith('E48_OBSERVATION '), 'missing '+event)
    const row = JSON.parse(line.slice('E48_OBSERVATION '.length))
    assert.match(row.ns,/^[1-9]\d{0,19}$/)
    assert(BigInt(row.ns)>=last)
    last = BigInt(row.ns)
    if (!evidence) {
      const {id} = row.evidence
      assert.match(id,/^[a-f0-9-]{36}$/)
      assert(!commands.has(id))
      commands.add(id)
      evidence={http:202,id}
    }
    assert.deepEqual(row,{seq:++seq,ns:row.ns,leg,event,evidence})
    return evidence.id
  }
  marker('CONFIRMED')
  for (const [i,pid] of pids.entries()) {
    const start=i?'C-resume':'initial', stop=i===2?'C-read-only':'C-visible'
    if (i) take(start,'ledger-idle',{version:'C'})
    take(start,'mount-request',{version:'C'})
    take(start,'mounted',{version:'C',digest})
    const startId=take(start,'start-reply')
    take(start,'writer-checked',{id:startId,pid,version:'C'})
    if (i) ['RESTART','HELD','TAB'].forEach(marker)
    else marker('HTTP')
    take(stop,'stop-request',{pid})
    const id=take(stop,'stop-reply')
    take(stop,'writer-vacant',{id})
    take(stop,'stopped',{id,pid})
  }
  marker('EXIT')
  assert.equal(events.length,0)
  return seq
}

// 目标参数化：缺省逐字保持旧 B107 行为；新目标必须显式传入自己的已核控制清单。
// 原 26 个观察事件、15 次请求、4 个标签页与全部逐字段断言一律不放宽。
export function checkPositions(bytes, target = 'B107') {
  const { peak, lines } = decodeAssembly(bytes, target, 'positions')
  const { report, one, rows } = browserMonitor(bytes,'live')
  const { C, contract } = controlManifest(target)
  assert.equal(lines.filter(l=>l==='E48_POSITION_CONFIRMED 2').length,1)
  const { statuses, unchanged } = one('E48_POSITION_HTTP')
  assert.equal(unchanged,true)
  assert.deepEqual(statuses,[401,403,401,...Array(11).fill(200),401])
  const pids = [], accounts = []
  for (const [i,account] of ['alipay','tonghuashun'].entries()) {
    const {pid,newPid,code,sameLedger,sameEffects,versionChanged} = rows('E48_POSITION_RESTART')[i]
    assert.deepEqual([code,sameLedger,sameEffects,versionChanged],[C.digest,true,true,false])
    if (i) assert.equal(pid,pids.at(-1))
    else pids.push(pid)
    pids.push(newPid)
    const held = rows('E48_POSITION_HELD')[i]
    const fresh = rows('E48_POSITION_TAB')[i]
    for (const t of [held,fresh]) {
      assert.deepEqual([t.accountId,t.width,t.document],[account,768,1])
      assert.match(t.screenSha256,/^[a-f0-9]{64}$/)
      for (const n of [t.rowCount,t.script,t.stylesheet,t.health,t.badge,t.match.reads,t.selection.samples])
        assert(Number.isSafeInteger(n) && n>0)
      assert(t.selection.samples<=3)
      assert.equal(t.selection.zeroCount,t.selection.samples-1)
      assert.equal(t.match.emptyReads,t.match.reads-1)
    }
    assert.equal(held.rowCount,fresh.rowCount)
    assert.equal(held.flow.cleared,true)
    const {denied,cancelled} = held.flow
    assert([1,2].includes(denied) && [0,1,2].includes(cancelled) && denied+cancelled>=2)
    assert.deepEqual(fresh.flow,{completed:true,phase:'done',requestCount:8,responseCount:8,actionCount:3})
    accounts.push({account,rows:held.rowCount,denied,cancelled})
  }
  assert(pids.every(pid=>Number.isSafeInteger(pid) && pid>0))
  assert.equal(new Set(pids).size,3)
  assert.deepEqual(one('E48_POSITION_EXIT'),{candidate:C.digest,ledger:contract.rows.sha256,
    confirmations:2,requests:15,tabs:4,readsUnchanged:true,stopped:true})
  const observations=checkRestarts(lines,pids,C.digest)
  // 新 HIST 成功复判内建强制：target === 'HIST' 必须有成功证据，实际调用 verifyStop，
  // 要求唯一、无失败、无诊断并存、顺序与正整数 pid；旧 B107 不要求。
  const capture = ['CAP323','CAP328','CAP331','CAP340'].includes(target) || isCaptureTarget(target)
  const stop = checkStopEvidenceLines(lines, target === 'HIST' || capture, verifyStop)
  if (capture) {
    checkInitialPageGate(bytes, 'C')
    assert.deepEqual(one('E48_PAGE_CONTROLLER'), { pid: stop.pid })
    assert(!pids.includes(stop.pid))
  }
  return {...report,peak,pids,accounts,observations}
}
