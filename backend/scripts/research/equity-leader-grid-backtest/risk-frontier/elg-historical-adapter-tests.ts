/**
 * ELG-PHASE41 — the acceptance matrix of the date-rule historical adapter.
 *
 * Every row of the matrix of contract 666 §6 has a POSITIVE case and at least one
 * DECISIVE NEGATIVE CONTROL. A row is executed against the real components: the trusted
 * root, the strict manifest reader, the physical shard admission, the independent parent
 * set, the formula DAG, the dynamic industry chain, the ARC-1 signal, the per-session date
 * rules, the forked producer, the independent verifier, the streaming capacity path, the
 * publication and the read-back.
 *
 * The matrix also carries the seven DECISIVE CONTROLS of the targeted review 700: a REAL
 * exposure label, a forged authority binding, changed physical fact bytes with an
 * unchanged manifest, a negative price, an unknown board, a rule that expires before the
 * execution and a duplicate JSON key. Each of them must REFUSE.
 *
 * USAGE
 *
 *   elg-historical-adapter-tests.ts                 run every row
 *   elg-historical-adapter-tests.ts --only H01,H07 run the named rows
 *   elg-historical-adapter-tests.ts --json          print the machine readable report
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, mkdtempSync, unlinkSync, renameSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { canonicalDigest } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/contract/canonical.js';
import { e3CanonicalDigest } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/canonical.js';
import {
  loadPhase41Authority,
  openPhase41RealEconomicEntry,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/authority.js';
import {
  checkPhase41LauncherCompatibility,
  evaluatePhase41Launcher,
  loadPhase41LauncherPolicy,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/launcher-compatibility.js';
import {
  assertPhase41AuthorityBinding,
  parsePhase41DatasetManifest,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/manifest.js';
import {
  phase41RealInputHashes,
  qualifyPhase41RealInputs,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/qualification.js';
import {
  buildPhase41Dataset,
  Phase41Dataset,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/dataset.js';
import {
  resolvePhase41SessionRules,
  runPhase41Arm,
  runPhase41Pipeline,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/adapter.js';
import {
  buildPhase41FixtureShards,
  phase41FixtureRowCount,
  PHASE41_FIXTURE_AXIS_SHARD_PATHS,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/fixtures.js';
import { derivePhase41ParentSet } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/parent-set.js';
import {
  phase41EarliestRequiredInput,
  phase41WarmupBoundary,
  resolvePhase41FormulaDag,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/dag.js';
import { buildPhase41GroupChain } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/group-series.js';
import {
  phase41FloorBuyQty,
  phase41FloorSellQty,
  resolvePhase41DateRule,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/date-rules.js';
import {
  v41FloorBuyQty,
  v41FloorSellQty,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/formulas.js';
import {
  phase41CapacityDropControl,
  runPhase41CapacityProof,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/capacity.js';
import {
  phase41PublishCandidate,
  phase41ReadBackCandidate,
  phase41SecondPublicationRefused,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/publication.js';
import {
  verifyPhase41Arm,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/verify.js';
import { E3Event } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/types.js';
import { inspectPhase41PromotedFields } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/real-fields.js';
import { phase41SourceClosure, assertPhase41VerifierIndependence } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/source-closure.js';
import { payloadTreeHash, sha256SumsBytes } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/publication/hash.js';
import { verifyPhase41DualRoots } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/dual-root.js';
import { phase41LegacyParity, phase41ActionFalsification, phase41ControlledFundingAndNoIntent } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/legacy-parity.js';

/** The repository root inside the research sandbox. */
const REPO = '/repo';

/** The directory of this script. */
const HERE = dirname(fileURLToPath(import.meta.url));

/** The outcome of one negative control. */
interface Negative {
  readonly name: string;
  readonly refused: boolean;
  readonly observed: string;
}

/** The outcome of one matrix row. */
interface Row {
  readonly id: string;
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
  readonly negatives: readonly Negative[];
}

/** The shared context of the matrix. */
interface Context {
  readonly authority: ReturnType<typeof loadPhase41Authority>;
  readonly launcher: ReturnType<typeof checkPhase41LauncherCompatibility>;
  readonly qualification: ReturnType<typeof qualifyPhase41RealInputs>;
  readonly shards: ReturnType<typeof buildPhase41FixtureShards>;
  readonly dataset: Phase41Dataset;
  readonly outcome: ReturnType<typeof runPhase41Pipeline>;
  readonly workDirectory: string;
}

/** The context is built once. */
let cachedContext: Context | null = null;

/** Build the shared context. */
function context(): Context {
  if (cachedContext !== null) return cachedContext;
  const authority = loadPhase41Authority();
  const launcher = checkPhase41LauncherCompatibility();
  const qualification = qualifyPhase41RealInputs();
  const shards = buildPhase41FixtureShards({
    activationSha256: authority.activationSha256,
    contractSha256: authority.contractSha256,
    inputManifestSha256: authority.inputManifestSha256,
  });
  const dataset = buildPhase41Dataset({
    manifestBytes: shards.manifestBytes,
    shardBytes: shards.shardBytes,
    authority: {
      activationSha256: authority.activationSha256,
      contractSha256: authority.contractSha256,
      inputManifestSha256: authority.inputManifestSha256,
    },
    forbiddenRealHashes: phase41RealInputHashes(),
  });
  const outcome = runPhase41Pipeline(dataset, [
    { armId: 'ELG-R15-CONTROL', costSliceId: '5bp' },
    { armId: 'ELG-C4-CONTROL', costSliceId: '5bp' },
    { armId: 'ELG-C4-D3-ATR15', costSliceId: '5bp' },
    { armId: 'ELG-C4-D4-ATR20', costSliceId: '5bp' },
    { armId: 'ELG-R15-CONTROL', costSliceId: '20bp' },
    { armId: 'ELG-C4-CONTROL', costSliceId: '20bp' },
    { armId: 'ELG-C4-D3-ATR15', costSliceId: '20bp' },
    { armId: 'ELG-C4-D4-ATR20', costSliceId: '20bp' },
    { armId: 'ELG-R15-CONTROL', costSliceId: '50bp' },
    { armId: 'ELG-C4-CONTROL', costSliceId: '50bp' },
    { armId: 'ELG-C4-D3-ATR15', costSliceId: '50bp' },
    { armId: 'ELG-C4-D4-ATR20', costSliceId: '50bp' },
  ]);
  const workDirectory = resolve('/work/phase41-history/tests');
  mkdirSync(workDirectory, { recursive: true });
  cachedContext = { authority, launcher, qualification, shards, dataset, outcome, workDirectory };
  return cachedContext;
}

/** Run a function and report whether it refused. */
function refuses(label: string, action: () => unknown): Negative {
  try {
    const value = action();
    return {
      name: label,
      refused: false,
      observed: `the call returned ${typeof value === 'object' ? 'a value' : String(value)}`,
    };
  } catch (error) {
    return { name: label, refused: true, observed: (error as Error).message.slice(0, 240) };
  }
}

/** The manifest with one field replaced. */
function mutatedManifest(
  ctx: Context,
  mutate: (record: Record<string, unknown>) => void,
): Buffer {
  const record = JSON.parse(ctx.shards.manifestBytes.toString('utf8')) as Record<string, unknown>;
  mutate(record);
  return Buffer.from(JSON.stringify(record), 'utf8');
}

/** The dataset that the given shards and manifest produce. */
function datasetOf(
  ctx: Context,
  manifestBytes: Buffer,
  shardBytes: ReadonlyMap<string, Buffer>,
): Phase41Dataset {
  return buildPhase41Dataset({
    manifestBytes,
    shardBytes,
    authority: {
      activationSha256: ctx.authority.activationSha256,
      contractSha256: ctx.authority.contractSha256,
      inputManifestSha256: ctx.authority.inputManifestSha256,
    },
    forbiddenRealHashes: phase41RealInputHashes(),
  });
}

/** Semantic controls must get past physical admission; retain the same trusted binding. */
function resignedManifest(ctx: Context, shards: ReadonlyMap<string, Buffer>): Buffer {
  const record = JSON.parse(ctx.shards.manifestBytes.toString('utf8'));
  for (const declaration of record.shards) {
    const bytes = shards.get(declaration.path);
    if (bytes === undefined) continue;
    declaration.byteLength = bytes.length;
    declaration.sha256 = createHash('sha256').update(bytes).digest('hex');
    declaration.rowCount = phase41FixtureRowCount(declaration.path, bytes);
  }
  const registry = shards.get(record.parentSet.listingEpisodeRegistryPath);
  if (registry) record.parentSet.listingEpisodeRegistrySha256 = createHash('sha256').update(registry).digest('hex');
  return Buffer.from(JSON.stringify(record));
}

/** The matrix rows. */
const rows: { readonly id: string; readonly name: string; readonly run: () => Row }[] = [
  {
    id: 'H01',
    name: 'the pinned input exact-set, the per-file digest, the version and the owner binding',
    run: () => {
      const ctx = context();
      const negatives: Negative[] = [];

      // ---- the seven decisive controls of the targeted review 700 ---------------------------
      negatives.push(
        refuses('a REAL_FORMAL exposure label', () =>
          datasetOf(
            ctx,
            mutatedManifest(ctx, (record) => {
              record.exposureLevel = 'REAL_FORMAL';
            }),
            ctx.shards.shardBytes,
          ),
        ),
      );
      negatives.push(
        refuses('a forged authority binding', () =>
          datasetOf(
            ctx,
            mutatedManifest(ctx, (record) => {
              (record.authorityBinding as Record<string, unknown>).activationSha256 = '0'.repeat(64);
            }),
            ctx.shards.shardBytes,
          ),
        ),
      );
      negatives.push(
        refuses('changed physical fact bytes with an unchanged manifest', () => {
          const changed = new Map<string, Buffer>();
          for (const [path, bytes] of ctx.shards.shardBytes) {
            changed.set(
              path,
              path === PHASE41_FIXTURE_AXIS_SHARD_PATHS.QFQ_CLOSE
                ? Buffer.from(`${bytes.toString('utf8').replace('"closeFen":', '"closeFen":')}`, 'utf8')
                : bytes,
            );
          }
          const mutated = new Map<string, Buffer>(ctx.shards.shardBytes);
          const qfq = ctx.shards.shardBytes.get(PHASE41_FIXTURE_AXIS_SHARD_PATHS.QFQ_CLOSE) as Buffer;
          mutated.set(
            PHASE41_FIXTURE_AXIS_SHARD_PATHS.QFQ_CLOSE,
            Buffer.from(`${qfq.toString('utf8').replace('"closeFen":1000', '"closeFen":1001')}`, 'utf8'),
          );
          return datasetOf(ctx, ctx.shards.manifestBytes, mutated);
        }),
      );
      negatives.push(
        refuses('a negative price', () => {
          const mutated = new Map<string, Buffer>(ctx.shards.shardBytes);
          const qfq = ctx.shards.shardBytes.get(PHASE41_FIXTURE_AXIS_SHARD_PATHS.QFQ_CLOSE) as Buffer;
          mutated.set(
            PHASE41_FIXTURE_AXIS_SHARD_PATHS.QFQ_CLOSE,
            Buffer.from(
              `${qfq.toString('utf8').replace(/"closeFen":\d+/u, '"closeFen":-1')}`,
              'utf8',
            ),
          );
          return datasetOf(ctx, ctx.shards.manifestBytes, mutated);
        }),
      );
      negatives.push(
        refuses('an unknown board', () => {
          const mutated = new Map<string, Buffer>(ctx.shards.shardBytes);
          const listing = ctx.shards.shardBytes.get(
            PHASE41_FIXTURE_AXIS_SHARD_PATHS.LISTING_STATUS,
          ) as Buffer;
          mutated.set(
            PHASE41_FIXTURE_AXIS_SHARD_PATHS.LISTING_STATUS,
            Buffer.from(`${listing.toString('utf8').replace('"board":"MAIN"', '"board":"UNKNOWN"')}`, 'utf8'),
          );
          return datasetOf(ctx, ctx.shards.manifestBytes, mutated);
        }),
      );
      negatives.push(
        refuses('a duplicate JSON key', () =>
          parsePhase41DatasetManifest(
            Buffer.from(
              `{"attempt":"CONFLICTING_EARLY_VALUE",${ctx.shards.manifestBytes.toString('utf8').trim().slice(1)}`,
              'utf8',
            ),
          ),
        ),
      );
      negatives.push(refuses('a structurally forged dataset is not an admission capability', () =>
        runPhase41Pipeline({ ...ctx.dataset }, [{ armId: 'ELG-R15-CONTROL', costSliceId: '5bp' }])));
      negatives.push(refuses('admitted facts cannot be changed after qualification', () => {
        const fact = ctx.dataset.factsBySession.values().next().value?.[0];
        if (!fact) throw new Error('missing fixture fact');
        (fact as { rawOpenFen: number }).rawOpenFen += 1;
      }));
      negatives.push(refuses('the admitted map does not expose a mutable backing Map', () => {
        Map.prototype.clear.call(ctx.dataset.factsBySession);
      }));
      negatives.push(
        refuses('a self-resigned manifest', () => {
          const mutated = mutatedManifest(ctx, (record) => {
            (record.authorityBinding as Record<string, unknown>).activationSha256 = '0'.repeat(64);
          });
          const manifest = parsePhase41DatasetManifest(mutated);
          return assertPhase41AuthorityBinding(manifest, {
            activationSha256: ctx.authority.activationSha256,
            contractSha256: ctx.authority.contractSha256,
            inputManifestSha256: ctx.authority.inputManifestSha256,
          });
        }),
      );
      negatives.push(
        refuses('an unknown manifest field', () =>
          parsePhase41DatasetManifest(
            mutatedManifest(ctx, (record) => {
              record.unexpectedField = 'x';
            }),
          ),
        ),
      );

      // ---- the shared dispatcher route projection -------------------------------------------
      negatives.push(
        refuses('a launcher whose branch demands three arguments', () =>
          evaluateMutated(dispatcherWithChangedArity()),
        ),
      );
      negatives.push(
        refuses('a launcher with an executable statement in the dispatch prefix', () =>
          evaluateMutated(dispatcherWithExecutablePrefix()),
        ),
      );
      negatives.push(
        refuses('a launcher whose normal-route body changed', () =>
          evaluateMutated(dispatcherWithChangedBody()),
        ),
      );

      // ---- the pinned 667 entries ----------------------------------------------------------------
      const pinned = JSON.parse(
        readFileSync(
          resolve(
            REPO,
            'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/667_PHASE_4_1_HISTORICAL_ADAPTER_INPUT_MANIFEST.json',
          ),
          'utf8',
        ),
      ) as { entries: { path: string; sha256: string; byteLength: number }[] };
      let physicallyExact = 0;
      let routeProjected = 0;
      for (const entry of pinned.entries) {
        let bytes: Buffer;
        try {
          bytes = readFileSync(resolve(REPO, entry.path));
        } catch {
          negatives.push({
            name: `the pinned entry ${entry.path}`,
            refused: false,
            observed: 'the pinned entry is absent',
          });
          continue;
        }
        const digest = createHash('sha256').update(bytes).digest('hex');
        if (entry.path === 'scripts/research-sandbox.sh') {
          if (digest === entry.sha256) physicallyExact += 1;
          else routeProjected += 1;
          continue;
        }
        if (digest === entry.sha256 && bytes.length === entry.byteLength) {
          physicallyExact += 1;
          continue;
        }
        negatives.push({
          name: `the pinned entry ${entry.path}`,
          refused: false,
          observed: `the digest is ${digest} instead of ${entry.sha256}`,
        });
      }

      const launcher = ctx.launcher;
      const ok =
        negatives.every((negative) => negative.refused) &&
        physicallyExact > 0 &&
        routeProjected === 1 &&
        launcher.routeProjectionMatches &&
        launcher.observedNormalRouteBodyBytes === 3937;
      return {
        id: 'H01',
        name: 'the pinned input exact-set, the per-file digest, the version and the owner binding',
        ok,
        detail: `physically exact pinned entries ${physicallyExact}; the shared dispatcher is route-projected instead (physical identical: ${launcher.physicalIdenticalToFrozenBinding}, route projection SHA ${launcher.routeProjectionSha256})`,
        negatives,
      };
    },
  },
  {
    id: 'H02',
    name: 'the complete parent set and every session and axis are derived from independent evidence',
    run: () => {
      const ctx = context();
      const negatives: Negative[] = [];
      const sessions = ctx.dataset.manifest.calendar.sessions;
      const full = derivePhase41ParentSet(ctx.dataset.episodes, sessions);
      const fullDigest = phase41ParentSetDigestOf(full);

      // The parent set may NOT be derived from the delivered bars: a member whose bars are
      // removed stays a member of the denominator.
      const withoutOne = {
        ...ctx.dataset,
        factsBySession: new Map(
          [...ctx.dataset.factsBySession.entries()].map(([session, facts]) => [
            session,
            facts.filter((fact) => !fact.memberKey.includes('600003')),
          ]),
        ),
      };
      const barDerived = new Set<string>();
      for (const facts of withoutOne.factsBySession.values()) {
        for (const fact of facts) barDerived.add(fact.memberKey);
      }
      const registryDerived = new Set(
        [...full.bySession.values()].flatMap((members) => [...members]),
      );
      negatives.push({
        name: 'a parent set derived from the delivered bars',
        refused: barDerived.size !== registryDerived.size,
        observed: `the bar-derived set carries ${barDerived.size} members and the registry-derived set carries ${registryDerived.size}`,
      });
      const reduced = derivePhase41ParentSet(ctx.dataset.episodes.slice(1), sessions);
      negatives.push({
        name: 'one deleted security',
        refused: phase41ParentSetDigestOf(reduced) !== fullDigest,
        observed: 'the parent set digest of the reduced registry',
      });
      const firstRows = derivePhase41ParentSet(ctx.dataset.episodes.slice(0, 1), sessions);
      negatives.push({
        name: 'the first rows as the complete set',
        refused: phase41ParentSetDigestOf(firstRows) !== fullDigest,
        observed: 'the parent set digest of the truncated registry',
      });
      negatives.push(refuses('an episode with an unknown listing interval at actual admission', () => {
        const changed = new Map(ctx.shards.shardBytes);
        const path = PHASE41_FIXTURE_AXIS_SHARD_PATHS.PIT_PARENT_SET;
        const registry = JSON.parse(changed.get(path)!.toString('utf8'));
        registry.episodes[0].delistingStatus = 'UNKNOWN';
        changed.set(path, Buffer.from(JSON.stringify(registry)));
        return datasetOf(ctx, resignedManifest(ctx, changed), changed);
      }));
      negatives.push(refuses('coordinated registry/axis deletion and re-signing cannot shrink the trusted universe', () => {
        const changed = new Map(ctx.shards.shardBytes);
        const registryPath = PHASE41_FIXTURE_AXIS_SHARD_PATHS.PIT_PARENT_SET;
        const registry = JSON.parse(changed.get(registryPath)!.toString('utf8'));
        const removed = registry.episodes.shift();
        changed.set(registryPath, Buffer.from(JSON.stringify(registry)));
        for (const [path, bytes] of changed) {
          if (!path.endsWith('.jsonl')) continue;
          const remaining = bytes.toString('utf8').trim().split('\n').map(line => JSON.parse(line))
            .filter(row => row.symbol !== removed.code || row.exchange !== removed.exchange || row.episodeId !== removed.episodeId);
          changed.set(path, Buffer.from(remaining.map(row => JSON.stringify(row)).join('\n') + '\n'));
        }
        return datasetOf(ctx, resignedManifest(ctx, changed), changed);
      }));
      const ok = negatives.every((negative) => negative.refused);
      return {
        id: 'H02',
        name: 'the complete parent set and every session and axis are derived from independent evidence',
        ok,
        detail: `the parent set carries ${full.episodeCount} episodes over ${sessions.length} sessions; the digest is ${fullDigest}`,
        negatives,
      };
    },
  },
  {
    id: 'H03',
    name: 'the source-backed availability and the effective interval are decidable',
    run: () => {
      const ctx = context();
      const negatives: Negative[] = [];
      negatives.push(
        refuses('a fact whose availability is after the signal cutoff', () => {
          const mutated = new Map<string, Buffer>(ctx.shards.shardBytes);
          const qfq = ctx.shards.shardBytes.get(PHASE41_FIXTURE_AXIS_SHARD_PATHS.QFQ_CLOSE) as Buffer;
          mutated.set(
            PHASE41_FIXTURE_AXIS_SHARD_PATHS.QFQ_CLOSE,
            Buffer.from(
              `${qfq
                .toString('utf8')
                .replace(/"availableAt":"[^"]+"/u, '"availableAt":"2027-01-01T00:00:00Z"')}`,
              'utf8',
            ),
          );
          return datasetOf(ctx, resignedManifest(ctx, mutated), mutated);
        }),
      );
      negatives.push(
        refuses('a fact whose availability is the observation time', () => {
          const mutated = new Map<string, Buffer>(ctx.shards.shardBytes);
          const qfq = ctx.shards.shardBytes.get(PHASE41_FIXTURE_AXIS_SHARD_PATHS.QFQ_CLOSE) as Buffer;
          mutated.set(
            PHASE41_FIXTURE_AXIS_SHARD_PATHS.QFQ_CLOSE,
            Buffer.from(
              `${qfq
                .toString('utf8')
                .replace(/"availableAt":"[^"]+"/u, '"availableAt":"2026-07-02T00:00:00Z"')}`,
              'utf8',
            ),
          );
          return datasetOf(ctx, resignedManifest(ctx, mutated), mutated);
        }),
      );
      for (const [key, value] of [['version', 'UNKNOWN_VERSION'], ['sourceRef', 'caller-asserted-source'], ['effectiveFrom', '2026-02-30']] as const) {
        negatives.push(refuses(`unproved or invalid fact metadata: ${key}`, () => {
          const changed = new Map(ctx.shards.shardBytes);
          const path = PHASE41_FIXTURE_AXIS_SHARD_PATHS.QFQ_CLOSE;
          const lines = changed.get(path)!.toString('utf8').trim().split('\n');
          const row = JSON.parse(lines[0]!); row[key] = value; lines[0] = JSON.stringify(row);
          changed.set(path, Buffer.from(lines.join('\n') + '\n'));
          return datasetOf(ctx, resignedManifest(ctx, changed), changed);
        }));
      }
      negatives.push(
        refuses('a manifest that consumes a financial field', () =>
          parsePhase41DatasetManifest(
            mutatedManifest(ctx, (record) => {
              record.financialConsumptionFields = ['revenue'];
            }),
          ),
        ),
      );
      negatives.push(
        refuses('a manifest that omits a required axis', () =>
          parsePhase41DatasetManifest(
            mutatedManifest(ctx, (record) => {
              record.axes = ['QFQ_CLOSE'];
            }),
          ),
        ),
      );
      for (const kind of ['missing', 'unknown', 'late', 'schema', 'version'] as const) {
        const changed = new Map(ctx.shards.shardBytes), path = PHASE41_FIXTURE_AXIS_SHARD_PATHS.B0_COMPARISON;
        const document = JSON.parse(changed.get(path)!.toString('utf8'));
        if (kind === 'missing') document.rows.splice(4, 1);
        if (kind === 'unknown') { document.rows[4].quality = 'U'; document.rows[4].unknownReason = 'unproven'; }
        if (kind === 'late') document.rows[4].availableAt = '2099-01-01T00:00:00Z';
        if (kind === 'schema') document.unrecognised = true;
        if (kind === 'version') document.rows[4].version = 'unknown-version';
        changed.set(path, Buffer.from(JSON.stringify(document) + '\n'));
        const control = refuses(`B0 non-session ${kind} facts fail semantic admission after re-signing`, () =>
          datasetOf(ctx, resignedManifest(ctx, changed), changed));
        negatives.push({ ...control, refused: control.refused && /comparison_/.test(control.observed) });
      }
      const ok = negatives.every((negative) => negative.refused);
      return {
        id: 'H03',
        name: 'the source-backed availability and the effective interval are decidable',
        ok,
        detail: `the signal cutoff is ${ctx.dataset.manifest.calendar.signalCutoff}; the financial consumption set is empty`,
        negatives,
      };
    },
  },
  {
    id: 'H04',
    name: 'the formula DAG lists the exact endpoints and the calendar may not be compressed',
    run: () => {
      const ctx = context();
      const negatives: Negative[] = [];
      const sessions = ctx.dataset.manifest.calendar.sessions;
      const decisionIndex = sessions.indexOf(ctx.dataset.manifest.calendar.decisionDate);
      const resolutions = resolvePhase41FormulaDag(sessions, decisionIndex);
      const r120 = resolutions.find((resolution) => resolution.nodeId === 'STOCK_R120');
      const ma20 = resolutions.find((resolution) => resolution.nodeId === 'STOCK_MA20');
      const lag5 = resolutions.find((resolution) => resolution.nodeId === 'STOCK_MA20_LAG5');
      const atr = resolutions.find((resolution) => resolution.nodeId === 'STOCK_ATR20');
      negatives.push({
        name: 'a calendar with the warm-up sessions removed',
        refused: phase41EarliestRequiredInput(sessions.slice(0, 40), 39).ok === false,
        observed: 'the endpoint resolution of the shortened calendar',
      });
      // The 121st close: the R120 node needs the session at decision-120.
      negatives.push({
        name: 'the R120 endpoint is not the 121st close',
        refused: r120?.earliestInputIndex === decisionIndex - 120,
        observed: `the R120 endpoint is the session index ${String(r120?.earliestInputIndex)}`,
      });
      negatives.push({
        name: 'the MA20 endpoint is off by one',
        refused: ma20?.earliestInputIndex === decisionIndex - 19,
        observed: `the MA20 endpoint is the session index ${String(ma20?.earliestInputIndex)}`,
      });
      negatives.push({
        name: 'the lagged MA20 endpoint is off by one',
        refused: lag5?.earliestInputIndex === decisionIndex - 24,
        observed: `the lagged MA20 endpoint is the session index ${String(lag5?.earliestInputIndex)}`,
      });
      negatives.push({
        name: 'the ATR20 endpoint is off',
        refused: atr?.earliestInputIndex === decisionIndex - 20 && atr.windowStartIndex === decisionIndex - 19 && atr.windowEndIndex === decisionIndex,
        observed: `the ATR20 endpoint is the session index ${String(atr?.earliestInputIndex)}`,
      });
      const ok = negatives.every((negative) => negative.refused);
      return {
        id: 'H04',
        name: 'the formula DAG lists the exact endpoints and the calendar may not be compressed',
        ok,
        detail: `the R120 endpoint is the session index ${String(r120?.earliestInputIndex)}; the warm-up boundary is ${phase41WarmupBoundary(sessions)}`,
        negatives,
      };
    },
  },
  {
    id: 'H05',
    name: 'the dynamic grouping, the listing and the delisting and the IPO insufficiency are recomputable',
    run: () => {
      const ctx = context();
      const negatives: Negative[] = [];
      const sessions = ctx.dataset.manifest.calendar.sessions;
      const ipo = buildPhase41FixtureShards({ activationSha256: ctx.authority.activationSha256,
        contractSha256: ctx.authority.contractSha256, inputManifestSha256: ctx.authority.inputManifestSha256 }, 'KNOWN_IPO');
      const ipoDataset = datasetOf(ctx, ipo.manifestBytes, ipo.shardBytes);
      const ipoArm = runPhase41Arm(ipoDataset, 'ELG-C4-D3-ATR15', '5bp');
      negatives.push({ name: 'proven IPO warm-up is distinguished from unknown missing facts',
        refused: ipoDataset.episodes.length === 8 && ipoArm.published.observableSymbols.length === 7
          && !ipoArm.published.observableSymbols.includes('SSE|688004|E1') && ipoArm.verification.ok,
        observed: `registry=${ipoDataset.episodes.length}, observable=${ipoArm.published.observableSymbols.length}, independent=${ipoArm.verification.ok}` });
      const episode = ctx.dataset.episodes[0]!;
      const interval = { ...episode, listingEffectiveDate: sessions[3]!, delistingStatus: 'CONFIRMED_DATE' as const,
        delistingEffectiveDate: sessions[6]! };
      const intervalParent = derivePhase41ParentSet([interval], sessions);
      negatives.push({ name: 'confirmed listing/delisting intervals determine exact membership',
        refused: intervalParent.bySession.get(sessions[2]!)!.length === 0
          && intervalParent.bySession.get(sessions[3]!)!.length === 1
          && intervalParent.bySession.get(sessions[5]!)!.length === 1
          && intervalParent.bySession.get(sessions[6]!)!.length === 0,
        observed: 'inclusive listing, exclusive delisting, no bars consulted' });
      for (const [name, episodes] of [
        ['overlapping reused-code episodes are rejected', [interval, { ...interval, episodeId: 'E2' }]],
        ['invalid calendar dates are rejected', [{ ...interval, listingEffectiveDate: '2026-02-30' }]],
      ] as const) {
        let refused = false; try { derivePhase41ParentSet(episodes, sessions); } catch { refused = true; }
        negatives.push({ name, refused, observed: 'actual parent derivation called' });
      }
      const parentSet = derivePhase41ParentSet(ctx.dataset.episodes, sessions);
      const groupIdBySession = new Map<string, Map<string, string | null>>();
      const closeBySession = new Map<string, Map<string, number | null>>();
      for (const [session, facts] of ctx.dataset.factsBySession) {
        const assignments = new Map<string, string | null>();
        const closes = new Map<string, number | null>();
        for (const fact of facts) {
          assignments.set(fact.memberKey, fact.groupId);
          closes.set(fact.memberKey, fact.qfqCloseFen);
        }
        groupIdBySession.set(session, assignments);
        closeBySession.set(session, closes);
      }
      const chain = buildPhase41GroupChain({
        sessions,
        parentMembersBySession: parentSet.bySession,
        groupIdBySession,
        closeBySession,
        listingEffectiveBySymbol: new Map(),
      });
      // A classification series that carries only the CURRENT label cannot rebuild the past.
      const currentOnly = new Map<string, Map<string, string | null>>();
      for (const session of sessions) {
        currentOnly.set(
          session,
          session === ctx.dataset.manifest.calendar.decisionDate
            ? (groupIdBySession.get(session) as Map<string, string | null>)
            : new Map<string, string | null>(),
        );
      }
      const currentChain = buildPhase41GroupChain({
        sessions,
        parentMembersBySession: parentSet.bySession,
        groupIdBySession: currentOnly,
        closeBySession,
        listingEffectiveBySymbol: new Map(),
      });
      const earlyValue = currentChain.seriesByGroup.get('G01')?.values[40] ?? null;
      negatives.push({
        name: 'a classification without a dated history rebuilds the past',
        refused: earlyValue === null,
        observed: `the G01 value at the session 40 is ${String(earlyValue)}`,
      });
      // A member with a missing close may not be silently excluded.
      const withGap = new Map<string, Map<string, number | null>>();
      for (const [session, closes] of closeBySession) {
        const copy = new Map(closes);
        if (session === sessions[40]) {
          const first = [...copy.keys()][0];
          if (first !== undefined) copy.set(first, null);
        }
        withGap.set(session, copy);
      }
      const gapped = buildPhase41GroupChain({
        sessions,
        parentMembersBySession: parentSet.bySession,
        groupIdBySession,
        closeBySession: withGap,
        listingEffectiveBySymbol: new Map(),
      });
      negatives.push({
        name: 'a member with a missing bar inside a group',
        refused: gapped.blocked.length > 0,
        observed: `the blocked group sessions ${gapped.blocked.length}`,
      });
      const ok = negatives.every((negative) => negative.refused);
      return {
        id: 'H05',
        name: 'the dynamic grouping, the listing and the delisting and the IPO insufficiency are recomputable',
        ok,
        detail: `the chain carries ${chain.groupIds.length} groups; the blocked sessions are ${chain.blocked.length}`,
        negatives,
      };
    },
  },
  {
    id: 'H06',
    name: 'the four arms carry the original signal and target and the independent oracle agrees',
    run: () => {
      const ctx = context();
      const negatives: Negative[] = [];
      let allVerified = true;
      const details: string[] = [];
      for (const arm of ctx.outcome.arms) {
        if (!arm.verification.ok) {
          allVerified = false;
          details.push(`${arm.armId}|${arm.costSliceId}: ${arm.verification.failures.slice(0, 3).join('; ')}`);
        }
      }
      // A future fact does not change the decision of the decision session.
      const futureShards = buildPhase41FixtureShards({
        activationSha256: ctx.authority.activationSha256,
        contractSha256: ctx.authority.contractSha256,
        inputManifestSha256: ctx.authority.inputManifestSha256,
      });
      const mutate = (predicate: (sessionDate: string) => boolean, delta: number): Map<string, Buffer> => {
        const mutated = new Map<string, Buffer>(futureShards.shardBytes);
        const path = PHASE41_FIXTURE_AXIS_SHARD_PATHS.QFQ_CLOSE;
        const bytes = futureShards.shardBytes.get(path) as Buffer;
        const lines = bytes.toString('utf8').split('\n').map((line) => {
          if (line.trim().length === 0) return line;
          const row = JSON.parse(line) as Record<string, unknown>;
          if (predicate(String(row.sessionDate))) {
            for (const key of ['openFen', 'highFen', 'lowFen', 'closeFen']) row[key] = Number(row[key]) + delta;
          }
          return JSON.stringify(row);
        });
        mutated.set(path, Buffer.from(`${lines.join('\n')}\n`, 'utf8'));
        return mutated;
      };
      const futureChanged = mutate((date) => date > ctx.dataset.manifest.calendar.executionDate, 13);
      const futureDataset = datasetOf(ctx, resignedManifest(ctx, futureChanged), futureChanged);
      const futureArm = runPhase41Arm(futureDataset, 'ELG-R15-CONTROL', '5bp');
      const baseArm = ctx.outcome.arms.find(
        (arm) => arm.armId === 'ELG-R15-CONTROL' && arm.costSliceId === '5bp',
      );
      negatives.push({
        name: 'a future fact changed the decision of the decision session',
        refused:
          canonicalDigest({ ...futureArm.published, groupSeries: futureArm.published.groupSeries.filter(row => row.sessionDate <= ctx.dataset.manifest.calendar.decisionDate) }) ===
          canonicalDigest({ ...baseArm!.published, groupSeries: baseArm!.published.groupSeries.filter(row => row.sessionDate <= ctx.dataset.manifest.calendar.decisionDate) }),
        observed: 'the selection of the mutated fixture',
      });
      // A consumed fact changes the canonical fact identity.
      const consumedChanged = mutate((date) => date === ctx.dataset.manifest.calendar.decisionDate, 7);
      const consumedDataset = datasetOf(ctx, resignedManifest(ctx, consumedChanged), consumedChanged);
      negatives.push({
        name: 'a consumed fact changed the canonical fact identity',
        refused:
          consumedDataset.canonicalFactIdentity !== ctx.dataset.canonicalFactIdentity,
        observed: 'the canonical fact identity of the mutated fixture',
      });
      const ok = allVerified && negatives.every((negative) => negative.refused);
      return {
        id: 'H06',
        name: 'the four arms carry the original signal and target and the independent oracle agrees',
        ok,
        detail: `the independent verification of the twelve arm/cost cases passed: ${allVerified}; ${details.join(' | ')}`,
        negatives,
      };
    },
  },
  {
    id: 'H07',
    name: 'the date quantity and price rules really reach the producer and the verifier',
    run: () => {
      const ctx = context();
      const negatives: Negative[] = [];
      const mainRule = ctx.dataset.rules.find((rule) => rule.board === 'MAIN');
      const starRule = ctx.dataset.rules.find((rule) => rule.board === 'STAR');
      if (mainRule === undefined || starRule === undefined) {
        throw new Error('the fixture does not carry the two quantity regimes');
      }
      negatives.push({
        name: 'the minimum of 200 and the step of 1 differ from the whole lot of 100',
        refused:
          phase41FloorBuyQty(201, starRule) === 201 && phase41FloorBuyQty(201, mainRule) === 200,
        observed: `the STAR floor of 201 is ${phase41FloorBuyQty(201, starRule)} and the main-board floor is ${phase41FloorBuyQty(201, mainRule)}`,
      });
      negatives.push({
        name: 'the producer and the verifier agree on the quantity floor',
        refused:
          phase41FloorBuyQty(201, starRule) === v41FloorBuyQty(201, starRule) &&
          phase41FloorBuyQty(4501, starRule) === v41FloorBuyQty(4501, starRule) &&
          phase41FloorBuyQty(101, mainRule) === v41FloorBuyQty(101, mainRule) &&
          phase41FloorSellQty(37, starRule) === v41FloorSellQty(37, starRule),
        observed: 'the two independent floors',
      });
      const arm = ctx.outcome.arms.find(
        (entry) => entry.armId === 'ELG-R15-CONTROL' && entry.costSliceId === '5bp',
      );
      const orders = (arm?.run.journal.events ?? [])
        .filter((event) => event.kind === 'ORDER_CREATED')
        .map((event) => event.payload.order as { symbol: string; requestedQty: number; side: string });
      const starBuys = orders.filter(
        (order) => order.side === 'buy' && order.symbol.includes('688'),
      );
      const nonWholeLotStarBuy = starBuys.find((order) => order.requestedQty % 100 !== 0);
      negatives.push({
        name: 'the producer emitted no rule-legal non-whole-lot STAR buy',
        refused: nonWholeLotStarBuy !== undefined,
        observed: `the STAR buy quantities are ${starBuys.map((order) => order.requestedQty).join(',')}`,
      });
      const mainBuys = orders.filter((order) => order.side === 'buy' && !order.symbol.includes('688'));
      negatives.push({
        name: 'the main-board buy is not a whole lot',
        refused: mainBuys.length > 0 && mainBuys.every((order) => order.requestedQty % 100 === 0),
        observed: `the main-board buy quantities are ${mainBuys.map((order) => order.requestedQty).join(',')}`,
      });
      const expired = resolvePhase41DateRule(
        ctx.dataset.rules.map((rule) => ({ ...rule, effectiveTo: '2026-01-01' })),
        { exchange: 'SSE', board: 'MAIN', sessionDate: '2026-06-01' },
      );
      negatives.push({
        name: 'an expired rule',
        refused: expired.ok === false,
        observed: expired.ok ? 'the expired rule was accepted' : expired.detail,
      });
      const wrongBoard = resolvePhase41DateRule(ctx.dataset.rules, {
        exchange: 'SZSE',
        board: 'STAR',
        sessionDate: '2026-06-01',
      });
      negatives.push({
        name: 'a rule of another board',
        refused: wrongBoard.ok === false,
        observed: wrongBoard.ok ? 'the wrong-board rule was accepted' : wrongBoard.detail,
      });
      const rulePath = 'axis/date-rules.json';
      const changedRules = new Map(ctx.shards.shardBytes);
      const ruleDocument = JSON.parse(changedRules.get(rulePath)!.toString('utf8'));
      ruleDocument.rules[0].minBuyQty += 1;
      changedRules.set(rulePath, Buffer.from(JSON.stringify(ruleDocument) + '\n'));
      negatives.push(refuses('self-resigned rule values cannot reuse a trusted source URI', () =>
        datasetOf(ctx, resignedManifest(ctx, changedRules), changedRules)));
      const ok = negatives.every((negative) => negative.refused);
      return {
        id: 'H07',
        name: 'the date quantity and price rules really reach the producer and the verifier',
        ok,
        detail: `the main-board rule is ${mainRule.ruleId} (${mainRule.minBuyQty}/${mainRule.buyQtyStep}) and the STAR rule is ${starRule.ruleId} (${starRule.minBuyQty}/${starRule.buyQtyStep}); the emitted STAR buy quantity is ${String(nonWholeLotStarBuy?.requestedQty)}`,
        negatives,
      };
    },
  },
  {
    id: 'H08',
    name: 'the inherited semantics regression and the new rule execution reaches a real fill',
    run: () => {
      const ctx = context();
      const negatives: Negative[] = [];
      const inherited = phase41LegacyParity();
      for (const fixture of inherited.fixtures) {
        negatives.push({ name: `accepted fixture parity: ${fixture.path.split('/').at(-1)}`,
          refused: fixture.equal && fixture.independentlyVerified,
          observed: JSON.stringify(fixture) });
      }

      const arm = ctx.outcome.arms.find(
        (entry) => entry.armId === 'ELG-C4-D3-ATR15' && entry.costSliceId === '5bp',
      );
      const kinds = new Set((arm?.run.journal.events ?? []).map((event) => event.kind));
      const required = [
        'ENGINE_INITIALIZED',
        'MARKET_FACTS_BOUND',
        'ORDER_CREATED',
        'RESERVATION_CREATED',
        'ORDER_FILL_COMMITTED',
        'LOT_SETTLED',
        'COMPANY_ACTION_APPLIED',
        'SESSION_CLOSED',
      ];
      const missing = required.filter((kind) => !kinds.has(kind));
      negatives.push({
        name: 'the journal lacks a lifecycle event',
        refused: missing.length === 0,
        observed: `the missing kinds are ${missing.join(',')}`,
      });
      const control = ctx.outcome.arms.find(
        (entry) => entry.armId === 'ELG-R15-CONTROL' && entry.costSliceId === '5bp',
      );
      const controlChains = (control?.run.journal.events ?? []).filter(
        (event) => event.kind === 'CHAIN_CREATED',
      ).length;
      const gridChains = (arm?.run.journal.events ?? []).filter(
        (event) => event.kind === 'CHAIN_CREATED',
      ).length;
      negatives.push({
        name: 'the control arm created a grid chain',
        refused: controlChains === 0,
        observed: `the control arm created ${controlChains} chains`,
      });
      negatives.push({
        name: 'the grid arm created no chain',
        refused: gridChains > 0,
        observed: `the grid arm created ${gridChains} chains`,
      });
      const sells = (arm?.run.journal.events ?? [])
        .filter((event) => event.kind === 'ORDER_CREATED')
        .map((event) => event.payload.order as { side: string; symbol: string; requestedQty: number })
        .filter((order) => order.side === 'sell');
      negatives.push({
        name: 'no sell was ever created',
        refused: sells.length > 0,
        observed: `the created sells are ${sells.length}`,
      });
      const fills = (arm?.run.journal.events ?? []).filter(
        (event) => event.kind === 'ORDER_FILL_COMMITTED',
      ).length;
      negatives.push({
        name: 'no fill was ever committed',
        refused: fills > 0,
        observed: `the committed fills are ${fills}`,
      });
      // The 20bp and the 50bp stress slices must really run.
      const stress = ctx.outcome.arms.filter((entry) => entry.costSliceId !== '5bp');
      negatives.push({
        name: 'the 20bp and the 50bp stress slices did not run',
        refused:
          stress.length === 8 &&
          new Set(stress.map(entry => `${entry.armId}|${entry.costSliceId}`)).size === 8 &&
          stress.every((entry) => entry.run.journal.eventCount > 0 && entry.verification.ok),
        observed: `the stress arms are ${stress.map((entry) => `${entry.armId}|${entry.costSliceId}`).join(',')}`,
      });
      const ok = negatives.every((negative) => negative.refused);
      return {
        id: 'H08',
        name: 'the inherited semantics regression and the new rule execution reaches a real fill',
        ok,
        detail: `the D3 arm ran ${String(arm?.run.journal.eventCount)} events; the created sells are ${sells.map((sell) => `${sell.symbol}:${sell.requestedQty}`).join(',')}`,
        negatives,
      };
    },
  },
  {
    id: 'H09',
    name: 'the empty opening, the missing fact, the halt, the price limit and the funding are distinguished',
    run: () => {
      const ctx = context();
      const negatives: Negative[] = [];
      const inherited = phase41LegacyParity();
      const reasons = new Set(inherited.fixtures.flatMap(row => row.resolutionReasons));
      for (const reason of ['SUSPENDED', 'LIMIT_UP', 'LIMIT_DOWN', 'NO_LIQUIDITY', 'UNKNOWN_FACT', 'PROPOSAL_ACCEPTED']) {
        negatives.push({ name: `actual inherited runner outcome: ${reason}`, refused: reasons.has(reason), observed: [...reasons].sort().join(',') });
      }
      const controlled = phase41ControlledFundingAndNoIntent();
      negatives.push({ name: 'positive buy proposal with insufficient funding commits no fill',
        refused: controlled.fundingReason === 'FUNDING_INSUFFICIENT' && controlled.fundingFillCount === 0 && controlled.fundingVerified,
        observed: JSON.stringify(controlled) });
      negatives.push({ name: 'a true all-cash/no-intent boundary invents no order or fill',
        refused: controlled.noIntentOrderCount === 0 && controlled.noIntentFillCount === 0 && controlled.noIntentVerified,
        observed: JSON.stringify(controlled) });

      const arm = ctx.outcome.arms.find(
        (entry) => entry.armId === 'ELG-C4-D3-ATR15' && entry.costSliceId === '5bp',
      );
      const events = arm?.run.journal.events ?? [];
      const firstFillIndex = events.findIndex((event) => event.kind === 'ORDER_FILL_COMMITTED');
      const firstOrderIndex = events.findIndex((event) => event.kind === 'ORDER_CREATED');
      negatives.push({
        name: 'the opening was not empty',
        refused: firstOrderIndex >= 0 && firstFillIndex > firstOrderIndex,
        observed: `the first order is at ${firstOrderIndex} and the first fill at ${firstFillIndex}`,
      });
      const fillsWithoutReservation = events.some(
        (event) =>
          event.kind === 'ORDER_FILL_COMMITTED' &&
          (event.payload.orderBefore as { side: string }).side === 'buy' &&
          (event.payload.reservationBefore as { orderId: string } | null) === null,
      );
      negatives.push({
        name: 'a buy filled without a reservation',
        refused: !fillsWithoutReservation,
        observed: 'the buy fills without a reservation',
      });
      // The warm-up must not become an economic trajectory: the first closed economic
      // session must be the DECISION session itself.
      const firstClosedDate = (arm?.run.journal.events ?? [])
        .filter((event) => event.kind === 'SESSION_CLOSED')
        .map((event) => event.sessionDate)
        .sort()[0];
      negatives.push({
        name: 'the economic trajectory starts before the decision boundary',
        refused: firstClosedDate === ctx.dataset.manifest.calendar.decisionDate,
        observed: `the first closed economic session is ${String(firstClosedDate)}`,
      });
      // No new signal means the target stays frozen. A rounded core target may
      // legitimately become zero at the board minimum; prove that cause explicitly.
      const fixture = arm?.fixture;
      const firstTarget = fixture?.sessions[0]?.sessionFact;
      const targetsFrozen = fixture !== undefined && fixture.sessions.every(session =>
        e3CanonicalDigest({ selected: session.sessionFact.selectedSymbols, weights: session.sessionFact.symbolWeights })
        === e3CanonicalDigest({ selected: firstTarget?.selectedSymbols, weights: firstTarget?.symbolWeights }));
      const exitEvents = events.filter(event => event.kind === 'ORDER_CREATED'
        && (event.payload.order as { reason: string }).reason === 'REBALANCE_EXIT');
      const exitsExplained = exitEvents.every(event => {
        const order = event.payload.order as { symbol: string };
        const session = fixture?.sessions[event.sessionIndex];
        const fact = session?.symbolFacts.find(row => row.symbol === order.symbol);
        const weight = session?.sessionFact.symbolWeights.find(row => row.symbol === order.symbol)?.weightPpm;
        const nav = events.find(row => row.kind === 'SESSION_CLOSED' && row.sessionIndex === event.sessionIndex)?.payload.navFen;
        const risk = events.filter(row => row.kind === 'RISK_STATE_CHANGED' && row.sessionIndex <= event.sessionIndex
          && row.payload.localOrGlobal === 'LOCAL').at(-1)?.payload.after as { targetExposurePpm: number } | undefined;
        const sourceFact = ctx.dataset.factsBySession.get(event.sessionDate)?.find(row => row.memberKey === order.symbol);
        const rule = ctx.dataset.rules.find(row => row.exchange === sourceFact?.exchange && row.board === sourceFact?.board);
        if (!fact?.rawCloseFen || !weight || !rule || !risk || typeof nav !== 'number') return false;
        const rawTarget = Math.floor(Math.floor(nav * risk.targetExposurePpm * weight / 1_000_000_000_000) / fact.rawCloseFen);
        const controlTarget = v41FloorBuyQty(rawTarget, rule);
        return v41FloorBuyQty(Math.floor(controlTarget * 700_000 / 1_000_000), rule) === 0;
      });
      negatives.push({
        name: 'absence of a new decision never clears the frozen target',
        refused: targetsFrozen && exitsExplained,
        observed: `${exitEvents.length} REBALANCE_EXIT orders independently checked against the dated minimum; frozen targets preserved`,
      });
      const ok = negatives.every((negative) => negative.refused);
      return {
        id: 'H09',
        name: 'the empty opening, the missing fact, the halt, the price limit and the funding are distinguished',
        ok,
        detail: `the first closed economic session is ${String(firstClosedDate)} and the decision date is ${ctx.dataset.manifest.calendar.decisionDate}`,
        negatives,
      };
    },
  },
  {
    id: 'H10',
    name: 'the cash, the reservation, the holding, the action and the NAV conserve to the fen',
    run: () => {
      const ctx = context();
      const negatives: Negative[] = [];
      for (const arm of ctx.outcome.arms) {
        if (!arm.verification.ok) {
          negatives.push({
            name: `the independent conservation of ${arm.armId}|${arm.costSliceId}`,
            refused: false,
            observed: arm.verification.failures.slice(0, 3).join('; '),
          });
        }
      }
      // A coordinated tamper of the journal with a RE-CONNECTED hash chain must still be
      // found by the independent replay.
      const arm = ctx.outcome.arms.find(
        (entry) => entry.armId === 'ELG-R15-CONTROL' && entry.costSliceId === '5bp',
      );
      const stockShards = buildPhase41FixtureShards({ activationSha256: ctx.authority.activationSha256,
        contractSha256: ctx.authority.contractSha256, inputManifestSha256: ctx.authority.inputManifestSha256 }, 'STOCK_ACTION');
      const stockDataset = datasetOf(ctx, stockShards.manifestBytes, stockShards.shardBytes);
      const stockArm = runPhase41Arm(stockDataset, 'ELG-C4-D3-ATR15', '5bp');
      const stockEvents = stockArm.run.journal.events.filter(event => event.kind === 'COMPANY_ACTION_APPLIED'
        && (event.payload.lotTransforms as unknown[]).length > 0);
      negatives.push({ name: 'full admitted adapter pipeline executes stock transformations and independently verifies',
        refused: stockArm.verification.ok && stockEvents.length > 0,
        observed: `applied stock events=${stockEvents.length}, verified=${stockArm.verification.ok}, failures=${stockArm.verification.failures.join(';')}` });
      for (const control of phase41ActionFalsification()) {
        negatives.push({ ...control, observed: 'actual accepted action fixture, altered payload, recomputed complete event chain' });
      }
      const tampered = tamperJournal(arm);
      let tamperFailures = 0;
      if (tampered !== null && arm !== undefined) {
        const verificationInput = {
          armId: arm.armId,
          cellId: arm.cellId,
          dataset: ctx.dataset,
          sessionRules: resolvePhase41SessionRules(
            ctx.dataset,
            ctx.dataset.manifest.calendar.sessions.slice(ctx.outcome.decisionIndex),
          ),
          facts: {
            sessions: ctx.dataset.manifest.calendar.sessions,
            decisionIndex: ctx.outcome.decisionIndex,
            parentMembersBySession: derivePhase41ParentSet(
              ctx.dataset.episodes,
              ctx.dataset.manifest.calendar.sessions,
            ).bySession,
            groupIdBySession: new Map(),
            qfqCloseBySession: new Map(),
            volumeBySession: new Map(),
            listingEffectiveBySymbol: new Map(),
            rulesBySymbol: new Map(),
            benchmarkClose: ctx.dataset.p0Close,
          },
          fixture: arm.fixture,
          published: arm.published,
          events: tampered as readonly E3Event[],
          finalState: arm.run.finalState,
          costBps: 5,
        };
        tamperFailures = verifyPhase41Arm(verificationInput).failures.length;
        const pristineInput = { ...verificationInput, events: arm.run.journal.events };
        for (const [name, fixture] of [
          ['arm', { ...arm.fixture, armId: 'ELG-C4-D4-ATR20' }],
          ['cost', { ...arm.fixture, costSliceId: '50bp' }],
          ['time', { ...arm.fixture, sessions: arm.fixture.sessions.map((session, index) => index === 0
            ? { ...session, sessionCloseAt: '2099-01-01T07:00:00Z', isCanonicalSession: false } : session) }],
        ] as const) {
          const check = verifyPhase41Arm({ ...pristineInput, fixture });
          negatives.push({ name: `fixture ${name} cannot override trusted execution context`,
            refused: !check.ok && check.failures.some(row => /identity differs|metadata differs/.test(row)),
            observed: 'actual verifier bound to the admitted arm/cell/cost/calendar context' });
        }

        const orderEvents = JSON.parse(JSON.stringify(arm.run.journal.events)) as E3Event[];
        const firstCreated = orderEvents.find(event => event.kind === 'ORDER_CREATED');
        if (!firstCreated) throw new Error('order-quantity control requires a real order');
        const order = firstCreated.payload.order as { requestedQty: number; remainingQty: number };
        order.requestedQty += 100; order.remainingQty += 100;
        let previous = '0'.repeat(64);
        const rechained = orderEvents.map(event => {
          const { eventSha256: discarded, ...withoutHash } = event;
          void discarded;
          const body = { ...withoutHash, previousEventSha256: previous };
          const eventSha256 = e3CanonicalDigest(body); previous = eventSha256;
          return { ...body, eventSha256 };
        });
        const intentRejection = verifyPhase41Arm({ ...pristineInput, events: rechained });
        negatives.push({ name: 'a re-signed order quantity violates independently derived intent',
          refused: intentRejection.failures.some(failure => failure.includes('PHASE41-INTENT')),
          observed: 'requested and remaining quantity changed together; complete hash chain recomputed' });
        for (const key of ['maxFillQty', 'qfqAtr20Fen', 'rawHighFen'] as const) {
          const fixture = { ...arm.fixture, sessions: arm.fixture.sessions.map((session, index) => index !== 0 ? session : {
            ...session, symbolFacts: session.symbolFacts.map((fact, member) => member !== 0 ? fact : {
              ...fact, [key]: Number(fact[key]) + 1,
            }),
          }) };
          negatives.push({ name: `a producer fixture cannot forge source ${key}`,
            refused: !verifyPhase41Arm({ ...pristineInput, fixture }).ok,
            observed: 'execution envelope altered with the admitted source unchanged' });
        }
        const actionFixture = { ...arm.fixture, sessions: arm.fixture.sessions.map(session => ({
          ...session, companyActionFacts: session.companyActionFacts.map(action => ({
            ...action, dividendPerShareFen: action.dividendPerShareFen === null ? null : action.dividendPerShareFen + 1,
          })),
        })) };
        negatives.push({ name: 'a producer fixture cannot rewrite the source dividend rate',
          refused: !verifyPhase41Arm({ ...pristineInput, fixture: actionFixture }).ok,
          observed: 'company-action envelope altered with the admitted source unchanged' });
        const state = JSON.parse(JSON.stringify(arm.run.finalState)) as Record<string, unknown>;
        const lots = state.lots as Record<string, unknown>[];
        if (lots.length === 0) throw new Error('full-state falsification requires an actual holding');
        lots[0]!.settledQty = Number(lots[0]!.settledQty) + 1;
        negatives.push({
          name: 'a changed settled lot is rejected by complete-state replay',
          refused: !verifyPhase41Arm({ ...pristineInput, finalState: state as unknown as typeof arm.run.finalState }).ok,
          observed: 'same authentic journal, modified final settled quantity',
        });
        const pending = JSON.parse(JSON.stringify(arm.run.finalState)) as Record<string, unknown>;
        pending.pendingCashCredits = [{ receivableId: 'FORGED_CREDIT', netFen: 1 }];
        negatives.push({
          name: 'a forged pending credit cannot hide behind unchanged cash totals',
          refused: !verifyPhase41Arm({ ...pristineInput, finalState: pending as unknown as typeof arm.run.finalState }).ok,
          observed: 'same authentic journal and aggregate balances, changed pending-credit set',
        });
        const technical = arm.published.technicalRows;
        for (const [name, published] of [
          ['duplicate technical identity', { ...arm.published, technicalRows: [...technical, technical[0]!] }],
          ['non-finite technical value', { ...arm.published, technicalRows: technical.map((row, index) => index === 0 ? { ...row, ma20: Number.NaN } : row) }],
          ['duplicate weight identity', { ...arm.published, symbolWeights: [...arm.published.symbolWeights, arm.published.symbolWeights[0]!] }],
          ['missing group contributor', { ...arm.published, groupSeries: arm.published.groupSeries.map(row => row.participants.length ? { ...row, participants: row.participants.slice(1) } : row) }],
        ] as const) {
          negatives.push({ name: `${name} is rejected independently`,
            refused: !verifyPhase41Arm({ ...pristineInput, published }).ok,
            observed: 'published output changed; source facts, events and final state unchanged' });
        }
      }
      negatives.push({
        name: 'a coordinated and re-chained journal tamper was not found',
        refused: tamperFailures > 0,
        observed: `the independent replay reported ${tamperFailures} failures on the tampered journal`,
      });
      const ok = negatives.every((negative) => negative.refused);
      return {
        id: 'H10',
        name: 'the cash, the reservation, the holding, the action and the NAV conserve to the fen',
        ok,
        detail: `the twelve arm/cost cases conserve to the fen under the independent replay; the coordinated tamper was ${tampered === null ? 'not produced' : 'produced'}`,
        negatives,
      };
    },
  },
  {
    id: 'H11',
    name: 'two real independent child processes and two physical roots produce the same economic bytes',
    run: () => {
      const ctx = context();
      const negatives: Negative[] = [];
      const tsx = resolve(HERE, '../../../../node_modules/tsx/dist/loader.mjs');
      const gate = resolve(HERE, 'elg-historical-adapter-gate.ts');
      const run = (output: string): Record<string, string> => {
        const child = spawnSync(
          process.execPath,
          ['--import', tsx, gate, '--mode', 'digest', '--output', output],
          { encoding: 'utf8', cwd: resolve(HERE, '../../../../'), timeout: 120000, maxBuffer: 16 * 1024 * 1024,
            env: { ...process.env, GOMAXPROCS: '2', UV_THREADPOOL_SIZE: '2' } },
        );
        writeFileSync(resolve(output, 'child-exit.json'), JSON.stringify({ pid: child.pid,
          status: child.status, signal: child.signal,
          error: child.error ? { name: child.error.name, message: child.error.message,
            code: (child.error as NodeJS.ErrnoException).code } : null,
          stdoutBytes: Buffer.byteLength(child.stdout ?? ''), stderrBytes: Buffer.byteLength(child.stderr ?? ''),
        }));
        writeFileSync(resolve(output, 'child-stdout.log'), child.stdout ?? '');
        writeFileSync(resolve(output, 'child-stderr.log'), child.stderr ?? '');
        if (child.status !== 0) throw new Error(`digest child failed: exit=${child.status}; signal=${child.signal}; ${(child.stderr ?? '').slice(-1800)}`);
        const line = (child.stdout ?? '').trim().split('\n').pop() ?? '{}';
        return { ...JSON.parse(line), observedChildPid: child.pid } as Record<string, string>;
      };
      const processRoot = mkdtempSync(resolve(ctx.workDirectory, 'dual-root-'));
      const rootA = resolve(processRoot, 'process-a');
      const rootB = resolve(processRoot, 'process-b');
      mkdirSync(rootA, { recursive: true });
      mkdirSync(rootB, { recursive: true });
      const a = run(rootA);
      const b = run(rootB);
      const expected = { inputIdentity: ctx.dataset.canonicalFactIdentity, sourceClosureSha256: phase41SourceClosure().sha256 };
      const checkedRoots = verifyPhase41DualRoots(a, b, expected);
      negatives.push({ name: 'actual process, source, input and physical root binding', refused: checkedRoots.ok,
        observed: JSON.stringify(checkedRoots) });
      negatives.push({ name: 'same physical root is rejected', refused: !verifyPhase41DualRoots(a, a, expected).ok, observed: 'same actual receipt twice' });
      negatives.push({ name: 'forged PID is rejected', refused: !verifyPhase41DualRoots(a, { ...b, phase41ProcessPid: a.phase41ProcessPid }, expected).ok,
        observed: 'reported PID differs from spawn receipt' });
      negatives.push({ name: 'cross-process input drift is rejected', refused: !verifyPhase41DualRoots(a, { ...b, phase41InputIdentity: '0'.repeat(64) }, expected).ok,
        observed: 'reported input no longer equals trusted fixture identity' });
      negatives.push({
        name: 'the two child processes did not produce the same 64 hex digest',
        refused:
          (a.phase41EconomicDigest ?? '').length === 64 &&
          a.phase41EconomicDigest === b.phase41EconomicDigest,
        observed: `the digests are ${String(a.phase41EconomicDigest).slice(0, 16)} and ${String(b.phase41EconomicDigest).slice(0, 16)}`,
      });
      negatives.push({
        name: 'the two child processes did not produce two different physical roots',
        refused:
          a.phase41RootPath !== b.phase41RootPath &&
          a.phase41RootInode !== b.phase41RootInode &&
          (a.phase41EconomicBytes ?? '') !== '',
        observed: `the roots are ${String(a.phase41RootPath)} (${String(a.phase41RootInode)}) and ${String(b.phase41RootPath)} (${String(b.phase41RootInode)})`,
      });
      // The persisted bytes of the two roots must be byte-identical.
      const bytesA = readFileSync(String(a.phase41EconomicPath));
      const bytesB = readFileSync(String(b.phase41EconomicPath));
      negatives.push({
        name: 'the persisted economic bytes of the two roots differ',
        refused: bytesA.length > 0 && bytesA.equals(bytesB),
        observed: `the persisted bytes are ${bytesA.length} and ${bytesB.length}`,
      });
      // The same attempt refuses a second publication.
      const runsRoot = resolve(processRoot, 'runs');
      phase41PublishCandidate({
        runsRoot,
        stageId: 'PHASE41-PROBE',
        attempt: 'R1',
        implementationOwner: 'ClaudeCode',
        workRootBase: resolve(processRoot, 'probe-roots'),
        payloadFiles: [{ relativePath: 'probe/payload.json', value: { probe: true } }],
        boundInputHashes: {},
        packageBaselineSha256: 'probe',
        nonce: 'probe',
        reservedAt: '1970-01-01T00:00:00.000Z',
      });
      negatives.push({
        name: 'a second publication into the same attempt',
        refused: phase41SecondPublicationRefused(runsRoot, 'PHASE41-PROBE', 'R1'),
        observed: 'the exclusive attempt reservation',
      });
      const ok = negatives.every((negative) => negative.refused);
      return {
        id: 'H11',
        name: 'two real independent child processes and two physical roots produce the same economic bytes',
        ok,
        detail: JSON.stringify({ a, b, checkedRoots }),
        negatives,
      };
    },
  },
  {
    id: 'H12',
    name: 'the real facts are insufficient and the formal engine never runs',
    run: () => {
      const ctx = context();
      const negatives: Negative[] = [];
      const qualification = ctx.qualification;
      const realFiles = new Map(qualification.promotedInputs.map(entry =>
        [entry.path.slice(entry.path.lastIndexOf('/') + 1), readFileSync(resolve(REPO, entry.path))] as const));
      negatives.push({
        name: 'actual promoted fields are parsed without promoting partial roster or unknown availability',
        refused: qualification.promotedFieldEvidence.signalSessionCount === 160
          && qualification.promotedFieldEvidence.dictionaryClassCount === 91
          && qualification.promotedFieldEvidence.crosswalkGroupCount === 13
          && qualification.promotedFieldEvidence.unprovenHistoricalEpisodeCount > 0
          && qualification.promotedFieldEvidence.comparisonRows.every(row => row.closeOnly && !row.historicalAvailabilityKnown),
        observed: JSON.stringify(qualification.promotedFieldEvidence),
      });
      for (const [file, label, mutate] of [
        ['window.json', 'wrong signal-session denominator', (record: Record<string, unknown>) => { record.signalSessionCount = 159; }],
        ['crosswalk.json', 'changed official mapping', (record: Record<string, unknown>) => { ((record.mappings as Record<string, unknown>[])[0]!).groupId = 'G99'; }],
        ['partial-roster-candidate.json', 'partial official roster relabelled complete', (record: Record<string, unknown>) => { record.historicalUniverseAccepted = true; }],
        ['CSI-B0-FULL-WINDOW.body', 'incomplete official comparison body', (record: Record<string, unknown>) => { (record.data as unknown[]).pop(); }],
        ['CSI-B1-FULL-WINDOW.envelope.json', 'envelope with false physical body binding', (record: Record<string, unknown>) => { record.bodySha256 = '0'.repeat(64); }],
      ] as const) {
        negatives.push(refuses(label, () => {
          const files = new Map(realFiles);
          const record = JSON.parse(files.get(file)!.toString('utf8')) as Record<string, unknown>;
          mutate(record);
          files.set(file, Buffer.from(JSON.stringify(record)));
          return inspectPhase41PromotedFields(files);
        }));
      }
      negatives.push({
        name: 'the real qualification is not blocked',
        refused: qualification.status === 'BLOCKED_EXTERNAL',
        observed: `the status is ${qualification.status}`,
      });
      negatives.push({
        name: 'the formal engine was invoked',
        refused:
          qualification.engineInvocationCount === 0 &&
          qualification.economicRows === 0 &&
          ctx.outcome.realEngineInvocationCount === 0 &&
          ctx.outcome.realEconomicRows === 0,
        observed: `the engine count is ${qualification.engineInvocationCount} and the rows are ${qualification.economicRows}`,
      });
      negatives.push(
        refuses('a forged receipt, a forged manifest and a forged digest', () =>
          openPhase41RealEconomicEntry({
            receiptPath: '/tmp/forged-704.json',
            receiptSha256: '0'.repeat(64),
            manifestPath: '/tmp/forged-667.json',
            manifestSha256: '1'.repeat(64),
          }),
        ),
      );
      const realHashes = phase41RealInputHashes();
      negatives.push(
        refuses('a promoted real observation renamed as a synthetic shard', () =>
          datasetOf(
            ctx,
            mutatedManifest(ctx, (record) => {
              (record.shards as { path: string; byteLength: number; sha256: string; axis: string; rowCount: number }[]).push({
                path: 'relabelled.json',
                byteLength: 10,
                sha256: realHashes[0] as string,
                axis: 'QFQ_CLOSE',
                rowCount: 1,
              });
            }),
            ctx.shards.shardBytes,
          ),
        ),
      );
      const ok = negatives.every((negative) => negative.refused);
      return {
        id: 'H12',
        name: 'the real facts are insufficient and the formal engine never runs',
        ok,
        detail: `the real qualification is ${qualification.status} with ${qualification.missingItems.length} derived missing items; the engine count is 0 and the economic rows are 0`,
        negatives,
      };
    },
  },
  {
    id: 'H13',
    name: 'the 5000 by 161 synthetic population is streamed through the real admission path',
    run: () => {
      const negatives: Negative[] = [];
      const proof = runPhase41CapacityProof({
        symbolCount: 5000,
        sessionCount: 161,
        shardsPerAxis: 8,
      });
      negatives.push({
        name: 'the streamed admission does not cover the population',
        refused:
          proof.primary.memberCount === 5000 &&
          proof.primary.admittedFactCount === 5000 * 161
          && proof.primary.verifiedArmCount === 4 && proof.alternate.verifiedArmCount === 4
          && proof.primary.residentRowWindow <= 2 && proof.alternate.residentRowWindow <= 2
          && proof.primary.maxRssKiB < 2 * 1024 * 1024 && proof.alternate.maxRssKiB < 2 * 1024 * 1024,
        observed: `the members are ${proof.primary.memberCount} and the admitted facts are ${proof.primary.admittedFactCount}`,
      });
      negatives.push({
        name: 'a different shard layout moved the identity',
        refused: proof.identityStable,
        observed: 'the identity of the alternate layout',
      });
      const drop = phase41CapacityDropControl({ symbolCount: 50, sessionCount: 20 });
      negatives.push({
        name: 'an actual deleted stream row must fail admission',
        refused: drop.identityMoved,
        observed: `the dropped rows are ${drop.droppedRowCount}`,
      });
      const ok = negatives.every((negative) => negative.refused);
      return {
        id: 'H13',
        name: 'the 5000 by 161 synthetic population is streamed through the real admission path',
        ok,
        detail: `the proof admitted ${proof.primary.admittedFactCount} facts of ${proof.primary.memberCount} members over ${proof.primary.sessionCount} sessions; the resident row window is ${proof.primary.residentRowWindow}; the identity is stable across the layouts: ${proof.identityStable}`,
        negatives,
      };
    },
  },
  {
    id: 'H14',
    name: 'the exclusive publication, the unique candidate and the sealed read-back',
    run: () => {
      const ctx = context();
      const negatives: Negative[] = [];
      const publicationRoot = mkdtempSync(resolve(ctx.workDirectory, 'publication-'));
      const runsRoot = resolve(publicationRoot, 'publish-runs');
      const payloadFiles = [
        { relativePath: 'contract/probe.json', value: { probe: 'h14' } },
        { relativePath: 'evidence/probe.json', value: { probe: 'h14-evidence' } },
      ];
      const published = phase41PublishCandidate({
        runsRoot,
        stageId: 'PHASE41-H14',
        attempt: 'R1',
        implementationOwner: 'ClaudeCode',
        workRootBase: resolve(publicationRoot, 'publish-roots'),
        payloadFiles,
        boundInputHashes: { probe: 'probe' },
        packageBaselineSha256: 'probe',
        nonce: 'h14',
        reservedAt: '1970-01-01T00:00:00.000Z',
      });
      negatives.push({
        name: 'the two work roots are not identical',
        refused: published.dualRootIdentical,
        observed: 'the dual root comparison',
      });
      const expectations = {
        stageId: 'PHASE41-H14',
        attempt: 'R1',
        implementationOwner: 'ClaudeCode',
        payloadPaths: payloadFiles.map((file) => file.relativePath).sort(),
        boundInputHashes: { probe: 'probe' },
      };
      const readBack = phase41ReadBackCandidate({
        runsRoot,
        stageId: 'PHASE41-H14',
        attempt: 'R1',
        expectations,
      });
      negatives.push({
        name: 'the sealed read-back failed',
        refused: readBack.ok && readBack.payloadFileCount === payloadFiles.length,
        observed: `the read-back failures are ${readBack.failures.join('; ')}`,
      });
      const sealPath = resolve(published.publishedPath!, 'candidate-seal.json');
      const originalSeal = readFileSync(sealPath);
      const forgedOwner = JSON.parse(originalSeal.toString('utf8'));
      forgedOwner.implementationOwner = 'FOREIGN_OWNER';
      writeFileSync(sealPath, JSON.stringify(forgedOwner));
      negatives.push({ name: 'a changed seal owner is rejected',
        refused: !phase41ReadBackCandidate({ runsRoot, stageId: 'PHASE41-H14', attempt: 'R1', expectations }).ok,
        observed: 'owner altered in actual sealed fixture' });
      writeFileSync(sealPath, originalSeal);
      // A changed payload must fail even before the coordinated re-signing control.
      const deleted = resolve(published.publishedPath as string, 'contract/probe.json');
      writeFileSync(deleted, '{"probe":"tampered"}\n', 'utf8');
      const tampered = phase41ReadBackCandidate({
        runsRoot,
        stageId: 'PHASE41-H14',
        attempt: 'R1',
        expectations,
      });
      negatives.push({
        name: 'a changed payload was not detected',
        refused: !tampered.ok,
        observed: `the read-back failures are ${tampered.failures.join('; ')}`,
      });
      // A real sealed full-arm fixture is read in a fresh process without producer execution.
      const sample = ctx.outcome.arms.find(row => row.armId === 'ELG-R15-CONTROL' && row.costSliceId === '5bp')!;
      const sourceClosure = phase41SourceClosure();
      const semanticFiles = [
        { relativePath: 'contract/source-closure.json', value: sourceClosure },
        { relativePath: 'contract/dataset-manifest.json', value: ctx.dataset.manifest },
        { relativePath: `arms/${sample.armId}|5bp.json`, value: { armId: sample.armId, cellId: sample.cellId, costSliceId: '5bp',
          published: sample.published, fixture: sample.fixture, journal: sample.run.journal, finalState: sample.run.finalState } },
        { relativePath: `verification/${sample.armId}|5bp.json`, value: sample.verification },
        ...[...ctx.shards.shardBytes].map(([path, bytes]) => ({ relativePath: `inputs/${path}.json`, value: {
          schemaVersion: 'elg.phase41.input-envelope.v1', path, byteLength: bytes.length,
          sha256: createHash('sha256').update(bytes).digest('hex'), base64: bytes.toString('base64') } })),
      ];
      const semantic = phase41PublishCandidate({ runsRoot: resolve(publicationRoot, 'semantic-runs'), stageId: 'PHASE41-H14-SEMANTIC',
        attempt: 'FIXTURE', implementationOwner: 'Codex', workRootBase: resolve(publicationRoot, 'semantic-work'), payloadFiles: semanticFiles,
        boundInputHashes: { sourceClosure: sourceClosure.sha256, syntheticManifest: canonicalDigest(ctx.dataset.manifest) }, packageBaselineSha256: canonicalDigest(semanticFiles.map(row => row.relativePath)),
        nonce: 'synthetic-semantic-check', reservedAt: '1970-01-01T00:00:00Z' });
      const semanticCode = `import {verifyPhase41SealedSemantics} from '/repo/backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/sealed-verifier.ts';
        try { const result=verifyPhase41SealedSemantics(process.argv.at(-1),[{armId:'ELG-R15-CONTROL',costSliceId:'5bp'}]); console.log(JSON.stringify(result)); if(!result.ok)process.exitCode=1; } catch(error) { console.log(JSON.stringify({ok:false,failures:[String(error)]})); process.exitCode=1; }`;
      let semanticRoot = semantic.publishedPath!;
      const readSemantic = (name: string, code = semanticCode) => {
        const child = spawnSync(process.execPath, ['--import', resolve(HERE, '../../../../node_modules/tsx/dist/loader.mjs'), '--input-type=module', '-e', code, semanticRoot],
          { encoding: 'utf8', cwd: '/repo/backend', timeout: 120000, maxBuffer: 16 * 1024 * 1024,
            env: { ...process.env, GOMAXPROCS: '2', UV_THREADPOOL_SIZE: '2' } });
        writeFileSync(resolve(publicationRoot, `${name}-stdout.log`), child.stdout ?? '');
        writeFileSync(resolve(publicationRoot, `${name}-stderr.log`), child.stderr ?? '');
        writeFileSync(resolve(publicationRoot, `${name}-exit.json`), JSON.stringify({
          pid: child.pid, status: child.status, signal: child.signal,
          error: child.error ? { name: child.error.name, message: child.error.message,
            code: (child.error as NodeJS.ErrnoException).code } : null,
          stdoutBytes: Buffer.byteLength(child.stdout ?? ''), stderrBytes: Buffer.byteLength(child.stderr ?? ''),
        }));
        const lastLine = (child.stdout ?? '').trim().split('\n').at(-1);
        if (!lastLine) throw new Error(`PHASE41_SEMANTIC_CHILD_NO_REPORT status=${child.status}; signal=${child.signal}; error=${child.error?.message ?? 'none'}; see ${name}-exit.json`);
        return { child, report: JSON.parse(lastLine) as { ok?: boolean; failures?: string[]; verifiedArmCount?: number } };
      };
      negatives.push(refuses('a normal-exit child with empty stdout is explicitly refused and has an exit record', () =>
        readSemantic('semantic-empty-output', 'process.exitCode = 0;')));
      const emptyExit = JSON.parse(readFileSync(resolve(publicationRoot, 'semantic-empty-output-exit.json'), 'utf8'));
      negatives.push({ name: 'the empty-child diagnostic preserves its actual successful exit and zero output',
        refused: emptyExit.status === 0 && emptyExit.signal === null && emptyExit.error === null && emptyExit.stdoutBytes === 0,
        observed: JSON.stringify(emptyExit) });
      const semanticRead = readSemantic('semantic-positive');
      negatives.push({ name: 'a new process independently replays a complete sealed arm',
        refused: semanticRead.child.status === 0 && semanticRead.report.ok === true && semanticRead.report.verifiedArmCount === 1,
        observed: JSON.stringify(semanticRead.report) });
      const economicPath = resolve(semantic.publishedPath!, `arms/${sample.armId}|5bp.json`);
      const economic = JSON.parse(readFileSync(economicPath, 'utf8')); economic.finalState.availableCashFen += 1;
      writeFileSync(economicPath, JSON.stringify(economic));
      const semanticAttack = readSemantic('semantic-negative');
      negatives.push({ name: 'semantic replay rejects a changed persisted balance independently of package hashes',
        refused: semanticAttack.child.status !== 0 && semanticAttack.report.ok === false
          && semanticAttack.report.failures?.some(failure => failure.includes('state') || failure.includes('cash')) === true,
        observed: JSON.stringify(semanticAttack.report) });
      // Keep the correct trusted bound digest but replace the actual manifest,
      // then fully re-sign the physical package. Physical integrity alone passes.
      writeFileSync(economicPath, JSON.stringify({ ...economic, finalState: sample.run.finalState }));
      const manifestPath = resolve(semanticRoot, 'contract/dataset-manifest.json');
      const forgedManifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
      forgedManifest.calendar.signalCutoff = forgedManifest.calendar.signalCutoff.replace('09:00:00', '09:01:00');
      writeFileSync(manifestPath, JSON.stringify(forgedManifest));
      const semanticEntries = semanticFiles.map(file => {
        const bytes = readFileSync(resolve(semanticRoot, file.relativePath));
        return { relativePath: file.relativePath, byteLength: bytes.length,
          fileSha256: createHash('sha256').update(bytes).digest('hex') };
      });
      const semanticTree = payloadTreeHash(semanticEntries), semanticSums = sha256SumsBytes(semanticEntries);
      const semanticSealPath = resolve(semanticRoot, 'candidate-seal.json');
      const semanticSeal = JSON.parse(readFileSync(semanticSealPath, 'utf8'));
      semanticSeal.payloadTreeHash = semanticTree;
      semanticSeal.sha256SumsSha256 = createHash('sha256').update(semanticSums).digest('hex');
      writeFileSync(resolve(semanticRoot, 'SHA256SUMS'), semanticSums);
      writeFileSync(semanticSealPath, JSON.stringify(semanticSeal));
      const movedSemanticRoot = resolve(semantic.attemptRoot, semanticTree);
      renameSync(semanticRoot, movedSemanticRoot); semanticRoot = movedSemanticRoot;
      const semanticPhysical = phase41ReadBackCandidate({ runsRoot: resolve(publicationRoot, 'semantic-runs'),
        stageId: 'PHASE41-H14-SEMANTIC', attempt: 'FIXTURE', expectations: {
          stageId: 'PHASE41-H14-SEMANTIC', attempt: 'FIXTURE', implementationOwner: 'Codex',
          payloadPaths: semanticFiles.map(file => file.relativePath).sort(),
          boundInputHashes: { sourceClosure: sourceClosure.sha256, syntheticManifest: canonicalDigest(ctx.dataset.manifest) },
        } });
      const manifestAttack = readSemantic('semantic-resigned-manifest-negative');
      negatives.push({ name: 'self-consistent re-signed manifest payload cannot lie about the trusted bound digest',
        refused: semanticPhysical.ok && manifestAttack.child.status !== 0 && manifestAttack.report.ok === false
          && manifestAttack.report.failures?.some(row => row.includes('SEALED_MANIFEST_REFUSED')) === true,
        observed: `physical integrity=${semanticPhysical.ok}, semantic=${JSON.stringify(manifestAttack.report)}` });
      // Actually delete the file and make sums, seal and directory mutually consistent.
      unlinkSync(deleted);
      const survivor = resolve(published.publishedPath!, 'evidence/probe.json');
      const survivorBytes = readFileSync(survivor);
      const entries = [{ relativePath: 'evidence/probe.json', byteLength: survivorBytes.length,
        fileSha256: createHash('sha256').update(survivorBytes).digest('hex') }];
      const tree = payloadTreeHash(entries), sums = sha256SumsBytes(entries);
      const seal = JSON.parse(originalSeal.toString('utf8'));
      seal.payloadTreeHash = tree; seal.payloadFileCount = 1;
      seal.sha256SumsSha256 = createHash('sha256').update(sums).digest('hex');
      writeFileSync(resolve(published.publishedPath!, 'SHA256SUMS'), sums);
      writeFileSync(sealPath, JSON.stringify(seal));
      renameSync(published.publishedPath!, resolve(published.attemptRoot, tree));
      const deletedAndResigned = phase41ReadBackCandidate({ runsRoot, stageId: 'PHASE41-H14', attempt: 'R1', expectations });
      negatives.push({ name: 'coordinated deletion plus sums/seal/directory re-signing cannot shrink the trusted payload set',
        refused: !deletedAndResigned.ok && deletedAndResigned.failures.some(failure => failure.includes('contract/probe.json')),
        observed: deletedAndResigned.failures.join('; ') });
      const ok = negatives.every((negative) => negative.refused);
      return {
        id: 'H14',
        name: 'the exclusive publication, the unique candidate and the sealed read-back',
        ok,
        detail: `the published tree hash is ${published.payloadTreeHash} over ${published.payloadFileCount} payload files; the read-back passed and the tampering was detected`,
        negatives,
      };
    },
  },
  {
    id: 'H15',
    name: 'the sandbox isolation, the source closure and the exit cleanup',
    run: () => {
      const negatives: Negative[] = [];
      const closure = phase41SourceClosure();
      assertPhase41VerifierIndependence(closure);
      negatives.push(refuses('a transitive verifier edge to producer decisions is refused', () =>
        assertPhase41VerifierIndependence({ ...closure, edges: [...closure.edges, {
          from: 'backend/src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1/verifier/signal.ts',
          to: 'backend/src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/decision.ts', typeOnly: false,
        }] })));
      const child = spawnSync(process.execPath, ['-e', 'console.log(process.pid);setInterval(()=>{},1000)'],
        { encoding: 'utf8', timeout: 500, killSignal: 'SIGTERM', maxBuffer: 1024 });
      const pid = Number(String(child.stdout).trim());
      let gone = false;
      if (Number.isSafeInteger(pid) && pid > 0) {
        try { process.kill(pid, 0); } catch (error) { gone = (error as NodeJS.ErrnoException).code === 'ESRCH'; }
      }
      negatives.push({ name: 'a deliberately timed-out owned child is exited and reaped',
        refused: gone && child.signal === 'SIGTERM', observed: `owned pid=${pid}; signal=${child.signal}; exited=${gone}` });
      const routes = readFileSync('/proc/net/route', 'utf8').trim().split('\n');
      negatives.push({ name: 'offline namespace has no external routing table entries',
        refused: routes.length === 1, observed: `${routes.length - 1} route rows` });

      const forbidden = [
        "@prisma/client",
        "from '../services/",
        'from "../../services/index',
        'process.env.DATABASE_URL',
        'axios',
        'node-fetch',
        'http.request',
        'https.request',
      ];
      const sourceDirectory = resolve(
        HERE,
        '../../../../src/research/equity-leader-grid-backtest/risk-frontier/historical-adapter-v1',
      );
      const files = listSourceFiles(sourceDirectory);
      const offenders: string[] = [];
      for (const file of files) {
        const text = readFileSync(file, 'utf8');
        for (const needle of forbidden) {
          if (text.includes(needle)) offenders.push(`${file}:${needle}`);
        }
      }
      negatives.push({
        name: 'the adapter closure imports a business or a network module',
        refused: offenders.length === 0,
        observed: `the offenders are ${offenders.join(',')}`,
      });
      negatives.push({
        name: 'the adapter does not reuse the accepted pure signal engine',
        refused: readFileSync(resolve(sourceDirectory, 'signal.ts'), 'utf8').includes(
          'arc1C4SignalEngine.js',
        ),
        observed: 'the signal import of the adapter',
      });
      negatives.push({
        name: 'the producer calls the verifier',
        refused: !readFileSync(resolve(sourceDirectory, 'adapter.ts'), 'utf8').includes(
          'verifier/formulas.js',
        ),
        observed: 'the producer imports of the adapter',
      });
      negatives.push({
        name: 'the run is not inside the offline sandbox',
        refused: process.env.FAMS_RESEARCH_SANDBOX === 'offline-v1',
        observed: `the sandbox marker is ${String(process.env.FAMS_RESEARCH_SANDBOX)}`,
      });
      negatives.push({
        name: 'the database url points at a business database',
        refused: (process.env.DATABASE_URL ?? '').startsWith('file:/work/'),
        observed: `the database url is ${String(process.env.DATABASE_URL)}`,
      });
      negatives.push({
        name: 'the node memory option is missing',
        refused: (process.env.NODE_OPTIONS ?? '').includes('--max-old-space-size=1024'),
        observed: `the node options are ${String(process.env.NODE_OPTIONS)}`,
      });
      const ok = negatives.every((negative) => negative.refused);
      return {
        id: 'H15',
        name: 'the sandbox isolation, the source closure and the exit cleanup',
        ok,
        detail: `complete import closure ${closure.files.length} files, stage ${files.length} files, verifier independence checked; the sandbox marker is ${String(process.env.FAMS_RESEARCH_SANDBOX)}`,
        negatives,
      };
    },
  },
];

/** The physical bytes of the shared dispatcher. */
function dispatcherBytes(): string {
  return readFileSync(resolve(REPO, 'scripts/research-sandbox.sh'), 'utf8');
}

/** The dispatcher with the argument count of its first branch changed. */
function dispatcherWithChangedArity(): string {
  return dispatcherBytes().replace('$# == 2', '$# == 3');
}

/** The dispatcher with an executable statement in the dispatch prefix. */
function dispatcherWithExecutablePrefix(): string {
  const text = dispatcherBytes();
  const marker = 'if [[ ${1:-} == __inside ]]; then\n';
  const index = text.indexOf(marker);
  return `${text.slice(0, index)}echo injected-prefix\n${text.slice(index)}`;
}

/** The dispatcher with one byte of the normal-route body changed. */
function dispatcherWithChangedBody(): string {
  const text = dispatcherBytes();
  const marker = 'if [[ ${1:-} == __inside ]]; then\n';
  const index = text.indexOf(marker) + marker.length;
  const body = text.slice(index);
  return `${text.slice(0, index)}${body.replace('offline-v1', 'offline-v2')}`;
}

/** The launcher evaluation of a mutated dispatcher. */
function evaluateMutated(mutated: string): unknown {
  const { policy, policySha256 } = loadPhase41LauncherPolicy();
  return evaluatePhase41Launcher(Buffer.from(mutated, 'utf8'), policy, policySha256);
}

/** The digest of a parent set. */
function phase41ParentSetDigestOf(parentSet: {
  readonly bySession: ReadonlyMap<string, readonly string[]>;
}): string {
  const lines: string[] = [];
  for (const [session, members] of [...parentSet.bySession.entries()].sort((left, right) =>
    left[0].localeCompare(right[0]),
  )) {
    lines.push(`${session}:${[...members].sort().join(',')}`);
  }
  return createHash('sha256').update(`${lines.join('\n')}\n`).digest('hex');
}

/**
 * Produce a coordinated tamper of the journal with a RE-CONNECTED hash chain.
 *
 * The tamper changes the quantity of one fill and re-signs EVERY following event, so the
 * chain itself is consistent. Only the independent replay can find it.
 */
function tamperJournal(
  arm:
    | {
        readonly run: { readonly journal: { readonly events: readonly unknown[] } };
      }
    | undefined,
): readonly unknown[] | null {
  if (arm === undefined) return null;
  const events = arm.run.journal.events as readonly {
    readonly schemaVersion: string;
    readonly eventId: string;
    readonly fixtureId: string;
    readonly sequence: number;
    readonly previousEventSha256: string;
    readonly sessionIndex: number;
    readonly sessionDate: string;
    readonly kind: string;
    readonly sourceFactIds: readonly string[];
    readonly payload: Record<string, unknown>;
    readonly eventSha256: string;
  }[];
  let previous = '0'.repeat(64);
  let tampered = 0;
  const result: Record<string, unknown>[] = [];
  for (const event of events) {
    const payload = { ...event.payload };
    if (event.kind === 'ORDER_FILL_COMMITTED' && tampered === 0) {
      const fill = { ...(payload.fill as Record<string, unknown>) };
      fill.qty = Number(fill.qty) + 1;
      payload.fill = fill;
      tampered += 1;
    }
    const withoutHash = {
      schemaVersion: event.schemaVersion,
      eventId: event.eventId,
      fixtureId: event.fixtureId,
      sequence: event.sequence,
      previousEventSha256: previous,
      sessionIndex: event.sessionIndex,
      sessionDate: event.sessionDate,
      kind: event.kind,
      sourceFactIds: event.sourceFactIds,
      payload,
    };
    const eventSha256 = e3CanonicalDigest(withoutHash);
    previous = eventSha256;
    result.push({ ...event, payload, eventSha256 });
  }
  return tampered > 0 ? result : null;
}

/** The list of the TypeScript source files of a directory. */
function listSourceFiles(directory: string): string[] {
  const files: string[] = [];
  const walk = (current: string): void => {
    let names: string[] = [];
    try {
      names = readdirSyncSafe(current);
    } catch {
      return;
    }
    for (const name of names) {
      const absolute = resolve(current, name);
      if (name.endsWith('.ts')) {
        files.push(absolute);
        continue;
      }
      walk(absolute);
    }
  };
  walk(directory);
  return files.sort();
}

/** The names of a directory. */
function readdirSyncSafe(directory: string): string[] {
  try {
    return readdirSync(directory).sort();
  } catch {
    return [];
  }
}

/** The main entry. */
function main(): void {
  const argv = process.argv.slice(2);
  const onlyIndex = argv.indexOf('--only');
  const only =
    onlyIndex >= 0
      ? String(argv[onlyIndex + 1] ?? '')
          .split(',')
          .map((id) => id.trim())
      : null;
  const asJson = argv.includes('--json');
  const selected = rows.filter((row) => only === null || only.includes(row.id));
  const results: Row[] = [];
  for (const row of selected) {
    let outcome: Row;
    try {
      outcome = row.run();
    } catch (error) {
      outcome = {
        id: row.id,
        name: row.name,
        ok: false,
        detail: `the row threw: ${(error as Error).message}`,
        negatives: [],
      };
    }
    results.push(outcome);
    if (!asJson) {
      process.stdout.write(
        `${outcome.ok ? 'PASS' : 'FAIL'} ${outcome.id} ${outcome.name}\n    ${outcome.detail}\n`,
      );
      for (const negative of outcome.negatives) {
        process.stdout.write(
          `    ${negative.refused ? 'ok  ' : 'MISS'} control: ${negative.name} :: ${negative.observed}\n`,
        );
      }
    }
  }
  const ok = results.every((result) => result.ok);
  const report = { phase41AcceptanceMatrix: { ok, resultCount: results.length, results } };
  if (asJson) {
    process.stdout.write(`${JSON.stringify(report)}\n`);
  } else {
    process.stdout.write(
      `\n${results.filter((result) => result.ok).length}/${results.length} rows passed\n`,
    );
  }
  if (!ok) process.exit(1);
}

main();
