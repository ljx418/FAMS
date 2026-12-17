import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdirSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {verifyServed} from './served.mjs'

test('preview must return exact HTML, JS and CSS, not SPA fallback',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'r6-serve-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  mkdirSync(dir+'/assets')
  const paths=['index.html','assets/app.js','assets/app.css']
  for(const p of paths)writeFileSync(dir+'/'+p,p)
  const mime=['text/html','application/javascript','text/css']
  let bad
  t.mock.method(globalThis,'fetch',async url=>{
    const p=new URL(url).pathname.slice(1)||'index.html'
    const type=mime[paths.indexOf(p)]
    return new Response(bad==='bytes'&&p.endsWith('.js')?'changed':p,{
      status:bad==='redirect'?302:200,headers:{'content-type':bad==='fallback'?'text/html':type}
    })
  })
  assert.equal((await verifyServed(dir,paths)).files,3)
  for(bad of ['bytes','fallback','redirect'])await assert.rejects(verifyServed(dir,paths),/served bytes|unexpected MIME|expected HTTP/)
  await assert.rejects(verifyServed(dir,[...paths,'../outside.js']),/path not allowed/)
  await assert.rejects(verifyServed(dir,[...paths,paths[0]]),/duplicates/)
})
