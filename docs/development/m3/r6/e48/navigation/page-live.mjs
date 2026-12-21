// One B browser, the real preview port and the controller's four real backends.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { openTab } from './live-tab.mjs'
import { pages } from './guard.mjs'
import { assertPartition, assertGuard } from '/work/C/backend/tests/retire19/frontend/b-monitor.mjs'

async function launch() {
  const {chromium} = createRequire(import.meta.url)('/work/pw/playwright-core')
  const env = { TMPDIR:process.env.TMPDIR, HOME:process.env.HOME }
  process.env.TMPDIR='/work/profile'
  process.env.HOME='/work/profile'
  try {
    assertPartition()
    assertGuard({reportPath:'/work/b-monitor.json'})
    return await chromium.launch({executablePath:'/work/chrome/chrome-headless-shell',headless:true})
  } finally {
    for (const [k,v] of Object.entries(env)) {
      if (v === undefined) delete process.env[k]
      else process.env[k]=v
    }
  }
}

export function pageProbe() {
  let browser, held
  async function online({seq,role,rows,committed}) {
    if (!browser) browser=await launch()
    const opts = {seq,server:role,rows,committed}
    const render = async (client, path, width, keep=false) => {
      const tab = await openTab(browser,client,width)
      await tab.visit(opts,path)
      if (keep) held=tab
      else await tab.close()
    }
    if (seq===0) {
      assert.equal(role,'N')
      held=await openTab(browser,role,1440)
      await held.guide(rows)
      return
    }
    if (held) {
      if (seq===1) await held.visit(opts,pages[1],true)
      await held.visit(opts,pages[2],true)
      await held.visit(opts,pages[1],true)
      await held.close()
      held=undefined
    }
    const width = [1440,390,768,1440][seq]
    for (const path of pages.slice(2)) await render(role,path,width)
    await render(role,pages[1],width,seq<3)
  }
  async function offline() {
    if (held) await held.still()
    console.log('E48_TAB_OFFLINE '+JSON.stringify({held:Boolean(held)}))
  }
  async function close() {
    if (browser) await browser.close()
  }
  return {online, offline, close}
}
