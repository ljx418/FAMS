import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { profile } from './profile.mjs'
import { rollbackIdentity } from '../release/identity.mjs'
import { candidateIdentity } from '../release/candidate-review.mjs'
import { contract60, contract84 } from '../release/candidate60.mjs'
import { contract65, contract69, contract73 } from '../release/candidate65.mjs'
import { amended, original, verifySet } from './group-stop.mjs'
import { prestartBase } from './prestart-driver.mjs'
import { S1_EXPECTED } from '../release/bplus/s1-assembly.mjs'
import {
  S1_ASSEMBLY_RECEIPT, S1_ASSEMBLY_RECEIPT_SHA, S1_CONTROL_TARGET,
  assertS1AssemblyEvidence, assertS1Receipt, assertS1StreamCheck,
  assertS1TableMatches, readS1LayerRows, s1ControlTarget, s1LayerLabel,
} from './s1-target.mjs'
import {
  assertCaptureAssemblyEvidence, captureControlTarget, isCaptureTarget,
  HISTORY_ASSEMBLY_RECEIPT, HISTORY_ASSEMBLY_RECEIPT_SHA, HISTORY_CONTROL_TARGET,
  assertHistoryAssemblyEvidence, assertHistoryReceipt, assertHistoryStreamCheck,
  assertHistoryTableFile, historyControlTarget, historyLayerLabel, readHistoryLayerRows,
} from './history-target.mjs'

const sha = b => createHash('sha256').update(b).digest('hex')
const single = rows => { assert.equal(rows.length, 1); return rows[0] }
const line = (lines, prefix) => single(lines.filter(x => x.startsWith(prefix))).slice(prefix.length)

// Packaged runs have a separate systemd receipt, not a second compiler in the browser.
const units = new WeakMap()
const launches = Object.freeze({
  246: '["node","--import","tsx","/work/e48-tools/e48-control-k11.mjs","diagnose"] 252a004ef321aaac5ac42036231f95e7f03d21221c6a7846c64262ca04757032',
  247: '["node","/work/e48-tools/browser-watch.mjs","preflight","/work/e48-tools/e48-control-k11.mjs"] 9fbdcd19a101b1af3c371ea2da0612aa9b2f26ee5de4bfa7af237b5533829a60',
  248: '["node","/work/e48-tools/browser-watch.mjs","chromium","/work/e48-tools/e48-control-k11.mjs"] e8150c4c5fdea2d0e5f9477074ea53f04b684c626f6b06c9c72e196e4e5e2572',
  249: '["node","/work/e48-tools/position-watch.mjs","chromium","/work/e48-tools/position-driver.mjs"] fdd143bd55ae9823acd938589f17dbd480e1ce0c4836a812f985b749976f18cf'
})

const hooks328 = Object.freeze({
  246: 'cf59038539b6549cb2462d859c84ec3a822b72cbb09cab22e48557ae1ca88778',
  247: '27d3ba0aa7ef71f65a794b7b5f8e65772a6eb4d95fa177b302512e0ce13d5952',
  248: '589200915c49b41f058aab4ce21c7d8c11ee60e902e06764154d7768ae03ad0c',
  249: 'dd4e9abcd67f02a9110ad9ed07d801a3decf36aefb4f2b03a12088f1c833e520',
})
const hooks331 = Object.freeze({
  246: '7c60324675f67e844a03717ef8dc00c303e4b98046ead964dbcf625640c78a74',
  247: 'f823829852918c75079713f707a707271ca930b0aab8572e6396e2fcba0d0ea5',
  248: 'eee46ecc8abb92231446b8928e66d36ceccbcf71d800f8ee0e3f2e73bed5ef64',
  249: 'c54ace10516ac9625d559d8dfdfcf1a4f4e6b88b6f20f159234733e4116e1897',
  251: '2ade47bcc873fd3534303fdc98d2fce7f3672544d06f58e6afdf98665f449437',
  252: '018d69bc7ea8a8dc6775f36719196fc50fd1367f9e657827590ab2b440da371e',
})
const hooks340 = Object.freeze({
  246: '0252a30d0d2f8fb56e447c5cb1272a07736adc7c255cfe44a5d4582b2ffb793c',
  247: '0f1f88c2e5329a6824ea3a25dc9318a6c9f4420dc67aa50089a2c712f935f401',
  248: '935eeb6fdffde6290d3d3c387a4d8a268a0f2f50826e87646b466115e8392b07',
  249: '0c3c69c0add56b0f54eb1b27f068b97f5e220c8171f337628b138b36430a4c96',
  251: 'b9c65e9356d2d4b8d8757f75f017ec104f1a1b9a75470493f0dfbcb627f1c130',
  252: '62fb35e5eb34398fa417d68df754f36c047873d7bf71054f4b1e409ac992232d',
})
const builds = Object.freeze({
  CAP323: { batch: 323,
    assembly: '1d343dff76c45fc86f22282514a83b07901d4655806d0d3c21c852097a1ad14e',
    pkg: '78a4da74ad332a0bd31d8fdf583235e5f125a4cc36b53bd7b4b5125426af7eb7',
    retainHash: '6a4463dfdf0973647098b12f8d44981ac6bf0fd0abd1f9f7835c8b0560df8767',
    web: { indexC: 'ffa660ac4ab8394291f2ac1798bb13a6f79ecd3806ec524e450f359ab850e99b', C: 9414984, R: 8455203 } },
  CAP328: { batch: 328, hooks: hooks328,
    assembly: '1b71169d9c286b1d775fc0b9b6419a74173c6930ca280896e38433a2845bff9b',
    pkg: 'bae2c4cf0f649ca413420bb7fc2f5a20eead4f43e0cc412c5d3403bc6c8c1940',
    retainHash: '5c6b132a3196a0fd3a7f38f19fad0685c6542f49eb018c1d6f5b4e2aae4c50af',
    web: { indexC: '722aa616c02affe63bad8f34684a276a7f28555e8e3142abe796d1e6eeaecde0', C: 9417059, R: 8457278 } },
  CAP331: { batch: 331, hooks: hooks331,
    assembly: '57517d3a4a94a784b2c81e7760ec17f9a94fdd0f5722a05fa975db81398e7392',
    pkg: '45a0bdacee57e176f95eaf738159763291d5fdc7108895bc485ee624ae6c0253',
    retainHash: '5c6b132a3196a0fd3a7f38f19fad0685c6542f49eb018c1d6f5b4e2aae4c50af',
    web: { indexC: '722aa616c02affe63bad8f34684a276a7f28555e8e3142abe796d1e6eeaecde0', C: 9417059, R: 8457278 } },
  CAP340: { batch: 340, hooks: hooks340,
    assembly: 'f5453d919deea08fff8be38721d1addb4bd43308dd4eb1a6989ac6a9bfbb845a',
    pkg: '7fba0338196f65cb1d9643192ee1ba06e8e5566c99fa6fe7a0282f077483b39d',
    retainHash: '560f0838fc2738bde3df745686299c11486de83b12eeb64a9d9a91769e9e04f3',
    web: { indexC: 'a920ae3bab6051a7f2d884945bee73e8a590dd564e66ace0651634ae4b7f64a7', C: 9421816, R: 8462035 } },
})
function installedManifest(target) {
  const { batch, assembly, web, retainHash } = builds[target]
  const bytes = fs.readFileSync(new URL(`../release/bplus/assembly-${batch}.json`, import.meta.url))
  assert.equal(sha(bytes), assembly)
  const parsed = JSON.parse(bytes)
  assert.equal(parsed.batch, batch)
  return { ...parsed.plan, ledgerBefore: historyControlTarget().ledgerBefore, retainHash, web }
}

export function bindInstalledRun(journal, number, stdout, stderr, target = 'CAP323') {
  assert(Object.hasOwn(builds, target))
  const { batch, pkg, hooks } = builds[target]
  const paired = ['CAP331','CAP340'].includes(target) && (number === 251 || number === 252)
  assert(Number.isSafeInteger(number) && (paired || Object.hasOwn(launches, number)))
  assert(Buffer.isBuffer(stdout) && Buffer.isBuffer(stderr))
  const lines = journal.toString().split(/\r?\n/)
  const start = line(lines, 'PROFILE_START ')
  if (paired) assert.equal(line(lines, 'SEED333 '), '573dddc525d4a70b758f76f65104f4462aaffd77d9bcf73098e43f248bacb671')
  const base = launches[paired ? 249 : number]
  const launch = hooks ? base.slice(0,-64) + hooks[number] : base
  assert.equal(start, number + ' ' + launch)
  const { contract, source } = installedManifest(target)
  assert.deepEqual(JSON.parse(line(lines, 'VERIFIED' + batch + ' ')), {
    pkg,
    source, manifest: contract.rows.sha256, plan: contract.count, hook: start.split(' ').at(-1),
  })
  const raw = sha(stdout)
  assert.equal(line(lines, 'PROFILE_END '), [number, raw, sha(stderr)].join(' '))
  for (const [key, bytes] of [['stdout', stdout], ['stderr', stderr]]) {
    const [size, hash] = line(lines, 'CAPTURE319 ' + key + ' ').split(' ')
    assert.equal(hash, sha(bytes))
    assert(Number(size) > 0 && Number(size) <= 100000)
  }
  assert.deepEqual(JSON.parse(line(lines, 'EXIT-RECEIPT ')), { exit: 0, signal: null })
  const res = JSON.parse(line(lines, 'RESOURCES '))
  const peak = Number(res['memory.peak'])
  assert.equal(res['memory.max'], '4294967296')
  assert.equal(res['cpu.max'], '200000 100000')
  assert.equal(res['memory.swap.max'], '0')
  assert.equal(res['memory.swap.peak'], '0')
  assert(Number.isSafeInteger(peak) && peak > 0 && peak <= 4294967296)
  assert(['192', '384'].includes(res['pids.max']))
  assert(Number(res['pids.peak']) > 0 && Number(res['pids.peak']) <= Number(res['pids.max']))
  for (const which of ['memory.events', 'pids.events', 'memory.swap.events']) {
    const events = res[which].trim().split('\n')
    assert(events.every(row => /^\w+ 0$/.test(row)) && events.includes('max 0'))
    if (which === 'memory.events')
      for (const key of ['high', 'oom', 'oom_kill', 'oom_group_kill']) assert(events.includes(key + ' 0'))
  }
  const probe = JSON.parse(single(stdout.toString().split(/\r?\n/).filter(s => s.startsWith('{"phase":"e48-cgroup-probe",'))))
  assert.equal(probe.available, true)
  assert(probe.memoryPeakBytes > 0 && probe.memoryPeakBytes <= peak)
  assert.equal(probe.memoryMaxBytes, Number(res['memory.max']))
  assert.deepEqual([probe.swapPeakBytes, probe.swapMaxBytes], [0, 0])
  for (const k of ['high', 'max', 'oom', 'oom_kill', 'oom_group_kill']) assert.equal(probe.memoryEvents[k], 0)
  assert.equal(line(lines, 'Started ').split(' - ')[0], probe.cgroup.split('/').at(-1))
  units.set(stdout, { raw, peak, number, target })
  return stdout
}

function installedAssembly(bytes, marker, lines, entry, target) {
  assert.equal(units.get(bytes)?.target, target, 'installation version mismatch')
  const { raw, peak, number } = units.get(bytes) ?? {}
  assert.equal(raw, sha(bytes), 'missing or changed packaged run')
  assert.equal(entry, number === 249 ? 'positions' : [251, 252].includes(number) ? 'navigation' : 'boot')
  const spec = installedManifest(target)
  assert.equal(line(lines, 'E48_G6_LEDGER_INSTALLED '), spec.contract.rows.sha256)
  assert.equal(line(lines, 'E48_G6_LEDGER_PRIOR '), spec.ledgerBefore)
  const layers = lines.filter(l => l.startsWith('{"label":"cap')).map(l => JSON.parse(l))
  assert.deepEqual(layers, ['C', 'R'].flatMap(role => ['runtime', 'input'].map(side => ({
    label: target.toLowerCase() + '-' + (role === 'C' ? '' : 'rollback-') + side, ...spec[role], links: 0, ok: true, problems: [],
  }))))
  for (const tree of ['N', 'C', 'R']) {
    const prefix = '{"dir":"/tmp/root/work/' + tree + '/frontend/dist",'
    const digest = tree === 'C' ? '6091b67925781843f0b3d010dbe8353340fac26f60a1f3f0136d39fd62170c28'
      : '0186cb0d2cf38d422b253e7d0b484df653480e837dce6458c4bbb717ff9a0acc'
    const ui = JSON.parse(prefix + line(lines, prefix))
    assert.deepEqual([ui.digest, ui.expected, ui.links, ui.ok], [digest, digest, 0, true])
  }
  return { lines, marker, peak, raw }
}

const sealedCandidate = target => Object.hasOwn(builds, target) || target === 'B107' || isCaptureTarget(target)
  || target === S1_CONTROL_TARGET || target === HISTORY_CONTROL_TARGET
export const isCandidate = target => ['C48','C60','C65','C84'].includes(target) || sealedCandidate(target)
// HTTP comparisons cannot be used as switch or navigation profiles.
const historyOnly = target => ['C69','C73'].includes(target)
const hasOverlay = target => historyOnly(target) || isCandidate(target)
export function controlManifest(target) {
  if (Object.hasOwn(builds, target)) return installedManifest(target)
  if (isCaptureTarget(target)) return captureControlTarget(target)
  if (target === 'B107') {
    const bytes = fs.readFileSync(new URL('./bplus-profile.json', import.meta.url))
    assert.equal(sha(bytes),'e25b899f4a1669c6a4bb8dfb1412398123b2ba1879fca68f9e898af9da6bd3b3')
    return JSON.parse(bytes)
  }
  if (target === S1_CONTROL_TARGET) {
    // 只认已核 126 的目标参数：与真实 S1_EXPECTED 对表，混入旧 107 的任何字段都拒绝。
    assertS1TableMatches(S1_EXPECTED)
    return s1ControlTarget()
  }
  if (target === HISTORY_CONTROL_TARGET) {
    // 只认已核 127 的目标参数：表与 history-target.json 原字节绑定；实算原计划由交接内核逐字段对表。
    assertHistoryTableFile()
    return historyControlTarget()
  }
  if (target === 'K11LR') return rollbackIdentity()
  if (target === 'C65') return JSON.parse(contract65())
  if (target === 'C69') return JSON.parse(contract69())
  if (target === 'C73') return JSON.parse(contract73())
  assert(isCandidate(target), 'unknown controller candidate')
  if (target === 'C84') {
    const manifest = JSON.parse(contract84())
    const prior = JSON.parse(contract60())
    assert.equal(manifest.scope, 'K11L-R + C84')
    assert.equal(manifest.changes.length, 21)
    assert.equal(manifest.contract.rows.bytes, 1114804)
    assert.equal(manifest.contract.count, 3127)
    assert.deepEqual(manifest.N, prior.N)
    assert.deepEqual(manifest.R, prior.R)
    assert.notEqual(manifest.contract.rows.sha256, prior.contract.rows.sha256)
    assert.notEqual(manifest.C.digest, prior.C.digest)
    return manifest
  }
  return target === 'C60' ? JSON.parse(contract60()) : candidateIdentity()
}
const updatedStop = target => ['K11L','K11LR'].includes(target) || isCandidate(target)
// Keep application, lifecycle and rollback amendments as distinct profiles.
function controlProfile(target, assemblyOnly = false) {
  if (!assemblyOnly) assert(!historyOnly(target),'history comparison only')
  if (hasOverlay(target)) {
    const base = controlProfile('K11LR')
    const { C, R, N, contract } = controlManifest(target)
    assert.equal(base.layers.N, N.digest)
    if (sealedCandidate(target)) assert.notEqual(base.layers.R, R.digest)
    else assert.equal(base.layers.R, R.digest)
    return { ...base, name:target, phase:'e48-'+target.toLowerCase()+'-control-ncrc', prefix:'E48_'+target+'_CONTROL ',
      layers:{ ...base.layers, C:C.digest, R:R.digest, ledger:contract.rows.sha256 },
      files:C.files, bytes:C.bytes, ledgerBytes:contract.rows.bytes }
  }
  if (target === 'K11LR') {
    const { R, contract } = rollbackIdentity()
    const base = profile('K11')
    assert.equal(base.ledgerBytes, contract.rows.bytes)
    return { ...base, phase: 'e48-k11lr-control-ncrc', prefix: 'E48_K11LR_CONTROL ',
      layers: { ...base.layers, ledger: contract.rows.sha256, R: R.digest } }
  }
  if (target !== 'K11L') return profile(target)
  return { ...profile('K11'), phase: 'e48-k11l-control-ncrc', prefix: 'E48_K11L_CONTROL ' }
}

// All joined sealed candidates must supply the three real dependency checks.
export const buildPhases = target => !Object.hasOwn(builds, target) && sealedCandidate(target)
  ? ['stream-check','audit','audit'] : []

// Common assembly and unit receipts. This alone is not a controller verdict.
export function decodeAssembly(bytes, target, entry = 'boot') {
  assert(entry === 'boot' || (['CAP185','CAP242'].includes(target) && ['matrix','navigation'].includes(entry)) ||
    (['CAP331','CAP340'].includes(target) && entry === 'navigation') ||
    ((Object.hasOwn(builds, target) || target === 'B107' || target === HISTORY_CONTROL_TARGET || isCaptureTarget(target)) && entry === 'positions'))
  const { layers, prefix: marker } = controlProfile(target,true)
  const lines = bytes.toString().split(/\r?\n/)
  if (Object.hasOwn(builds, target)) return installedAssembly(bytes, marker, lines, entry, target)
  const probe = JSON.parse('{"phase":"e48-cgroup-probe",' + line(lines, '{"phase":"e48-cgroup-probe",'))
  const peak = Number(line(lines, 'C_UNIT_MEMORY_PEAK_BYTES='))
  assert(probe.available && probe.memoryPeakBytes > 0 && probe.memoryPeakBytes <= peak && peak <= 4294967296)
  assert.equal(probe.memoryMaxBytes, 4294967296)
  assert.equal(probe.swapPeakBytes, 0)
  assert.equal(probe.swapMaxBytes, 0)
  for (const k of ['high', 'max', 'oom', 'oom_kill', 'oom_group_kill']) assert.equal(probe.memoryEvents[k], 0)
  assert.equal(line(lines, 'Finished with result: '), 'success')
  assert.equal(line(lines, 'Main processes terminated with: '), 'code=exited/status=0')
  assert.equal(line(lines, 'Memory swap peak: '), '0B')
  assert.equal(line(lines, 'E48_G6_LEDGER_INSTALLED '), layers.ledger)
  if (hasOverlay(target)) {
    const { ledgerBefore, C, changes } = controlManifest(target)
    assert.equal(line(lines, 'E48_G6_LEDGER_PRIOR '),ledgerBefore)
    if (target === 'B107') {
      const spec = controlManifest(target)
      const build = fs.readFileSync(new URL('../release/bplus/assembly-107.json', import.meta.url))
      assert.equal(sha(build), 'e771eac7d39425666207635348fc9898f99f8c7829aa6f982329de5559af6418')
      const evidence = JSON.parse(build)
      const phaseLines = lines.filter(s=>s.startsWith('{"phase":'))
      assert.equal(sha(phaseLines[0]),'b1f12dbff6c8fe6f359fdd5c188eb91717b1663aa1b2f98009fac568321ddd77')
      for (const idx of [1,2]) {
        assert.deepEqual(JSON.parse(phaseLines[idx]),{phase:'audit',ok:true,links:5,escaping:0})
      }
      const order = lines.flatMap(s=>{
        if (s.startsWith('{"phase":')) return [JSON.parse(s).phase]
        if (s.startsWith('E48_SOURCE_SLOT ')) return [JSON.parse(s.slice(16)).role]
        if (s.startsWith('BPLUS_BUNDLE ')) return ['bundle']
        if (s.startsWith('E48_BPLUS_ASSEMBLED ')) return ['assembled']
        if (s === 'E48_POSITION_CONFIRMED 2') return ['positions']
        return []
      })
      assert.deepEqual(order.slice(0,9),[...buildPhases(target),'bundle','N','C','R','assembled',entry])
      assert.equal(sha(line(lines, 'BPLUS_BUNDLE ')), evidence.bundle)
      assert.deepEqual(JSON.parse(line(lines, 'E48_BPLUS_ASSEMBLED ')), evidence.result)
      const images = lines.filter(s=>s.startsWith('E48_SOURCE_SLOT ')).map(s=>JSON.parse(s.slice(16)))
      assert.deepEqual(images.map(s=>s.role), ['N','C','R'])
      for (const { role, free, ...slot } of images) {
        assert(free > 16 * 1024 ** 2)
        assert.deepEqual(slot,spec.slots[role])
      }
      for (const side of ['input','runtime']) {
        const label = 'b107-rollback-'+side
        const start = '{"label":"' + label + '",'
        assert.deepEqual(JSON.parse(start + line(lines,start)), { label, ...spec.R, links:0, ok:true, problems:[] })
      }
    } else if (target === S1_CONTROL_TARGET) {
      // S1（已核 126）：同一个装配/解码内核，只认本批回执、本批标签与本批实算结果；
      // 旧 107 的账本、槽、来源与标签在这里一律被拒，不得改名签收。
      const spec = controlManifest(target)
      const build = fs.readFileSync(new URL(S1_ASSEMBLY_RECEIPT, import.meta.url))
      assert.equal(sha(build), S1_ASSEMBLY_RECEIPT_SHA)
      const evidence = JSON.parse(build)
      assertS1Receipt(evidence)
      const phaseLines = lines.filter(s=>s.startsWith('{"phase":'))
      // 首段按已核无换行摘要锁定（总控从 126 原始 pipe 复算）；仿造的 phase/ok 一律拒收。
      assertS1StreamCheck(phaseLines[0])
      for (const idx of [1,2]) {
        assert.deepEqual(JSON.parse(phaseLines[idx]),{phase:'audit',ok:true,links:5,escaping:0})
      }
      const order = lines.flatMap(s=>{
        if (s.startsWith('{"phase":')) return [JSON.parse(s).phase]
        if (s.startsWith('E48_SOURCE_SLOT ')) return [JSON.parse(s.slice(16)).role]
        if (s.startsWith('BPLUS_BUNDLE ')) return ['bundle']
        if (s.startsWith('E48_BPLUS_ASSEMBLED ')) return ['assembled']
        if (s === 'E48_POSITION_CONFIRMED 2') return ['positions']
        return []
      })
      assert.deepEqual(order.slice(0,9),[...buildPhases(target),'bundle','N','C','R','assembled',entry])
      // 每批以自己的 bundle、result、三段槽与真实层行锁定；混串批次在这里被拒。
      // 层证据改用真实行采集：只提取顶层层事件（基础装配标签、账户标签与带 phase 的正常事件不算层），
      // 四种标签各一次、按实际生成顺序并核本批层数据；不再用本地生成的四个期望标签冒充实测，
      // 混入的旧批次层行、重复、缺失、未知与坏值一律被拒。
      assertS1AssemblyEvidence(evidence, {
        bundle: sha(line(lines, 'BPLUS_BUNDLE ')),
        assembled: JSON.parse(line(lines, 'E48_BPLUS_ASSEMBLED ')),
        slots: lines.filter(s=>s.startsWith('E48_SOURCE_SLOT ')).map(s=>JSON.parse(s.slice(16))),
        layers: readS1LayerRows(lines),
      })
      for (const side of ['input','runtime']) {
        const label = s1LayerLabel('R', side)
        const start = '{"label":"' + label + '",'
        assert.deepEqual(JSON.parse(start + line(lines,start)), { label, ...spec.R, links:0, ok:true, problems:[] })
      }
    } else if (target === HISTORY_CONTROL_TARGET || isCaptureTarget(target)) {
      const spec = controlManifest(target)
      const phaseLines = lines.filter(s=>s.startsWith('{"phase":'))
      // 首段按已核无换行摘要锁定（127 真实首行与 126 相同）；仿造的 phase/ok 一律拒收。
      assertHistoryStreamCheck(phaseLines[0])
      for (const idx of [1,2]) {
        assert.deepEqual(JSON.parse(phaseLines[idx]),{phase:'audit',ok:true,links:5,escaping:0})
      }
      const order = lines.flatMap(s=>{
        if (s.startsWith('{"phase":')) return [JSON.parse(s).phase]
        if (s.startsWith('E48_SOURCE_SLOT ')) return [JSON.parse(s.slice(16)).role]
        if (s.startsWith('BPLUS_BUNDLE ')) return ['bundle']
        if (s.startsWith('E48_BPLUS_ASSEMBLED ')) return ['assembled']
        if (['CAP185','CAP242'].includes(target)) {
          if (/^MATRIX_START \d{3} \S+ \S+ [0-9a-f]{64}$/.test(s)) return ['matrix']
          if (s.startsWith('E48_NAV_INSTALL {"role":"N",')) return ['navigation']
        }
        if (s === 'E48_POSITION_CONFIRMED 2') return ['positions']
        return []
      })
      assert.deepEqual(order.slice(0,9),[...buildPhases(target),'bundle','N','C','R','assembled',entry])
      // 每批以自己的 bundle、result、三段槽与真实层行锁定；混串批次在这里被拒。
      // 层证据用真实行采集：只提取顶层层事件（基础装配标签、账户标签与带 phase 的正常事件不算层），
      // 四种标签各一次、按实际生成顺序并核本批层数据；本地生成的期望标签不得冒充实测。
      const observed = {
        bundle: sha(line(lines, 'BPLUS_BUNDLE ')),
        assembled: JSON.parse(line(lines, 'E48_BPLUS_ASSEMBLED ')),
        slots: lines.filter(s=>s.startsWith('E48_SOURCE_SLOT ')).map(s=>JSON.parse(s.slice(16))),
        layers: readHistoryLayerRows(lines),
      }
      if (isCaptureTarget(target)) {
        assertCaptureAssemblyEvidence(observed, target)
      } else {
        const build = fs.readFileSync(new URL(HISTORY_ASSEMBLY_RECEIPT, import.meta.url))
        assert.equal(sha(build), HISTORY_ASSEMBLY_RECEIPT_SHA)
        assertHistoryAssemblyEvidence(assertHistoryReceipt(JSON.parse(build)), observed)
      }
      for (const side of ['input','runtime']) {
        const label = isCaptureTarget(target) ? target.toLowerCase() + '-rollback-' + side : historyLayerLabel('R', side)
        const start = '{"label":"' + label + '",'
        assert.deepEqual(JSON.parse(start + line(lines,start)), { label, ...spec.R, links:0, ok:true, problems:[] })
      }
    } else {
      assert.deepEqual(JSON.parse(line(lines, 'E48_'+target+'_COMPILED ')), {
        files:430, emitted:1704, changes:changes.map(c=>c.name).sort(), ledger:layers.ledger,
      })
    }
    for (const side of ['input','runtime']) {
      const label = target.toLowerCase()+'-'+side
      const start = '{"label":"' + label + '",'
      assert.deepEqual(JSON.parse(start + line(lines,start)), { label, ...C, links:0, ok:true, problems:[] })
    }
  }
  if (target === 'K11LR' || hasOverlay(target)) {
    const { prior, R } = rollbackIdentity()
    for (const [step, identity] of [['before', prior], ['after', R]]) {
      const label = 'account-scope-' + step
      const start = '{"label":"' + label + '",'
      assert.deepEqual(JSON.parse(start + line(lines, start)), { label, ...identity, links: 0, ok: true, problems: [] })
    }
  }
  for (const tree of ['N', 'C', 'R']) {
    const prefix = '{"dir":"/tmp/root/work/' + tree + '/frontend/dist",'
    assert.equal(JSON.parse(prefix + line(lines, prefix)).digest, tree === 'C' ? layers.uiC : layers.uiN)
  }
  return { lines, marker, peak, raw:sha(bytes) }
}

function verifyMaintenance(digests, target, boot) {
  if (boot?.prestart !== undefined) {
    assert(['CAP185','CAP242'].includes(target))
    assert.equal(boot.prestart, true)
    verifySet(prestartBase(digests), amended)
  } else if (['CAP331','CAP340'].includes(target)) {
    assert.equal(digests['fams-task-recovery-lifecycle.mjs'], '64eece8ef6e812fcf97aa93245d428a0f3ba1e7f845d435a7b5e34596d530cb7')
    assert.equal(sha(JSON.stringify(Object.entries(digests).sort())), '987b4b053f062156772e47c7fc857b40a979b7488b6952ed11315b77e4dd228b')
  } else {
    verifySet(digests, updatedStop(target) ? amended : original)
  }
}

export function decode(bytes, target) {
  assert(!historyOnly(target),'history comparison only')
  const { lines, marker, peak, raw } = decodeAssembly(bytes, target)
  const receipt = JSON.parse(line(lines, marker))
  if (target === 'K11' || updatedStop(target)) {
    const event = phase => {
      const start = '{"phase":"' + phase + '",'
      return JSON.parse(start + line(lines, start))
    }
    const digests = event('boot').scriptDigests
    verifyMaintenance(digests, target, receipt.boot)
    if (updatedStop(target)) assert.deepEqual(receipt.boot.maintenance, digests)
    assert.deepEqual(event('controller-stop').controller, receipt.controller)
    assert.deepEqual(event('stop-trace'), { phase: 'stop-trace', result: 'returned', mode: receipt.controller.mode })
  }
  return { receipt, peak, raw }
}

// Check the existing stopConfirmation v2 result. A clean cgroup later
// cannot repair a rejected stop or prove a signal was safely delivered.
export function verifyStop(stop) {
  assert.equal(stop.stopped, true)
  if (stop.mode === 'first-attempt') {
    assert.equal(stop.verifiedBy, 'lifecycle.stop')
    assert.equal(stop.lifecycleStopError, null)
    assert.equal(stop.confirmation, null)
    return
  }
  assert.equal(stop.mode, 'restricted-confirmation')
  assert.equal(stop.verifiedBy, stop.mode)
  const c = stop.confirmation
  assert.equal(c.mode, stop.mode)
  assert.equal(c.confirmed, true)
  assert.equal(c.protocol, 'fams.c46.stop-confirmation.v2')
  assert.equal(c.side, 'controller')
  assert.equal(c.port, 4011)
  assert.equal(c.pid, stop.pid)
  assert.equal(c.pgid, stop.pid)
  assert.equal(c.budgetMs, 20000)
  assert(Number.isSafeInteger(c.observedMs) && c.observedMs >= 0 && c.observedMs < c.budgetMs)
  const error = c.originalError
  assert.equal(error.code, 'SERVICE_STOP_PENDING')
  assert.equal(error.cause, null)
  assert(error.signalStarted === true || error.signalStarted === null)
  assert(['Previous SIGTERM is unconfirmed: controller',
    'Stop identity could not be verified: controller'].includes(error.message))
  assert.deepEqual(stop.lifecycleStopError, { code: error.code, message: error.message })
  assert(c.checks.pidState === null || c.checks.pidState === 'Z')
  assert.deepEqual(c.checks, { fence: true, records: true, boot: true, members: 0, liveMembers: 0,
    ports: 0, pidState: c.checks.pidState, lifecycleObserve: null })
}

export function verify(r, target) {
  const { layers, phase, files, bytes, ledgerBytes } = controlProfile(target)
  assert.equal(r.phase, phase)
  if (updatedStop(target)) verifyMaintenance(r.boot.maintenance, target, r.boot)
  else assert.equal(r.boot.maintenance, undefined)
  assert.equal(r.boot.isolatedLedger.sha256, layers.ledger)
  assert.equal(r.boot.isolatedLedger.bytes, ledgerBytes)
  assert.equal(r.findings.length + r.failedChecks.length + r.findingIds.length, 0)
  assert.equal(r.checksTotal, 54)
  assert.equal(r.checks.length, 54)
  assert(r.checks.every(x => x.ok === true) && r.ok === true)
  const ids = new Set()
  const commands = new Set()
  const legs = []
  assert.equal(r.lifecycle.length, 8)
  for (const [i, version] of ['N', 'C', 'R', 'C'].entries()) {
    const on = r.lifecycle[i * 2], off = r.lifecycle[i * 2 + 1]
    assert.equal(on.version, version)
    assert.equal(on.loaded.version, version)
    assert.equal(on.loaded.digest, layers[version])
    if (version === 'C') {
      assert.equal(on.loaded.files, files)
      assert.equal(on.loaded.bytes, bytes)
    } else if ((target === 'K11LR' || isCandidate(target)) && version === 'R') {
      const { R } = controlManifest(target)
      assert.equal(on.loaded.files, R.files)
      assert.equal(on.loaded.bytes, R.bytes)
    }
    assert(on.loaded.mountOptions.split(',').includes('ro'))
    assert.equal(off.label, ['N-before-C', 'C-before-R', 'R-before-C', 'C-final'][i])
    assert(Number.isSafeInteger(on.pid) && on.pid > 0)
    ids.add(on.pid)
    for (const step of [on, off]) {
      assert(step.commandId && step.status === 'succeeded')
      commands.add(step.commandId)
      assert(step.statuses.includes('draining') && step.statuses.at(-1) === 'succeeded')
    }
    assert(on.statuses.includes('starting') && on.statuses.includes('checking') && off.statuses.includes('stopping'))
    assert(on.backendPort.some(p => p.state === '0A' && p.local === '0100007F:0FA0'))
    assert.equal(on.gate.busy, true)
    assert.equal(on.writerLock.present, true)
    assert.equal(on.writerLock.pid, on.pid)
    assert.equal(off.previousPid, on.pid)
    assert.equal(off.writerLockPresent, false)
    assert.equal(off.gateBusy, false)
    assert.deepEqual(off.backendPort, [])
    legs.push({ version, digest: on.loaded.digest, start: on.statuses, stop: off.statuses })
  }
  assert.equal(ids.size, 4)
  assert.equal(commands.size, 8)
  assert.deepEqual(r.lifecycle.at(-1), r.finalStop)
  assert.equal(r.controller.stopped, true)
  assert.equal(r.controller.pid, r.boot.controllerPid)
  if (target === 'K11' || updatedStop(target)) verifyStop(r.controller)
  assert.deepEqual(r.nHistory.map(x => x.reviewId), ['buy', 'vol'])
  assert(r.nHistory.every(x => x.http === 200 && x.userId === 'default' && x.status === 'completed'))

  const { reviewId, operationId, userId, account } = r.projectionExpectation
  assert(reviewId && operationId && userId === 'default' && account === 'tonghuashun')
  assert.equal(r.ths.id, reviewId)
  assert.equal(r.ths.doc.ok, true)
  assert.equal(r.ths.doc.readback.business.operationId, operationId)
  assert.equal(r.rollback.sameId.operationId, operationId)
  for (const p of [r.initialProjection, r.projectionsR, r.projections.thsNewId]) {
    const { detail: d, workflow: w, reportHtml: html } = p
    assert.equal(d.reviewId, reviewId)
    assert.equal(d.operationId, operationId)
    assert.equal(d.userId, userId)
    assert.equal(d.operationStatus, 'completed')
    assert.equal(d.status, 'completed')
    for (const a of [d.portfolioActionSummaryAccount, d.reportPortfolioActionSummaryAccount,
      d.reportJsonPortfolioActionSummaryAccount]) assert.equal(a, account)
    assert.equal(w.reviewId, reviewId)
    assert.equal(w.reviewStatus, 'completed')
    assert.equal(w.sessionType, r.projectionExpectation.sessionType)
    assert.equal(html.metadataReviewId, reviewId)
    assert.match(html.contentType, /^text\/html\b/)
    for (const part of [d, w, html]) assert(part.http === 200 && part.bytes > 0)
  }
  const { replay, changedConstraint: conflict, effectsUnchanged } = r.rollback.continuation
  assert(effectsUnchanged && replay.http === 200 && replay.reused === true)
  assert.equal(replay.id, reviewId)
  assert.equal(replay.operationId, operationId)
  assert.equal(conflict.http, 409)
  assert.equal(conflict.message, 'daily_review_idempotency_key_conflict')
  assert.equal(conflict.id, null)
  const risk = r.alipay.riskRefusal
  if (sealedCandidate(target)) {
    const { context, statusCodes } = r.alipay
    const model = JSON.parse(context.llm)
    assert.equal(model.required, false)
    assert.equal(model.configured, false)
    assert.equal(model.enabled, false)
    assert.equal(model.failureCode, 'llm_not_configured')
    assert.equal(context.llmFailureCode, model.failureCode)
    assert.equal(context.currentAdviceStatus, 'blocked_external')
    assert.equal(context.canRun, false)
    assert.equal(context.runStarted, false)
    assert.equal(statusCodes.run, 409)
    assert.deepEqual(JSON.parse(risk.blockers), ['CURRENT_ADVICE_CONSUMER_NOT_READY'])
  }
  assert(r.alipay.ok && risk.http.status === 409 && risk.businessId === null && risk.effectsDigestUnchanged)
  assert.equal(r.alipay.statusCodes.duplicate, 409)
  for (const result of [replay, conflict, risk]) {
    assert.deepEqual(result.sideEffects, { perTable: {}, total: 0 })
  }
  const run = single(r.independentReadback.runs.filter(x => x.id === reviewId))
  const confirmation = r.rollback.continuation.original
  let key = 'e48-v4-ths-C'
  // The browser form is bound to the hash of the actual confirmed request.
  if (sealedCandidate(target) && Object.hasOwn(confirmation, 'checkHash')) {
    assert.match(confirmation.checkHash, /^[0-9a-f]{64}$/)
    assert.equal(confirmation.checkHashPresent, true)
    assert.equal(confirmation.confirmedBy, userId)
    assert.equal(r.projectionExpectation.sessionType, 'manual')
    key = 'broker-review:manual:' + confirmation.checkHash + ':' + key
    assert.equal(confirmation.idempotencyKey, key)
  }
  const op = single(r.independentReadback.operations.filter(x => x.idempotencyKey === key))
  assert(run.operationId === operationId && op.id === operationId)
  for (const row of [run, op]) assert(row.status === 'completed' && row.userId === userId)
  return { checks: r.checksTotal, legs, projectionsVerified: 3, commands: commands.size, uniqueBackendPids: ids.size,
    replay: 200, conflict: 409, alipay: { refusal: 409, positiveVerified: false },
    controllerRetired: true, fullSwitchDrills: 0 }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { receipt, peak, raw } = decode(fs.readFileSync(process.argv[2]), process.argv[3])
  console.log(JSON.stringify({ raw, peak, ...verify(receipt, process.argv[3]) }, null, 2))
}
