import { prisma } from '../db/prisma.js'
import { positionAdviceService } from '../services/position/positionAdviceService.js'

process.once('message', async (message: any) => {
  try {
    const positionId = String(message?.positionId || '')
    if (!positionId) throw new Error('positionId is required')
    await positionAdviceService.getPositionAdvice(positionId, {
      useCache: true,
      forceRefresh: true,
      externalAnalysisMode: 'live',
    })
    if (process.connected) process.send?.({ ok: true, positionId })
  } catch (error) {
    if (process.connected) process.send?.({
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    })
  } finally {
    await prisma.$disconnect().catch(() => undefined)
  }
})
