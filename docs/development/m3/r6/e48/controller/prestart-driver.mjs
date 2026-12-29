import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { read } from '../integration/plan.mjs'

const LF = String.fromCharCode(10)
const pin = '8c5df3c1ca05cbe4a81b65e7c4f0b27291b77efb'
  + 'be085ef086f0ab481596e606'
const ANCHOR = 'const databaseMount = mountDatabase()'
const ISOLATION = 'const isolation = verifyIsolation()'
const LAYOUT = 'const scriptDigests = buildLayout()'
const NAMES = ['fams-lifecycle-coordination.mjs',
  'fams-service-controller.mjs']

function applyPrestartDelta(delta) {
  const lf = String.fromCharCode(10)
  const root = '/work/C/app/scripts'
  assert.equal(APP_SCRIPTS, root, 'APP_SCRIPTS must be the isolated root')
  assert.equal(fs.realpathSync(APP_SCRIPTS), root, 'APP_SCRIPTS realpath')
  const staged = []
  for (const item of delta) {
    const file = APP_SCRIPTS + '/' + item.name
    const st = fs.lstatSync(file)
    assert(st.isFile() && !st.isSymbolicLink() && st.nlink === 1, 'plain')
    assert.equal(scriptDigests[item.name], item.before, 'layout digest')
    assert.equal(createDigest(file), item.before, 'source digest')
    const lines = fs.readFileSync(file, 'utf8').split(lf)
    for (const edit of item.edits) {
      lines.splice(edit[0], edit[1], ...edit.slice(2))
    }
    const next = lines.join(lf)
    const digest = createHash('sha256').update(next).digest('hex')
    assert.equal(digest, item.after, 'staged digest')
    staged.push({ file, name: item.name, next, after: item.after })
  }
  for (const item of staged) {
    fs.writeFileSync(item.file, item.next)
    assert.equal(createDigest(item.file), item.after, 'applied digest')
    scriptDigests[item.name] = item.after
  }
}

const find = (lines, text) => lines.findIndex((l) => l.trim() === text)
const count = (lines, text) => lines.filter((l) => l.trim() === text).length

function prestartDelta() {
  const file = fileURLToPath(new URL('./prestart-delta.json',
    import.meta.url))
  const delta = JSON.parse(read(file, pin).toString('utf8'))
  assert.deepEqual(delta.map((d) => d.name).sort(), NAMES.slice().sort(),
    'delta names')
  return delta
}

// Undo only the two exact receipt pins for the full nine-file preimage check.
export function prestartBase(digests) {
  const base = { ...digests }
  for (const {name, before, after} of prestartDelta()) {
    assert.equal(digests[name], after, 'PRESTART_PIN:' + name)
    base[name] = before
  }
  return base
}

export function prestartDriver(source) {
  assert.equal(typeof source, 'string', 'source must be a string')
  const delta = prestartDelta()
  const lines = source.split(LF)
  const iso = find(lines, ISOLATION)
  const layout = find(lines, LAYOUT)
  const anchor = find(lines, ANCHOR)
  for (const text of [ISOLATION, LAYOUT, ANCHOR]) {
    assert.equal(count(lines, text), 1, 'anchor must appear once')
  }
  assert(iso >= 0 && layout > iso && anchor > layout, 'anchor order')
  assert(!source.includes('applyPrestartDelta'), 'already injected')
  const block = [applyPrestartDelta.toString(),
    'applyPrestartDelta(' + JSON.stringify(delta) + ')']
  return lines.slice(0, anchor).concat(block, lines.slice(anchor)).join(LF)
}
