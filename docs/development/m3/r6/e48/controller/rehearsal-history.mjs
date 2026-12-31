// Disposable wide fixture only. A dbstat walk *of the two wide tables*
// would itself follow every overflow page in individual 4 KiB reads.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const wide = ['Operation', 'DailyReviewRun']
const pageSize = 4096
const sha = () => createHash('sha256')

export async function pageStreams(file, pageSize, layout, blockSize = 1024 * 1024) {
  // Read adjacent pages in bounded blocks, even on DrvFS. The same four
  // ordered streams are compared separately, independent of completion order.
  const lanes = 4, width = blockSize / pageSize
  const {mask} = layout
  async function scan(lane) {
    const buf=Buffer.allocUnsafe(blockSize)
    const digest=createHash('sha256')
    let bytes=0
    for (let at=lane*width; at<mask.length; at+=width*lanes) {
      const block=mask.subarray(at,at+width)
      if (!block.includes(1)) continue
      const size=block.length*pageSize
      const {bytesRead}=await file.read(buf,0,size,at*pageSize)
      assert.equal(bytesRead,size,'SHORT_PAGE_READ')
      for (let first=block.indexOf(1); first!==-1;) {
        const zero=block.indexOf(0,first)
        const end=zero<0 ? block.length : zero
        digest.update(buf.subarray(first*pageSize,end*pageSize))
        bytes+=(end-first)*pageSize
        first=block.indexOf(1,end)
      }
    }
    return {bytes,hash:digest.digest('hex')}
  }
  // Drain every outstanding read before releasing the SQLite read lock.
  const all=await Promise.allSettled(Array.from({length:lanes},(_,i)=>scan(i)))
  const rows=all.map(row=>{
    if (row.status==='rejected') throw row.reason
    return row.value
  })
  assert.equal(rows.reduce((sum,row)=>sum+row.bytes,0),layout.bytes)
  return rows
}

function historyLayout(db, keys, size) {
  const count = db.prepare('PRAGMA page_count').get().page_count
  assert(Number.isSafeInteger(count) && count > 0 && count <= 2 ** 21 &&
    count * pageSize === size, 'HISTORY_FILE_SIZE')
  assert.equal(db.prepare('PRAGMA page_size').get().page_size, pageSize)
  assert.equal(db.prepare('PRAGMA auto_vacuum').get().auto_vacuum, 0)
  assert(!db.prepare("SELECT 1 FROM main.sqlite_schema WHERE name='dbstat' COLLATE NOCASE").get(),
    'HISTORY_SHADOW')
  const mask = Buffer.alloc(count, 1)
  // Take the complement of all other b-trees, including indexes. Unassigned
  // pages stay covered, never silently excused as free space.
  const names = db.prepare("SELECT name FROM main.sqlite_schema WHERE rootpage>0 ORDER BY name").all()
  const pages = db.prepare('SELECT pageno,pgsize FROM main.dbstat WHERE name=?')
  let included = count
  for (const {name} of [{name:'sqlite_schema'}, ...names]) {
    if (wide.includes(name)) continue
    let found = false
    for (const {pageno,pgsize} of pages.iterate(name)) {
      assert(mask[pageno-1] === 1 && pgsize === pageSize, 'HISTORY_PAGE')
      mask[pageno-1] = 0
      included--
      found = true
    }
    assert(found, 'HISTORY_TREE_MISSING')
  }
  for (const name of wide) {
    const table = keys.find(k => k.name === name)
    assert(table && mask[table.rootpage-1] === 1, 'HISTORY_ROOT')
  }
  // A different table may extend the file. Bind every included offset,
  // without treating unrelated trailing zero bits as a change to history.
  return {mask:mask.subarray(0,mask.lastIndexOf(1)+1), bytes:included*pageSize}
}

function rowsOf(db, table, previous, append) {
  const rows = previous?.rows ?? 0
  const next = previous?.hash.copy() ?? sha().update('[')
  const values = previous
    ? db.prepare('SELECT * FROM main.'+table+' WHERE rowid>? ORDER BY rowid').iterate(previous.last)
    : db.prepare('SELECT * FROM main.'+table+' ORDER BY rowid').iterate()
  let length = rows
  for (const row of values) {
    if (previous) {
      assert.equal(length, rows, 'HISTORY_EXTRA_ROW:'+table)
      assert.equal(row.id, table === 'Operation' ? append.operationId : append.id, 'HISTORY_ID:'+table)
      if (table === 'DailyReviewRun') assert.equal(row.operationId, append.operationId, 'HISTORY_PARENT')
    }
    if (length++) next.update(',')
    next.update(JSON.stringify(row))
  }
  if (previous) assert.equal(length, rows+1, 'HISTORY_MISSING_ROW:'+table)
  const {last} = db.prepare('SELECT MAX(rowid) AS last FROM main.'+table).get()
  assert(Number.isSafeInteger(last))
  assert.equal(db.prepare('SELECT count(*) AS n FROM main.'+table).get().n, length, 'HISTORY_COUNT:'+table)
  return {rows:length, last, hash:next, digest:next.copy().update(']').digest('hex')}
}

export function historyWitness(readWide) {
  let prior
  return async function inspect(db, file, keys, {full, append}) {
    assert(db.isTransaction && db.prepare('PRAGMA journal_mode').get().journal_mode === 'delete')
    const stat = await file.stat({bigint:true})
    const binding = [stat.dev, stat.ino, stat.birthtimeNs, keys.filter(k => wide.includes(k.name))]
    if (prior) assert.deepEqual(binding, prior.binding, 'HISTORY_BINDING')
    const layout = historyLayout(db, keys, Number(stat.size))
    const maskHash = sha().update(layout.mask).digest('hex')
    // The transaction, page membership and logical rows stay local. Cross-check
    // the volume reader against all four original lanes at both endpoints.
    const local = () => pageStreams(file, pageSize, layout, 4*1024*1024)
    const lanes = readWide ? await readWide(layout, maskHash) : await local()
    if (readWide && (!prior || full)) assert.deepEqual(lanes, await local(), 'HISTORY_READER_DRIFT')
    assert(Array.isArray(lanes) && lanes.length === 4, 'HISTORY_LANES')
    for (const row of lanes) assert(Number.isSafeInteger(row.bytes) && row.bytes >= 0 &&
      row.bytes % pageSize === 0 && /^[0-9a-f]{64}$/.test(row.hash), 'HISTORY_LANE')
    assert.equal(lanes.reduce((sum, row) => sum + row.bytes, 0), layout.bytes, 'HISTORY_LANE_BYTES')
    assert(db.isTransaction)
    const proof = [maskHash, lanes]
    if (append) {
      assert(prior && !prior.appended && !full && [append.id,append.operationId].every(
        id => typeof id === 'string' && id.length > 0), 'HISTORY_APPEND_SCOPE')
      assert.notDeepEqual(proof, prior.proof, 'HISTORY_APPEND_ABSENT')
    } else if (prior) {
      assert.deepEqual(proof, prior.proof, 'HISTORY_PAGE_DRIFT')
    }
    const data = {}, tables = {}
    for (const table of wide) {
      const old = prior?.data[table]
      // Only a declared lost response can append one linked pair. Its
      // predicted full digest must match the final independent row walk.
      const next = !old || full ? rowsOf(db, table) : append ? rowsOf(db, table, old, append) : old
      if (old && full) assert.equal(next.digest, old.digest, 'HISTORY_LOGICAL_DRIFT:'+table)
      data[table] = next
      tables[table] = next.digest
    }
    assert(db.isTransaction)
    // Never advance the witness on a failed check of any other table.
    const appended = !!append || !!prior?.appended
    return {tables,bytes:layout.bytes,commit() { prior={binding, proof, data, appended} }}
  }
}
