/** A separate, sealed-only evidence type. No scoring, accounting or business imports. */
import { createHash } from 'node:crypto';
import { constants, openSync, closeSync, fstatSync, readFileSync, lstatSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';

export const SELECTION_SEAL = 'ca044061613b8f64aa2d0c71c5b8fce8fa49ed29c4afdff8723def6b684e9a12';
export const SELECTION_RESULT = '19c240ca1810ace78d34a02eddf6c6b389717665773ea9764c2fd797f65aef24';
export const SELECTION_PATH = '/api/v1/research/equity-leader/selection-diagnostic';
export const SELECTION_SCHEMA = 'leader.selection-presentation.v1';
export interface DiagnosticStatistic { mean: number | null; median: number | null; positiveFraction: number | null; validDates: number; invalidDates: number }
export interface DiagnosticMetric {
  configId: string; horizon: number; decisionYear: number | null; partialYear: boolean;
  decisionDates: number; signalAvailableDates: number; tailDates: number;
  nonTailObservablePairs: number; availableNonTailPairs: number; labelCoverage: number;
  meanSpearmanIc: number | null; meanTopMinusPool: number | null;
  statistics: Record<string, DiagnosticStatistic>; zeroVolumeEndpointLabels: number;
}
export interface DiagnosticComparison {
  decisionDate: string; commonObservableCount: number;
  scoreRankCorrelation: { value: number | null; reason: string | null };
  topOverlapCount: number; topUnionCount: number; topJaccard: number | null; rankChangedCount: number;
}
export interface DiagnosticCoverageConfig {
  configId: string; signalAvailableDates: number; signalUnavailableDates: string[]; signalDateCoverage: number;
  observableStockDatePairs: number; missingStockDatePairs: number;
  missingSymbolsByDate: { decisionDate: string; missing: { symbol: string; reason: string }[] }[];
}
export interface SelectionDiagnosticView {
  schemaVersion: typeof SELECTION_SCHEMA; kind: 'selection-score-diagnostic'; unit: 'fraction';
  identity: { sealSha256: string; resultSha256: string; inputSpecSha256: string };
  window: { start: string; end: string; targetSessions: number; warmupPriorSessions: number };
  metrics: DiagnosticMetric[];
  coverage: { motherCount: number; expectedTargetSessions: number; processedDecisionSessions: number;
    expectedMotherDatePairsPerConfig: number; scoredRows: number; configs: DiagnosticCoverageConfig[];
    sourceFlags: Record<string, unknown>; regimeCounts: Record<string, number>; [key: string]: unknown };
  comparison: DiagnosticComparison[];
  rankComparisonSummary: { meanCrossArmRankCorrelation: number | null; meanTopJaccard: number | null; meanRankChangedCount: number | null };
  decision: { status: 'INSUFFICIENT_EVIDENCE'; economicQualification: false; coverageSufficient: boolean;
    annualFivePercentTwentyPercentGateAssessed: false; completeYearCounts: { horizon: number; positiveCompleteYears: number; nonpositiveCompleteYears: number }[]; [key: string]: unknown };
  limitations: Record<string, unknown>;
  configDiff: { fullConfigs: Record<string, unknown>[]; fullConfigHashes: Record<string, string>;
    projectedConfigHashes: Record<string, string>; differences: { key: string; r15Present: boolean; c4Present: boolean; r15: unknown; c4: unknown }[]; notACompleteStrategyComparison: boolean };
}
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const must = (ok: unknown, code: string): void => { if (!ok) throw new Error(code); };
function signature(path: string): string {
  const s = lstatSync(path, { bigint: true });
  must(s.isFile() && !s.isSymbolicLink(), 'SELECTION_NOT_REGULAR');
  return [s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs,s.nlink].map(String).join(':');
}
function paths(root: string): string[] {
  const result: string[] = [];
  const visit = (p: string, prefix: string): void => {
    for (const item of readdirSync(p, { withFileTypes: true })) {
      must(!item.isSymbolicLink(), 'SELECTION_SYMLINK');
      const rel = prefix+item.name;
      if (item.isDirectory()) visit(join(p,item.name), rel+'/');
      else { must(item.isFile(), 'SELECTION_NOT_REGULAR'); result.push(rel); }
    }
  };
  visit(root,''); return result.sort();
}
function guardedRead(path: string): Buffer {
  const before = signature(path), fd = openSync(path, constants.O_RDONLY|constants.O_NOFOLLOW);
  try {
    const s = fstatSync(fd, { bigint: true });
    const id = [s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs,s.nlink].map(String).join(':');
    must(id === before && s.size <= 64n*1024n*1024n, 'SELECTION_FILE_IDENTITY');
    const b = readFileSync(fd);
    must(signature(path) === before, 'SELECTION_CHANGED_WHILE_LOADING');
    return b;
  } finally { closeSync(fd); }
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); }
  return value;
}
export interface SelectionSnapshot { view: SelectionDiagnosticView; body: string; assertUnchanged: () => void }
export function readSelectionDiagnostic(rootArgument: string): SelectionSnapshot {
  must(process.env.FAMS_RESEARCH_SANDBOX === 'offline-v1', 'SELECTION_SANDBOX_REQUIRED');
  const root = resolve(rootArgument);
  must(root.startsWith('/work/'), 'SELECTION_OUTSIDE_WORK');
  for (let p=root;;p=dirname(p)) { must(!lstatSync(p).isSymbolicLink(), 'SELECTION_SYMLINK'); if(p===dirname(p)) break; }
  const names = paths(root), rawManifest = guardedRead(join(root,'MANIFEST.json'));
  must(sha(rawManifest) === SELECTION_SEAL, 'SELECTION_SEAL_MISMATCH');
  const manifest = JSON.parse(rawManifest.toString()) as {files:Record<string,{sha256:string;bytes:number}>};
  must(Object.keys(manifest.files).length === 42 && JSON.stringify(names) === JSON.stringify([...Object.keys(manifest.files),'MANIFEST.json'].sort()), 'SELECTION_EXACT_SET');
  const buffers = new Map<string,Buffer>(), stamps = new Map<string,string>();
  stamps.set('MANIFEST.json',signature(join(root,'MANIFEST.json')));
  for (const [name, metadata] of Object.entries(manifest.files)) {
    must(!name.startsWith('/') && !name.split('/').some(x=>x==='..'||x==='.'||x===''), 'SELECTION_UNSAFE_RELATIVE');
    const b = guardedRead(join(root,name));
    must(b.length === metadata.bytes && sha(b) === metadata.sha256, 'SELECTION_PAYLOAD_MISMATCH');
    buffers.set(name,b); stamps.set(name,signature(join(root,name)));
  }
  const json = <T>(name:string):T => JSON.parse(buffers.get('payload/'+name)!.toString()) as T;
  must(sha(buffers.get('payload/result/manifest.json')!) === SELECTION_RESULT, 'SELECTION_RESULT_MISMATCH');
  const metricFile = json<{rows:DiagnosticMetric[]}>('result/metrics.json');
  const summary = json<{fullReadback:SelectionDiagnosticView['rankComparisonSummary']}>('review/checks.json').fullReadback;
  const view: SelectionDiagnosticView = {
    schemaVersion:SELECTION_SCHEMA, kind:'selection-score-diagnostic', unit:'fraction',
    identity:{sealSha256:SELECTION_SEAL,resultSha256:SELECTION_RESULT,inputSpecSha256:sha(buffers.get('payload/input/spec.json')!)},
    window:json<{targetWindow:SelectionDiagnosticView['window']}>('input/spec.json').targetWindow,
    metrics:metricFile.rows, coverage:json('result/coverage.json'),
    comparison:gunzipSync(buffers.get('payload/result/comparison.jsonl.gz')!).toString().trim().split('\n').map(line=>JSON.parse(line) as DiagnosticComparison),
    rankComparisonSummary:{meanCrossArmRankCorrelation:summary.meanCrossArmRankCorrelation,meanTopJaccard:summary.meanTopJaccard,meanRankChangedCount:summary.meanRankChangedCount},
    decision:json('result/decision.json'),limitations:json('result/limitations.json'),configDiff:json('result/config-diff.json'),
  };
  must(view.metrics.length === 42 && view.comparison.length === 1212 && view.decision.status === 'INSUFFICIENT_EVIDENCE' && view.decision.economicQualification === false, 'SELECTION_VIEW_INVALID');
  const assertUnchanged = ():void => {
    must(JSON.stringify(paths(root)) === JSON.stringify(names), 'SELECTION_SOURCE_CHANGED');
    for (const [name,id] of stamps) must(signature(join(root,name)) === id, 'SELECTION_SOURCE_CHANGED');
  };
  assertUnchanged(); freeze(view);
  return {view,body:JSON.stringify(view),assertUnchanged};
}
export async function registerSelectionDiagnostic(app:FastifyInstance, snapshot:SelectionSnapshot|null):Promise<void> {
  app.get(SELECTION_PATH, async (request,reply) => {
    reply.header('cache-control','no-store').header('content-type','application/json; charset=utf-8').header('x-content-type-options','nosniff');
    const error = (status:number, code:string):void => { reply.code(status).send({schemaVersion:SELECTION_SCHEMA,kind:'error',error:{code,message:'选股诊断只读证据暂不可用；未返回旧数据。'}}); };
    if (request.raw.url?.includes('?')) { error(400,'SELECTION_QUERY_NOT_ALLOWED'); return; }
    if (snapshot === null) { error(503,'SELECTION_NOT_CONFIGURED'); return; }
    try { snapshot.assertUnchanged(); } catch { error(409,'SELECTION_SOURCE_CHANGED'); return; }
    reply.send(snapshot.body);
  });
}
