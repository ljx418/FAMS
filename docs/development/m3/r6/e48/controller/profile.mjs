import assert from 'node:assert/strict'
import { layers as original } from '../regression/matrix.mjs'
import { k11Identity } from '../release/identity.mjs'
import { q8 } from '../release/q8.mjs'

// Selection comes from the reviewer, never from the supplied receipt.
export function profile(name = 'G6') {
  assert(['G6', 'Q8', 'K11'].includes(name), 'expected G6, Q8 or K11')
  const id = name.toLowerCase()
  const spec = name === 'K11' ? k11Identity() : name === 'Q8' ? q8 : undefined
  const layers = spec ? { ...original, C: spec.C, ledger: spec.ledger } : original
  return {
    name, layers, bytes: spec?.bytes ?? 24950865, files: spec?.files ?? 2042,
    ledgerBytes: spec?.ledgerBytes ?? 1113999,
    phase: 'e48-' + id + '-control-ncrc',
    prefix: 'E48_' + name + '_CONTROL ',
    driver: 'e48-control-' + id + '.mjs',
  }
}
