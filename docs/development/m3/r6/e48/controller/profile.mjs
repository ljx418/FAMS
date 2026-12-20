import assert from 'node:assert/strict'
import { layers as original } from '../regression/matrix.mjs'
import { q8 } from '../release/q8.mjs'

// Selection comes from the reviewer, never from the supplied receipt.
export function profile(name = 'G6') {
  assert(['G6', 'Q8'].includes(name), 'expected G6 or Q8')
  const id = name.toLowerCase()
  const layers = name === 'Q8' ? { ...original, C: q8.C, ledger: q8.ledger } : original
  return {
    name, layers, bytes: name === 'Q8' ? q8.bytes : 24950865,
    phase: 'e48-' + id + '-control-ncrc',
    prefix: 'E48_' + name + '_CONTROL ',
    driver: 'e48-control-' + id + '.mjs',
  }
}
