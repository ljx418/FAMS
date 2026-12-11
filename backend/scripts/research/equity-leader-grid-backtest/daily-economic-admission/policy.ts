/** Goal2: frozen source-limited admission and tiny CLI boundaries; no economic producer. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const STAGE = 'LEADER-DAILY-ECONOMIC-ADMISSION-20261116';
export const DISCOVERY_SHA = '95d0ffec4541f827da578b17742f28b35b2c64a26379982867156bd8c5482101';
const ACTIVATION = 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/1155_ECONOMIC_ADMISSION_CODEX_ACTIVATION.json';
const ACTIVATION_SHA = '46cf6e7cd34b2122fcb7a4074fd25172bd5bb6ad7dbc7c0d0ba981d2dda5db6d';
export const PROFILE = Object.freeze({
  strict: 'STRICT_SOURCE_NEXT_RAW_OPEN_V1',
  diagnostic: 'SOURCE_LIMITED_MODELLED_EXECUTION_PRE_SHARE_TAX_V1',
  initialCashFen: 10_000_000,
  decision: 'D_CLOSE_ONLY_FACTS_AT_OR_BEFORE_D_WITH_ACTUAL_HELD_RISK_STATE',
  execution: 'NEXT_CONFIRMED_E_RAW_OPEN_ONCE_REMAINDER_EXPIRES_RESERVATION_RELEASED',
  mark: 'RAW_CLOSE_WITH_EXPLICIT_NONEXECUTABLE_HALT_REFERENCE_OR_ATOMIC_BLOCK',
  terminal: 'LAST_CLOSE_MARK_ONLY_NO_NEW_INTENT_NO_FORCED_LIQUIDATION',
  unknownCorporateActions: 'BLOCK_NOT_ZERO_NOT_FACTOR_INFERRED',
  diagnosticFee: 'MODEL_AGGREGATE_5BPS_ONE_WAY_NOT_STATUTORY_SOURCE',
  diagnosticShareTax: 'UNKNOWN_ACTUAL_NULL_EXCLUDED_PRE_SHARE_TAX',
  ambiguousIntradayGrid: 'UNSUPPORTED_NO_INTRADAY_GRID_RESULT',
  oldRealEconomicConsumed: 10, newRealEconomicActivated: 0,
});
export function hashBytes(bytes: string | Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}
export function hashFile(file: string): string { return hashBytes(fs.readFileSync(file)); }
export function args(argv: string[], required: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i]; const value = argv[i + 1];
    if (!key?.startsWith('--') || !value || result[key.slice(2)] !== undefined) throw Error('bad_arguments');
    result[key.slice(2)] = value;
  }
  if (Object.keys(result).some(k => !required.includes(k)) || required.some(k => !result[k])) throw Error('bad_arguments');
  return result;
}
export function workPath(value: string): string {
  const resolved = path.resolve(value);
  if (!resolved.startsWith('/work/')) throw Error('path_outside_work');
  let ancestor = resolved;
  for (;;) {
    if (fs.existsSync(ancestor) && fs.lstatSync(ancestor).isSymbolicLink()) throw Error('symlink_ancestor');
    const parent = path.dirname(ancestor);
    if (parent === ancestor) break;
    ancestor = parent;
  }
  return resolved;
}
export function claimOutput(value: string): string {
  if (process.env.FAMS_RESEARCH_SANDBOX !== 'offline-v1') throw Error('offline_sandbox_required');
  const out = workPath(value);
  fs.mkdirSync(out); // Exclusive leaf, no deletion, no side effects if another caller owns it.
  fs.writeFileSync(path.join(out, 'owner.json'), JSON.stringify({ stageId: STAGE, pid: process.pid }), { flag: 'wx' });
  return out;
}
export function writeJson(root: string, name: string, value: unknown): void {
  fs.writeFileSync(path.join(root, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
}
export function assertFrozenDependencies(): void {
  const file = path.join('/repo', ACTIVATION);
  if (hashFile(file) !== ACTIVATION_SHA) throw Error('activation_hash_mismatch');
  const activation = JSON.parse(fs.readFileSync(file, 'utf8')) as { readOnlyDependencies: { path: string; sha256: string }[] };
  for (const entry of activation.readOnlyDependencies) {
    if (hashFile(path.join('/repo', entry.path)) !== entry.sha256) throw Error('accepted_source_changed:' + entry.path);
  }
}
interface AxisCount { axis: string; kind: string; count: number }
interface Discovery {
  manifestFilesVerified: number; manifestSha256: string; compoundManifestSha256: string;
  targetSessions: number; motherCount: number; targetHaltReferenceRows: number;
  axesAllSource: AxisCount[]; axesTarget: AxisCount[];
}
export function readAdmission(file: string): Record<string, unknown> {
  const bytes = fs.readFileSync(workPath(file));
  if (hashBytes(bytes) !== DISCOVERY_SHA) throw Error('discovery_source_hash_mismatch');
  const d = JSON.parse(bytes.toString('utf8')) as Discovery;
  if (d.manifestFilesVerified !== 206 || d.targetSessions !== 1212 || d.motherCount !== 100
    || d.manifestSha256 !== '305fef0055eee98f93e632fb35b7e7fb23a7fc87d0258e436bc4d2ab3f667e93') throw Error('discovery_identity_mismatch');
  const count = (rows: AxisCount[], axis: string, kind: string): number => rows.find(x => x.axis === axis && x.kind === kind)?.count ?? 0;
  const actionUnknownAll = count(d.axesAllSource, 'company_actions', 'UNKNOWN');
  const actionUnknownDatedTarget = count(d.axesTarget, 'company_actions', 'UNKNOWN');
  const actionSourceObservedAll = count(d.axesAllSource, 'company_actions', 'OBSERVED');
  // Both the precisely pinned input and the missing source facts independently prevent promotion.
  const blockers = [
    ...(actionUnknownAll > 0 || actionSourceObservedAll === 0 ? ['COMPLETE_ACTION_SET_AND_RIGHTS_COVERAGE_UNPROVEN'] : []),
    'RECORD_EX_PAY_SHARE_LISTING_DATES_AND_SHARE_ALLOCATION_UNPROVEN',
  ];
  const strict = [...blockers, 'SOURCE_SHARE_TAX_UNPROVEN', 'DATED_FEE_LOT_LIMIT_AUTHORITY_UNPROVEN'];
  return {
    stageId: STAGE, status: 'BLOCKED_EXTERNAL_ECONOMIC_FACTS', economicReady: false,
    sourceSealSha256: d.manifestSha256, discoverySha256: DISCOVERY_SHA,
    strict: { profile: PROFILE.strict, ready: false, blockers: strict },
    modelledDiagnostic: { profile: PROFILE.diagnostic, ready: false, blockers,
      assumedRulesDoNotRepairMissingActions: true, actualShareTax: null },
    evidence: { actionUnknownAll, actionUnknownDatedTarget, actionSourceObservedAll,
      referenceHaltRows: d.targetHaltReferenceRows,
      targetSuspensionObserved: count(d.axesTarget, 'suspension_resume', 'OBSERVED'),
      targetStObserved: count(d.axesTarget, 'st_risk_warning', 'OBSERVED') },
    fullMarketReady: false, performanceStatus: 'PERFORMANCE_UNDETERMINED',
    newRealEconomicActivated: 0, networkRequests: 0, productionAccess: false,
  };
}
