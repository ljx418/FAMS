import type { SqlClient as RawDbClient } from './repository.js'
import {transitionEventSchema,type TransitionEvent} from './transitionContracts.js'
import {transitionEventIdentity,transitionEventEconomicHash} from './transitionPlanning.js'

export async function findTransitionExecutionFactsUsing(client:RawDbClient,input:{principalId:string;accountId:string;
  eventType:string;externalId:string;evidenceRef?:string}){
  const rows=await client.$queryRawUnsafe<Array<{dataJson:string}>>(
    "SELECT dataJson FROM PlatformAccountEntity WHERE principalId=? AND accountId=? AND kind='transition-event-evidence' AND json_extract(dataJson,'$.eventType')=? AND (json_extract(dataJson,'$.brokerExecutionId')=? OR json_extract(dataJson,'$.settlementId')=? OR json_extract(dataJson,'$.cancelId')=? OR json_extract(dataJson,'$.brokerOrderId')=? OR json_extract(dataJson,'$.source.sourceRef')=?)",
    input.principalId,input.accountId,input.eventType,input.externalId,input.externalId,input.externalId,input.externalId,input.evidenceRef??null)
  const facts=new Map<string,TransitionEvent>()
  for(const row of rows){
    const event=transitionEventSchema.parse(JSON.parse(row.dataJson))
    const external=event.eventType==='fill'?event.brokerExecutionId:event.eventType==='settled'?event.settlementId
      :event.eventType==='cancel'?event.cancelId:event.brokerOrderId
    if(external!==input.externalId&&event.source.sourceRef!==input.evidenceRef)continue
    const key=transitionEventIdentity(input.principalId,input.accountId,event),previous=facts.get(key)
    if(previous&&transitionEventEconomicHash(previous)!==transitionEventEconomicHash(event))throw Error('SOURCE_IDENTITY_CONFLICT')
    if(!previous)facts.set(key,event)
  }
  return [...facts].map(([factId,event])=>({factId,event,sourceKind:'transition' as const}))
}

export async function saveAccountDecisionUsing(client: RawDbClient, input: {
  principalId: string; accountId: string; planId: string; value: Record<string, unknown>
}) {
  if (!input.principalId || !input.accountId || !input.planId
      || input.value.accountId !== input.accountId || input.value.principalId !== input.principalId) throw new Error('ACCOUNT_MISMATCH')
  await client.$executeRawUnsafe(
    'INSERT INTO PlatformAccountEntity(principalId,accountId,kind,entityId,dataJson) VALUES(?,?,?,?,?)',
    input.principalId, input.accountId, 'plan', input.planId, JSON.stringify(input.value))
  return input.value
}

export async function saveAccountExecutionFactUsing(client: RawDbClient, input: {
  principalId: string; accountId: string; executionId: string; value: Record<string, unknown>
}) {
  if (!input.principalId || !input.accountId || !input.executionId
      || input.value.accountId !== input.accountId || input.value.principalId !== input.principalId) throw new Error('ACCOUNT_MISMATCH')
  await client.$executeRawUnsafe(
    'INSERT INTO PlatformAccountEntity(principalId,accountId,kind,entityId,dataJson) VALUES(?,?,?,?,?)',
    input.principalId, input.accountId, 'execution-fact', input.executionId, JSON.stringify(input.value))
  return input.value
}
