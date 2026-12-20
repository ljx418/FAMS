// Reads pinned artifacts as bytes. No application import, request or replay.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { read } from '../performance/history/files.mjs'

const ledger = 'ce453abcebfa5cb49e211b78ba00a7610c0fa6b34aaa9e897583cc1ea90cea0e'
const prior = '5ab7a8626d00b48efdef452c680747ae9b475706243f354a508353430f8ddb73'
const file = (name, digest) => JSON.parse(read(new URL(name, import.meta.url), digest))

export function refusals() {
  const { business } = file('../release/acceptance.json','b31bade05cced781f564de307a2aa90db1ad0c2df297e81549661527c160bb2f')
  const { reports } = file('mapping-evidence.json','af67c56ea9562d124ef0b0d03d90f54108b4cf0a58369e12156f95b2b0ffb23e')
  const vol = file('vol-evidence.json','f730a71d78378afe37f43993e89fccfb0ca6d370d5cac63e164f42d06eecefdc')
  const p = [business, reports.Q8_MAPPING, reports.Q8_STORAGE]
  const alipay = p.map(r => {
    assert.equal(r.rows.sha256, ledger)
    assert.equal(r.alipay.status, 'not-started')
    assert.equal(r.alipay.extraWrites, 0)
    return { trace:r.rawSha256, tables:r.tables, refusals:r.alipay.refusedRuns, blockers:r.alipay.blockers }
  })
  assert.deepEqual(reports.Q8_STORAGE.mapping.storage, {missing:true, initialized:true, empty:true})
  assert.equal(vol.ledger, prior)
  const older = vol.pair.map(({hash, profile, v}) => ({
    trace:hash, profile, failed:v.failed, denied:v.denied, activeStrategies:v.activeStrategies, actions:v.actions,
  }))
  return {
    Q8: { ledger, alipay, broker:{ trace:business.rawSha256, ...business.broker } },
    G6: { ledger:prior, contrastOnly:older },
  }
}

// Line anchors are tied to the entire Q8 output digest. They are a source
// index, not evidence that production reached any particular branch.
const anchors = {
  "services/investment-workflow/platformWorkflowComposition.js": {
    "111": "loadNormalSources({ observation: settings.observation, facts: settings.facts, planning: settings.planning }, clock())"
  },
  "platform/account-context/normalSources.js": {
    "370": "'synthetic_control' : 'authorized_original'",
    "753": "options.syntheticControl === true"
  },
  "services/investment-workflow/twoStrategyApplicationService.js": {
    "6287": "currentAdviceReadKernel.js"
  },
  "platform/account-context/currentAdvice.js": {
    "39": "ADVICE_ACCOUNT_BINDING_UNPROVEN"
  },
  "services/investment-workflow/currentAdviceReadKernel.js": {
    "560": "CURRENT_ADVICE_QUALIFIED_LIVE_LEGS_REQUIRED",
    "665": "active?.plan.currentAdviceBinding",
    "667": "CURRENT_ADVICE_ACTIVE_PLAN_REQUIRED"
  },
  "services/review/alipayOneClickReviewService.js": {
    "289": "strict_llm_unavailable"
  },
  "services/review/brokerReviewReconciliationService.js": {
    "389": "legacyDowntrendConfigs"
  },
  "services/review/dailyReviewService.js": {
    "1133": "brokerObserveOnlyConfig()",
    "1237": "quoteFresh:"
  },
  "services/review/r4VolReport.js": {
    "54": "VOL_FACTS_REQUIRED",
    "56": "VOL_NO_ACTIVE_DRAFT"
  },
  "services/review/r4VolLedger.js": {
    "48": "WEEK_OPENING_REQUIRED",
    "175": "CALENDAR_REQUIRED",
    "178": "SESSION_REQUIRED",
    "284": "PARENT_REQUIRED"
  },
  "services/review/r4VolExecutions.js": {
    "124": "PARENT_REQUIRED"
  },
  "services/review/r4VolContinuity.js": {
    "110": "PARENT_ALREADY_OVERBOOKED"
  }
}
export function locate(w) {
  assert.equal(fs.realpathSync(w), w)
  const q8 = path.join(w,'e48/plan-a-integration/history-01')
  const exact = (file, digest) => {
    assert.equal(fs.realpathSync(file), file)
    return read(file,digest)
  }
  const rows = JSON.parse(exact(q8+'/rows.json',ledger))
  const index = []
  for (const [name, targets] of Object.entries(anchors)) {
    const matches = rows.filter(r => r.path === 'backend/dist/'+name)
    assert.equal(matches.length, 1)
    const pin = matches[0].C
    const patch = ['services/review/alipayOneClickReviewService.js','services/review/dailyReviewService.js'].includes(name)
    const base = patch ? q8+'/payload/root/build.ready' : w+'/d47/final/build.ready'
    const bytes = exact(base+'/'+name,pin.sha256)
    assert.equal(bytes.length,pin.bytes)
    const lines = bytes.toString('utf8').split('\n')
    for (const [at,text] of Object.entries(targets)) {
      assert(lines[Number(at)-1]?.includes(text), name+':'+at)
    }
    index.push({ name, source:patch ? 'increment' : 'build', sha256:pin.sha256, targets })
  }
  return index
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length,3)
  console.log(JSON.stringify({observed:refusals(), sourceOnly:locate(process.argv[2])},null,2))
}
