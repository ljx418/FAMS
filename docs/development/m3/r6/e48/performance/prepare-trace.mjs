import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { plan } from '../regression/matrix.mjs'
import { derive } from './prepare.mjs'

const [, , work, space, name] = process.argv
const spec = plan(work, space)
const sha = data => createHash('sha256').update(data).digest('hex')
assert.match(name, /^trace-\d{2}$/)
const base = work + '/d47/final/C/backend/tests/'
const files = ['r6perf.test.ts', 'r6perfSource.test.ts', 'r6perfSuite.ts', 'r6switchServer.ts', 'r6switchEvidence.ts']
const input = Object.fromEntries(files.map(f => [f, fs.readFileSync(base + f, 'utf8')]))
const output = {}
const observe = `
  const urls = ['/api/v1/positions/?userId=default',
    '/api/v1/daily-reviews/buy?userId=default', '/api/v1/daily-reviews/vol?userId=default',
    '/api/v1/operations/op-buy?userId=default', '/api/v1/daily-reviews/?userId=default']
  const open = new Map<string, number>()
  const times: [number, number, number][] = []
  createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
    let r
    try { r = JSON.parse(line) } catch { return }
    if (!r.reqId) return
    const k = urls.indexOf(r.req?.url)
    if (k >= 0 && r.req?.method === 'GET') open.set(r.reqId, k)
    if (open.has(r.reqId) && typeof r.responseTime === 'number') {
      times.push([open.get(r.reqId)!, r.responseTime, r.res?.statusCode])
      open.delete(r.reqId)
    }
  })
`
output['r6timingServer.ts'] = input['r6switchServer.ts']
  .replace("  let tail = ''", observe + "  let tail = ''")
  .replace('return { child, owner,', 'return { times, open, child, owner,')
  .replace('return { tree, base, api,', 'return { times: p.times, open: p.open, tree, base, api,')
const expanded = derive(input, 'NC')
const body = expanded.slice(0, expanded.indexOf('      const valid = samples.find('))
assert(body.includes('samples.push('))
output['r6timing.test.ts'] = body
  .replace('./r6switchServer.js', './r6timingServer.js')
  .replace('const hotCount = 300', 'const hotCount = 90')
  .replace("['N', 'C'] as const", "['N', 'C', 'C', 'N'] as const") + `
      await live.stop()
      assert.equal(live.open.size, 0)
      assert.equal(live.times.length, samples.length)
      const points = samples.map(([i, k, , ms, failure], pos) => {
        const [channel, serverMs, status] = live.times[pos]
        assert.equal(channel, k)
        assert.equal(status, 200)
        assert.equal(failure, null)
        assert(Number.isFinite(serverMs) && serverMs >= 0)
        return [i, k, ms, serverMs]
      })
      t.diagnostic('TRACE_G6 ' + JSON.stringify({ tree, points }))
    } finally { await live.cleanup() }
    check()
  }
}
import test from 'node:test'
test('isolated observation only, not a PERF score', t => measure(t, 'installed'))
`
const extra = []
for (const [file, data] of Object.entries(output)) {
  const target = '"$r/work/C/backend/tests/' + file + '"'
  extra.push('[[ ! -e ' + target + ' ]] || exit 9', 'cp "$E48_G6/' + file + '" ' + target,
    '[[ "$(sha256sum ' + target + ' | cut -d" " -f1)" = ' + sha(data) + ' ]] || exit 9')
}
const anchor = 'incled="$E48_G6/rows.json"'
const shell = fs.readFileSync(spec.runner + '/entry.sh', 'utf8')
assert.equal(shell.split(anchor).length, 2)
output['entry.sh'] = shell.replace(anchor, () => extra.join('\n') + '\n' + anchor)
for (const f of ['rows.json', 'wall-clock.ts', 'r6journeyResearch.test.ts']) {
  output[f] = fs.readFileSync(spec.runner + '/' + f)
}
const dir = spec.root + '/' + name
assert.equal(fs.realpathSync(spec.root), spec.root)
fs.mkdirSync(dir, { mode: 0o700 })
const pins = {}
for (const [file, data] of Object.entries(output)) {
  fs.writeFileSync(dir + '/' + file, data, { flag: 'wx', mode: 0o400 })
  pins[file] = sha(fs.readFileSync(dir + '/' + file))
  assert.equal(pins[file], sha(data))
}
console.log(JSON.stringify(pins))
