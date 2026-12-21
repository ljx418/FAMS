// Offline readback of the build and effective inputs. No install, execution or write access.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { pin, read, sha } from '../integration/plan.mjs'
import { k11Identity } from './identity.mjs'
import { checkExit } from './installed.mjs'
import { sourceLedger } from './image-source.mjs'
import { imageInputs } from './image-prepare.mjs'

const local = name => fileURLToPath(new URL(name, import.meta.url))

export function checkBuildSession(raw, status, checkPayload) {
  const expected = k11Identity()
  const lines = raw.split('\n')
  let cursor = -1
  function once(prefix) {
    const matches = lines.filter(l => l.startsWith(prefix))
    assert.equal(matches.length, 1, prefix)
    const position = lines.indexOf(matches[0])
    assert(position > cursor, prefix)
    cursor = position
    return matches[0].slice(prefix.length)
  }
  assert.equal(once('D47E_CANDIDATE_MOUNTED'), '')
  assert.equal(once('E48_G6_LEDGER_INSTALLED '), expected.ledger)
  assert.equal(once('CLOSURE_OK '), 'links=5')
  for (const part of ['g5-src count=7', 'g5-dist count=27']) assert.equal(once('D47E_PATCH_VERIFIED ' + part), '')
  const image = { files: expected.files, links: 0, bytes: expected.bytes, digest: expected.C }
  const base = JSON.parse(once('D47E_BASE_C_LAYER '))
  assert.deepEqual(base, { dir: '/work/C/backend/dist', ...image, expected: expected.C, ok: true })
  const layers = JSON.parse(once('D47E_LAYERS '))
  assert.deepEqual([layers.rollback, layers.candidate, layers.patched, layers.frozenDigest], [0, 1, true, expected.C])
  assert.equal(layers.n.ok, true)
  assert.equal(layers.config.ok, true)
  const isolation = once('D47E_ISOLATION_VERIFIED ')
  assert.match(isolation, /^base=\/\S+\/d47\/final candidate=1 rollback=0 decision=0 source=0 lifecycle=0 compile=none variant=none$/)
  const detail = checkPayload(once, expected, image)
  const marker = '{"phase":"e48-cgroup-probe",'
  const probe = JSON.parse(marker + once(marker))
  once('C_UNIT_MEMORY_PEAK_BYTES=')
  const peak = checkExit(lines.slice(cursor).join('\n'), status)
  assert(probe.available && probe.memoryPeakBytes > 0 && probe.memoryPeakBytes <= peak)
  assert.deepEqual([probe.memoryMaxBytes, probe.swapPeakBytes, probe.swapMaxBytes], [4294967296, 0, 0])
  for (const k of ['high', 'max', 'oom', 'oom_kill', 'oom_group_kill']) assert.equal(probe.memoryEvents[k], 0)
  return { image, ledger: expected.ledger, ...detail, peak,
    runtime: once('Service runtime: '), pipe: sha(raw) }
}

export function checkBuild(raw, status, summary) {
  return checkBuildSession(raw, status, (once, expected, image) => {
    const result = JSON.parse(once('E48_IMAGE '))
    const { read: count, sourceDigest, groups, transformed } = summary
    assert.deepEqual(result, { ledger: expected.ledger, image, version: '5.9.3', roots: 405, read: count,
      sourceDigest, transformed, groups, phaseReferences: 10, installedMatches: expected.files })
    return { installedMatches: result.installedMatches, compiler: result.version,
      roots: result.roots, phaseReferences: result.phaseReferences }
  })
}

export function checkWeb(files, rows) {
  const { frontend } = JSON.parse(read(local('../ui6-projection.json'),
    'b8617e665afab254a237acf944a282c4fa79040838025a1f0e64a93769ef9d11'))
  const inputs = {}
  for (const name of ['frontend/package.json', 'frontend/tsconfig.json', 'frontend/tsconfig.node.json',
    ...Object.keys(files).filter(n => n.startsWith('frontend/src/')).sort(),
    'ui6/templates/index.html', 'ui6/templates/postcss.config.js', 'ui6/templates/tailwind.config.js'])
    inputs[name.replace(/^(frontend|ui6\/templates)\//, '')] = files[name].sha256
  assert.equal(Object.keys(inputs).length, frontend.inputs)
  assert.equal(sha(JSON.stringify(inputs)), frontend.inputDigest)
  const outputs = Object.fromEntries(rows.filter(r => r.C && r.path.startsWith('frontend/dist/'))
    .map(r => [r.path.slice('frontend/dist/'.length), r.C]))
  assert.deepEqual(outputs, frontend.hashesAndBytes)
  assert.equal(frontend.strictErrors, 0)
  return { inputs: frontend.inputs, inputDigest: frontend.inputDigest, outputs: Object.keys(outputs).length,
    outputDigest: frontend.outputDigest, strictErrors: frontend.strictErrors }
}

export function imageLog(work) {
  const root = work + '/e48/plan-a-host-codex/image-k11-18/'
  const pipes = fs.readdirSync(root).filter(f => /^fams-d47f-e48-host-image-k11-18-\d{8}T\d{6}Z-\d+\.log\.pipe$/.test(f))
  assert.equal(pipes.length, 1)
  const log = root + pipes[0].slice(0, -5)
  return { raw: read(log + '.pipe').toString(), status: read(log + '.status').toString() }
}

export async function imageAudit(work) {
  const root = work + '/e48/plan-a-integration/'
  const tools = imageInputs(work)
  const { files, output, summary } = await sourceLedger(work)
  const rows = JSON.parse(read(root + 'k11-run-01/rows.json', k11Identity().ledger))
  const { raw, status } = imageLog(work)
  const build = checkBuild(raw, status, summary)
  const frontend = checkWeb(files, rows)
  assert.equal(summary.sha256, 'ac9dc5d445b1992171d41256b3a65df9e3ac707beffc8a45635fb9ec29d3e175')
  const staged = root + 'image-18/'
  assert.deepEqual(fs.readdirSync(staged).sort(), Object.keys(tools).sort())
  for (const [name, bytes] of Object.entries(tools)) read(staged + name, sha(bytes))
  const phase = tools['phase-read-manifest.json']
  const payloads = new Map(rows.filter(r => r.C).map(r => [r.path, r.C]))
  assert.deepEqual(pin(tools['retained-kernel.js']), payloads.get('backend/dist/services/investment-workflow/currentAdviceReadKernel.js'))
  assert.deepEqual(pin(phase), payloads.get('backend/dist/phase-read-manifest.json'))
  const { artifacts, dependencies } = JSON.parse(phase)
  for (const { path, bytes, sha256 } of [...artifacts, ...dependencies]) assert.deepEqual(payloads.get(path), { bytes, sha256 })
  return {
    report: { batch: 'K11-18', build, frontend, inputs: summary, driver: sha(tools['image-driver.mjs']) },
    files, output,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , work, mode] = process.argv
  assert(process.argv.length === 3 || (process.argv.length === 4 && mode === '--files'))
  const result = await imageAudit(work)
  assert.deepEqual(result.report, JSON.parse(read(local('k11-image.json'))))
  console.log(JSON.stringify(mode ? result : result.report))
}
