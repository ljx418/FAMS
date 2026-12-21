// Restricted to the trade-ledger plugin of the reviewed rollback tree.
// Like the original R review guard, never let legacy input choose a user.
import assert from 'node:assert/strict'
import { pin } from '../integration/plan.mjs'

export const route='backend/dist/routes/tradeLedger.js'
export const preimage = Object.freeze({
  sha256:'b75d6e1f208abe40a5065b658563468f822636d93a225a1cdbcc0f69b84dc398',bytes:6410,
})

// Inlined into the installed module. Keep this function free of imports
// and side effects other than the response; it must not create a grant.
export async function ledgerScope(request,reply) {
  reply.header('Cache-Control','no-store')
  const deny=()=>reply.code(403).send({code:'ACCOUNT_MISMATCH'})
  const h=request.headers
  if(!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(request.raw.socket.remoteAddress)
    || ['authorization','forwarded','x-forwarded-for','x-user-id','x-account-id','x-principal-id',
        'x-fams-scopes','x-fams-role','x-fams-channel'].some(key=>h[key]!==undefined)
    || h['sec-fetch-site']==='cross-site'
    || (h['x-fams-user-id']!==undefined && h['x-fams-user-id']!=='default')
    || (h.origin!==undefined && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(h.origin))) return deny()
  for(const fields of [request.query,request.body]) {
    if(fields==null) continue
    if(typeof fields!=='object' || Array.isArray(fields)
      || (fields.userId!==undefined && fields.userId!=='default')
      || ['principalId','accountId','scopes','accountIds','accountSource','accountGroup','channel']
        .some(key=>fields[key]!==undefined)) return deny()
  }
}

export function patchLedger(bytes) {
  assert.deepEqual(pin(bytes),preimage,'unexpected rollback route or already patched')
  const tag='export async function tradeLedgerRoutes(app) {'
  const parts=bytes.toString('utf8').split(tag)
  assert.equal(parts.length,2)
  return Buffer.from(parts.join(tag+"\n    app.addHook('preValidation', "+ledgerScope.toString().replace(/\r\n/g,'\n')+");"))
}
