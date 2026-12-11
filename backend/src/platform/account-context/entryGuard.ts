import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import type { PlatformPrincipal } from '../../services/investment-workflow/twoStrategyApplicationService.js'
import {operationRefused} from './operationDiagnostics.js'

export type PlatformEntryPolicy={trustedOrigins:readonly string[];sessionCookieName:string|null;
  resolveSession?:(token:string)=>PlatformPrincipal|undefined;
  startLocalSession?:(request:FastifyRequest,reply:FastifyReply)=>boolean;
  logoutSession?:(request:FastifyRequest,reply:FastifyReply)=>void}

export function createPlatformBrowserSessions(options:{cookieName:string;trustedOrigins:readonly string[];
  users:ReadonlyMap<string,PlatformPrincipal>;localGrant?:PlatformPrincipal;clock:()=>Date}){
  if(!/^[A-Za-z0-9_]+$/.test(options.cookieName))throw Error('INVALID_SESSION_COOKIE')
  const localBinding=Symbol('configured-local-account')
  const sessions=new Map<string,{binding:string|typeof localBinding;expiresAt:number}>()
  const lifetimeSeconds=1800
  const cookieToken=(request:FastifyRequest)=>request.headers.cookie?.split(';').map(part=>part.trim())
    .find(part=>part.startsWith(`${options.cookieName}=`))?.slice(options.cookieName.length+1)??''
  const cookie=(value:string,seconds:number,secure:boolean)=>`${options.cookieName}=${value}; Path=/api/v1/platform-workflow; HttpOnly; SameSite=Strict; Max-Age=${seconds}${secure?'; Secure':''}`
  const issue=(binding:string|typeof localBinding,request:FastifyRequest,reply:FastifyReply)=>{
    const origin=request.headers.origin
    if(typeof origin!=='string'||!options.trustedOrigins.includes(origin)){
      operationRefused(request,'ORIGIN_REFUSED')
      reply.code(403).send({code:'ORIGIN_REFUSED'});return false
    }
    const now=options.clock().getTime()
    for(const [token,value] of sessions)if(value.expiresAt<=now||value.binding===binding)sessions.delete(token)
    if(sessions.size>=128){operationRefused(request,'PLATFORM_SESSION_CAPACITY');reply.code(503).send({code:'PLATFORM_SESSION_CAPACITY'});return false}
    const token=randomBytes(32).toString('base64url')
    sessions.set(token,{binding,expiresAt:now+lifetimeSeconds*1000})
    reply.header('Cache-Control','no-store').header('Set-Cookie',cookie(token,lifetimeSeconds,origin.startsWith('https://')))
    return true
  }
  return {
    // This callback is called only after the original account password was verified.
    issueForVerifiedUser(userId:string,request:FastifyRequest,reply:FastifyReply){
      if(!options.users.has(userId))return false
      return issue(userId,request,reply)
    },
    startLocalSession(request:FastifyRequest,reply:FastifyReply){
      const address=request.raw.socket.remoteAddress
      if(!options.localGrant||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(address??'')
        ||request.headers['x-fams-local-session']!=='1'){
        operationRefused(request,'LOCAL_SESSION_REFUSED')
        reply.code(403).send({code:'LOCAL_SESSION_REFUSED'});return false
      }
      return issue(localBinding,request,reply)
    },
    resolveSession(token:string){
      const session=sessions.get(token)
      if(!session)return undefined
      if(session.expiresAt<=options.clock().getTime()){sessions.delete(token);return undefined}
      return session.binding===localBinding?options.localGrant:options.users.get(session.binding as string)
    },
    logoutSession(request:FastifyRequest,reply:FastifyReply){
      sessions.delete(cookieToken(request))
      reply.header('Cache-Control','no-store').header('Set-Cookie',cookie('',0,String(request.headers.origin??'').startsWith('https://')))
    },
    close(){sessions.clear()},
  }
}
export function installPlatformEntryGuard(app: FastifyInstance, grants: ReadonlyMap<string, PlatformPrincipal>,policy?:PlatformEntryPolicy) {
  for(const origin of policy?.trustedOrigins??[])if(new URL(origin).origin!==origin)throw Error('INVALID_TRUSTED_ORIGIN')
  if(policy?.sessionCookieName&&!/^[A-Za-z0-9_]+$/.test(policy.sessionCookieName))throw Error('INVALID_SESSION_COOKIE')
  const principals = new WeakMap<FastifyRequest, PlatformPrincipal>()
  app.addHook('onRequest', async (request, reply) => {
    const path = request.url.split('?')[0]
    if (!path.startsWith('/api/') && path !== '/mcp') return
    reply.header('Cache-Control','no-store')
    const address = app.server.address()
    const expected = address && typeof address === 'object' ? `http://127.0.0.1:${address.port}` : null
    const origins=policy?.trustedOrigins??(expected?[expected]:[])
    const validOrigin=typeof request.headers.origin==='string'&&origins.includes(request.headers.origin)
    if (request.headers.origin && !validOrigin){operationRefused(request,'ORIGIN_REFUSED');return reply.code(403).send({ code: 'ORIGIN_REFUSED' })}
    if(request.method==='POST'&&path==='/api/v1/platform-workflow/v2/session/local'&&policy?.startLocalSession){
      if(!validOrigin){operationRefused(request,'ORIGIN_REQUIRED');return reply.code(403).send({code:'ORIGIN_REQUIRED'})}
      return
    }
    const bearer = request.headers.authorization?.match(/^Bearer ([^\s]+)$/)?.[1]
    const cookieName=policy?policy.sessionCookieName:'fams_candidate'
    const cookie = cookieName?request.headers.cookie?.split(';').map(item => item.trim()).find(item => item.startsWith(`${cookieName}=`))?.slice(cookieName.length+1):undefined
    if (!bearer && request.method !== 'GET' && !validOrigin){operationRefused(request,'ORIGIN_REQUIRED');return reply.code(403).send({ code: 'ORIGIN_REQUIRED' })}
    const token = bearer ?? cookie ?? ''
    let principal: PlatformPrincipal | undefined = !bearer&&policy?.resolveSession?policy.resolveSession(token):undefined
    if(bearer||!policy?.resolveSession)for (const [secret, grant] of grants) {
      if (Buffer.byteLength(secret) === Buffer.byteLength(token) && timingSafeEqual(Buffer.from(secret), Buffer.from(token))) principal = grant
    }
    if (!principal){operationRefused(request,'MCP_BEARER_TOKEN_INVALID');return reply.code(401).send({ code: 'MCP_BEARER_TOKEN_INVALID' })}
    principals.set(request, principal)
    if (!(request.routeOptions.config as { platformAction?: string }).platformAction) {
      operationRefused(request,'ACCOUNT_CONTEXT_ROUTE_REQUIRED')
      return reply.code(409).send({ code: 'ACCOUNT_CONTEXT_ROUTE_REQUIRED' })
    }
  })
  return (request: FastifyRequest) => {
    const principal = principals.get(request)
    if (!principal) throw Error('AUTHENTICATION_REQUIRED')
    return principal
  }
}
