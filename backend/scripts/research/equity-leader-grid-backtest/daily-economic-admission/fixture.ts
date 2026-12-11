/** Explicit synthetic accounting test using accepted primitives. Never accepts a market dataset. */
import path from 'node:path';
import { buildShareFixture, SYNTHETIC_PENDING_FIXTURE, serializeShareDataset, toPersistedShareArm } from '../daily-control-v2/fixtures.js';
import { runShareArms } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/session.js';
import { ARC1_R15_CONFIG, ARC1_C4_CONFIG, canonicalSha256 } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/daily-control-v2/contracts.js';
import { STAGE, PROFILE, args, assertFrozenDependencies, claimOutput, hashFile, readAdmission, writeJson } from './policy.js';

let owned: string | undefined;
try {
  const a = args(process.argv.slice(2), ['discovery', 'out']);
  assertFrozenDependencies();
  const admission = readAdmission(a.discovery!);
  owned = claimOutput(a.out!);
  const fixture = buildShareFixture(SYNTHETIC_PENDING_FIXTURE);
  if (fixture.dataset.kind !== 'SYNTHETIC' || fixture.dataset.symbols.length !== 1) throw Error('fixture_kind_changed');
  const result = runShareArms(fixture.dataset, [ARC1_R15_CONFIG, ARC1_C4_CONFIG], fixture.dataset.decisionIndices);
  if (result.status !== 'COMPLETED' || result.arms.length !== 2) throw Error('synthetic_engine_failed:' + JSON.stringify(result.failure));
  const arms = result.arms.map(x => toPersistedShareArm(x, fixture.spec.fixtureId));
  writeJson(owned, 'fixture.json', {
    stageId: STAGE, kind: 'SYNTHETIC', fixtureId: fixture.spec.fixtureId,
    fixtureArmInvocations: 2, realEconomicProducer: 0, profile: PROFILE,
    dataset: serializeShareDataset(fixture.dataset), expectation: fixture.expectation,
    configs: [ARC1_R15_CONFIG, ARC1_C4_CONFIG], arms,
    datasetCanonicalSha256: canonicalSha256(serializeShareDataset(fixture.dataset)),
  });
  writeJson(owned, 'admission.json', admission);
  writeJson(owned, 'manifest.json', {
    stageId: STAGE, kind: 'SYNTHETIC', realEconomicProducer: 0,
    files: Object.fromEntries(['fixture.json', 'admission.json'].map(name => [name, hashFile(path.join(owned!, name))])),
  });
  writeJson(owned, 'terminal.json', { status: 'FIXTURE_COMPLETE_REAL_ECONOMICS_BLOCKED', exitCode: 0 });
  console.log(JSON.stringify({ status: 'FIXTURE_COMPLETE', fixtureArmInvocations: 2, realEconomicProducer: 0, economicReady: false }));
} catch (error) {
  if (owned) writeJson(owned, 'terminal.json', { status: 'FAILED', exitCode: 1, reason: String(error) });
  console.error(String(error)); process.exitCode = 1;
}
