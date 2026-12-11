// Versioned presentation only. Original accepted component and adapter remain immutable.
import {acceptedAppAdapter} from '../app_integration/accepted-app-adapter.mjs'
import path from 'node:path'
import crypto from 'node:crypto'
export function deploymentAdapter(frontend,{controllerPort='4011'}={}){
 if(!/^\d+$/.test(controllerPort))throw Error('CONTROLLER_PORT')
 const base=acceptedAppAdapter(frontend);let source=base.adapted
 const edits=[
  ['function Table({rows,cols,caption,onOpen,rowKey}:any)', 'function Table({rows,cols,caption,onOpen,rowKey,emptyMessage}:any)'],
  ['<p className="empty">没有已封存的完整样本，缺失未填零。</p>', '<p className="empty">{emptyMessage||"没有可用的完整样本；不代表空仓或0收益，缺失未填零。"}</p>'],
  ['rows={point.point.holdings} cols=', 'rows={point.point.holdings} emptyMessage={point.point.equityWeight!=null&&Number(point.point.equityWeight)===0&&point.point.cash!=null&&point.point.receivable!=null?"该时点无证券持仓；请查看下方现金及应收占比。":"持仓明细不可用或与权重不一致，不能据此判断空仓。"} cols='],
 ]
 for(const [from,to] of edits){if(source.split(from).length!==2)throw Error('V2_PRESENTATION_ANCHOR');source=source.replace(from,to)}
 return {...base,adapted:source,plugin:{...base.plugin,name:'accepted-qqq-view-v2',enforce:'pre',load(id){if(id==='\0qqq-accepted-app')return source},async transform(code,id){
  if(id.split('?')[0]===path.join(frontend,'src/components/system/ServiceControlMenu.tsx')){
   if(crypto.createHash('sha256').update(code).digest('hex')!=='bf0a409f82360705c2c1010d5a8bce076fb7e2130c511aa022edac8cd72e5934'||code.split(':4001`').length!==2)throw Error('CONTROLLER_COMPONENT_SOURCE_DRIFT')
   return {code:code.replace(':4001`',':'+controllerPort+'`'),map:null}
  }
  return base.plugin.transform(code,id)
 }}}
}
