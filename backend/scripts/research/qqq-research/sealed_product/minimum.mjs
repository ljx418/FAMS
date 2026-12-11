import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { makeServer } from './server.mjs'
import { Store, RESULT_HASH } from './store.mjs'
import { launchBrowser } from './browser.mjs'
const server=makeServer('/work/result','/work/build')
await new Promise(r=>server.listen(4187,'127.0.0.1',r))
try{
 const summary=await (await fetch('http://127.0.0.1:4187/api/qqq-research/summary')).json()
 assert.equal(summary.canonicalAccounts,7152)
 const store=new Store('/work/result'),row=store.rows('canonical-index.jsonl')[0]
 const response=await fetch('http://127.0.0.1:4187/api/qqq-research/account/'+row.economicKey),account=await response.json()
 assert.equal(account.economicKey,row.economicKey);assert.deepEqual(account.account.metrics.cagr,row.metrics.cagr)
 const browser=await launchBrowser()
 try{const page=await browser.newPage({viewport:{width:1440,height:1000}});await page.goto('http://127.0.0.1:4187');await page.getByRole('heading',{name:'QQQ固定规则研究',exact:true}).waitFor();await page.getByRole('button',{name:'账户',exact:true}).click();await page.getByRole('button',{name:/查看账户/}).first().click();await page.getByTestId('account').waitFor();await page.screenshot({path:'/work/minimum-desktop.png',fullPage:true});assert((await page.locator('footer').innerText()).includes(RESULT_HASH));writeFileSync('/work/minimum-receipt.json',JSON.stringify({state:'PASSED',realArtifact:true,canonicalAccounts:summary.canonicalAccounts,apiAccount:row.economicKey,apiMetricsExact:true,actualBuiltPageAndAccountLoaded:true,resultManifestSHA256:RESULT_HASH})+'\n')}
 finally{await browser.close()}
 console.log('MINIMUM_PASSED')
}finally{await new Promise(r=>server.close(r))}
