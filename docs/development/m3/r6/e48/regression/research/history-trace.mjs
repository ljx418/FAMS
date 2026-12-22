import assert from 'node:assert/strict'
import { stripTypeScriptTypes } from 'node:module'

function once(text, before, after) {
  assert.equal(text.split(before).length,2,before)
  return text.replace(before,()=>after)
}

// Add a passive reader to the existing launcher. The application and the
// launcher process, arguments, log redaction and lifecycle are unchanged.
export function traceLaunch(input) {
  let text = stripTypeScriptTypes(input)
  const capture = `
  const open = new Map()
  const times = []
  const urls = ['runs/classic','alipay-comparison/runs/v3','alipay-comparison/runs/v4']
    .map(path=>'/api/v1/portfolio-backtest/'+path)
  createInterface({input:child.stdout,crlfDelay:Infinity}).on('line', line => {
    let entry
    try { entry = JSON.parse(line) } catch { return }
    if (!entry?.reqId) return
    const i = urls.indexOf(entry.req?.url)
    if (i>=0 && entry.req.method === 'GET') open.set(entry.reqId,i)
    if (open.has(entry.reqId) && Number.isFinite(entry.responseTime)) {
      times.push([open.get(entry.reqId),entry.res?.statusCode,Math.round(entry.responseTime*1e6)])
      open.delete(entry.reqId)
    }
  })
`
  text = once(text,"  let tail = ''",capture+"  let tail = ''")
  text = once(text,'return { child, owner,','return { times, open, child, owner,')
  return Buffer.from(once(text,'return { tree, base, api,','return { times:p.times, open:p.open, tree, base, api,'))
}

export function traceReader(input) {
  let text = once(input,"from './r6switchServer.ts'","from './history-server.mjs'")
  text = once(text,"['NC','CN']","['NC']")
  text = once(text,'i < 311','i < 41')
  text = once(text,'    report({order,tree,ready,samples,original})',`    assert.equal(live.open.size,0)
    assert.equal(live.times.length,samples.length)
    for (const [i,[index,status,time]] of live.times.entries()) {
      assert.equal(status,200)
      assert.equal(samples[i][0],index)
      assert(Number.isSafeInteger(time) && time > 0)
      samples[i].push(time)
    }
    report({order,tree,ready,samples,original})`)
  return Buffer.from(once(text,'report({completed:4, reads:4*311*3, original})',`report({completed:2, reads:2*41*3, original})
const { inspectRoute } = await import('./history-phases.mjs')
await inspectRoute({db,expected,hash,unchanged,vacant})`))
}
