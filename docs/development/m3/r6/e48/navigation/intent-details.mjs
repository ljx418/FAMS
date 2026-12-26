// Appended to the chroot page-session driver. No navigation target is derived
// from arbitrary server text. The controller and read-only receipt supply both IDs.
import { api as intentApi, origin as intentWeb } from './guard.mjs'
import { probe as intentGet } from './page-probe.mjs'

const historyBase = intentApi + '/api/v1/daily-reviews'
const listByKey = historyBase + '?userId=default&limit=20'
const detailUrl = (id, suffix='') => historyBase + '/' + id + suffix + '?userId=default'
const saved = 'history-bplus-saved'
const savedKey = 'alipay-one-click:manual:history-saved'

async function intentDetails({seq,role,expected,committed}) {
  const ids = new Map([['buy','op-buy'],['vol','op-vol'],[saved,'op-'+saved],
    ['history-bplus-contradiction','op-history-bplus-contradiction']])
  for (const pair of [expected,committed]) {
    for (const id of [pair.reviewId,pair.operationId]) {
      assert.match(id,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
    }
    ids.set(pair.reviewId,pair.operationId)
  }
  assert.equal(ids.size,6)
  assert.equal(new Set(ids.values()).size,6)
  async function get(url) {
    const {status,headers,body} = await intentGet(url,{origin:intentWeb})
    assert.equal(status,200,url)
    assert.equal(headers['set-cookie'],undefined)
    assert.equal(headers['access-control-allow-origin'],intentWeb)
    return JSON.parse(body.toString())
  }
  function checkList(data) {
    assert.deepEqual(data.items.map(row=>row.id).sort(),[...ids.keys()].sort())
    for (const row of data.items) {
      assert.equal(row.operationId,ids.get(row.id))
      if ([saved,expected.reviewId].includes(row.id)) assert.equal(row.sessionType,'manual')
    }
  }
  function checkDetail(id,detail) {
    assert.equal(detail.userId,'default')
    assert.equal(detail.id,id)
    assert.equal(detail.status,'completed')
    assert.equal(detail.operationId,ids.get(id))
    assert.equal(detail.operation.id,ids.get(id))
    assert.equal(detail.operation.userId,'default')
    assert.equal(detail.operation.status,'completed')
    if ([saved,expected.reviewId].includes(id)) assert.equal(detail.sessionType,'manual')
    const key = detail.operation.idempotencyKey
    if (id===saved) assert.equal(key,savedKey)
    else if (id===expected.reviewId) assert.match(key,/^broker-review:manual:[a-f0-9]{64}:e48-v4-ths-C$/)
    else if (id===committed.reviewId) assert.equal(key,'round-no-ack')
    else if (id==='history-bplus-contradiction') assert.equal(key,'key-history-bplus-contradiction')
    else assert.equal(key,null)
    return key
  }
  checkList(await get(listByKey))
  const keys = new Map()
  for (const id of ids.keys()) keys.set(id,checkDetail(id,await get(detailUrl(id))))
  const matches = [saved,expected.reviewId].map(id=>[id,ids.get(id),keys.get(id)])
  for (const [id] of matches) assert.equal((await get(detailUrl(id,'/workflow'))).reviewId,id)
  console.log('E48_KEYS '+JSON.stringify({seq,role,records:ids.size,matches}))
  return {ids,keys,checkList,checkDetail}
}
