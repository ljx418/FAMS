import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { inspect } from './readback.mjs'

// Structural controls, never used as business or production evidence.
function sample() {
  const pins = { ledger:'a'.repeat(64), backend:'b'.repeat(64) }
  const record = { ...pins }
  for (const account of ['alipay', 'tonghuashun']) {
    const reviewId = 'r-'+account, operationId = 'o-'+account
    const userId = 'default', sessionType = 'manual', status = 'completed'
    const root = '/api/v1/daily-reviews/' + reviewId
    const report = {decisionSummary:{ portfolioActionSummary:{account} }}
    const response = (tail, data) => ({
      method:'GET', path:root+tail+'?userId=default', redirected:false, status:200,
      contentType:typeof data === 'string' ? 'text/html; charset=utf-8' : 'application/json',
      body:typeof data === 'string' ? data : JSON.stringify(data),
    })
    pins[account] = { reviewId, operationId, account, userId, sessionType }
    record[account] = {
      detail:response('', {id:reviewId,userId,sessionType,status,operationId,
        operation:{id:operationId,userId,status},report,reportJson:JSON.stringify(report)}),
      workflow:response('/workflow',{reviewId,reviewStatus:status,sessionType}),
      reportHtml:response('/report.html','<!doctype html><html><body><main class="shell"><header class="hero"><div class="meta">复盘ID '+reviewId+' · 数据契约 fixture</div></header></main></body></html>'),
    }
  }
  return { pins, record }
}
function change(part, mutate) {
  const doc = JSON.parse(part.body)
  mutate(doc)
  part.body = JSON.stringify(doc)
}

test('compares independent bindings, does not emit bodies or ids', () => {
  const { pins, record } = sample()
  assert.deepEqual(inspect(pins, record), { scope:'projection-identity-only',matched:true,gaps:[] })
  assert.equal(inspect(undefined, undefined).matched, false)
  const alias = value => JSON.parse(JSON.stringify(value).replaceAll('r-alipay', 'latest'))
  assert.deepEqual(inspect(alias(pins), alias(record)).gaps, ['alipay:EXPECTATION'])
  record.backend = 'f'.repeat(64)
  assert.deepEqual(inspect(pins, record).gaps, ['BUILD'])
})

test('pin, route, status, nested operation, workflow and payload mismatches are refused', () => {
  for (const mutate of [
    (s,p) => { p.tonghuashun.operationId = p.alipay.operationId },
    (s,p) => { p.alipay.account = 'tonghuashun' },
    s => { s.detail.redirected = true }, s => { s.workflow.method = 'POST' },
    s => { s.workflow.path += '&userId=other' }, s => { s.detail.status = 409 },
    s => { s.detail.contentType = 'text/html' }, s => { s.reportHtml.status = 204 },
    s => change(s.detail, d => { d.userId = 'elsewhere' }),
    s => change(s.detail, d => { d.operation.id = 'other' }),
    s => change(s.detail, d => { d.operation.status = 'pending' }),
    s => change(s.detail, d => { d.report.decisionSummary.portfolioActionSummary.account = 'unknown' }),
    s => change(s.detail, d => { d.reportJson = [d.reportJson] }),
    s => change(s.detail, d => { d.reportJson = '{}' }),
    s => change(s.detail, d => { d.reportJson = 'invalid JSON' }),
    s => change(s.workflow, w => { w.reviewId = 'other' }),
    s => change(s.workflow, w => { w.sessionType = 'open' }),
    s => { s.reportHtml.body = '<p>r-alipay</p>' },
    s => { s.reportHtml.body += s.reportHtml.body },
    s => { s.reportHtml.body = '<!--' + s.reportHtml.body + '-->' },
    s => { s.reportHtml.body = s.reportHtml.body.replace('r-alipay','wrong')+'r-alipay' },
  ]) {
    const { pins, record } = sample()
    mutate(record.alipay, pins)
    const result = inspect(pins, record)
    assert(!result.matched && result.gaps.length > 0)
    assert.doesNotMatch(JSON.stringify(result), /r-alipay|wrong|reviewId|elsewhere/)
  }
})

test('CLI separates invalid inputs, failed comparisons and success without echoing records', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'readback-'))
  const filename = path.join(dir,'pins.json')
  t.after(() => fs.rmSync(dir, {recursive:true,force:true}))
  const {pins,record} = sample()
  fs.writeFileSync(filename, JSON.stringify(pins), {flag:'wx',mode:0o600})
  const run = input => {
    const r = spawnSync(process.execPath, [fileURLToPath(new URL('readback.mjs', import.meta.url)),filename],
      {input,encoding:'utf8',timeout:5000})
    assert.doesNotMatch(r.stdout+r.stderr,/r-alipay|o-tonghuashun|never-log-this|portfolioActionSummary/)
    return r.status
  }
  assert.equal(run(JSON.stringify(record)), 0)
  record.tonghuashun.workflow.body = 'never-log-this'
  assert.equal(run(JSON.stringify(record)), 1)
  assert.equal(run('never-log-this'), 2)
})
