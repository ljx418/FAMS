// Structural controls, not captured responses or a browser receipt.
export function control(accountId) {
  const expected = {
    principalId:'default', accountId, snapshotId:'s1', asOf:'2026-12-19T09:00:00Z', sourceSetSha256:'1'.repeat(64),
    holdings:['0','12.01','3','3'].map((quantity,i) => ({ holdingId:'h'+i, symbol:'fixture', quantity })),
  }
  const capabilities = {
    schemaVersion:'fams.platform-capabilities.v2', allowedAccounts:[accountId], principalId:'default', storageReady:true,
  }
  const result = {
    schemaVersion:'fams.two-strategy.result.v2', status:'succeeded', principalId:'default', accountId,
    snapshotId:expected.snapshotId, dataAsOf:expected.asOf,
    context:{ snapshot:{ ...structuredClone(expected), schemaVersion:'fams.account-snapshot.v1', accountGroup:accountId } },
  }
  const cells = expected.holdings.slice(1).map(({symbol, quantity}) => ({symbol,quantity})).reverse()
  return [expected, capabilities, result, cells]
}
