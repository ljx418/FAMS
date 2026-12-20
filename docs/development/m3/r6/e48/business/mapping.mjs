// Isolated attachment differential. A fact source can prove only the user mapping.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'

const sha = b => createHash('sha256').update(b).digest('hex')
const pins = {
  "e48-layer-cli.mjs": "0f6a03625acc366f70f9505f1962ed5e98ed8a8378c368830aa30171eaf4cfd7",
  "e48-layer.mjs": "ae16d38a3075a5ba3168986907a1c2aa51e487e950795ecb6a9983f43874d2d7",
  "e48-control-predicates-v3.mjs": "435c7b5a222b1465d91459f7ba8d9bd0c84fbedd20c290f379b6c533a452e19c",
  "e48-g5.mjs": "bd0886dd9c368e0c3cfe670706198a51f01304be7fc2cbbdbee2063e96a98c7b",
  "e48-cgroup-probe.mjs": "01e604902a6cdb32bf32562e0912b0f03d6d48357ba003376e086a44ef4839b7",
  "e48-closure-check.sh": "b21a955a2c0fb17977bfec96bbbc46d74c5b33ea6259da72be01c37b0e742d4a",
  "e48-control-predicates-v2.mjs": "27fed6bff9e407b6706428195c9bc509be45b1d0937f7598053a630793831a23",
  "plan-a-attached-g6.mjs": "e9d02a1276fe06fa3a6fda1a5c6b680cfe938afcde982a0cb1ae6ae440967f75",
  "plan-a-predicates.mjs": "0f1780063d02ea46585a7f26ce1aff774aa2ca30350922533d0ee552ab47924d",
  "storage-observer.mjs": "d314f3e5fdc736ff3cdc850974bc8a7d402a14a84f8e18e685d8c9436a10f6b4",
  "observed-h2.mjs": "4cc3c18895075871526cd548a5d0c0d55717b8c55a1c34214956db974bee026e"
}

// Inserted into the guarded driver after it writes its observation and before the RO mount.
function writeMapping(dir, pin) {
  assert.equal(process.cwd(), '/work/C/backend')
  assert.equal(dir, '/work/C/plan-a-bound-both/observed')
  assert.equal(fs.statfsSync(dir).type, 0x01021994)
  assert.equal(pin.root, dir + '/observation')
  assert.equal(pin.declarationPath, dir + '/usage.json')
  const read = (file, digest) => {
    const bytes = fs.readFileSync(file)
    assert.equal(sha(bytes), digest)
    return JSON.parse(bytes)
  }
  const obs = read(pin.declarationPath, pin.declarationSha256)
  assert.equal(obs.userEvidenceRef, 'synthetic-test-only')
  assert.deepEqual(obs.allowedActions, ['observe_account'])
  const manifestSha = obs.inputFiles.find(x => x.path === 'manifest.json').sha256
  const manifest = read(pin.root + '/manifest.json', manifestSha)
  const { current } = read(pin.root + '/alipay.json', manifest.files['alipay.json'].sha256)
  const { principalId, sourceAccountId: accountId, latestConfirmedCapture: capture } = current
  assert.equal(principalId, obs.consumerPrincipal)
  assert.equal(principalId, 'default')
  assert.equal(accountId, 'alipay')
  assert.equal(current.accountGroup, accountId)
  assert.equal(capture.status, 'confirmed')
  assert.equal(capture.userId, principalId)
  assert.equal(capture.id, 'cap-alipay')
  assert(obs.allowedAccountIds.includes(accountId))
  const effectiveFrom = new Date(capture.createdAt).toISOString()
  assert(Date.parse(obs.issuedAt) <= capture.createdAt && capture.createdAt <= Date.now())
  const validUntil = new Date(Math.min(Date.parse(obs.validUntil), capture.createdAt + 900000)).toISOString()
  assert(Date.parse(validUntil) > Date.now())
  const root = dir + '/facts'
  fs.mkdirSync(root, { mode: 0o700 })
  function write(filename, value) {
    const bytes = Buffer.from(JSON.stringify(value))
    fs.writeFileSync(filename, bytes, { mode: 0o600, flag: 'wx' })
    return { bytes: bytes.length, sha256: sha(bytes) }
  }
  const mapping = {
    schemaVersion: 'fams.sb-legacy-advice-binding.v1', bindingId: 'synthetic-observed', version: 1,
    principalId, accountId, legacyUserId: capture.userId, accountGroup: current.accountGroup,
    currency: 'CNY', positionScope: 'alipay', sourceRef: 'screenshot-capture:' + capture.id,
    sourceSha256: manifestSha, effectiveFrom, validUntil,
  }
  const binding = write(root + '/binding.json', {
    schemaVersion: 'fams.sb-account-fact-source.v1', principalId, accountId, target: null,
    effectiveFrom, effectiveUntil: validUntil, legacyAdviceBinding: mapping,
    instruments: [], executionRefs: [], rolePolicyRefs: [],
  })
  const declarationPath = dir + '/binding-use.json'
  const approval = write(declarationPath, {
    schemaVersion: 'fams.sb-source-use.v1', stageId: 'S-B', consumerPrincipal: principalId,
    userEvidenceRef: obs.userEvidenceRef, allowedAccountIds: [accountId], allowedActions: ['record_facts'],
    issuedAt: effectiveFrom, validUntil, inputFiles: [{ path: 'binding.json', role: 'planning_input', ...binding }],
  })
  return { root, declarationPath, declarationBytes: approval.bytes, declarationSha256: approval.sha256,
    expectedPrincipalId: principalId, expectedAccountIds: [accountId], requiredUse: 'record_facts' }
}

const [, , work, batch, mode = 'mapping'] = process.argv
assert(['mapping', 'storage'].includes(mode))
assert.match(batch, /^mapping-\d{2}$/)
assert.equal(fs.realpathSync(work), work)
const root = work + '/e48/plan-a-integration'
assert.equal(fs.realpathSync(root), root)
const input = {}
for (const [name, expected] of Object.entries(pins)) {
  const file = work + '/e48/plan-a-host-codex/tools/' + name
  assert.equal(fs.realpathSync(file), file)
  input[name] = fs.readFileSync(file)
  assert.equal(sha(input[name]), expected)
}
let code = input['plan-a-attached-g6.mjs'].toString()
delete input['plan-a-attached-g6.mjs']
function change(before, after) {
  assert.equal(code.split(before).length, 2, before)
  code = code.replace(before, () => after)
}
change('function buildObservationSource(', writeMapping.toString() + '\nfunction buildObservationSource(')
change('      observation: pin,', `      observation: pin,
      ...(cell.id === 'bound-both' ? { facts: [writeMapping(dir + '/observed', pin)] } : {}),`)
change("    log({ phase: 'cell-config'", `    const fact = settings.facts?.[0]
    let evidence = null
    if (fact) {
      assert(mounts.observation.split(',').includes('ro'))
      const { loadNormalSources } = await import('/work/C/backend/dist/platform/account-context/normalSources.js')
      const sources = loadNormalSources({ observation: pin, facts: [fact] }, new Date())
      const rows = sources.planning.factSources
      assert.equal(rows.length, 1)
      const binding = rows[0].legacyAdviceBinding
      const entry = [...sources.observations.values()].find(x => x.value.accountId === binding.accountId)
      assert.equal(entry.value.sourceSetSha256, binding.sourceSha256)
      assert.equal(entry.value.principalId, binding.principalId)
      assert.equal(rows[0].target, null)
      assert.equal(rows[0].instruments.length + rows[0].rolePolicyRefs.length + rows[0].executionRefs.length, 0)
      evidence = { scope: fact.requiredUse, grants: 0, source: binding.sourceSha256,
        declaration: fact.declarationSha256, account: binding.accountId, sourceRef: binding.sourceRef }
    }
    log({ phase: 'cell-config'`)
change('const result = cellResult = { id: cell.id,', 'const result = cellResult = { evidence, id: cell.id,')
change("phase: 'e48-plan-a-attached'", "phase: 'e48-q8-observed-mapping'")
if (mode === 'storage') {
  // Use the application's own storage initializer, never a fabricated plan row.
  const stop = "  await prisma.$disconnect()\n  log({ phase: 'platform-storage'"
  change(stop, `  const { portfolioAllocationPlanService: plans } =
    await import('/work/C/backend/dist/services/allocation/portfolioAllocationPlanService.js')
  const { prisma: installed } = await import('/work/C/backend/dist/db/prisma.js')
  const planState = { missing: false, initialized: false, empty: false }
  const read = () => installed.$transaction(tx => plans.getActiveRowUsing(tx, 'default'))
  try {
    await assert.rejects(read, error => error.code === 'P2010' &&
      /no such table: (?:main\\.)?PortfolioAllocationPlanVersion\\b/.test(error.message))
    planState.missing = true
    await plans.ensureStorage()
    planState.initialized = true
    assert.equal(await read(), null)
    planState.empty = true
  } finally {
    await installed.$disconnect()
  }
` + stop)
  change("phase: 'e48-q8-observed-mapping'", "phase: 'e48-q8-empty-plan-storage', planState")
}
input['attached-mapping.mjs'] = Buffer.from(code)
const dir = root + '/' + batch
fs.mkdirSync(dir, { mode: 0o700 })
for (const [name, bytes] of Object.entries(input))
  fs.writeFileSync(dir + '/' + name, bytes, { flag: 'wx', mode: 0o400 })
console.log(JSON.stringify(Object.fromEntries(Object.entries(input).map(([name, bytes]) => [name, sha(bytes)]))))
