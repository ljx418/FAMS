// Runs inside a new G6 synthetic database, after unchanged-read assertions.
async function checkInvalidation(app: ReturnType<typeof Fastify>, trace: [string,number][],
  version: () => unknown, onProbe: (op: () => void) => void) {
  const read = async (path: string, expected: number, probes: number, method: 'GET' | 'HEAD' | 'POST' = 'GET') => {
    trace.length = 0
    const result = await app.inject({ method, url: path })
    assert.equal(result.statusCode, expected, method + ' ' + path)
    assert.equal(trace.filter(x => x[0] === 'Operation.findFirst').length, probes)
    if (expected === 503) assert.equal(result.json().code, 'WRITER_OR_SCHEMA_UNAVAILABLE')
    if (expected !== 200) assert(!trace.some(x => x[0] === 'queryRaw'))
  }
  const list = endpoint + select
  await read(list, 200, 0, 'HEAD')
  await read(list + '&limit=20', 200, 0)
  await read(list + '&limit=50', 200, 0)
  for (const method of ['GET', 'POST'] as const) {
    await read('/test-sentinel', 204, 1, method)
    await read('/test-sentinel', 204, 1, method)
  }
  const external = new DatabaseSync(db)
  const change = (sql: string) => {
    const before = version()
    external.exec(sql)
    assert.notEqual(version(), before)
  }
  try {
    change('CREATE TABLE HistoryVersionTest (i INTEGER NOT NULL)')
    await read(list, 200, 1)
    await read(list, 200, 0)
    change('INSERT INTO HistoryVersionTest VALUES (1)')
    onProbe(() => change('DROP TABLE HistoryVersionTest'))
    await read(list, 200, 1)
    await read(list, 200, 1) // Commit during the probe prevented re-use.
    await read(list, 200, 0)
    change('ALTER TABLE Operation RENAME COLUMN leaseToken TO missingLeaseToken')
    await read(list, 503, 1)
    await read(list, 503, 1)
    change('ALTER TABLE Operation RENAME COLUMN missingLeaseToken TO leaseToken')
    await read(list, 200, 1)
    await read(list, 200, 0)
  } finally { external.close() }
}
