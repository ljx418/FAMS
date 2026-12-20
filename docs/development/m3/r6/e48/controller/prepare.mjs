import fs from 'node:fs'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { profile } from './profile.mjs'

const pins = {
  "e48-layer-cli.mjs": "0f6a03625acc366f70f9505f1962ed5e98ed8a8378c368830aa30171eaf4cfd7",
  "e48-layer.mjs": "ae16d38a3075a5ba3168986907a1c2aa51e487e950795ecb6a9983f43874d2d7",
  "e48-control-v4b.mjs": "0a4716f55296431505e9a23723613e966729875addcef76641e5e486a611ffc8",
  "e48-control-predicates-v3.mjs": "435c7b5a222b1465d91459f7ba8d9bd0c84fbedd20c290f379b6c533a452e19c",
  "e48-h2.mjs": "371c7231fcd1ac527a407cf124b5c0dc8716e50d65db6abee1b482411ca3a534",
  "e48-g5.mjs": "bd0886dd9c368e0c3cfe670706198a51f01304be7fc2cbbdbee2063e96a98c7b",
  "e48-cgroup-probe.mjs": "01e604902a6cdb32bf32562e0912b0f03d6d48357ba003376e086a44ef4839b7",
  "e48-closure-check.sh": "b21a955a2c0fb17977bfec96bbbc46d74c5b33ea6259da72be01c37b0e742d4a",
  "e48-control-predicates-v2.mjs": "27fed6bff9e407b6706428195c9bc509be45b1d0937f7598053a630793831a23"
}
const sha = data => createHash('sha256').update(data).digest('hex')
export function controllerInputs(work,target) {
  const { name, layers, bytes, files, ledgerBytes, phase, prefix, driver } = profile(target)
  assert.equal(fs.realpathSync(work), work)
  const source = work + '/e48/plan-a-host-codex/tools'
  assert.equal(fs.realpathSync(work + '/e48/plan-a-integration'), work + '/e48/plan-a-integration')
  const input = {}
  for (const [name, digest] of Object.entries(pins)) {
    const file = source + '/' + name
    assert.equal(fs.realpathSync(file), file)
    input[name] = fs.readFileSync(file)
    assert.equal(sha(input[name]), digest, name)
  }

  // Derive only the isolated driver. The controller, service, H2 flow and verdict
  // helpers are the original files, never edited in place.
  let code = input['e48-control-v4b.mjs'].toString('utf8')
  function change(from, to) {
    assert.equal(code.split(from).length, 2, from)
    code = code.replace(from, () => to)
  }
  change('c162cd57af22bb1165f16fcb4f0f94d87daaf8f718a2516cef2a7446357c2ba0', layers.ledger)
  change('const V4_ROWS_BYTES = 1113996', 'const V4_ROWS_BYTES = ' + ledgerBytes)
  change('c162cd57 / 1113996 B', layers.ledger.slice(0, 8) + ' / ' + ledgerBytes + ' B')
  change('1c5e215c77a053f1bc9164739a4c4a7e76dd95c3a2e19361458ff874946c746a', layers.C)
  change('files: 2042', 'files: ' + files)
  change('bytes: 24948220', 'bytes: ' + bytes)
  change('6396e1a304758af01c12461e14b20be403120bae33aceced6bbb1e7fdc3f6d62', layers.R)
  change('bytes: 28043067', 'bytes: 28045712')
  change('const DIST = {', `const DIST = {
  N: { dir: '/work/N/backend/dist', digest: '${layers.N}', files: 2704, bytes: 27999649 },`)
  change("phase: 'e48-v4-control-crc'", "phase: '" + phase + "'")
  change('E48_V4_RECEIPT ', prefix)
  change('const receipt = { phase:', 'const receipt = { lifecycle: [], phase:')
  change("  const loaded = mountDist(version)", `  assert.equal(LIFECYCLE.observe('backend'), null)
  assert.equal(backendProcesses().length, 0)
  assert.deepEqual(backendPort(), [])
  assert.equal(writerRecord().present, false)
  assert.equal(gateState().probe.busy, false)
  const loaded = mountDist(version)`)
  change("  singleWriter('start:' + version)", `  singleWriter('start:' + version)
  assert.equal(writer.present, true)
  assert.equal(writer.record.pid, observed.info.pid)
  assert.equal(gate.probe.busy, true)
  assert.equal(backendProcesses().length, 1)
  const ports = backendPort()
  assert(Array.isArray(ports) && ports.length > 0)
  assert(loaded.mountOptions.split(',').includes('ro'))`)
  change("  singleWriter('stop:' + label)", `  singleWriter('stop:' + label)
  assert(before?.info?.pid)
  assert.equal(backendProcesses().length, 0)
  assert.deepEqual(backendPort(), [])`)
  change('    const t0 = mark()', `    const nStart = await startVersion(cookie, 'N')
    backendUp = true
    receipt.lifecycle.push(nStart)
    const nBefore = effects()
    const history = []
    for (const id of ['buy', 'vol']) {
      const review = await readReview(BACKEND, id)
      history.push(review)
      need('N history ' + id, review.http === 200 && review.reviewId === id && review.userId === 'default', review)
    }
    need('N reads preserve effects', nBefore === effects())
    receipt.nHistory = history
    const nStop = await stopVersion(cookie, 'N-before-C')
    backendUp = false
    receipt.lifecycle.push(nStop)
    const t0 = mark()`)
  for (const step of ['cStart', 'cStop', 'rStart', 'rStop', 'cStart2', 'finalStop']) {
    const line = code.split('\n').find(s => s.includes('const ' + step + ' = await '))
    assert(line)
    change(line, line + '\n' + line.match(/^ */)[0] + 'receipt.lifecycle.push(' + step + ')')
  }
  change('    const afterCWrite = effects()', `    const afterCWrite = effects()
    receipt.initialProjection = await projections(BACKEND, cThs.id)
    const initial = evaluateProjectionAssociation(receipt.initialProjection, projectionExpectation)
    need('initial C projections', initial.ok && initial.unverified.length === 0, initial)
    need('initial C reads preserve effects', effects() === afterCWrite)`)
  for (const ref of ['rProjVerdict', 'cProjVerdict']) {
    change(ref + '.ok, ' + ref + '.problems', ref + '.ok && ' + ref + '.unverified.length === 0, ' + ref)
  }
  change('  receipt.checksTotal = receipt.checks.length', `  need('controller exited', receipt.controller?.stopped === true)
  need('backend retired', receipt.finalStop?.status === 'succeeded' && backendProcesses().length === 0 &&
    writerRecord().present === false && gateState().probe.busy === false && backendPort().length === 0)
  need('controller retired', LIFECYCLE.observe('controller') === null && portRows(PORT).length === 0)
  need('N/C/R/C handoffs', receipt.lifecycle.map(s => s.version ?? s.label).join(',') ===
    'N,N-before-C,C,C-before-R,R,R-before-C,C,C-final')
  receipt.checksTotal = receipt.checks.length`)
  code = code.replaceAll('v4 钉死', name + ' 钉死').replaceAll('v4 同轮', name + ' 同轮')
    .replaceAll('e48-control-v4.mjs', driver)
    .replace('1c5e215c…（2042 / 24,948,220）', layers.C.slice(0, 8) + '…（' + files + ' / ' + bytes.toLocaleString('en-US') + '）')
    .replace('6396e1a3…（2706 / 28,043,067）', 'deeb4bb4…（2706 / 28,045,712）')

  delete input['e48-control-v4b.mjs']
  input[driver] = Buffer.from(code)
  execFileSync(process.execPath,['--input-type=module','--check'],{input:code})
  return input
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , work, batch, target] = process.argv
  const input = controllerInputs(work,target)
  if (batch === '--plan') {
    console.log(JSON.stringify(Object.fromEntries(Object.entries(input).map(([key,b])=>[key,sha(b)]))))
  } else {
    assert.match(batch, /^controller-\d{2}$/)
    assert.notEqual(target,'K11','K11 must use the bounded, combined staging entry')
    const dir = work + '/e48/plan-a-integration/' + batch
    fs.mkdirSync(dir, { mode: 0o700 })
    const hashes = {}
    for (const [name, bytes] of Object.entries(input)) {
      fs.writeFileSync(dir + '/' + name, bytes, { flag: 'wx', mode: 0o400 })
      hashes[name] = sha(fs.readFileSync(dir + '/' + name))
      assert.equal(hashes[name], sha(bytes))
    }
    console.log(JSON.stringify(hashes))
  }
}
