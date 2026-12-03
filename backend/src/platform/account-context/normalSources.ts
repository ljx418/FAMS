import { checkQuoteEvidence, ETF_QUOTE_MAX_AGE_MS } from '../../services/market-data/quoteEvidence.js'
import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { ancestors, assertStableTree, exactEqual, fingerprint, listFiles, parseControlJson, readBounded, relativePath, timestamp,
  type FileStamp } from '../strategy-release/validate.js'
import { dateTimeSchema,decimalSchema, fail, hash, idSchema } from './contracts.js'
import { emptyPlanningSources, planningEvidenceSchema, registrySchema, transitionPolicyRefSchema, type InstrumentMetadata, type PlanningCalendar, type PlanningEvidence,
  type PlanningSources, type Qualification, type Registry } from './industryEtfAdapter.js'
import { attachmentBindingSchema, attachmentRoles, projectAttachmentObservations } from './userAttachmentObservations.js'
import { projectObservations, type TimedObservation } from './accountObservations.js'
import { readPpStageEvidence, type VerifiedPpStage } from './ppStageEvidence.js'
import { instanceIdSchema } from './instances.js'
import { independentFundingSourceSchema,ppFundingBridgeSourceSchema,lotProfitSourceSchema,transferFundingSourceSchema,transferPartSchema,externalSpendSourceSchema,externalPaymentSourceSchema,type PpFundingBridgeClaim } from './transitionContracts.js'
import {compareTransitionCashInstants} from './contracts.js'

const KiB = 1024
const MiB = KiB * KiB
const sha = z.string().regex(/^[a-f0-9]{64}$/)
const use = z.enum(['observe_account', 'read_history', 'manual_plan', 'record_facts'])
const file = z.object({
  path: z.string(), bytes: z.number().int().positive().max(8 * MiB), sha256: sha,
  role: z.enum(['source_manifest', 'receipt', 'observation', 'reference_only', 'qualification', 'predicate',
    'predicate_result', 'check_evidence', 'engine_output', 'expected', 'registry', 'planning_input', 'pp_execution']),
}).strict()
const declarationSchema = z.object({
  schemaVersion: z.literal('fams.sb-source-use.v1'), stageId: z.literal('S-B'),
  consumerPrincipal: idSchema, userEvidenceRef: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/),
  allowedAccountIds: z.array(idSchema).min(1).max(500), allowedActions: z.array(use).min(1).max(4),
  issuedAt: z.string(), validUntil: z.string(), inputFiles: z.array(file).min(1).max(500),
}).strict()
export type FilePin = z.infer<typeof file>
export type SourcePin = {
  root: string; declarationPath: string; declarationBytes: number; declarationSha256: string
  expectedPrincipalId: string; expectedAccountIds: readonly string[]; requiredUse: z.infer<typeof use>
}
export type LoadedSources = {
  observations: ReadonlyMap<string, TimedObservation>
  planning: PlanningSources
  blocked: ReadonlyMap<string, readonly string[]>
}

const isolated = () => process.env.FAMS_PLATFORM_CANDIDATE === '1' && process.env.FAMS_RESEARCH_SANDBOX === 'platform-candidate-v1'
function stablePath(filePath: string, directory: boolean, synthetic = false): FileStamp {
  if (!path.isAbsolute(filePath) || path.normalize(filePath) !== filePath) throw Error('SOURCE_PATH_INVALID')
  ancestors(filePath)
  const stat = fs.lstatSync(filePath, { bigint: true })
  if (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1n) throw Error('SOURCE_PATH_INVALID')
  const mode = stat.mode & 0o777n
  // Permit a read-only view or a private file on a read-only mount.
  if ((!isReadOnlyMount(filePath) && !(synthetic && isolated() && filePath.startsWith('/work/')))
    || (mode !== (directory ? 0o500n : 0o400n) && mode !== (directory ? 0o700n : 0o600n))) throw Error('SOURCE_MODE_INVALID')
  return { file: filePath, fingerprint: fingerprint(stat), digest: '' }
}

function isReadOnlyMount(filePath: string) {
  const mounts = fs.readFileSync('/proc/self/mountinfo', 'utf8').trim().split('\n')
  let bestLength = -1, readOnly = false
  for (const row of mounts) {
    const fields = row.split(' ')
    const target = fields[4].replace(/\\([0-7]{3})/g, (_match, octal: string) => String.fromCharCode(parseInt(octal, 8)))
    if ((filePath === target || filePath.startsWith(target === '/' ? '/' : target + '/')) && target.length >= bestLength) {
      bestLength = target.length
      readOnly = fields[5].split(',').includes('ro')
    }
  }
  return readOnly
}

function openFixedSource(pin: SourcePin, now: Date, synthetic = false, claimBytes = (_bytes: number) => {}) {
  if ('profile' in pin && pin.requiredUse !== 'observe_account') fail('SOURCE_USE_REFUSED')
  const root = stablePath(pin.root, true, synthetic), declarationStamp = stablePath(pin.declarationPath, false, synthetic)
  const outside = path.relative(pin.root, pin.declarationPath)
  if (!outside.startsWith('../')) throw Error('SOURCE_DECLARATION_MUST_BE_EXTERNAL')
  const declarationFile = readBounded(pin.declarationPath, 64 * KiB, sha.parse(pin.declarationSha256), pin.declarationBytes)
  const declaration = declarationSchema.parse(parseControlJson(declarationFile.bytes))
  const accounts = [...declaration.allowedAccountIds].sort()
  if (declaration.consumerPrincipal !== pin.expectedPrincipalId
    || new Set(pin.expectedAccountIds).size !== pin.expectedAccountIds.length
    || !exactEqual(accounts, [...pin.expectedAccountIds].sort())
    || new Set(declaration.allowedActions).size !== declaration.allowedActions.length
    || !declaration.allowedActions.includes(pin.requiredUse)) throw Error('SOURCE_USE_REFUSED')
  const validUntil = timestamp(declaration.validUntil)
  if (!Number.isFinite(now.getTime()) || now.getTime() < timestamp(declaration.issuedAt) || now.getTime() >= validUntil)
    throw Error('SOURCE_USE_EXPIRED')
  const files = declaration.inputFiles.map(entry => entry.path).sort()
  const byteLength = declaration.inputFiles.reduce((sum, entry) => sum + entry.bytes, 0)
  if (!exactEqual(files, listFiles(pin.root)) || byteLength > 64 * MiB)
    throw Error('SOURCE_FILE_SET_INVALID')
  claimBytes(byteLength + pin.declarationBytes)
  const stamps = [root, declarationStamp, declarationFile.stamp]
  const bytes = new Map<string, { pin: FilePin; bytes: Buffer }>()
  const dirs = new Set<string>()
  for (const entry of declaration.inputFiles) {
    relativePath(entry.path)
    const filename = path.join(pin.root, entry.path)
    for (let directory = path.dirname(filename); directory !== pin.root; directory = path.dirname(directory)) {
      if (!dirs.has(directory)) { stamps.push(stablePath(directory, true, synthetic)); dirs.add(directory) }
    }
    stamps.push(stablePath(filename, false, synthetic))
    const limit = ['source_manifest', 'predicate'].includes(entry.role) ? 64 * KiB
      : ['predicate_result', 'engine_output', 'expected'].includes(entry.role) ? MiB : 8 * MiB
    const { bytes: contents, stamp } = readBounded(filename, limit, entry.sha256, entry.bytes)
    stamps.push(stamp)
    bytes.set(entry.path, { pin: entry, bytes: contents })
  }
  return { declaration, validUntil, bytes, assertUnchanged: () => assertStableTree(pin.root, files, stamps) }
}

export function readFixedControl(filename: string, byteLength: number, digest: string, synthetic = false): unknown {
  const before = stablePath(filename, false, synthetic)
  const file = readBounded(filename, 64 * KiB, sha.parse(digest), z.number().int().positive().parse(byteLength))
  if (before.fingerprint !== file.stamp.fingerprint || stablePath(filename, false, synthetic).fingerprint !== before.fingerprint)
    throw Error('SOURCE_INPUT_CHANGED')
  return parseControlJson(file.bytes)
}

export const sourcePinSchema = z.object({
  root: z.string(), declarationPath: z.string(), declarationBytes: z.number().int().positive().max(64 * KiB),
  declarationSha256: sha, expectedPrincipalId: idSchema, expectedAccountIds: z.array(idSchema).min(1).max(500), requiredUse: use,
}).strict()

const attachmentProfileSchema = z.object({
  profile: z.literal('fams.sb-user-attachment.v1'), accountBindings: attachmentBindingSchema,
}).strict()
export const observationPinSchema = z.union([sourcePinSchema, sourcePinSchema.merge(attachmentProfileSchema)])
export type ObservationPin = SourcePin | (SourcePin & z.infer<typeof attachmentProfileSchema>)

const observationRoles = {
  'manifest.json': 'source_manifest', 'alipay.json': 'observation', 'tonghuashun.json': 'observation',
  'policies-and-assignments.json': 'observation', 'strategy-state-selected.json': 'reference_only',
  'volatility-execution.json': 'reference_only', 'canonical-bars.json': 'reference_only',
  'partial-mapping.json': 'observation', 'readback.json': 'receipt',
} as const

const strategy = z.enum(['permanent_portfolio', 'industry_etf_rotation_cn'])
const releaseIdentity = z.object({ strategyKey: strategy, releaseId: idSchema, ruleSha256: sha, registrySha256: sha.nullable() })
export const planningScopeSchema = releaseIdentity.extend({
  principalId: idSchema, accountId: idSchema, basketId: idSchema, instanceId: instanceIdSchema, policyHash: sha,
  snapshotHash: sha, assignmentHash: sha,
}).strict()
export type PlanningScope = z.infer<typeof planningScopeSchema>
export const artifactRefSchema = z.object({ ref: idSchema, path: z.string(), sha256: sha }).strict()
export type ArtifactRef = z.infer<typeof artifactRefSchema>
const externalPin = z.object({ path: z.string(), bytes: z.number().int().positive().max(64 * KiB), sha256: sha }).strict()
export const planningPinSchema = z.object({
  source: sourcePinSchema, strategyKey: strategy, manifest: artifactRefSchema,
  provenance: externalPin.optional(),
  predicate: releaseIdentity.extend({ ref: idSchema, file: externalPin }).strict().optional(),
}).strict()
export type PlanningPin = z.infer<typeof planningPinSchema>
const predicateSchema = releaseIdentity.extend({
  schemaVersion: z.literal('fams.sb-qualification-predicate.v1'),
  forwardRequirement: z.enum(['required', 'not_applicable']),
  requiredChecks: z.array(z.object({ id: idSchema, formulaRef: idSchema, evidenceKind: idSchema, ruleVersion: idSchema }).strict()).min(1).max(64),
}).strict()
// The trusted startup pin is outside the candidate and includes the identity of
// the qualification originals and the independent calculation for each instance.
const provenanceSchema = z.object({
  schemaVersion: z.literal('fams.sb-planning-provenance.v1'),
  inputKind: z.enum(['synthetic_control', 'authorized_original']),
  predicateSha256: sha, originalContract: artifactRefSchema,
  entries: z.array(z.object({
    scope: planningScopeSchema,
    checks: z.array(z.object({
      id: idSchema, runId: idSchema, evidenceAt: dateTimeSchema, original: artifactRefSchema,
      window: z.tuple([dateTimeSchema, dateTimeSchema]).nullable(),
    }).strict()).min(1),
    engine: artifactRefSchema, engineProducerRef: idSchema, emittedAt: dateTimeSchema,
    expected: artifactRefSchema, independentEvaluatorRef: idSchema, evaluatedAt: dateTimeSchema,
    input: artifactRefSchema, sourceSetSha256: sha, pp: artifactRefSchema.nullable(), registry: artifactRefSchema.nullable(),
  }).strict()).min(1).max(128),
}).strict()

const planningManifest = z.object({
  schemaVersion: z.literal('fams.sb-fixed-planning.v1'), files: z.array(file).max(499),
  entries: z.array(z.object({ scope: planningScopeSchema, input: artifactRefSchema, binding: artifactRefSchema, result: artifactRefSchema,
    engine: artifactRefSchema, expected: artifactRefSchema, registry: artifactRefSchema.nullable(), pp: artifactRefSchema.nullable() }).strict()).min(1).max(128),
}).strict()
const resultSchema = z.object({
  schemaVersion: z.literal('fams.sb-qualification-result.v1'), scope: planningScopeSchema, predicateSha256: sha,
  status: z.enum(['passed', 'failed', 'insufficient']),
  checks: z.array(z.object({ id: idSchema, status: z.enum(['passed', 'failed', 'insufficient']), artifact: artifactRefSchema }).strict()).max(64),
}).strict()
const engine = planningEvidenceSchema.shape.engineOutput.omit({ evidenceRef: true })
const outputSchema = z.object({ schemaVersion: z.literal('fams.sb-fixed-engine-output.v1'), scope: planningScopeSchema,
  planningInputSha256: sha, emittedAt: dateTimeSchema, output: engine }).strict()
const expectedSchema = z.object({ schemaVersion: z.literal('fams.sb-fixed-planning-expected.v1'), scope: planningScopeSchema,
  evaluatorRef: idSchema, evaluatedAt: dateTimeSchema, planningInputSha256: sha, output: engine, risk: planningEvidenceSchema.shape.risk,
  blockers: z.array(idSchema) }).strict()
const inputSchema = z.object({
  schemaVersion: z.literal('fams.sb-fixed-planning-input.v1'), scope: planningScopeSchema,
  facts: planningEvidenceSchema.omit({ engineOutput: true }),
  artifacts: z.object({ instruments: z.array(artifactRefSchema), quotes: z.array(artifactRefSchema),
    executionTerms: z.array(artifactRefSchema), risk: z.array(artifactRefSchema), calendars: z.array(artifactRefSchema) }).strict(),
}).strict()
export function planningInputSourceHash(artifacts: z.infer<typeof inputSchema>['artifacts']) {
  return hash(Object.fromEntries(Object.entries(artifacts).map(([key, refs]) => [key,
    [...refs].sort((left, right) => left.ref.localeCompare(right.ref))])))
}
const bindingSchema = releaseIdentity.extend({
  schemaVersion: z.literal('fams.sb-qualification-binding.v1'), scope: planningScopeSchema, id: idSchema,
  allowedAccounts: z.array(idSchema).min(1), allowedMarkets: z.array(idSchema).min(1),
  allowedCapabilities: z.tuple([z.literal('manual_plan')]),
  validFrom: dateTimeSchema, validUntil: dateTimeSchema, status: z.literal('active'),
  implementationReceipt: artifactRefSchema, researchReceipt: artifactRefSchema, humanResearchAcceptance: artifactRefSchema,
  forwardReceipt: artifactRefSchema.nullable(), forwardNotApplicableEvidence: artifactRefSchema.nullable(), independentExpected: artifactRefSchema,
}).strict()
const checkSchema = z.object({
  schemaVersion: z.literal('fams.sb-fixed-check-evidence.v1'), scope: planningScopeSchema, checkId: idSchema,
  formulaRef: idSchema, evidenceKind: idSchema, ruleVersion: idSchema, evidenceAt: dateTimeSchema,
  effectiveFrom: dateTimeSchema, effectiveUntil: dateTimeSchema, allowedMarkets: z.array(idSchema).min(1),
  runId: idSchema,
  evidence: z.discriminatedUnion('type', [
    z.object({ type: z.literal('receipt'), outcome: z.enum(['accepted', 'rejected', 'insufficient']),
      use: z.literal('manual_plan'), purpose: z.enum(['implementation', 'research', 'human_acceptance', 'forward', 'forward_not_applicable']),
      original: artifactRefSchema }).strict(),
    z.object({ type: z.literal('etf_annualized_and_drawdown'), annualizedPercent: z.number().finite(),
      maxDrawdownPercent: z.number().finite().min(0).max(100), performanceBasis: z.literal('net_after_cost'),
      windowFrom: dateTimeSchema, windowUntil: dateTimeSchema, original: artifactRefSchema }).strict(),
  ]),
}).strict()
const instrument = planningEvidenceSchema.shape.instruments.element.omit({ sourceSha256: true }).extend({
  effectiveFrom: dateTimeSchema, effectiveUntil: dateTimeSchema.nullable(),
}).strict()
const quote = planningEvidenceSchema.shape.quotes.element.omit({ sourceSha256: true })
const terms = planningEvidenceSchema.shape.executionTerms.element.omit({ evidenceRef: true })
const risk = planningEvidenceSchema.shape.risk.omit({ evidenceRefs: true })
const calendar = z.object({ market: idSchema, asOf: dateTimeSchema, validUntil: dateTimeSchema,
  latestCompleteSession: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  tradingIntervals: z.array(z.object({ opensAt: dateTimeSchema, closesAt: dateTimeSchema, sessionId: idSchema.optional() }).strict()),
}).strict()
const normalizedFact = z.object({ schemaVersion: z.literal('fams.sb-fixed-fact.v1'), scope: planningScopeSchema, fact: z.unknown() }).strict()
export type VerifiedPpFundingMetadata={
  scopeSha256:string;stageInputSha256:string;ledgerSha256:string;commonSessionsSha256:string;lookthroughSha256:string;asOf:string
  independentCash?:{cashRef:string;sourceRef:string;amount:string;artifactSha256:string}
  redemptions:readonly {identity:PpFundingBridgeClaim['redemption'];gross:string;fee:string;net:string;settledAt:string;
    sourceMarket:string;calendar:PlanningCalendar}[]
}
export type VerifiedPlanning = {
  scope: PlanningScope; inputSha256: string; outputRef: string; outputSha256: string; predicateSha256: string
  checks: readonly { id: string; ref: string; sha256: string }[]; artifactDigests: readonly [string, string][]
  pp: VerifiedPpStage | null; useValidUntil: number; engineHash: string
  ppFunding?:VerifiedPpFundingMetadata
  releaseArtifactSha256?:string; engineProducerRef?:string
  instruments: readonly InstrumentMetadata[]
  calendars: readonly (PlanningCalendar & { market: string })[]
  refs: ReadonlyMap<string, string>; registry: Registry | null; provenanceSha256: string
}
export const normalPlanningKey = (scope: PlanningScope) => hash([scope.principalId, scope.accountId, scope.instanceId, scope.releaseId, scope.policyHash, scope.snapshotHash])
export const normalPlanningBlockerKey = (principalId: string, accountId: string, strategyKey: string) => JSON.stringify([principalId, accountId, strategyKey])
export type ReadPlanningArtifact = (artifact: ArtifactRef, role: FilePin['role']) => unknown

function ppFundingMetadata(ref:ArtifactRef,scope:PlanningScope,pp:VerifiedPpStage,evidence:PlanningEvidence,
  alreadyRead:ReadonlyMap<string,{sha256:string;value:unknown}>):VerifiedPpFundingMetadata{
  const used=new Map(pp.evidenceDigests)
  const fixed=(artifact:ArtifactRef)=>{
    const item=alreadyRead.get(artifact.ref)
    if(!item||item.sha256!==artifact.sha256||used.get(artifact.ref)!==artifact.sha256)fail('PP_FUNDING_METADATA_REQUIRED')
    return item.value
  }
  const input=z.object({exposure:z.object({lookthrough:artifactRefSchema}).passthrough(),execution:z.object({
    batchLedger:artifactRefSchema,commonSessions:artifactRefSchema,openShareTerms:artifactRefSchema,freeCash:artifactRefSchema.nullable(),
  }).passthrough()}).passthrough().parse(fixed(ref))
  const body=(artifact:ArtifactRef,kind:string)=>{
    const row=z.object({schemaVersion:z.literal('fams.sb-fixed-pp-evidence.v1'),scope:planningScopeSchema,
      kind:z.literal(kind),evidence:z.unknown()}).strict().parse(fixed(artifact))
    same(row.scope,scope,'PP_STAGE_REVIEW_REQUIRED');return row.evidence
  }
  const batches=z.array(z.object({planId:idSchema,planVersion:z.number().int().positive(),planHash:sha,
    legId:idSchema,batchId:idSchema,instrumentId:idSchema,action:z.enum(['redeem','buy']),events:z.array(z.object({
      eventId:idSchema,evidenceId:idSchema,eventType:z.string(),occurredAt:dateTimeSchema,payload:z.record(z.unknown()),
    }).passthrough())}).passthrough()).parse(body(input.execution.batchLedger,'batch_ledger'))
  const common=z.object({validUntil:dateTimeSchema,policyCalendar:idSchema,sessions:z.array(z.object({date:z.string(),
    instruments:z.array(idSchema),calendars:z.array(z.object({kind:z.string(),id:idSchema,open:z.boolean(),
      opensAt:dateTimeSchema,closesAt:dateTimeSchema}).passthrough())}).passthrough())}).passthrough()
    .parse(body(input.execution.commonSessions,'common_sessions'))
  const terms=z.array(z.object({instrumentId:idSchema,channel:idSchema,market:idSchema,fundCalendar:idSchema}).passthrough())
    .parse(body(input.execution.openShareTerms,'open_share_terms'))
  const redemptions:VerifiedPpFundingMetadata['redemptions'][number][]=[]
  for(const ledger of batches.filter(row=>row.action==='redeem')){
    const fundingKey=hash(['pp-redemption',ledger.planId,ledger.planVersion,ledger.planHash,ledger.legId,ledger.batchId,ledger.instrumentId])
    const purchases=pp.purchases.filter(row=>row.fundingKey===fundingKey)
    if(!purchases.length)continue
    const settled=ledger.events.filter(row=>row.eventType==='settlement_confirmed')
    const source=terms.find(row=>row.instrumentId===ledger.instrumentId)
    if(settled.length!==1||!source)fail('PP_FUNDING_METADATA_REQUIRED')
    const event=settled[0],required=new Map<string,[string,string]>()
    for(const purchase of purchases){
      const target=terms.find(row=>row.instrumentId===purchase.instrumentId),instrument=evidence.instruments.find(row=>row.instrumentId===purchase.instrumentId)
      if(!target||!instrument)fail('PP_FUNDING_METADATA_REQUIRED')
      for(const pair of [['channel',source.channel],['market',source.market],['fund',source.fundCalendar],['policy',common.policyCalendar],
        ['channel',target.channel],['market',instrument.market],['fund',target.fundCalendar]] as Array<[string,string]>)
        required.set(hash(pair),pair)
    }
    const intervals=common.sessions.flatMap(session=>{
      if(!session.instruments.includes(ledger.instrumentId)||purchases.some(row=>!session.instruments.includes(row.instrumentId)))return []
      const rows=[...required.values()].map(([kind,id])=>session.calendars.find(row=>row.kind===kind&&row.id===id))
      if(rows.some(row=>!row?.open))return []
      const opening=Math.max(...rows.map(row=>Date.parse(row!.opensAt))),firstClose=Math.min(...rows.map(row=>Date.parse(row!.closesAt))),
        lastClose=Math.max(...rows.map(row=>Date.parse(row!.closesAt)))
      return opening<firstClose&&lastClose<=Date.parse(pp.asOf)
        ?[{sessionId:session.date,opensAt:new Date(opening).toISOString(),closesAt:new Date(lastClose).toISOString()}]:[]
    })
    redemptions.push({identity:{planId:ledger.planId,planVersion:ledger.planVersion,planHash:ledger.planHash,legId:ledger.legId,
      batchId:ledger.batchId,instrumentId:ledger.instrumentId,fundingKey,settlementEventId:event.eventId,settlementEvidenceId:event.evidenceId,
      settlementEventSha256:hash(event)},gross:decimalSchema.parse(String(event.payload.grossAmount)),
      fee:decimalSchema.parse(String(event.payload.feeAmount)),net:decimalSchema.parse(String(event.payload.netAmount)),settledAt:event.occurredAt,sourceMarket:source.market,
      calendar:{asOf:pp.asOf,validUntil:new Date(Math.min(pp.validityUntil,Date.parse(common.validUntil))).toISOString(),
        latestCompleteSession:intervals.map(row=>row.sessionId).sort().at(-1)??'',sourceRef:'pp-common:'+input.execution.commonSessions.ref+':'+fundingKey,
        sourceSha256:input.execution.commonSessions.sha256,tradingIntervals:intervals}})
  }
  const independent=input.execution.freeCash?z.object({cashRef:idSchema,cashSourceRef:z.string(),amount:decimalSchema}).passthrough()
    .parse(body(input.execution.freeCash,'independent_free_cash')):null
  return {scopeSha256:hash(scope),stageInputSha256:ref.sha256,ledgerSha256:input.execution.batchLedger.sha256,asOf:pp.asOf,
    commonSessionsSha256:input.execution.commonSessions.sha256,lookthroughSha256:input.exposure.lookthrough.sha256,redemptions,
    ...(independent&&input.execution.freeCash?{independentCash:{cashRef:independent.cashRef,sourceRef:independent.cashSourceRef,
      amount:independent.amount,artifactSha256:input.execution.freeCash.sha256}}:{})}
}

function same(left: unknown, right: unknown, code: string) {
  if (hash(left) !== hash(right)) fail(code)
}

function releaseMatches(identity: z.infer<typeof releaseIdentity>, scope: z.infer<typeof releaseIdentity>) {
  return identity.strategyKey === scope.strategyKey && identity.releaseId === scope.releaseId
    && identity.ruleSha256 === scope.ruleSha256 && identity.registrySha256 === scope.registrySha256
}

const etfRegistry = z.object({
  schemaVersion: z.literal('fams.sb-fixed-etf-registry.v1'), scope: planningScopeSchema,
  original: artifactRefSchema, effectiveFrom: dateTimeSchema, effectiveUntil: dateTimeSchema.nullable(),
  members: z.array(z.object({ symbol: idSchema, market: idSchema, cluster: idSchema,
    effectiveFrom: dateTimeSchema, effectiveUntil: dateTimeSchema.nullable() }).strict()).min(1),
}).strict()

function loadRegistry(raw: unknown, ref: ArtifactRef, scope: PlanningScope, metadata: InstrumentMetadata[],
  read: ReadPlanningArtifact, synthetic: boolean): Registry {
  const fixed = etfRegistry.parse(raw)
  same(fixed.scope, scope, 'ETF_REGISTRY_SCOPE_MISMATCH')
  // The original provider's hash definition needs a supported decoder. The available
  // fixture exercises raw-byte identity; it cannot authorize a real provider version.
  if (!synthetic) fail('ETF_ORIGINAL_REGISTRY_FORMAT_UNSUPPORTED')
  const original = z.object({ schemaVersion: z.literal('fams.sb-fixture-etf-pool.v1'), members: etfRegistry.shape.members }).strict()
    .parse(read(fixed.original, 'registry'))
  same(original.members, fixed.members, 'ETF_REGISTRY_MEMBERSHIP_REQUIRED')
  if (fixed.original.sha256 !== scope.registrySha256) fail('ETF_REGISTRY_REQUIRED')
  const members = fixed.members.map(member => {
    const matches = metadata.filter(row => row.symbol === member.symbol && row.market === member.market)
    if (matches.length !== 1 || matches[0].assetType !== 'ETF') fail('ETF_REGISTRY_MEMBERSHIP_REQUIRED')
    const row = matches[0]
    const effectiveFrom = new Date(Math.max(timestamp(row.effectiveFrom), timestamp(member.effectiveFrom), timestamp(fixed.effectiveFrom))).toISOString()
    const until = [row.effectiveUntil, member.effectiveUntil, fixed.effectiveUntil].filter((x): x is string => x !== null).map(timestamp)
    const effectiveUntil = until.length ? new Date(Math.min(...until)).toISOString() : null
    if (effectiveUntil && timestamp(effectiveFrom) >= timestamp(effectiveUntil)) fail('ETF_REGISTRY_MEMBERSHIP_REQUIRED')
    return { instrumentId: row.instrumentId, symbol: row.symbol, market: row.market, currency: row.currency, effectiveFrom, effectiveUntil }
  })
  if (new Set(members.map(member => member.instrumentId)).size !== members.length) fail('ETF_REGISTRY_MEMBERSHIP_REQUIRED')
  const { registrySha256, releaseId, ruleSha256 } = scope
  return registrySchema.parse({ registrySha256, releaseId, ruleSha256, sourceRef: ref.ref, effectiveFrom: fixed.effectiveFrom,
    effectiveUntil: fixed.effectiveUntil, members })
}

function loadPlanningBundle(pin: PlanningPin, now: Date, synthetic: boolean, claimBytes: (bytes: number) => void) {
  if (pin.source.requiredUse !== 'manual_plan') fail('SOURCE_USE_REFUSED')
  if (!pin.predicate) fail('QUALIFICATION_PREDICATE_REQUIRED')
  const fixed = openFixedSource(pin.source, now, synthetic, claimBytes)
  const { file: outside, ref: predicateRef } = pin.predicate
  if (!path.relative(pin.source.root, outside.path).startsWith('../')) fail('QUALIFICATION_PREDICATE_REQUIRED')
  claimBytes(outside.bytes)
  const predicateStamp = stablePath(outside.path, false, synthetic)
  const predicate = predicateSchema.parse(readFixedControl(outside.path, outside.bytes, outside.sha256, synthetic))
  if (!releaseMatches(pin.predicate, predicate) || predicate.strategyKey !== pin.strategyKey)
    fail('QUALIFICATION_PREDICATE_MISMATCH')
  const required = new Map(predicate.requiredChecks.map(check => [check.id, check]))
  if (required.size !== predicate.requiredChecks.length) fail('QUALIFICATION_PREDICATE_MISMATCH')
  const anchor = pin.provenance
  if (!anchor || !path.relative(pin.source.root, anchor.path).startsWith('../') || anchor.path === outside.path
    || anchor.path === pin.source.declarationPath) fail('QUALIFICATION_PROVENANCE_REQUIRED')
  claimBytes(anchor.bytes)
  const anchorStamp = stablePath(anchor.path, false, synthetic)
  const provenance = provenanceSchema.parse(readFixedControl(anchor.path, anchor.bytes, anchor.sha256, synthetic))
  if (provenance.inputKind !== (synthetic ? 'synthetic_control' : 'authorized_original')) fail('SOURCE_USE_REFUSED')
  if (provenance.predicateSha256 !== outside.sha256) fail('QUALIFICATION_PROVENANCE_MISMATCH')
  const entryAnchors = new Map(provenance.entries.map(row => [normalPlanningKey(row.scope), row]))
  if (entryAnchors.size !== provenance.entries.length) fail('QUALIFICATION_PROVENANCE_MISMATCH')
  let usedRefs = new Map<string, string>([[predicateRef, outside.sha256]])
  let alreadyRead=new Map<string,{sha256:string;value:unknown}>()
  const read: ReadPlanningArtifact = (ref, role) => {
    const entry = fixed.bytes.get(ref.path), prior = usedRefs.get(ref.ref)
    if (prior !== undefined && prior !== ref.sha256) fail('PLANNING_ARTIFACT_REF_CONFLICT')
    if (!entry || entry.pin.role !== role || entry.pin.sha256 !== ref.sha256) fail('PLANNING_ARTIFACT_BINDING_MISMATCH')
    usedRefs.set(ref.ref, ref.sha256)
    const value=parseControlJson(entry.bytes)
    alreadyRead.set(ref.ref,{sha256:ref.sha256,value});return value
  }
  // A normalized predicate may only stand for the pinned original contract.
  let originalContract: unknown
  try { originalContract = read(provenance.originalContract, 'receipt') } catch (error) {
    if (error instanceof Error && error.message === 'CONTRACT_INVALID')
      fail('QUALIFICATION_ORIGINAL_CONTRACT_FORMAT_UNSUPPORTED')
    throw error
  }
  const parsedOriginal = predicateSchema.safeParse(originalContract)
  if (!parsedOriginal.success) fail('QUALIFICATION_ORIGINAL_CONTRACT_FORMAT_UNSUPPORTED')
  same(parsedOriginal.data, predicate, 'QUALIFICATION_PROVENANCE_MISMATCH')
  const manifest = planningManifest.parse(read(pin.manifest, 'source_manifest'))
  const orderPins = (rows: FilePin[]) => rows.sort((a, b) => a.path.localeCompare(b.path))
  same(orderPins([...manifest.files]), orderPins([...fixed.declaration.inputFiles].filter(row => row.path !== pin.manifest.path)), 'SOURCE_FILE_SET_INVALID')
  const entryKeys = manifest.entries.map(row => normalPlanningKey(row.scope))
  if (entryKeys.length !== new Set(entryKeys).size) fail('PLANNING_SCOPE_DUPLICATE')
  if (!exactEqual([...entryKeys].sort(), [...entryAnchors.keys()].sort())) fail('QUALIFICATION_PROVENANCE_MISMATCH')
  const entries = []
  const rejected: Array<{ scope: PlanningScope; code: string }> = []
  for (const entry of manifest.entries) {
    const scope = entry.scope
    if (scope.principalId !== pin.source.expectedPrincipalId || !fixed.declaration.allowedAccountIds.includes(scope.accountId)
      || !releaseMatches(predicate, scope)) fail('PLANNING_SCOPE_MISMATCH')
    try {
      usedRefs = new Map([[predicateRef, outside.sha256], [provenance.originalContract.ref, provenance.originalContract.sha256]])
      alreadyRead=new Map()
      const trusted = entryAnchors.get(normalPlanningKey(scope))!
      same(trusted.scope, scope, 'QUALIFICATION_PROVENANCE_MISMATCH')
      const checkAnchors = new Map(trusted.checks.map(check => [check.id, check]))
      if (trusted.checks.length !== required.size || checkAnchors.size !== required.size) fail('QUALIFICATION_PROVENANCE_MISMATCH')
      const qualification = bindingSchema.parse(read(entry.binding, 'qualification'))
      same(qualification.scope, scope, 'PLANNING_SCOPE_MISMATCH')
      if (!releaseMatches(qualification, scope) || qualification.independentExpected.ref !== entry.expected.ref
        || qualification.independentExpected.sha256 !== entry.expected.sha256 || qualification.independentExpected.path !== entry.expected.path
        || !qualification.allowedAccounts.includes(scope.accountId)
        || qualification.allowedAccounts.some(id => !fixed.declaration.allowedAccountIds.includes(id))
        || new Set(qualification.allowedAccounts).size !== qualification.allowedAccounts.length
        || new Set(qualification.allowedMarkets).size !== qualification.allowedMarkets.length
        || timestamp(qualification.validFrom) > now.getTime() || now.getTime() >= timestamp(qualification.validUntil))
        fail('QUALIFICATION_BINDING_INVALID')
      const result = resultSchema.parse(read(entry.result, 'predicate_result'))
      same(result.scope, scope, 'PLANNING_SCOPE_MISMATCH')
      if (result.predicateSha256 !== outside.sha256 || result.status !== 'passed'
        || result.checks.length !== required.size || new Set(result.checks.map(check => check.id)).size !== required.size)
        fail('QUALIFICATION_CHECK_SET_INVALID')
      const receiptChecks = new Map<string, ArtifactRef>()
      const checks = result.checks.map(check => {
        const rule = required.get(check.id)
        if (!rule || check.status !== 'passed') fail('QUALIFICATION_CHECK_SET_INVALID')
        const record = checkSchema.parse(read(check.artifact, 'check_evidence'))
        same(record.scope, scope, 'PLANNING_SCOPE_MISMATCH')
        if (record.checkId !== rule.id || record.ruleVersion !== rule.ruleVersion || record.formulaRef !== rule.formulaRef
          || record.evidenceKind !== rule.evidenceKind || record.evidence.type !== rule.evidenceKind
          || timestamp(record.evidenceAt) > now.getTime() || timestamp(record.effectiveFrom) > now.getTime()
          || timestamp(record.effectiveUntil) <= now.getTime()
          || qualification.allowedMarkets.some(market => !record.allowedMarkets.includes(market))) fail('QUALIFICATION_CHECK_INVALID')
        const verdict = record.evidence
        const proof = checkAnchors.get(check.id)
        if (!proof || proof.runId !== record.runId || proof.evidenceAt !== record.evidenceAt)
          fail('QUALIFICATION_PROVENANCE_MISMATCH')
        same(proof.original, verdict.original, 'QUALIFICATION_PROVENANCE_MISMATCH')
        same(proof.window, verdict.type === 'receipt' ? null : [verdict.windowFrom, verdict.windowUntil],
          'QUALIFICATION_PROVENANCE_MISMATCH')
        let validUntil = timestamp(record.effectiveUntil)
        const original = read(verdict.original, 'receipt')
        if (verdict.type === 'etf_annualized_and_drawdown') {
          if (scope.strategyKey !== 'industry_etf_rotation_cn' || rule.formulaRef !== 'etf-net-cagr-gte15-mdd-lte10-v1')
            fail('QUALIFICATION_CHECK_UNSUPPORTED')
          const originalMetrics = z.object({ schemaVersion: z.literal('fams.sb-etf-economic-receipt.v1'), scope: planningScopeSchema,
            runId: idSchema, annualizedPercent: z.number().finite(), maxDrawdownPercent: z.number().finite(),
            performanceBasis: z.literal('net_after_cost'), windowFrom: dateTimeSchema, windowUntil: dateTimeSchema }).strict().parse(original)
          const { type: _type, original: _original, ...metrics } = verdict
          same(originalMetrics, { schemaVersion: 'fams.sb-etf-economic-receipt.v1', scope, runId: record.runId, ...metrics }, 'QUALIFICATION_CHECK_INVALID')
          if (timestamp(verdict.windowFrom) >= timestamp(verdict.windowUntil) || timestamp(verdict.windowUntil) > timestamp(record.evidenceAt)
            || verdict.annualizedPercent < 15 || verdict.maxDrawdownPercent > 10) fail('QUALIFICATION_CHECK_FAILED')
        } else {
          if (rule.formulaRef !== 'scoped-receipt-accepted-v1') fail('QUALIFICATION_CHECK_UNSUPPORTED')
          const originalReceipt = z.object({ schemaVersion: z.literal('fams.sb-scoped-manual-plan-receipt.v1'), runId: idSchema,
            scope: planningScopeSchema, purpose: z.string(), disposition: z.literal('accepted'), use: z.literal('manual_plan'),
            validFrom: dateTimeSchema, validUntil: dateTimeSchema, markets: z.array(idSchema).min(1),
          }).strict().parse(original)
          same(originalReceipt.scope, scope, 'PLANNING_SCOPE_MISMATCH')
          if (verdict.outcome !== 'accepted' || originalReceipt.purpose !== verdict.purpose || originalReceipt.runId !== record.runId
            || qualification.allowedMarkets.some(market => !originalReceipt.markets.includes(market))
            || timestamp(originalReceipt.validFrom) > now.getTime() || timestamp(originalReceipt.validUntil) <= now.getTime())
            fail('QUALIFICATION_CHECK_FAILED')
          if (receiptChecks.has(verdict.purpose)) fail('QUALIFICATION_CHECK_SET_INVALID')
          receiptChecks.set(verdict.purpose, verdict.original)
          validUntil = Math.min(validUntil, timestamp(originalReceipt.validUntil))
        }
        return { id: check.id, ref: check.artifact.ref, sha256: check.artifact.sha256, validUntil,
          usableFrom: Math.max(timestamp(record.evidenceAt), timestamp(record.effectiveFrom)) }
      })
      const expectedReceipts: Array<[string, ArtifactRef | null]> = [['implementation', qualification.implementationReceipt], ['research', qualification.researchReceipt],
        ['human_acceptance', qualification.humanResearchAcceptance],
        predicate.forwardRequirement === 'required' ? ['forward', qualification.forwardReceipt]
          : ['forward_not_applicable', qualification.forwardNotApplicableEvidence]]
      for (const [purpose, ref] of expectedReceipts) {
        if (!ref || !receiptChecks.has(purpose)) fail('QUALIFICATION_RECEIPT_REQUIRED')
        same(receiptChecks.get(purpose), ref, 'QUALIFICATION_RECEIPT_REQUIRED')
      }
      if ((predicate.forwardRequirement === 'required' ? qualification.forwardNotApplicableEvidence : qualification.forwardReceipt) !== null)
        fail('QUALIFICATION_BINDING_INVALID')
      const input = inputSchema.parse(read(entry.input, 'planning_input'))
      const output = outputSchema.parse(read(entry.engine, 'engine_output'))
      if (entry.engine.ref === entry.expected.ref || entry.engine.sha256 === entry.expected.sha256) fail('INDEPENDENT_EXPECTED_REQUIRED')
      const expected = expectedSchema.parse(read(entry.expected, 'expected'))
      for (const value of [input.scope, output.scope, expected.scope]) same(value, scope, 'PLANNING_SCOPE_MISMATCH')
      const facts = input.facts
      same([entry.input, entry.engine, entry.expected, entry.registry, entry.pp],
        [trusted.input, trusted.engine, trusted.expected, trusted.registry, trusted.pp], 'QUALIFICATION_PROVENANCE_MISMATCH')
      if (trusted.engineProducerRef === trusted.independentEvaluatorRef || expected.evaluatorRef !== trusted.independentEvaluatorRef
        || expected.planningInputSha256 !== entry.input.sha256 || expected.evaluatedAt !== trusted.evaluatedAt || output.emittedAt !== trusted.emittedAt
        || timestamp(expected.evaluatedAt) < timestamp(facts.asOf)) fail('INDEPENDENT_EXPECTED_REQUIRED')
      const inputRefs = Object.values(input.artifacts).flat()
      if (new Set(inputRefs.map(ref => ref.ref)).size !== inputRefs.length
        || new Set(inputRefs.map(ref => ref.path)).size !== inputRefs.length
        || planningInputSourceHash(input.artifacts) !== facts.sourceSha256 || facts.sourceSha256 !== trusted.sourceSetSha256)
        fail('PLANNING_INPUT_SOURCE_SET_MISMATCH')
      if (facts.accountId !== scope.accountId || facts.snapshotHash !== scope.snapshotHash || facts.policyHash !== scope.policyHash
        || !releaseMatches(facts, scope) || facts.qualificationId !== qualification.id || !facts.instanceScope
        || facts.instanceScope.instanceId !== scope.instanceId || facts.instanceScope.basketId !== scope.basketId
        || facts.instanceScope.assignmentHash !== scope.assignmentHash || facts.instanceScope.snapshotHash !== scope.snapshotHash
        || facts.instanceScope.policyHash !== scope.policyHash || output.planningInputSha256 !== entry.input.sha256
        || output.output.inputHash !== scope.snapshotHash || output.output.ruleSha256 !== scope.ruleSha256
        || output.output.registrySha256 !== scope.registrySha256 || timestamp(output.emittedAt) < timestamp(facts.asOf)
        || timestamp(output.emittedAt) > now.getTime()
        || timestamp(output.emittedAt) < Math.max(timestamp(qualification.validFrom), ...checks.map(row => row.usableFrom))
        || timestamp(output.emittedAt) >= Math.min(timestamp(qualification.validUntil), ...checks.map(row => row.validUntil))
        || timestamp(expected.evaluatedAt) > now.getTime() || expected.blockers.length
        || timestamp(facts.expiresAt) <= now.getTime())
        fail('ENGINE_INPUT_MISMATCH')
      same(output.output, expected.output, 'ENGINE_EXPECTED_MISMATCH')
      same(facts.risk, expected.risk, 'ENGINE_EXPECTED_MISMATCH')
      const data = (ref: ArtifactRef) => {
        const record = normalizedFact.parse(read(ref, 'planning_input'))
        same(record.scope, scope, 'PLANNING_SCOPE_MISMATCH')
        return record.fact
      }
      const instruments = input.artifacts.instruments.map(ref => ({ ...instrument.parse(data(ref)), sourceSha256: ref.sha256 }))
      const quotes = input.artifacts.quotes.map(ref => ({ ...quote.parse(data(ref)), sourceSha256: ref.sha256 }))
      const exactEtfLegs = new Set(scope.strategyKey === 'industry_etf_rotation_cn'
        ? output.output.legs.map(leg => leg.instrumentId) : [])
      if (quotes.filter(row => !exactEtfLegs.has(row.instrumentId)).some(row => timestamp(row.observedAt) > timestamp(row.publishedAt)
        || timestamp(row.publishedAt) > timestamp(output.emittedAt))) fail('ENGINE_QUOTE_PUBLICATION_MISMATCH')
      const executionTerms = input.artifacts.executionTerms.map(ref => ({ ...terms.parse(data(ref)), evidenceRef: ref.ref }))
      if (input.artifacts.risk.length !== 1) fail('RISK_INPUT_INSUFFICIENT')
      const riskRef = input.artifacts.risk[0]
      same({ ...risk.parse(data(riskRef)), evidenceRefs: [riskRef.ref] }, facts.risk, 'PLANNING_ARTIFACT_CONTENT_MISMATCH')
      same(instruments.map(({ effectiveFrom: _from, effectiveUntil: _until, ...row }) => row), facts.instruments, 'PLANNING_ARTIFACT_CONTENT_MISMATCH')
      same(quotes, facts.quotes, 'PLANNING_ARTIFACT_CONTENT_MISMATCH')
      same(executionTerms, facts.executionTerms, 'PLANNING_ARTIFACT_CONTENT_MISMATCH')
      const calendars = input.artifacts.calendars.map(ref => ({ ...calendar.parse(data(ref)), sourceRef: ref.ref, sourceSha256: ref.sha256 }))
      if (new Set(calendars.map(row => row.market)).size !== calendars.length
        || calendars.some(item => !dateTimeSchema.safeParse(item.latestCompleteSession + 'T00:00:00Z').success
          || timestamp(item.asOf) > timestamp(output.emittedAt)
          || item.tradingIntervals.some(interval => timestamp(interval.opensAt) >= timestamp(interval.closesAt)))
        || facts.instruments.some(row => !calendars.some(item => row.market === item.market) || !qualification.allowedMarkets.includes(row.market)))
        fail('MARKET_CALENDAR_REQUIRED')
      for (const instrumentId of exactEtfLegs) {
        const instrument = instruments.find(row => row.instrumentId === instrumentId)
        const legQuote = quotes.find(row => row.instrumentId === instrumentId)
        if (!instrument || !legQuote) fail('INPUT_INSUFFICIENT')
        const marketCalendar = calendars.find(item => item.market === instrument.market)
        const cutoff = timestamp(output.emittedAt)
        if (!marketCalendar || timestamp(marketCalendar.validUntil) <= cutoff) fail('MARKET_CALENDAR_REQUIRED')
        const result = checkQuoteEvidence(legQuote, marketCalendar.tradingIntervals, cutoff, ETF_QUOTE_MAX_AGE_MS)
        if (!result.ok) fail(result.code)
      }
      const evidence = planningEvidenceSchema.parse({ ...facts, engineOutput: { ...output.output, evidenceRef: entry.engine.ref } })
      const registry = scope.strategyKey === 'industry_etf_rotation_cn'
        ? entry.registry && loadRegistry(read(entry.registry, 'registry'), entry.registry, scope, instruments, read, synthetic)
        : null
      if (scope.strategyKey === 'industry_etf_rotation_cn' ? (!scope.registrySha256 || !registry || entry.pp !== null)
        : (scope.registrySha256 !== null || entry.registry !== null)) fail('ETF_REGISTRY_REQUIRED')
      const pp = scope.strategyKey === 'permanent_portfolio'
        ? readPpStageEvidence(entry.pp, scope, evidence, read, now, output.emittedAt, { scope: planningScopeSchema, artifact: artifactRefSchema }) : null
      const attached: Qualification = {
        id: qualification.id, strategyKey: scope.strategyKey, releaseId: scope.releaseId, ruleSha256: scope.ruleSha256,
        registrySha256: scope.registrySha256, implementationReceiptSha256: qualification.implementationReceipt.sha256,
        researchReceiptSha256: qualification.researchReceipt.sha256, predicateSha256: outside.sha256,
        allowedAccounts: qualification.allowedAccounts, allowedMarkets: qualification.allowedMarkets, allowedCapabilities: qualification.allowedCapabilities,
        validFrom: qualification.validFrom, validUntil: qualification.validUntil, status: 'active',
        implementationReceiptRef: qualification.implementationReceipt.ref, researchReceiptRef: qualification.researchReceipt.ref,
        forwardRequirement: predicate.forwardRequirement, forwardReceiptRef: qualification.forwardReceipt?.ref ?? null,
        forwardReceiptSha256: qualification.forwardReceipt?.sha256 ?? null,
        forwardNotApplicableEvidenceRef: qualification.forwardNotApplicableEvidence?.ref ?? null,
        humanResearchAcceptanceRef: qualification.humanResearchAcceptance.ref, humanResearchAcceptanceSha256: qualification.humanResearchAcceptance.sha256,
        predicateRef, independentExpectedRef: entry.expected.ref, independentExpectedSha256: entry.expected.sha256,
        predicateResult: { status: 'passed', formulaRef: predicateRef, requiredCheckIds: [...required.keys()].sort(),
          checks: checks.map(check => ({ id: check.id, status: 'passed', evidenceRef: check.ref })) },
      }
      if (registry) usedRefs.set(registry.sourceRef, hash(registry))
      const artifactDigests = [...usedRefs].sort((a, b) => a[0].localeCompare(b[0]))
      const verified: VerifiedPlanning = {
        scope, inputSha256: entry.input.sha256, outputRef: entry.engine.ref, outputSha256: entry.engine.sha256,
        predicateSha256: outside.sha256, checks: checks.map(({ id, ref, sha256 }) => ({ id, ref, sha256 })).sort((a, b) => a.id.localeCompare(b.id)), artifactDigests, pp,
        ...(pp&&entry.pp?{ppFunding:ppFundingMetadata(entry.pp,scope,pp,evidence,alreadyRead)}:{}),
        useValidUntil: Math.min(fixed.validUntil, timestamp(qualification.validUntil), ...checks.map(check => check.validUntil)),
        engineHash: hash(evidence.engineOutput),releaseArtifactSha256:provenance.originalContract.sha256,
        engineProducerRef:trusted.engineProducerRef,instruments, calendars, registry, refs: usedRefs, provenanceSha256: anchor.sha256,
      }
      entries.push({ verified, qualification: attached, evidence, instruments, calendars, registry })
    } catch (error) {
      if (synthetic && error instanceof z.ZodError) process.stderr.write(
        'SYNTHETIC_PLANNING_SCHEMA ' + error.issues.map(item => item.path.join('.')).join(',') + '\n')
      rejected.push({ scope, code: blocker(error, 'PLANNING_SOURCE_INVALID') })
    }
  }
  fixed.assertUnchanged()
  if (stablePath(outside.path, false, synthetic).fingerprint !== predicateStamp.fingerprint
    || stablePath(anchor.path, false, synthetic).fingerprint !== anchorStamp.fingerprint) fail('PLANNING_SOURCE_INVALID')
  return { entries, rejected }
}

function blocker(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : ''
  if (['INPUT_INSUFFICIENT', 'STALE_INPUT', 'MARKET_CLOSED'].includes(message)) return message
  return /^(?:SOURCE_USE_|QUALIFICATION_|PP_|PLANNING_|ENGINE_|ETF_|MARKET_CALENDAR_|RISK_INPUT_|INDEPENDENT_EXPECTED_|EXECUTION_TERMS_)[A-Z0-9_]+$/.test(message)
    ? message : fallback
}

const factSourceSchema = z.object({
  schemaVersion: z.literal('fams.sb-account-fact-source.v1'),
  principalId: idSchema, accountId: idSchema,
  target: z.object({ instanceId: instanceIdSchema, policyHash: sha }).strict().nullable(),
  effectiveFrom: dateTimeSchema, effectiveUntil: dateTimeSchema,
  instruments: z.array(instrument),
  executionRefs: z.array(z.object({ ref: z.string().min(1).max(4096), sha256: sha,
    factKind:z.literal('cash_transfer').optional(),snapshotSourceSetSha256:sha.optional(),
  }).strict().superRefine((row,context)=>{
    if(Boolean(row.factKind)!==Boolean(row.snapshotSourceSetSha256))context.addIssue({code:'custom',message:'TRANSFER_SOURCE_IDENTITY_REQUIRED'})
  })),
  rolePolicyRefs: z.array(z.object({ ref: z.string().min(1).max(4096), sha256: sha }).strict()),
  transitionPolicyRefs: z.array(transitionPolicyRefSchema).max(1000).optional(),
  independentFundingSources: z.array(independentFundingSourceSchema).max(1000).optional(),
  ppFundingBridges:z.array(ppFundingBridgeSourceSchema).max(1000).optional(),
  lotProfitClaims:z.array(lotProfitSourceSchema).max(1000).optional(),
  transferFundingClaims:z.array(transferFundingSourceSchema).max(1000).optional(),
  externalSpendClaims:z.array(externalSpendSourceSchema).max(1000).optional(),
  externalPaymentSources:z.array(externalPaymentSourceSchema).max(1000).optional(),
  transferPartSources:z.array(transferPartSchema).max(1000).optional(),
}).strict()

function loadFactSources(pins: readonly SourcePin[], now: Date, synthetic: boolean, claimBytes: (bytes: number) => void) {
  const result: NonNullable<PlanningSources['factSources']>[number][] = []
  if (pins.length > 2) fail('SOURCE_USE_REFUSED')
  for (const pin of pins) {
    try {
      if (pin.requiredUse !== 'record_facts') fail('SOURCE_USE_REFUSED')
      const fixed = openFixedSource(pin, now, synthetic, claimBytes)
      const rows = [...fixed.bytes.values()].map(({ pin, bytes }) => {
        if (pin.role !== 'planning_input') fail('SOURCE_USE_REFUSED')
        const row = factSourceSchema.parse(parseControlJson(bytes))
        if (row.principalId !== fixed.declaration.consumerPrincipal || !fixed.declaration.allowedAccountIds.includes(row.accountId)
          || timestamp(row.effectiveFrom) >= timestamp(row.effectiveUntil)
          || (!row.target && row.rolePolicyRefs.length)
          || (row.target && row.transitionPolicyRefs?.length)
          || (row.target && row.independentFundingSources?.length)
          || (row.target && row.ppFundingBridges?.length)
          || (row.target && row.lotProfitClaims?.length)
          || (row.target && row.transferFundingClaims?.length)
          || (row.target && row.externalSpendClaims?.length)
          || (row.target && row.externalPaymentSources?.length)
          || (row.target && row.transferPartSources?.length)
          || (row.transferPartSources??[]).some(part=>part.principalId!==row.principalId||part.accountId!==row.accountId
            ||!row.executionRefs.some(ref=>ref.ref===part.sourceRef&&ref.sha256===hash(part)))
          || (row.externalPaymentSources??[]).some(item=>item.payment.principalId!==row.principalId||item.payment.accountId!==row.accountId
            ||item.ref!==item.source.sourceRef||item.source.sourceSha256!==hash(item.payment)
            ||!row.executionRefs.some(ref=>ref.ref===item.ref&&ref.sha256===hash(item.payment)))
          || (row.externalSpendClaims??[]).some(item=>item.claim.principalId!==row.principalId||item.claim.accountId!==row.accountId
            ||!row.executionRefs.some(ref=>ref.ref===item.ref&&ref.sha256===hash(item.claim)))
          || (row.transferFundingClaims??[]).some(item=>item.claim.principalId!==row.principalId||item.claim.sourceAccountId!==row.accountId
            ||!row.executionRefs.some(ref=>ref.ref===item.ref&&ref.sha256===hash(item.claim)))
          || (row.lotProfitClaims??[]).some(item=>item.claim.principalId!==row.principalId||item.claim.accountId!==row.accountId
            ||!row.executionRefs.some(ref=>ref.ref===item.ref&&ref.sha256===hash(item.claim)))
          || (row.ppFundingBridges??[]).some(item=>item.claim.principalId!==row.principalId||item.claim.accountId!==row.accountId
            ||!row.executionRefs.some(ref=>ref.ref===item.ref&&ref.sha256===hash(item.claim)))
          || (row.independentFundingSources??[]).some(item=>item.claim.principalId!==row.principalId||item.claim.accountId!==row.accountId
            || !row.executionRefs.some(ref=>ref.ref===item.ref&&ref.sha256===hash(item.claim)))
          || new Set(row.instruments.map(item => item.instrumentId)).size !== row.instruments.length
          || new Set(row.executionRefs.map(item => item.ref)).size !== row.executionRefs.length
          || new Set(row.rolePolicyRefs.map(item => item.ref)).size !== row.rolePolicyRefs.length
          || new Set((row.transitionPolicyRefs ?? []).map(item => item.ref)).size !== (row.transitionPolicyRefs ?? []).length) fail('SOURCE_USE_REFUSED')
        if (new Set((row.independentFundingSources??[]).map(item=>item.ref)).size!==(row.independentFundingSources??[]).length) fail('SOURCE_USE_REFUSED')
        if(new Set((row.ppFundingBridges??[]).map(item=>item.ref)).size!==(row.ppFundingBridges??[]).length)fail('SOURCE_USE_REFUSED')
        if(new Set((row.lotProfitClaims??[]).map(item=>item.ref)).size!==(row.lotProfitClaims??[]).length)fail('SOURCE_USE_REFUSED')
        if(new Set((row.transferFundingClaims??[]).map(item=>item.ref)).size!==(row.transferFundingClaims??[]).length)fail('SOURCE_USE_REFUSED')
        if(new Set((row.externalSpendClaims??[]).map(item=>item.ref)).size!==(row.externalSpendClaims??[]).length)fail('SOURCE_USE_REFUSED')
        if(new Set((row.externalPaymentSources??[]).map(item=>item.ref)).size!==(row.externalPaymentSources??[]).length)fail('SOURCE_USE_REFUSED')
        if(new Set((row.transferPartSources??[]).map(part=>part.sourceRef)).size!==(row.transferPartSources??[]).length)fail('SOURCE_USE_REFUSED')
        return { ...row, validUntil: Math.min(fixed.validUntil, timestamp(row.effectiveUntil)),
          validUntilInstant:compareTransitionCashInstants(fixed.declaration.validUntil,row.effectiveUntil)<0?fixed.declaration.validUntil:row.effectiveUntil,
          instruments: row.instruments.map(item => ({ ...item, sourceSha256: pin.sha256 })) }
      })
      fixed.assertUnchanged()
      result.push(...rows)
    } catch (error) {
      if (error instanceof Error && error.message === 'SOURCE_TOTAL_BYTES_EXCEEDED') throw error
      // An unavailable fact source grants no instrument or reference visibility.
    }
  }
  return result
}

export function loadNormalSources(options: { observation?: ObservationPin; planning?: readonly PlanningPin[]; facts?: readonly SourcePin[];
  syntheticControl?: boolean }, now: Date): LoadedSources {
  let sourceBytes = 0
  const claimBytes = (size: number) => {
    sourceBytes += size
    if (sourceBytes > 192 * MiB) fail('SOURCE_TOTAL_BYTES_EXCEEDED')
  }
  const synthetic = options.syntheticControl === true
  if (synthetic && !isolated()) fail('SYNTHETIC_SOURCE_REQUIRES_ISOLATION')
  const observations = new Map<string, TimedObservation>()
  const blocked = new Map<string, readonly string[]>()
  const pin = options.observation
  if (pin) {
    try {
      if (pin.requiredUse !== 'observe_account') throw Error('SOURCE_USE_REFUSED')
      const source = openFixedSource(pin, now, synthetic, claimBytes)
      const attachment = 'profile' in pin
      const roles = attachment ? attachmentRoles : observationRoles
      if (source.bytes.size !== Object.keys(roles).length
        || Object.entries(roles).some(([name, role]) => source.bytes.get(name)?.pin.role !== role))
        throw Error('SOURCE_FILE_SET_INVALID')
      const result = attachment
        ? projectAttachmentObservations(source.bytes, source.declaration, pin.accountBindings, source.validUntil, now)
        : projectObservations(source.bytes, source.declaration, source.validUntil, now)
      source.assertUnchanged()
      for (const [key, observation] of result) observations.set(key, observation)
    } catch (error) {
      const message = error instanceof Error ? error.message : ''
      if (message === 'SOURCE_TOTAL_BYTES_EXCEEDED') throw error
      const code = ['SOURCE_USE_REFUSED', 'SOURCE_USE_EXPIRED'].includes(message) ? message : 'OBSERVATION_SOURCE_INVALID'
      for (const accountId of pin.expectedAccountIds) blocked.set(JSON.stringify([pin.expectedPrincipalId, accountId]), [code])
    }
  }
  const planning = loadNormalPlanning(options.planning ?? [], now, synthetic, claimBytes)
  const factSources = loadFactSources(options.facts ?? [], now, synthetic, claimBytes)
  return { observations, planning: { ...planning, factSources }, blocked }
}

function loadNormalPlanning(pins: readonly PlanningPin[], now: Date, synthetic: boolean, claimBytes: (bytes: number) => void): PlanningSources {
  const base = emptyPlanningSources()
  const planning = { ...base, normalMode: true, syntheticControl: synthetic, verifiedPlanning: new Map<string, VerifiedPlanning>(),
    verifiedByQualification: new Map<string, VerifiedPlanning>(),
    planningBlockers: new Map<string, readonly string[]>(), planningEntryBlockers: new Map<string, readonly string[]>(), qualifications: new Map<string, Qualification>(),
    evidence: new Map<string, PlanningEvidence>() }
  if (synthetic && !isolated()) fail('SYNTHETIC_SOURCE_REQUIRES_ISOLATION')
  const bundles: ReturnType<typeof loadPlanningBundle>[] = []
  const reject = (pin: PlanningPin, code: string) => {
    for (const accountId of pin.source.expectedAccountIds)
      planning.planningBlockers.set(normalPlanningBlockerKey(pin.source.expectedPrincipalId, accountId, pin.strategyKey), [code])
  }
  for (const pin of pins) {
    if (pins.length > 2 || pins.filter(row => row.strategyKey === pin.strategyKey).length !== 1) { reject(pin, 'PLANNING_SOURCE_LIMIT'); continue }
    try { bundles.push(loadPlanningBundle(pin, now, synthetic, claimBytes)) }
    catch (error) {
      if (error instanceof Error && error.message === 'SOURCE_TOTAL_BYTES_EXCEEDED') throw error
      reject(pin, blocker(error, 'PLANNING_SOURCE_INVALID'))
    }
  }
  const identity = new Map<string, string>(), conflicts = new Set<string>()
  const remember = (key: string, digest: string) => {
    const prior = identity.get(key)
    if (prior !== undefined && prior !== digest) conflicts.add(key)
    identity.set(key, digest)
  }
  for (const loaded of bundles) {
    for (const row of loaded.entries) {
      remember('qualification:' + row.qualification.id, hash([row.qualification, row.verified.scope]))
    }
  }
  for (const loaded of bundles) {
    for (const row of loaded.rejected) planning.planningEntryBlockers.set(normalPlanningKey(row.scope), [row.code])
    for (const row of loaded.entries) {
      const key = normalPlanningKey(row.verified.scope)
      if (conflicts.has('qualification:' + row.qualification.id)) {
        planning.planningEntryBlockers.set(key, ['PLANNING_ARTIFACT_REF_CONFLICT'])
        continue
      }
      planning.verifiedPlanning.set(key, row.verified)
      planning.verifiedByQualification.set(row.qualification.id, row.verified)
      planning.qualifications.set(row.qualification.id, row.qualification)
      planning.evidence.set(key, row.evidence)

    }
  }
  return planning
}
