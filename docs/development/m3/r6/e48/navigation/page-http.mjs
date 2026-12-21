import assert from 'node:assert/strict'
import { pages, origin } from './guard.mjs'
import { readProfile } from './read-profile.mjs'
import { probe } from './page-probe.mjs'

export function pageProbe(ledger) {
  return {
    async online({seq,role,rows,committed}) {
      for (const page of pages.slice(1)) {
        const scope = readProfile({rows,client:role,server:role,page,committed})
        const resourceType = scope.task ? 'xhr' : 'fetch'
        for (const [idx,url] of scope.urls.entries()) {
          const headers = {origin}
          assert.equal(scope.describe({ method:'GET',resourceType,url,headers,redirectedFrom:null,postData:null }),idx)
          const {status,headers:h,body} = await probe(url,headers)
          assert.equal(status,200)
          assert.equal(h['set-cookie'],undefined)
          if (!scope.task) assert.equal(h['access-control-allow-origin'],origin)
          scope.verify(idx, JSON.parse(body.toString()))
        }
        console.log('E48_READ ' + JSON.stringify({seq,role,page,ledger,reads:scope.urls.length,resourceType,
          match:scope.selected==='buy'||scope.selected==='vol'?scope.selected:'committed'}))
      }
    },
    async offline() {},
    async close() {}
  }
}
