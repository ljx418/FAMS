import { verifyCashAction, type CashActionCandidate, type VerifiedCashAction } from './verifiedCashActions.js'

type Entitlement = { action: VerifiedCashAction; quantity: number; groupId: string; recognized: boolean; settled: boolean }
// Multiple fiscal-period distributions may share one ex-date. Preserve them;
// never merge differing cash amounts or identify an event only by ex-date.
const eventKey = (x: CashActionCandidate) => `${x.symbol}/${x.exDate}/${x.recordDate}/${x.cashPerShare}/${x.bonusSharesPerShare}`
/** Research ledger: net cash uses an explicit 20% maximum-tax reserve, not an
 * asserted actual personal tax rate. Receipt is end-of-day, spendable next day.
 * Unknown held events abort instead of silently omitting dividend/split cash. */
export class CashActionLedger {
  private entitlements: Entitlement[] = []
  private observed = new Set<string>()
  readonly audit: Array<Record<string, unknown>> = []
  constructor(private actions: CashActionCandidate[], readonly taxReserveRate: number) {
    if (!Number.isFinite(taxReserveRate) || taxReserveRate < 0 || taxReserveRate > 1) throw new Error('Invalid tax reserve')
    const keys = actions.map(eventKey)
    if (new Set(keys).size !== keys.length) throw new Error('Duplicate source corporate action')
  }
  recordClose(date: string, holdings: Map<string, { qty: number; groupId: string }>) {
    for (const candidate of this.actions.filter(x => x.recordDate === date)) {
      const key = eventKey(candidate)
      if (this.observed.has(key)) continue
      const h = holdings.get(candidate.symbol)
      if (h && h.qty > 0) {
        const action = verifyCashAction(candidate)
        if (!action || action.bonusSharesPerShare !== 0) throw new Error(`Unverified held corporate action: ${key}; record=${date}`)
        if (action.noticeDate > date) throw new Error(`Corporate action notice not yet available: ${key}`)
        this.entitlements.push({ action, quantity: h.qty, groupId: h.groupId, recognized: false, settled: false })
        this.audit.push({ type: 'record', date, symbol: action.symbol, quantity: h.qty })
      }
      this.observed.add(key)
    }
  }
  open(date: string, holdings: Map<string, { qty: number }>) {
    for (const a of this.actions.filter(x => x.exDate === date && !x.recordDate)) {
      if ((holdings.get(a.symbol)?.qty || 0) > 0) throw new Error(`Missing corporate action record date: ${a.symbol}/${date}`)
    }
    for (const e of this.entitlements) if (!e.recognized && e.action.exDate <= date) {
      e.recognized = true
      this.audit.push({ type: 'receivable', date, symbol: e.action.symbol, gross: e.quantity * e.action.cashPerShare, taxReserve: e.quantity * e.action.cashPerShare * this.taxReserveRate })
    }
  }
  receivable(groupId?: string) {
    return this.entitlements.filter(e => e.recognized && !e.settled && (!groupId || e.groupId === groupId))
      .reduce((sum, e) => sum + e.quantity * e.action.cashPerShare * (1 - this.taxReserveRate), 0)
  }
  settleClose(date: string): Array<{ groupId: string; amount: number }> {
    return this.entitlements.filter(e => e.recognized && !e.settled && e.action.payoutDate <= date).map(e => {
      e.settled = true
      const amount = e.quantity * e.action.cashPerShare * (1 - this.taxReserveRate)
      this.audit.push({ type: 'cash_close', date, symbol: e.action.symbol, amount, scheduledPayoutDate: e.action.payoutDate })
      return { groupId: e.groupId, amount }
    })
  }
}
