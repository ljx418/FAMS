import EntryResearch from './entry-research/EntryResearch'
import { attachCapitalWeights } from './CapitalWeights'
import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Card, Modal, Space, Tag, Typography } from 'antd'

const PACKET = '894bbe7c0107de285140921723f39bdb90994902cecff05ccb0feebf272b71bc'
type Identity = { publicationManifestSHA256: string; profiles: number; taskRecords: number; dataQualification: string; formalF: boolean; economicPromotionAccepted: boolean }

// Presentation adapter only. The sealed document, rule descriptions, chart series,
// account keys and economic calculations remain owned by the accepted result viewer.
const theme = `
  :root { color-scheme: light; --qqq-blue:#1d4ed8; --qqq-border:#dbe3ef; }
  body { background:transparent; color:#0f172a; font:14px/1.6 'PingFang SC','Microsoft YaHei','Helvetica Neue',Arial,sans-serif; }
  main { max-width:none; margin:0; padding:0; }
  main > h1, main > .note { display:none; }
  section { border:1px solid var(--qqq-border); border-radius:8px; padding:0 24px 20px; margin:0 0 20px; background:#fff; overflow-wrap:anywhere; }
  section > h2 { font-size:16px; font-weight:600; line-height:24px; margin:0 -24px 20px; padding:16px 24px; border-bottom:1px solid #f0f0f0; }
  h3 { font-size:16px; } p { margin:8px 0 12px; } .note { color:#64748b; font-size:13px; }
  .row { gap:12px; margin:16px 0; align-items:center; }
  .row label { display:flex; align-items:center; flex-wrap:wrap; gap:8px; color:#334155; }
  button,select,input { font:inherit; min-height:32px; border:1px solid #d9d9d9; border-radius:6px; padding:4px 11px; background:#fff; color:#0f172a; transition:border-color .15s,background .15s; }
  button:hover,select:hover,input:hover { border-color:#4096ff; } button:hover { color:var(--qqq-blue); background:#eff6ff; }
  button:focus-visible,select:focus-visible,input:focus-visible,tr:focus-visible { outline:2px solid #1677ff; outline-offset:2px; }
  #load { color:white; border-color:var(--qqq-blue); background:var(--qqq-blue); } #load:hover { background:#2563eb; }
  .strategies { gap:8px; padding:4px 0 12px; margin:8px 0; scrollbar-width:thin; }
  .strategies button { flex-shrink:0; } .strategies button[aria-pressed=true] { background:#eff6ff; color:var(--qqq-blue); border-color:#1d4ed8; }
  .filters { gap:8px 16px; padding:12px 0; } .filters label { font-size:14px; color:#334155; }
  .filters input { width:16px; height:16px; min-height:16px; accent-color:var(--qqq-blue); }
  .table-scroll { border:1px solid #f0f0f0; border-radius:6px; } table { min-width:800px; font-variant-numeric:tabular-nums; }
  th { background:#fafafa; color:#334155; font-size:13px; font-weight:600; } td,th { padding:12px 16px; border-bottom:1px solid #f0f0f0; }
  tbody tr:nth-child(even) { background:#fafcff; } tbody tr:hover { background:#eaf3ff; }
  #holdings { background:#f8fafc; border:1px solid var(--qqq-border); border-left:3px solid var(--qqq-blue); border-radius:6px; padding:16px; font-variant-numeric:tabular-nums; }
  #cohort-status { color:#475569; font-size:13px; } #error:empty,#cohort-error:empty { display:none; }
  #error:not(:empty),#cohort-error:not(:empty) { border:1px solid #ffccc7; background:#fff2f0; border-radius:6px; padding:12px; color:#b91c1c; }
  .plot { margin:16px 0; } .qqq-metrics { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; margin:16px 0; }
  .qqq-metrics > div { background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; padding:12px 16px; min-width:0; }
  .qqq-metrics dt { color:#64748b; font-size:13px; } .qqq-metrics dd { margin:6px 0 0; font-size:20px; font-weight:600; color:#0f172a; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
  @media(max-width:600px) { section { padding:0 12px 12px; margin-bottom:16px; } section > h2 { margin:0 -12px 16px; padding:12px; } .qqq-metrics { grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; } .qqq-metrics > div { padding:10px; } .qqq-metrics dd { font-size:18px; } td,th { padding:10px 12px; } .row label { width:100%; } }
`

function adapt(frame: HTMLIFrameElement, showRule: (rule: {title: string; text: string} | null) => void, onHeight: (height: number) => void) {
  const doc = frame.contentDocument
  const win = frame.contentWindow as (Window & { fixedPreview?: any }) | null
  if (!doc || !win || win.location.origin !== location.origin) throw Error('研究视图来源不符')
  const main = doc.querySelector('main')
  const fitHeight = () => {
    const natural = main?.getBoundingClientRect().height
    if (natural != null && Number.isFinite(natural) && natural >= 0 && natural <= 60000) onHeight(Math.max(500, Math.ceil(natural)))
  }
  const heightObserver = new ResizeObserver(fitHeight)
  if (main) heightObserver.observe(main)
  const summaryNote = doc.querySelector('#figure1 .note')
  const originalSummaryNote = summaryNote?.textContent || ''
  if (summaryNote) summaryNote.textContent = '单击查看该策略摘要指标；双击按钮或查看所选策略说明打开规则。第6区独立多选资金权重对比策略。'
  const style = doc.createElement('style')
  style.dataset.qqqTheme = 'fams'
  style.textContent = theme
  doc.head.append(style)
  let stopped = false, scheduled = 0, timer = 0, observer: MutationObserver | undefined
  let disposeWeights: (() => void) | undefined
  const themed = new Map<any, () => void>()
  const font = "'PingFang SC','Microsoft YaHei','Helvetica Neue',Arial,sans-serif"
  const format = (v: unknown, percent = false) => v == null ? '—' : percent ? `${(Number(v) * 100).toFixed(2)}%` : Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })
  let focus = 'Q0'
  function metrics() {
    const d = win?.fixedPreview?.data
    if (!d) return
    let panel = doc!.getElementById('qqq-metrics')
    if (!panel) {
      panel = doc!.createElement('dl'); panel.id = 'qqq-metrics'; panel.className = 'qqq-metrics'
      panel.setAttribute('aria-label', '所选策略回测指标')
      doc!.getElementById('summary')?.before(panel)
    }
    const m = d.primary.find((r: any) => r.config === focus)?.metrics
    if (!m) return
    panel.replaceChildren()
    for (const [label, value] of [
      ['初始本金 · USD', '5,000'], ['期末资产 · USD', format(m.final_total_nav)],
      ['年化收益 · CAGR', format(m.cagr, true)], ['最大回撤', format(m.mdd, true)],
      ['最大水下自然日', format(m.max_observed_underwater_calendar_days)], ['Sharpe · rf=0', format(m.sharpe_rf0)],
      ['Sortino · MAR=0', format(m.sortino_mar0)], ['Calmar', format(m.calmar)],
    ]) {
      const cell = doc!.createElement('div'), dt = doc!.createElement('dt'), dd = doc!.createElement('dd')
      dt.textContent = label; dd.textContent = value; cell.append(dt, dd); panel.append(cell)
    }
    panel.dataset.strategy = focus
    doc!.querySelectorAll<HTMLButtonElement>('#strategies button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.strategy === focus)))
  }
  function appearance() {
    if (stopped || !win?.fixedPreview) return
    for (const [id, chart] of win.fixedPreview.charts as Map<string, any>) {
      if (id.startsWith('weights-detail:')) continue
      // setOption updates labels/fonts only; the accepted series/dataset stay intact.
      if (!themed.has(chart)) {
        const apply = () => {
          if (stopped || chart.isDisposed()) return
          const option = chart.getOption(), patch: any = {}
          if (option.textStyle?.fontFamily !== font) Object.assign(patch, { textStyle: { fontFamily: font, color: '#334155' }, title: { textStyle: { fontFamily: font, fontSize: 14, color: '#0f172a' } }, tooltip: { textStyle: { fontFamily: font, fontSize: 13 } } })
          if (id === 'heat' && option.series?.[0]?.label?.show !== (frame.clientWidth >= 720)) patch.series = [{ label: { show: frame.clientWidth >= 720 } }]
          if (Object.keys(patch).length) chart.setOption(patch)
        }
        chart.on('finished', apply); themed.set(chart, apply)
      }
      themed.get(chart)?.()
    }
    metrics()
  }
  function schedule() {
    if (stopped) return
    cancelAnimationFrame(scheduled); scheduled = requestAnimationFrame(appearance)
  }
  const click = (event: Event) => {
    const target = event.target as HTMLElement | null
    const button = target?.closest<HTMLButtonElement>('#strategies button')
    if (button?.dataset.strategy) focus = button.dataset.strategy
    schedule()
  }
  // A keyboard event in the child document does not bubble to an AntD modal in
  // its parent. Relay Escape even during the modal's initial focus transition.
  const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') showRule(null) }
  const dialog = doc.getElementById('rule-dialog') as HTMLDialogElement | null
  observer = new MutationObserver(() => {
    if (!dialog?.open || stopped) return
    showRule({ title: doc.getElementById('rule-title')?.textContent || '策略说明', text: doc.getElementById('rule-text')?.textContent || '' })
    dialog.close()
  })
  if (dialog) observer.observe(dialog, { attributes: true, attributeFilter: ['open'] })
  doc.addEventListener('click', click); doc.addEventListener('change', schedule); doc.addEventListener('keydown', escape); window.addEventListener('resize', schedule)
  // The accepted viewer publishes fixedPreview only after all initial accounts load.
  timer = window.setInterval(() => { if (win?.fixedPreview) { clearInterval(timer); disposeWeights = attachCapitalWeights(doc, win); schedule() } }, 100)
  return () => {
    stopped = true; heightObserver.disconnect(); if (summaryNote) summaryNote.textContent = originalSummaryNote; disposeWeights?.(); cancelAnimationFrame(scheduled); clearInterval(timer); observer?.disconnect()
    doc.removeEventListener('click', click); doc.removeEventListener('change', schedule); doc.removeEventListener('keydown', escape); window.removeEventListener('resize', schedule)
    style.remove(); for (const [chart, apply] of themed) chart.off('finished', apply); themed.clear()
  }
}

export default function UsIndexResearchPage() {
  const frame = useRef<HTMLIFrameElement>(null)
  const cleanup = useRef<(() => void) | undefined>()
  const [identity, setIdentity] = useState<Identity | null>(null)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const [height, setHeight] = useState(1000)
  const [ready, setReady] = useState(false)
  const [rule, setRule] = useState<{title: string; text: string} | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    cleanup.current?.(); cleanup.current = undefined
    setIdentity(null); setError(''); setReady(false); setRule(null)
    fetch('/api/qqq-fixed/identity', { signal: controller.signal, cache: 'no-store' })
      .then(async response => { if (!response.ok) throw Error('封存结果服务暂不可用'); return response.json() })
      .then((data: Identity) => {
        if (data.publicationManifestSHA256 !== PACKET || data.profiles !== 13 || data.taskRecords !== 7813 || data.formalF !== false || data.economicPromotionAccepted !== false) throw Error('结果身份不符，已停止展示')
        if (!controller.signal.aborted) setIdentity(data)
      })
      .catch(e => { if (!controller.signal.aborted) setError(String(e.message || e)) })
    return () => { controller.abort(); cleanup.current?.(); cleanup.current = undefined }
  }, [version])
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow) return
      if (event.data?.type !== 'qqq-fixed-view' || !Number.isFinite(event.data.height) || event.data.height < 500 || event.data.height > 60000) return
      const natural = frame.current?.contentDocument?.querySelector('main')?.getBoundingClientRect().height
      setHeight(Math.ceil(natural != null && Number.isFinite(natural) && natural > 0 && natural <= 60000 ? Math.max(500, natural) : event.data.height)); setReady(event.data.ready === true)
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [])
  return <section aria-label="美股指数研究封存结果" data-testid="qqq-fixed-results" data-packet={identity?.publicationManifestSHA256} data-ready={ready ? 'true' : 'false'} style={{ minWidth: 0 }}>
    <Card style={{ marginBottom: 20 }} title="美股指数研究 · 固定规则回测" extra={<Tag color="blue">Research R</Tag>}>
      <Typography.Paragraph type="secondary">2016—2025 · 同本金 5,000 USD · 13 个固定配置 · 已封存结果</Typography.Paragraph>
      <Alert showIcon type="warning" message="六个候选均未满足全部预注册主门条件，尚未晋升" description="本页展示历史研究结论。期限不足与缺失样本单独显示，不填零、不当空仓；正式 F 与交易运行尚未开放。" />
      <Space wrap style={{ marginTop: 16 }}>
        <Button href="/api/qqq-fixed/report" download="QQQ固定规则研究报告.md">下载完整研究报告</Button>
        <Button onClick={() => setVersion(v => v + 1)}>重新连接封存结果</Button>
      </Space>
    </Card>
    <EntryResearch />
    {error && <Alert showIcon type="error" message={error} description="没有切换到旧结果，也没有将缺失数据解释为空仓。" />}
    {!identity && !error && <Card loading aria-label="正在核验封存结果身份" />}
    {identity && !error && <iframe key={version} ref={frame} title="QQQ固定13配置六图研究结果" src="/qqq-fixed/preview.html" sandbox="allow-scripts allow-same-origin allow-downloads" onLoad={() => {
      cleanup.current?.()
      try { if (frame.current) cleanup.current = adapt(frame.current, setRule, setHeight) }
      catch (e) { setReady(false); setError(e instanceof Error ? e.message : '研究视图样式加载失败') }
    }} style={{ display: 'block', width: '100%', height, border: 0, minWidth: 0 }} scrolling="no" />}
    <Modal title={rule?.title} open={Boolean(rule)} onCancel={() => setRule(null)} footer={<Button onClick={() => setRule(null)}>关闭</Button>} destroyOnClose>
      <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', lineHeight: 1.8 }}>{rule?.text}</Typography.Paragraph>
    </Modal>
  </section>
}
