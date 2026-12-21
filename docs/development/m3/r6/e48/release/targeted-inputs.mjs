// Recover the exact narrow regression inputs without re-staging any earlier batch.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { patchTest, TEST_BEFORE, TEST_AFTER } from '../regression/position/analysis-conflict.mjs'
import { fuseBoundPositionTest } from '../regression/position/r6boundPosition.mjs'
import { addConditionalProjection } from '../regression/position/r6conditionalProjection.mjs'

const local = (name, digest) => read(fileURLToPath(new URL('../regression/' + name, import.meta.url)), digest).toString()

// Read only the named small fixtures; no path in the tarball is extracted to disk.
function archivedTest(bundle) {
  assert(bundle && isAbsolute(bundle), 'Expected the absolute D47 bundle root')
  const input = read(bundle + '/payload/C.tar.xz', 'abb45c98c1eb21f98f0fc28c2a6bfa0e0374b94de9af67a5db113d1b46848457')
  return (name, digest) => {
    const bytes = execFileSync('/usr/bin/tar', ['-xJOf', '-', '--', 'C/backend/tests/' + name], {
      input, cwd: '/', env: { PATH: '/usr/bin:/bin', LANG: 'C' }, timeout: 10000, maxBuffer: 64 * 1024,
    })
    assert.equal(sha(bytes), digest, name)
    return bytes.toString()
  }
}

function researchFiles(test, id) {
  const [name, digest] = id === '073'
    ? ['r6researchBuild.test.ts', '8a29caa263396a6736af55e7cda42b3be5486c25b79257d34ba56b6d673e64e2']
    : ['r6researchCompatibility.test.ts', '1bd53c6c74871c3da4acfdbe5178e128bf89eb8560b68f4c3e13603f3e5823e6']
  return {
    [name]: test(name, digest),
    'r6researchSuite.ts': local('research/r6researchSuite.ts', 'f9ab7b335b7d0bf99731a7c0caa66a017cb66c4c2166df8a02de9b30b1520b92'),
  }
}

export function historyInputs(bundle, id) {
  assert(id === '073' || id === '074', 'Expected history row 073 or 074')
  return researchFiles(archivedTest(bundle), id)
}

export function targetedInputsFromBundle(bundle) {
  return prepare(archivedTest(bundle))
}

export function targetedInputs(restored) {
  assert(restored && isAbsolute(restored), 'Expected the absolute offline candidate root')
  const tests = restored + '/C/backend/tests/'
  return prepare((name, digest) => read(tests + name, digest).toString())
}

function prepare(test) {
  const base = local('position/r6normalPosition.test.ts', '3e6036798d010b4f2d97b9faedaf661c6b168642c25b4b5bd72bda39a1ec5fc2')
  const fixture = test('r4positionFixture.ts', '49d632439fb35b46b77328af41ad8bab7233991a7323ba0c3006a129baadf9b4')
  const bound = fuseBoundPositionTest(base, fixture)
  assert.equal(sha(bound), 'c4f7a0169204e14d9d10644761ae416369e717e42549c54bfc19018831197d1d')
  const conditional = addConditionalProjection(bound)
  const review = patchTest(local('position/r6alipayAnalysis.test.ts', TEST_BEFORE))
  assert.equal(sha(conditional), '584c87d120e88caae38e04c82522c26436c0f24cd7764b7fe22b734922a6a9e2')
  assert.equal(sha(review), TEST_AFTER)
  return {
    'r6boundPosition.test.ts': conditional,
    'r4positionFixture.ts': fixture,
    'r6positionProofSources.ts': test('r6positionProofSources.ts', 'c7a51511825872d35654fcccf94675f4c812188f90e145fff6a890b9f891944d'),
    ...researchFiles(test, '073'),
    'r6positionDb.ts': test('r6positionDb.ts', '91cec3d712e79fdf7155a137f590006fd8fac7ebf62f1f9cb3fa72a4aa0452aa'),
    'r4volFixture.ts': test('r4volFixture.ts', '62531eebb328f0a5ea7bad330e7983c4c58ee289f4328c310636bbb3ee4afc52'),
    'r6joinedVol.test.ts': local('volatile/r6joinedVol.test.ts', 'b13b8f8cd975e9a0fb29df7fea9b2c792c450be3fd90cd55967334c99e8dfb89'),
    'r6alipayAnalysis.test.ts': review,
  }
}
