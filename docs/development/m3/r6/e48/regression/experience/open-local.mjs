// Windows entry for the private 340 walkthrough only. Never start the installed server.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { join } from 'node:path'

const root = '.local/state/fams/r2-replay.OlBdrvFw/handover-340-experience-6f7df7de'
const launcher = root + '/experience.mjs'
const origin = 'http://127.0.0.1:37813'
const wsl = (...args) => execFileSync(join(process.env.SystemRoot, 'System32', 'wsl.exe'),
  ['-d', 'Ubuntu-24.04', '--cd', '~', '--exec', ...args],
  { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim()

async function openSample() {
  if (process.platform !== 'win32') throw Error('Use Open-FAMS-340.cmd from Windows.')
  const expected = '29022e3e1277977131d8b73ad19a469536efe9db9de20cdb37dfe786fae632af'
  if (wsl('/usr/bin/sha256sum', launcher) !== expected + '  ' + launcher) {
    throw Error('Unexpected private launcher. No service started.')
  }
  const control = action => wsl('/usr/bin/node', launcher, action)
  const status = control('status')
  if (status === 'Stopped') {
    console.log('Starting a fresh sample. This may take a minute.')
    control('start')
  } else if (status !== 'active ' + origin) {
    throw Error('The sample is not ready. Leave the current session intact and try again later.')
  }

  // A WSL listener alone does not prove the Windows browser sees this sample.
  const page = await fetch(origin + '/dashboard', { redirect: 'error', signal: AbortSignal.timeout(5000) })
  const html = createHash('sha256').update(await page.bytes()).digest('hex')
  if (page.status !== 200 || html !== 'ab3f2c360ad61e3ed0d8382b4070bfdb5a044c6762905a50d8b8625f1839f99c') {
    throw Error('The Windows endpoint did not return the expected 340 sample.')
  }
  console.log((status === 'Stopped' ? 'Started' : 'Reused') + ': ' + origin + '/dashboard')
}

openSample().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
