import fs from 'node:fs'
import assert from 'node:assert/strict'
import { file, read, inputs, emit } from './files.mjs'

const [, , host, frozen, destination] = process.argv
assert.equal(process.argv.length, 5)
read(frozen + '/C/backend/src/' + file + '.ts', 'aeba308af3ca7688cb0dce85d2d490c9757c55adbfdb1f4d406ef84baa523bfb')
const files = inputs(host + '/host-src', '4db5bc4e07efe97c32771b10c4733bd08aeeb9dad60ba8ca4f203d06ae8660d8')
assert.equal(files.size, 19)
const digest = emit(destination, files)
fs.mkdirSync(destination + '/capture', { mode: 0o700 })
console.log(JSON.stringify({ digest, files: files.size }))
