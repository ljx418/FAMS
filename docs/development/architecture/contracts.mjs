import {components} from './r1-model.mjs'
export const byId=Object.fromEntries(components.map(c=>[c.id,c]))
export const kinds=['业务调用','数据供应','结果反馈','基础依赖','风险权限','研究交付']
// Data, feedback and research deliveries point from provider to consumer.
const rows=`
web registry 0 能力发现 21,24
skill mcp 0 结构化提案 2,22
cli review 0 重连查询 21
mcp registry 0 用例发现 22
registry runner 1 固定版本 22
web runner 0 页面请求 20,24
web account 0 导入预览 1,2
account transaction 3 确认事实 2,3,17
policy transaction 3 激活政策 6,23
web policy 0 确认并激活 6,23
web draft 0 选择与重校 7,15
web archive 0 旧回测直读 19,20
archive dal 3 封存索引查询 19
fivd review 1 仅解释 14
catalog engine 1 资格与版本 5,9,10,11,12,13,22,28
skill auth 4 隐私与注入隔离 23,26
web verify 0 人工裁决 27
runner transaction 3 复盘结果提交 9,15,24
mcp runner 0 工具请求 21,24
runner auth 4 用途核对 23
runner tasks 3 任务认领 25
runner position 0 仓位复盘 9
runner volatility 0 波动复盘 15
runner review 0 历史直读 19
account holdings 1 账户范围 1
account cash 1 币种范围 1
account auth 1 渠道绑定 23
holdings position 1 持仓快照 3,9
cash position 1 净到账 9
fills volatility 1 父成交 17
holdings volatility 1 可卖份额 4
cash risk 1 共享预留 7
position engine 0 过渡计算 9
volatility engine 0 锚点计算 15
engine risk 4 预算核对 7
policy risk 1 额度口径 7
catalog policy 1 版本清单 5
policy engine 1 账户政策 6
risk draft 2 限制链 15
draft review 2 人工选择 15
review web 2 复盘结果 20
review mcp 2 版本回执 22
runner fills 0 外部反馈 16
fills auth 4 差异确认 2,23
fills transaction 3 确认记账 16,17
fills holdings 2 批次变化 4
fills cash 2 费用到账 16
cash performance 1 出入金 18
holdings performance 1 分仓贡献 18
performance review 2 实绩对照 18
account dal 3 快照读取 3
review dal 3 指定ID 19
dal transaction 3 变更事务 17
tasks dal 3 状态读回 25
market cache 3 行情缓存 25
market quality 1 原始时点 26
quality exposure 1 报告期 3
exposure position 1 暴露区间 9
quality holdings 1 估值输入 3
quality valuation 1 点时财务 14
quality index 1 指数序列 12
quality rrg 1 板块行情 10
valuation fivd 1 估值证据 14
fivd engine 1 模型参与 14
rrg engine 1 轮动排名 10
web catalog 0 候选登记 5
catalog experiment 1 规则版本 8
experiment backtest 0 冻结输入 8
index backtest 1 基准对照 12
rrg backtest 1 轮动样本 10
valuation backtest 1 龙头估值 13
fivd backtest 1 贡献对照 14
backtest archive 0 提交工件 8,19
archive promotion 5 样本外裁决 8,11
promotion policy 5 资格引用 6,11
promotion verify 4 送验 27
archive review 5 授权摘要 19
web experiment 0 研究请求 8
web review 0 历史链接 19
verify publish 4 发布判据 27,28
publish monitor 0 双路自检 28
monitor tasks 3 状态探测 25
publish tasks 3 写者交接 25
auth verify 1 拒绝证据 23
`
const writes=new Set('runner-transaction account-transaction policy-transaction web-policy web-draft web-verify web-experiment experiment-backtest runner-fills runner-tasks fills-transaction dal-transaction web-catalog backtest-archive publish-tasks verify-publish'.split(' '))
export const contracts=rows.trim().split('\n').map(row=>{
  const [from,to,k,label,ids]=row.split(' '),id=from+'-'+to
  const reverse=[1,2,5].includes(+k),provider=reverse?from:to,consumer=reverse?to:from
  const p=byId[provider],write=writes.has(id)
  return {id,from,to,provider,consumer,label,kind:+k,fip:ids.split(',').map(Number),
    input:id==='web-policy'?'账户 + 原版本 + 差异摘要 + 确认键':id==='backtest-archive'?'ResultSpec + 原件摘要':reverse?'范围键 + '+label:p.input+' / '+label,output:id==='web-policy'?'版本切换回执 + 原版指针':p.output,error:id==='web-policy'?'版本冲突拒绝，原政策不变':p.error,
    mode:write?'受控变更':+k===5?'只读版本引用':+k===4?'约束核对':'读取或计算',
    version:'v1 · '+(['model','research'].includes(p.domain)?'样本版、可见日 ≤ asOf':'主体范围、快照版、asOf'),
    replay:write?'同键同摘要读原回执；异载拒绝，未知只查':'按固定版本和原 ID 读取，不重派',
    auth:write?'限所属写者；事实或政策生效须一次差异确认':'限本机主体与用途，禁止跨户',
    compat:'旧版经显式适配；未知只读元数据，不授资格'}
})
export const journeys=[
 ['支付宝仓位复盘','skill mcp registry runner position engine risk draft review web','holdings-position cash-position exposure-position'],
 ['同花顺波动复盘','web runner volatility engine risk draft review mcp','fills-volatility holdings-volatility cash-risk'],
 ['新增候选策略','web catalog experiment backtest archive','catalog-policy'],
 ['历史回测','web experiment backtest archive review web','index-backtest rrg-backtest valuation-backtest fivd-backtest'],
 ['策略晋级','archive promotion policy engine','promotion-verify'],
 ['成交反馈与绩效','web runner fills cash performance review web','fills-auth fills-transaction fills-holdings holdings-performance'],
 ['历史结果查询','web review dal','archive-review web-archive archive-dal'],
 ['发布与回退','web verify publish monitor tasks','publish-tasks']
].map(([title,path,extra])=>{
  const nodes=path.split(' ')
  return {title,nodes,ids:[...nodes.slice(1).map((n,i)=>nodes[i]+'-'+n),...extra.split(' ')]}
})
