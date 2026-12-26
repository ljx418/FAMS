export function stoppedLedger() {
  assert.equal(APP_DB, '/work/C/app/backend/prisma/dev.db')
  assert.equal(db, '/work/C/test.db')
  const bases = [APP_DB, db]
  const tails = ['', '-wal', '-shm', '-journal']
  const paths = bases.flatMap((b) => tails.map((t) => b + t))
  for (const p of bases) {
    const dir = p.slice(0, p.lastIndexOf('/'))
    assert.equal(fs.realpathSync(dir), dir)
    assert.equal(fs.realpathSync(p), p)
  }
  const FIELDS = ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs', 'nlink']
  const hex = (h) => h && h.length === 64 && !h.split('').some(
    (c) => !'0123456789abcdef'.includes(c)) && h.split('0').join('')
  const stat = (p) => {
    try {
      const s = fs.lstatSync(p, { bigint: true })
      const o = {}
      for (const k of FIELDS) o[k] = s[k].toString()
      o.file = s.isFile()
      o.link = s.isSymbolicLink()
      return o
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
      return null
    }
  }
  const quiet = () => {
    assert.equal(writerRecord().present, false)
    assert.equal(gateState().probe.busy, false)
    assert.equal(LIFECYCLE.observe('backend'), null)
    for (const v of [backendProcesses(), backendPort()]) {
      assert.ok(Array.isArray(v) && v.length === 0)
    }
  }
  quiet()
  const first = paths.map(stat)
  const rows = paths.map((p, i) => {
    const m = stat(p)
    assert.deepEqual(m, first[i])
    assert.ok(m || i % 4 !== 0)
    if (m) {
      assert.equal(m.link, false)
      assert.equal(m.file, true)
      assert.equal(m.nlink, '1')
      if (i % 4 === 0) {
        assert.ok(Number(m.size) > 0)
        assert.equal(m.dev, databaseMount.dev)
        assert.equal(m.ino, databaseMount.ino)
      }
    }
    const content = m ? createDigest(p) : null
    assert.ok(!m || hex(content))
    return { path: p, meta: m, content: content }
  })
  const last = paths.map(stat)
  assert.deepEqual(last, first)
  quiet()
  const digest = createHash('sha256')
    .update(JSON.stringify(rows)).digest('hex')
  return { dev: databaseMount.dev, ino: databaseMount.ino,
    digest: digest }
}
