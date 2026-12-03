import {randomUUID} from 'node:crypto'
import {z} from 'zod'
import {confirmationSchema,dateTimeSchema,executionBoundary,fail,hash,hashSchema,idSchema,mutationSchema,mutationV2Schema} from './contracts.js'
import type {AccountRepository} from './repository.js'

export const currentOperationActions=[...new Set(mutationV2Schema.innerType().options.flatMap(row=>row.shape.action.options))]
export const historicalOperationActions=[...new Set([...mutationSchema.innerType().shape.action.options,...currentOperationActions])]
export const operationAuditQuerySchema=z.object({accountId:idSchema,limit:z.coerce.number().int().min(1).max(100).default(20),
  cursor:z.string().uuid().optional(),action:z.string().refine(value=>historicalOperationActions.includes(value as never)).optional(),
  payloadSha256:hashSchema.optional()}).strict()
export type OperationAuditQuery=z.infer<typeof operationAuditQuerySchema>
export type OperationAuditItem={id:string;action:string;payloadHash:string|null;beforeHash:string|null;afterHash:string|null;
  recordedAt:string|null;confirmationPresent:boolean|null;confirmed:boolean|null;confirmationSource:string|null;
  confirmationSha256:string|null;contextChanged:boolean|null;requestId:null;source:null}
export type OperationAuditPage={schemaVersion:'fams.platform-operation-audit.v1';principalId:string;accountId:string;
  items:OperationAuditItem[];nextCursor:string|null;coverage:{records:'committed_repository_commands';
    includesPreviewsAndInternalCommands:true;contextHashesAreNotDatabaseDiffs:true;failedAndReplayRequests:'server_request_log'};
  executionBoundary:typeof executionBoundary}
export type AuditWindowRow={position:string;id:string|null;action:string|null;payloadHash:unknown;beforeHash:unknown;
  afterHash:unknown;recordedAt:unknown;confirmationJson:string|null;confirmationOversize:number|bigint|null}

const nullableHash=(value:unknown)=>{const parsed=hashSchema.safeParse(value);return parsed.success?parsed.data:null}
export function projectOperationAudit(row:AuditWindowRow):OperationAuditItem{
  let confirmation:z.infer<typeof confirmationSchema>|null=null
  if(row.confirmationJson)try{const parsed=confirmationSchema.safeParse(JSON.parse(row.confirmationJson));if(parsed.success)confirmation=parsed.data}catch{}
  const beforeHash=nullableHash(row.beforeHash),afterHash=nullableHash(row.afterHash),at=dateTimeSchema.safeParse(row.recordedAt)
  return {id:row.id!,action:historicalOperationActions.includes(row.action as never)?row.action!:'unknown',
    payloadHash:nullableHash(row.payloadHash),beforeHash,afterHash,recordedAt:at.success?at.data:null,
    confirmationPresent:confirmation?true:row.confirmationJson===null&&Number(row.confirmationOversize??0)===0?false:null,
    confirmed:confirmation?true:null,confirmationSource:confirmation?.confirmationSource??null,
    confirmationSha256:confirmation?hash(confirmation):null,contextChanged:beforeHash&&afterHash?beforeHash!==afterHash:null,
    requestId:null,source:null}
}

type Cursor={scope:string;before:string;expiresAt:number}
export class OperationAuditReader{
  private readonly cursors=new Map<string,Cursor>()
  constructor(private readonly repository:AccountRepository,private readonly clock:()=>Date){}
  async read(principalId:string,query:OperationAuditQuery):Promise<OperationAuditPage>{
    const now=this.clock().getTime(),scope=hash([principalId,query.accountId,query.action??null,query.payloadSha256??null])
    for(const [key,value]of this.cursors)if(value.expiresAt<=now)this.cursors.delete(key)
    const cursor=query.cursor?this.cursors.get(query.cursor):null
    if(query.cursor&&(!cursor||cursor.scope!==scope))fail('OPERATION_AUDIT_CURSOR_INVALID')
    const rows=await this.repository.operationAuditWindow(principalId,query.accountId,cursor?.before??null)
    const items:OperationAuditItem[]=[]
    let before:string|null=null,consumed=0
    for(const row of rows){
      before=row.position;consumed++
      if(!row.id||(query.action&&row.action!==query.action)||(query.payloadSha256&&row.payloadHash!==query.payloadSha256))continue
      items.push(projectOperationAudit(row))
      if(items.length===query.limit)break
    }
    let nextCursor:string|null=null
    if(before!==null&&(consumed<rows.length||rows.length===500)){
      while(this.cursors.size>=512)this.cursors.delete(this.cursors.keys().next().value!)
      nextCursor=randomUUID();this.cursors.set(nextCursor,{scope,before,expiresAt:now+15*60_000})
    }
    return {schemaVersion:'fams.platform-operation-audit.v1',principalId,accountId:query.accountId,items,nextCursor,
      coverage:{records:'committed_repository_commands',includesPreviewsAndInternalCommands:true,contextHashesAreNotDatabaseDiffs:true,
        failedAndReplayRequests:'server_request_log'},executionBoundary}
  }
}

export function platformDataOperations(principalId:string,accountId:string,storageReady:boolean,writeScope:boolean){
  return {schemaVersion:'fams.platform-data-operations.v1' as const,principalId,accountId,storageReady,writeEnabled:storageReady&&writeScope,
    coverage:'platform_account_workflow' as const,
    operations:[
      {method:'GET',path:'/v2/context',kind:'read',requiresStorage:true},
      {method:'GET',path:'/v2/observations',kind:'read',requiresStorage:false},
      {method:'GET',path:'/v2/transition',kind:'read',requiresStorage:true},
      {method:'GET',path:'/v2/transition-history',kind:'read',requiresStorage:true},
      {method:'GET',path:'/v2/operation-audit',kind:'read',requiresStorage:true},
      {method:'POST',path:'/v2/actions',kind:'existing_scoped_command',requiresStorage:true},
    ],
    currentActions:currentOperationActions,
    commandRequirements:['platform:write','existing_action_contract','source_and_qualification_when_applicable','versions_and_idempotency','confirmation_when_required'],
    legacyPolicy:{agentGeneralWrites:'excluded' as const,existingOwnerAndUi:'unchanged' as const,
      excludedWrites:['positions:PUT/PATCH','daily-reviews:reconcile/run/decide']},executionBoundary}
}
export type PlatformDataOperations=ReturnType<typeof platformDataOperations>
