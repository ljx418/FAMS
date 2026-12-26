import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { checkPages } from './bplus-audit.mjs'
import { checkIntentDetails } from './intent-audit.mjs'

function edit(bytes,tag,change) {
  const lines = bytes.toString().split('\n')
  const index = lines.findIndex(line=>line.startsWith(tag+' '))
  assert(index>=0)
  const value = JSON.parse(lines[index].slice(tag.length+1))
  lines[index] = change ? tag+' '+JSON.stringify(change(value)) : ''
  return Buffer.from(lines.join('\n'))
}

for (const kind of ['pre','live']) {
  const intent = process.env[kind === 'pre' ? 'E48_INTENT_PRE' : 'E48_INTENT_LIVE']
  if (intent) test('B107 intent '+kind+': reject missing, stale, misbound or unrelated keys', ()=>{
    const bytes = readFileSync(intent)
    assert.equal(checkIntentDetails(bytes,kind).lookupLegs,3)
    const reject = fn => assert.throws(()=>checkIntentDetails(edit(bytes,'E48_KEYS',fn),kind))
    reject()
    reject(v=>({...v,role:'R'}))
    reject(v=>({...v,records:5}))
    for (const i of [0,1]) for (const j of [0,1,2]) {
      reject(v=>{v.matches[i][j]=v.matches[1-i][j]; return v})
    }
    if (kind==='live') {
      for (const change of [undefined,v=>({...v,focus:'hint'}),v=>({...v,retained:false}),v=>({...v,overflow:1})]) {
        assert.throws(()=>checkIntentDetails(edit(bytes,'E48_PENDING',change),kind))
      }
      for (const change of [['sameDocument',false],['cleared',false],['reads',[1,0,1,1,1,1,1,1]]]) {
        const rows = bytes.toString().split('\n')
        const i = rows.findIndex(line=>line.startsWith('E48_PENDING ') && line.includes('"point":"resolved"'))
        assert(i>=0)
        const item = JSON.parse(rows[i].slice('E48_PENDING '.length))
        item[change[0]] = change[1]
        rows[i]='E48_PENDING '+JSON.stringify(item)
        assert.throws(()=>checkIntentDetails(Buffer.from(rows.join('\n')),kind))
      }
    }
  })
  const path = process.env[kind === 'pre' ? 'E48_B107_PRE' : 'E48_B107_LIVE']
  test('B107 '+kind+': reject a different profile, missing data or a first risk', {skip:!path}, ()=>{
    const bytes = readFileSync(path)
    const result = checkPages(bytes,kind)
    assert.equal(result.hash,kind === 'pre'
      ? 'da340e7c15ee12ea8447b1e93761a7ad16e5b4648fc49359d317c53234bfea52'
      : '2a7aeed489d421b263409b83c38352702eebf82662899e7e065767b590c4164d')
    const fail = (tag,change)=>{
      const changed = edit(bytes,tag,change)
      assert(!changed.equals(bytes))
      assert.throws(()=>checkPages(changed,kind))
    }
    assert.throws(()=>checkPages(bytes,kind==='pre'?'live':'pre'))
    fail('E48_B_START',e=>{ e.parts.install.size+=4096; return e })
    fail('E48_B_EXIT',e=>{ e.summary.firstRisk='low'; return e })
    fail('E48_B_EXIT',e=>({ ...e, left:1 }))
    fail('E48_ACK')
    fail('E48_B107_CONTROL')
    if (kind === 'pre') {
      assert.deepEqual([result.groups,result.reads],[16,52])
      fail('E48_READ')
      fail('E48_READ',e=>({ ...e, ledger:'a'.repeat(64) }))
      fail('E48_READ',e=>({ ...e, reads:e.reads+1 }))
      fail('E48_B_EXIT',e=>{e.summary.peakBrowserCount=1;return e})
    } else {
      assert.deepEqual([result.visits,result.held,result.documents],[19,7,13])
      fail('E48_TAB')
      fail('E48_TAB',e=>({ ...e, doc:'0'.repeat(64) }))
      fail('E48_TAB',e=>({ ...e, link:'a'.repeat(64) }))
      fail('E48_TAB',e=>({ ...e, over:1 }))
      fail('E48_TAB_OFFLINE',e=>({ ...e, held:false }))
    }
  })
}
