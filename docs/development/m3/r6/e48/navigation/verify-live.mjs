import assert from 'node:assert/strict'
import { inputs, request } from './verify.mjs'
import { shellProfile } from './shell-profile.mjs'
import { api, origin, pages } from './guard.mjs'

const [work, space, target = 'K11'] = process.argv.slice(2)
assert(['K11','K11LR'].includes(target))
const {rows} = inputs(work,space,target)
const committed = { reviewId:'00000000-0000-4000-8000-000000000001', operationId:'00000000-0000-4000-8000-000000000002' }
const baseline = {rows,target,client:'C',server:'R',page:pages[4],committed}
let checks=0, denied=0
for (const page of pages.slice(1)) {
  const p = shellProfile({...baseline,page})
  const reject = r => { assert.equal(p.describe(r),null); denied++ }
  for (const [kind,url] of [...p.urls.entries(),['health',api+'/health'],['badge',p.badge]]) {
    const type = p.task && Number.isInteger(kind) ? 'xhr' : 'fetch'
    const r = request(url,type)
    assert.equal(p.describe(r),kind)
    checks++
    for (const changes of [
      {method:'POST'},{method:'HEAD'},{method:'OPTIONS'},{postData:''},{redirectedFrom:{}},
      {headers:{cookie:'session=x'}},{headers:{Authorization:'test'}},{headers:{'X-User-Id':'default'}},
      {headers:{'x-fams-action':'test'}},{resourceType:'script'},{resourceType:'document'},
      {url:url+'?'},{url:url+'#'},{url:url.replace('localhost','127.0.0.1')},
      {url:url.replace('http:', 'https:')},{url:url.replace('localhost','localhost@elsewhere')},
      {url:url.replace('localhost:', 'localhost:1')},{url:url+'&userId=foreign'},
      {url:url.replace(/(:\d+)\/(.*)$/,'$1/a/../$2')},
    ]) reject({...r,...changes})
  }
  reject(request(api+'/api/v1/operations/op-buy','xhr'))
  reject(request(api+'/api/v1/daily-reviews/'+committed.operationId+'?userId=default'))
  reject(request(origin+'/api/v1/platform-workflow/v2/session/local'))
  assert.throws(()=>p.verify('health',{status:'ok',database:'unknown'}))
  assert.throws(()=>p.verify('health',{status:'failed',database:'ok'}))
  if (!p.task) {
    assert.throws(()=>p.verify(0,{items:[{id:'foreign'}]}))
    assert.throws(()=>p.verify(1,{id:p.selected,userId:'foreign'}))
    assert.throws(()=>p.verify(2,{reviewId:'other'}))
  }
}
for (const changes of [
  {committed:undefined},{committed:{...committed,reviewId:'../foreign'}},
  {committed:{...committed,reviewId:committed.operationId}},
  {page:pages[0]},{server:'unknown'},{target:target==='K11'?'K11LR':'K11'},{rows:Buffer.from('[]')}
]) assert.throws(()=>shellProfile({...baseline,...changes}))
console.log(JSON.stringify({checks,denied}))
