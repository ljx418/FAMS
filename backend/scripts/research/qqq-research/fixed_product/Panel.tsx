import { useEffect, useRef, useState } from 'react'
import { Alert, Button, Space } from 'antd'

const PACKET = '894bbe7c0107de285140921723f39bdb90994902cecff05ccb0feebf272b71bc'
type Identity = { publicationManifestSHA256: string; profiles: number; taskRecords: number; dataQualification: string; formalF: boolean; economicPromotionAccepted: boolean }

export default function UsIndexResearchPage() {
  const frame = useRef<HTMLIFrameElement>(null)
  const [identity, setIdentity] = useState<Identity | null>(null)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const [height, setHeight] = useState(1000)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    setIdentity(null); setError(''); setReady(false)
    fetch('/api/qqq-fixed/identity', { signal: controller.signal, cache: 'no-store' })
      .then(async response => { if (!response.ok) throw Error('封存结果服务暂不可用'); return response.json() })
      .then((data: Identity) => {
        if (data.publicationManifestSHA256 !== PACKET || data.profiles !== 13 || data.taskRecords !== 7813 || data.formalF !== false || data.economicPromotionAccepted !== false) throw Error('结果身份不符，已停止展示')
        if (!controller.signal.aborted) setIdentity(data)
      })
      .catch(e => { if (!controller.signal.aborted) setError(String(e.message || e)) })
    return () => controller.abort()
  }, [version])
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== frame.current?.contentWindow) return
      if (event.data?.type !== 'qqq-fixed-view' || !Number.isFinite(event.data.height) || event.data.height < 500 || event.data.height > 60000) return
      setHeight(Math.ceil(event.data.height)); setReady(event.data.ready === true)
    }
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [])
  return <section aria-label="美股指数研究封存结果" data-testid="qqq-fixed-results" data-packet={identity?.publicationManifestSHA256} data-ready={ready ? 'true' : 'false'} style={{ minWidth: 0 }}>
    <Alert showIcon type="info" message="QQQ固定规则研究 · Research R · 尚未晋升" description="2016—2025，13个固定配置。六个候选均未满足全部预注册主门条件；图表用于历史研究。期限不足与缺失样本单独显示，不填零、不当空仓。" />
    <Space wrap style={{ margin: '16px 0' }}>
      <Button href="/api/qqq-fixed/report" download="QQQ固定规则研究报告.md">下载完整研究报告</Button>
      <Button onClick={() => setVersion(v => v + 1)}>重新连接封存结果</Button>
    </Space>
    {error && <Alert showIcon type="error" message={error} description="没有切换到旧结果，也没有将缺失数据解释为空仓。" />}
    {!identity && !error && <p role="status">正在核验封存结果身份…</p>}
    {identity && <iframe key={version} ref={frame} title="QQQ固定13配置六图研究结果" src="/qqq-fixed/preview.html" sandbox="allow-scripts allow-same-origin allow-downloads" style={{ display: 'block', width: '100%', height, border: 0, minWidth: 0 }} scrolling="no" />}
  </section>
}
