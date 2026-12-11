/** Streaming is an input transport, not a second admission or signal implementation. */
import { loadPhase41Authority } from './authority.js';
import { buildPhase41Dataset, Phase41Dataset } from './dataset.js';
import { Phase41DatasetManifest } from './manifest.js';
import { PHASE41_SESSION_AXES, Phase41ShardLines, phase41PhysicalLines } from './shard-stream.js';
import { runPhase41Pipeline } from './adapter.js';
import { e3CanonicalDigest } from '../shared-v3/canonical.js';

export const linesOf = phase41PhysicalLines;
export function admitPhase41StreamDataset(input: {
  readonly manifest: Phase41DatasetManifest;
  readonly shardLines: Phase41ShardLines;
}): Phase41Dataset {
  const buffers = new Map<string, Buffer>();
  const streams = new Map<string, () => Generator<string>>();
  for (const [path, factory] of input.shardLines) {
    const declaration = input.manifest.shards.find(row => row.path === path);
    if (!declaration) throw new Error(`PHASE41_STREAM_REFUSED undeclared ${path}`);
    if ((PHASE41_SESSION_AXES as readonly string[]).includes(declaration.axis)) {
      streams.set(path, factory);
    } else {
      let bytes = 0;
      const parts: Buffer[] = [];
      for (const line of factory()) {
        const part = Buffer.from(line);
        bytes += part.length;
        if (bytes > declaration.byteLength || bytes > 8 * 1024 * 1024) throw new Error('PHASE41_STREAM_REFUSED metadata bound');
        parts.push(part);
      }
      buffers.set(path, Buffer.concat(parts));
    }
  }
  const authority = loadPhase41Authority();
  return buildPhase41Dataset({ manifestBytes: Buffer.from(JSON.stringify(input.manifest)),
    shardBytes: buffers, shardLines: streams,
    authority: { activationSha256: authority.activationSha256, contractSha256: authority.contractSha256,
      inputManifestSha256: authority.inputManifestSha256 } });
}

export interface Phase41StreamResult {
  readonly memberCount: number;
  readonly sessionCount: number;
  readonly admittedFactCount: number;
  readonly canonicalFactIdentity: string;
  readonly residentRowWindow: number;
  readonly peakRawInputRows: number;
  readonly economicDigest: string;
  readonly verifiedArmCount: number;
  readonly maxRssKiB: number;
}
export function streamPhase41Dataset(input: {
  readonly manifest: Phase41DatasetManifest;
  readonly shardLines: Phase41ShardLines;
}): Phase41StreamResult {
  const dataset = admitPhase41StreamDataset(input);
  const pipeline = runPhase41Pipeline(dataset, ['ELG-R15-CONTROL', 'ELG-C4-CONTROL',
    'ELG-C4-D3-ATR15', 'ELG-C4-D4-ATR20'].map(armId => ({ armId, costSliceId: '5bp' })));
  for (const arm of pipeline.arms) {
    if (!arm.verification.ok) throw new Error(`PHASE41_CAPACITY_INDEPENDENT_REFUSED ${arm.armId}: ${arm.verification.failures.slice(0, 5).join(';')}`);
  }
  return {
    memberCount: dataset.episodes.length, sessionCount: dataset.manifest.calendar.sessions.length,
    admittedFactCount: dataset.admittedFactCount, canonicalFactIdentity: dataset.canonicalFactIdentity,
    residentRowWindow: dataset.inputStreamStatistics.rawInputResidentSessions,
    peakRawInputRows: dataset.inputStreamStatistics.peakRawInputRows,
    economicDigest: e3CanonicalDigest(pipeline.arms.map(arm => ({ armId: arm.armId,
      signal: { weights: arm.published.symbolWeights, symbols: arm.published.selectedSymbols, regime: arm.published.regime },
      events: arm.run.journal.events, finalState: arm.run.finalState }))),
    verifiedArmCount: pipeline.arms.length, maxRssKiB: process.resourceUsage().maxRSS,
  };
}
