export function reference(m){
  const table=(head,rows)=>[head.split(' '),head.split(' ').map(()=>'---'),...rows].map(row=>'| '+row.map(x=>String(x).replaceAll('|','&#124;')).join(' | ')+' |').join('\n')
  const path=id=>m.components.find(c=>c.id===id)
  const doc=f=>'[依据](../../../'+f+')'
  const nodes=e=>[path(e.from),path(e.to)]
  const scope=c=>c.domain+'/'+c.id
  const contracted=c=>m.contracts.filter(e=>nodes(e).includes(c))
  const result=['# R1 第三稿 · 设计追踪索引','由 assemble-r1.mjs 与检查点生成，不手改。编号为候选逻辑接口，非网络地址。证据链接是现状入口，不证明目标已交付。验收步骤见 [实施计划](ROLLOUT.md)，业务字段按[正文](README.md)细化。同一 FIP 的多条接口共同满足要求，须合并验收。','## 组件到内部处理及反向需求',
    table('域/组件与所有权 输入→内部节点→输出 例外 阶段/职责/依据 合同→需求',m.components.map(c=>[scope(c)+' '+c.label+' · '+c.steward,[c.input,...c.internals.map(n=>n.id+' '+n.label),c.output].join(' → '),c.error,c.phases.join('/')+' · '+c.owners.join('/')+' '+doc(c.source),contracted(c).map(e=>e.id+' → '+e.fip.join(',')).join('<br>')])),
    '## 域间聚合','主线同 Archify 底图。其余为按需展开的关系，方向为图上消息方向，不一定是调用方向。',
    table('域间 主线 合同',m.relations.map(r=>[r.id,r.primary?'是':'端口',r.ids.join('、')])),
    '## 接口','业务、基础、约束箭头由调用方指向提供方；数据、反馈、研究证据箭头由来源指向使用者。验收：对照关联 FIP 的正例，再注入本行异常与同键重试，核对权限、输出和副作用。',
    table('ID/用途 类型 消费→提供 输入→输出 版本/时点 读写/重放 异常 权限 兼容 验收FIP',m.contracts.map(e=>[e.id+' '+e.label,m.kinds[e.kind],e.consumer+' → '+e.provider,e.input+' → '+e.output,e.version,e.mode+' · '+e.replay,e.error,e.auth,e.compat,e.fip])),
    '## 交互路径',table('场景 主路径 含支线接口',m.journeys.map(j=>[j.title,j.nodes.join(' → '),j.ids.join('、')])),
    '## PRD → 场景 → 架构 → 验收','下表用内部节点范围引用上文完整步骤；不是每个步骤都独立满足该需求。',
    table('需求 场景 实施 验收条件 范围 合同',m.trace.map(t=>[t.id+' '+t.goal,t.cases.join('、'),t.plan,t.gate,[...new Set(m.contracts.filter(e=>t.contracts.includes(e.id)).flatMap(nodes))].map(c=>scope(c)+' .1–'+c.parts.length).join('<br>'),t.contracts.join('、')])),
    table('场景 操作 FIP',m.scenarios.map(s=>[s.name,s.action,s.ids])),
    '## 迁移矩阵',table('旧实体或边 处置 目标 依据与原因 影响 阶段与负责人 回归', [...m.migration.nodes,...m.migration.edges].map(x=>[x.id,x.action,x.targets.map(id=>scope(path(id))).join('、'),doc(x.source)+' '+x.reason,x.impact,x.stage+' · '+x.owner,x.test]))]
  return result.join('\n\n')+'\n'
}
