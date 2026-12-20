// Passive verification. No live endpoint, credentials, or fallback to "latest".
import fs from 'node:fs'
import { pathToFileURL } from 'node:url'

const channels = ['alipay', 'tonghuashun']
const digest = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
const id = v => typeof v === 'string' && /^[A-Za-z0-9][\w.-]{0,127}$/.test(v)
const known = p => p?.userId === 'default' && channels.includes(p.account) &&
  ['manual','open','pre_close'].includes(p.sessionType) && id(p.reviewId) &&
  p.reviewId.toLowerCase() !== 'latest' && id(p.operationId)

export function checkProjection(pin, projection) {
  if (!known(pin)) return ['EXPECTATION']
  const d = projection?.detail, w = projection?.workflow, h = projection?.reportHtml
  const gaps = []
  for (const [code, part, mime] of [
    ['DETAIL', d, 'application/json'], ['WORKFLOW', w, 'application/json'], ['HTML', h, 'text/html'],
  ]) {
    if (part?.http !== 200 || !Number.isSafeInteger(part.bytes) || part.bytes <= 0 ||
      typeof part.contentType !== 'string' || part.contentType.split(';')[0].trim().toLowerCase() !== mime)
      gaps.push(code + '_RESPONSE')
  }
  if (d?.reviewId !== pin.reviewId || d?.operationId !== pin.operationId || d?.userId !== pin.userId)
    gaps.push('DETAIL_IDENTITY')
  if (d?.status !== 'completed' || d?.operationStatus !== 'completed') gaps.push('NOT_COMPLETE')
  if ([d?.portfolioActionSummaryAccount, d?.reportPortfolioActionSummaryAccount,
    d?.reportJsonPortfolioActionSummaryAccount].some(value => value !== pin.account)) gaps.push('CHANNEL')
  if (w?.reviewId !== pin.reviewId || w?.reviewStatus !== 'completed' || w?.sessionType !== pin.sessionType)
    gaps.push('WORKFLOW_IDENTITY')
  if (h?.metadataReviewId !== pin.reviewId) gaps.push('HTML_IDENTITY')
  return gaps
}

function only(text, pattern) {
  const matches = [...text.matchAll(pattern)]
  return matches.length === 1 ? matches[0][1] : null
}

function account(report) {
  return report?.decisionSummary?.portfolioActionSummary?.account
}

function triplet(pin, group) {
  if (!known(pin)) return ['EXPECTATION']
  const parts = {}
  for (const [key, tail] of [['detail',''],['workflow','/workflow'],['reportHtml','/report.html']]) {
    const r = group?.[key]
    const expectedPath = '/api/v1/daily-reviews/' + pin.reviewId + tail + '?userId=default'
    if (r?.method !== 'GET' || r.path !== expectedPath || r.redirected !== false
        || typeof r.body !== 'string') return ['ROUTE']
    parts[key] = { http:r.status, contentType:r.contentType, bytes:Buffer.byteLength(r.body) }
  }
  try {
    const d = JSON.parse(group.detail.body), w = JSON.parse(group.workflow.body)
    if (typeof d.reportJson !== 'string') return ['INVALID_PAYLOAD']
    const stored = JSON.parse(d.reportJson)
    if (d.operation?.id !== pin.operationId || d.operation.userId !== pin.userId ||
      d.sessionType !== pin.sessionType) return ['OPERATION_OR_SESSION']
    // Match only the generated hero metadata. Mentions elsewhere do not count.
    const html = group.reportHtml.body
    if (!html.startsWith('<!doctype html>') || html.includes('<!--') ||
      html.split('<header').length !== 2) return ['HTML_HEADER']
    const header = only(html, /<body><main class="shell"><header class="hero">([\s\S]*?)<\/header>/g)
    if (!header) return ['HTML_HEADER']
    return checkProjection(pin, {
      detail: { ...parts.detail, reviewId:d.id, operationId:d.operationId, userId:d.userId,
        status:d.status, operationStatus:d.operation.status,
        portfolioActionSummaryAccount:d.portfolioActionSummary?.account ?? account(d.report),
        reportPortfolioActionSummaryAccount:account(d.report),
        reportJsonPortfolioActionSummaryAccount:account(stored) },
      workflow: { ...parts.workflow, reviewId:w.reviewId, reviewStatus:w.reviewStatus, sessionType:w.sessionType },
      reportHtml: { ...parts.reportHtml,
        metadataReviewId:only(header, /<div class="meta">复盘ID ([A-Za-z0-9][\w.-]{0,127}) · 数据契约 [^<]+<\/div>/g) },
    })
  } catch {
    return ['INVALID_PAYLOAD']
  }
}

export function inspect(pins, record) {
  const gaps = []
  if (!digest(pins?.ledger) || !digest(pins?.backend) ||
    pins.ledger !== record?.ledger || pins.backend !== record?.backend) gaps.push('BUILD')
  if (pins?.alipay?.reviewId === pins?.tonghuashun?.reviewId ||
    pins?.alipay?.operationId === pins?.tonghuashun?.operationId) gaps.push('DUPLICATE_BINDING')
  for (const channel of channels) {
    const problems = pins?.[channel]?.account === channel
      ? triplet(pins[channel], record?.[channel]) : ['EXPECTATION']
    for (const code of problems) gaps.push(channel+':'+code)
  }
  return { scope:'projection-identity-only', matched:gaps.length === 0, gaps }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3 || process.stdin.isTTY) throw Error()
    const path = process.argv[2]
    if (!fs.lstatSync(path).isFile() || fs.statSync(path).size > 16384) throw Error()
    const pins = JSON.parse(fs.readFileSync(path, 'utf8'))
    let size = 0
    const chunks = []
    for await (const chunk of process.stdin) {
      size += chunk.length
      if (size > 32 * 1024 * 1024) throw Error()
      chunks.push(chunk)
    }
    const result = inspect(pins, JSON.parse(Buffer.concat(chunks).toString('utf8')))
    console.log(JSON.stringify(result))
    if (!result.matched) process.exitCode = 1
  } catch {
    console.error('Invalid input. Usage: node readback.mjs PINS.json < RESPONSES.json')
    process.exitCode = 2
  }
}
