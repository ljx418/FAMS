import assert from 'node:assert/strict'
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { pins, replayInputs } from './replay-prepare.mjs'

const cases = {
  "vol": {
    "num": "065",
    "test": "r6vol.test.ts",
    "title": "ok 1 - 同花顺：正式核对与原执行台账 → 组合审计 → 封存按 ID 读取，缺证拒绝"
  },
  "write": {
    "num": "072",
    "test": "r6positionWrite.test.ts",
    "title": "ok 1 - unqualified synthetic stage persists reference only; retry keeps one operation, plan, exposure and decision"
  },
  "pos": {
    "num": "058",
    "test": "r6journeyPositionObserved.test.ts",
    "title": "ok 1 - Alipay REST: observe_account plus confirmed V2 facts and S1, denied advice, repeat requests, sealed history and unchanged budget"
  }
}

export async function inspector(work) {
  const file = work + '/e48/plan-a-integration/k11suite-11/matrix.mjs'
  read(file,'693bb68373e6fbbedc00cc4b83581b1af0429982a4c69eb0a94883a64adbde15')
  return import(pathToFileURL(file).href)
}

export function inspectReplay(mode, bytes, inspect) {
  const {num,test,title} = cases[mode]
  const lines = bytes.toString().split(/\r?\n/)
  const unique = prefix => {
    const hits = lines.filter(s=>s.startsWith(prefix))
    assert.equal(hits.length,1,prefix)
    return hits[0].slice(prefix.length)
  }
  const unit = unique('Running as unit: ').split('.service;')[0]
  assert.match(unit,new RegExp('^fams-d47f-e48-host-replay-'+mode+'-23-\\d{8}T\\d{6}Z-\\d+$'))
  assert.equal(unique('Finished with result: '),'success')
  assert.equal(unique('Main processes terminated with: '),'code=exited/status=0')
  assert.equal(unique('Memory swap peak: '),'0B')
  assert.equal(unique('CLOSURE_OK '),'links=5')
  assert(!lines.some(line=>/^D47E_PATCH_(APPLIED|VERIFIED) variant-/.test(line)))
  const peak = Number(unique('C_UNIT_MEMORY_PEAK_BYTES='))
  const receipt = inspect({num,test,cls:'installed',expected:1,decision:false},bytes,unit,0,peak)
  assert.equal(receipt.ok,true)
  assert.deepEqual(lines.filter(s=>/^ok /.test(s)),[title])
  assert.deepEqual(lines.filter(s=>s.includes('E48_REPLAY_VOL')),mode==='vol'
    ? ['# E48_REPLAY_VOL attached=equal before=absent after=absent'] : [])
  const row = JSON.parse(unique('E48_REPLAY '))
  assert.equal(row.mode,mode)
  assert(Number.isSafeInteger(row.modules) && row.modules>0)
  assert(row.fixtures.includes(test))
  assert.deepEqual([...new Set(row.fixtures)].sort(),row.fixtures)
  for(const f of row.fixtures) assert(Object.hasOwn(pins,f))
  for(const h of [row.code,row.copies]) assert.match(h,/^[a-f0-9]{64}$/)
  return {num,test,...row,raw:receipt.raw,peak}
}

export async function replayAudit(work) {
  const {layers,inspect} = await inspector(work)
  const root=work+'/e48/plan-a-integration/replay-23/'
  const files=replayInputs(work)
  assert.deepEqual(fs.readdirSync(root).sort(),Object.keys(files).sort())
  for (const [name,bytes] of Object.entries(files)) read(root+name,sha(bytes))
  const results=[]
  for (const mode of Object.keys(cases)) {
    const dir=work+'/e48/plan-a-host-codex/replay-'+mode+'-23/'
    const pipes=fs.readdirSync(dir).filter(name=>name.endsWith('.pipe'))
    assert.equal(pipes.length,1)
    results.push(inspectReplay(mode,read(dir+pipes[0]),inspect))
  }
  assert.deepEqual([...new Set(results.flatMap(r=>r.fixtures))].sort(),Object.keys(pins).sort())
  return {C:layers.C,ledger:layers.ledger,driver:sha(files['replay.mjs']),results,productionWorkflowsAccepted:0}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(await replayAudit(process.argv[2]),null,2))
