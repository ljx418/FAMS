import fs from 'node:fs'
import assert from 'node:assert/strict'
import { parseSbAccountCandidate, assertCandidateScope, projectCandidate, type SbAccountCandidate } from './sbAccountCandidate'
import type { SbTransitionPolicy, SbTransitionRead } from '../../services/platformWorkflowService'

if(process.env.FAMS_RESEARCH_SANDBOX!=='platform-candidate-v1')throw Error('ISOLATION_REQUIRED')
const results:Array<{id:string;passed:boolean;error?:string}>=[]
function test(id:string,work:()=>void){try{work();results.push({id,passed:true})}catch(error){results.push({id,passed:false,error:String(error)})}}
const load=(name:string)=>JSON.parse(fs.readFileSync('/repo/candidate-inputs/'+name+'.json','utf8'))
const raw=(account:string)=>fs.readFileSync('/repo/candidate-inputs/'+account+'-candidate-v2.json','utf8')
const candidate=(account:string)=>parseSbAccountCandidate(raw(account))
const read=(account:string):SbTransitionRead=>load(account+'-transition')
const empty=():SbTransitionPolicy=>({schemaVersion:'fams.transition-policy.v1',mode:'transition',selectedStage:null,effectiveFrom:'',validUntil:'',
  sourceRef:'',sourceSha256:'',rowId:'',asOf:'',cashBufferAmount:null,completionTolerance:null,scope:[],targets:[],templateRefs:[],releaseRules:[],fundingBatches:[],runFundingBindings:[],rules:[]})
for(const account of ['alipay','tonghuashun'])test(account+' real candidate provenance and version match',()=>{
  const c=candidate(account),r=read(account),context=load(account+'-context').context
  assertCandidateScope(c,r,context.revision,context.snapshot?.snapshotId??null)
  assert.equal(c.facts.rows.length,account==='alipay'?9:6)
  assert.equal(c.budgets.length,5);assert.ok(c.decisions.every(row=>row.choice===null))
  assert.ok(c.facts.rows.every(row=>row.coreQuantity===null&&row.swingQuantity===null))
})
function reject(id:string,change:(c:SbAccountCandidate)=>void){test(id,()=>{const c=structuredClone(candidate('alipay'));change(c);assert.throws(()=>parseSbAccountCandidate(JSON.stringify(c)))})}
reject('unknown root rejected',c=>Object.assign(c,{unexpected:true}))
reject('unknown nested rejected',c=>Object.assign(c.facts.rows[0],{secret:'x'}))
reject('amounts cannot become shares',c=>{c.facts.rows[0].quantity='1'})
reject('amount observation cannot invent strict cost',c=>{c.facts.rows[0].costAmount='1'})
reject('summary cannot cite PRD as observed financial fact',c=>{c.facts.summary[0].sourceId='prd'})
reject('summary cannot cite current context as observations capture',c=>{c.facts.summary[0].sourceId='current'})
reject('dangling provenance rejected',c=>{c.notes[0].sourceIds=['missing']})
reject('duplicate budget rejected',c=>{c.budgets[1]=structuredClone(c.budgets[0])})
reject('ceiling not current money',c=>{Object.assign(c.budgets[0],{currentUsed:'400000'})})
reject('no revised ceiling authority',c=>{c.budgets[0].finalCeiling='800000'})
reject('core split not invented',c=>{Object.assign(c.facts.rows[0],{coreQuantity:'1'})})
reject('source purpose not fabricated',c=>{Object.assign(c.sources[0],{allowedUse:'transition_policy'})})
reject('choice not preconfirmed',c=>{Object.assign(c.decisions[0],{choice:'approved'})})
test('duplicate JSON key rejected',()=>assert.throws(()=>parseSbAccountCandidate(raw('alipay').replace('"candidateId":','"candidateId":"duplicate", "candidateId":'))))
test('oversize rejected',()=>assert.throws(()=>parseSbAccountCandidate(' '.repeat(65537))))
for(const key of ['modeVersion','policyVersion','snapshotVersion','sliceVersion','roleVersion','planHeadVersion','obligationSetVersion'] as const)
  test(key+' invalidates application',()=>{const c=candidate('alipay'),r=read('alipay');r[key]++;assert.throws(()=>assertCandidateScope(c,r,0,null))})
test('revision invalidates application',()=>assert.throws(()=>assertCandidateScope(candidate('alipay'),read('alipay'),1,null)))
test('snapshot identity invalidates application',()=>assert.throws(()=>assertCandidateScope(candidate('alipay'),read('alipay'),0,'other')))
test('cross account rejected',()=>assert.throws(()=>assertCandidateScope(candidate('alipay'),read('tonghuashun'),1,null)))
test('cross principal rejected',()=>{const r=read('alipay');r.principalId='another';assert.throws(()=>assertCandidateScope(candidate('alipay'),r,0,null))})
test('holding quantity mismatch rejected',()=>{const c=candidate('tonghuashun');c.facts.rows[0].quantity='999';assert.throws(()=>parseSbAccountCandidate(JSON.stringify(c)))})
test('unequal source times keep separate strict and observation provenance',()=>{
  const c=candidate('tonghuashun'),row=c.facts.rows[0];assert.ok(row.strictBasis)
  row.strictBasis.asOf='2026-11-27T15:00:00+08:00'
  for(const item of c.facts.rows)item.strictBasis!.asOf=row.strictBasis.asOf
  c.sources.find(source=>source.id===row.strictBasis!.sourceId)!.factAsOf=row.strictBasis.asOf
  const parsed=parseSbAccountCandidate(JSON.stringify(c)).facts.rows[0]
  assert.notEqual(parsed.strictBasis?.sourceId,parsed.sourceId)
  assert.notEqual(parsed.strictBasis?.asOf,c.facts.asOf)
  assert.equal(parsed.strictBasis?.rowRef,parsed.holdingId);assert.ok(parsed.mappingSourceIds.includes('prd'))
})
test('strict facts cannot use screenshot-only row provenance',()=>{
  const c=candidate('tonghuashun');c.facts.rows[0].strictBasis!.sourceId=c.facts.rows[0].sourceId
  assert.throws(()=>parseSbAccountCandidate(JSON.stringify(c)))
})
test('screenshot alias cannot masquerade as strict capture',()=>{
  const c=candidate('tonghuashun'),observed=c.sources.find(source=>source.id===c.facts.rows[0].sourceId)!
  c.sources.push({...observed,id:'aliased-observation'});c.facts.rows[0].strictBasis!.sourceId='aliased-observation'
  assert.throws(()=>parseSbAccountCandidate(JSON.stringify(c)))
})
test('PRD cannot masquerade as strict capture',()=>{
  const c=candidate('tonghuashun');c.facts.rows[0].strictBasis!.sourceId='prd';assert.throws(()=>parseSbAccountCandidate(JSON.stringify(c)))
})
test('observation cannot be mapping intent',()=>{
  const c=candidate('tonghuashun');c.facts.rows[0].mappingSourceIds=[c.facts.rows[0].sourceId];assert.throws(()=>parseSbAccountCandidate(JSON.stringify(c)))
})
test('strict row and source dates must agree',()=>{
  const c=candidate('tonghuashun');c.facts.rows[0].strictBasis!.asOf='2026-11-27T15:00:00+08:00';assert.throws(()=>parseSbAccountCandidate(JSON.stringify(c)))
})
test('terminal projection preserves unknown source dates scope and money',()=>{
  const c=candidate('alipay'),original=empty(),next=projectCandidate(c,original,read('alipay'),0,null,true)
  assert.equal(next.targets.length,4);assert.deepEqual(next.targets.map(row=>row.weightPercent),[10,30,30,30])
  assert.ok(next.targets.every(row=>row.amount===null&&row.layer==='terminal'&&row.priority===null))
  assert.deepEqual({...next,targets:[]},original);assert.equal(original.targets.length,0)
})
test('existing local target not overwritten',()=>{const c=candidate('alipay'),original=projectCandidate(c,empty(),read('alipay'),0,null,true)
  assert.throws(()=>projectCandidate(c,original,read('alipay'),0,null,true))})
test('existing server policy not overwritten',()=>{const c=candidate('alipay'),r=read('alipay');r.policy={id:'existing',version:0,confirmedAt:c.preparedAt,fundingBatches:[],policy:empty()}
  assert.throws(()=>projectCandidate(c,empty(),r,0,null,false))})
test('THS cannot inherit PP terminal allocation',()=>{const c=candidate('tonghuashun'),r=read('tonghuashun');assert.throws(()=>projectCandidate(c,empty(),r,c.baseline.contextRevision,c.baseline.snapshotId,true))})
fs.writeFileSync('/work/results/candidate-controls.json',JSON.stringify({scope:'REAL_CAPTURE_NONBINDING_CANDIDATES_PLUS_NEGATIVE_CONTROLS',
  results,passed:results.filter(row=>row.passed).length,failed:results.filter(row=>!row.passed).length,financialRequests:0,databaseOpened:false},null,2))
console.log(JSON.stringify({checks:results.length,failed:results.filter(row=>!row.passed)}))
if(results.some(row=>!row.passed))process.exitCode=1
