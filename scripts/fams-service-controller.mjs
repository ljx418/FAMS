import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { codeIdentity, controllerPort, lockLifecycle, normalRuntime, problem, protocol } from './fams-lifecycle-coordination.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const frontendOrigins = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:3100',
  'http://127.0.0.1:3100',
]

export function createServiceController(lifecycle, source) {
  const { port } = lifecycle
  const approvedOrigins = new Set(frontendOrigins)
  const sessions = new Map()
  const commands = new Map()
  let active = null
  const terminal = new Set(['succeeded', 'failed', 'busy'])

  const json = (res, status, value) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(`${JSON.stringify(value)}\n`)
  }
  const readBody = async req => {
    const chunks = []
    let size = 0
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      size += chunk.length
      if (size > 8192) {
        req.resume()
        throw problem('request_too_large', 'request_too_large')
      }
      chunks.push(chunk)
    }
    return JSON.parse(Buffer.concat(chunks).toString() || '{}')
  }
  const safeReason = error => {
    if (error?.code === 'LIFECYCLE_BUSY' && /^[a-z_]+$/.test(error.message)) return error.message
    if (error?.code === 'WAIT_QUIESCENCE') return 'service_health_or_identity_unknown'
    if (error?.code === 'ERR_ASSERTION') return 'service_identity_changed'
    if (error?.code === 'backend_busy') return error.code
    if (['LIFECYCLE_BUSY', 'LIFECYCLE_UNKNOWN', 'SERVICE_STOP_PENDING', 'CONTROLLED_START_FAILED',
      'PID_CAS_CONFLICT', 'PID_RECORD_PENDING'].includes(error?.code)) return error.code.toLowerCase()
    return 'service_operation_failed'
  }
  const serviceStatus = async side => {
    let observed
    try {
      observed = lifecycle.observe(side)
      if (!observed) return { running: false, pid: null, owned: false, healthy: false, status: 'stopped' }
      const health = await lifecycle.checkReady(side, observed)
      if (JSON.stringify(observed) !== JSON.stringify(lifecycle.observe(side))) throw new Error('identity changed')
      return { running: true, pid: observed.info.pid, owned: true, healthy: true,
        status: health?.busy ? 'busy' : health?.missingBackup ? 'degraded' : 'ready' }
    } catch (error) {
      return { running: observed ? true : null, pid: observed?.info.pid ?? error.pid ?? null,
        owned: Boolean(observed), healthy: false, status: error.code === 'SERVICE_STOP_PENDING' ? 'stop_pending' : 'unknown' }
    }
  }
  const status = async () => {
    let blocked
    try { blocked = lifecycle.block() } catch { blocked = 'lifecycle_identity_unknown' }
    const [frontend, backend] = await Promise.all(['frontend', 'backend'].map(serviceStatus))
    return {
      schemaVersion: 'fams.service-controller.status.v1',
      controller: { status: 'ready', port, pid: process.pid },
      lifecycle: { status: blocked || active ? 'busy' : 'observable', reason: blocked ?? (active ? 'command_in_progress' : null) },
      frontend, backend,
      latestCommand: (() => {
        const command = [...commands.values()].at(-1)
        return command ? { commandId: command.commandId, status: command.status, error: command.error, retryable: command.retryable } : null
      })(),
      allowedTargets: ['frontend', 'backend', 'all'],
      allowedActions: ['stop', 'restart'],
    }
  }
  const setStatus = (command, value) => {
    command.status = value
    command.updatedAt = new Date().toISOString()
  }
  const executeCommand = async (command, lock) => {
    const fence = () => lifecycle.fence(lock)
    let effect = false
    try {
      setStatus(command, 'draining')
      await lifecycle.controller()
      const names = command.target === 'all' ? ['frontend', 'backend'] : [command.target]
      const current = Object.fromEntries(names.map(side => [side, lifecycle.observe(side)]))
      const expectation = names.includes('backend') && (current.backend || command.action === 'restart')
        ? await lifecycle.bindDatabase() : undefined
      const check = (side, ready) => lifecycle.checkReady(side, ready, undefined, side === 'backend' ? expectation : undefined)
      const drain = async () => {
        if (current.backend) {
          const observed = await check('backend', current.backend)
          if (observed.busy) throw problem('backend_busy', 'backend_busy')
        }
        fence()
        if (names.some(side => JSON.stringify(current[side]) !== JSON.stringify(lifecycle.observe(side)))) {
          throw problem('WAIT_QUIESCENCE', 'Service ownership changed while draining')
        }
      }
      await drain()
      setStatus(command, 'stopping')
      for (const side of names) {
        if (!current[side]) continue
        await drain()
        try {
          await lifecycle.stop(side, current[side], fence, 20_000, async () => {
            if (side === 'backend' && (await check(side, current[side])).busy) {
              throw problem('backend_busy', 'backend_busy')
            }
          })
          effect = true
        } catch (error) {
          effect ||= error.signalStarted !== false
          throw error
        }
        current[side] = null
      }
      if (command.action === 'restart') {
        setStatus(command, 'starting')
        for (const side of names) {
          effect = true
          await lifecycle.launch(side, { fence, expectation: side === 'backend' ? expectation : undefined, effect: value => {
            command.effects ??= {}
            command.effects[side] = { ...command.effects[side], pid: value.pid ?? value.spawnPid ?? command.effects[side]?.pid,
              progress: value.cleanup ?? value.handoff ?? 'spawned', ...(value.cleanup === 'pending' && { reason: 'cleanup_pending' }) }
          } })
        }
        setStatus(command, 'checking')
        for (const side of names) {
          const observed = lifecycle.observe(side)
          if (!observed) throw problem('CONTROLLED_START_FAILED', 'Service exited during final check')
          await check(side, observed)
        }
      }
      command.result = await status()
      if (command.action === 'restart' && names.some(side => !command.result[side].healthy || !command.result[side].owned)) {
        throw problem('CONTROLLED_START_FAILED', 'Service readiness drifted before final status')
      }
      setStatus(command, 'succeeded')
    } catch (error) {
      const wait = ['LIFECYCLE_BUSY', 'WAIT_QUIESCENCE', 'backend_busy', 'SERVICE_STOP_PENDING', 'PID_RECORD_PENDING'].includes(error?.code)
      setStatus(command, wait ? 'busy' : 'failed')
      command.error = safeReason(error)
      command.retryable = wait && !effect
      if (error.secondary?.length) command.cleanupPending = true
    } finally {
      try { lock.release() } finally { active = null }
    }
  }
  const originAllowed = req => approvedOrigins.has(String(req.headers.origin || '')) ||
    ['http://127.0.0.1:' + port, 'http://localhost:' + port].includes(req.headers.origin)
  const hostAllowed = (req) => [`127.0.0.1:${port}`, `localhost:${port}`].includes(String(req.headers.host || ''))
  const sessionId = (req) => /(?:^|; )fams_controller_session=([^;]+)/.exec(String(req.headers.cookie || ''))?.[1]
  const sessionAllowed = (req) => {
    const id = sessionId(req)
    const expiry = id ? sessions.get(id) : null
    return Boolean(expiry && expiry > Date.now())
  }

  const recoveryHtml = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>FAMS 服务控制</title><style>body{margin:0;font:15px system-ui;background:#f4f7fb;color:#0f172a;display:grid;place-items:center;min-height:100vh}.box{width:min(600px,calc(100vw - 32px));background:#fff;border:1px solid #dbe3ee;border-radius:8px;padding:24px;box-shadow:0 16px 50px #0f172a1a}button,a{padding:10px 14px;border-radius:6px;border:1px solid #94a3b8;background:#fff;color:#0f172a;text-decoration:none;margin-right:8px}button.primary{background:#1d4ed8;color:#fff;border-color:#1d4ed8}pre{white-space:pre-wrap;background:#f8fafc;padding:12px;border-radius:6px}</style><body><main class="box"><h1>FAMS 服务控制</h1><p>控制器独立运行；关闭全部仅关闭业务前后端。</p><pre id="state">正在读取真实状态…</pre><button class="primary" data-target="all" data-action="restart">重启全部</button><button data-target="frontend" data-action="restart">重启前端</button><button data-target="backend" data-action="restart">重启后端</button><a href="http://localhost:3000/">返回 FAMS</a><script>
  const state = document.querySelector('#state');
  let commandId = new URLSearchParams(location.search).get('commandId');
  let retry = null;
  async function refresh() {
    const stateURL = commandId ? '/commands/' + encodeURIComponent(commandId) : '/status';
    const response = await fetch(stateURL, { credentials: 'include' });
    if (response.status === 404 || response.status === 401) {
      commandId = null;
      return refresh();
    }
    const value = await response.json();
    if (value.commandId && value.status === 'busy' && value.retryable) retry = value;
    else retry = null;
    state.textContent = JSON.stringify(value, null, 2);
  }
  document.querySelectorAll('button').forEach(button => button.onclick = async () => {
    const { target, action } = button.dataset;
    const requestId = retry?.target === target && retry?.action === action ? retry.requestId : crypto.randomUUID();
    const response = await fetch('/commands', { method: 'POST', headers: { 'content-type': 'application/json' },
      credentials: 'include', body: JSON.stringify({ target, action, requestId }) });
    const result = await response.json();
    if (result.commandId) commandId = result.commandId;
    state.textContent = JSON.stringify(result, null, 2);
    setTimeout(refresh, 1000);
  });
  refresh();
  setInterval(refresh, 3000);
  </script></main></body></html>`

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://127.0.0.1:${port}`)
      if (!hostAllowed(req)) return json(res, 403, { error: 'host_not_allowed' })
      if (req.method === 'OPTIONS') {
        if (!originAllowed(req)) return json(res, 403, { error: 'origin_not_allowed' })
        res.writeHead(204, { 'access-control-allow-origin': req.headers.origin, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET,POST,OPTIONS' })
        return res.end()
      }
      if (req.headers.origin && !originAllowed(req)) return json(res, 403, { error: 'origin_not_allowed' })
      if (originAllowed(req)) {
        res.setHeader('access-control-allow-origin', req.headers.origin)
        res.setHeader('access-control-allow-credentials', 'true')
      }
      if (req.method === 'GET' && url.pathname === '/session') {
        if (!originAllowed(req)) return json(res, 403, { error: 'origin_required' })
        const id = randomUUID()
        sessions.set(id, Date.now() + 30 * 60_000)
        res.setHeader('set-cookie', `fams_controller_session=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=1800`)
        return json(res, 200, { status: 'issued', expiresInSeconds: 1800 })
      }
      if (req.method === 'GET' && url.pathname === '/coordination') {
        return json(res, 200, { schemaVersion: protocol, port, pid: process.pid, boot: lifecycle.boot, source })
      }
      if (req.method === 'GET' && url.pathname === '/status') return json(res, 200, await status())
      if (req.method === 'GET' && url.pathname === '/recovery') {
        if (!sessionAllowed(req)) {
          const id = randomUUID()
          sessions.set(id, Date.now() + 30 * 60_000)
          res.setHeader('set-cookie', `fams_controller_session=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=1800`)
        }
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        return res.end(recoveryHtml)
      }
      if (!sessionAllowed(req)) return json(res, 401, { error: 'controller_session_required' })
      if (req.method === 'POST' && url.pathname === '/commands') {
        if (req.headers['content-type'] !== 'application/json') return json(res, 415, { error: 'json_required' })
        const body = await readBody(req)
        if (!body || !['frontend', 'backend', 'all'].includes(body.target) || !['stop', 'restart'].includes(body.action) || typeof body.requestId !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(body.requestId)) {
          return json(res, 422, { error: 'invalid_command_contract' })
        }
        const existing = [...commands.values()].find(item => item.requestId === body.requestId)
        if (existing && (existing.target !== body.target || existing.action !== body.action)) {
          return json(res, 409, { error: 'request_id_conflict' })
        }
        if (existing && (!terminal.has(existing.status) || !existing.retryable)) return json(res, 202, existing)
        if (active) return json(res, 409, { error: 'command_in_progress' })
        const command = existing ?? { commandId: randomUUID(), requestId: body.requestId, target: body.target,
          action: body.action, createdAt: new Date().toISOString() }
        commands.set(command.commandId, command)
        let lock
        try {
          lock = lockLifecycle(lifecycle.runtime)
          lifecycle.fence(lock)
        } catch (error) {
          lock?.release()
          setStatus(command, 'busy')
          command.error = safeReason(error)
          command.retryable = true
          return json(res, 409, command)
        }
        delete command.error
        command.retryable = false
        active = command
        setStatus(command, 'queued')
        setTimeout(() => void executeCommand(command, lock), 25)
        return json(res, 202, command)
      }
      const match = /^\/commands\/([a-f0-9-]+)$/.exec(url.pathname)
      if (req.method === 'GET' && match) return commands.has(match[1]) ? json(res, 200, commands.get(match[1])) : json(res, 404, { error: 'command_not_found' })
      return json(res, 404, { error: 'not_found' })
    } catch (error) {
      if (!res.headersSent) return json(res, error.code === 'request_too_large' ? 413 : 400,
        { error: error.code === 'request_too_large' ? error.code : 'request_or_status_unavailable' })
      res.end()
    }
  })
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = controllerPort(process.env.FAMS_CONTROLLER_PORT)
  const lifecycle = normalRuntime(root, { port })
  const server = createServiceController(lifecycle, codeIdentity(root))
  server.on('error', error => {
    console.error(`FAMS service controller failed on 127.0.0.1:${port}:`, error)
    process.exitCode = 1
  })
  server.listen(port, '127.0.0.1', () => {
    console.log(`FAMS service controller ready at http://127.0.0.1:${port}`)
  })
}

