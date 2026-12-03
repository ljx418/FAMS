import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Alert, Button, Checkbox, Form, Input, Select, Space, Spin, Table, Upload } from 'antd'
import { DownloadOutlined, UploadOutlined } from '@ant-design/icons'
import { parsePlatformJson, PlatformWorkflowError, type PlatformContext, type SbIntake, type SbPreparedFacts,type SbCaptureInput,type SbCaptureStatus } from '../../services/platformWorkflowService'
import { checkSbCsvPrepareSize, maxSbCsvBytes, readSbCsv, readSbWorkbook, sbCsvSections, sbCsvTemplate } from './sbFactsDelimited'

type CsvSection = keyof typeof sbCsvSections
type ImportKind = SbIntake['sourceKind']

const issueLabels: Record<string, string> = {
  EXPLICIT_FACT_REQUIRED: '缺少明确事实，请补齐', INVALID_DECIMAL: '数值格式无效，未自动采用',
  PRIOR_COST_RETAINED: '份额未变，保留原成本，请核对', PRIOR_CASH_RETAINED_WITH_ORIGINAL_TIME: '保留旧现金及原时点，不代表已刷新',
  CASH_UNKNOWN: '未提供现金，保持未知', PRIOR_HOLDING_RETAINED_NOT_ZERO_CLOSED: '原持仓未出现在此文件，仍保留',
  PRIOR_ORDERS_RETAINED_RECONCILIATION_REQUIRED: '保留原委托，请核对覆盖关系',
  NUMERIC_SECURITY_CODE_REQUIRES_REVIEW: '代码是数值单元格，可能丢失前导零，请核对',
}
const csvErrorLabels: Record<string, string> = {
  CSV_HEADER_REQUIRED: 'CSV缺少可识别的账户事实表头，请参照所选类别模板',
  CSV_SECTION_MISMATCH: 'CSV列与所选数据类别不匹配，请选择正确类别或使用对应模板',
  INVALID_CSV_RECORD: 'CSV数据类别或来源行号不一致，请核对文件',
  INVALID_CSV_CELL: 'CSV单元格类型、表头或前置符号不受支持，请核对原值',
}

export type SbExtractionReceipt=Omit<SbIntake,'accountId'|'rows'>&{rows:SbIntake['rows'];executionRows:Array<{rowIndex:number;fields:Record<string,string|number|boolean|null>}>}
export function parseSbExtractionReceipt(raw:unknown,accountId:string):SbExtractionReceipt{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('提取回执必须是JSON对象')
  const value=raw as Record<string,unknown>
  const keys=new Set(['schemaVersion','accountId','sourceKind','sourceRef','sourceSha256','accountGroup','currency','asOf','rows','executionRows'])
  if(Object.keys(value).some(key=>!keys.has(key))||value.schemaVersion!=='fams.capture-extraction.v1'||value.accountId!==accountId
    ||value.sourceKind!=='capture_extraction')throw Error('截图提取回执的字段、版本或账户不匹配')
  if(typeof value.sourceRef!=='string'||!value.sourceRef.trim()||value.sourceRef.length>1024
    ||typeof value.sourceSha256!=='string'||!/^[a-f0-9]{64}$/.test(value.sourceSha256)
    ||!['alipay','tonghuashun'].includes(String(value.accountGroup))||!['CNY','USD','HKD'].includes(String(value.currency))
    ||typeof value.asOf!=='string'||!Number.isFinite(Date.parse(value.asOf))||!/(Z|[+-]\d{2}:\d{2})$/.test(value.asOf))throw Error('回执缺少有效账户、来源身份或含时区时点')
  const rows=value.rows??[],executionRows=value.executionRows??[]
  if(!Array.isArray(rows)||!Array.isArray(executionRows)||rows.length+executionRows.length===0||rows.length>1000||executionRows.length>1000)
    throw Error('回执应包含1至1000条资产行或外部事实行')
  const executionKeys=new Set(['reservationId','legId','brokerExecutionId','eventType','instrumentId','symbol','market','direction','quantity',
    'grossAmount','feeAmount','occurredAt','relatedFillId','positionEffectPolicy','snapshotIncludesExecution'])
  const seen=new Set<number>()
  for(const row of executionRows){
    if(!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(key=>key!=='rowIndex'&&key!=='fields')
      ||!Number.isSafeInteger(row.rowIndex)||row.rowIndex<=0||seen.has(row.rowIndex)||!row.fields||typeof row.fields!=='object'||Array.isArray(row.fields))
      throw Error('外部事实行位置无效、重复或字段不受支持')
    seen.add(row.rowIndex)
    if(Object.entries(row.fields).some(([key,cell])=>!executionKeys.has(key)
      ||!(cell===null||typeof cell==='boolean'||typeof cell==='number'&&Number.isFinite(cell)||typeof cell==='string'&&cell.length<=4096)))
      throw Error('外部事实行包含未知字段或无效单元格')
  }
  return {sourceKind:'capture_extraction',sourceRef:value.sourceRef,sourceSha256:value.sourceSha256,accountGroup:value.accountGroup as SbIntake['accountGroup'],
    currency:value.currency as SbIntake['currency'],asOf:value.asOf,rows:rows as SbIntake['rows'],executionRows}
}

export function SbFactsIntake({ accountId, context, busy, prepared, prepare, onError,capture,prepareCapture,prepareReceipt }: {
  accountId:string; context: PlatformContext; busy: boolean; prepared: SbPreparedFacts | null;
  prepare: (source: Omit<SbIntake, 'accountId'>) => Promise<void>; onError: (message: string) => void;
  capture?:SbCaptureStatus;prepareCapture:(input:Omit<SbCaptureInput,'accountId'>,signal:AbortSignal)=>Promise<void>;
  prepareReceipt:(input:SbExtractionReceipt)=>Promise<void>;
}) {
  const [reading, setReading] = useState(false)
  const [csvReading, setCsvReading] = useState(false)
  const [csvSection, setCsvSection] = useState<CsvSection>('holdings')
  const [image,setImage]=useState<{file:File;sha256:string;url:string}|null>(null),[consentKey,setConsentKey]=useState('')
  const [processing,setProcessing]=useState(false)
  const captureAbort=useRef<AbortController|null>(null)
  const fileRead = useRef<{ controller: AbortController; cancelable: boolean } | null>(null)
  const active = useRef(true)
  const importBlocked = useRef(false)
  importBlocked.current = busy || processing
  useLayoutEffect(()=>{active.current=true;return()=>{active.current=false;fileRead.current?.controller.abort();captureAbort.current?.abort()}},[])
  useEffect(()=>()=>{if(image)URL.revokeObjectURL(image.url)},[image])
  const [form] = Form.useForm()
  const snapshot = context.snapshot
  const digest = async (bytes: ArrayBuffer) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), n => n.toString(16).padStart(2, '0')).join('')
  const currentConsent=JSON.stringify([image?.sha256,capture?.extractorId])
  const selectImage=async(file:File)=>{
    if (busy || reading || processing || fileRead.current) return false
    setReading(true);setConsentKey('')
    try{
      if(file.size>10*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('请选择10MB以内的PNG、JPEG或WebP图片')
      const sha256=await digest(await file.arrayBuffer())
      if(active.current)setImage({file,sha256,url:URL.createObjectURL(file)})
    }catch(error){if(active.current)onError(error instanceof Error?error.message:'图片读取失败')}
    finally{if(active.current)setReading(false)}
    return false
  }
  const extract=async()=>{
    if(!image||!capture?.configured||!capture.extractorId||consentKey!==currentConsent)return
    const controller=new AbortController();captureAbort.current=controller;setProcessing(true)
    try{
      const values=await form.validateFields(),bytes=new Uint8Array(await image.file.arrayBuffer())
      let binary='';for(let start=0;start<bytes.length;start+=32768)binary+=String.fromCharCode(...bytes.subarray(start,start+32768))
      if(!active.current||controller.signal.aborted)return
      await prepareCapture({accountGroup:values.accountGroup,currency:values.currency,asOf:values.asOf,sourceRef:image.file.name,
        sourceSha256:image.sha256,mimeType:image.file.type as SbCaptureInput['mimeType'],imageBase64:btoa(binary),extractorId:capture.extractorId,
        consent:{granted:true,imageSha256:image.sha256,extractorId:capture.extractorId}},controller.signal)
    }catch(error){if(active.current&&!controller.signal.aborted)onError(error instanceof Error?error.message:'截图提取失败')}
    finally{if(active.current)setProcessing(false);if(captureAbort.current===controller)captureAbort.current=null}
  }
  const importFile = async (file: File, kind: ImportKind) => {
    if (!active.current || importBlocked.current || reading || fileRead.current) return false
    const controller = new AbortController()
    const capture = kind === 'capture_extraction'
    const csv = kind === 'csv'
    const request = { controller, cancelable: csv }
    fileRead.current = request
    const isCurrent = () => active.current && !controller.signal.aborted
    setReading(true)
    setCsvReading(csv)
    try {
      if (file.size > (capture ? 1048576 : maxSbCsvBytes)) throw Error(capture ? '提取结果超过1MB' : csv ? 'CSV超过10MiB' : '工作簿超过10MB')
      const csvValues = csv ? await form.validateFields() : undefined
      if (!isCurrent()) return false
      const bytes = await file.arrayBuffer()
      if (!isCurrent()) return false
      if (capture) {
        const source=parseSbExtractionReceipt(parsePlatformJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),accountId)
        const receiptHash=await digest(bytes)
        if(isCurrent())await prepareReceipt({...source,sourceRef:`${source.sourceRef};receipt-sha256=${receiptHash}`})
      } else {
        const values = csvValues ?? await form.validateFields()
        const rows = csv ? await readSbCsv(bytes, csvSection) : await readSbWorkbook(bytes)
        if (!isCurrent()) return false
        const sourceSha256 = await digest(bytes)
        if (!isCurrent() || importBlocked.current) return false
        const source = { sourceKind: kind, sourceRef: file.name, sourceSha256,
          accountGroup: values.accountGroup, currency: values.currency, asOf: values.asOf, rows }
        if (csv) checkSbCsvPrepareSize({ ...source, accountId })
        request.cancelable = false
        setCsvReading(false)
        await prepare(source)
      }
    } catch (error) {
      if (isCurrent()) onError(error instanceof PlatformWorkflowError && csvErrorLabels[error.code]
        ? csvErrorLabels[error.code]
        : error instanceof Error ? error.message : '来源读取失败')
    }
    finally {
      fileRead.current = null
      if (active.current) { setReading(false); setCsvReading(false) }
    }
    return false
  }
  const template = async () => {
    const XLSX = await import('xlsx'), book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['代码','市场','币种','持有份额','可卖数量','冻结数量','成本金额']]), '持仓')
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['可用金额','冻结金额','在途金额','币种']]), '现金')
    XLSX.writeFile(book, 'fams-account-facts.xlsx')
  }
  const downloadCsvTemplate = async () => {
    const content = await sbCsvTemplate(csvSection)
    if (!active.current) return
    const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `fams-account-${csvSection}.csv`
    document.body.append(link)
    try { link.click() }
    finally { link.remove(); URL.revokeObjectURL(url) }
  }
  return <section data-testid="sb-facts-intake">
    <Form form={form} layout="inline" disabled={busy || reading} initialValues={{ accountId: snapshot?.accountId, accountGroup: snapshot?.accountGroup, currency: snapshot?.currency, asOf: snapshot?.asOf }}>
      <Form.Item name="accountGroup" label="来源账户" rules={[{ required: true }]}><Select aria-label="导入来源账户" style={{width:130}} options={[{value:'alipay',label:'支付宝'},{value:'tonghuashun',label:'同花顺'}]}/></Form.Item>
      <Form.Item name="currency" label="币种" rules={[{ required: true }]}><Select aria-label="导入币种" style={{width:90}} options={['CNY','USD','HKD'].map(value=>({value,label:value}))}/></Form.Item>
      <Form.Item name="asOf" label="来源时点" rules={[{ required: true }]}><Input aria-label="导入来源时点" placeholder="含时区的原件时点"/></Form.Item>
    </Form>
    <Space wrap style={{marginBlock:12}}>
      <Button icon={<DownloadOutlined/>} disabled={busy||reading} onClick={()=>void template().catch(error=>onError(String(error)))}>账户导入模板</Button>
      <Upload accept=".xlsx,.xls" showUploadList={false} disabled={busy||reading||processing} beforeUpload={file=>importFile(file,'excel')}><Button aria-label="导入账户Excel" icon={<UploadOutlined/>} disabled={busy||reading||processing}>导入账户Excel</Button></Upload>
      <Upload accept=".json" showUploadList={false} disabled={busy||reading||processing} beforeUpload={file=>importFile(file,'capture_extraction')}><Button aria-label="导入截图提取结果" icon={<UploadOutlined/>} disabled={busy||reading||processing}>导入截图提取结果</Button></Upload>
      <Upload accept="image/png,image/jpeg,image/webp" showUploadList={false} disabled={busy||reading||processing} beforeUpload={selectImage}><Button aria-label="选择账户截图" icon={<UploadOutlined/>} disabled={busy||reading||processing}>选择账户截图</Button></Upload>
    </Space>
    <div style={{marginBottom:12}}>
      <Space wrap>
        <label htmlFor="sb-facts-csv-section">CSV 数据类别</label>
        <Select<CsvSection> id="sb-facts-csv-section" aria-label="CSV 数据类别" value={csvSection} onChange={setCsvSection}
          style={{width:100}} disabled={busy||reading||processing}
          options={(Object.keys(sbCsvSections) as CsvSection[]).map(value=>({value,label:sbCsvSections[value].label}))}/>
        <Button icon={<DownloadOutlined/>} disabled={busy||reading||processing}
          onClick={()=>void downloadCsvTemplate().catch(error=>{if(active.current)onError(String(error))})}>下载CSV模板</Button>
        <Upload accept=".csv" showUploadList={false} disabled={busy||reading||processing} beforeUpload={file=>importFile(file,'csv')}>
          <Button aria-label="导入账户CSV" icon={<UploadOutlined/>} loading={csvReading} disabled={busy||reading||processing}>导入账户CSV</Button>
        </Upload>
        {csvReading&&<Button onClick={()=>{if(fileRead.current?.cancelable)fileRead.current.controller.abort()}}>取消读取CSV</Button>}
      </Space>
    </div>
    <span role="status">{capture?.configured?`${capture.label} · ${capture.kind==='synthetic_control'?'合成工程提取器，不是真实OCR':capture.kind==='cloud'?'云端处理':'本地处理'}`:'截图识别服务未接入；可导入已有提取结果，或手工录入。'}</span>
    {image&&<div data-testid="sb-capture-file">
      <p>{image.file.name} · SHA-256 {image.sha256}</p><img src={image.url} alt="本次选中的账户截图" style={{maxWidth:'100%',maxHeight:240,objectFit:'contain'}}/>
      <Space direction="vertical" style={{width:'100%'}}>
        <Checkbox aria-label="同意处理本次截图" checked={consentKey===currentConsent} disabled={busy||processing||!capture?.configured}
          onChange={event=>setConsentKey(event.target.checked?currentConsent:'')}>同意将当前文件交给 {capture?.label??'尚未配置的提取器'} 识别</Checkbox>
        <Space wrap><Button aria-label="识别本次截图" type="primary" loading={processing} disabled={busy||reading||!capture?.configured||consentKey!==currentConsent} onClick={()=>void extract()}>识别本次截图</Button>
          {processing&&<Button aria-label="取消截图识别" onClick={()=>captureAbort.current?.abort()}>取消识别</Button>}
          <Button disabled={busy||processing} onClick={()=>{setImage(null);setConsentKey('')}}>移除文件</Button></Space>
        {processing&&<Spin size="small" tip="正在提取，尚未写入账户"><span role="status">正在提取截图，尚未写入账户</span></Spin>}
      </Space>
    </div>}
    {prepared&&<><p>已载入：{prepared.sourceRef}；尚未写入账户</p>
      {prepared.sourceKind==='csv'&&<p>文件 SHA-256 <code>{prepared.sourceSha256}</code></p>}
      <Table size="small" rowKey={row=>`${row.row}:${row.field}:${row.code}`} pagination={{pageSize:5}} dataSource={prepared.issues} columns={[
      {title:'来源行',dataIndex:'row'},{title:'字段',dataIndex:'field'},{title:'待核对',render:(_,row)=>issueLabels[row.code]??row.code},
    ]}/></>}
    {prepared?.issues.some(row=>row.code==='EXPLICIT_FACT_REQUIRED')&&<Alert type="warning" message="请在下方事实表单补齐缺项后预览"/>}
  </section>
}
