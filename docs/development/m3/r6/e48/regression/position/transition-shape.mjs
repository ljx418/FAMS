import assert from 'node:assert/strict'

// Deliberately no string index signature. The fields are untrusted input, not
// hydrated service results, so the original runtime checks still decide validity.
const storedReport = `{
    schemaVersion?: unknown
    reviewId?: unknown
    status?: unknown
    priorPlanRole?: unknown
    executionEligible?: unknown
    orderCreateAllowed?: unknown
    oneClickWorkflow?: unknown
    executionBoundary?: unknown
    evidence?: { stageId?: unknown }
    allocation?: { plan?: { priceAwareExecutionPolicy?: {
      portfolioDrawdownGate?: { state?: unknown; multiplier?: unknown }
    } } }
    manualOrderDrafts?: { actionableOrders?: unknown }
  }`

export function typedReadback(source) {
  const anchor = "const data = typeof report === 'object' && report !== null ? report as Record<string, any> : {}"
  assert.equal(source.split(anchor).length, 2)
  return source.replace(anchor, anchor.replace('Record<string, any>', storedReport))
}
