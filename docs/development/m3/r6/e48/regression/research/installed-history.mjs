// Keep the accepted 073 body intact. Insert scheduling instrumentation only
// after it has reported the independent uninstrumented measurements.
import assert from 'node:assert/strict'
import { withEngineClock } from './history-engine.mjs'
import { pinned } from './history-profile.mjs'
import { withScheduling } from './history-scheduling.mjs'

function block(text) {
  assert.equal(text.split(pinned.start).length, 2)
  const start = text.indexOf(pinned.start)
  const end = text.indexOf('\n' + pinned.end + '\n', start)
  assert(end > start)
  return text.slice(start, end + pinned.end.length + 2)
}

export const profileBlock = source => block(withEngineClock(source))

export function scheduledHistory(source) {
  const normal = block(source)
  const diagnostic = withScheduling(profileBlock(source))
  const imports = [
    "import { readFileSync } from 'node:fs'",
    "import { performance as nodeClock, PerformanceObserver } from 'node:perf_hooks'",
    "import { promiseHooks } from 'node:v8'",
    '',
  ].join('\n')
  const result = imports + source.replace(normal, () => normal + '\n' + diagnostic)
  assert.equal(result.slice(imports.length).replace('\n' + diagnostic, ''), source)
  assert(Buffer.byteLength(result) < pinned.limit)
  return result
}
