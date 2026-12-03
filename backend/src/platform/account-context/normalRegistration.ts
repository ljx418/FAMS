import type { FastifyInstance } from 'fastify'
import { registerPlatformWorkflow } from '../../routes/platformWorkflow.js'
import type { PlatformPrincipal } from '../../services/investment-workflow/twoStrategyApplicationService.js'
import type { createAccountApplicationHost } from './applicationHost.js'
import type { PlatformEntryPolicy } from './entryGuard.js'
import { attachExistingAccountApplicationHost } from './applicationHost.js'
import type { TransactionClient } from './repository.js'
import type { LoadedSources } from './normalSources.js'
import type { PlatformRuntime } from './platformUseCases.js'

// Registration is explicit: importing this file neither opens a database nor starts a service.
export async function registerAccountApplication(app: FastifyInstance, options: {
  host:Awaited<ReturnType<typeof createAccountApplicationHost>>;authenticatedGrants: ReadonlyMap<string, PlatformPrincipal>;
  entryPolicy:PlatformEntryPolicy;
}) {
  if(options.host.application.inputKind==='synthetic_control'&&(process.env.FAMS_PLATFORM_CANDIDATE!=='1'
    ||process.env.FAMS_RESEARCH_SANDBOX!=='platform-candidate-v1'))throw Error('SYNTHETIC_SOURCE_REQUIRES_ISOLATION')
  try{
    await registerPlatformWorkflow(app, options.host.application, options.authenticatedGrants,options.entryPolicy)
    app.addHook('onClose',()=>options.host.close())
  }catch(error){await options.host.close();throw error}
}

export type NormalAssembly =
  | { mode: 'disabled' }
  | {
      mode: 'observe' | 'attached'
      entryPolicy: PlatformEntryPolicy
      authenticatedGrants: ReadonlyMap<string, PlatformPrincipal>
      load: () => LoadedSources
      clock: () => Date
      database?: TransactionClient
      candidateMcp?: boolean
      syntheticControl?: boolean
    }

export async function registerNormalAccountApplication(app: FastifyInstance, options: NormalAssembly): Promise<PlatformRuntime | null> {
  if (options.mode === 'disabled') return null
  if ((options.candidateMcp || options.syntheticControl) && (process.env.FAMS_PLATFORM_CANDIDATE !== '1'
    || process.env.FAMS_RESEARCH_SANDBOX !== 'platform-candidate-v1')) throw Error('SYNTHETIC_SOURCE_REQUIRES_ISOLATION')
  if (options.authenticatedGrants.size === 0) throw Error('PLATFORM_GRANTS_REQUIRED')
  const sources = options.load()
  const knownAccounts = new Map<string,Set<string>>()
  const include=(principalId:string,accountId:string)=>{
    const accounts=knownAccounts.get(principalId)??new Set<string>()
    accounts.add(accountId);knownAccounts.set(principalId,accounts)
  }
  for(const grant of options.authenticatedGrants.values())for(const accountId of grant.accountIds)include(grant.principalId,accountId)
  for(const {value} of sources.observations.values())include(value.principalId,value.accountId)
  for(const source of sources.planning.factSources??[])include(source.principalId,source.accountId)
  for(const [principalId,accounts] of sources.planning.knownAccounts??[])for(const accountId of accounts)include(principalId,accountId)
  sources.planning.knownAccounts=knownAccounts
  sources.planning.accountBindings=[...(sources.planning.accountBindings??[]),
    ...[...sources.observations.values()].map(({value,validUntil})=>({principalId:value.principalId,
      accountId:value.accountId,accountGroup:value.accountGroup,currency:value.currency,
      source:'fixed_observation' as const,validUntil}))]
  if (sources.planning.syntheticControl && (!(options.candidateMcp || options.syntheticControl)
    || process.env.FAMS_PLATFORM_CANDIDATE !== '1' || process.env.FAMS_RESEARCH_SANDBOX !== 'platform-candidate-v1'))
    throw Error('SYNTHETIC_SOURCE_REQUIRES_ISOLATION')
  const host = options.mode === 'attached' && options.database
    ? await attachExistingAccountApplicationHost({ database: options.database, closeDatabase: async () => {}, principals: [], clock: options.clock,
      inputKind: sources.planning.syntheticControl ? 'synthetic_control' : 'authorized_archive', sources: sources.planning })
    : null
  const runtime = { application: host?.application ?? null, sources, clock: options.clock }
  try {
    await registerPlatformWorkflow(app, runtime.application, options.authenticatedGrants, options.entryPolicy, { runtime, candidateMcp: options.candidateMcp })
    if (host?.application) app.addHook('onClose', () => host.close())
    return runtime
  } catch (error) {
    await host?.close()
    throw error
  }
}
