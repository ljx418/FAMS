import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { idSchema } from '../../platform/account-context/contracts.js'
import { loadNormalSources, observationPinSchema, planningPinSchema, readFixedControl, sourcePinSchema } from '../../platform/account-context/normalSources.js'
import { registerNormalAccountApplication } from '../../platform/account-context/normalRegistration.js'
import { bindPlatformUseCases } from '../../platform/account-context/platformUseCases.js'
import type { TransactionClient } from '../../platform/account-context/repository.js'
import type { PortfolioMcpPrincipal } from '../mcp/portfolioMcpAuthService.js'
import type { PlatformRuntime } from '../../platform/account-context/platformUseCases.js'
import type { PlatformPrincipal } from './twoStrategyApplicationService.js'
import {createPlatformBrowserSessions} from '../../platform/account-context/entryGuard.js'

const grant = z.object({
  principalId: idSchema, accountIds: z.array(idSchema).min(1).max(500),
  scopes: z.array(z.enum(['platform:read', 'platform:write'])).min(1).max(2),
}).strict()
const settingsSchema = z.object({
  schemaVersion: z.literal('fams.sb-normal-startup.v1'),
  mode: z.enum(['observe', 'attached']),
  entryPolicy: z.object({ trustedOrigins: z.array(z.string()).max(16), sessionCookieName: z.string().nullable() }).strict(),
  restGrants: z.array(z.object({ tokenEnv: z.string().regex(/^FAMS_PLATFORM_GRANT_[A-Z0-9_]+$/), grant }).strict()).min(1).max(32),
  mcpGrants: z.array(z.object({ subject: z.string().min(1).max(256), grant }).strict()).max(32),
  browserUsers:z.array(z.object({userId:idSchema,grant}).strict()).max(32).optional(),
  localSessionGrant:grant.optional(),
  observation: observationPinSchema.optional(),
  facts: z.array(sourcePinSchema).max(2).optional(),
  planning: z.array(planningPinSchema).max(2).optional(),
}).strict()

function scope(value: z.infer<typeof grant>): PlatformPrincipal {
  const accountIds = new Set(value.accountIds), scopes = new Set(value.scopes)
  if (accountIds.size !== value.accountIds.length || scopes.size !== value.scopes.length) throw Error('DUPLICATE_PLATFORM_GRANT')
  return { principalId: value.principalId, accountIds, scopes }
}

export function configuredAccountInventory(principals:Iterable<PlatformPrincipal>,pins:Iterable<{expectedPrincipalId:string;expectedAccountIds:readonly string[]}>){
  const inventory=new Map<string,Set<string>>()
  const include=(principalId:string,accountId:string)=>{
    const accounts=inventory.get(principalId)??new Set<string>()
    accounts.add(accountId);inventory.set(principalId,accounts)
  }
  for(const principal of principals)for(const accountId of principal.accountIds)include(principal.principalId,accountId)
  // A configured account remains known even when its source is expired or unreadable.
  for(const pin of pins)for(const accountId of pin.expectedAccountIds)include(pin.expectedPrincipalId,accountId)
  return inventory
}

export function bindNormalMcpGrant(runtime: PlatformRuntime, mcpGrants: ReadonlyMap<string, PlatformPrincipal>,
  principal: PortfolioMcpPrincipal) {
  const grant = mcpGrants.get(principal.subject)
  if (!grant || grant.principalId !== principal.userId || !grant.scopes.has('platform:read')
    || !principal.scopes.has('platform:read')) return undefined
  const scopes = new Set([...grant.scopes].filter(item => principal.scopes.has(item as 'platform:read' | 'platform:write')))
  return bindPlatformUseCases(runtime, { ...grant, scopes })
}

export async function composePlatformWorkflow(app: FastifyInstance, database: TransactionClient | undefined,
  env: NodeJS.ProcessEnv = process.env, clock: () => Date = () => new Date()) {
  if (!env.FAMS_PLATFORM_MODE || env.FAMS_PLATFORM_MODE === 'disabled') return null
  try {
    const settings = settingsSchema.parse(readFixedControl(env.FAMS_PLATFORM_CONFIG_PATH ?? '',
      Number(env.FAMS_PLATFORM_CONFIG_BYTES), env.FAMS_PLATFORM_CONFIG_SHA256 ?? ''))
    if (settings.mode !== env.FAMS_PLATFORM_MODE) throw Error('PLATFORM_MODE_MISMATCH')
    const authenticatedGrants = new Map<string, PlatformPrincipal>()
    for (const row of settings.restGrants) {
      const token = env[row.tokenEnv]
      if (!token || !/^[A-Za-z0-9._~-]{16,256}$/.test(token) || authenticatedGrants.has(token)) throw Error('PLATFORM_GRANT_INVALID')
      authenticatedGrants.set(token, scope(row.grant))
    }
    const mcpGrants = new Map<string, PlatformPrincipal>()
    for (const row of settings.mcpGrants) {
      if (mcpGrants.has(row.subject)) throw Error('DUPLICATE_PLATFORM_GRANT')
      mcpGrants.set(row.subject, scope(row.grant))
    }
    const browserUsers=new Map<string,PlatformPrincipal>()
    for(const row of settings.browserUsers??[]){
      if(browserUsers.has(row.userId))throw Error('DUPLICATE_PLATFORM_GRANT')
      browserUsers.set(row.userId,scope(row.grant))
    }
    const localGrant=settings.localSessionGrant?scope(settings.localSessionGrant):undefined
    if((browserUsers.size||localGrant)&&!settings.entryPolicy.sessionCookieName)throw Error('PLATFORM_BROWSER_COOKIE_REQUIRED')
    const sessions=browserUsers.size||localGrant?createPlatformBrowserSessions({cookieName:settings.entryPolicy.sessionCookieName!,
      trustedOrigins:settings.entryPolicy.trustedOrigins,users:browserUsers,localGrant,clock}):null
    // Inventory includes every configured principal/account, not a narrower browser token.
    const knownAccounts=configuredAccountInventory(
      [...authenticatedGrants.values(),...mcpGrants.values(),...browserUsers.values(),...(localGrant?[localGrant]:[])],
      [...(settings.observation?[settings.observation]:[]),...(settings.facts??[]),...(settings.planning??[]).map(row=>row.source)])
    const runtime = await registerNormalAccountApplication(app, {
      mode: settings.mode, entryPolicy:{...settings.entryPolicy,...(sessions?{resolveSession:sessions.resolveSession,logoutSession:sessions.logoutSession,
        ...(localGrant?{startLocalSession:sessions.startLocalSession}:{})}:{})}, authenticatedGrants, clock, database,
      load: () => {
        const loaded=loadNormalSources({ observation: settings.observation, facts: settings.facts, planning: settings.planning }, clock())
        loaded.planning.knownAccounts=knownAccounts
        return loaded
      },
    })
    if(sessions)app.addHook('onClose',async()=>sessions.close())
    if (!runtime) return null
    return {
      runtime,
      onVerifiedLogin:sessions?.issueForVerifiedUser,
      forMcp(principal: PortfolioMcpPrincipal) {
        return bindNormalMcpGrant(runtime, mcpGrants, principal)
      },
    }
  } catch {
    throw Error('PLATFORM_STARTUP_CONFIGURATION_REFUSED')
  }
}

export type PlatformWorkflowComposition = NonNullable<Awaited<ReturnType<typeof composePlatformWorkflow>>>
