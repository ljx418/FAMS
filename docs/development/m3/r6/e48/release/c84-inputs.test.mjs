import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { MANIFEST_BYTES, safeError, parseManifest, checkDigests, checkRoot, checkPath, checkFile, checkDrift } from './c84-inputs.mjs'

const line = (h, rel) => h + '  ' + rel + '\n'
const hasCode = (code, no) => e => e.fixed === true && e.code === code && e.line === no
const good = () => line('a'.repeat(64), 'a/b.txt') + line('b'.repeat(64), 'e48/c.bin')
const many = () => Array.from({ length: 22 }, (v, i) => line(String(i).padStart(64, '0'), 'f' + i)).join('')
const patched = (b, k, v) => { const p = {}; p[k] = v; return Object.assign({}, b, p) }
const stat = c => { const o = { dev: 1, ino: 2, mode: 0o100444, size: 10, mtimeMs: 5, ctimeMs: 6 }; if (c) o[c[0]] = c[1]; return o }

test('同目录清单正例', () => {
  const text = readFileSync(new URL('./c84-inputs.sha256', import.meta.url), 'utf8')
  assert.equal(Buffer.byteLength(text), MANIFEST_BYTES)
  const rows = checkDigests(text)
  assert.equal(rows.length, 22)
  for (const r of rows) assert.equal(r.hash.length, 64)
})

test('many 22 行摘要均 64 位', () => {
  const rows = parseManifest(many())
  assert.equal(rows.length, 22)
  for (const r of rows) assert.equal(r.hash.length, 64)
  assert.throws(() => parseManifest(line(String(10).repeat(64), 'f10')), hasCode('C84_MANIFEST_LINE_INVALID', 1))
  assert.throws(() => checkDigests(many()), hasCode('C84_MANIFEST_DIGEST_MISMATCH', 0))
})

test('非法清单与路径分量', () => {
  assert.equal(parseManifest(good()).length, 2)
  assert.throws(() => parseManifest(''), hasCode('C84_MANIFEST_EMPTY', 0))
  assert.throws(() => parseManifest('x'), hasCode('C84_MANIFEST_NO_FINAL_LF', 0))
  assert.throws(() => parseManifest('A'.repeat(64) + '  a/b\n'), hasCode('C84_MANIFEST_LINE_INVALID', 1))
  assert.throws(() => parseManifest('a'.repeat(64) + ' a/b\n'), hasCode('C84_MANIFEST_LINE_INVALID', 1))
  for (const bad of ['/abs/x', 'a/../b', 'a/./b', './a', 'a/.', 'a//b']) {
    assert.throws(() => parseManifest(line('a'.repeat(64), bad)), hasCode('C84_MANIFEST_PATH_INVALID', 1))
  }
  assert.throws(() => parseManifest(good() + line('a'.repeat(64), 'a/b.txt')), hasCode('C84_MANIFEST_DUPLICATE', 3))
  assert.throws(() => checkDigests(good()), hasCode('C84_MANIFEST_COUNT_INVALID', 2))
})

test('根与条目判定负例', () => {
  const root = { path: '/p', absolute: true, isSymbolicLink: false, isDirectory: true, real: '/p', uid: 1000, mode: 0o40700, selfUid: 1000 }
  assert.equal(checkRoot(root), true)
  const roots = [['absolute', false, 'C84_ROOT_NOT_ABSOLUTE'], ['isSymbolicLink', true, 'C84_ROOT_SYMLINK'], ['real', '/o', 'C84_ROOT_NOT_CANONICAL'], ['isDirectory', false, 'C84_ROOT_NOT_DIRECTORY'], ['uid', 0, 'C84_ROOT_NOT_OWNER'], ['mode', 0o40750, 'C84_ROOT_MODE_INVALID'], ['mode', 0o41700, 'C84_ROOT_MODE_INVALID']]
  for (const c of roots) assert.throws(() => checkRoot(patched(root, c[0], c[1])), hasCode(c[2], 0))
  const p = { line: 3, expected: '/r/e48/x.bin', real: '/r/e48/x.bin', isSymbolicLink: false }
  const f = { line: 3, path: 'e48/x.bin', isFile: true, mode: 0o100444 }
  assert.equal(checkPath(p), true)
  assert.equal(checkFile(f), true)
  assert.throws(() => checkPath(patched(p, 'isSymbolicLink', true)), hasCode('C84_FILE_SYMLINK', 3))
  assert.throws(() => checkPath(patched(p, 'real', '/r/e48/y.bin')), hasCode('C84_FILE_PATH_DRIFT', 3))
  assert.throws(() => checkFile(patched(f, 'isFile', false)), hasCode('C84_FILE_NOT_REGULAR', 3))
  assert.throws(() => checkFile(patched(f, 'mode', 0o100644)), hasCode('C84_FILE_WRITABLE', 3))
})

test('漂移核', () => {
  assert.equal(checkDrift(stat(), stat(), 7), true)
  const cases = [['dev', 9, 'C84_FILE_IDENTITY_DRIFT'], ['ino', 9, 'C84_FILE_IDENTITY_DRIFT'], ['mode', 0o100644, 'C84_FILE_MODE_DRIFT'], ['size', 11, 'C84_FILE_SIZE_DRIFT'], ['mtimeMs', 8, 'C84_FILE_TIME_DRIFT'], ['ctimeMs', 8, 'C84_FILE_TIME_DRIFT']]
  for (const c of cases) assert.throws(() => checkDrift(stat(), stat(c), 7), hasCode(c[2], 7))
})

test('安全错误码与行号', () => {
  const raw = Object.assign(new Error('secret'), { code: 'ENOENT', path: '/abs/secret' })
  const safe = safeError(raw, 'C84_FILE_IO_ERROR', 12)
  assert.equal(safe.code, 'C84_FILE_IO_ERROR')
  assert.equal(safe.line, 12)
  assert.equal(safe.path, undefined)
  assert.equal(safe.message.indexOf('secret'), -1)
  const fixed = safeError(Object.assign(new Error('x'), { code: 'C84_FILE_NOT_REGULAR', line: 4, fixed: true }), 'C84_FILE_IO_ERROR', 12)
  assert.equal(fixed.code, 'C84_FILE_NOT_REGULAR')
  assert.equal(fixed.line, 4)
})
