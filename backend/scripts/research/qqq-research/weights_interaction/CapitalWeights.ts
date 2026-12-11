// Presentation of sealed daily observations only. No strategy or ledger computation.
export type Point = { date: string; phase: string; nav: string | number; cash: string | number; receivable: string | number; equityWeight: number; cashWeight: number; receivableWeight: number; holdings: { symbol: string; name: string; value: string | number; weight: number }[] }
export type Account = { key: string; config: string; entry: string; status: string; points: Point[] }
export const pointLabel = (p: Point) => p.date + (p.phase === 'INITIAL_CASH' ? ' · 0 入场前' : ' · 1 收盘')
export function observation(a: Account, label: string) {
  const index = a.points.findIndex(p => pointLabel(p) === label)
  return index < 0 ? null : { index, point: a.points[index] }
}

export function attachCapitalWeights(doc: Document, win: any) {
  const api = win.fixedPreview
  const section = doc.getElementById('figure6')!
  if (!api || !section || doc.getElementById('qqq-weight-controls')) throw Error('权重视图初始化身份错误')
  const oldWeights = doc.getElementById('weights')!
  const priorHidden = oldWeights.hidden
  oldWeights.hidden = true
  const root = doc.createElement('div'); root.id = 'qqq-weight-controls'
  const style = doc.createElement('style')
  style.textContent = '#qqq-weight-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,420px),1fr));gap:16px;margin:16px 0}.qqq-weight-card{min-width:0;border:1px solid #dbe3ef;border-radius:6px;padding:8px}.qqq-weight-card .plot{height:300px;margin:0}#qqq-weight-controls select{max-width:100%}#qqq-weight-controls .table-scroll{margin:12px 0}#qqq-weight-controls table{font-variant-numeric:tabular-nums}#qqq-weight-status{color:#64748b;font-size:13px}'
  root.append(style)
  const fieldset = doc.createElement('fieldset'); fieldset.style.border = '0'; fieldset.style.padding = '0'
  const legend = doc.createElement('legend'); legend.textContent = '选择资金权重对比策略'; legend.style.fontWeight = '600'; fieldset.append(legend)
  const filters = doc.createElement('div'); filters.className = 'filters'; filters.id = 'qqq-weight-strategy-filter'; fieldset.append(filters)
  const controls = new Map<string, HTMLInputElement>()
  for (const profile of api.data.profiles) {
    const label = doc.createElement('label'), checkbox = doc.createElement('input')
    checkbox.type = 'checkbox'; checkbox.value = profile.config; checkbox.setAttribute('aria-label', '资金权重策略 ' + profile.config)
    label.append(checkbox, doc.createTextNode(profile.config)); filters.append(label); controls.set(profile.config, checkbox)
    checkbox.onchange = () => {
      const original = originalInput(profile.config)
      if (!original) return
      original.checked = checkbox.checked; original.dispatchEvent(new win.Event('change', { bubbles: true }))
    }
  }
  const presets = doc.createElement('div'); presets.className = 'row'
  for (const [id, text, wanted] of [['all', '全选策略', api.data.profiles.map((p: any) => p.config)], ['default', '恢复默认 Q0—Q3', ['Q0', 'Q1', 'Q2', 'Q3']], ['none', '清空选择', []]] as [string, string, string[]][]) {
    const button = doc.createElement('button'); button.id = 'qqq-weight-' + id; button.textContent = text; button.type = 'button'
    button.onclick = () => {
      for (const [config, checkbox] of controls) { checkbox.checked = wanted.includes(config); const original = originalInput(config); if (original) original.checked = checkbox.checked }
      // The accepted handler reads all checkbox states; apply each preset once.
      doc.querySelector<HTMLInputElement>('#strategy-filter input')?.dispatchEvent(new win.Event('change', { bubbles: true }))
    }
    presets.append(button)
  }
  fieldset.append(presets)
  const note = doc.createElement('p'); note.className = 'note'; note.textContent = '每个所选策略分别展示实际权重。点击资金、收益或权重图的日期位置查看同一日频时点；下拉框可区分入场前与收盘，不进行盘中插值。'
  const status = doc.createElement('p'); status.id = 'qqq-weight-status'; status.setAttribute('role', 'status')
  const dateRow = doc.createElement('label'); dateRow.className = 'row'; dateRow.textContent = '查看封存时点 '
  const dateSelect = doc.createElement('select'); dateSelect.id = 'qqq-weight-observation'; dateSelect.setAttribute('aria-label', '资金权重封存时点'); dateRow.append(dateSelect)
  const snapshot = doc.createElement('div'); snapshot.id = 'qqq-weight-snapshot'; snapshot.setAttribute('aria-live', 'polite')
  const grid = doc.createElement('div'); grid.id = 'qqq-weight-grid'
  root.append(fieldset, note, status, dateRow, snapshot, grid)
  section.insertBefore(root, doc.getElementById('capital'))
  // Keep the two original comparison curves first, then put the weight charts below.
  section.insertBefore(grid, oldWeights)
  let stopped = false, generation = 0, signature = '', frame = 0, accounts: Account[] = []
  let selectedLabel = '', inFlight = 0
  const queue: { key: string; resolve: (a: Account) => void; reject: (e: Error) => void }[] = []
  const pending = new Map<string, Promise<Account>>()
  const ownCharts = new Map<string, any>(), clickBindings = new Map<any, (event: any) => void>(), renderBindings = new Map<any, () => void>()
  function originalInput(config: string) { return Array.from(doc.querySelectorAll<HTMLInputElement>('#strategy-filter input')).find(i => i.value === config) }
  function syncFilters() { for (const [config, checkbox] of controls) checkbox.checked = Boolean(originalInput(config)?.checked) }
  function pump() {
    while (!stopped && inFlight < 3 && queue.length) {
      const task = queue.shift()!; inFlight++
      Promise.resolve().then(() => api.account(task.key)).then(task.resolve, task.reject).finally(() => { inFlight--; pending.delete(task.key); pump() })
    }
  }
  function account(key: string): Promise<Account> {
    if (!/^[a-f0-9]{64}$/.test(key)) return Promise.reject(Error('封存账户身份错误'))
    const current = pending.get(key); if (current) return current
    const promise = new Promise<Account>((resolve, reject) => queue.push({ key, resolve, reject }))
    pending.set(key, promise); pump(); return promise
  }
  function cancelQueued() { for (const task of queue.splice(0)) { pending.delete(task.key); task.reject(Error('STALE')) } }
  function clear(message: string) {
    accounts = []; selectedLabel = ''; snapshot.replaceChildren(); dateSelect.replaceChildren(); dateSelect.disabled = true
    for (const [key, chart] of ownCharts) { unbind(chart); api.charts.delete(key); chart.dispose() }
    ownCharts.clear(); grid.replaceChildren(); status.textContent = message; root.dataset.ready = 'false'
    for (const k of ['date', 'phase', 'label']) delete snapshot.dataset[k]
  }
  const pct = (v: number | null | undefined) => v == null ? '未观察' : (v * 100).toFixed(2) + '%'
  const money = (v: string | number) => Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 })
  function table(headers: string[], rows: { values: string[]; account?: Account; index?: number; point?: Point }[]) {
    const wrap = doc.createElement('div'), t = doc.createElement('table'), head = doc.createElement('thead'), body = doc.createElement('tbody'), tr = doc.createElement('tr')
    wrap.className = 'table-scroll'
    for (const h of headers) { const th = doc.createElement('th'); th.textContent = h; tr.append(th) }
    head.append(tr)
    for (const row of rows) {
      const tr = doc.createElement('tr')
      if (row.account) { tr.dataset.config = row.account.config; tr.dataset.account = row.account.key }
      if (row.point) { tr.dataset.date = row.point.date; tr.dataset.phase = row.point.phase; tr.dataset.point = String(row.index) }
      for (const value of row.values) { const td = doc.createElement('td'); td.textContent = value; tr.append(td) }
      body.append(tr)
    }
    t.append(head, body); wrap.append(t); return wrap
  }
  function selectObservation(label: string) {
    if (stopped || !accounts.length || !accounts.some(a => observation(a, label))) return
    selectedLabel = label; dateSelect.value = label; snapshot.replaceChildren(); snapshot.dataset.label = label
    const sample = accounts.map(a => observation(a, label)).find(Boolean)!
    snapshot.dataset.date = sample.point.date; snapshot.dataset.phase = sample.point.phase
    const heading = doc.createElement('strong'); heading.textContent = label + ' · 各策略实际资金权重'; snapshot.append(heading)
    snapshot.append(table(['策略', '状态', '总资产 USD', '股票权重', '现金权重', '分红应收权重'], accounts.map(a => {
      const o = observation(a, label)
      return o ? { account: a, index: o.index, point: o.point, values: [a.config, a.status, money(o.point.nav), pct(o.point.equityWeight), pct(o.point.cashWeight), pct(o.point.receivableWeight)] } : { account: a, values: [a.config, '该时点未观察', '未观察', '未观察', '未观察', '未观察'] }
    })))
    const rows: { values: string[]; account: Account; index: number; point: Point }[] = []
    for (const a of accounts) {
      const o = observation(a, label); if (!o) continue
      for (const h of [...o.point.holdings, { symbol: 'CASH.USD', name: '美元现金', value: o.point.cash, weight: o.point.cashWeight }, { symbol: 'DIVIDEND_RECEIVABLE.USD', name: '分红应收', value: o.point.receivable, weight: o.point.receivableWeight }]) rows.push({ account: a, index: o.index, point: o.point, values: [a.config, h.symbol, h.name, money(h.value), pct(h.weight)] })
    }
    snapshot.append(table(['策略', '标的代码', '名称', '金额 USD', '实际权重'], rows))
  }
  dateSelect.onchange = () => selectObservation(dateSelect.value)
  function bind(chart: any) {
    if (clickBindings.has(chart)) return
    const click = (e: any) => {
      if (stopped || !accounts.length || chart.isDisposed()) return
      if (!chart.containPixel({ gridIndex: 0 }, [e.offsetX, e.offsetY])) return
      const index = Math.round(chart.convertFromPixel({ xAxisIndex: 0 }, e.offsetX)), labels = chart.getOption().xAxis?.[0]?.data || []
      if (!Number.isFinite(index) || index < 0 || index >= labels.length) return
      selectObservation(String(labels[index]))
    }
    chart.getZr().on('click', click); clickBindings.set(chart, click)
  }
  function unbind(chart: any) { const listener = clickBindings.get(chart); if (listener && !chart.isDisposed()) chart.getZr().off('click', listener); clickBindings.delete(chart) }
  function bindSourceCharts() {
    for (const id of ['capital', 'capital-return', 'curve']) {
      const chart = api.charts.get(id); if (!chart) continue
      // The old curve handler rebinds after setOption; attach our handler after it.
      unbind(chart); bind(chart)
      if (!renderBindings.has(chart)) { chart.on('finished', schedule); renderBindings.set(chart, schedule) }
    }
  }
  function render() {
    const labels = [...new Set(accounts.flatMap(a => a.points.map(pointLabel)))].sort()
    dateSelect.replaceChildren(...labels.map(label => { const option = doc.createElement('option'); option.value = label; option.textContent = label; return option }))
    dateSelect.disabled = false
    for (const a of accounts) {
      const key = 'weights-detail:' + a.config, card = doc.createElement('div'), plot = doc.createElement('div'); card.className = 'qqq-weight-card'; plot.className = 'plot'; plot.dataset.config = a.config; plot.dataset.account = a.key; plot.setAttribute('aria-label', a.config + '实际资金权重'); card.append(plot); grid.append(card)
      const chart = win.echarts.init(plot, null, { renderer: 'svg' }); ownCharts.set(key, chart); api.charts.set(key, chart)
      chart.setOption({ animation: false, textStyle: { fontFamily: "'PingFang SC','Microsoft YaHei','Helvetica Neue',Arial,sans-serif", color: '#334155' }, title: { text: a.config + ' · 实际资金权重', textStyle: { fontSize: 14 } }, color: ['#1d4ed8', '#047857', '#b45309'], tooltip: { trigger: 'axis', confine: true }, legend: { top: 28, data: ['股票', '现金', '分红应收'] }, grid: { left: 48, right: 12, top: 65, bottom: 65 }, xAxis: { type: 'category', data: a.points.map(pointLabel), axisLabel: { formatter: (s: string) => s.slice(0, 10) } }, yAxis: { type: 'value', name: '%', min: 0, max: 100 }, dataZoom: [{ type: 'inside' }, { type: 'slider', bottom: 8 }], series: [['股票', 'equityWeight'], ['现金', 'cashWeight'], ['分红应收', 'receivableWeight']].map(([name, k]) => ({ name, type: 'line', stack: 'assets', areaStyle: { opacity: .25 }, showSymbol: false, data: a.points.map(p => (p[k as keyof Point] as number) * 100) })) })
      bind(chart)
    }
    const firstClose = accounts[0]?.points.find(p => p.phase === 'CLOSE') || accounts[0]?.points[0]
    if (firstClose) selectObservation(pointLabel(firstClose))
    status.textContent = '实际封存起投日 ' + accounts[0].entry + '；' + accounts.map(a => a.config + ': ' + a.status).join('；') + '。初始选中首个封存收盘点，点击图或选择时点可查看其他记录。'
    root.dataset.ready = 'true'
  }
  async function synchronize() {
    if (stopped) return
    syncFilters(); bindSourceCharts()
    const series = api.charts.get('capital')?.getOption().series || []
    const refs = series.map((s: any) => ({ key: String(s.id), config: String(s.name).split(' · ')[0] }))
    const next = refs.map((r: any) => r.key).join('|')
    if (next === signature) return
    signature = next; const mark = ++generation; cancelQueued(); clear(refs.length ? '正在读取所选策略的封存权重…' : '尚无所选策略的封存账户；未封存或未观察不等于空仓。')
    if (!refs.length) return
    try {
      const values: Account[] = await Promise.all(refs.map((ref: any) => account(ref.key).then(a => { if (a.key !== ref.key || a.config !== ref.config) throw Error('封存账户身份不符'); return a })))
      if (stopped || mark !== generation) return
      accounts = values; render()
    } catch (e) { if (!stopped && mark === generation) clear('资金权重读取失败：' + (e instanceof Error ? e.message : String(e))) }
  }
  function schedule() { if (stopped) return; cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { void synchronize() }) }
  const load = (e: Event) => { if ((e.target as HTMLElement)?.closest('#load')) { generation++; signature = ''; cancelQueued(); clear('正在读取新起点，旧权重明细已清空。'); schedule() } }
  const change = () => schedule()
  const resize = () => { for (const chart of ownCharts.values()) chart.resize() }
  doc.addEventListener('click', load, true); doc.addEventListener('change', change); window.addEventListener('resize', resize)
  // Source chart finished events handle asynchronous cohort completion.
  schedule()
  return () => {
    stopped = true; generation++; cancelAnimationFrame(frame); cancelQueued()
    for (const [chart, listener] of renderBindings) if (!chart.isDisposed()) chart.off('finished', listener)
    renderBindings.clear(); for (const chart of [...clickBindings.keys()]) unbind(chart)
    clear(''); oldWeights.hidden = priorHidden; doc.removeEventListener('click', load, true); doc.removeEventListener('change', change); window.removeEventListener('resize', resize); root.remove(); grid.remove()
  }
}
