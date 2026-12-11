/** A new-process readback uses the accepted independent oracle, never the producer. */
import fs from 'node:fs';
import path from 'node:path';
import { buildShareFixture, SYNTHETIC_PENDING_FIXTURE, serializeShareDataset, fixtureListingEvidence } from '../daily-control-v2/fixtures.js';
import { ARC1_R15_CONFIG, ARC1_C4_CONFIG, canonicalSha256, createShareArmState } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/contracts.js';
import type { ShareDataset } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/contracts.js';
import { auditShareCandidate } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/independent-audit.js';
import type { PersistedShareArm } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/independent-audit.js';
import { computeShareDecision } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/decision.js';
import { executeDueOrdersShare } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/session.js';
import { commitBuyFillShare, commitSellFillShare, createReservationShare, restoreShareArmState, reservedFenShare } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/state.js';
import { admitSyntheticShareFixture } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/admission.js';
import { STAGE, PROFILE, args, assertFrozenDependencies, claimOutput, hashFile, readAdmission, workPath, writeJson } from './policy.js';

let owned: string | undefined;
try {
  const a = args(process.argv.slice(2), ['input', 'discovery', 'out']);
  assertFrozenDependencies();
  const admission = readAdmission(a.discovery!);
  const input = workPath(a.input!);
  const exactFiles = ['owner.json', 'fixture.json', 'admission.json', 'manifest.json', 'terminal.json'];
  if (JSON.stringify(fs.readdirSync(input).sort()) !== JSON.stringify(exactFiles.sort())) throw Error('fixture_exact_set_mismatch');
  const manifest = JSON.parse(fs.readFileSync(path.join(input, 'manifest.json'), 'utf8'));
  if (manifest.stageId !== STAGE || manifest.kind !== 'SYNTHETIC' || manifest.realEconomicProducer !== 0) throw Error('fixture_identity_mismatch');
  for (const name of ['fixture.json', 'admission.json']) {
    if (manifest.files[name] !== hashFile(path.join(input, name))) throw Error('fixture_payload_hash_mismatch:' + name);
  }
  const terminal = JSON.parse(fs.readFileSync(path.join(input, 'terminal.json'), 'utf8'));
  if (terminal.exitCode !== 0 || terminal.status !== 'FIXTURE_COMPLETE_REAL_ECONOMICS_BLOCKED') throw Error('fixture_not_completed');
  const document = JSON.parse(fs.readFileSync(path.join(input, 'fixture.json'), 'utf8'));
  if (document.stageId !== STAGE || document.fixtureId !== SYNTHETIC_PENDING_FIXTURE.fixtureId || document.kind !== 'SYNTHETIC' || document.realEconomicProducer !== 0 || document.fixtureArmInvocations !== 2
    || canonicalSha256(document.profile) !== canonicalSha256(PROFILE)) throw Error('fixture_claim_mismatch');
  if (canonicalSha256(JSON.parse(fs.readFileSync(path.join(input, 'admission.json'), 'utf8'))) !== canonicalSha256(admission)) throw Error('admission_claim_mismatch');
  owned = claimOutput(a.out!);
  const fixture = buildShareFixture(SYNTHETIC_PENDING_FIXTURE);
  const dataset = fixture.dataset;
  const configs = [ARC1_R15_CONFIG, ARC1_C4_CONFIG];
  if (document.datasetCanonicalSha256 !== canonicalSha256(serializeShareDataset(dataset))
    || canonicalSha256(document.dataset) !== canonicalSha256(serializeShareDataset(dataset))
    || canonicalSha256(document.expectation) !== canonicalSha256(fixture.expectation)
    || canonicalSha256(document.configs) !== canonicalSha256(configs)) throw Error('fixed_fixture_input_changed');
  const arms = document.arms as PersistedShareArm[];
  const audit = (candidate: PersistedShareArm[]) => auditShareCandidate({ dataset, arms: candidate,
    expectedArmIds: configs.map(c => c.id), expectations: [fixture.expectation] }, configs);
  const positive = audit(arms);
  const checks: { name: string; passed: boolean; detail?: unknown }[] = [];
  const check = (name: string, passed: boolean, detail?: unknown): void => {
    checks.push({ name, passed, detail }); if (!passed) throw Error('verification_failed:' + name);
  };
  check('independent persisted attempt replay and fixed generator sets', positive.ok, positive);
  check('cash share basis conservation', positive.armSummaries.every(x => x.closureResidualFen === 0 && x.shareConservationOk && x.basisConservationOk));
  for (const [name, mutate] of [
    ['cash', (x: any) => { x[0].sessions[0].cashFen += 1; }],
    ['quantity', (x: any) => { x[0].sessions.find((s: any) => s.fills.length).fills[0].quantity += 100; }],
    ['fee', (x: any) => { x[0].sessions.find((s: any) => s.fills.length).fills[0].feeFen += 1; }],
    ['NAV', (x: any) => { x[0].sessions[0].navFen += 1; }],
    ['missing-session', (x: any) => { x[0].sessions.splice(2, 1); }],
    ['duplicate-fill', (x: any) => { const s = x[0].sessions.find((s: any) => s.fills.length); s.fills.push({ ...s.fills[0] }); }],
  ] as [string, (x: any) => void][]) {
    const changed = structuredClone(arms); mutate(changed); const result = audit(changed);
    check('reject persisted ' + name + ' alteration', !result.ok, result.findings.slice(0, 2));
  }
  const first = dataset.decisionIndices[0]!;
  const decisionInput = { dataset, config: ARC1_R15_CONFIG, state: createShareArmState(ARC1_R15_CONFIG.id),
    decisionSessionIndex: first, executionSessionIndex: first + 1, windowIndex: 0, equityFen: 10_000_000 };
  const decision = computeShareDecision(decisionInput);
  const symbol = dataset.symbols[0]!;
  const futureOpen = [...dataset.rawOpenFen.get(symbol)!]; futureOpen[first + 1] = futureOpen[first + 1]! * 2;
  const changedDataset: ShareDataset = { ...dataset, rawOpenFen: new Map([[symbol, futureOpen]]) };
  const changedDecision = computeShareDecision({ ...decisionInput, state: createShareArmState(ARC1_R15_CONFIG.id), dataset: changedDataset });
  check('future E open cannot alter D decision or reservation intent', canonicalSha256(decision) === canonicalSha256(changedDecision));
  const futureVolume = [...dataset.rawVolume.get(symbol)!]; futureVolume[first + 1] = 0;
  const halted: ShareDataset = { ...dataset, rawVolume: new Map([[symbol, futureVolume]]) };
  const state = createShareArmState(ARC1_R15_CONFIG.id);
  for (const intent of decision.intents) createReservationShare(state, intent.orderId, intent.symbol, intent.requestedQty, intent.estimatedCostFen, first);
  const refused = executeDueOrdersShare({ dataset: halted, state, sessionIndex: first + 1, date: dataset.calendar[first + 1]!, intents: decision.intents });
  check('nonexecutable halted reference yields zero fill and released reservation', decision.intents.length > 0
    && refused.fills.length === 0 && refused.attempts.every(x => x.reasonCode === 'SUSPENDED') && reservedFenShare(state) === 0 && state.cashFen === 10_000_000);
  const action = dataset.shareActions[0]!;
  const unknownTax: ShareDataset = { ...dataset, shareActions: [{ ...action, shareTax: { ...action.shareTax, classification: 'UNKNOWN' } }] };
  const taxAdmission = admitSyntheticShareFixture({ dataset: unknownTax, configs, listingEvidence: fixtureListingEvidence(unknownTax) });
  check('unknown share tax is blocked not zero', !taxAdmission.ready);
  const missingRecord: ShareDataset = { ...dataset, shareActions: [{ ...action, recordDate: '' }] };
  let recordRejected = false;
  try { recordRejected = !admitSyntheticShareFixture({ dataset: missingRecord, configs, listingEvidence: fixtureListingEvidence(missingRecord) }).ready; } catch { recordRejected = true; }
  check('missing action record date is blocked', recordRejected);
  const t1 = createShareArmState(ARC1_R15_CONFIG.id);
  commitBuyFillShare(t1, { symbol, quantity: 100, referenceFen: 1000, qfqClose: 10, date: '2009-06-01', orderId: 'synthetic-t1-buy' });
  const beforeT1 = t1.cashFen; let t1Rejected = false;
  try { commitSellFillShare(t1, { symbol, quantity: 100, referenceFen: 1000, date: '2009-06-01', orderId: 'synthetic-t1-sell', reasonCode: 'HARD_STOP' }); } catch { t1Rejected = true; }
  check('same day purchase cannot be sold; rejection preserves cash', t1Rejected && t1.cashFen === beforeT1);
  const pendingSession = arms[0]!.sessions.find(s => s.stateAtClose.holdings.some(h => h.pendingListingQty !== '0' && h.tradableQty === '0'));
  check('a locked pending share position survives to terminal without forced sale', pendingSession !== undefined && arms[0]!.finalState.holdings.length > 0);
  const terminalState = restoreShareArmState(arms[0]!.finalState);
  const heldDecision = computeShareDecision({ ...decisionInput, state: terminalState,
    decisionSessionIndex: dataset.decisionIndices.at(-1)!, executionSessionIndex: dataset.executionIndices.at(-1)!, windowIndex: 19,
    equityFen: arms[0]!.sessions.at(-1)!.equityFen });
  check('pending-only economic holding is fed back to the original decision', heldDecision.heldSymbols.includes(symbol));
  check('real economic admission remains blocked after fixture success', admission.economicReady === false && admission.newRealEconomicActivated === 0);
  writeJson(owned, 'verification.json', { stageId: STAGE, status: 'VERIFIED_SYNTHETIC_ONLY', checks,
    positiveOracleChecks: positive.checks, armSummaries: positive.armSummaries,
    actualProducerInvokedByVerifier: false, fixtureArmInvocations: 2, realEconomicProducer: 0, economicReady: false });
  writeJson(owned, 'terminal.json', { status: 'VERIFIED_SYNTHETIC_ONLY', exitCode: 0 });
  console.log(JSON.stringify({ status: 'VERIFIED_SYNTHETIC_ONLY', checks: checks.length, oracleChecks: positive.checks, realEconomicProducer: 0 }));
} catch (error) {
  if (owned) writeJson(owned, 'terminal.json', { status: 'FAILED', exitCode: 1, reason: String(error) });
  console.error(String(error)); process.exitCode = 1;
}
