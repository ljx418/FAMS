// Windows-only, independent capability probe. No business data or service startup.
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import path from 'node:path'
import {registerHooks} from 'node:module'
import {pathToFileURL} from 'node:url'
import {neutralPins, withLocalSummary, checkLocalPayload, checkDraftPayload} from './local-summary.mjs'
import {draftScenario, expectedDraft} from './draft-sample.mjs'
import {fullDraft, fullScenario} from './draft-capacity.mjs'

const backend = path.resolve('backend')
const service = 'dist/services/review/dailyReviewSynthesisService.js'
const files = new Map([
  [service, '6ae0d4dc98676f4a4929248497ea1186ece29d523663e76bae7a46473b0c5288'],
  ['dist/config/llmConfig.js', '8eaec2a6ad7be1d3848db926d24df91e0adc1f5d49abce21a9d70374972c497d'],
  ['node_modules/axios/package.json','c697baca1c479e062096482306d9988414a06b760e4c3c6d8a9dda573a1256c4'],
  ['node_modules/zod/package.json','70eedbe34fd52385a4ae2f3e5759b19682189f0118ea73a6e7c32c677f61668e'],
])
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const invalid = code => ({ok:false,code})
const scenario = {
  strategyAssessment:{status:'isolated_contract_check'},
  decisionSummary:{portfolioActionSummary:{
    account:'alipay', sourceSnapshot:{reconciliation:'unknown'},
    allocation:{classificationStatus:'unknown'}, tradeDrafts:[],
    executionBoundary:{
      formalTradingUnlocked:false, autoTradeUnlocked:false,
      canCreateOrder:false, orderCreateAllowed:false,
    },
  }},
  attentionCandidates:[], assets:[],
}

async function main() {
  const mode = process.argv[2]
  if (process.argv.length !== 3 ||
      !['--check','--native-once','--check-draft','--draft-once','--check-six','--six-once'].includes(mode)) return invalid('ARGUMENT')
  const six = mode==='--check-six' || mode==='--six-once'
  const draft = six ? fullDraft : mode==='--check-draft' || mode==='--draft-once'
  const checkOnly = mode==='--check' || mode==='--check-draft' || mode==='--check-six'
  if (process.platform !== 'win32' || process.version !== 'v24.15.0' ||
      !process.permission || process.permission.has('fs.write', backend) ||
      process.permission.has('child') || process.permission.has('worker') ||
      process.permission.has('fs.read', path.join(backend,'.env')) ||
      (!checkOnly && !/^[a-f0-9]{64}$/.test(process.env.FAMS_PROBE_LOCAL_TOKEN || '')) ||
      Object.keys(process.env).some(k => k !== 'FAMS_PROBE_LOCAL_TOKEN' &&
        !/^(systemroot|windir|path|os|systemdrive)$/i.test(k))) {
    return invalid('PROCESS_SCOPE')
  }
  const modules = new Map()
  for (const [name,digest] of files) {
    const file = path.join(backend,name)
    const raw = readFileSync(file)
    // The retained build removed the source map trailer. Only original C84 bytes may execute.
    const bytes = name.endsWith('.js') && sha(raw) !== digest ?
      Buffer.concat([raw,Buffer.from('//# sourceMappingURL='+path.basename(file)+'.map')]) : raw
    if (sha(bytes) !== digest) return invalid('ARTIFACT_MISMATCH')
    if (name.endsWith('.js')) modules.set(pathToFileURL(file).href,bytes)
  }
  const loaded = new Set()
  const hooks = registerHooks({
    load(url, context, next) {
      if (!modules.has(url)) return next(url,context)
      loaded.add(url)
      return {format:'module',source:modules.get(url),shortCircuit:true}
    },
  })
  let original
  try { original = await import(pathToFileURL(path.join(backend, service)).href) }
  finally { hooks.deregister() }
  if (loaded.size !== 2) return invalid('UNVERIFIED_LOAD')
  let accepted = false
  let refused = false
  async function invoke({baseUrl,apiKey,model}) {
    const vars = {
      FAMS_LLM_BASE_URL:baseUrl, FAMS_LLM_API_KEY:apiKey, FAMS_LLM_MODEL:model,
      FAMS_LLM_PROVIDER:'openai_compatible', FAMS_LLM_TIMEOUT_MS:'90000',
      FAMS_CHAT_LLM_ENABLED:'true', FAMS_DAILY_REVIEW_LLM_ENABLED:'true',
    }
    Object.assign(process.env, vars)
    try {
      const ready = original.getDailyReviewLlmReadiness()
      if (!ready.enabled || !ready.configured || ready.model!==model || ready.provider!==vars.FAMS_LLM_PROVIDER ||
          ready.failoverAvailable || ready.maximumAttempts!==1) throw new Error('UNAVAILABLE')
      const result = await original.dailyReviewSynthesisService.synthesize(six ? fullScenario() : draft ? draftScenario() : scenario)
      refused = result.status!=='available' && result.attemptCount===1 &&
        result.providerAttempts?.[0]?.httpStatus===400 && result.providerAttempts[0].outcome==='failed'
      accepted = result.schemaVersion==='fams.daily-review-llm-synthesis.v1' &&
        [result.headline,result.overview].every(v => typeof v==='string' && v.trim() && !/待填写|[0-9]/.test(v)) &&
        Array.isArray(result.orderExplanations) && result.orderExplanations.length===0 &&
        Array.isArray(result.attentionSummaries) &&
        result.attentionSummaries.length===(six ? fullDraft.expected.length : draft ? expectedDraft.length : 0)
      return result
    } finally { for (const key of Object.keys(vars)) delete process.env[key] }
  }
  if (checkOnly) {
    const result = draft ? await checkDraftPayload(invoke, true, draft) : await checkLocalPayload(invoke)
    if (result.code!==(draft ? 'DRAFT_PAYLOAD_HELD' : 'NEUTRAL_PAYLOAD_HELD')) return result
    if (!refused || accepted) return invalid('REJECTION_NOT_VERIFIED')
    return {ok:true,mode:'contract-only',httpStatus:400,providerCalls:0}
  }
  const result = draft ? await checkDraftPayload(invoke, false, draft) : await withLocalSummary(neutralPins,invoke)
  if (!result.ok) return result
  if (!accepted) return invalid('INCOMPLETE_SUMMARY')
  return {...result,mode:six ? 'synthetic-six' : draft ? 'synthetic-draft' : 'neutral-only',actualWorkflow:false}
}

const report = await main().catch(error => invalid(
  error?.code==='ERR_ACCESS_DENIED' ? 'READ_SCOPE' :
  error?.code==='ERR_MODULE_NOT_FOUND' ? 'MODULE_NOT_FOUND' : 'EXECUTION_FAILED'))
console.log(JSON.stringify(report))
process.exitCode = report.ok ? 0 : 1
