import {useEffect,useRef,useState} from 'react'
import {Alert,Button,Collapse,Descriptions,Input,Select,Space,Table,Tag,Tooltip} from 'antd'
import {ReloadOutlined,SearchOutlined,DownOutlined} from '@ant-design/icons'
import {PlatformWorkflowError,platformRequestIdOf,sbWorkflowService,type SbDataOperations,type SbOperationAudit,type SbOperationAuditItem} from '../../services/platformWorkflowService'

export function SbOperationAuditPanel({principalId,accountId,onScopeFailure}:{principalId:string;accountId:string;onScopeFailure:(e:unknown)=>boolean|void}){
  const [catalog,setCatalog]=useState<SbDataOperations|null>(null),[page,setPage]=useState<SbOperationAudit|null>(null)
  const [action,setAction]=useState<string>(),[payload,setPayload]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState('')
  const [requestId,setRequestId]=useState<string|null>(null),[open,setOpen]=useState(false)
  const [continued,setContinued]=useState(false)
  const generation=useRef(0),controller=useRef<AbortController|null>(null)
  const invalidate=()=>{generation.current++;controller.current?.abort();controller.current=null}
  useEffect(()=>()=>invalidate(),[])
  const load=async(cursor:string|null=null)=>{
    invalidate();const token=generation.current,abort=new AbortController();controller.current=abort
    setBusy(true);setError('');setRequestId(null)
    try{
      if(payload&&!/^[a-f0-9]{64}$/.test(payload))throw Error('请输入完整的64位操作摘要')
      const directory=await sbWorkflowService.getDataOperations(accountId,abort.signal)
      if(token!==generation.current)return
      if(directory.principalId!==principalId)throw new PlatformWorkflowError('ACCOUNT_MISMATCH','操作目录主体不匹配',false,403)
      setCatalog(directory);setRequestId(platformRequestIdOf(directory))
      if(!directory.storageReady){setPage(null);return}
      const value=await sbWorkflowService.getOperationAudit(accountId,{action,payloadSha256:payload||undefined,cursor},abort.signal)
      if(token!==generation.current)return
      if(value.principalId!==principalId)throw new PlatformWorkflowError('ACCOUNT_MISMATCH','审计主体不匹配',false,403)
      setPage(value);setContinued(cursor!==null);setRequestId(platformRequestIdOf(value))
    }catch(e){if(token===generation.current&&!abort.signal.aborted){
      if(e instanceof PlatformWorkflowError){setRequestId(e.requestId??null);if([401,403].includes(e.status??0)){
        invalidate();setCatalog(null);setPage(null);setRequestId(null);setBusy(false);onScopeFailure(e);return
      }}
      setError(e instanceof Error?e.message:'读取未完成')
    }}finally{if(token===generation.current)setBusy(false)}
  }
  const changeFilters=()=>{invalidate();setBusy(false);setPage(null);setContinued(false);setError('');setRequestId(null)}
  const short=(value:string|null)=>value?<Tooltip title={value}><code>{value.slice(0,12)}</code></Tooltip>:'未知'
  return <Collapse size="small" data-testid="sb-operation-audit" activeKey={open?['audit']:[]} onChange={keys=>{
    const next=keys.includes('audit');setOpen(next);if(next&&(!catalog||(catalog.storageReady&&!page)))void load();if(!next){invalidate();setBusy(false)}
  }} items={[{key:'audit',label:'数据操作与审计',children:<div>
    {catalog&&<Descriptions size="small" column={{xs:1,md:3}} items={[
      {key:'storage',label:'账户存储',children:catalog.storageReady?'已接入':'未接入'},
      {key:'write',label:'当前权限',children:catalog.writeEnabled?'可提交原业务确认':'只读'},
      {key:'legacy',label:'旧入口',children:'保留原工作流，不开放通用数据改写'},
    ]}/>}
    <Space wrap className="sb-audit-filter">
      <Select aria-label="审计动作筛选" allowClear placeholder="全部动作" value={action} options={(catalog?.currentActions??[]).map(value=>({value,label:value}))}
        onChange={value=>{changeFilters();setAction(value)}} style={{width:210}}/>
      <Input aria-label="审计操作摘要" placeholder="操作摘要" value={payload} maxLength={64} onChange={e=>{changeFilters();setPayload(e.target.value)}} style={{width:220}}/>
      <Button icon={<SearchOutlined/>} aria-label="查询操作审计" loading={busy} onClick={()=>void load()}>查询</Button>
      <Tooltip title="刷新本账户审计"><Button icon={<ReloadOutlined/>} aria-label="刷新操作审计" loading={busy} onClick={()=>void load()}/></Tooltip>
    </Space>
    {error&&<Alert type="warning" message={error}/>}
    {catalog&&!catalog.storageReady&&<Alert type="info" message="账户存储未接入，审计暂不可读；操作目录仍可查看"/>}
    {page&&<><Table<SbOperationAuditItem> size="small" rowKey="id" pagination={false} loading={busy} scroll={{x:720}} dataSource={page.items}
      locale={{emptyText:page.nextCursor?'本批无匹配记录，可继续读取较早记录':continued?'已读到较早记录末尾，本批无匹配':'没有匹配的已提交记录'}} columns={[
        {title:'时间',dataIndex:'recordedAt',width:210}, {title:'动作',dataIndex:'action'},
        {title:'确认',render:(_,row)=>row.confirmationPresent===false?'未附':row.confirmed===true?'已确认':'未知'},
        {title:'上下文变化',render:(_,row)=>row.contextChanged===null?'未知':row.contextChanged?'有':'无'},
        {title:'操作摘要',render:(_,row)=>short(row.payloadHash)},
      ]} expandable={{expandedRowRender:row=><Descriptions size="small" column={1} items={[
        {key:'id',label:'记录',children:<code>{row.id}</code>}, {key:'before',label:'原上下文摘要',children:short(row.beforeHash)},
        {key:'after',label:'新上下文摘要',children:short(row.afterHash)},
        {key:'confirm',label:'确认来源',children:row.confirmationSource??'未记录'},
        {key:'request',label:'历史请求标识',children:'原记录未保存'},
      ]}/>}}/>
      {page.nextCursor&&<Button icon={<DownOutlined/>} loading={busy} onClick={()=>void load(page.nextCursor)}>较早记录</Button>}
      <Tag>已提交命令，含预览与内部状态更新</Tag><Tag>上下文摘要不等于整库差异</Tag></>}
    {catalog&&<Collapse size="small" items={[{key:'operations',label:'可用数据接口',children:<Table size="small" rowKey="path" pagination={false}
      dataSource={catalog.operations} columns={[{title:'方法',dataIndex:'method'},{title:'接口',dataIndex:'path'},
        {title:'状态',render:(_,row)=>row.requiresStorage&&!catalog.storageReady?'存储待接入':row.kind==='existing_scoped_command'?'仍需原校验与确认':'可读取'}]}/>}]} />}
    {requestId&&<p className="sb-audit-request-id">本次请求 <code>{requestId}</code></p>}
  </div>}]} />
}
