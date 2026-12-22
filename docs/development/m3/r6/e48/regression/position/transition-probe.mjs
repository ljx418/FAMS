// Keep 857 as a sealed HTTP control. Only add reads after the confirmed context.
import assert from 'node:assert/strict'

export function transitionFixture(base, contract) {
  let src = base.toString('utf8')
  const change = (part, replacement) => {
    assert.equal(src.split(part).length, 2, 'session fixture drift')
    src = src.replace(part, () => replacement)
  }
  change("path === '/capabilities' || accounts.some(id => ['/context', '/observations'].some",
    "path === '/capabilities' || path === '/transition-workspaces' || accounts.some(id => ['/context', '/observations', '/transition'].some")
  const readback = '        after[accountId] = fingerprint(read, accountId)'
  change(readback, readback + `
        const [transition, directory] = await Promise.all([
          wire('/transition?accountId=' + accountId, cookie), wire('/transition-workspaces', cookie),
        ])
        assert.equal(transition.statusCode, 200)
        assert.equal(directory.statusCode, 200)
        assert.ok(transitionChecks(factsPayload(accountId).snapshot, read.ctx, transition.json(), directory.json()),
          'confirmed transition vs. account or workspace mismatch')`)
  change('[401,403,401,200,200,200,200,200,200,200,401]',
    '[401,403,401,' + '200,'.repeat(11) + '401]')
  change('...summary, statuses, proxy: true', '...summary, statuses, transitionPairs: accounts.length, proxy: true')
  return Buffer.from(src + '\n' + contract.toString('utf8'))
}
