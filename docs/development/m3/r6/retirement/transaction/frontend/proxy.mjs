import assert from 'node:assert/strict'

export async function proxyApi(path,expected=200){
  const origin='http://127.0.0.1:3000'
  assert.match(path,/^\/api\/v1\//)
  const url=new URL(path,origin)
  assert.equal(url.pathname+url.search,path)
  const res=await fetch(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000)})
  assert.equal(res.status,expected,path)
  assert.match(res.headers.get('content-type')??'',/^application\/json(?:\s*;|$)/i)
  return res.json()
}
