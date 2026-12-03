import { parentPort, workerData } from 'node:worker_threads'
import { positionAdviceService } from '../position/positionAdviceService.js'

positionAdviceService.getPositionAdvice(String(workerData.positionId), {
  useCache: false,
  externalAnalysisMode: 'live',
  skipBackgroundRefresh: true,
}).then(
  (result) => parentPort?.postMessage({ ok: true, result }),
  (error) => parentPort?.postMessage({ ok: false, error: error instanceof Error ? error.message : String(error) }),
)
