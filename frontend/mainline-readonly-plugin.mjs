import path from 'node:path'
import { pathToFileURL } from 'node:url'
import fs from 'node:fs'
import crypto from 'node:crypto'

const prefixes = ['/api/v1/research-history', '/api/v1/platform-performance']
const matches = url => prefixes.some(prefix => url === prefix || url.startsWith(`${prefix}/`) || url.startsWith(`${prefix}?`))
const privateArtifact = url => {
  let value = String(url).split('?')[0]
  for (let i = 0; i < 3; i++) {
    try { const decoded = decodeURIComponent(value); if (decoded === value) break; value = decoded } catch { return true }
  }
  return /(?:^|[\/\\])(?:platform-readonly|g1-input)(?:[\/\\]|$)/i.test(value)
}

// The normal frontend owns these finite read-only routes; no second listener or DB is opened.
export function mainlineReadonlyPlugin(frontend) {
  const install = async server => {
    let host = null
    let closed = false
    const runtime = path.join(frontend, 'platform-readonly/runtime.mjs')
    const repositoryRoot = path.join(frontend, 'platform-readonly/repository')
    const sandbox = process.env.FAMS_RESEARCH_SANDBOX === 'mainline-integration-v1'
    const testPort = sandbox && /^\d+$/.test(process.env.FAMS_MAINLINE_TEST_PORT || '') ? process.env.FAMS_MAINLINE_TEST_PORT : null
    const port = testPort || '3000'
    let loadedRuntimeSha256 = null
    try { loadedRuntimeSha256 = crypto.createHash('sha256').update(fs.readFileSync(runtime)).digest('hex') } catch { /* Missing runtime remains a local 503, not a whole-App crash. */ }
    const ready = import(pathToFileURL(runtime).href).then(async module => {
      host = await module.createMainlinePresentationHost({
        inputRoot: sandbox ? '/repo/docs/g1-input' : path.join(repositoryRoot, 'docs/g1-input'),
        repositoryRoot: sandbox ? '/repo' : repositoryRoot,
        publicOrigins: [`http://127.0.0.1:${port}`, `http://localhost:${port}`],
      })
      if (closed) await host.close()
      return host
    }).catch(() => null)
    server.middlewares.use((req, res, next) => {
      if (privateArtifact(req.url || '')) {
        res.writeHead(404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ code: 'NOT_PUBLIC' }))
        return
      }
      if (!matches(String(req.url || ''))) return next()
      void ready.then(api => {
        if (!api || closed) {
          res.writeHead(503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
          res.end(JSON.stringify({ code: 'READONLY_PRESENTATION_UNAVAILABLE', message: '只读资料服务尚未就绪', retryable: true }))
          return
        }
        res.setHeader('x-fams-readonly-runtime-sha256', loadedRuntimeSha256 || 'unavailable')
        try { api.middleware(req, res, next) } catch {
          if (!res.headersSent) res.writeHead(503, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
          if (!res.writableEnded) res.end(JSON.stringify({ code: 'READONLY_PRESENTATION_UNAVAILABLE' }))
        }
      })
    })
    server.httpServer?.once('close', () => {
      closed = true
      void ready.then(api => api?.close())
    })
  }
  return { name: 'fams-mainline-readonly', configureServer: install, configurePreviewServer: install }
}
