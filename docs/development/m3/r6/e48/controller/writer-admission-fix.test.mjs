import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { compileFunction } from 'node:vm'
import { repairWriterGate } from './writer-admission-fix.mjs'

const original = fs.readFileSync(new URL('../../../../../../scripts/fams-writer-admission-gate.mjs', import.meta.url), 'utf8')
const repaired = repairWriterGate(original)
const self = `/proc/${process.pid}/fdinfo`
const holder = process.pid + 1
const foreign = `/proc/${holder}/fdinfo`
const dev = (0xabcn << 8n) | (0x12300n << 12n) | 0x45n
const ino = 9007199254740993n
const token = `abc:12345:${ino}`
const lock = `lock:\t1: FLOCK  ADVISORY  WRITE 0 ${token} 0 EOF\n`
const clear = { busy: false, known: true }
const unknown = { busy: false, known: false }
const busy = { busy: true, known: true }

// Exercise the public probe without importing the script or giving it real filesystem access.
function load(source) {
  const body = source.slice(source.indexOf('export const gateName')).replace(/^export /gm, '')
  return compileFunction(`'use strict'\n${body}\nreturn probeGate`, ['fs', 'path'])
}
const candidate = load(repaired)
function probe(proc, ownsWriter, factory = candidate) {
  const gate = '/synthetic/.fams-writer-admission.gate'
  const probeGate = factory({
    realpathSync: name => name,
    statSync: () => ({ dev: 1n, ino: 2n }),
    lstatSync: () => ({ dev, ino, nlink: 1n, isFile: () => true }),
    readdirSync: proc.readdirSync,
    opendirSync: proc.opendirSync,
    readFileSync: (name, encoding) => name === gate ? JSON.stringify({
      schemaVersion: 'fams.writer-admission-gate.v1', canonicalDirectory: { device: '1', inode: '2' },
    }) : proc.readFileSync(name, encoding),
  }, path.posix)
  const { gatePath, ...result } = probeGate('/synthetic/file', ownsWriter)
  assert.equal(gatePath, gate)
  return result
}

test('only the pinned text is accepted and only gateIsLocked changes', () => {
  assert.throws(() => repairWriterGate(Buffer.from(original)), TypeError)
  for (const wrong of [original + '\n', original.replaceAll('\n', '\r\n'), repaired]) {
    assert.throws(() => repairWriterGate(wrong), /preimage/)
  }
  const outside = text => text.replace(/function gateIsLocked\([^]*?\n}/, '')
  assert.equal(outside(repaired), outside(original))
  assert.equal(createHash('sha256').update(repaired).digest('hex'),
    'b16bd0cfd2add27a2f1a67afbe99537460a83004cf2b2d96e1be1ff5c8074975')
})

test('real self fdinfo before a synthetic holder: reproduce ENOENT, then read the live directory fd', () => {
  const dirIno = fs.statSync(self, { bigint: true }).ino
  const errors = []
  let sawDirectory = false
  const proc = {
    readdirSync(name) {
      if (name === '/proc') return [String(process.pid), String(holder)]
      if (name === self) return fs.readdirSync(self)
      assert.equal(name, foreign)
      return ['8']
    },
    opendirSync(name) {
      assert.equal(name, self)
      return fs.opendirSync(self)
    },
    readFileSync(name, encoding) {
      if (name === foreign + '/8') return lock
      assert.equal(path.dirname(name), self)
      try {
        const info = fs.readFileSync(name, encoding)
        if (info.split('\n').includes(`ino:\t${dirIno}`)) sawDirectory = true
        return info
      } catch (error) { errors.push(error.code); throw error }
    },
  }
  const owns = pid => pid === holder
  assert.deepEqual(probe(proc, owns, load(original)), unknown)
  assert.ok(errors.includes('ENOENT'))
  errors.length = 0
  sawDirectory = false
  assert.deepEqual(probe(proc, owns), clear)
  assert.equal(sawDirectory, true)
  assert.deepEqual(errors, [])
  assert.deepEqual(probe(proc), busy)
})

function fixture(local, remote = []) {
  let closed = 0
  let next = 0
  return {
    readdirSync: name => name === '/proc' ? [String(process.pid), String(holder)] : Object.keys(remote),
    opendirSync: () => ({
      readSync: () => next < local.length ? { name: String(next++) } : null,
      closeSync: () => { closed++ },
    }),
    readFileSync(name) {
      const record = (path.dirname(name) === self ? local : remote)[Number(path.basename(name))]
      if (record instanceof Error) throw record
      return record
    },
    closed: () => closed,
  }
}

test('self is inspected and closed on success, refusal, iteration failure and callback failure', () => {
  const proc = fixture([lock])
  assert.deepEqual(probe(proc), busy)
  assert.equal(proc.closed(), 1)
  const owned = fixture([lock])
  assert.deepEqual(probe(owned, pid => pid === process.pid), clear)
  assert.equal(owned.closed(), 1)
  const failed = fixture([])
  const dir = failed.opendirSync()
  failed.opendirSync = () => ({ ...dir, readSync() { throw new Error('EIO') } })
  assert.deepEqual(probe(failed), unknown)
  assert.equal(failed.closed(), 1)
  const thrown = fixture([lock])
  assert.throws(() => probe(thrown, () => { throw new Error('owner error') }), /owner error/)
  assert.equal(thrown.closed(), 1)
})

test('unreadable descriptors remain unknown, including either side of a verified lock', () => {
  const unreadable = () => { throw new Error('EACCES') }
  assert.deepEqual(probe({ ...fixture([]), readdirSync: unreadable }), unknown)
  assert.deepEqual(probe({ ...fixture([]), opendirSync: unreadable }), unknown)
  for (const code of ['ENOENT', 'EACCES', 'EIO']) {
    const error = Object.assign(new Error(code), { code })
    for (const proc of [fixture([error], [lock]), fixture([], [error, lock]), fixture([], [lock, error])]) {
      assert.deepEqual(probe(proc, () => true), unknown)
      assert.equal(proc.closed(), 1)
    }
  }
})

test('only exact device and inode fields match; FLOCK and POSIX require the descriptor holder', () => {
  for (const other of [token + '0', '1' + token, '00:0a:1', `abc:12346:${ino}`, `abc:12345:${ino - 1n}`]) {
    assert.deepEqual(probe(fixture([], [lock.replace(token, other)])), clear)
  }
  for (const kind of ['FLOCK', 'POSIX']) {
    const record = lock.replace('FLOCK', kind)
    assert.deepEqual(probe(fixture([], [record]), pid => pid === holder), clear)
    assert.deepEqual(probe(fixture([], [record]), pid => pid === process.pid), busy)
  }
})

test('missing, noncanonical or duplicate identities cannot establish an unrelated lock', () => {
  for (const value of ['', token + 'x', '0' + token, token + ' 00:0a:1']) {
    assert.deepEqual(probe(fixture([], [lock.replace(token, value)]), () => true),
      { busy: true, known: false })
  }
})

test('ambiguous, partial and conflicting locks refuse even after an owned match', () => {
  for (const record of [
    lock.replace('FLOCK', 'OFDLCK'), lock.replace('FLOCK', '-> FLOCK'),
    lock.replace('WRITE', 'READ'), lock.replace('0 EOF', '1 EOF'),
    lock.replace('EOF', '99'), lock.replace('EOF', 'EOF extra'), lock.replace('ADVISORY', 'UNKNOWN'),
  ]) {
    assert.deepEqual(probe(fixture([], [lock + record]), () => true), busy)
  }
  assert.deepEqual(probe(fixture([lock], [lock]), pid => pid === process.pid), busy)
})
