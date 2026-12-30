// Post-install verification only. No mutating routes, credentials, service launch or automatic retry.
import fs from 'node:fs'
import http from 'node:http'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { inspectOriginalHistory, originalTarget } from './readback.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const text = bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes)
const check = condition => { if (!condition) throw Error('mismatch') }
const mib = 1024 * 1024

// The controller supplies the reviewed boot, PID and /proc start ticks, not health.startedAt.
export function owner(loaded, port) {
  const proc = port === 4000 ? loaded.api : loaded.web
  check(Number.isSafeInteger(proc.pid) && proc.pid > 1 && /^[1-9]\d*$/.test(proc.startTicks))
  check(fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() === loaded.bootId)
  const dir = '/proc/' + proc.pid
  const ticks = () => {
    const stat = fs.readFileSync(dir + '/stat', 'utf8')
    return stat.slice(stat.lastIndexOf(') ') + 2).split(' ')[19]
  }
  check(ticks() === proc.startTicks)
  const addr = '0100007F:' + port.toString(16).padStart(4, '0').toUpperCase()
  const matches = fs.readFileSync('/proc/net/tcp', 'utf8').trim().split('\n')
    .map(line => line.trim().split(/\s+/)).filter(fields => fields[1] === addr && fields[3] === '0A')
  check(matches.length === 1 && /^[1-9]\d*$/.test(matches[0][9]))
  const socket = 'socket:[' + matches[0][9] + ']'
  check(fs.readdirSync(dir + '/fd').some(fd => {
    try { return fs.readlinkSync(dir + '/fd/' + fd) === socket }
    catch (error) { if (error.code !== 'ENOENT') throw error; return false }
  }) && ticks() === proc.startTicks)
  return socket
}

async function bounded(stream, max) {
  let size = 0
  const chunks = []
  for await (const chunk of stream) {
    size += chunk.length
    check(size <= max)
    chunks.push(chunk)
  }
  check(size > 0)
  return Buffer.concat(chunks)
}

// One fresh loopback connection per GET. Node http.get never follows redirects.
export async function localGet(port, path, signal, limit, maintenanceKey) {
  const headers = { 'Cache-Control':'no-store', 'Accept-Encoding':'identity' }
  if (maintenanceKey !== undefined) {
    check(port === 4000 && /^[a-f0-9]{64}$/.test(maintenanceKey))
    headers['x-fams-maintenance'] = maintenanceKey
  }
  const res = await new Promise((resolve, reject) => {
    const req = http.get({ host:'127.0.0.1', port, path, signal, agent:false,
      headers }, resolve)
    req.on('error', reject)
    req.on('upgrade', (_, socket) => { socket.destroy(); reject(Error('upgrade')) })
  })
  try {
    check(res.statusCode === 200 && res.headers.location === undefined &&
      res.headersDistinct['content-type']?.length === 1 &&
      [undefined, 'identity'].includes(res.headers['content-encoding']))
    const bytes = await bounded(res, limit)
    check(res.complete)
    return { bytes, contentType:res.headers['content-type'] }
  } finally {
    res.destroy()
  }
}

function webFiles(plan) {
  const revised = Boolean(plan.transition)
  const [source, digest, scripts] = revised
    ? ['./bplus/transition-review.json', '8182020cb3886f171bf3984a3670b52e9ca3ebc42ff01092edb8fcbd8965a2f5',
      ['index-eEcMSO0H.js', 'DailyReviews-B_ayxxy5.js', 'SbAccountWorkspace-CcRda2mu.js']]
    : ['./bplus/review-channel.json', '282867491fe7896ac46ed6909ac00db04b3a31f0f8a86ba329cfca01087ff611',
      ['index-BhXptk6c.js', 'DailyReviews-CyQbxw__.js']]
  const bytes = fs.readFileSync(new URL(source, import.meta.url))
  check(sha(bytes) === digest)
  const manifest = JSON.parse(text(bytes))
  check(manifest.patch === (revised ? plan.transition : plan.channel).patch)
  return ['index.html', ...scripts.map(name => 'assets/' + name)].map(file => {
    const entry = manifest.C.find(row => row.path === 'frontend/dist/' + file)
    check(entry?.after?.bytes > 0 && entry.after.bytes <= mib)
    return { path:file === 'index.html' ? '/' : '/' + file, ...entry.after }
  })
}

export function health(response) {
  const h = JSON.parse(text(response.bytes))
  check(response.contentType.split(';')[0].trim() === 'application/json' &&
    h.schemaVersion === 'fams.health.v1' && h.service === 'fams-backend' &&
    h.status === 'ok' && h.database === 'ok' && h.runtimeHealth?.status === 'healthy' &&
    h.runtimeHealth.sqliteHealthy === true && h.runtimeHealth.recoveryReadiness?.ready === true &&
    h.operations.queuedOperations === 0 && h.operations.runningOperations === 0 &&
    h.operations.activeFivdRRefresh === null &&
    Number.isSafeInteger(h.uptimeSeconds) && h.uptimeSeconds >= 0 &&
    Math.abs(Date.parse(h.generatedAt) - Date.now()) <= 10000)
  return h.uptimeSeconds
}

export async function verifyServed(input, batch = 185) {
  const scope = batch === 242 ? '242-served-history-only' : '185-served-history-only'
  let phase = 'target', requests = 0
  try {
    const { pins, loaded } = input
    const plan = originalTarget(pins, loaded, batch)
    check(plan)
    const files = webFiles(plan)
    const api = owner(loaded, 4000), web = owner(loaded, 3000)
    const budget = AbortSignal.timeout(30000)
    let remaining = 32 * mib
    async function get(port, path, limit = 8 * mib) {
      check(owner(loaded, port) === (port === 4000 ? api : web))
      const signal = AbortSignal.any([budget, AbortSignal.timeout(3500)])
      requests++
      const result = await localGet(port, path, signal, Math.min(limit, remaining))
      remaining -= result.bytes.length
      return result
    }
    phase = 'health-before'
    const uptime = health(await get(4000, '/health', mib))
    for (const [index, file] of files.entries()) {
      phase = ['index', 'bundle', 'reviews-page', 'account-page'][index]
      const res = await get(3000, file.path, file.bytes)
      const type = res.contentType.split(';')[0].trim().toLowerCase()
      check(index === 0 ? type === 'text/html' : ['application/javascript','text/javascript'].includes(type))
      check(res.bytes.length === file.bytes && sha(res.bytes) === file.sha256)
    }

    const record = { ledger:loaded.ledger, backend:loaded.backend }
    for (const account of ['alipay', 'tonghuashun']) {
      const { reviewId, operationId } = pins[account]
      const root = '/api/v1/daily-reviews/' + reviewId
      const group = record[account] = {}
      for (const [key, url] of Object.entries({
        detail:root, workflow:root + '/workflow', reportHtml:root + '/report.html',
        operation:'/api/v1/operations/' + operationId,
      })) {
        phase = account + ':' + key
        const path = url + '?userId=default'
        const { bytes, contentType } = await get(4000, path)
        group[key] = { method:'GET', path, redirected:false, status:200, contentType, body:text(bytes) }
      }
    }
    phase = 'history'
    const result = inspectOriginalHistory(pins, record, batch)
    if (!result.matched) return { scope, matched:false, requests, phase, gaps:result.gaps }
    phase = 'health-after'
    check(health(await get(4000, '/health', mib)) >= uptime)
    phase = 'owners-after'
    check(owner(loaded, 4000) === api && owner(loaded, 3000) === web)
    budget.throwIfAborted()
    return { scope, matched:true, requests }
  } catch (error) {
    // Keep only transport codes; error messages and response bodies may contain private identifiers.
    const result = { scope, matched:false, phase, requests }
    if (['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'ABORT_ERR', 'ERR_STREAM_PREMATURE_CLOSE']
      .includes(error?.code)) result.transport = error.code
    if (error?.name === 'TimeoutError' || error?.cause?.name === 'TimeoutError') result.timeout = true
    return result
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    check(process.argv.length === 3 && ['--local-185', '--local-242'].includes(process.argv[2]) && !process.stdin.isTTY)
    const input = JSON.parse(text(await bounded(process.stdin, 16384)))
    const result = await verifyServed(input, process.argv[2] === '--local-242' ? 242 : 185)
    console.log(JSON.stringify(result))
    if (!result.matched) process.exitCode = 1
  } catch {
    console.error('Usage: node served-readback.mjs --local-185|--local-242 < private-input.json')
    process.exitCode = 2
  }
}
