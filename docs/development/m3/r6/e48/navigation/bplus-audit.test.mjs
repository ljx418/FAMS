import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { checkPages } from './bplus-audit.mjs'

function edit(bytes,tag,change) {
  const lines = bytes.toString().split('\n')
  const index = lines.findIndex(line=>line.startsWith(tag+' '))
  assert(index>=0)
  const value = JSON.parse(lines[index].slice(tag.length+1))
  lines[index] = change ? tag+' '+JSON.stringify(change(value)) : ''
  return Buffer.from(lines.join('\n'))
}

for (const kind of ['pre','live']) {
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
