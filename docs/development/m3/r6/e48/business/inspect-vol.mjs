import assert from 'node:assert/strict'

// Inspect the unredacted fields only inside the disposable test root. Never
// return amounts, names, IDs, times, raw errors, symbols or order instructions.
export function inspectVol(db, id, detail) {
  assert.equal(process.env.FAMS_PLATFORM_CANDIDATE, '1')
  assert.equal(process.env.FAMS_SQLITE_DATABASE_PATH, '/work/C/test.db')
  assert.equal(db.prepare('PRAGMA database_list').get().file, '/work/C/test.db')
  const result = db.prepare('SELECT reportJson FROM DailyReviewRun WHERE id=? AND status=?').get(id, 'completed')
  const report = JSON.parse(result.reportJson)
  assert.equal(report.reviewId, id)
  assert.equal(report.volatilityAudit.denied, detail.auditDenied)
  const r = report.reconciliation
  const facts = r?.confirmedFacts
  const ready = r?.readiness
  const tests = {
    input: ready?.requiredInputsReady === true,
    orders: ready?.ordersFullyReconciled === true,
    reconciled: r?.reconciliationStatus === 'ready',
    noFallback: !facts?.fallbackUsed,
    noBlockers: !report.blockers?.length,
    preflightClear: !report.preflight?.blockers?.length,
    noErrors: !report.errors?.length,
  }
  const failed = Object.keys(tests).filter(k => !tests[k])
  const token = v => typeof v === 'string' && /^[a-z_]{1,60}$/i.test(v) ? v : null
  const summarize = rows => (rows || []).map(v => token(v?.code || v?.type || v))
  const diagnosis = {
    denied: token(report.volatilityAudit.denied), tests, failed,
    readiness: { captures: Object.fromEntries(Object.entries(ready?.captures ?? {}).map(([k, v]) =>
      [k, { fresh: v.fresh, zeroAccepted: v.explicitZeroConfirmationAccepted }])),
      holdingsComplete: ready?.holdingsFieldsComplete, status: token(r?.reconciliationStatus),
      account: Boolean(facts?.account), positions: facts?.positions?.length },
    differences: (r?.reconciliationDifferences ?? []).map(v => [token(v.scope), token(v.severity), token(v.role), token(v.action)]),
    pending: (r?.pendingRules ?? []).map(v => token(v.status)),
    blockers: summarize(report.blockers), preflight: summarize(report.preflight?.blockers),
    errors: summarize(report.errors), activeStrategies: report.strategy?.activeStrategyVersionIds?.length,
    hasStrategyVersion: Boolean(r?.strategyState?.version),
    missingState: (r?.pendingRules ?? []).some(v => v.status === 'blocking' && v.message?.includes('ENOENT')),
    actions: report.manualOrderDrafts?.actionableOrders?.length,
    trading: report.executionBoundary?.formalTradingUnlocked, automatic: report.executionBoundary?.autoTradeUnlocked,
    create: report.executionBoundary?.canCreateOrder, released: report.oneClickWorkflow?.readyForHumanReview,
  }
  return diagnosis
}
