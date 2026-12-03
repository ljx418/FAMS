/**
 * The synthetic old-business HTTP host.
 *
 * Contract: FAMS mainline integration contract v1.1 section 7 (旧业务HTTP样本独立synthetic_control)
 * and the R1 addendum section 2.
 *
 * This host answers the old business endpoints with a fixed synthetic response set. It is
 * a test helper, not a product: it is never registered in the normal application, never
 * published and never installed into the normal frontend.
 *
 * Its rules:
 *  - every answer carries the `x-fams-synthetic-control` marker, so a response can never
 *    be mistaken for a real one;
 *  - the real G1 read is never replaced by a synthetic answer. The read-only research
 *    history is served by the real presentation host and by the admitted inputs;
 *  - a route without a fixture is refused with 404 and the missing route is named. An
 *    empty answer never hides a missing fixture;
 *  - the synthetic operation has a real observable lifecycle: it moves from queued over
 *    running to a terminal state, so a UI probe can observe the progress and the stop;
 *  - the host answers the CORS preflight of the isolated profile and refuses everything
 *    else.
 *
 * Run inside the approved isolated profile:
 *   cd /repo/backend && node --import node_modules/tsx/dist/loader.mjs \
 *     scripts/platform/mainline-integration-test-host.ts --port 4010 --receipts /work/out/synthetic-receipts.json
 */

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

function argumentValue(name: string, fallback: string): string {
  const index = process.argv.indexOf(`--${name}`)
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1]
  return fallback
}

const port = Number(argumentValue('port', '4010'))
const host = argumentValue('host', '127.0.0.1')
const receiptPath = argumentValue('receipts', '')
const controllerPort = Number(argumentValue('controller-port', '0'))
const moduleDirectory = path.dirname(new URL(import.meta.url).pathname)

type SyntheticRoute = {
  method: string
  path: string
  scenario: string
  status: number
  body: unknown
}

type ScenarioModule = {
  SYNTHETIC_CONTROL_MARKER: string
  SYNTHETIC_CONTROL_SCENARIO_ID: string
  syntheticRoute: (method: string, pathname: string) => SyntheticRoute | null
  syntheticRouteReceipt: () => unknown
  syntheticOperationState: (operationId: string, step: number) => unknown
  syntheticOperationLifecycle: string[]
}

/**
 * The scenario module is loaded at runtime.
 *
 * The module lives in the scripts directory and is plain JavaScript. Loading it through a
 * runtime URL keeps the type wiring of this TypeScript file independent of the module
 * format of the scenario table.
 */
const scenariosUrl = pathToFileURL(
  path.resolve(moduleDirectory, '../../../scripts/mainline-integration-scenarios.mjs'),
).href
const scenarios = await import(scenariosUrl) as ScenarioModule

type Receipt = {
  at: string
  method: string
  path: string
  status: number
  scenario: string | null
}

const receipts: Receipt[] = []
/** The read counter of every synthetic operation. It drives the observable lifecycle. */
const operationSteps = new Map<string, number>()

function writeReceipts(): void {
  if (!receiptPath) return
  fs.mkdirSync(path.dirname(receiptPath), { recursive: true })
  fs.writeFileSync(receiptPath, `${JSON.stringify(receipts, null, 2)}\n`, 'utf8')
}

function corsHeaders(request: http.IncomingMessage): Record<string, string> {
  const origin = String(request.headers.origin ?? '')
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept',
    'Access-Control-Allow-Credentials': 'true',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  }
  if (origin.length > 0) {
    headers['Access-Control-Allow-Origin'] = origin
    headers['Vary'] = 'Origin'
  }
  return headers
}

const server = http.createServer((request, response) => {
  const method = String(request.method ?? 'GET').toUpperCase()
  const requestPath = String(request.url ?? '/')
  const pathname = requestPath.split('?')[0]
  const extraHeaders = corsHeaders(request)

  if (method === 'OPTIONS') {
    // The preflight of the isolated profile. It never reaches a fixture.
    response.statusCode = 204
    for (const [key, value] of Object.entries(extraHeaders)) response.setHeader(key, value)
    response.setHeader(scenarios.SYNTHETIC_CONTROL_MARKER, scenarios.SYNTHETIC_CONTROL_SCENARIO_ID)
    response.end()
    return
  }

  const chunks: Buffer[] = []
  request.on('data', (chunk: Buffer) => chunks.push(chunk))
  request.on('end', () => {
    const route = scenarios.syntheticRoute(method, pathname)
    let status = 200
    let payload: unknown = route ? route.body : null
    let scenario = route ? route.scenario : null

    if (!route) {
      // A route without a fixture is refused and named. It never answers an empty object.
      status = 404
      scenario = 'no-fixture'
      payload = {
        code: 'NO_SYNTHETIC_FIXTURE',
        message: `the synthetic host has no fixture for ${method} ${pathname}`,
        synthetic_control: scenarios.SYNTHETIC_CONTROL_SCENARIO_ID,
        knownScenarios: scenarios.syntheticRouteReceipt(),
      }
    } else if (route.scenario === 'operation' || route.scenario === 'operation-queued') {
      // The synthetic operation has a real lifecycle: queued → running → terminal.
      const step = operationSteps.get(pathname) ?? 0
      operationSteps.set(pathname, step + 1)
      payload = scenarios.syntheticOperationState(pathname, step)
      scenario = `operation-step-${step}`
    } else if (route.scenario === 'daily-review') {
      const id = pathname.split('/').at(-1) ?? ''
      const detail = route.body as { report: Record<string, unknown> }
      payload = { ...detail, id, report: { ...detail.report, reviewId: id,
        strategy: { assessment: { status: 'synthetic_control', conclusion: `合成复盘证据 ${id}` } } } }
    }

    receipts.push({
      at: new Date().toISOString(),
      method,
      path: pathname,
      status,
      scenario,
    })
    writeReceipts()

    const body = JSON.stringify(payload)
    response.statusCode = status
    for (const [key, value] of Object.entries(extraHeaders)) response.setHeader(key, value)
    response.setHeader('Content-Type', 'application/json; charset=utf-8')
    response.setHeader(scenarios.SYNTHETIC_CONTROL_MARKER, scenarios.SYNTHETIC_CONTROL_SCENARIO_ID)
    response.end(body)
  })
})

server.listen(port, host, () => {
  process.stdout.write(`synthetic old-business host listening on http://${host}:${port}\n`)
  process.stdout.write(`${JSON.stringify(scenarios.syntheticRouteReceipt())}\n`)
})

// A separate, private control surface answers reads only. It has no command handler.
const controller = controllerPort ? http.createServer((request, response) => {
  const method = request.method ?? 'GET'
  const pathname = (request.url ?? '/').split('?')[0]
  const origin = String(request.headers.origin ?? '')
  const allowedOrigin = ['http://127.0.0.1:4173', 'http://localhost:4173'].includes(origin)
  const status = !allowedOrigin ? 403 : method !== 'GET' ? 405 : ['/session', '/status'].includes(pathname) ? 200 : 404
  receipts.push({ at: new Date().toISOString(), method, path: `controller:${pathname}`, status, scenario: 'synthetic-control-read-only' })
  writeReceipts()
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store',
    ...(allowedOrigin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' } : {}),
    [scenarios.SYNTHETIC_CONTROL_MARKER]: scenarios.SYNTHETIC_CONTROL_SCENARIO_ID })
  response.end(JSON.stringify(status === 200 ? { synthetic_control: true, controller: { status: 'ready' },
    frontend: { healthy: true, owned: false }, backend: { healthy: true, owned: false } } : { code: 'SYNTHETIC_CONTROL_REFUSED' }))
}) : null
controller?.listen(controllerPort, host)

const shutdown = () => {
  writeReceipts()
  let remaining = controller ? 2 : 1
  const closed = () => { remaining -= 1; if (!remaining) process.exit(0) }
  server.close(closed); server.closeIdleConnections()
  if (controller) { controller.close(closed); controller.closeIdleConnections() }
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
