/** New-process semantic verification consumes persisted inputs and full journals only.
 * It never calls the producer, runs a new strategy, or repairs a payload. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { buildPhase41Dataset } from './dataset.js';
import { loadPhase41Authority } from './authority.js';
import { buildPhase41FixtureShards } from './fixtures.js';
import { parsePhase41DatasetManifest } from './manifest.js';
import { readPhase41StrictJson } from './strict-json.js';
import { verifyPhase41Arm, Phase41PublishedArm } from './verifier/verify.js';
import { v41RulesForDate } from './verifier/economic-replay.js';
import type { E3Fixture, E3Event, E3ProjectedState } from '../shared-v3/types.js';
import { e3CanonicalDigest } from '../shared-v3/canonical.js';
import { phase41SourceClosure, assertPhase41VerifierIndependence } from './source-closure.js';

export function verifyPhase41SealedSemantics(root: string,
  arms: readonly { armId: string; costSliceId: string }[]): { ok: boolean; failures: string[]; verifiedArmCount: number } {
  const read = (path: string): unknown => readPhase41StrictJson(readFileSync(resolve(root, path), 'utf8')).value;
  const failures: string[] = [];
  const source = phase41SourceClosure();
  assertPhase41VerifierIndependence(source);
  const sealedSource = read('contract/source-closure.json') as { sha256?: string };
  if (e3CanonicalDigest(source) !== e3CanonicalDigest(sealedSource)) failures.push('complete sealed source closure differs from current trusted code');
  const manifest = parsePhase41DatasetManifest(Buffer.from(JSON.stringify(read('contract/dataset-manifest.json'))));
  const authority = loadPhase41Authority();
  const expectedManifest = parsePhase41DatasetManifest(buildPhase41FixtureShards({
    activationSha256: authority.activationSha256, contractSha256: authority.contractSha256,
    inputManifestSha256: authority.inputManifestSha256 }).manifestBytes);
  if (e3CanonicalDigest(manifest) !== e3CanonicalDigest(expectedManifest)) {
    throw new Error('PHASE41_SEALED_MANIFEST_REFUSED actual payload differs from trusted syntheticManifest');
  }
  const buffers = new Map<string, Buffer>();
  for (const shard of manifest.shards) {
    const envelope = read(`inputs/${shard.path}.json`) as { schemaVersion: string; path: string; byteLength: number; sha256: string; base64: string };
    if (envelope.schemaVersion !== 'elg.phase41.input-envelope.v1' || envelope.path !== shard.path
        || typeof envelope.base64 !== 'string') throw new Error('PHASE41_SEALED_INPUT_REFUSED envelope');
    const bytes = Buffer.from(envelope.base64, 'base64');
    if (bytes.toString('base64') !== envelope.base64 || bytes.length !== envelope.byteLength
        || envelope.byteLength !== shard.byteLength || envelope.sha256 !== shard.sha256
        || createHash('sha256').update(bytes).digest('hex') !== shard.sha256) throw new Error('PHASE41_SEALED_INPUT_REFUSED bytes');
    buffers.set(shard.path, bytes);
  }
  const dataset = buildPhase41Dataset({ manifestBytes: Buffer.from(JSON.stringify(manifest)), shardBytes: buffers,
    authority: { activationSha256: authority.activationSha256, contractSha256: authority.contractSha256, inputManifestSha256: authority.inputManifestSha256 } });
  const sessions = dataset.manifest.calendar.sessions;
  const decisionIndex = sessions.indexOf(dataset.manifest.calendar.decisionDate);
  const groups = new Map([...dataset.factsBySession].map(([date, facts]) => [date, new Map(facts.map(fact => [fact.memberKey, fact.groupId]))]));
  const closes = new Map([...dataset.factsBySession].map(([date, facts]) => [date, new Map(facts.map(fact => [fact.memberKey, fact.qfqCloseFen]))]));
  const volumes = new Map([...dataset.factsBySession].map(([date, facts]) => [date, new Map(facts.map(fact => [fact.memberKey, fact.volume]))]));
  const sessionRules = new Map(sessions.map(date => [date, v41RulesForDate(dataset, date)]));
  let verifiedArmCount = 0;
  for (const arm of arms) {
    const payload = read(`arms/${arm.armId}|${arm.costSliceId}.json`) as {
      armId: string; cellId: string; costSliceId: string; published: Phase41PublishedArm;
      fixture: E3Fixture; journal: { events: E3Event[]; eventCount: number }; finalState: E3ProjectedState;
    };
    if (payload.armId !== arm.armId || payload.costSliceId !== arm.costSliceId
        || payload.journal.eventCount !== payload.journal.events.length) throw new Error('PHASE41_SEALED_ARM_REFUSED identity/count');
    const result = verifyPhase41Arm({ armId: arm.armId, cellId: payload.cellId, dataset, sessionRules,
      facts: { sessions, decisionIndex, parentMembersBySession: new Map([...dataset.factsBySession].map(([date, facts]) => [date, facts.map(fact => fact.memberKey)])),
        groupIdBySession: groups, qfqCloseBySession: closes, volumeBySession: volumes,
        listingEffectiveBySymbol: new Map(dataset.episodes.map(row => [`${row.exchange}|${row.code}|${row.episodeId}`, row.listingEffectiveDate])),
        rulesBySymbol: sessionRules.get(sessions[decisionIndex]!)!, benchmarkClose: dataset.p0Close },
      fixture: payload.fixture, published: payload.published, events: payload.journal.events, finalState: payload.finalState,
      costBps: Number(arm.costSliceId.replace('bp', '')) });
    if (!result.ok) failures.push(...result.failures.map(failure => `${arm.armId}|${arm.costSliceId}: ${failure}`));
    else verifiedArmCount += 1;
    const stored = read(`verification/${arm.armId}|${arm.costSliceId}.json`) as { ok: boolean; independentEconomicDigest: string };
    if (stored.ok !== result.ok || stored.independentEconomicDigest !== result.independentEconomicDigest) failures.push('stored verification disagrees with sealed independent replay');
  }
  return { ok: failures.length === 0, failures, verifiedArmCount };
}
