// Read a completed isolated installation. Do not run an installer or sign off service behavior.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { pin, read, sha } from '../integration/plan.mjs'
import { k11Identity } from './identity.mjs'

const local = (name, hash) => JSON.parse(read(fileURLToPath(new URL(name, import.meta.url)), hash))
const base = local('evidence.json', '390a308525b9e2be9e797a68c948baf3bfc935540bfa3c72e495701e71add013')
const planned = local('k11-plan.json', 'c42d813803a8a5a6b0fa11408ff6e3fa10119ab88ff25b5b3c916cbdfb2dc42b')
const stages = ['d47-install', 'v4-negatives', 'v4-apply', 'v4-verify', 'install-proof',
  'linkaudit', 'assemble', 'verify-layers', 'owneraudit']

export function checkFiles(report, step, contract) {
  assert.deepEqual(report.contract, contract.after, 'installed ledger or legs')
  const { after, layers, source } = contract
  const checks = after.legs.map(({from, to, retain, reuse}) => ({
    from, to, verified: after.trees[to] + retain,
    refusedCorruption: reuse > 0, reused: reuse, retained: retain
  }))
  assert.deepEqual(report, {
    scope: 'E48-isolated-files-only', ok: true, contract: after,
    layers: Object.fromEntries(['N','C','R'].map(role => [role, {
      backend: layers[role].digest, frontend: role === 'C' ? layers.frontendC : layers.frontendN
    }])),
    checks, source: Object.fromEntries(Object.entries(source).map(([name, pair]) => [name, pair[1]]))
  })
  assert.deepEqual(step, {fileCheck: true, rows: after.rows.sha256, checks})
  return checks
}

export function checkExit(tail, status) {
  assert.equal(status, 'Result=success\nExecMainCode=0\nExecMainStatus=0\nActiveState=inactive\n')
  const lines = tail.split('\n')
  assert.equal(lines.length, 8)
  const [, value] = /^C_UNIT_MEMORY_PEAK_BYTES=([1-9]\d*)$/.exec(lines[0]) ?? []
  const peak = Number(value)
  assert(peak > 0 && peak <= 4 * 1024 ** 3, 'memory peak')
  assert.equal(lines[1], 'Finished with result: success')
  assert.equal(lines[2], 'Main processes terminated with: code=exited/status=0')
  assert.match(lines[3], /^Service runtime: .+$/)
  assert.match(lines[4], /^CPU time consumed: .+$/)
  assert.match(lines[5], /^Memory peak: .+$/)
  assert.equal(lines[6], 'Memory swap peak: 0B')
  assert.equal(lines[7], '')
  return peak
}

export function installed(work, space, target, batch) {
  assert(['K11','Q8'].includes(target))
  assert.match(batch, /^\d{2}$/)
  const prior = target === 'Q8'
  if (prior) assert.equal(batch, '01')
  assert.equal(path.dirname(space), work)
  assert.match(path.basename(work), /^r2-replay\.[A-Za-z0-9]{8}$/)
  assert.match(path.basename(space), /^m4-ui38\.[A-Za-z0-9]{8}$/)
  const root = work + '/e48/plan-a-integration'
  const stage = target.toLowerCase()
  const tag = stage + 'pack-' + batch
  const pack = root + '/' + (prior ? 'pack-01' : tag)
  const out = root + '/' + stage + 'install-' + batch
  const logs = work + '/e48/plan-a-host-codex/' + tag
  for (const dir of [work, space, pack, out, logs]) assert.equal(fs.realpathSync(dir), dir)
  const contract = JSON.parse(read(pack + '/contract.json', prior
    ? '87044ed762049d707bb778bfe9181df92b3bea09557a2cec3d2147eae15a11f2'
    : planned.parts['contract.json'].sha256))
  if (prior) {
    for (const [file, hash] of Object.entries(base.tools)) read(pack + '/' + file, hash)
  } else {
    assert.deepEqual(contract, planned.contract)
    assert.equal(contract.after.rows.sha256, k11Identity().ledger)
    for (const [file, expected] of Object.entries(planned.parts))
      assert.deepEqual(pin(read(pack + '/' + file)), expected, file)
  }
  // Six measurements precede the final overlay or describe only the unchanged v4 root.
  const receipts = {}
  for (const [file, hash] of Object.entries(base.receipts)) {
    const bytes = read(out + '/' + file + '.json', file === 'integrated' && !prior ? undefined : hash)
    receipts[file] = JSON.parse(bytes)
    assert.equal(receipts[file].ok, true)
  }
  const acceptance = receipts['ledger-acceptance']
  assert.deepEqual(JSON.parse(read(out + '/unit-identity.json')), acceptance.unitIdentity)
  assert.deepEqual(JSON.parse(read(out + '/d47/install-receipt.json')), acceptance.install)
  const rawStep = read(out + '/stage-' + stage + '-install.log').toString()
  const step = JSON.parse(rawStep)
  assert.equal(rawStep, JSON.stringify(step) + '\n')
  const checks = checkFiles(receipts.integrated, step, contract)
  const body = stages.map(s => read(out + '/stage-' + s + '.log').toString()).join('')
  assert.equal(sha(body), '39c8547874718ee7617c4b44bcffaeea6c3b1e890809b2d75e8fe9cd05450a63')

  const files = fs.readdirSync(logs)
  const pipe = files.find(file => file.endsWith('.log.pipe'))
  const stem = 'fams-d47f-e48-host-' + tag + '-'
  assert(pipe && pipe.startsWith(stem))
  assert.match(pipe.slice(stem.length), /^\d{8}T\d{6}Z-\d+\.log\.pipe$/)
  const name = pipe.slice(0, -5)
  assert.deepEqual(files.sort(), [name, pipe, name + '.status'])
  const unit = name.slice(0, -4) + '.service'
  const journal = read(logs + '/' + name).toString().split('\n')
  assert.equal(journal.length,3)
  assert(journal[1].startsWith(unit + ': Consumed ') && journal[1].endsWith(' 0B memory swap peak.'))
  assert.equal(journal[2],'')
  assert.equal(journal[0], 'Started ' + unit + ' - /usr/bin/flock -n .serial taskset -c 0,1 bash ' +
    space + '/ui48/tools/e48-v4-ledger-entry.sh --tools-d47f ' + space + '/ui47f/tools --tools-v4 ' +
    work + '/e48/v4-contract --tools-e48 ' + pack + ' --bundle ' + work + '/d47/bundle --inc47 ' +
    work + '/d47/release-tools/increment --incv4 ' + work + '/e48/v4-increment --out ' + out + '.')
  const bytes = read(logs + '/' + pipe)
  const raw = bytes.toString()
  const first = 'Running as unit: ' + unit + '; invocation ID: '
  assert(raw.startsWith(first))
  assert.match(raw.slice(first.length, raw.indexOf('\n')), /^[a-f0-9]{32}$/)
  const summary = JSON.stringify({phase:acceptance.phase, ok:true, loaded:acceptance.proof.loadedLayer.digest,
    ledger:acceptance.proof.ledger.sha256, proofChecks:acceptance.proof.checks.length})
  const prefix = body + rawStep + summary + 'E48_V4_LEDGER_OK receipts=' + out + '\n'
  const offset = raw.indexOf('\n') + 1
  assert(raw.startsWith(prefix, offset), 'pipe does not contain this exact installation')
  const peak = checkExit(raw.slice(offset + prefix.length), read(logs + '/' + name + '.status').toString())
  return {scope:'isolated file installation only', target, batch, ledger:contract.after.rows.sha256,
    checks, receipts:Object.keys(receipts).length, pipe:sha(bytes), peak}
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 6)
  console.log(JSON.stringify(installed(...process.argv.slice(2))))
}
