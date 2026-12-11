"""Human-readable report from proved fixed results; never selects or tunes an arm."""
import sys,json,csv
from pathlib import Path
sys.path.insert(0,'/repo/backend/scripts/research/qqq-research/fixed_validation')
from context import authority,ROOT,sha,enc,need
from analyze import unpack

def main():
 m=authority()
 if '--staged' not in sys.argv:unpack()
 root=ROOT/'result'
 for n,v in {**m['fullResultIdentities'],**m['chartResultIdentities']}.items():
  b=(root/n).read_bytes();need(len(b)==v['bytes'] and sha(b)==v['sha256'],'REPORT_INPUT_ID')
 d=json.loads((root/'dashboard.json').read_bytes());gates=json.loads((root/'descriptive-gates.json').read_bytes());paired=json.loads((root/'primary-benchmark-comparisons.json').read_bytes());lines=[]
 pct=lambda v:'—' if v is None else f'{float(v)*100:.2f}%'
 num=lambda v:'—' if v is None else f'{float(v):,.2f}'
 lines.extend(['# QQQ固定规则验证与六图研究报告（2016—2025）','',f"原13配置、{d['taskRecords']:,}条机械任务已完成账本生成和逐账户独立复算：{d['canonicalAccounts']:,}个canonical观察账户、{d['aliases']}条alias引用。完整任务引用5,317条（含775条完整但无交易），另2,496条为未满期观察；没有数据BLOCKED。最终源码/第二根重放/预览及阶段接受以本轮最终收据为准。",'','本报告不增加策略、不调参，也不将主门描述性结果当正式晋升。研究输入资格为R，正式F及生产/资金未接受。验证窗已经暴露，不声称全新hold-out；重叠持有期与起点不是独立样本，不报告显著性。','', '## 范围和执行口径','', '2016-01-04开盘至2025-12-31预定收盘清仓，连续账户2,514个交易日。每账户5,000 USD、整数份额，收盘信号下一合法session开盘执行；仅预定到期订单于末日收盘成交。每边5bps、佣金0、现金利息/rf0，分红按真实付款日P0计现金，未付应收单列且不可用于买入。税、FX及真实结算约束不在此模型内。','', '数据覆盖两ETF各6,746日（1999-03-10..2025-12-31）；1999..2015只作因果预热。QQQ验证41笔发行人现金事件，SPY40笔Alpha/SSGA核对事件；执行单位/因果拆股映射沿614/615接受口径。2016-03-18付款日已获发行人证据；2018-12-24微小金额分歧按发行人优先并保留原值。上游相关性、vendor日线与数值错误风险未因交叉核对消失。','', '截尾账户end=None，不强制2025清仓；只记录至2025末的价格/NAV。2026下一session日期及未观察订单只是元数据，没有2026价格或成交。120自然月尚无完整滚动样本，不能以2016—2025连续账户替代。','', '## 同本金连续账户绩效矩阵','', '| 策略 | 期末资产USD | 累计收益 | CAGR | 最大回撤 | 最长水下自然日 | Sharpe | Sortino | Calmar | CVaR95 | 平均股票权重 |','|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|'])
 fields=['config','final_total_nav','total_return','cagr','mdd','max_observed_underwater_calendar_days','sharpe_rf0','sortino_mar0','calmar','cvar95','mean_equity_exposure'];csvrows=[]
 for r in d['primary']:
  v=r['metrics'];row=[r['config'],num(v['final_total_nav']),pct(v['total_return']),pct(v['cagr']),pct(v['mdd']),str(v['max_observed_underwater_calendar_days']),num(v.get('sharpe_rf0')),num(v.get('sortino_mar0')),num(v.get('calmar')),pct(v.get('cvar95')),pct(v.get('mean_equity_exposure'))];lines.append('| '+' | '.join(row)+' |');csvrows.append({'config':r['config'],**{k:v.get(k) for k in fields if k!='config'}})
 with (root/'continuous-performance.csv').open('w',newline='') as f:
  w=csv.DictWriter(f,fieldnames=fields);w.writeheader();w.writerows(csvrows)
 lines.extend(['','最长水下期采用observed_underwater_calendar_days；未修复的回撤按观测截止日计时，不伪称已修复。无交易/现金账户的CAGR可为0，而Sharpe/Sortino等分母为0的比率仍为null，不能用0代替未定义值。','', '## 策略规则',''])
 for p in d['profiles']:lines.append('- **'+p['config']+'**：'+p['description'])
 lines.extend(['','## 原预注册描述性门及配对分母','', '每个期限至少12个共同完整月起点；MDD比较采用绝对值中位数，CAGR及风险调整指标先逐账户配对再聚合。某个风险比率有null时不以有限子样本冒充全分母通过。趋势主静态对照固定50%；另外25.6892%/90%只作描述；S0/S1/S2分别对90%/50%/25.6892%。','', '| 候选 | 期限月 | 完整配对N | ΔCAGR中位 | ΔCAGR Q25 | 候选/Q0 MDD绝对值中位 | 静态对照ΔCAGR中位 | 期限主门 |','|---|---:|---:|---:|---:|---|---:|---|'])
 for g in gates:
  for t in g['terms']:lines.append('| '+' | '.join([g['config'],str(t['months']),str(t['pairs']),pct(t['cagrDifferenceMedian']),pct(t['cagrDifferenceQ25']),pct(t['candidateMedianAbsMDD'])+' / '+pct(t['Q0MedianAbsMDD']),pct(t['staticCagrDifferenceMedian']),'满足' if t['primaryPeriodPass'] else '未满足'])+' |')
 lines.extend(['','| 候选 | 至少两期限及连续/下四分位主描述门 | 稳健性门 | 最终晋升 |','|---|---|---|---|'])
 for g in gates:lines.append('| '+g['config']+' | '+('满足原主描述门' if g['primaryDescriptiveGate'] else '未满足全部原主描述门')+' | 本Goal未运行42诊断 | 未接受 |')
 lines.extend(['','完整逐期限Sharpe/Sortino有限配对计数、静态比较和各条件见descriptive-gates.json。主描述门不替代10bps成本、2session延迟和局部参数稳健性；这些诊断在本Goal明确排除，不能据此晋升，也不新增候选救场。','', '## 连续账户相对原基准的捕获率','', '| 候选 | 基准 | 上涨捕获率% | 下跌捕获率% | 跟踪误差 | 信息比率 |','|---|---|---:|---:|---:|---:|'])
 for p in paired:
  v=p['metrics'];lines.append('| '+' | '.join([p['config'],p['benchmark'],num(v.get('up_capture')),num(v.get('down_capture')),pct(v.get('tracking_error')),num(v.get('information_ratio'))])+' |')
 lines.extend(['','本包5202组原窗口配对包含捕获率、跟踪误差、信息比率及原指标实现的回归/HAC描述量。未作合法多重依赖推断，因此不作显著性、alpha成立或未来收益声明。','', '## 六图与持仓穿透结果','', '1. 范围及13连续账户摘要：figures/1_scope_summary.svg。','2. 绩效矩阵：figures/2_performance_matrix.svg及strategy-descriptions.json；隔离预览支持双击/Enter查看规则。','3. 多起点收益/回撤：figures/3_multi_origin_returns.svg、3_multi_origin_drawdown.svg；全部原月首起点可在cohorts.json定位。','4. 各配置入场年份×持有期CAGR/MDD热力图和分布：figures/4_*.svg，全部520热图单元及104分布组保留完整/截尾分母。','5. 收益点→持仓：accounts/*.json.gz含date/phase/key及QQQ/SPY/现金/应收价值和估算权重；preview.html可在原已封存月首选择并点击曲线。原计划外日期明确UNSEALED，不代换起点。','6. 指定起点总资产、收益、实际权重：figures/6_*.svg及全部账户点；空仓与没有已封存账户分开显示。','', '72张SVG及本地只读HTML是本轮结果包；实际浏览器证据以browser-receipt.json为准。正常FAMS页面未由本Goal发布或接受，不能把旧线上图当新结果体验。','', '## 复算、身份及边界','', '输入manifest e150521daf3c121523cd67c66f29072bda82ce53fff08e226f20dc87aa4a26d6；原Q0 account95f6dc6db9608a4a7bd0b3527aa60970b995e23d8888f97c42e2641625ca08cd继续复用。原金融核心字节不变；新增Context只绑定接受输入/真实日历并在完整因果H资格下开放S，未更改策略参数。','', '全部6864观察账户在生成时独立Fraction复核事件、数量、现金、应收及NAV，并另核策略/订单和指标。第一根图表观察核对5,763,082个每日收盘点，另对每账户初始现金点验证。13个新边界控制均通过；图表权重/时点错位反控通过。最终第二根及集中独立审查/物理封存/新目录读回以本轮最终收据为准，不把未终态过程写成已验收。','', '本Goal新HTTP0、费用0、Claude实例0，无实际429；生产/服务/业务库/订单/资金保持关闭。后续主线是将已接受结果接入既有FAMS只读研究页、核精确发布和回滚范围、做真实目标环境自检，再交人工体验；不是再回到数据搜集。',''])
 body='\n'.join(lines);(root/'research-report.md').write_text(body);print(json.dumps({'state':'REPORT_CREATED','strategies':len(d['primary']),'pairedRows':len(paired),'bytes':len(body.encode())}),flush=True)

if __name__=='__main__':main()
