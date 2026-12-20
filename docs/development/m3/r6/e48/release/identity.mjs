import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'

// Authoritative pin is local to the reviewer, never taken from a test report.
export function k11Identity() {
  const data = fs.readFileSync(new URL('../performance/compat/admission.json',import.meta.url))
  assert.equal(createHash('sha256').update(data).digest('hex'),'4c14678a46ed2b628c663597c7dec8a3a7ed22a62a8d52920167ae8762d8d228')
  const { phase, layers, rows, runner, payload } = JSON.parse(data)
  assert.equal(phase,'E48-K11')
  assert.equal(runner['rows.json'],rows.sha256)
  return { C:layers.C.digest, files:layers.C.files, bytes:layers.C.bytes, ledger:rows.sha256,
    ledgerBytes:rows.bytes, payload, entry:runner['entry.sh'] }
}
