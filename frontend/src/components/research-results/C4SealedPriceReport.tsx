import { useEffect, useState } from 'react'
import { Alert, Spin } from 'antd'

const REPORT_URL = '/research/c4-price-90024879.html'
const REPORT_SHA256 = '90024879d6b790609d480dd5eb6e145ca2a2c4be78084b0dda4177223a160b92'
const REPORT_BYTES = 1108080

/** Read accepted bytes only. The opaque iframe cannot reach FAMS storage or its parent. */
export function C4SealedPriceReport(): JSX.Element {
  const [html, setHtml] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    let disposed = false
    const timer = window.setTimeout(() => controller.abort(), 8000)
    void (async () => {
      try {
        const response = await fetch(REPORT_URL, { signal: controller.signal, cache: 'no-cache' })
        if (!response.ok) throw new Error(`报告读取失败（HTTP ${response.status}）`)
        const bytes = await response.arrayBuffer()
        if (bytes.byteLength !== REPORT_BYTES) throw new Error('报告大小校验失败')
        const digest = await crypto.subtle.digest('SHA-256', bytes)
        const actual = Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join('')
        if (actual !== REPORT_SHA256) throw new Error('报告内容校验失败')
        if (controller.signal.aborted) throw new Error('报告读取或校验超时，请重新进入本分栏')
        if (!disposed) setHtml(new TextDecoder().decode(bytes))
      } catch (cause) {
        if (!disposed) {
          setError(controller.signal.aborted
            ? '报告读取或校验超时，请重新进入本分栏'
            : cause instanceof Error ? cause.message : '报告暂不可用')
        }
      } finally {
        window.clearTimeout(timer)
      }
    })()
    return () => {
      disposed = true
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [])

  return (
    <main className="rr-page" data-testid="c4-sealed-report-panel">
      <h1 className="rr-title">A股龙头个股研究 · 十年价格诊断</h1>
      <Alert
        type="warning"
        showIcon
        message="旧固定C4已负向结案：年化1.48%，最大回撤24.29%"
        description="以下为原封存价格诊断，不是完整现金股份或网格执行回测。新提出的政策周期选股、年化10%／回撤20%及跑赢永久组合目标尚未验证，不能由本报告推导。"
      />
      <p className="rr-subtitle">来源：1268研究结论 · 固定100池 · 2016-10-28至2026-10-28。页面仅阅读已接受结果，不运行回测或生成订单。</p>
      {error ? <Alert type="error" showIcon message="封存报告不可用" description={error} data-testid="c4-report-error" />
        : html === null ? <div role="status" style={{ padding: 24 }}><Spin /> 正在读取并校验封存报告…</div>
          : <>
            <p data-testid="c4-report-integrity" style={{ overflowWrap: 'anywhere' }}>原件SHA-256校验通过：{REPORT_SHA256}</p>
            <iframe
              title="固定C4十年价格诊断封存报告"
              data-testid="c4-report-frame"
              srcDoc={html}
              sandbox="allow-scripts allow-downloads"
              style={{ display: 'block', width: '100%', height: 'calc(100vh - 240px)', minHeight: 680, border: '1px solid #dce4ee', borderRadius: 12 }}
            />
          </>}
    </main>
  )
}
