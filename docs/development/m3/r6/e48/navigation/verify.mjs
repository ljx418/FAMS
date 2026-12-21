import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { bindNavigation, navigationBuild, origin, api, pages } from './guard.mjs'
import { rollbackIdentity } from '../release/identity.mjs'

export function read(file, expected) {
  assert.equal(fs.realpathSync(file), file)
  assert(fs.lstatSync(file).isFile())
  const data = fs.readFileSync(file)
  if (expected) assert.equal(createHash('sha256').update(data).digest('hex'), expected)
  return data
}

export function inputs(w, m, target) {
  assert.equal(fs.realpathSync(w), w)
  assert.equal(fs.realpathSync(m), m)
  const base = w + '/d47/final'
  const guard = base + '/C/backend/tests/retire19/frontend'
  const g = w + '/e48/plan-a-integration'
  const navigation = JSON.parse(read(m + '/engineering-inputs/L0-E48-A-NAVIGATION-20261220.json',
    '95f9a545af60ee0f2a964bba67c9c7f1224a521053418cb927a72bd2995923bd'))
  const original = guard + '/guard.mjs'
  read(original, '26ec0d4a6f6da2235db2d8094425f61f220e1122aaeac2974ed7df97fa2646f5')
  const {folder, ledger} = navigationBuild(target)
  const rows = target === 'K11LR' ? scopedRows(g) : read(g + '/' + folder + '/rows.json', ledger)
  return { navigation, rows, guard, original, dirs: { N: base + '/ui6/Nbaseline/dist',
    R: base + '/ui6/Nbaseline/dist', C: g + '/stage-01/frontend/dist' } }
}

// The new ledger is ephemeral. Never write it over the validated K11 input.
function scopedRows(g) {
  const s = rollbackIdentity()
  const rows = JSON.parse(read(g + '/k11-run-01/rows.json', s.ledgerBefore))
  const amended = rows.filter(r => r.path === s.route)
  assert.equal(amended.length, 1)
  assert.deepEqual(amended[0].R, s.preimage)
  amended[0].R = s.postimage
  const data = Buffer.from(JSON.stringify(rows))
  assert.equal(data.length, s.contract.rows.bytes)
  assert.equal(createHash('sha256').update(data).digest('hex'), s.contract.rows.sha256)
  return data
}

export const request = (url, resourceType = 'fetch', overrides = {}) => ({
  method: 'GET', url, resourceType, headers: {}, redirectedFrom: null, postData: null, ...overrides,
})
export function policies(rows, target) {
  const subject = 'synthetic:default'
  const list = []
  for (const page of pages) {
    list.push(bindNavigation({ rows, target, client: 'C', server: 'C', page, subject }))
    if (page.endsWith('/buy') || page.endsWith('/vol'))
      list.push(bindNavigation({ rows, target, client: 'C', server: 'C', page, subject, manual: true }))
  }
  return list
}

export async function check(w, m, target = 'Q8') {
  const { navigation, rows, original, dirs } = inputs(w, m, target)
  const legacy = (await import(pathToFileURL(original))).allowed
  const all = policies(rows, target)
  const evidence = { ledger: all[0].binding.ledgerSha, scope: 'static binding only', requests: [], assets: {}, rejected: 0 }
  const allowed = r => all.some(p => p.allowed(r))
  const reject = r => { assert(!allowed(r), String(r.url)); evidence.rejected++ }
  const combined = Object.entries(navigation.checks).flatMap(([key,items]) =>
    items.map(row => ({...row, key})))
  assert.equal(combined.length, 18)
  assert.equal(combined.filter(x => x.allowed).length, 7)
  const extra = [
    ['/api/v1/daily-reviews?userId=default&limit=20',true],
    ['/api/v1/alerts/unread?userId=default&limit=30',true],
    ['/api/v1/daily-reviews/buy/report.html?userId=default',false],
    ['/api/v1/daily-reviews/vol/report.html?userId=default',false],
  ]
  for (const [path, ok] of extra) combined.push({path, allowed:ok, key:'supplement'})
  const attempts = []
  for (const { key, path, allowed:previous } of combined) {
    assert.equal(legacy('GET', 'http://127.0.0.1:3000' + path), previous)
    const page = key === 'page'
    const url = (page ? origin : api) + path
    const r = request(url, page ? 'document' : 'fetch')
    const want = key !== 'separateLegacy' && !path.includes('/report.html')
    assert.equal(allowed(r), want, path)
    attempts.push(r)
    evidence.requests.push({ path, previous, permitted:want })
    if (!want) continue
    for (const modified of [
      { method:'HEAD' }, { method:'OPTIONS' }, { method:'get' }, { method:'DELETE' },
      { postData:'' }, { redirectedFrom:url }, { redirectedFrom:undefined },
      { headers:{ Authorization:'untrusted' } }, { headers:{ 'X-FAMS-User-Id':'default' } },
      { headers:{ 'x-forwarded-for':'127.0.0.1' } }, { headers:{ cookie:'untrusted' } },
      { resourceType:page ? 'xhr' : 'document' },
    ]) reject({ ...r, ...modified })
    for (const malformed of [url+'#', url+' ', url+'?', url+'%00', url.replace('localhost','127.0.0.1'),
      url.replace('localhost','localhost.'), url.replace('http:', 'https:'), url.replace('localhost','u@localhost'),
      (page ? api : origin) + path, (page ? origin : api) + '/x/..' + path, url + '&userId=default']) {
      reject({ ...r, url:malformed })
    }
  }
  for (const path of ['/platform-workflow/v2/session/local','/daily-reviews/alipay-one-click/preflight',
    '/daily-reviews/alipay-one-click/run','/daily-reviews/reconcile','/daily-reviews/run']) {
    const r = request(api + '/api/v1' + path)
    reject(r)
    attempts.push(r)
  }
  assert.equal(attempts.length, 27)
  for (const r of attempts) {
    assert.equal(legacy('POST',r.url,'http://localhost:3000'), false)
    reject({ ...r, method:'POST' })
  }
  evidence.postDenied = attempts.length
  for (const p of [
    'operations/op-buy?userId=default','operations?limit=50&userId=default',
    'daily-reviews?userId=default&limit=020','daily-reviews?userId=default&limit=20&cursor=next',
    'daily-reviews?userId=foreign&limit=50','daily-reviews/other?userId=default',
    'daily-reviews/%62uy?userId=default','daily-reviews/buy?userId=d%65fault',
    'daily-reviews/buy?userId=default&writeAudit=true','alerts/unread?limit=30&userId=default',
  ]) reject(request(api + '/api/v1/' + p))
  const manual = request(api + extra[0][0])
  for (const p of all) assert.equal(p.allowed(manual), p.binding.manual)
  const spec = { rows, target, client:'N', server:'C', subject:'synthetic:default', page:pages[0] }
  assert.throws(() => bindNavigation({ ...spec, target:target === 'K11' ? 'Q8' : 'K11' }), /unreviewed ledger/)
  for (const bad of [{rows:Buffer.concat([rows, Buffer.of(32)])}, {client:'x'}, {server:''}, {subject:'default'},
    {page:'/unknown'}, {manual:true}]) assert.throws(() => bindNavigation({ ...spec, ...bad }), assert.AssertionError)
  for (const client of ['N','C','R']) {
    const guard = bindNavigation({ ...spec, client })
    let count = 0
    for (const row of JSON.parse(rows)) {
      if (!row.path.startsWith('frontend/dist/')) continue
      const path = row.path.slice('frontend/dist'.length)
      if (path.endsWith('.html') && path !== '/index.html') {
        assert(!guard.allowed(request(origin + path,'document')))
        continue
      }
      const req = path === '/index.html' ? request(origin + spec.page, 'document')
        : request(origin + path, path.endsWith('.js') ? 'script' : 'stylesheet')
      assert.equal(guard.allowed(req), !!row[client], path)
      if (!row[client]) continue
      const body = read(dirs[client] + path)
      const response = { url:req.url, body, status:200 }
      assert(guard.staticMatch(req, response))
      for (const change of [{ url:req.url+'#' }, { body:body.subarray(1) }, { status:302 }])
        assert(!guard.staticMatch(req,{...response,...change}))
      assert(!guard.allowed({ ...req, url:req.url+'?cache=bust' }))
      count++
    }
    evidence.assets[client] = count
  }
  return evidence
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert([4,5].includes(process.argv.length))
  console.log(JSON.stringify(await check(...process.argv.slice(2)), null, 2))
}
