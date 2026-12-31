// Prepare the already verified E48 tests in memory, not the shipping supplement.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { stripTypeScriptTypes } from 'node:module'
import { preCutoverProbe } from './bplus-handoff.mjs'

const digest = b => createHash('sha256').update(b).digest('hex')

// Only the dated test inputs change. The B+ code and assertions are checked
// before this step; no clock substitution in the running maintenance services.
export function historicalInputs(source, part) {
  const count = { r4volFixture:4, joined359:9 }[part]
  assert(count && source.split('2030-06-').length === count + 1)
  return source.replaceAll('2030-06-','2024-06-')
}

export function supportTests({ stop, evidence, wire }) {
  assert.equal(digest(stop),'7dddc31379e6f0a85aa5e778ef2b53bb4127ccb4a8dde0a6d250e5cfc7e714de')
  assert.equal(digest(evidence),'932f5bc8ea835d575b3a113683656eb24f7bd794b63f6639ac23a67fe368261a')
  assert.equal(digest(wire),'e96731c6fe8bf604cae738f915a28cb00bf5698fe594ab25fe9b278d70fbe322')
  const lines = evidence.toString().split('\n')
  const take = (a,b) => lines.slice(a-1,b).join('\n') + '\n'
  const db = "const db='/work/C/app/backend/prisma/dev.db'\n"
  // Keep the original idempotency, conflict, lost wire and overlap assertions.
  // Exclude the old server bootstrap, seeding, and round orchestrator.
  // The frozen helper serialized five GiB of SQLite rows into one string.
  // Keep its exact table set and both request checks, using bounded witnesses.
  const names=Array.from(take(56,58).matchAll(/'(\w+)'/g),m=>m[1])
  assert.equal(new Set(names).size,13)
  const guards=take(151,172)
  assert.equal(guards.split('effects()').length,5)
  const api = take(1,6)+db+take(9,9)+take(43,54)+take(82,96)+take(118,126)+
    'export const protectedTables=Object.freeze('+JSON.stringify(names)+')\n'+
    guards.replaceAll('const before = effects()', "const before = await live.effects('before')")
      .replaceAll('assert.equal(effects(),before', "assert.equal(await live.effects('after'),before")
  assert(!api.includes('effects()'))
  const traffic = text => wire.slice(0,wire.indexOf('import { db }')) + db +
    'const elapsed=at=>performance.now()-at\n' +
    wire.slice(wire.indexOf('const padding ='),wire.indexOf('export async function pad(')) +
    text.slice(text.indexOf('export async function drain('))
      .replace("path+'buy?", "path+'history-bplus-saved?")
      .replace("record.id,'buy'", "record.id,'history-bplus-saved'")
      .replace("record.operationId,'op-buy'", "record.operationId,'op-history-bplus-saved'")
  const n=traffic(preCutoverProbe(wire)), c=traffic(wire)
  for (const source of [n,c]) assert(!source.includes('op-buy') && !source.includes("path+'buy?"))
  return new Map([
    ['stopConfirmation.mjs',stop],
    ['evidence.mjs',stripTypeScriptTypes(api)],
    ['wire.mjs',stripTypeScriptTypes(c)],
    ['wire-n.mjs',stripTypeScriptTypes(n)],
  ])
}
