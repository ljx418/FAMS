import assert from 'node:assert/strict'
import test from 'node:test'
import {LAYERS} from '../../retirement/transaction/bundle/tools/d47f-contract.mjs'
import {retain,verifyRollbackInput} from './prestage.mjs'

test('only the complete check13 layer can feed the rollback inventory', () => {
  const valid = {digest:LAYERS.rInput,files:LAYERS.rInputFiles,bytes:LAYERS.rInputBytes,links:0}
  verifyRollbackInput(valid)
  const rejected = [
    {digest:LAYERS.forbiddenRollback,files:LAYERS.forbiddenRollbackFiles,bytes:LAYERS.forbiddenRollbackBytes},
    {digest:LAYERS.forbiddenRollback}, {files:valid.files-1}, {bytes:valid.bytes+1}, {links:1}
  ]
  for (const patch of rejected) assert.throws(()=>verifyRollbackInput({...valid,...patch}), /check13/)
})

const asset = 'frontend/dist/assets/module-01.js'
const html = 'frontend/dist/index.html'
test('old assets survive without mutating the target or replacing its entry point', () => {
  const old = new Map([[asset,'old asset'],[html,'old page']])
  const target = new Map([[html,'new page']])
  assert.deepEqual([...retain(old,target,[asset])], [[html,'new page'],[asset,'old asset']])
  assert.deepEqual([...target], [[html,'new page']])
  assert.throws(()=>retain(old,target,[html]), /invalid retained/)
})

test('retention rejects traversal, missing, repeated and colliding assets', () => {
  for (const key of ['backend/dist/module.js', html, 'frontend/dist/assets/../index.html',
    'frontend/dist/assets/..\\index.html', 'frontend/dist/assets/.', 'frontend/dist/assets/']) {
    assert.throws(()=>retain(new Map([[key,1]]),new Map(),[key]), /invalid retained/)
  }
  const old = new Map([[asset,'old']])
  assert.throws(()=>retain(new Map(),new Map(),[asset]), /missing retained/)
  assert.throws(()=>retain(old,new Map(),[asset,asset]), /invalid retained/)
  assert.throws(()=>retain(old,new Map([[asset,'new']]),[asset]), /invalid retained/)
})
