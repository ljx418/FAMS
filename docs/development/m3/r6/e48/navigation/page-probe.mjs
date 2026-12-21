// Preflight: port + host header, CORS, shape and identity, never browser timing.
import assert from 'node:assert/strict'
import { get } from 'node:http'
import { bindNavigation, api, origin, pages } from './guard.mjs'

export const routes = [
  ['/daily-reviews?userId=default&limit=50',1],
  ['/daily-reviews/buy?userId=default',1],
  ['/daily-reviews/buy/workflow?userId=default',1],
  ['/daily-reviews/vol?userId=default',2],
  ['/daily-reviews/vol/workflow?userId=default',2],
  ['/operations?userId=default&limit=50',3],
  ['/operations/schedulers/factset-refresh',3],
  ['/operations/market-bar-freshness?userId=default&scope=active_strategy&limit=300',3],
  ['/operations/op-buy',3],
  ['/alerts/unread?userId=default&limit=30',1],
].map(([path, idx]) => [api + '/api/v1' + path, pages[idx]])

export function probe(url, headers) {
  // There is no /etc/hosts inside this jail. Do not delegate to host DNS.
  assert([origin,api].includes(new URL(url).origin))
  return new Promise((resolve,reject) => {
    const req = get(url, { agent:false, headers, family:4, signal:AbortSignal.timeout(5000),
      lookup:(host, _opts, done) => {
        assert.equal(host, 'localhost')
        done(null, '127.0.0.1', 4)
      } }, response => {
      const chunks = []
      response.on('data', chunk => chunks.push(chunk))
      response.on('error', reject)
      response.on('end', () => resolve({ status:response.statusCode, headers:response.headers, body:Buffer.concat(chunks) }))
    })
    req.on('error',reject)
  })
}

export function pageProbe(ledger) {
  return {
    async online({seq,role,rows}) {
      for (const [idx, [url, page]] of routes.entries()) {
        const scope = bindNavigation({rows,client:role,server:role,page,subject:'synthetic:default',target:'K11'})
        assert.equal(ledger, scope.binding.ledgerSha)
        const headers = {origin}
        assert(scope.allowed({ method:'GET',resourceType:'fetch',url,headers,redirectedFrom:null,postData:null }))
        const {status,headers:h,body} = await probe(url,headers)
        const data = JSON.parse(body.toString())
        const keys = Object.keys(data).slice(0,10)
        console.log('E48_B_API ' + JSON.stringify({ seq,role,idx,status,bytes:body.length,keys,
          cors:h['access-control-allow-origin'], first:idx===0?data.items?.[0]?.id=== 'buy'?'buy':data.items?.[0]?.id==='vol'?'vol':'other':undefined }))
        assert.equal(status, 200)
        assert.equal(h['set-cookie'], undefined)
        assert([origin,'*'].includes(h['access-control-allow-origin']))
        if (idx === 1 || idx === 3) {
          const id = idx===1?'buy':'vol'
          assert.equal(data.id,id)
          assert.equal(data.userId,'default')
          assert.equal(data.operationId,'op-'+id)
          assert.equal(data.report.reviewId,id)
        }
        if (idx===2 || idx===4) assert.equal(data.reviewId,idx===2?'buy':'vol')
      }
    },
    async offline() {},
    async close() {}
  }
}
