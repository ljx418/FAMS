import { admitBenchmarkCoverage, type BenchmarkPartitionPin } from './benchmark-coverage.js';
import { projectCsiBenchmark } from './csi-projection.js';
import { proveTechnicalWarmup } from './technical-warmup.js';
import { createHash } from 'node:crypto';

const DECISION = '2025-12-31';
const ANCHORS = [DECISION, '2026-01-05'] as const;
const SHA = (dates: readonly string[]) => createHash('sha256').update(JSON.stringify(dates)).digest('hex');
const closures = [
  ['2024-10-01', '2024-10-07'], ['2025-01-01', '2025-01-01'], ['2025-01-28', '2025-02-04'],
  ['2025-04-04', '2025-04-06'], ['2025-05-01', '2025-05-05'], ['2025-05-31', '2025-06-02'],
  ['2025-10-01', '2025-10-08'],
] as const;
const HISTORY_DATE_SHA = '73754386e04145dda70d6d575d5c271868df31b8b0d8d56335303b868cc2659f';
const ANCHOR_DATE_SHA = 'd88abce9679966d5a89e75e5eac4a636ccac5bba586da76e9818e13befc82280';
type SourcePin = BenchmarkPartitionPin & { sourceBytes: number };

export const FIRST_BENCHMARK_SOURCES: Readonly<Record<'B0' | 'B1', Readonly<SourcePin>>> = Object.freeze({
  B0: Object.freeze({ role: 'B0', indexCode: 'H00300', from: '2021-10-01', through: '2026-09-30',
    sourceBytes: 434566, sourceSha256: '0147ed44a11521aad56538e6777eb3064d2e14dc1cfe1b812268c2c92ebbee4c' }),
  B1: Object.freeze({ role: 'B1', indexCode: 'H20269', from: '2021-10-01', through: '2026-09-30',
    sourceBytes: 504035, sourceSha256: '24de9ec345a2a6f87fe536626055508227bb356b2a0c9e1608b1fdee31402fe8' }),
});

export function firstBenchmarkCalendar() {
  const b1Prior = [];
  for (let t = Date.parse('2024-10-01'); t < Date.parse(DECISION); t += 86400000) {
    const d = new Date(t), s = d.toISOString().slice(0, 10), weekday = d.getUTCDay();
    if (weekday > 0 && weekday < 6 && !closures.some(([from, through]) => from <= s && s <= through)) b1Prior.push(s);
  }
  if (b1Prior.length !== 303 || SHA(b1Prior) !== HISTORY_DATE_SHA || SHA(ANCHORS) !== ANCHOR_DATE_SHA) {
    throw new Error('C1T_FIRST_BENCHMARK_CALENDAR_DRIFT');
  }
  return { b1Prior, anchors: ANCHORS };
}

/** Called only with admitted buffers. Does not output levels, positions or economic results.
 * Source pins are injected here for synthetic coverage; the isolated CLI binds the accepted Gate 3 pins.
 */
export function proveFirstBenchmarks(input: Record<'B0' | 'B1', Uint8Array>, sources: Readonly<Record<'B0' | 'B1', SourcePin>>) {
  const { b1Prior, anchors } = firstBenchmarkCalendar();
  const required = { B0: anchors, B1: [...b1Prior, ...anchors] };
  const rows = (['B0', 'B1'] as const).flatMap(role => projectCsiBenchmark(input[role], {
    ...sources[role], requestedDates: required[role], requestedDatesSha256: SHA(required[role]),
  }));
  const levels = admitBenchmarkCoverage(required, [sources.B0, sources.B1], rows);
  const history = levels.B1.slice(0, b1Prior.length);
  const anchor = proveTechnicalWarmup(DECISION, b1Prior, history);
  return { status: 'FIRST_BENCHMARK_SCOPE_VERIFIED' as const, decisionAt: DECISION, b0MatchedSessions: levels.B0.length,
    b1MatchedSessions: levels.B1.length, warmupSessions: history.length, anchor, scope: 'benchmark_only' as const };
}
