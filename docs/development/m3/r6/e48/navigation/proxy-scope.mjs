// Injected only into the isolated controller driver. Never opens a browser
// or creates a platform session. The controller owns the backend process.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { selectWeb, switchWeb } from './proxy-assets.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const frontend = '/work/C/backend/tests/retire19/frontend/'
const database = '/work/C/app/backend/prisma/dev.db'

export function previewSession(ledger, portRows) {
  let server, index, last
  const stages = []
  const log = event => console.log('E48_PROXY ' + JSON.stringify(event))

  async function online(role, expected) {
    const seq = stages.length
    assert.equal(role, ['N', 'C', 'R', 'C'][seq])
    assert.equal(Boolean(expected), seq !== 0)
    if (seq) assert.equal(last, 'offline')
    assert.equal(process.cwd(), '/work/C/backend')
    assert.equal(process.env.R6_BROWSER, undefined)
    const rows = fs.readFileSync(frontend + '../rows.json')
    assert.equal(sha(rows), ledger)
    const manifest = JSON.parse(rows)
    const { steps } = await import(frontend + 'steps.mjs')
    const keep = seq ? steps(manifest, stages.at(-1), role).retain : []
    const files = selectWeb(manifest, role, keep)
    const reused = switchWeb(files, seq)
    if (!server) {
      assert.deepEqual(portRows(3000), [])
      const { launchPreview } = await import('./runtime-k11.mjs')
      server = await launchPreview('http://127.0.0.1:4000')
    }
    const { routes, history } = await import('/work/C/backend/tests/r6switchEvidence.ts')
    const reader = new DatabaseSync(database, { readOnly: true })
    const revision = () => reader.prepare('PRAGMA data_version').get().data_version
    const before = revision()
    const requests = []
    try {
      const probe = async api => {
        const live = { tree: role === 'C' ? 'C' : 'N', api: async (path, status = 200) => {
          const response = await api(path, status)
          requests.push(status)
          return response
        }}
        await routes(live)
        if (expected) {
          const record = await history(live, expected.reviewId)
          assert.equal(record.operationId, expected.operationId)
        }
      }
      index = await server.inspect(role, probe)
      assert.equal(sha(index), files.at(-1).sha256)
      assert.equal(revision(), before, 'proxy read changed the synthetic database')
      assert(portRows(3000).length > 0)
      stages.push(role)
      last = 'online'
      log({ seq, role, state: last, pid: server.pid, index: sha(index),
        files: files.length, retained: keep.length, reused, requests, unchanged: true,
        continuation: expected ? sha(JSON.stringify([expected.reviewId, expected.operationId])) : null })
    } finally { reader.close() }
  }
  async function offline() {
    assert.equal(last, 'online')
    assert.deepEqual(portRows(4000), [])
    const { verifyOutage } = await import(frontend + 'outage.mjs')
    const status = await verifyOutage(index)
    assert(portRows(3000).length > 0)
    last = 'offline'
    log({ seq: stages.length - 1, state: last, pid: server.pid, index: sha(index), status })
  }
  async function close() {
    if (!server) return
    await server.stop()
    assert.deepEqual(portRows(3000), [])
    assert.equal(fs.existsSync('/proc/' + server.pid), false)
    log({ state: 'closed', pid: server.pid, portFree: true, exited: true })
  }
  return { online, offline, close }
}
