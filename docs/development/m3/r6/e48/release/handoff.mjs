// Read existing isolated evidence only. A complete index is NOT release approval.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { k11Observation, k11Differentials } from '../business/diagnose.mjs'
import { replayAudit } from '../business/replay-audit.mjs'
import { decode, verify } from '../controller/verify.mjs'
import { audit as proxyAudit } from '../navigation/proxy-audit.mjs'
import { audit as perfAudit } from '../performance/audit.mjs'
import { layers as g6 } from '../regression/matrix.mjs'
import { dependencies } from './dependencies.mjs'
import { installed } from './installed.mjs'
import { imageAudit } from './image-audit.mjs'
import { sourceAudit } from './source-audit.mjs'
import { k11Identity } from './identity.mjs'
import { verifySlots } from './slots-audit.mjs'
import { verifyCompact } from './compact-audit.mjs'
import { verifyInflight } from '../controller/inflight-audit.mjs'
import { verifyAck } from '../controller/ack-audit.mjs'
import { reconcile } from './slots-prepare.mjs'

const local = name => fileURLToPath(new URL(name, import.meta.url))
const json = (name, hash) => JSON.parse(read(local(name), hash))
function pipe(home, batch, digest) {
  const root = home + '/' + batch
  const files = fs.readdirSync(root).filter(name => name.endsWith('.log.pipe'))
  assert.equal(files.length, 1)
  return read(root + '/' + files[0], digest)
}

export function bindRows(rows, digests, expected) {
  assert.equal(rows.length, 108)
  assert.equal(digests.length, rows.length)
  const result = {}
  for (const [i, row] of rows.entries()) {
    assert.equal(row.num, String(i + 1).padStart(3, '0'))
    assert.equal(row.raw, digests[i])
    assert(row.ok && row.pass === row.tests && row.tests === row.expected && row.exit === 0)
    result[row.num] = { test: row.test, suite: row.cls, passed: row.pass, raw: row.raw }
  }
  assert.equal(sha(digests.join('\n') + '\n'), expected.receiptIndex)
  assert.equal(result['060'].raw, expected.case060)
  return result
}

async function matrix(work, space, layers, expected) {
  const root = work + '/e48/plan-a-integration/'
  const tools = root + 'k11hooks-13/'
  for (const [name, hash] of Object.entries(expected.files)) read(tools + name, hash)
  const { plan } = await import(pathToFileURL(tools + 'matrix.mjs'))
  const { audit } = await import(pathToFileURL(tools + 'audit.mjs'))
  const audited = audit(plan(work, space), 'matrix-13')
  assert.deepEqual(audited.layers, { ...layers, hooks: expected.hooks })
  for (const field of ['ok', 'units', 'series', 'peak', 'id', 'receiptIndex', 'failures'])
    assert.deepEqual(audited[field], expected[field], field)
  assert(audited.ok)
  const { results } = JSON.parse(read(root + 'matrix-13/result.json'))
  return bindRows(results, audited.rawDigests, expected)
}

// The historical performance report inherits G6 variant metadata. Its four
// invocations must prove they did NOT mount either regression-only overlay.
export function ordinaryRun(bytes, key) {
  assert(['B1', 'source', 'NC', 'CN'].includes(key))
  const lines = bytes.toString().split('\n')
  assert(!lines.some(line => /^D47E_PATCH_(APPLIED|VERIFIED) variant-/.test(line)))
  const isolation = lines.filter(line => line.startsWith('D47E_ISOLATION_VERIFIED '))
  assert.equal(isolation.length, 1)
  const source = key === 'source'
  assert(isolation[0].endsWith(' candidate=1 rollback=0 decision=0 source=' + Number(source)
    + ' lifecycle=0 compile=none variant=none'))
  assert.equal(lines.filter(line => line.startsWith('D47E_LAYERS ')).length, source ? 0 : 1)
}

function performanceReport(home, layers) {
  const performance = perfAudit(home, 'k11')
  const archived = json('../performance/compat/admission-evidence.json',
    '2a6534266fef48382dc173577702af112e4b59f341839d310f229fd2b0a047bf')
  assert.deepEqual(performance, archived.performance)
  const { none, control, ...shared } = performance.layers
  const ordinary = Object.fromEntries(Object.entries(layers).filter(([key]) => !['none', 'control'].includes(key)))
  assert.deepEqual(shared, ordinary)
  assert.deepEqual({ none, control }, { none: g6.none, control: g6.control })
  for (const { key, hash } of performance.reports) ordinaryRun(pipe(home, 'k11-' + key + '-01', hash), key)
  return { performance, unusedVariantMetadata: { none, control } }
}

export async function handoff(work, space) {
  const { layers, adapted } = json('../regression/k11-result.json',
    '8221ff2bd3ec482032bafa0374796be71e1fcec5405634deea99996adf70b1ce')
  const { ledger, C } = k11Identity()
  assert.equal(layers.C, C)
  assert.equal(layers.ledger, ledger)
  const install = installed(work, space, 'K11', '11')
  assert.deepEqual(install, json('k11-install.json'))
  assert.equal(install.ledger, ledger)
  const { report } = await imageAudit(work)
  assert.deepEqual(report, json('k11-image.json'))
  const source = await sourceAudit(work)
  assert.deepEqual(source,json('k11-source.json'))
  assert.equal(source.rebuilt.ledger,ledger)
  assert.equal(source.rebuilt.kit.entry,report.inputs.sha256)
  const deps = await dependencies(work)
  assert.equal(deps.ledger, ledger)
  const units = await matrix(work, space, layers, adapted)
  const replay = await replayAudit(work)
  assert.deepEqual(replay, json('../business/k11-replay.json'))
  assert.equal(replay.C, C)
  assert.equal(replay.ledger, ledger)
  for (const { num, test } of replay.results) assert.equal(units[num].test, test)
  const home = work + '/e48/plan-a-host-codex'
  const { performance, unusedVariantMetadata } = performanceReport(home, layers)


  const { prior, current } = json('../controller/k11-result.json')
  pipe(home, 'control-k11-11', prior.raw)
  const { receipt, raw, peak } = decode(pipe(home, 'control-k11-12', current.raw), 'K11')
  assert.deepEqual({ raw, peak, ...verify(receipt, 'K11') }, current)
  const { failed, verified: { driver, ...verified } } = json('../navigation/k11-proxy.json')
  pipe(home, 'webproxy-k11-16', failed.raw)
  const proxy = proxyAudit(pipe(home, 'webproxy-k11l-17', verified.raw))
  assert.deepEqual(proxy, verified)
  assert.equal(proxy.maintenance, report.inputs.controller.amended)
  const staged = json('k11-slots.json')
  const summary = await reconcile(work)
  const slots = verifySlots(pipe(home, 'slots-k11l-19', staged.verified.raw),summary)
  assert.deepEqual(slots, staged.verified)
  assert.equal(slots.maintenance, proxy.maintenance)
  const small = json('k11-compact.json')
  const compact = verifyCompact(pipe(home, 'compact-k11l-20', small.verified.raw),summary)
  assert.deepEqual(compact, small.verified)
  assert.equal(compact.maintenance, proxy.maintenance)
  const traffic = json('../controller/k11-inflight.json')
  read(work+'/d47/final/C/backend/tests/retire19/drain.fixture',traffic.fixture)
  const inflight = verifyInflight(pipe(home, 'inflight-k11l-21', traffic.verified.raw),summary)
  assert.deepEqual(inflight,traffic.verified)
  assert.equal(inflight.maintenance,proxy.maintenance)
  const inFlightTools = {...small.tools, 'e48-control-k11.mjs':traffic.driver}
  const ackData = json('../controller/k11-ack.json')
  read(work+'/d47/final/C/backend/tests/r6switchEvidence.ts',ackData.evidence)
  const ack = verifyAck(pipe(home,'ack-k11l-22',ackData.verified.inflight.raw),summary)
  assert.deepEqual(ack,ackData.verified)
  const ackTools = {...small.tools,'e48-control-k11.mjs':ackData.driver}
  const toolBatches = [['slots-19',staged.tools],['compact-20',small.tools],
    ['inflight-21',inFlightTools],['ack-22',ackTools]]
  for (const [batch,inputs] of toolBatches) {
    const dir = work + '/e48/plan-a-integration/' + batch + '/'
    assert.deepEqual(fs.readdirSync(dir).sort(),Object.keys(inputs).sort())
    for (const [name, hash] of Object.entries(inputs)) read(dir+name,hash)
  }


  const base = k11Observation(work)
  const { storage, futureControlOnly } = k11Differentials(work)
  for (const [batch, hash] of [['webproxy-16', failed.driver], ['webproxy-17', driver]])
    read(work + '/e48/plan-a-integration/' + batch + '/e48-control-k11.mjs', hash)

  const ratios = performance.reports.flatMap(group => group.ratios)
  const reportIndex = {
    scope: 'M3 R6a K11 offline engineering evidence only',
    layers,
    build: { installedMatches: report.build.installedMatches, inputs: report.inputs.entries,
      source: report.inputs.sha256, frontend: report.frontend, externalImports: Object.keys(deps.external).length },
    install,
    regression: { files: Object.keys(units).length, series: adapted.series, index: adapted.receiptIndex },
    apiOnly: { unusedVariantMetadata, ok: performance.ok, checks: ratios.length, maxRatio: Math.max(...ratios.map(r => r.ratio)),
      cold: performance.stats.starts.map(({ order, tree, firstValidMs, coldOK }) => ({ order, tree, firstValidMs, coldOK })),
      pairs: performance.stats.summary.map(({ order, name, n, c }) => ({ order, name, n: n.p95, c: c.p95 })) },
    alipay: { initial: base.alipay, bound: storage.alipay, positiveReview: false, frozenReview: false },
    tonghuashun: { history: base.broker, futureFixtureOnly: futureControlOnly.broker.denial, currentDraft: false },
    service: { firstRefusal: prior.raw, control: current.raw, checks: current.checks, commands: current.commands },
    maintenanceOnly: { firstRefusal: failed.raw, proxy: proxy.raw, script: proxy.maintenance,
      readbacks: proxy.continuedReadbacks, browser: proxy.browser, drills: proxy.fullSwitchDrills },
    inflight, ack, replay, source,
    compactExercise: { raw:compact.raw, volume:compact.volume, filesKiB:compact.budget.kib,
      maxSampleDeltaKiB:Math.max(...compact.sampleDeltaKiB), windowsMeasured:compact.windowsMeasured,
      interruptedExit:compact.interruptedExit, checks:compact.checks, drills:compact.fullSwitchDrills },
    slotExercise: { raw: slots.raw, volume: slots.volume, filesKiB: slots.fileBlocksKiB,
      maxSampleDeltaKiB: (slots.freeBytesAtCheckpoints[0] - Math.min(...slots.freeBytesAtCheckpoints)) / 1024,
      interruptedExit: slots.interruptedExit, checks: slots.checks, drills: slots.fullSwitchDrills },
    outstanding: ['P_CURRENT_PLAN_AND_MODEL', 'V_CURRENT_ELIGIBILITY_AND_LEDGER', 'BROWSER_JOURNEYS',
      'FINAL_DELIVERY_AND_MAINTENANCE_PACKAGE', 'SAME_VOLUME_CALIBRATION_AND_SIX_DRILLS', 'HUMAN_REVIEW'],
    productionAuthorized: false,
  }
  return { reportIndex, units }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , work, space, option] = process.argv
  assert(process.argv.length === 4 || (process.argv.length === 5 && option === '--tests'))
  const { reportIndex, units } = await handoff(work, space)
  console.log(JSON.stringify(option ? { ...reportIndex, units } : reportIndex, null, 2))
}
