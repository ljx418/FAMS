import React from 'react'
import { createRoot } from 'react-dom/client'
import { SealedReviews } from '../C/frontend/src/components/review/SealedReviews'

const history = ['P1', 'P2', 'V1'].map(id => ({
  id, generatedAt: '2026-01-02T00:00:00Z', status: 'completed',
}))
createRoot(document.getElementById('root')!).render(
  <SealedReviews base={location.origin} history={history} reviewId="P1" />
)
