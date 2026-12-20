// Offline comparison for plan.mjs. The caller supplies an independently pinned
// synthetic snapshot and visible table cells, never a credential or page HTML.
import { isDeepStrictEqual } from 'node:util'

const channels = ['alipay', 'tonghuashun']
const nonempty = value => typeof value === 'string' && value.length > 0 && value === value.trim()
const quantity = value => typeof value === 'string' && /^(?:0|[1-9][0-9]*)(?:\.[0-9]{0,7}[1-9])?(?![\s\S])/.test(value)
const byId = (a,b) => a.holdingId < b.holdingId ? -1 : a.holdingId > b.holdingId ? 1 : 0

function inventory(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return null
  const holdings = []
  const ids = new Set()
  for (const r of rows) {
    if (!r || !nonempty(r.holdingId) || ids.has(r.holdingId) || !nonempty(r.symbol) || !quantity(r.quantity)) return null
    ids.add(r.holdingId)
    holdings.push({ holdingId:r.holdingId, symbol:r.symbol, quantity:r.quantity })
  }
  return holdings.sort(byId)
}

// Keep the evidence separate from the timing score: no session creation, no
// access to the network, and no claim of snapshot provenance or permission.
export function positionChecks(expected, capabilities, result, visibleRows) {
  const missing = { boundAccount:false, holdingsVisible:false }
  const account = expected?.accountId
  const snapshot = result?.context?.snapshot
  if (!channels.includes(account) || expected?.principalId !== 'default' ||
    !nonempty(expected.snapshotId) || !nonempty(expected.asOf) || !Number.isFinite(Date.parse(expected.asOf)) ||
    typeof expected.sourceSetSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(expected.sourceSetSha256) ||
    capabilities?.schemaVersion !== 'fams.platform-capabilities.v2' ||
    capabilities.principalId !== expected.principalId || capabilities.storageReady !== true ||
    !Array.isArray(capabilities.allowedAccounts) || !capabilities.allowedAccounts.includes(account) ||
    !capabilities.allowedAccounts.every(a => channels.includes(a)) ||
    new Set(capabilities.allowedAccounts).size !== capabilities.allowedAccounts.length ||
    result?.schemaVersion !== 'fams.two-strategy.result.v2' || result.status !== 'succeeded' ||
    result.principalId !== expected.principalId || result.accountId !== account ||
    result.snapshotId !== expected.snapshotId || result.dataAsOf !== expected.asOf ||
    snapshot?.schemaVersion !== 'fams.account-snapshot.v1' ||
    snapshot.principalId !== expected.principalId || snapshot.accountId !== account ||
    snapshot.accountGroup !== account || snapshot.snapshotId !== expected.snapshotId ||
    snapshot.asOf !== expected.asOf || snapshot.sourceSetSha256 !== expected.sourceSetSha256) return missing
  const holdings = inventory(expected.holdings)
  if (!holdings || !isDeepStrictEqual(holdings, inventory(snapshot.holdings))) return missing
  const visible = holdings.filter(h => h.quantity !== '0').map(h => JSON.stringify([h.symbol, h.quantity]))
  if (!visible.length) return missing
  // The actual cells contain symbol + quantity, not the internal holding ID.
  // A multiset comparison keeps duplicates instead of silently coalescing them.
  const matches = Array.isArray(visibleRows) && visibleRows.length === visible.length &&
    visibleRows.every(r => nonempty(r?.symbol) && quantity(r?.quantity)) &&
    isDeepStrictEqual(visible.sort(), visibleRows.map(r => JSON.stringify([r?.symbol, r?.quantity])).sort())
  return { boundAccount:true, holdingsVisible:matches }
}
