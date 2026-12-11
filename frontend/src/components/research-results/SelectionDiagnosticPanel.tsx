import { useEffect, useRef, useState } from 'react'
import { fetchSelectionDiagnostic, diagnosticText as format, type SelectionDiagnosticView } from '../../services/selectionDiagnosticService'
import './selectionDiagnostic.css'

const IDS = ['r15-band6','c4-overheat-only-stock-ablation']
const name = (id: string): string => id === IDS[0] ? 'R15 原评分' : 'C4 原评分'
const years = [2021,2022,2023,2024,2025,2026]
const horizons = [5,20,60]
function Value({ value, points=false }: { value:number|null; points?:boolean }): JSX.Element {
  return <span title={value===null?'原值为空，未补0':`封存原值：${value}`} data-value={value===null?'null':String(value)}>{format(value,points)}</span>
}

export function SelectionDiagnosticPanel(): JSX.Element {
  const [data,setData] = useState<SelectionDiagnosticView|null>(null)
  const [error,setError] = useState<string|null>(null)
  const [loading,setLoading] = useState(true)
  const [nonce,setNonce] = useState(0)
  const [config,setConfig] = useState(IDS[1]!)
  const [horizon,setHorizon] = useState(20)
  const [year,setYear] = useState(2022)
  const [missingDate,setMissingDate] = useState('')
  const [rankDate,setRankDate] = useState('2021-10-28')
  const [plot,setPlot] = useState('correlation')
  const generation = useRef(0)
  useEffect(()=>{
    const current=++generation.current, controller=new AbortController()
    setData(null);setError(null);setLoading(true)
    fetchSelectionDiagnostic(controller.signal).then(value=>{if(generation.current===current){setData(value);setRankDate(value.comparison[0]!.decisionDate);setMissingDate(value.coverage.configs[0]!.missingSymbolsByDate[0]?.decisionDate??'')}})
      .catch((e:unknown)=>{if(generation.current===current&&!controller.signal.aborted)setError(e instanceof Error?e.message:String(e))})
      .finally(()=>{if(generation.current===current)setLoading(false)})
    return ()=>{controller.abort();generation.current++}
  },[nonce])
  if (loading) return <p role="status" data-testid="sd-loading">正在校验并读取五年选股诊断…</p>
  if (error!==null || data===null) return <section role="alert" className="sd-error" data-testid="sd-error"><h2>选股诊断暂不可展示</h2><p>{error??'未取得已验证数据。'}</p><button className="rr-action" onClick={()=>setNonce(x=>x+1)}>重试读取诊断</button></section>
  const metrics=data.metrics, coverage=data.coverage.configs.find(c=>c.configId===config)!
  const whole=metrics.find(m=>m.configId===config&&m.horizon===horizon&&m.decisionYear===null)!
  const annual=metrics.find(m=>m.configId===config&&m.horizon===horizon&&m.decisionYear===year)!
  const missing=coverage.missingSymbolsByDate.find(d=>d.decisionDate===missingDate)
  const rank=data.comparison.find(r=>r.decisionDate===rankDate)!
  const chartValue=(r:typeof rank):number|null=>plot==='correlation'?r.scoreRankCorrelation.value:plot==='jaccard'?r.topJaccard:r.rankChangedCount
  const chartMax=plot==='changes'?100:1, chartMin=plot==='correlation'?-1:0
  const points=data.comparison.map((r,i)=>{const y=chartValue(r);return y===null?null:`${40+i/(data.comparison.length-1)*920},${180-(y-chartMin)/(chartMax-chartMin)*150}`})
  // Nulls split the visual line; no interpolation of an unavailable observation.
  const segments:string[][]=[[]]
  for(const p of points){if(p===null)segments.push([]);else segments[segments.length-1]!.push(p)}
  return <div className="sd-panel" data-testid="sd-panel">
    <section className="sd-verdict" aria-labelledby="sd-verdict-title">
      <h2 id="sd-verdict-title">证据不足：未形成稳定的正向选股区分度</h2>
      <p>覆盖充分，但C4三个期限的平均排名IC均负，短期高分组相对股票池微正、60日为负，年度方向不稳定。未满足预注册继续门，也未满足严格停止门；不因此扩大同样本调参或网格搜索。</p>
      <p><strong>固定100只后验池 · 非PIT · 非样本外 · 重叠标签 · 费用未计</strong></p>
      <p>以下是未来复权价格标签，<strong>不是组合NAV、费用后年化或实际回撤</strong>，不能判断年化5%／回撤20%是否达标。</p>
      <small>{data.window.start} 至 {data.window.end}，1212个交易日。封存判断：{data.decision.status}</small>
    </section>

    <section className="sd-section" aria-labelledby="sd-whole-title">
      <h2 id="sd-whole-title">六个固定比较单元</h2>
      <p>每个决策日先按原评分固定上下组，再观察未来价格；表内价差是日等权观察均值，不连乘、不年化。</p>
      <div className="sd-table-scroll" tabIndex={0} aria-label="六个整体单元，可横向滚动">
        <table data-testid="sd-overall"><caption>IC为排名相关比例；价差为百分点。悬停数值可看封存原值。</caption><thead><tr><th>评分</th><th>未来交易日</th><th>平均排名IC</th><th>高分组减股票池</th><th>高分组减低分组</th><th>有效日／尾部日</th></tr></thead><tbody>
          {metrics.filter(m=>m.decisionYear===null).map(m=><tr key={`${m.configId}/${m.horizon}`}><th scope="row">{name(m.configId)}</th><td>{m.horizon}日</td><td><Value value={m.meanSpearmanIc}/></td><td><Value value={m.meanTopMinusPool} points/></td><td><Value value={m.statistics.topMinusBottom!.mean} points/></td><td>{m.statistics.spearmanIc!.validDates}／{m.tailDates}</td></tr>)}
        </tbody></table>
      </div>
    </section>

    <div className="sd-controls">
      <label>原评分配置<select aria-label="诊断评分配置" value={config} onChange={e=>setConfig(e.target.value)}>{IDS.map(id=><option key={id} value={id}>{name(id)}</option>)}</select></label>
      <label>未来标签期限<select aria-label="诊断标签期限" value={horizon} onChange={e=>setHorizon(Number(e.target.value))}>{horizons.map(h=><option key={h} value={h}>{h}个交易日</option>)}</select></label>
    </div>
    <section className="sd-section" aria-labelledby="sd-year-title">
      <h2 id="sd-year-title">年度稳定性：价格标签差热图</h2>
      <p>每格为“平均IC／高分组减股票池百分点”。2021和2026是部分年，不计四完整年度判据。点击单元查看原统计；颜色只表示价差正负。</p>
      <div className="sd-table-scroll" tabIndex={0} aria-label="年度标签热图，可横向滚动"><table data-testid="sd-annual"><thead><tr><th>决策年份</th>{horizons.map(h=><th key={h}>{h}日标签</th>)}</tr></thead><tbody>{years.map(y=><tr key={y}><th scope="row">{y}{[2021,2026].includes(y)?'（部分年）':''}</th>{horizons.map(h=>{const m=metrics.find(x=>x.configId===config&&x.horizon===h&&x.decisionYear===y)!,v=m.meanTopMinusPool;return <td key={h}><button className={`sd-cell ${v===null?'':v>0?'sd-positive':v<0?'sd-negative':''}`} aria-pressed={year===y&&horizon===h} aria-label={`${y}年${h}日统计`} onClick={()=>{setYear(y);setHorizon(h)}}><Value value={m.meanSpearmanIc}/><br/><Value value={v} points/></button></td>})}</tr>)}</tbody></table></div>
      <div className="sd-detail" data-testid="sd-annual-detail"><h3>{name(config)} · {year}{annual.partialYear?'（部分年）':''} · {horizon}日</h3><p>决策日期 {annual.decisionDates}；有效IC日 {annual.statistics.spearmanIc!.validDates}；无效IC日 {annual.statistics.spearmanIc!.invalidDates}；尾部日期 {annual.tailDates}。</p><p>平均IC <Value value={annual.meanSpearmanIc}/>；高分组减池 <Value value={annual.meanTopMinusPool} points/>；高分组减池正值日占比 <Value value={annual.statistics.topMinusPool!.positiveFraction}/>（比例）。</p></div>
    </section>

    <section className="sd-section" aria-labelledby="sd-coverage-title"><h2 id="sd-coverage-title">覆盖、尾部与缺值</h2><div data-testid="sd-coverage"><p>{name(config)}：固定母数100 × 1212 = 121200股票日期；可观察 {coverage.observableStockDatePairs}，不可观察 {coverage.missingStockDatePairs}。可评分日期 {coverage.signalAvailableDates}／1212。</p><p>{horizon}日：非尾部候选 {whole.nonTailObservablePairs}，可得标签 {whole.availableNonTailPairs}，标签覆盖 <Value value={whole.labelCoverage}/>（比例）；尾部 {whole.tailDates}日。端点零量标签 {whole.zeroVolumeEndpointLabels}个，不据此推断停牌或可执行。</p></div>
      <label>缺项决策日<select aria-label="缺项决策日" value={missingDate} onChange={e=>setMissingDate(e.target.value)}>{coverage.missingSymbolsByDate.map(d=><option key={d.decisionDate} value={d.decisionDate}>{d.decisionDate}</option>)}</select></label>
      <ul data-testid="sd-missing">{missing?.missing.map(s=><li key={s.symbol}>{s.symbol}：原引擎输入窗口不可观察（{s.reason}）</li>)??<li>该日期无缺项记录。</li>}</ul><p>未从首条价格推断正式上市日期；量单位未知。缺值不补0，未来尾部不借窗口外数据填齐。</p>
    </section>

    <section className="sd-section" aria-labelledby="sd-rank-title"><h2 id="sd-rank-title">R15与C4的排名差异</h2><p>封存平均排名相关 <Value value={data.rankComparisonSummary.meanCrossArmRankCorrelation}/>；平均高分组Jaccard <Value value={data.rankComparisonSummary.meanTopJaccard}/>；平均排名变化股票数 <Value value={data.rankComparisonSummary.meanRankChangedCount}/>。这是排名比较，不是收益。</p>
      <label>排名图指标<select aria-label="排名图指标" value={plot} onChange={e=>setPlot(e.target.value)}><option value="correlation">分数排名相关（比例）</option><option value="jaccard">高分组Jaccard（比例）</option><option value="changes">排名变化股票数（只）</option></select></label>
      <svg className="sd-rank-chart" viewBox="0 0 1000 220" role="img" aria-label={`1212日排名差异：${plot==='changes'?'排名变化股票数':'相关或重合比例'}，不是收益曲线`}><title>两原评分的排名差异，非资金曲线</title><text x="5" y="22">{chartMax}</text><text x="5" y="185">{chartMin}</text><path d="M40 30V180H960" fill="none" stroke="#94a3b8"/>{segments.filter(s=>s.length).map((s,i)=><polyline key={i} data-testid="sd-rank-line" points={s.join(' ')} fill="none" stroke="#1d4ed8" strokeWidth="1.5"/>)}<text x="40" y="210">2021-10-28</text><text x="820" y="210">2026-10-28</text></svg>
      <label>检视排名日期<select aria-label="检视排名日期" value={rankDate} onChange={e=>setRankDate(e.target.value)}>{data.comparison.map(r=><option key={r.decisionDate} value={r.decisionDate}>{r.decisionDate}</option>)}</select></label><p data-testid="sd-rank-detail">{rank.decisionDate}：共同可观察 {rank.commonObservableCount}只；排名相关 <Value value={rank.scoreRankCorrelation.value}/>；高分组重合 {rank.topOverlapCount}／并集 {rank.topUnionCount}，Jaccard <Value value={rank.topJaccard}/>；排名变化 {rank.rankChangedCount}只。</p>
    </section>

    <details className="sd-section" data-testid="sd-evidence"><summary>封存身份、原配置差异与研究限制</summary><p className="sd-hash">封存包SHA256：{data.identity.sealSha256}<br/>结果SHA256：{data.identity.resultSha256}<br/>输入规范SHA256：{data.identity.inputSpecSha256}</p><p>这是原评分投影比较，不是两完整策略仅有一个参数差异。未模拟真实持仓、费用税、公司行动及执行约束；原经济数据缺项保持，不能外推历史全市场或alpha。</p><div className="sd-table-scroll" tabIndex={0}><table><thead><tr><th>完整配置差异</th><th>R15</th><th>C4</th></tr></thead><tbody>{data.configDiff.differences.map(d=><tr key={d.key}><th>{d.key}</th><td>{d.r15Present?JSON.stringify(d.r15):'未声明'}</td><td>{d.c4Present?JSON.stringify(d.c4):'未声明'}</td></tr>)}</tbody></table></div><pre>{JSON.stringify(data.configDiff.fullConfigs,null,2)}</pre><p>研究只读；不采集、不回测、不下单、不使用资金。正常FAMS服务尚未部署本候选。</p></details>
  </div>
}
