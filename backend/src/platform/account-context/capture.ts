import { createHash } from 'node:crypto'
import { z } from 'zod'
import { dateTimeSchema, hashSchema, idSchema, fail } from './contracts.js'
import { intakeSchema } from './intake.js'

export const captureLimits={apiBytes:10*1024*1024,mcpBytes:512*1024,jsonBytes:14*1024*1024,timeoutMs:60000} as const
export const captureSchema=z.object({
  accountId:idSchema,accountGroup:z.enum(['alipay','tonghuashun']),currency:z.enum(['CNY','USD','HKD']),asOf:dateTimeSchema,
  sourceRef:z.string().trim().min(1).max(1024),sourceSha256:hashSchema,mimeType:z.enum(['image/png','image/jpeg','image/webp']),
  imageBase64:z.string().min(4).max(14*1024*1024),extractorId:idSchema,
  consent:z.object({granted:z.literal(true),imageSha256:hashSchema,extractorId:idSchema}).strict(),
}).strict()
const scalar=z.union([z.string().max(4096),z.number().finite(),z.boolean(),z.null()])
const executionKeys=new Set(['reservationId','legId','brokerExecutionId','eventType','instrumentId','symbol','market','direction','quantity',
  'grossAmount','feeAmount','occurredAt','relatedFillId','positionEffectPolicy','snapshotIncludesExecution'])
export const captureOutputSchema=z.object({
  accountGroup:z.enum(['alipay','tonghuashun']),currency:z.enum(['CNY','USD','HKD']),
  factsRows:intakeSchema.shape.rows.min(0).optional().default([]),
  executionRows:z.array(z.object({rowIndex:z.number().int().positive(),fields:z.record(scalar)
    .refine(row=>Object.keys(row).every(key=>executionKeys.has(key)),'UNKNOWN_EXECUTION_FIELD')}).strict()).max(1000).optional().default([]),
}).strict().refine(value=>value.factsRows.length+value.executionRows.length>0,'CAPTURE_EMPTY')
export type CaptureInput=z.infer<typeof captureSchema>
export type CaptureExtractor={id:string;label:string;kind:'local'|'cloud'|'synthetic_control';
  extract:(input:{principalId:string;accountId:string;accountGroup:'alipay'|'tonghuashun';currency:'CNY'|'USD'|'HKD';
    asOf:string;sourceRef:string;sourceSha256:string;mimeType:CaptureInput['mimeType'];image:Uint8Array;signal:AbortSignal})=>Promise<unknown>}
export const imageDigest=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex')
export function decodeCapture(input:CaptureInput,transport:'api'|'mcp'){
  if(input.imageBase64.length%4!==0||!/^[A-Za-z0-9+/]*={0,2}$/.test(input.imageBase64))fail('CAPTURE_BASE64_INVALID')
  const bytes=Buffer.from(input.imageBase64,'base64')
  if(bytes.toString('base64')!==input.imageBase64)fail('CAPTURE_BASE64_INVALID')
  if(bytes.length>(transport==='api'?captureLimits.apiBytes:captureLimits.mcpBytes))fail('CAPTURE_SIZE_LIMIT')
  if(imageDigest(bytes)!==input.sourceSha256)fail('CAPTURE_HASH_MISMATCH')
  let mime:string|null=null
  if(bytes.length>=32&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
    &&bytes.subarray(12,16).toString('ascii')==='IHDR'&&bytes.includes(Buffer.from('IEND'),Math.max(8,bytes.length-24)))mime='image/png'
  if(bytes.length>=8&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes[bytes.length-2]===255&&bytes[bytes.length-1]===217)mime='image/jpeg'
  if(bytes.length>=16&&bytes.subarray(0,4).toString('ascii')==='RIFF'&&bytes.subarray(8,12).toString('ascii')==='WEBP'
    &&bytes.readUInt32LE(4)+8===bytes.length)mime='image/webp'
  if(mime!==input.mimeType)fail('CAPTURE_IMAGE_INVALID')
  if(input.consent.imageSha256!==input.sourceSha256||input.consent.extractorId!==input.extractorId)fail('CAPTURE_CONSENT_MISMATCH')
  return bytes
}

export class ScopedCaptureReader {
  private active:{abort:AbortController;done:Promise<unknown>}|null=null
  private closed=false
  readonly extractor:CaptureExtractor
  constructor(extractor:CaptureExtractor,readonly timeoutMs:number=captureLimits.timeoutMs){
    idSchema.parse(extractor.id)
    if(!extractor.label.trim()||extractor.label.length>200||!['local','cloud','synthetic_control'].includes(extractor.kind))fail('CAPTURE_EXTRACTOR_INVALID')
    if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>captureLimits.timeoutMs)fail('CAPTURE_TIMEOUT_INVALID')
    if(typeof extractor.extract!=='function')fail('CAPTURE_EXTRACTOR_INVALID')
    this.extractor=Object.freeze({id:extractor.id,label:extractor.label,kind:extractor.kind,extract:extractor.extract.bind(extractor)})
  }
  async read(principalId:string,input:CaptureInput,transport:'api'|'mcp',signal?:AbortSignal){
    if(this.closed)fail('CAPTURE_READER_CLOSED')
    if(this.active)fail('CAPTURE_BUSY')
    if(input.extractorId!==this.extractor.id)fail('CAPTURE_EXTRACTOR_CHANGED')
    const bytes=decodeCapture(input,transport),controller=new AbortController()
    const cancel=()=>controller.abort()
    if(signal?.aborted)fail('CAPTURE_CANCELLED')
    let timer:ReturnType<typeof setTimeout>|undefined
    const aborted=new Promise<never>((_resolve,reject)=>{
      controller.signal.addEventListener('abort',()=>reject(Error('CAPTURE_CANCELLED')),{once:true})
    })
    const timeout=new Promise<never>((_resolve,reject)=>{timer=setTimeout(()=>{reject(Error('CAPTURE_TIMEOUT'));controller.abort()},this.timeoutMs)})
    const work=Promise.resolve().then(()=>{
      if(controller.signal.aborted)fail('CAPTURE_CANCELLED')
      return this.extractor.extract({principalId,accountId:input.accountId,accountGroup:input.accountGroup,currency:input.currency,
        asOf:input.asOf,sourceRef:input.sourceRef,sourceSha256:input.sourceSha256,mimeType:input.mimeType,image:bytes,signal:controller.signal})
    })
    let consuming=true,ended=false
    const owner={abort:controller,done:work}
    const release=()=>{
      if(consuming||!ended)return
      bytes.fill(0)
      if(this.active===owner)this.active=null
    }
    // Cancellation settles the caller, not necessarily the extractor's underlying work.
    owner.done=work.finally(()=>{ended=true;release()})
    this.active=owner;signal?.addEventListener('abort',cancel,{once:true})
    try{
      const raw=await Promise.race([owner.done,timeout,aborted])
      if(controller.signal.aborted)fail('CAPTURE_CANCELLED')
      if(Buffer.byteLength(JSON.stringify(raw)??'','utf8')>512*1024)fail('CAPTURE_RESULT_SIZE_LIMIT')
      const output=captureOutputSchema.parse(raw)
      if(imageDigest(bytes)!==input.sourceSha256)fail('CAPTURE_BYTES_CHANGED')
      if(output.accountGroup!==input.accountGroup||output.currency!==input.currency)fail('CAPTURE_ACCOUNT_SOURCE_MISMATCH')
      if(new Set(output.executionRows.map(row=>row.rowIndex)).size!==output.executionRows.length)fail('DUPLICATE_CAPTURE_ROW')
      return output
    }catch(error){
      const message=error instanceof Error?error.message:''
      if(['CAPTURE_TIMEOUT','CAPTURE_CANCELLED','CAPTURE_RESULT_SIZE_LIMIT','CAPTURE_BYTES_CHANGED','CAPTURE_ACCOUNT_SOURCE_MISMATCH','DUPLICATE_CAPTURE_ROW'].includes(message))throw error
      fail('CAPTURE_EXTRACTION_FAILED')
    }finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel);consuming=false;release()}
  }
  async close(){this.closed=true;const active=this.active;if(active){active.abort.abort();await Promise.allSettled([active.done])}}
}
