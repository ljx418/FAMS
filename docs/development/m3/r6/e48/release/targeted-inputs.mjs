// Recover the exact narrow regression inputs without re-staging any earlier batch.
import assert from 'node:assert/strict'
import { isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { patchTest, TEST_BEFORE, TEST_AFTER } from '../regression/position/analysis-conflict.mjs'
import { fuseBoundPositionTest } from '../regression/position/r6boundPosition.mjs'
import { addConditionalProjection } from '../regression/position/r6conditionalProjection.mjs'

const local = (name, digest) => read(fileURLToPath(new URL('../regression/' + name, import.meta.url)), digest).toString()

export function targetedInputs(restored) {
  assert(restored && isAbsolute(restored), 'Expected the absolute offline candidate root')
  const tests = restored + '/C/backend/tests/'
  const base = local('position/r6normalPosition.test.ts', '3e6036798d010b4f2d97b9faedaf661c6b168642c25b4b5bd72bda39a1ec5fc2')
  const fixture = read(tests + 'r4positionFixture.ts', '49d632439fb35b46b77328af41ad8bab7233991a7323ba0c3006a129baadf9b4').toString()
  const bound = fuseBoundPositionTest(base, fixture)
  assert.equal(sha(bound), 'c4f7a0169204e14d9d10644761ae416369e717e42549c54bfc19018831197d1d')
  const conditional = addConditionalProjection(bound)
  const review = patchTest(local('position/r6alipayAnalysis.test.ts', TEST_BEFORE))
  assert.equal(sha(conditional), '584c87d120e88caae38e04c82522c26436c0f24cd7764b7fe22b734922a6a9e2')
  assert.equal(sha(review), TEST_AFTER)
  return {
    'r6boundPosition.test.ts': conditional,
    'r4positionFixture.ts': fixture,
    'r6positionProofSources.ts': read(tests + 'r6positionProofSources.ts', 'c7a51511825872d35654fcccf94675f4c812188f90e145fff6a890b9f891944d').toString(),
    'r6researchBuild.test.ts': read(tests + 'r6researchBuild.test.ts', '8a29caa263396a6736af55e7cda42b3be5486c25b79257d34ba56b6d673e64e2').toString(),
    'r6researchSuite.ts': local('research/r6researchSuite.ts', 'f9ab7b335b7d0bf99731a7c0caa66a017cb66c4c2166df8a02de9b30b1520b92'),
    'r6positionDb.ts': read(tests + 'r6positionDb.ts', '91cec3d712e79fdf7155a137f590006fd8fac7ebf62f1f9cb3fa72a4aa0452aa').toString(),
    'r4volFixture.ts': read(tests + 'r4volFixture.ts', '62531eebb328f0a5ea7bad330e7983c4c58ee289f4328c310636bbb3ee4afc52').toString(),
    'r6joinedVol.test.ts': local('volatile/r6joinedVol.test.ts', 'b13b8f8cd975e9a0fb29df7fea9b2c792c450be3fd90cd55967334c99e8dfb89'),
    'r6alipayAnalysis.test.ts': review,
  }
}
