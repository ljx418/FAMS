// Keep the frozen B implementation and tests on disk unchanged. Resolve their
// single guard import to an observer, only for these two hash-checked test files.
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { after } from 'node:test'
import assert from 'node:assert/strict'
import { read, inputs, request, policies } from './verify.mjs'
import { configure, calls } from './observe.mjs'
import { pages } from './guard.mjs'
import { shellProfile } from './shell-profile.mjs'
import { guideProfile } from './guide-profile.mjs'

assert([4,5].includes(process.argv.length))
const [work, space, target] = process.argv.slice(2)
const { original, guard, rows } = inputs(work, space, target)
const tests = [
  ['guard.test.mjs','262d01cae2ad00e266a70eeaed99bfa64fd1b87192cba9f016555b73caa54376'],
  ['direct.test.mjs','e6e223cd0617e638655e55987349bf75ccad7a53adb861d6824157db37208d82'],
].map(([name,digest]) => {
  read(guard + '/' + name, digest)
  return pathToFileURL(guard + '/' + name).href
})
const legacy = (await import(pathToFileURL(original))).allowed
const profiles = policies(rows, target)
const scoped = ['K11','K11LR'].includes(target)
const sessions = !scoped ? [] : pages.slice(1).map(page =>
  shellProfile({ rows, target, client:'N', server:'C', page, committed:{
    reviewId:'00000000-0000-4000-8000-000000000001',
    operationId:'00000000-0000-4000-8000-000000000002'
  } }))
if (scoped) sessions.push(guideProfile(rows, target))
configure(legacy, (method, url) => {
  for (const type of ['document','xhr','fetch','script','stylesheet']) {
    assert(!profiles.some(p => p.allowed(request(url,type,{method}))), String(url))
    assert(sessions.every(p => p.describe(request(url,type,{method})) === null), String(url))
  }
})
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === './guard.mjs' && tests.includes(context.parentURL))
      return { url:new URL('observe.mjs',import.meta.url).href, shortCircuit:true }
    return next(name, context)
  },
})
try {
  for (const test of tests) await import(test)
} finally { hooks.deregister() }
after(() => {
  assert.deepEqual(calls, { denied: 244, permitted: 47 })
  console.log('B_REPLAY ' + JSON.stringify(calls))
})
