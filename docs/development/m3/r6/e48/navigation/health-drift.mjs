// Causal control in a disposable SQLite fixture. Emit changed column names,
// never the values or any account records. Keep a single reader per window.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { probe } from './page-probe.mjs'
import { origin, api } from './guard.mjs'

function snapshot(db) {
  db.exec('BEGIN')
  try {
    const values = new Map()
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all()
    for (const {name} of tables) {
      assert.match(name,/^[A-Za-z_][A-Za-z0-9_]*$/)
      const rows = db.prepare('SELECT * FROM "'+name+'"')
      rows.setReadBigInts(true)
      const hashes = new Map()
      let count = 0
      for (const row of rows.iterate()) {
        count++
        for (const [key,value] of Object.entries(row)) {
          if (!hashes.has(key)) hashes.set(key,createHash('sha256'))
          const bytes = value instanceof Uint8Array ? value : Buffer.from(String(value))
          hashes.get(key).update(typeof value+':'+bytes.length+':').update(bytes)
        }
      }
      values.set(name+'.count',count)
      for (const [key,h] of hashes) values.set(name+'.'+key,h.digest('hex'))
    }
    return { tables:tables.length, values }
  } finally { db.exec('ROLLBACK') }
}

export async function inspectHealth(db,revision,role,seq) {
  const baseline = revision()
  let prior = snapshot(db)
  const record = label => {
    const now = snapshot(db)
    const changed = [...new Set([...prior.values.keys(),...now.values.keys()])]
      .filter(key=>prior.values.get(key)!==now.values.get(key)).sort()
    const delta = revision()-baseline
    console.log('E48_HEALTH '+JSON.stringify({role,seq,label,tables:now.tables,changed,delta}))
    prior = now
    if (role!=='N' || label==='idle') {
      assert.deepEqual(changed,[])
      assert.equal(delta,0)
    }
  }
  await delay(role==='N'?15000:1000)
  record('idle')
  for (const step of ['first','second']) {
    const r = await probe(api+'/health',{origin})
    assert.equal(r.status,200)
    const h = JSON.parse(r.body)
    assert(['ok','degraded'].includes(h.status))
    assert.equal(h.database,'ok')
    record(step)
  }
}
