import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import { inspectReplay, inspector, replayAudit } from './replay-audit.mjs'

const work=process.env.E48_WORK
test('installed replay matches the retained evidence; it grants no current workflow acceptance',
  {skip:!work},async()=>{
    const actual=await replayAudit(work)
    const retained=JSON.parse(fs.readFileSync(new URL('k11-replay.json',import.meta.url)))
    assert.deepEqual(actual,retained)
    assert.equal(actual.results.length,3)
    assert.equal(actual.productionWorkflowsAccepted,0)
  })

test('reject hook drift, mixed layers, skipped tests and stale or duplicate registration evidence',
  {skip:!work},async()=>{
    const {inspect,layers}=await inspector(work)
    const dir=work+'/e48/plan-a-host-codex/replay-vol-23/'
    const raw=fs.readFileSync(dir+fs.readdirSync(dir).find(s=>s.endsWith('.pipe')),'utf8')
    inspectReplay('vol',raw,inspect)
    const marker='# E48_REPLAY_VOL attached=equal before=absent after=absent'
    for (const [before,after] of [
      [marker,''],[marker,marker+'\n'+marker],['# skipped 0','# skipped 1'],
      ['"mode":"vol"','"mode":"pos"'],['"r4volFixture.ts"','"unknown.ts"'],
      [layers.ledger,layers.N],['"frozenDigest":"'+layers.C,'"frozenDigest":"'+layers.N],
      ['# pass 1','# pass 0'],['"swapPeakBytes":0','"swapPeakBytes":1'],
      ['source=0 lifecycle=0','source=1 lifecycle=0'],
      ['Memory swap peak: 0B','Memory swap peak: 0B\nD47E_PATCH_APPLIED variant-unknown']
    ]) {
      const changed=raw.replace(before,after)
      assert.notEqual(changed,raw,before)
      assert.throws(()=>inspectReplay('vol',changed,inspect),assert.AssertionError)
    }
  })
