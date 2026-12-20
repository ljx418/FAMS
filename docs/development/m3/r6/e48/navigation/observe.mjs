import assert from 'node:assert/strict'

export const calls = { denied:0, permitted:0 }
let original
let check
export function configure(oldPolicy, onDenial) {
  assert(!original)
  original = oldPolicy
  check = onDenial
}
export function allowed(...args) {
  const result = original(...args)
  if (!result) {
    check(args[0], args[1])
    calls.denied++
  } else calls.permitted++
  return result
}
