// Read-only sizing control, not a rerun or a writer for the final acceptance matrix.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {lstatSync, readFileSync, readdirSync, realpathSync} from 'node:fs'
import {packBlock, unpackBlock} from './receipt-block.mjs'

const dir = process.argv[2] + '/e48/plan-a-integration/matrix-13'
assert.equal(realpathSync(dir), dir)
const files = new Set(readdirSync(dir))
assert.equal(files.size, 433)
const sha = data => createHash('sha256').update(data).digest('hex')
const kib = size => 4 * Math.ceil(size / 4096)
const group = new Map()
const pipes = []
let totalBytes = 0, groupKiB = 0, storedKiB = 0, peakKiB = 0, blocks = 0

function take(name) {
  assert(files.delete(name))
  const file = dir + '/' + name
  const stat = lstatSync(file)
  assert(stat.isFile() && stat.size <= 1048576)
  const data = readFileSync(file)
  assert.equal(data.length, stat.size)
  group.set(name, data)
  groupKiB += kib(data.length)
  totalBytes += data.length
  return data
}

function measure() {
  const {bytes, sha256} = packBlock(group)
  const copy = unpackBlock(bytes, sha256)
  assert.deepEqual(copy, group)
  storedKiB += kib(bytes.length)
  // At group verification the original log files and the compressed block coexist.
  peakKiB = Math.max(peakKiB, storedKiB + groupKiB)
  group.clear()
  groupKiB = 0
  blocks++
}

const summary = take('result.json')
assert.equal(sha(summary), 'be6a14441a0576f01ccabdcf192514e262070415229011f983934aebb4b8f1a3')
const rows = JSON.parse(summary).results
assert.equal(rows.length, 108)
measure()
for (const [index, row] of rows.entries()) {
  const id = String(index + 1).padStart(3, '0')
  const {unit, receipt} = JSON.parse(take(id + '.json'))
  assert.equal(row.num, id)
  assert.deepEqual(receipt, row)
  assert.match(unit, /^fams-d47f-e48-k11-\d{3}-\d{8}T\d{6}Z-\d+$/)
  assert(unit.startsWith('fams-d47f-e48-k11-' + id + '-'))
  take(unit + '.log')
  take(unit + '.log.status')
  const hash = sha(take(unit + '.log.pipe'))
  assert.equal(hash, row.raw)
  pipes.push(hash)
  if (group.size === 32 || index === rows.length - 1) measure()
}
assert.equal(files.size, 0)
assert.equal(sha(pipes.join('\n') + '\n'), 'be9b3694c6b416424ba8fef205985c8259049083ccb539a9759aee611e6e1f50')
console.log(JSON.stringify({units:rows.length, totalBytes, blocks, storedKiB, peakKiB}))
