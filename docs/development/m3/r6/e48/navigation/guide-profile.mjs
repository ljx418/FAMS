import { createHash } from 'node:crypto'
import { bindNavigation, origin, pages, valid } from './guard.mjs'

// Boot only the bundled N guide (no readiness call); the real page handles
// navigation after C takes over. No endpoint is admissible during this step.
export function guideProfile(rows, target = 'K11') {
  const scope = bindNavigation({ rows, client:'N',server:'N',page:pages[1],subject:'synthetic:default',target })
  const index = JSON.parse(rows).find(r=>r.path==='frontend/dist/index.html').N
  const describe = req => {
    if (!valid(req)) return null
    if (req.resourceType==='document') return req.url===origin+'/user-guide'?'static':null
    return ['script','stylesheet'].includes(req.resourceType) && scope.allowed(req) ? 'static' : null
  }
  return {
    guide:true,describe,
    staticMatch(req,res) {
      if (describe(req)!=='static') return false
      if (req.resourceType!=='document') return scope.staticMatch(req,res)
      return res.url===req.url && res.status===200 && res.body.length===index.bytes &&
        createHash('sha256').update(res.body).digest('hex')===index.sha256
    }
  }
}
