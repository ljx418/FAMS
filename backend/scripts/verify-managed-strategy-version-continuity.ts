import assert from 'node:assert/strict'
import { nextManagedStrategyConfigVersion } from '../src/services/strategy/managedStrategyConfigService.js'

assert.equal(nextManagedStrategyConfigVersion(0, 0), 1)
assert.equal(nextManagedStrategyConfigVersion(2, 5), 6)
assert.equal(nextManagedStrategyConfigVersion(6, 5), 7)
assert.equal(nextManagedStrategyConfigVersion(Number.NaN, 5), 6)
assert.equal(nextManagedStrategyConfigVersion(4, -1), 5)

console.log(JSON.stringify({
  status: 'PASS',
  checks: {
    initialVersionStartsAtOne: true,
    recoveryFloorSkipsLostAndCollidingVersions: true,
    liveMaximumAdvancesNormally: true,
  },
}, null, 2))
