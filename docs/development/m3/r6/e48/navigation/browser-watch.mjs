// This process has no Playwright work. Its clock keeps running even when
// the maintenance driver is blocked in a synchronous lifecycle operation.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { accessSync, constants, realpathSync, readFileSync } from 'node:fs'
import { assertPartition, assertGuard, createMonitor } from '/work/C/backend/tests/retire19/frontend/b-monitor.mjs'

const profile = 'preflight'
const entry = '/work/e48-tools/e48-control-k11.mjs'
assert.deepEqual(process.argv.slice(2), [profile, entry])
assert.equal(process.cwd(), '/work/C/backend')
assert.equal(process.env.R6_BROWSER, '1')
assert.equal(process.env.R6_B_PARTITION, '1')
const chrome = '/work/chrome/chrome-headless-shell'
accessSync(chrome, constants.X_OK)
assert.equal(realpathSync(chrome), chrome)
const { chromium } = createRequire(import.meta.url)('/work/pw/playwright-core')
assert.equal(typeof chromium.launch, 'function')
assert.deepEqual(readFileSync('/proc/net/dev', 'utf8').trim().split('\n').slice(2).map(l=>l.split(':')[0].trim()), ['lo'])
const parts = assertPartition()
console.log('E48_B_START ' + JSON.stringify({ profile, parts }))
const options = { reportPath: '/work/b-monitor.json', dumpRoots: ['/work/profile', '/tmp'] }
assert.equal(assertGuard(options).browser.count, 0)
const monitor = createMonitor(options)
monitor.start()
const proc = spawn(process.execPath, ['--import', 'tsx', entry, 'diagnose'],
  { stdio: 'inherit' })
const [code, signal] = await once(proc, 'exit')
monitor.stop()
const exit = monitor.sample()
monitor.writeReport()
const { summary } = monitor.report()
console.log('E48_B_EXIT ' + JSON.stringify({ code, signal, profile, summary, left: exit.browser.count }))
if (code === 70 || exit.browser.count !== 0) process.exit(70)
assert.equal(signal, null)
assert.equal(code, 0)
assert.equal(summary.firstRisk, null)
assert.deepEqual(summary.dumpsSeen, [])
assert.equal(summary.peakBrowserCount, 0)
