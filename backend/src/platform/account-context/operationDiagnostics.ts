import {randomUUID} from 'node:crypto'
import type {FastifyInstance,FastifyRequest} from 'fastify'

export type ValidatedOperation={action:string;payloadSha256:string}
type Diagnostic={requestId:string;started:number;code:string|null;validated:ValidatedOperation|null;finished:boolean}
const states=new WeakMap<FastifyRequest,Diagnostic>()
const logRequestIds=new WeakMap<object,string>()
const knownCodes=new Set(['ORIGIN_REFUSED','ORIGIN_REQUIRED','MCP_BEARER_TOKEN_INVALID','ACCOUNT_CONTEXT_ROUTE_REQUIRED',
  'PLATFORM_STORAGE_NOT_READY','MCP_SCOPE_REQUIRED','ACCOUNT_MISMATCH','AUTHENTICATION_REQUIRED','VERSION_CONFLICT',
  'IDEMPOTENCY_CONFLICT','PAYLOAD_HASH_MISMATCH','CONFIRMATION_REQUIRED','VERSION_REQUIRED','ACCOUNT_WRITE_CONFLICT',
  'OPERATION_AUDIT_CURSOR_INVALID','PLATFORM_REQUEST_INVALID','HTTP_REFUSED','LOCAL_SESSION_REFUSED','PLATFORM_SESSION_CAPACITY',
  'LOCAL_SESSION_NOT_CONFIGURED'])
export function operationRefused(request:FastifyRequest,code:string){
  const value=states.get(request)
  if(value)value.code=knownCodes.has(code)?code:'PLATFORM_REQUEST_INVALID'
}
export function validatedOperation(request:FastifyRequest,value:ValidatedOperation){
  const state=states.get(request)
  if(state)state.validated=value
}
export function notifyValidatedOperation(observer:((value:ValidatedOperation)=>void)|undefined,value:ValidatedOperation){
  try{observer?.(value)}catch{}
}
const isPlatformRoute=(route:string|undefined)=>route?.startsWith('/api/v1/platform-workflow/')===true

export function installOperationDiagnostics(app:FastifyInstance){
  const inherited=app.childLoggerFactory
  const platformLogger:typeof inherited=function(logger,bindings,options,raw){
    const requestId=randomUUID();logRequestIds.set(raw,requestId)
    return inherited.call(this,logger,{...bindings,reqId:requestId},options,raw)
  }
  // Bind before default access logging using Fastify's route identity, not the
  // caller's request-target spelling (absolute-form and encoded paths included).
  app.addHook('onRoute',route=>{
    if(isPlatformRoute(route.url))route.childLoggerFactory=platformLogger
  })
  app.addHook('onRequest',async(request,reply)=>{
    if(!isPlatformRoute(request.routeOptions.url))return
    const value={requestId:logRequestIds.get(request.raw)??randomUUID(),started:performance.now(),code:null,validated:null,finished:false}
    states.set(request,value);reply.header('X-FAMS-Request-Id',value.requestId)
  })
  const finish=(request:FastifyRequest,statusCode:number|null,aborted:boolean)=>{
    const value=states.get(request)
    if(!value||value.finished)return
    value.finished=true
    try{request.log.info({event:'platform_operation',requestId:value.requestId,method:request.method,
      route:request.routeOptions.url,statusCode,aborted,durationMs:Math.round(performance.now()-value.started),
      code:value.code??(statusCode!==null&&statusCode>=400?'HTTP_REFUSED':null),
      action:value.validated?.action??null,payloadSha256:value.validated?.payloadSha256??null},'Platform operation completed')
    }catch{}
  }
  app.addHook('onResponse',async(request,reply)=>finish(request,reply.statusCode,false))
  app.addHook('onRequestAbort',async request=>finish(request,null,true))
}

// Preserve Fastify's existing request fields elsewhere, but never put account,
// cursor, arbitrary query values or path IDs into platform default access logs.
export function platformRequestSerializer(req:{method?:string;url?:string;routeOptions?:{url?:string};headers?:Record<string,unknown>;
  hostname?:string;ip?:string;socket?:{remotePort?:number}}){
  return {method:req.method,url:isPlatformRoute(req.routeOptions?.url??req.url?.split('?')[0])?'[platform-workflow]':req.url,
    version:req.headers?.['accept-version'] as string|undefined,hostname:req.hostname,remoteAddress:req.ip,remotePort:req.socket?.remotePort}
}
