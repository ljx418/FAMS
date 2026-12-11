export const AUTOMATIC_REANCHOR_POLICY = 'fams.auto-reanchor.20261112.v2'
const symbols = new Set(['600276', '159851', '513770', '601127'])
const dayMs = 86400000
function weekday(date: string) { const n = new Date(date + 'T00:00:00Z').getUTCDay(); return n > 0 && n < 6 }
export function expectedCompletedWeekday(now: Date): string {
  const local = new Date(now.getTime() + 8 * 3600000)
  let date = local.toISOString().slice(0, 10)
  if (local.getUTCHours() < 16) date = new Date(Date.parse(date) - dayMs).toISOString().slice(0, 10)
  while (!weekday(date)) date = new Date(Date.parse(date) - dayMs).toISOString().slice(0, 10)
  return date
}
export function automaticReanchorDecision(input: {
  userId: string; symbol: string; reconciled: boolean; sourceVersionId: string | null;
  anchor: { price: number; asOf: string }; date: string; close: number;
  chart: Array<{ date: string; close: number }>; now: Date;
}) {
  const reject = (reason: string) => ({ eligible: false, reason, policyVersion: AUTOMATIC_REANCHOR_POLICY, age: 0, driftPercent: 0 })
  if (input.userId !== 'default' || !symbols.has(input.symbol)) return reject('policy_not_authorized')
  if (!input.reconciled || !input.sourceVersionId) return reject('confirmed_inputs_and_active_source_required')
  if (![input.anchor.price, input.close].every(n => Number.isFinite(n) && n > 0)) return reject('invalid_price')
  const anchorDate = input.anchor.asOf.slice(0, 10)
  if (input.date <= anchorDate) return reject('no_new_completed_session')
  if (input.date !== expectedCompletedWeekday(input.now)) return reject('completed_evidence_not_current')
  const rows = input.chart.filter(p => p.date > anchorDate)
  if (!rows.length || rows.at(-1)?.date !== input.date || rows.at(-1)?.close !== input.close) return reject('evidence_chart_mismatch')
  let previous = anchorDate
  let continuousSessions = 0
  for (const p of rows) {
    if (p.date <= previous || !weekday(p.date) || !Number.isFinite(p.close) || p.close <= 0) return reject('invalid_daily_sequence')
    let next = new Date(Date.parse(previous) + dayMs).toISOString().slice(0, 10)
    while (!weekday(next)) next = new Date(Date.parse(next) + dayMs).toISOString().slice(0, 10)
    continuousSessions = p.date === next ? continuousSessions + 1 : 1
    previous = p.date
  }
  const driftPercent = Math.abs(input.close / input.anchor.price - 1) * 100
  const reason = driftPercent >= 6 - 1e-9 ? 'completed_close_extreme_6pct'
    : continuousSessions >= 3 && driftPercent >= 3 - 1e-9 ? 'three_sessions_drift_3pct' : 'below_automatic_threshold'
  return { eligible: reason !== 'below_automatic_threshold', reason, policyVersion: AUTOMATIC_REANCHOR_POLICY, age: continuousSessions, driftPercent }
}
