/**
 * ELG-PHASE41 — the shared offline dispatcher route compatibility.
 *
 * CONTRACT GAP AMENDMENT 684 / 685 / 686
 *
 * `scripts/research-sandbox.sh` is a SHARED file. Another owner may add a non-consumed
 * QQQ two-argument fixture delegation to its dispatch prefix, and the whole-file physical
 * digest then moves even though the ELG execution route is byte-identical. The frozen
 * contract of this stage did not define that case, so the one-time amendment 684 defines a
 * strict ROUTE PROJECTION instead of a whole-file physical identity:
 *
 *   - the file starts with the FIXED HEADER, byte for byte;
 *   - the dispatch PREFIX consists of nothing but LF blank lines, `#` comment lines and
 *     FULL EXACT matches of the pinned QQQ two-argument branch grammar;
 *   - the NORMAL-ROUTE BODY that follows the `__inside` marker is byte-identical to the
 *     accepted body, by length and by SHA-256;
 *   - the prefix is at most 16384 bytes and carries at most 32 branches;
 *   - no byte of the file is a CR.
 *
 * Every other statement, every changed condition, every unmatched character, an oversized
 * prefix and a changed body are REFUSALS. A code block is never ignored because it "looks
 * unrelated".
 *
 * The expected projection is NEVER supplied by the caller. The trusted root is the
 * lifecycle checkpoint, which pins the physical digest of the compatibility policy 684; the
 * policy supplies the grammar, the fixed header, the body marker, the body digest and the
 * limits. A caller that reports a new whole-file digest, a new expected projection or a
 * compatibility receipt of its own changes nothing.
 *
 * The old 667 physical entry of the launcher is RETAINED as the historical binding. The
 * acceptance report states "physical different, route projection matching"; it never claims
 * that the physical bytes of the launcher are unchanged.
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  ELG_PHASE41_COMPATIBILITY_POLICY_REPO_PATH,
  ELG_PHASE41_REPO_ROOT,
} from './constants.js';
import { loadPhase41Authority } from './authority.js';
import { readPhase41StrictJson } from './strict-json.js';

/** The refusal of the launcher compatibility. */
export class Phase41LauncherCompatibilityError extends Error {
  constructor(readonly rule: string, readonly detail: string) {
    super(`PHASE41_LAUNCHER_COMPATIBILITY_REFUSED ${rule}: ${detail}`);
    this.name = 'Phase41LauncherCompatibilityError';
  }
}

/** The compatibility policy 684. */
export interface Phase41LauncherPolicy {
  readonly schemaVersion: string;
  readonly stageId: string;
  readonly attempt: string;
  readonly path: string;
  readonly method: string;
  readonly frozenPhysicalSha256: string;
  readonly observedPhysicalSha256: string;
  readonly observedBytes: number;
  readonly observedQQQBranchCount: number;
  readonly fixedHeaderUtf8: string;
  readonly bodyMarkerUtf8: string;
  readonly exactNormalRouteBodySha256: string;
  readonly normalRouteBodyBytes: number;
  readonly qqqBranchRegex: string;
  readonly prefixBytesMaximum: number;
  readonly branchCountMaximum: number;
  readonly prefixRemainderGrammar: string;
  readonly acceptedELGArgumentInvariant: string;
  readonly perRunEvidence: string;
  readonly exceptionOnlyThisPath: boolean;
  readonly allOtherInputFilesRemainPhysicalExact: boolean;
  readonly runtimeBudgetOrModesChanged: boolean;
  readonly networkOrEconomicsGranted: boolean;
  readonly originalAcceptedInputsUnchanged: boolean;
}

/** One token of the dispatch prefix. */
type PrefixToken =
  | { readonly kind: 'blank' }
  | { readonly kind: 'comment'; readonly text: string }
  | { readonly kind: 'branch'; readonly text: string; readonly lines: readonly string[] };

/** The outcome of the route compatibility check. */
export interface Phase41LauncherCompatibility {
  readonly path: string;
  /** the ACTUAL whole-file physical digest of the file that was read */
  readonly actualPhysicalSha256: string;
  readonly actualBytes: number;
  /** the physical digest of the 667 binding, which is NOT claimed to match */
  readonly frozenPhysicalSha256: string;
  /** the physical digests are equal or different */
  readonly physicalIdenticalToFrozenBinding: boolean;
  /** the SHA-256 of the normal-route body that was observed */
  readonly observedNormalRouteBodySha256: string;
  readonly observedNormalRouteBodyBytes: number;
  /** the SHA-256 of the ROUTE PROJECTION: the fixed header, the body marker and the body */
  readonly routeProjectionSha256: string;
  /** the route projection is the ELG execution route and it is byte-identical to the accepted one */
  readonly routeProjectionMatches: boolean;
  readonly observedBranchCount: number;
  readonly observedPrefixBytes: number;
  readonly branchIds: readonly string[];
  /** the branch groups whose removal reproduces the frozen physical binding */
  readonly physicalDeltaExplained: boolean;
  readonly physicalDeltaRemovedBranchIds: readonly string[];
  readonly policySha256: string;
  readonly compatibilitySha256: string;
}

/** The SHA-256 of a byte buffer. */
function sha256Of(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * Read the compatibility policy 684 through the trusted root.
 *
 * The checkpoint pins the physical digest of the policy. The policy supplies the grammar.
 * The CLI never supplies either.
 */
export function loadPhase41LauncherPolicy(): { policy: Phase41LauncherPolicy; policySha256: string } {
  const authority = loadPhase41Authority();
  const bytes = readFileSync(
    resolve(ELG_PHASE41_REPO_ROOT, ELG_PHASE41_COMPATIBILITY_POLICY_REPO_PATH),
  );
  const digest = sha256Of(bytes);
  if (digest !== authority.compatibilityPolicySha256) {
    throw new Phase41LauncherCompatibilityError(
      'policy_digest',
      `the compatibility policy hashes to ${digest} instead of ${authority.compatibilityPolicySha256}`,
    );
  }
  const parsed = JSON.parse(bytes.toString('utf8')) as Record<string, unknown>;
  const policy = parsed as unknown as Phase41LauncherPolicy;
  if (policy.schemaVersion !== 'elg.phase41.shared-offline-route-compatibility.v1') {
    throw new Phase41LauncherCompatibilityError('policy_schema', 'the compatibility policy has an unknown schema');
  }
  if (policy.stageId !== authority.stageId) {
    throw new Phase41LauncherCompatibilityError('policy_binding', 'the compatibility policy binds another stage');
  }
  // The policy is a STAGE level exception: the attempt does not change it, and the
  // lifecycle checkpoint pins its physical digest in every attempt.
  if (policy.exceptionOnlyThisPath !== true || policy.allOtherInputFilesRemainPhysicalExact !== true) {
    throw new Phase41LauncherCompatibilityError(
      'policy_scope',
      'the compatibility policy does not restrict the exception to the one shared path',
    );
  }
  if (policy.runtimeBudgetOrModesChanged !== false || policy.networkOrEconomicsGranted !== false) {
    throw new Phase41LauncherCompatibilityError(
      'policy_scope',
      'the compatibility policy claims a budget, a mode or a network change',
    );
  }
  return { policy, policySha256: digest };
}

/**
 * Parse the dispatch prefix into its tokens.
 *
 * The parser is STRICT: a blank line, a comment line and a FULL EXACT branch match are the
 * only tokens. Any other line, any CR and any unmatched character is a refusal.
 */
function parsePhase41Prefix(prefix: string, branchPattern: RegExp): PrefixToken[] {
  if (prefix.includes('\r')) {
    throw new Phase41LauncherCompatibilityError('carriage_return', 'the prefix carries a CR');
  }
  const lines = prefix.split('\n');
  const tokens: PrefixToken[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] as string;
    if (index === lines.length - 1 && line === '') break;
    if (line === '') {
      tokens.push({ kind: 'blank' });
      index += 1;
      continue;
    }
    if (line.startsWith('#')) {
      tokens.push({ kind: 'comment', text: line });
      index += 1;
      continue;
    }
    const candidate = lines.slice(index, index + 3);
    if (candidate.length === 3) {
      const text = `${candidate.join('\n')}\n`;
      if (branchPattern.test(text)) {
        tokens.push({ kind: 'branch', text, lines: candidate });
        index += 3;
        continue;
      }
    }
    throw new Phase41LauncherCompatibilityError(
      'prefix_grammar',
      `the prefix line ${index + 1} is neither a blank line, a comment line nor a full exact QQQ branch`,
    );
  }
  return tokens;
}

/** The identifier of one branch group. */
function branchGroupId(tokens: readonly PrefixToken[], tokenIndex: number): string {
  const branch = tokens[tokenIndex] as Extract<PrefixToken, { kind: 'branch' }>;
  const match = /--(--qqq-[a-z0-9-]+)/u.exec(branch.text);
  const name = match === null ? 'qqq-unknown' : (match[1] as string);
  return `${name}@${tokenIndex}`;
}

/**
 * Group the prefix tokens into removable branch groups.
 *
 * A group is a branch together with the comment line that introduces it and the blank line
 * that follows it. The grouping is only used to explain the physical difference; the
 * acceptance of the prefix itself does not depend on it.
 */
function groupPhase41BranchGroups(tokens: readonly PrefixToken[]): { groups: number[][]; tokens: PrefixToken[] } {
  const groups: number[][] = [];
  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index] as PrefixToken;
    if (token.kind !== 'branch') {
      index += 1;
      continue;
    }
    const group: number[] = [index];
    let cursor = index - 1;
    if (cursor >= 0 && (tokens[cursor] as PrefixToken).kind === 'comment') {
      const before = cursor - 1;
      if (before < 0 || (tokens[before] as PrefixToken).kind === 'blank') {
        group.unshift(cursor);
      }
    }
    cursor = index + 1;
    if (cursor < tokens.length && (tokens[cursor] as PrefixToken).kind === 'blank') {
      group.push(cursor);
    }
    groups.push(group);
    index += 1;
  }
  return { groups, tokens: [...tokens] };
}

/** Rebuild the prefix text without the removed groups. */
function rebuildPrefix(
  tokens: readonly PrefixToken[],
  groups: readonly number[][],
  removedGroups: ReadonlySet<number>,
): string {
  const removed = new Set<number>();
  for (const groupIndex of removedGroups) {
    for (const tokenIndex of groups[groupIndex] as number[]) removed.add(tokenIndex);
  }
  let text = '';
  tokens.forEach((token, index) => {
    if (removed.has(index)) return;
    if (token.kind === 'blank') text += '\n';
    else if (token.kind === 'comment') text += `${token.text}\n`;
    else text += token.text;
  });
  return text;
}

/**
 * Check the route compatibility of the shared offline dispatcher.
 *
 * The function takes NO argument: the launcher path, the expected projection and the
 * compatibility receipt are never supplied by the caller.
 */
export function checkPhase41LauncherCompatibility(): Phase41LauncherCompatibility {
  const { policy, policySha256 } = loadPhase41LauncherPolicy();
  const absolute = resolve(ELG_PHASE41_REPO_ROOT, policy.path);
  const bytes = readFileSync(absolute);
  try {
    return evaluatePhase41Launcher(bytes, policy, policySha256);
  } catch (error) {
    // Preserve the original 684 grammar. Only a separately checkpoint-bound, exact
    // physical input delta can explain the two subsequently added literal blocks.
    if (!(error instanceof Phase41LauncherCompatibilityError)) throw error;
    return evaluatePhase41LiteralDelta(bytes, policy, policySha256, loadLiteralDelta());
  }
}

interface Phase41LiteralDelta {
  readonly observedPhysicalSha256: string;
  readonly observedBytes: number;
  readonly exactBodySha256: string;
  readonly exactBodyBytes: number;
  readonly allowedAdditionalLiteralBlocks: readonly string[];
  readonly recoveredBasePhysicalSha256: string;
}

/** Fixed checkpoint -> 712 -> 710/711/704. No caller may select this chain. */
function loadLiteralDelta(): Phase41LiteralDelta {
  const audit = 'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/';
  const checkpoint = readFileSync(resolve(ELG_PHASE41_REPO_ROOT, audit, 'CURRENT_STAGE_CHECKPOINT.md'), 'utf8');
  const name = /^- historicalAdapterLiteralDeltaActivation: `([^`]+)`$/mu.exec(checkpoint)?.[1];
  const hash = /^- historicalAdapterLiteralDeltaActivationSha256: `([a-f0-9]{64})`$/mu.exec(checkpoint)?.[1];
  const receiptName = '712_PHASE_4_1_SHARED_LITERAL_DELTA_ACTIVATION.json';
  if (name !== receiptName || hash === undefined) {
    throw new Phase41LauncherCompatibilityError('literal_root', 'no current literal-delta binding');
  }
  const readBound = (file: string, expected: unknown): Record<string, unknown> => {
    const content = readFileSync(resolve(ELG_PHASE41_REPO_ROOT, audit, file));
    if (typeof expected !== 'string' || sha256Of(content) !== expected) {
      throw new Phase41LauncherCompatibilityError('literal_digest', `the bound file ${file} changed`);
    }
    const parsed = readPhase41StrictJson(content.toString('utf8')).value;
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Phase41LauncherCompatibilityError('literal_shape', `${file} is not an object`);
    }
    return parsed as Record<string, unknown>;
  };
  const receipt = readBound(receiptName, hash);
  if (receipt.schemaVersion !== 'elg.phase41.literal-input-delta-activation.v1'
      || receipt.stageId !== 'PHASE41-HISTORICAL-ADAPTER'
      || receipt.implementationAuthorized !== true
      || receipt.networkAuthorized !== false || receipt.realEconomicRunAuthorized !== false
      || receipt.businessAccessAuthorized !== false || receipt.productionAuthorized !== false
      || receipt.sharedFilesMutationAuthorized !== false) {
    throw new Phase41LauncherCompatibilityError('literal_scope', 'the receipt does not preserve isolation');
  }
  const delta = readBound('710_PHASE_4_1_SHARED_LAUNCHER_EXACT_LITERAL_INPUT_DELTA.json', receipt.literalInputDeltaSha256);
  const review = readFileSync(resolve(ELG_PHASE41_REPO_ROOT, audit, '711_PHASE_4_1_SHARED_LITERAL_DELTA_READONLY_REVIEW.md'));
  if (sha256Of(review) !== receipt.independentReviewSha256) {
    throw new Phase41LauncherCompatibilityError('literal_review', 'the independent review changed');
  }
  const prior = readBound('704_PHASE_4_1_HISTORICAL_ADAPTER_R1_ACTIVATION.json', receipt.baseR1ActivationSha256);
  if (prior.contractSha256 !== receipt.contractSha256
      || receipt.basePolicySha256 !== delta.basePolicySha256
      || delta.schemaVersion !== 'elg.phase41.shared-launcher-literal-delta.v1') {
    throw new Phase41LauncherCompatibilityError('literal_binding', 'the historical contract chain differs');
  }
  return delta as unknown as Phase41LiteralDelta;
}

/** Exact physical delta only; the recovered bytes still pass the unchanged 684 guard. */
export function evaluatePhase41LiteralDelta(
  bytes: Buffer, policy: Phase41LauncherPolicy, policySha256: string, delta: Phase41LiteralDelta,
): Phase41LauncherCompatibility {
  if (sha256Of(bytes) !== delta.observedPhysicalSha256 || bytes.length !== delta.observedBytes) {
    throw new Phase41LauncherCompatibilityError('literal_physical', 'not the signed new physical input');
  }
  const text = bytes.toString('utf8');
  const marker = text.indexOf(policy.bodyMarkerUtf8);
  if (marker < 0 || Buffer.byteLength(text.slice(0, marker), 'utf8') > policy.prefixBytesMaximum) {
    throw new Phase41LauncherCompatibilityError('literal_prefix', 'invalid literal prefix boundary');
  }
  const body = Buffer.from(text.slice(marker));
  if (body.length !== delta.exactBodyBytes || sha256Of(body) !== delta.exactBodySha256) {
    throw new Phase41LauncherCompatibilityError('literal_body', 'the ELG body changed');
  }
  if (delta.allowedAdditionalLiteralBlocks.length !== 2) {
    throw new Phase41LauncherCompatibilityError('literal_count', 'the receipt must bind exactly two blocks');
  }
  let recovered = text;
  for (const block of delta.allowedAdditionalLiteralBlocks) {
    const first = text.indexOf(block);
    if (first < policy.fixedHeaderUtf8.length || first + block.length > marker
        || text.indexOf(block, first + 1) !== -1) {
      throw new Phase41LauncherCompatibilityError('literal_exact_set', 'a literal is missing, duplicated or outside prefix');
    }
    recovered = recovered.replace(block, '');
  }
  const recoveredBytes = Buffer.from(recovered);
  if (sha256Of(recoveredBytes) !== delta.recoveredBasePhysicalSha256) {
    throw new Phase41LauncherCompatibilityError('literal_recovered_digest', 'the recovered prior file differs');
  }
  const base = evaluatePhase41Launcher(recoveredBytes, policy, policySha256);
  if (base.observedBranchCount + 2 > policy.branchCountMaximum) {
    throw new Phase41LauncherCompatibilityError('branch_count', 'too many total branches');
  }
  const result = {
    ...base, actualPhysicalSha256: sha256Of(bytes), actualBytes: bytes.length,
    observedBranchCount: base.observedBranchCount + 2,
    observedPrefixBytes: Buffer.byteLength(text.slice(policy.fixedHeaderUtf8.length, marker)),
    branchIds: [...base.branchIds, ...delta.allowedAdditionalLiteralBlocks.map(block => `literal:${sha256Of(Buffer.from(block))}`)],
    physicalIdenticalToFrozenBinding: false,
    physicalDeltaRemovedBranchIds: [...base.physicalDeltaRemovedBranchIds, '710:two-exact-literals'],
  };
  return { ...result, compatibilitySha256: sha256Of(Buffer.from(JSON.stringify(result))) };
}

/**
 * Evaluate the route compatibility of a dispatcher content.
 *
 * The function is the pure core of the check: it takes the BYTES of a dispatcher and the
 * VERIFIED policy and it returns the compatibility record or a refusal. The acceptance
 * matrix uses it with mutated bytes to prove the negative controls; the entry point above
 * always feeds it the physical file and the trusted policy.
 */
export function evaluatePhase41Launcher(
  bytes: Buffer,
  policy: Phase41LauncherPolicy,
  policySha256: string,
): Phase41LauncherCompatibility {
  const text = bytes.toString('utf8');

  if (text.includes('\r')) {
    throw new Phase41LauncherCompatibilityError('carriage_return', 'the dispatcher carries a CR');
  }
  if (!text.startsWith(policy.fixedHeaderUtf8)) {
    throw new Phase41LauncherCompatibilityError(
      'fixed_header',
      'the dispatcher does not start with the fixed header',
    );
  }
  const markerIndex = text.indexOf(policy.bodyMarkerUtf8);
  if (markerIndex < 0) {
    throw new Phase41LauncherCompatibilityError('body_marker', 'the dispatcher carries no __inside marker');
  }
  if (text.indexOf(policy.bodyMarkerUtf8, markerIndex + 1) >= 0) {
    throw new Phase41LauncherCompatibilityError('body_marker', 'the dispatcher carries more than one __inside marker');
  }
  const prefix = text.slice(policy.fixedHeaderUtf8.length, markerIndex);
  // The NORMAL-ROUTE BODY starts AT the body marker: the marker line itself belongs to the
  // route, and the accepted body is the marker plus everything that follows it.
  const body = text.slice(markerIndex);
  const bodyBytes = Buffer.from(body, 'utf8');
  if (bodyBytes.length !== policy.normalRouteBodyBytes) {
    throw new Phase41LauncherCompatibilityError(
      'body_length',
      `the normal-route body carries ${bodyBytes.length} bytes instead of ${policy.normalRouteBodyBytes}`,
    );
  }
  const bodySha256 = sha256Of(bodyBytes);
  if (bodySha256 !== policy.exactNormalRouteBodySha256) {
    throw new Phase41LauncherCompatibilityError(
      'body_digest',
      `the normal-route body hashes to ${bodySha256} instead of ${policy.exactNormalRouteBodySha256}`,
    );
  }
  if (Buffer.byteLength(prefix, 'utf8') > policy.prefixBytesMaximum) {
    throw new Phase41LauncherCompatibilityError(
      'prefix_size',
      `the dispatch prefix carries ${Buffer.byteLength(prefix, 'utf8')} bytes`,
    );
  }

  let branchPattern: RegExp;
  try {
    branchPattern = new RegExp(`^(?:${policy.qqqBranchRegex})$`, 'u');
  } catch (error) {
    throw new Phase41LauncherCompatibilityError('grammar', (error as Error).message);
  }
  const tokens = parsePhase41Prefix(prefix, branchPattern);
  const branches = tokens.filter((token) => token.kind === 'branch');
  if (branches.length > policy.branchCountMaximum) {
    throw new Phase41LauncherCompatibilityError(
      'branch_count',
      `the dispatch prefix carries ${branches.length} branches`,
    );
  }

  // The accepted ELG argument invariant: every injected branch demands EXACTLY two
  // arguments and a QQQ job name, so the frozen ELG commands, which carry at least three
  // arguments, can never enter a branch.
  for (const branch of branches) {
    if (!branch.text.includes('$# == 2')) {
      throw new Phase41LauncherCompatibilityError(
        'branch_arity',
        'a dispatch branch does not demand exactly two arguments',
      );
    }
    if (!branch.text.includes('$1 =~ ^qqq-')) {
      throw new Phase41LauncherCompatibilityError(
        'branch_namespace',
        'a dispatch branch does not demand a QQQ job name',
      );
    }
  }

  // The route projection: the fixed header and the byte-identical normal-route body. The
  // dispatch prefix is NOT part of the ELG execution route, so the projection is stable
  // while the shared dispatcher gains a new non-consumed QQQ branch.
  const projection = Buffer.from(`${policy.fixedHeaderUtf8}${body}`, 'utf8');
  const routeProjectionSha256 = sha256Of(projection);

  // The physical delta: the current whole-file digest and the historical 667 binding are
  // DIFFERENT by construction. The delta is explained when removing whole branch groups
  // reproduces the frozen physical digest.
  const { groups } = groupPhase41BranchGroups(tokens);
  const groupIds = groups.map((group) => branchGroupId(tokens, group[0] as number));
  const actualPhysicalSha256 = sha256Of(bytes);
  let physicalDeltaExplained = false;
  let removedIds: string[] = [];
  if (actualPhysicalSha256 === policy.frozenPhysicalSha256) {
    physicalDeltaExplained = true;
    removedIds = [];
  } else {
    const candidateSizes = [1, 2];
    for (const size of candidateSizes) {
      if (physicalDeltaExplained) break;
      const indices = groups.map((_, index) => index);
      const combinations = combinationsOf(indices, size);
      for (const combination of combinations) {
        const rebuilt = rebuildPrefix(tokens, groups, new Set(combination));
        const candidate = Buffer.from(`${policy.fixedHeaderUtf8}${rebuilt}${body}`, 'utf8');
        if (sha256Of(candidate) === policy.frozenPhysicalSha256) {
          physicalDeltaExplained = true;
          removedIds = combination.map((index) => groupIds[index] as string);
          break;
        }
      }
    }
  }

  const compatibility: Phase41LauncherCompatibility = {
    path: policy.path,
    actualPhysicalSha256,
    actualBytes: bytes.length,
    frozenPhysicalSha256: policy.frozenPhysicalSha256,
    physicalIdenticalToFrozenBinding: actualPhysicalSha256 === policy.frozenPhysicalSha256,
    observedNormalRouteBodySha256: bodySha256,
    observedNormalRouteBodyBytes: bodyBytes.length,
    routeProjectionSha256,
    routeProjectionMatches: true,
    observedBranchCount: branches.length,
    observedPrefixBytes: Buffer.byteLength(prefix, 'utf8'),
    branchIds: groups.map((_, index) => groupIds[index] as string),
    physicalDeltaExplained,
    physicalDeltaRemovedBranchIds: removedIds,
    policySha256,
    compatibilitySha256: sha256Of(
      Buffer.from(
        JSON.stringify({
          actualPhysicalSha256,
          actualBytes: bytes.length,
          bodySha256,
          bodyBytes: bodyBytes.length,
          routeProjectionSha256,
          branchCount: branches.length,
          prefixBytes: Buffer.byteLength(prefix, 'utf8'),
        }),
        'utf8',
      ),
    ),
  };
  return compatibility;
}

/** The combinations of `size` elements of a list. */
function combinationsOf(values: readonly number[], size: number): number[][] {
  const result: number[][] = [];
  const walk = (start: number, chosen: number[]): void => {
    if (chosen.length === size) {
      result.push([...chosen]);
      return;
    }
    for (let index = start; index < values.length; index += 1) {
      chosen.push(values[index] as number);
      walk(index + 1, chosen);
      chosen.pop();
    }
  };
  walk(0, []);
  return result;
}
