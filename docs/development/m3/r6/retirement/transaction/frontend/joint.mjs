import assert from 'node:assert/strict'

assert.deepEqual(process.argv.slice(2),['1','drain'])
process.env.R6_JOINT='1'
await import('../run.mjs')
