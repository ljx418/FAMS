// Four outstanding GETs. Observe only this client's overlap, not simultaneous
// execution on the server. Use the same scheduler probe as the real launcher.
import assert from 'node:assert/strict'

export async function readBatch({paths,live,tree,elapsed,legacy,hash,expected}) {
  assert.equal(paths.length,3)
  const urls = paths.concat('/api/v1/operations/schedulers/factset-refresh')
  const result = []
  for (let n=0;n<131;n++) {
    const requests = urls.map(async (_,i)=>{
      const j = (i+n)%4
      const start = elapsed()
      const response = await live.api(urls[j])
      const duration = elapsed()-start
      if (j === 3) {
        assert.equal(response.name,'factset_refresh')
        assert.equal(response.config.enabled,false)
      } else {
        assert.equal(response.operationId,legacy[j].id)
        assert.equal(response.status,legacy[j].status)
        assert.equal(hash(response),expected[j].projection[tree==='N'?0:1])
      }
      return [j,start,duration]
    })
    const settled = await Promise.allSettled(requests)
    result.push(settled.map(r=>{
      if (r.status==='rejected') throw r.reason
      return r.value
    }))
  }
  return result
}
