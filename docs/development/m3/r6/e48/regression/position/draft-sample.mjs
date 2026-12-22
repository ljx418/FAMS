// Synthetic, non-financial input at synthesizeCurrentReview's service boundary.
// The outer capture, qualification and plan actions are deliberately not simulated.
export const draftHash = '130c3444d9aaa396012b3841635b0a2e357b52f42a9a7717b002e1b36d675658'
export const expectedDraft = Object.freeze(['999981', '999982'].map(symbol =>
  Object.freeze({symbol, evidenceRefs:Object.freeze(['screenshot_capture:r6-isolated-draft'])})))

export function draftScenario() {
  return {
    strategyAssessment: {status:'ready_for_review'},
    decisionSummary: {portfolioActionSummary:{
      account:'alipay', sourceSnapshot:{reconciliation:'exact', captureId:'r6-isolated-draft'},
      allocation:{classificationStatus:'complete'},
      tradeDrafts:expectedDraft.map(({symbol}, index) => ({
        symbol, title:symbol, action:index === 0 ? 'buy' : 'sell',
        currentState:'manual_confirmation_required', laterTrancheState:'not_applicable',
      })),
      executionBoundary:{
        formalTradingUnlocked:false, autoTradeUnlocked:false,
        canCreateOrder:false, orderCreateAllowed:false,
      },
    }},
    attentionCandidates:[], assets:[],
  }
}
