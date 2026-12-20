import fs from 'node:fs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import path from 'node:path'

export const file = 'services/runtime/serverAdmission'
export const sourceSha = '80b52822f4966a019d7a7d2a3a53dd147b15b4a7fac2bab43d0864e711c73a7b'
export const sha = value => createHash('sha256').update(value).digest('hex')
export const pin = bytes => ({ sha256: sha(bytes), bytes: bytes.length })
export function read(f, expected) {
  assert(fs.lstatSync(f).isFile())
  const bytes = fs.readFileSync(f)
  assert.equal(sha(bytes), expected, 'unexpected input: ' + path.basename(String(f)))
  return bytes
}

export function inputs(base, digest) {
  const files = new Map()
  for (const line of read(base + '/files.txt', digest).toString().trimEnd().split('\n')) {
    const [hash, key] = line.split('  ')
    assert(!files.has(key))
    files.set(key, read(base + '/payload/' + key.replace(':', '/'), hash))
  }
  files.set('root:C/backend/src/' + file + '.ts',
    read(new URL('backend/src/' + file + '.ts', import.meta.url), sourceSha))
  return files
}

export function emit(out, files) {
  const list = [...files.keys()].sort().map(k => sha(files.get(k)) + '  ' + k).join('\n') + '\n'
  fs.mkdirSync(out, { mode: 0o700 })
  for (const [key, buf] of files) {
    const dest = out + '/payload/' + key.replace(':', '/')
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, buf, { flag: 'wx', mode: 0o400 })
    read(dest, sha(buf))
  }
  fs.writeFileSync(out + '/files.txt', list, { flag: 'wx', mode: 0o400 })
  read(out + '/files.txt', sha(list))
  return sha(list)
}
