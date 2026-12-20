// Bind the unchanged performance suite to the history candidate only.
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { read, sha } from './files.mjs'

const [, , prepared, increment, dest] = process.argv
assert.equal(process.argv.length, 5)
const candidate = JSON.parse(fs.readFileSync(new URL('candidate.json', import.meta.url)))
const proof = JSON.parse(fs.readFileSync(new URL('../equivalence.json', import.meta.url)))
assert.equal(proof.hashes['rows.json'], candidate.previous)
assert.deepEqual(JSON.parse(fs.readFileSync(increment + '/receipt.json')), candidate)
const files = {}
for (const [name, digest] of Object.entries(proof.hashes)) {
  const data = read(prepared + '/' + name, digest)
  if (name === 'rows.json') {
    files[name] = read(increment + '/' + name, candidate.rows.sha256)
    assert.equal(files[name].length, data.length)
  } else if (name === 'entry.sh') {
    const original = data.toString()
    assert.equal(original.split(candidate.previous).length, 2)
    files[name] = original.replace(candidate.previous, candidate.rows.sha256)
  } else files[name] = data
}
fs.mkdirSync(dest, { mode: 0o700 })
const pins = {}
for (const [file, data] of Object.entries(files)) {
  if (file === 'entry.sh') fs.writeFileSync(dest + '/' + file, data, { flag: 'wx', mode: 0o400 })
  else fs.linkSync((file === 'rows.json' ? increment : prepared) + '/' + file, dest + '/' + file)
  pins[file] = sha(read(dest + '/' + file, sha(data)))
}
console.log(JSON.stringify(pins))
