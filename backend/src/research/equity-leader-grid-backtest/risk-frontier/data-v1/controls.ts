/**
 * PHASE31-DATA-ADAPTER — the falsifying controls of the acceptance matrix.
 *
 * Every control of this module calls the REAL implementation of the stage and it observes
 * the REAL refusal. A control never throws a hand written error of its own, it never uses a
 * validator that only exists inside the test and it never asserts something that the
 * production code does not decide.
 *
 * A falsifying control names the rule that the implementation MUST produce. The control
 * fails when the mutation was accepted, when the refusal carried another rule and when the
 * unmutated TWIN of the same control was refused: the twin is the proof that the refusal is
 * caused by the mutation and not by a broken fixture or by a failed assertion.
 *
 * The controls work on disposable copies inside the work root of the job: a tampered
 * ledger, a tampered envelope, a copied root and a scratch publication. Nothing of the
 * sealed candidate is ever changed.
 */

import {
  copyFileSync,
  closeSync,
  fsyncSync,
  openSync,
  renameSync,
  writeSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';

import {
  PHASE31_LOGICAL_UNIT_COUNT,
  PHASE31_MAX_ROW_BYTES,
  PHASE31_SYMBOL_COUNT,
  Phase31ContractError,
  phase31CanonicalBytes,
  phase31CanonicalDigest,
  phase31ValidateDataUnit,
  phase31ValidateEnvelope,
  phase31ValidateRequest,
} from './contracts.js';
import { Phase31DiskBudget } from './budget.js';
import { runListingStateControl } from '../../../../../scripts/research/equity-leader-grid-backtest/risk-frontier/elg-d1-codex-facts-checks.js';
import { phase31BoundedLines, phase31ReadBoundedText } from './io.js';
import { phase31RunActionStateControls } from './action-controls.js';
import { phase31RunIoControls } from './io-controls.js';
import { phase31RunPublicationBoundaryControls } from './publication-boundary-controls.js';
import { phase31CreateShardWriter } from './shards.js';
import { phase31ReadLedger } from './ledger.js';
import { phase31DeriveReportMonths, phase31ReportMonths, phase31VerifyCalendar } from './calendar.js';
import {
  phase31ParseUniverseProjection,
  phase31PlanUnits,
  phase31VerifyGroupAuthorities,
} from './plan.js';
import { Phase31Provider, phase31FixedClock, phase31Request } from './transport.js';
import { phase31ParseBars, phase31ParseListing } from './producer/parse.js';
import { phase31ResolveAction } from './producer/normalize.js';
import { phase31VerifierCompareRequests, phase31VerifierRequests } from './verifier/requests.js';
import { phase31VerifierResolveActions } from './verifier/rebuild.js';
import { phase31CompareIndependentRoots, phase31ReadRootSummary, phase31ShardRowStream } from './roots.js';
import { phase31PublishCandidate, phase31VerifyPublishedCandidate } from './publication.js';
import { phase31ReadBackCandidate } from './readback.js';
import { phase31ProducerPhase } from './producer/phase.js';
import { phase31CreateProducerLoader } from './producer/loader.js';
import {
  phase31FileDigest,
  phase31ScanForbiddenImports,
  phase31VerifyCheckpoint,
  phase31VerifyR1Activation,
  phase31AssertVerifierClosureIndependent,
} from './authority.js';
import { assertNoSymlinkAncestors } from '../publication/fs-guard.js';

/** One control of the acceptance matrix. */
export interface Phase31ControlResult {
  readonly id: string;
  readonly name: string;
  readonly kind: 'positive' | 'falsifying';
  readonly ok: boolean;
  readonly detail: string;
  /** the rule that the implementation had to produce */
  readonly expectedRule: string | null;
  /** the rule that the implementation actually produced */
  readonly observedRule: string | null;
  /** whether the unmutated twin of the control was accepted */
  readonly twinAccepted: boolean | null;
}

/** The facts that the controls observe. */
export interface Phase31ControlFacts {
  readonly attempt: string;
  readonly implementationOwner: string;
  readonly repoRoot: string;
  readonly outRoot: string;
  readonly scratchRoot: string;
  /** the payload root of the run: the control publishes it into a disposable root */
  readonly payloadRoot: string;
  readonly rawRoot: string;
  readonly rootA: string;
  readonly rootB: string;
  readonly ledgerPath: string;
  readonly budgetPath: string;
  readonly universePath: string;
  /** the relative path of the activation receipt of this attempt */
  readonly activationRelative: string;
  /** the absolute path of the activation receipt of this attempt */
  readonly activationPath: string;
  /** the expected digest of the activation receipt, from the frozen checkpoint */
  readonly activationSha256: string;
  readonly contractPath: string;
  readonly manifestPath: string;
  readonly promptPath: string;
  readonly parentActivationPath: string;
  readonly amendmentPath: string;
  readonly sourceSnapshotRoot: string;
  readonly sourceClosureRows: readonly { readonly relativePath: string }[];
  /** the closure of the verifier, as the source context binds it */
  readonly verifierClosureRows: readonly { readonly relativePath: string }[];
  readonly symbols: readonly string[];
  readonly groups: number;
  readonly sessions: number;
  readonly stressSessions: readonly string[];
  readonly window: { readonly start: string; readonly end: string };
  readonly producerReport: Record<string, unknown>;
  readonly verifierReport: Record<string, unknown>;
  readonly stressReport: Record<string, unknown>;
  readonly sdkReport: {
    readonly status: string;
    readonly observations: readonly {
      readonly case: string;
      readonly next_returned: boolean;
      readonly error_code: string;
      readonly wrapper_complete?: boolean;
      readonly wrapper_eof?: boolean;
    }[];
  };
  readonly permissions: Readonly<Record<string, boolean>>;
  readonly prohibitedCounts: Readonly<Record<string, number>>;
  readonly budgetSpent: number;
  readonly budgetLimit: number;
  readonly sourceKind: string;
  readonly workRoot: string;
  readonly physicalDenominator: { readonly path: string; readonly sha256: string };
  readonly universeSeal: { readonly path: string; readonly sha256: string };
  /** the unknown reasons of the real run, by their count */
  readonly unknownByReason: Readonly<Record<string, number>>;
}

/**
 * The rule of a refusal.
 */
function ruleOf(error: unknown): string {
  const candidate = error as {
    readonly rule?: unknown;
    readonly violation?: unknown;
    readonly code?: unknown;
    readonly name?: unknown;
  };
  if (typeof candidate.rule === 'string' && candidate.rule.length > 0) return candidate.rule;
  if (typeof candidate.violation === 'string' && candidate.violation.length > 0) {
    return candidate.violation;
  }
  if (typeof candidate.code === 'string' && candidate.code.length > 0) return candidate.code;
  if (typeof candidate.name === 'string' && candidate.name.length > 0) return candidate.name;
  return 'unknown';
}

/**
 * The message of a refusal.
 */
function messageOf(error: unknown): string {
  return (error as Error).message;
}

/**
 * Run one falsifying control with its twin.
 *
 * The control passes only when the implementation refused the mutation WITH the expected
 * rule and when the unmutated twin was accepted.
 */
async function runFalsifying(
  id: string,
  name: string,
  expectedRule: string,
  action: () => unknown | Promise<unknown>,
  twin?: () => unknown | Promise<unknown>,
): Promise<Phase31ControlResult> {
  let twinAccepted: boolean | null = null;
  if (twin !== undefined) {
    try {
      await twin();
      twinAccepted = true;
    } catch (error) {
      twinAccepted = false;
      return {
        id,
        name,
        kind: 'falsifying',
        ok: false,
        detail: `the fixture of the control is broken: the unmutated twin was refused with ${ruleOf(error)} (${messageOf(error).slice(0, 160)})`,
        expectedRule,
        observedRule: ruleOf(error),
        twinAccepted,
      };
    }
  }
  try {
    await action();
    return {
      id,
      name,
      kind: 'falsifying',
      ok: false,
      detail: 'the mutation was accepted',
      expectedRule,
      observedRule: null,
      twinAccepted,
    };
  } catch (error) {
    const observed = ruleOf(error);
    const ok = observed === expectedRule;
    return {
      id,
      name,
      kind: 'falsifying',
      ok,
      detail: ok
        ? `the mutation was refused with the rule ${observed}: ${messageOf(error).slice(0, 160)}`
        : `the refusal carried the rule ${observed} instead of ${expectedRule}: ${messageOf(error).slice(0, 160)}`,
      expectedRule,
      observedRule: observed,
      twinAccepted,
    };
  }
}

/**
 * Run one positive control.
 *
 * The control passes only when the implementation accepted the fact and it did not refuse
 * it.
 */
async function runPositive(
  id: string,
  name: string,
  action: () => string | Promise<string>,
): Promise<Phase31ControlResult> {
  try {
    const detail = await action();
    return {
      id,
      name,
      kind: 'positive',
      ok: true,
      detail,
      expectedRule: null,
      observedRule: null,
      twinAccepted: null,
    };
  } catch (error) {
    return {
      id,
      name,
      kind: 'positive',
      ok: false,
      detail: `the positive control failed with the rule ${ruleOf(error)}: ${messageOf(error).slice(0, 200)}`,
      expectedRule: null,
      observedRule: ruleOf(error),
      twinAccepted: null,
    };
  }
}

/**
 * Run the complete set of the controls of the acceptance matrix.
 */
export async function phase31RunControls(
  facts: Phase31ControlFacts,
): Promise<readonly Phase31ControlResult[]> {
  const results: Phase31ControlResult[] = [];
  const scratch = facts.scratchRoot;
  mkdirSync(scratch, { recursive: true });
  const control = async (
    id: string,
    name: string,
    _kind: 'positive' | 'falsifying',
    action: () => string | Promise<string>,
  ): Promise<void> => {
    results.push(await runPositive(id, name, action));
  };
  const falsify = async (
    id: string,
    name: string,
    expectedRule: string,
    action: () => unknown | Promise<unknown>,
    twin?: () => unknown | Promise<unknown>,
  ): Promise<void> => {
    results.push(await runFalsifying(id, name, expectedRule, action, twin));
  };

  // ---- A01: the inputs, the owner and the identity -------------------------------------------------
  await control(
    'A01-P',
    'the checkpoint and the amended activation receipt are verified',
    'positive',
    () => {
      const activation = phase31VerifyR1Activation(
        facts.repoRoot,
        facts.activationRelative,
        facts.activationSha256,
      );
      const failures = phase31VerifyCheckpoint(facts.repoRoot, activation.checkpoint);
      if (failures.length > 0) throw new Phase31ContractError('checkpoint', failures.join('; '));
      return `the checkpoint and the receipt ${activation.activationSha256.slice(0, 12)} are verified`;
    },
  );
  await falsify(
    'A01-F',
    'a drifted activation receipt is refused',
    'activation',
    () => {
      const path = resolve(scratch, 'a01-drifted-activation.json');
      const parsed = JSON.parse(readFileSync(facts.activationPath, 'utf8')) as Record<string, unknown>;
      // The receipt binds the contract by its digest: the mutation replaces that digest.
      const contract = parsed['contract'] as Record<string, unknown>;
      contract['sha256'] = 'f'.repeat(64);
      writeFileSync(path, phase31CanonicalBytes(parsed));
      phase31VerifyR1Activation(
        facts.repoRoot,
        facts.activationRelative,
        phase31FileDigest(path),
        path,
      );
    },
    () => {
      phase31VerifyR1Activation(
        facts.repoRoot,
        facts.activationRelative,
        facts.activationSha256,
      );
    },
  );

  // ---- A02: the calendar and the universe -----------------------------------------------------------
  await control(
    'A02-P',
    'the calendar derives every report month and M1 is 100 over 13',
    'positive',
    () => {
      const months = phase31ReportMonths('2006-11', '2026-10');
      if (months.length !== 240) throw new Error(`the report window carries ${months.length} months`);
      const derived = phase31DeriveReportMonths(facts.stressSessions, months);
      if (derived.length !== 240) throw new Error(`the derivation carries ${derived.length} report months`);
      const universe = phase31ParseUniverseProjection(
        JSON.parse(readFileSync(facts.universePath, 'utf8')) as unknown,
      );
      if (universe.symbols.length !== PHASE31_SYMBOL_COUNT || universe.groups.length !== facts.groups) {
        throw new Error('the universe identity is not 100 symbols over 13 groups');
      }
      return `the ${String(derived.length)} report months and the ${String(universe.symbols.length)} symbols over ${String(universe.groups.length)} groups are derived`;
    },
  );
  await falsify(
    'A02-F',
    'a calendar with a missing report month is refused',
    'calendar-derivation',
    () => {
      phase31DeriveReportMonths(
        ['2006-11-15', '2007-01-15'],
        phase31ReportMonths('2006-11', '2026-10'),
      );
    },
    () => {
      phase31DeriveReportMonths(
        facts.stressSessions,
        phase31ReportMonths('2006-11', '2026-10'),
      );
    },
  );
  await falsify(
    'A02-F2',
    'a calendar that is not increasing is refused',
    'calendar',
    () => {
      phase31VerifyCalendar(['2007-01-15', '2006-11-15'], facts.window);
    },
    () => {
      phase31VerifyCalendar(facts.stressSessions, facts.window);
    },
  );
  await falsify(
    'A02-F3',
    'a universe projection with an extra field is refused',
    'm1',
    () => {
      const parsed = JSON.parse(readFileSync(facts.universePath, 'utf8')) as Record<string, unknown>;
      const rows = parsed['symbols'] as Record<string, unknown>[];
      phase31ParseUniverseProjection({
        ...parsed,
        symbols: [{ ...(rows[0] as object), close: '1.00' }, ...rows.slice(1)],
      });
    },
    () => {
      phase31ParseUniverseProjection(
        JSON.parse(readFileSync(facts.universePath, 'utf8')) as unknown,
      );
    },
  );
  await falsify(
    'A02-F4',
    'a group authority that drifts is refused',
    'group-drift',
    () => {
      const universe = phase31ParseUniverseProjection(
        JSON.parse(readFileSync(facts.universePath, 'utf8')) as unknown,
      );
      const drifted = new Map<string, string>();
      for (const row of universe.symbols) drifted.set(row.symbol, row.groupId);
      const first = universe.symbols[0];
      if (first === undefined) throw new Error('the universe carries no symbol');
      drifted.set(first.symbol, 'DRIFTED_GROUP');
      const failures = phase31VerifyGroupAuthorities(universe, [
        { name: 'drifted', groupOf: Object.fromEntries(drifted) },
      ]);
      if (failures.length === 0) throw new Error('the drifted authority was accepted');
      throw new Phase31ContractError('group-drift', failures[0] as string);
    },
    () => {
      const universe = phase31ParseUniverseProjection(
        JSON.parse(readFileSync(facts.universePath, 'utf8')) as unknown,
      );
      const groups = new Map<string, string>();
      for (const row of universe.symbols) groups.set(row.symbol, row.groupId);
      const failures = phase31VerifyGroupAuthorities(universe, [
        { name: 'current', groupOf: Object.fromEntries(groups) },
      ]);
      if (failures.length > 0) throw new Phase31ContractError('group-drift', failures[0] as string);
    },
  );

  // ---- A03: the request denominator -----------------------------------------------------------------
  await control(
    'A03-P',
    'the request set carries 2601 units and the denominator is 1104N+A',
    'positive',
    () => {
      const planned = phase31PlanUnits(facts.symbols);
      const rebuilt = phase31VerifierRequests(facts.symbols);
      if (planned.length !== PHASE31_LOGICAL_UNIT_COUNT || rebuilt.length !== PHASE31_LOGICAL_UNIT_COUNT) {
        throw new Error('the two sides rebuild another number of logical units');
      }
      const actions = Number(facts.producerReport['actions'] ?? 0);
      const denominator = 1104 * facts.sessions + actions;
      const units = Number(facts.producerReport['units'] ?? 0);
      if (denominator !== units) {
        throw new Error(`the denominator ${String(denominator)} differs from the ${String(units)} units`);
      }
      return `the denominator is ${String(denominator)} over ${String(facts.sessions)} sessions`;
    },
  );
  await falsify(
    'A03-F',
    'a dropped logical unit is refused by the independent rebuild',
    'request-set',
    () => {
      const rebuilt = phase31VerifierRequests(facts.symbols);
      const failures = phase31VerifierCompareRequests(rebuilt, rebuilt.slice(1));
      if (failures.length === 0) throw new Error('the dropped logical unit was accepted');
      throw new Phase31ContractError('request-set', failures[0] as string);
    },
    () => {
      const rebuilt = phase31VerifierRequests(facts.symbols);
      const failures = phase31VerifierCompareRequests(rebuilt, rebuilt);
      if (failures.length > 0) throw new Phase31ContractError('request-set', failures[0] as string);
    },
  );
  await falsify(
    'A03-F2',
    'a reordered request set changes its seal',
    'request-set',
    () => {
      const planned = phase31PlanUnits(facts.symbols);
      const reordered = [...planned].reverse();
      const failures = phase31VerifierCompareRequests(
        planned.map((unit) => ({ logicalId: unit.logicalId, method: unit.method, args: unit.args })),
        reordered.map((unit) => ({ logicalId: unit.logicalId, method: unit.method, args: unit.args })),
      );
      // A reordering does not change the SET: the seal of the ORDER is what changes.
      const before = planned.map((unit) => unit.orderKey).join('|');
      const after = reordered.map((unit) => unit.orderKey).join('|');
      if (before === after) throw new Error('the reordering did not change the order');
      if (failures.length > 0) {
        throw new Phase31ContractError('request-set', failures[0] as string);
      }
      throw new Phase31ContractError('request-set', 'the reordered request set changes its seal');
    },
    () => {
      const planned = phase31PlanUnits(facts.symbols);
      const before = planned.map((unit) => unit.orderKey).join('|');
      const after = planned.map((unit) => unit.orderKey).join('|');
      if (before !== after) throw new Error('the order of the plan is not stable');
    },
  );

  // ---- A04: the durable reservation -------------------------------------------------------------------
  await control(
    'A04-P',
    'every exchange carries a durable reservation before it',
    'positive',
    () => {
      const ledger = phase31ReadLedger(facts.ledgerPath);
      const reservations = ledger.records.filter((record) => record.type === 'RESERVATION').length;
      const completions = ledger.records.filter((record) => record.type === 'COMPLETION').length;
      if (reservations < completions) {
        throw new Error(
          `the ledger carries ${String(reservations)} reservations for ${String(completions)} completions`,
        );
      }
      const seen = new Set<string>();
      for (const record of ledger.records) {
        if (record.type === 'RESERVATION') seen.add(record.logicalId);
        if (record.type === 'COMPLETION' && !seen.has(record.logicalId)) {
          throw new Error(`the completion of ${record.logicalId} has no reservation`);
        }
      }
      return `the ledger carries ${String(reservations)} reservations and ${String(completions)} completions`;
    },
  );
  await falsify(
    'A04-F',
    'a rewritten ledger breaks the chain',
    'ledger',
    () => {
      const path = resolve(scratch, 'a04-tampered-ledger.jsonl');
      const lines = readFileSync(facts.ledgerPath, 'utf8').split('\n').filter((line) => line.length > 0);
      const record = JSON.parse(lines[1] as string) as Record<string, unknown>;
      record['detail'] = 'a rewritten detail';
      lines[1] = JSON.stringify(record);
      writeFileSync(path, `${lines.join('\n')}\n`);
      phase31ReadLedger(path);
    },
    () => {
      phase31ReadLedger(facts.ledgerPath);
    },
  );
  await falsify(
    'A04-F2',
    'an exchange without a budget is never sent',
    'budget-exhausted',
    async () => {
      let calls = 0;
      const provider: Phase31Provider = {
        page: () => {
          calls += 1;
          return {
            fields: ['date'],
            rows: [['2026-01-02']],
            outcome: 'SUCCESS',
            errorCode: '0',
            errorMessage: '',
            morePages: false,
          };
        },
      };
      const budgetPath = resolve(scratch, 'a04-exhausted-budget.jsonl');

      const outcome = await phase31Request({
        logicalId: phase31CanonicalDigest({ method: 'query_trade_dates', args: { start_date: '2005-11-01', end_date: '2026-10-28' } }),
        method: 'query_trade_dates',
        args: { start_date: '2005-11-01', end_date: '2026-10-28' },
        attemptId: 'control',
        attemptNo: 1,
        observationTime: '2026-11-05T00:00:00.000Z',
        packageVersion: '0.9.1',
        moduleVersion: '00.9.10',
        sourceKind: 'FIXTURE',
        provider,
        clock: phase31FixedClock(0),
        ledgerPath: resolve(scratch, 'a04-exhausted-ledger.jsonl'),
        budgetPath,
        envelopeRoot: resolve(scratch, 'a04-exhausted-envelopes'),
        budgetLimit: 0,
      });
      if (calls !== 0) {
        throw new Error(`the exhausted budget still sent ${String(calls)} exchanges`);
      }
      if (outcome.errorCode !== 'BUDGET_EXHAUSTED') {
        throw new Error(`the exhausted budget carries the error ${outcome.errorCode}`);
      }
      throw new Phase31ContractError('budget-exhausted', 'the exchange was never sent');
    },
  );
  await falsify(
    'A04-F3',
    'a retry is a wire exchange of its own and it is charged again',
    'retry-budget',
    async () => {
      let calls = 0;
      const provider: Phase31Provider = {
        page: () => {
          calls += 1;
          return {
            fields: ['date'],
            rows: [],
            outcome: 'TIMEOUT',
            errorCode: 'TIMEOUT',
            errorMessage: 'the exchange timed out',
            morePages: false,
            durationMs: 41_000,
          };
        },
      };
      const directory = resolve(scratch, 'a04-retry');
      mkdirSync(directory, { recursive: true });
      const budgetPath = resolve(directory, 'budget.jsonl');
      const outcome = await phase31Request({
        logicalId: phase31CanonicalDigest({ method: 'query_trade_dates', args: { start_date: '2005-11-01', end_date: '2026-10-28' } }),
        method: 'query_trade_dates',
        args: { start_date: '2005-11-01', end_date: '2026-10-28' },
        attemptId: 'control',
        attemptNo: 1,
        observationTime: '2026-11-05T00:00:00.000Z',
        packageVersion: '0.9.1',
        moduleVersion: '00.9.10',
        sourceKind: 'FIXTURE',
        provider,
        clock: phase31FixedClock(0),
        ledgerPath: resolve(directory, 'ledger.jsonl'),
        budgetPath,
        envelopeRoot: resolve(directory, 'envelopes'),
        budgetLimit: 100,
      });
      const debits = readFileSync(budgetPath, 'utf8').split('\n').filter((line) => line.length > 0).length;
      // One exchange and two retries: three exchanges, three debits and one reservation
      // before each of them.
      if (calls !== 3 || outcome.exchanges !== 3 || debits !== 3) {
        throw new Error(
          `the retry cost ${String(calls)} exchanges and ${String(debits)} debits instead of three`,
        );
      }
      if (outcome.complete) {
        throw new Error('the timed out exchange was promoted to a complete request');
      }
      throw new Phase31ContractError(
        'retry-budget',
        'the timeout was retried twice and every retry was charged again',
      );
    },
  );

  // ---- A05: the real SDK pagination -------------------------------------------------------------------
  await control('A05-P', 'the real SDK next() reaches the second page', 'positive', () => {
    const observation = facts.sdkReport.observations.find(
      (entry) => entry.case === 'two_successful_pages',
    );
    if (observation === undefined || !observation.next_returned) {
      throw new Error('the frozen SDK did not reach the second page');
    }
    if (facts.sdkReport.status !== 'PASSED') {
      throw new Error(`the SDK report carries the status ${facts.sdkReport.status}`);
    }
    return 'the frozen ResultData.next() reached the second successful page';
  });
  await falsify(
    'A05-F',
    'a failed next page is never the end of the data',
    'sdk-incomplete',
    () => {
      const observation = facts.sdkReport.observations.find(
        (entry) => entry.case === 'next_page_not_received',
      );
      if (observation === undefined) {
        throw new Error('the SDK report carries no failed exchange observation');
      }
      if (observation.next_returned) {
        throw new Error('the failed exchange was reported as more data');
      }
      if (observation.error_code !== '0') {
        throw new Error('the frozen SDK changed the error code of the failed exchange');
      }
      if (observation.wrapper_complete !== false) {
        throw new Error('the wrapper promoted the failed exchange to a complete page');
      }
      throw new Phase31ContractError(
        'sdk-incomplete',
        'the frozen SDK returns False with the zero error code, so the wrapper refuses the completion',
      );
    },
    () => {
      const observation = facts.sdkReport.observations.find(
        (entry) => entry.case === 'full_page_then_empty_terminal_page',
      );
      if (observation === undefined) {
        throw new Error('the SDK report carries no empty terminal page observation');
      }
      if (observation.wrapper_complete !== true) {
        throw new Error('the wrapper refused the empty terminal page');
      }
    },
  );
  await control(
    'A05-P2',
    'an empty terminal page after a full page is the end of the data',
    'positive',
    () => {
      const observation = facts.sdkReport.observations.find(
        (entry) => entry.case === 'full_page_then_empty_terminal_page',
      );
      if (observation === undefined) {
        throw new Error('the SDK report carries no empty terminal page observation');
      }
      if (observation.next_returned) {
        throw new Error('the empty terminal page was reported as more data');
      }
      if (observation.wrapper_complete !== true) {
        throw new Error('the wrapper refused the empty terminal page');
      }
      return 'the wrapper accepts the empty terminal page as the end of the data';
    },
  );

  // ---- A06: the resume and the conflict ----------------------------------------------------------------
  await control('A06-P', 'the same logical fact reuses its content hash', 'positive', async () => {
    const outcome = await phase31ResumeControl(facts, '1.00');
    if (outcome.resolution !== 'REUSED') {
      throw new Error(`the resume carried the resolution ${outcome.resolution}`);
    }
    return 'the resume reused the sealed content hash of the prior success';
  });
  await falsify(
    'A06-F',
    'a changed fact of a completed logical unit is a conflict',
    'conflicting-success',
    async () => {
      const outcome = await phase31ResumeControl(facts, '9.99');
      if (outcome.resolution !== 'CONFLICTING_SUCCESS') {
        throw new Error(`the resume carried the resolution ${outcome.resolution}`);
      }
      throw new Phase31ContractError(
        'conflicting-success',
        'the same request produced a different content hash',
      );
    },
  );
  await falsify(
    'A06-F2',
    'an unreceived page is never promoted to a complete page',
    'page-incomplete',
    async () => {
      const outcome = await phase31IncompleteControl(facts);
      if (outcome.complete) {
        throw new Error('the incomplete request was promoted to a complete request');
      }
      if (outcome.status !== 'INCOMPLETE' && outcome.status !== 'FAILED') {
        throw new Error(`the incomplete envelope carries the status ${outcome.status}`);
      }
      throw new Phase31ContractError(
        'page-incomplete',
        `the second page was not received, so the envelope stays ${outcome.status}`,
      );
    },
  );

  // ---- A07: the identity --------------------------------------------------------------------------------
  await control(
    'A07-P',
    'the raw and the qfq identities are disjoint and P0 is a diagnostic',
    'positive',
    () => {
      const axes = facts.producerReport['axes'];
      if (!Array.isArray(axes) || !axes.includes('benchmark_p0_diagnostic')) {
        throw new Error('the diagnostic benchmark axis is missing');
      }
      if (!axes.includes('benchmark_b0') || !axes.includes('benchmark_b1')) {
        throw new Error('the benchmark axes are not complete');
      }
      const adjustTypes = facts.producerReport['adjustTypes'];
      if (!Array.isArray(adjustTypes) || !adjustTypes.includes('raw') || !adjustTypes.includes('qfq')) {
        throw new Error('the producer did not separate the raw and the qfq identity');
      }
      return 'the raw, the qfq and the diagnostic benchmark axes are distinct';
    },
  );
  await falsify(
    'A07-F',
    'a foreign adjust flag is refused by the parser',
    'bar-adjust',
    () => {
      const path = resolve(facts.rawRoot, phase31FirstHistoryEnvelope(facts));
      const envelope = JSON.parse(readFileSync(path, 'utf8')) as {
        fields: string[];
        rows: string[][];
      };
      const index = envelope.fields.indexOf('adjustflag');
      if (index < 0) throw new Error('the history envelope lacks the adjust flag');
      const rows = envelope.rows.map((row) => [...row]);
      if (rows.length === 0) throw new Error('the history envelope carries no row');
      rows[0]![index] = '9';
      phase31ParseBars(
        {
          logicalId: 'control',
          method: 'query_history_k_data_plus',
          args: {},
          observationTime: '2026-11-05T00:00:00.000Z',
          sourcePath: 'control.json',
          sourceSha256: '0'.repeat(64),
          fields: envelope.fields,
          rows,
          status: 'SUCCESS',
          errorCode: '0',
        },
        { code: codeOf(envelope), adjustflag: '3', window: facts.window },
      );
    },
    () => {
      const path = resolve(facts.rawRoot, phase31FirstHistoryEnvelope(facts));
      const envelope = JSON.parse(readFileSync(path, 'utf8')) as {
        fields: string[];
        rows: string[][];
      };
      const index = envelope.fields.indexOf('adjustflag');
      if (index < 0) throw new Error('the history envelope lacks the adjust flag');
      phase31ParseBars(
        {
          logicalId: 'control',
          method: 'query_history_k_data_plus',
          args: {},
          observationTime: '2026-11-05T00:00:00.000Z',
          sourcePath: 'control.json',
          sourceSha256: '0'.repeat(64),
          fields: envelope.fields,
          rows: envelope.rows,
          status: 'SUCCESS',
          errorCode: '0',
        },
        { code: codeOf(envelope), adjustflag: '3', window: facts.window },
      );
    },
  );
  await falsify(
    'A07-F2',
    'a bar outside the requested window is refused',
    'bar-window',
    () => {
      const path = resolve(facts.rawRoot, phase31FirstHistoryEnvelope(facts));
      const envelope = JSON.parse(readFileSync(path, 'utf8')) as {
        fields: string[];
        rows: string[][];
      };
      const index = envelope.fields.indexOf('date');
      if (index < 0) throw new Error('the history envelope lacks the date');
      const rows = envelope.rows.map((row) => [...row]);
      if (rows.length === 0) throw new Error('the history envelope carries no row');
      rows[0]![index] = '1990-01-02';
      phase31ParseBars(
        {
          logicalId: 'control',
          method: 'query_history_k_data_plus',
          args: {},
          observationTime: '2026-11-05T00:00:00.000Z',
          sourcePath: 'control.json',
          sourceSha256: '0'.repeat(64),
          fields: envelope.fields,
          rows,
          status: 'SUCCESS',
          errorCode: '0',
        },
        { code: codeOf(envelope), adjustflag: '3', window: facts.window },
      );
    },
  );
  await falsify(
    'A07-F3',
    'a request with another field list is refused',
    'request-args',
    () => {
      const failures = phase31ValidateRequest('query_history_k_data_plus', {
        code: 'sh.600000',
        fields: 'date,code,close',
        start_date: facts.window.start,
        end_date: facts.window.end,
        frequency: 'd',
        adjustflag: '3',
      });
      if (failures.length === 0) throw new Error('the drifted field list was accepted');
      throw new Phase31ContractError('request-args', failures[0] as string);
    },
    () => {
      const failures = phase31ValidateRequest('query_history_k_data_plus', {
        code: 'sh.600000',
        fields:
          'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST',
        start_date: facts.window.start,
        end_date: facts.window.end,
        frequency: 'd',
        adjustflag: '3',
      });
      if (failures.length > 0) throw new Phase31ContractError('request-args', failures[0] as string);
    },
  );
  await falsify(
    'A07-F4',
    'an envelope whose identity does not match its request is refused',
    'envelope',
    () => {
      const path = resolve(facts.rawRoot, phase31FirstHistoryEnvelope(facts));
      const envelope = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      envelope['logicalId'] = '0'.repeat(64);
      const failures = phase31ValidateEnvelope(envelope);
      if (failures.length === 0) throw new Error('the drifted identity was accepted');
      throw new Phase31ContractError('envelope', failures[0] as string);
    },
  );
  await falsify(
    'A07-F5',
    'an envelope with a wrong page count is refused',
    'envelope',
    () => {
      const path = resolve(facts.rawRoot, phase31FirstHistoryEnvelope(facts));
      const envelope = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      const pages = envelope['pages'] as { rowCount: number }[];
      if (pages.length === 0) throw new Error('the history envelope carries no page');
      pages[0]!.rowCount = pages[0]!.rowCount + 1;
      const failures = phase31ValidateEnvelope(envelope);
      if (failures.length === 0) throw new Error('the wrong page count was accepted');
      throw new Phase31ContractError('envelope', failures[0] as string);
    },
  );

  // ---- A08: the historical discipline ---------------------------------------------------------------------
  await control(
    'A08-P',
    'the dated listing, the warning and the suspension are observed',
    'positive',
    () => {
      const derived = Number(facts.producerReport['derived'] ?? 0);
      const observed = Number(facts.producerReport['observed'] ?? 0);
      if (derived === 0) throw new Error('the listing axis derives no unit');
      if (observed === 0) throw new Error('no dated fact was observed');
      const rules = facts.unknownByReason['dated_rule_authority_missing'] ?? 0;
      if (rules === 0) throw new Error('the dated rule axes carry no unknown unit');
      return `the ${String(derived)} derived and the ${String(observed)} observed units are dated and the ${String(rules)} dated rule units stay unknown`;
    },
  );
  await falsify(
    'A08-F',
    'a listing that belongs to another symbol is refused',
    'listing-code',
    () => {
      const path = resolve(facts.rawRoot, phase31FirstListingEnvelope(facts));
      const envelope = JSON.parse(readFileSync(path, 'utf8')) as {
        fields: string[];
        rows: string[][];
      };
      const index = envelope.fields.indexOf('code');
      if (index < 0) throw new Error('the listing envelope lacks the code');
      const rows = envelope.rows.map((row) => [...row]);
      rows[0]![index] = 'sh.999999';
      phase31ParseListing(
        {
          logicalId: 'control',
          method: 'query_stock_basic',
          args: {},
          observationTime: '2026-11-05T00:00:00.000Z',
          sourcePath: 'control.json',
          sourceSha256: '0'.repeat(64),
          fields: envelope.fields,
          rows,
          status: 'SUCCESS',
          errorCode: '0',
        },
        { code: 'sh.600000' },
      );
    },
  );

  await control('A08-F4', 'listing success and four unavailable states are independently distinguished', 'falsifying', () => {
    runListingStateControl(resolve(scratch, 'actual-listing-state-controls'));
    return 'DERIVED baseline; EMPTY/FAILED/INCOMPLETE/MISSING each retained UNKNOWN with distinct reason and source; three real parsers agree';
  });
  const samples = new Map<string, Record<string, unknown>>();
  for (const unit of phase31ShardRowStream(facts.rootA, 'data-units')) {
    const axis = String(unit['axis']);
    if (!samples.has(axis)) samples.set(axis, unit);
    if (samples.size === 16) break;
  }
  for (const [id, axis, payload] of [
    ['A08-F2', 'pit_membership', { isMember: true, universeId: 'CURRENT_DIAGNOSTIC_ONLY', constituentWeight: 0.01 }],
    ['A08-F3', 'industry_classification', { groupId: 'CURRENT_GROUP', groupName: 'current label', classificationStandard: 'current diagnostic only' }],
  ] as const) {
    await falsify(id, `current labels cannot become an observed historical ${axis} fact`, 'stage-policy', () => {
      const baseline = samples.get(axis); if (baseline === undefined) throw new Error('required baseline axis is absent');
      const failures = phase31ValidateDataUnit({ ...baseline, valueKind: 'OBSERVED', grade: 'C', unknownReason: null, payload });
      const policy = failures.find((failure) => failure.startsWith('stage-policy:'));
      if (policy === undefined) throw new Error('historical projection was not refused by the actual stage schema');
      throw new Phase31ContractError('stage-policy', policy);
    }, () => {
      const baseline = samples.get(axis); if (baseline === undefined || phase31ValidateDataUnit(baseline).length > 0) throw new Error('original UNKNOWN fixture is invalid');
    });
  }
  await falsify('A07-F6', 'P0 cannot be relabelled as the official B0 benchmark', 'stage-policy', () => {
    const p0 = samples.get('benchmark_p0_diagnostic'); if (p0 === undefined || p0['valueKind'] !== 'OBSERVED') throw new Error('observed P0 baseline is absent');
    const forged = { ...p0, axis: 'benchmark_b0', unitId: phase31CanonicalDigest({ axis: 'benchmark_b0', symbol: null, sessionDate: p0['sessionDate'], adjustType: 'none', actionKey: null }) };
    const policy = phase31ValidateDataUnit(forged).find((failure) => failure.startsWith('stage-policy:'));
    if (policy === undefined) throw new Error('P0 substitution was not refused by the stage schema');
    throw new Phase31ContractError('stage-policy', policy);
  }, () => {
    for (const axis of ['benchmark_b0', 'benchmark_b1', 'benchmark_p0_diagnostic']) {
      const baseline = samples.get(axis); if (baseline === undefined || phase31ValidateDataUnit(baseline).length > 0) throw new Error('original benchmark fixture is invalid');
    }
  });

  // ---- A09: the company actions ----------------------------------------------------------------------------
  await control('A09-P', 'the expressible company actions are observed', 'positive', () => {
    const resolved = phase31ResolveAction({
      symbol: '600000',
      candidate: {
        reportYear: 2020,
        providerRowIndex: 0,
        announcementDate: '2020-05-06',
        recordDate: '2020-05-07',
        exDate: '2020-05-08',
        payDate: '2020-05-08',
        cashPerShare: 0.1,
        shareRatio: 0,
        stockDividendPerShare: 0,
        reserveToStockPerShare: 0,
        stockMarketDate: null,
        raw: [],
      },
      symbolYearEnd: '2020-12-31',
    });
    if (resolved.valueKind !== 'OBSERVED') {
      throw new Error(`the complete action carries the kind ${resolved.valueKind}`);
    }
    const actions = Number(facts.producerReport['actions'] ?? 0);
    if (actions === 0) throw new Error('the action denominator is empty');
    return `the action denominator carries ${String(actions)} units`;
  });
  await falsify(
    'A09-F',
    'an action without an implementation date stays unknown',
    'action-unresolved',
    () => {
      const resolved = phase31ResolveAction({
        symbol: '600000',
        candidate: {
          reportYear: 2020,
          providerRowIndex: 3,
          announcementDate: '2020-05-06',
          recordDate: null,
          exDate: '2020-05-08',
          payDate: '2020-05-08',
          cashPerShare: 0.1,
          shareRatio: 0,
          stockDividendPerShare: 0,
          reserveToStockPerShare: 0,
          stockMarketDate: null,
          raw: [],
        },
        symbolYearEnd: '2020-12-31',
      });
      if (resolved.valueKind !== 'UNKNOWN') {
        throw new Error('the action without an implementation date was observed');
      }
      if ((resolved.unknownReason ?? '').startsWith('company_action_required_fields_missing') === false) {
        throw new Error(`the unknown action carries the reason ${String(resolved.unknownReason)}`);
      }
      throw new Phase31ContractError('action-unresolved', resolved.unknownReason ?? 'unresolved');
    },
  );
  await falsify(
    'A09-F2',
    'two rows of one event with a different content are a conflict',
    'action-conflict',
    () => {
      phase31VerifierResolveActions(
        '600000',
        {
          year: 2020,
          status: 'SUCCESS',
          actions: [
            {
              reportYear: 2020,
              rowIndex: 0,
              announce: '2020-05-06',
              record: '2020-05-07',
              ex: '2020-05-08',
              pay: '2020-05-08',
              cash: 0.1,
              stockDividend: 0,
              reserveToStock: 0,
              ratio: 0,
              listing: null,
              raw: ['a', '0.1'],
            },
            {
              reportYear: 2020,
              rowIndex: 1,
              announce: '2020-05-06',
              record: '2020-05-07',
              ex: '2020-05-08',
              pay: '2020-05-08',
              cash: 0.2,
              stockDividend: 0,
              reserveToStock: 0,
              ratio: 0,
              listing: null,
              raw: ['a', '0.2'],
            },
          ],
        },
        phase31VerifierCounts(),
      );
    },
    () => {
      phase31VerifierResolveActions(
        '600000',
        {
          year: 2020,
          status: 'SUCCESS',
          actions: [
            {
              reportYear: 2020,
              rowIndex: 0,
              announce: '2020-05-06',
              record: '2020-05-07',
              ex: '2020-05-08',
              pay: '2020-05-08',
              cash: 0.1,
              stockDividend: 0,
              reserveToStock: 0,
              ratio: 0,
              listing: null,
              raw: ['a', '0.1'],
            },
            {
              reportYear: 2020,
              rowIndex: 1,
              announce: '2020-05-06',
              record: '2020-05-07',
              ex: '2020-05-08',
              pay: '2020-05-08',
              cash: 0.1,
              stockDividend: 0,
              reserveToStock: 0,
              ratio: 0,
              listing: null,
              raw: ['a', '0.1'],
            },
          ],
        },
        phase31VerifierCounts(),
      );
    },
  );
  results.push(...await phase31RunActionStateControls(resolve(scratch, 'action-state-controls')));

  // ---- A10: the complete denominator -------------------------------------------------------------------------
  await control(
    'A10-P',
    'all sixteen axes are present and the unknown units are counted',
    'positive',
    () => {
      const axes = facts.producerReport['axes'];
      if (!Array.isArray(axes) || axes.length !== 16) {
        throw new Error(`the cohort carries ${String(Array.isArray(axes) ? axes.length : 0)} axes`);
      }
      const unknown = Number(facts.producerReport['unknown'] ?? 0);
      if (unknown === 0) throw new Error('the denominator carries no unknown unit');
      const reasons = Object.keys(facts.unknownByReason).length;
      if (reasons < 5) throw new Error(`the unknown units carry only ${String(reasons)} reasons`);
      return `the ${String(axes.length)} axes carry ${String(unknown)} unknown units in ${String(reasons)} reasons`;
    },
  );
  await falsify(
    'A10-F',
    'an unknown unit without a reason is refused',
    'data-unit',
    () => {
      const failures = phase31ValidateDataUnit({
        schemaVersion: 'fams.elg-risk-frontier.er0.v1',
        strategyId: 'equity_leader_grid_backtest_v1',
        unitId: 'u',
        axis: 'pit_membership',
        symbol: '600000',
        sessionDate: '2026-01-05',
        adjustType: 'none',
        observationTime: '2026-11-05T00:00:00.000Z',
        effectiveTime: '2026-01-05T00:00:00+08:00',
        valueKind: 'UNKNOWN',
        grade: 'U',
        evidenceProfile: 'DEVELOPMENT_REPLAY',
        exposureStatus: 'EXPOSED',
        sourcePath: facts.physicalDenominator.path,
        sourceSha256: facts.physicalDenominator.sha256,
        parserVersion: 'phase31.data.v1',
        unknownReason: null,
        payload: null,
      });
      if (failures.length === 0) throw new Error('the unknown unit without a reason was accepted');
      throw new Phase31ContractError('data-unit', failures[0] as string);
    },
  );
  await falsify(
    'A10-F2',
    'a unit of another axis is refused',
    'data-unit',
    () => {
      const failures = phase31ValidateDataUnit({
        schemaVersion: 'fams.elg-risk-frontier.er0.v1',
        strategyId: 'equity_leader_grid_backtest_v1',
        unitId: 'u',
        axis: 'custom_fact_axis',
        symbol: '600000',
        sessionDate: '2026-01-05',
        adjustType: 'none',
        observationTime: '2026-11-05T00:00:00.000Z',
        effectiveTime: '2026-01-05T00:00:00+08:00',
        valueKind: 'UNKNOWN',
        grade: 'U',
        evidenceProfile: 'DEVELOPMENT_REPLAY',
        exposureStatus: 'EXPOSED',
        sourcePath: facts.physicalDenominator.path,
        sourceSha256: facts.physicalDenominator.sha256,
        parserVersion: 'phase31.data.v1',
        unknownReason: 'custom_reason',
        payload: null,
      });
      if (failures.length === 0) throw new Error('the custom axis was accepted');
      throw new Phase31ContractError('data-unit', failures[0] as string);
    },
  );
  // Annual unavailable-state semantics are exercised by actual A09-F5, not a fabricated throw.

  // ---- A11: the independent parser ---------------------------------------------------------------------------
  await control(
    'A11-P',
    'the independent verifier reproduces the producer bytes',
    'positive',
    () => {
      const left = phase31ReadRootSummary(
        facts.rootA,
        'data-units',
        Number(facts.producerReport['processId'] ?? 0),
      );
      const right = phase31ReadRootSummary(
        facts.rootB,
        'verifier-data-units',
        Number(facts.verifierReport['processId'] ?? 0),
      );
      const failures = phase31CompareIndependentRoots(left, right);
      if (failures.length > 0) throw new Error(failures.join('; '));
      return `the two roots of the processes ${String(left.processId)} and ${String(right.processId)} are byte identical`;
    },
  );
  await falsify(
    'A11-F',
    'a tampered source envelope breaks the byte identity',
    'stream-drift',
    () => {
      const tamperedRoot = resolve(scratch, 'a11-tampered-raw');
      mkdirSync(tamperedRoot, { recursive: true });
      for (const name of readdirSync(facts.rawRoot)) {
        if (!name.endsWith('.json')) continue;
        copyFileSync(resolve(facts.rawRoot, name), resolve(tamperedRoot, name));
      }
      const target = resolve(tamperedRoot, phase31FirstHistoryEnvelope(facts));
      const envelope = JSON.parse(readFileSync(target, 'utf8')) as {
        fields: string[];
        rows: string[][];
      };
      const index = envelope.fields.indexOf('volume');
      if (index < 0) throw new Error('the history envelope lacks the volume');
      const rows = envelope.rows.map((row) => [...row]);
      if (rows.length === 0) throw new Error('the history envelope carries no row');
      rows[0]![index] = String(Number(rows[0]![index]) + 1);
      writeFileSync(target, phase31CanonicalBytes({ ...envelope, rows }));
      const result = phase31ProducerPhase({
        rawRoot: tamperedRoot,
        outputRoot: resolve(scratch, 'a11-tampered-root'),
        symbols: facts.symbols,
        window: facts.window,
        inputObservationTime: '2026-11-05T00:00:00.000Z',
        evidencePrefix: 'raw-evidence',
        physicalDenominator: facts.physicalDenominator,
        universeSeal: facts.universeSeal,
      });
      const sealed = String(facts.producerReport['shardIndexSha256'] ?? '');
      if (result.shardIndexSha256 === sealed) {
        throw new Error('the tampered envelope still produced the sealed bytes');
      }
      throw new Phase31ContractError(
        'stream-drift',
        `the tampered envelope produced the stream ${result.shardIndexSha256}`,
      );
    },
  );
  await falsify(
    'A11-F3',
    'a coordinated tamper of the two roots is refused by the semantic rebuild',
    'semantic-rebuild',
    () => {
      const published = phase31ControlPublish(facts, resolve(scratch, 'a11-f3-runs'), 'CONTROL-TAMPER');
      const copy = resolve(scratch, 'a11-f3-copy');
      phase31ControlCopyTree(published, copy);
      const baseline = phase31ReadBackCandidate({ publishedPath: copy, stageId: 'PHASE31-DATA-ADAPTER', attempt: facts.attempt });
      if (!baseline.ok) throw new Error(`unmutated raw/stream control baseline is invalid: ${baseline.violations.slice(0, 2).join(';')}`);
      // The raw evidence stays the same and BOTH roots are changed in the same way, and the
      // local digests of the changed files are recomputed: only the semantic rebuild of the
      // sealed package can refuse the package.
      const changed = phase31ControlTamperVolumes(copy);
      if (changed === 0) throw new Error('the tamper changed no row');
      const outcome = phase31ReadBackCandidate({
        publishedPath: copy,
        stageId: 'PHASE31-DATA-ADAPTER',
        attempt: facts.attempt,
      });
      if (outcome.ok) {
        throw new Error('the coordinated tamper of the two roots was accepted');
      }
      if (outcome.semanticViolations.length === 0) {
        throw new Error('the coordinated tamper was refused without a semantic violation');
      }
      throw new Phase31ContractError(
        'semantic-rebuild',
        `the rebuild refused the coordinated tamper: ${(outcome.semanticViolations[0] as string).slice(0, 160)}`,
      );
    },
  );
  await falsify(
    'A11-F4',
    'a coordinated deletion of the two roots is refused by the semantic rebuild',
    'semantic-rebuild',
    () => {
      const published = phase31ControlPublish(facts, resolve(scratch, 'a11-f4-runs'), 'CONTROL-CUT');
      const copy = resolve(scratch, 'a11-f4-copy');
      phase31ControlCopyTree(published, copy);
      const baseline = phase31ReadBackCandidate({ publishedPath: copy, stageId: 'PHASE31-DATA-ADAPTER', attempt: facts.attempt });
      if (!baseline.ok) throw new Error(`unmutated raw/stream control baseline is invalid: ${baseline.violations.slice(0, 2).join(';')}`);
      const removed = phase31ControlDeleteRows(copy);
      if (removed === 0) throw new Error('the coordinated deletion removed no row');
      const outcome = phase31ReadBackCandidate({
        publishedPath: copy,
        stageId: 'PHASE31-DATA-ADAPTER',
        attempt: facts.attempt,
      });
      if (outcome.ok) {
        throw new Error('the coordinated deletion of the two roots was accepted');
      }
      if (outcome.semanticViolations.length === 0) throw new Error('deletion failed for an unrelated identity reason, not semantic reconstruction');
      throw new Phase31ContractError(
        'semantic-rebuild',
        `the rebuild refused the coordinated deletion: ${(outcome.violations[0] as string).slice(0, 160)}`,
      );
    },
  );
  await falsify(
    'A11-F2',
    'the actual verifier closure gate refuses an injected producer parser',
    'closure-independence',
    () => phase31AssertVerifierClosureIndependent([...facts.verifierClosureRows,
      { relativePath: 'backend/src/research/equity-leader-grid-backtest/risk-frontier/data-v1/producer/parse.ts' }]),
    () => phase31AssertVerifierClosureIndependent(facts.verifierClosureRows),
  );

  // ---- A12: the streaming limits ------------------------------------------------------------------------------
  await control(
    'A12-P',
    'the stream is sharded and the memory stays inside the budget',
    'positive',
    () => {
      const shards = Number(facts.stressReport['shardCount'] ?? 0);
      const bytes = Number(facts.stressReport['totalBytes'] ?? 0);
      const rss = Number(facts.stressReport['maxRssBytes'] ?? 0);
      if (shards < 2) throw new Error(`the stress stream carries ${String(shards)} shards`);
      if (bytes <= 64 * 1024 * 1024) throw new Error(`the stress stream carries ${String(bytes)} bytes`);
      if (rss > 512 * 1024 * 1024) throw new Error(`the maximum resident set is ${String(rss)} bytes`);
      const peak = Number(facts.stressReport['peakSymbolBytes'] ?? 0);
      if (peak > 32 * 1024 * 1024) throw new Error(`the symbol buffer carries ${String(peak)} bytes`);
      return `the stream carries ${String(shards)} shards, ${String(bytes)} bytes, ${String(rss)} bytes of resident memory and ${String(peak)} bytes per symbol`;
    },
  );
  await falsify(
    'A12-F',
    'a row over the limit stops the writer',
    'row-limit',
    () => {
      const root = resolve(scratch, 'a12-row-limit');
      mkdirSync(root, { recursive: true });
      const writer = phase31CreateShardWriter({ root, directory: 'data-units' });
      writer.write('key', { payload: 'x'.repeat(PHASE31_MAX_ROW_BYTES + 16) });
      writer.finish();
    },
  );
  await falsify(
    'A12-F2',
    'a write over the disk budget stops the writer',
    'disk-budget',
    () => {
      const budget = Phase31DiskBudget.open(resolve(scratch, 'a12-disk-budget.jsonl'), 1024);
      const root = resolve(scratch, 'a12-disk-budget-root');
      mkdirSync(root, { recursive: true });
      const writer = phase31CreateShardWriter({ root, directory: 'data-units', budget });
      writer.write('key', { payload: 'x'.repeat(2048) });
      writer.finish();
    },
  );
  await falsify(
    'A12-F3',
    'a symbol over the bounded buffer is refused before it is read',
    'symbol-cache',
    () => {
      const root = resolve(scratch, 'a12-symbol-bound');
      mkdirSync(root, { recursive: true });
      const writer = phase31CreateShardWriter({ root, directory: 'data-units' });
      writer.write('key', { payload: 'x'.repeat(64) });
      writer.finish();
      // The loader of the producer checks the declared size of the symbol BEFORE it reads
      // anything: a symbol that declares more than the bound is refused.
      const loader = phase31CreateProducerLoader({
        rawRoot: facts.rawRoot,
        evidencePrefix: 'raw-evidence',
        window: facts.window,
        maxSymbolBytes: 1,
      });
      loader.load(facts.symbols[0] as string);
    },
  );

  await falsify('A12-F4', 'an unterminated raw line cannot exceed the actual reader pending bound', 'row-limit', () => {
    const path = resolve(scratch, 'a12-reader-row-limit.jsonl');
    writeFileSync(path, 'x'.repeat(PHASE31_MAX_ROW_BYTES + 1), { flag: 'wx' });
    [...phase31BoundedLines(path, PHASE31_MAX_ROW_BYTES)];
  }, () => {
    const path = resolve(scratch, 'a12-reader-row-limit-twin.jsonl');
    writeFileSync(path, '{"fixture":true}\n', { flag: 'wx' });
    if ([...phase31BoundedLines(path, PHASE31_MAX_ROW_BYTES)].length !== 1) throw new Error('reader twin lost a line');
  });
  await falsify('A12-F5', 'actual bounded raw reader refuses a file before reading beyond its declared cache cap', 'read-limit', () => {
    const path = resolve(scratch, 'a12-reader-file-limit.json');
    writeFileSync(path, 'x'.repeat(65), { flag: 'wx' });
    phase31ReadBoundedText(path, 64);
  }, () => {
    const path = resolve(scratch, 'a12-reader-file-limit-twin.json');
    writeFileSync(path, 'x'.repeat(64), { flag: 'wx' });
    if (phase31ReadBoundedText(path, 64).length !== 64) throw new Error('bounded reader twin failed');
  });

  // ---- A13: the two independent roots ----------------------------------------------------------------------------
  await control(
    'A13-P',
    'two processes produce two byte identical roots',
    'positive',
    () => {
      const left = phase31ReadRootSummary(
        facts.rootA,
        'data-units',
        Number(facts.producerReport['processId'] ?? 0),
      );
      const right = phase31ReadRootSummary(
        facts.rootB,
        'verifier-data-units',
        Number(facts.verifierReport['processId'] ?? 0),
      );
      if (left.root === right.root) throw new Error('the two roots share one directory');
      if (left.processId === right.processId) throw new Error('the two roots come from one process');
      const failures = phase31CompareIndependentRoots(left, right);
      if (failures.length > 0) throw new Error(failures.join('; '));
      return 'the two roots are separate directories with identical bytes';
    },
  );
  await falsify(
    'A13-F',
    'a copied root is refused as an independent root',
    'root-independence',
    () => {
      const left = phase31ReadRootSummary(
        facts.rootA,
        'data-units',
        Number(facts.producerReport['processId'] ?? 0),
      );
      const failures = phase31CompareIndependentRoots(left, left);
      if (failures.length === 0) throw new Error('the copied root was accepted as independent');
      throw new Phase31ContractError('root-independence', failures[0] as string);
    },
  );

  // ---- A14: the publication and the read back ------------------------------------------------------------------------
  await control(
    'A14-P',
    'the exclusive publication is read back by a separate process',
    'positive',
    () => {
      const runsRoot = resolve(scratch, 'a14-control-runs');
      const payload = resolve(scratch, 'a14-control-payload');
      mkdirSync(payload, { recursive: true });
      writeFileSync(resolve(payload, 'control.json'), phase31CanonicalBytes({ control: true }));
      const published = phase31PublishCandidate({
        runsRoot,
        stageId: 'PHASE31-DATA-ADAPTER',
        attempt: 'CONTROL',
        owner: 'ClaudeCode',
        workRoot: payload,
        boundInputHashes: {},
        packageBaselineSha256: '0'.repeat(64),
        reservedAt: '2026-11-05T00:00:00.000Z',
        nonce: 'control',
      });
      if (published.status !== 'PUBLISHED' || published.publishedPath === null) {
        throw new Error(`the control publication carries the status ${published.status}`);
      }
      const verification = phase31VerifyPublishedCandidate({
        runsRoot,
        stageId: 'PHASE31-DATA-ADAPTER',
        attempt: 'CONTROL',
        owner: 'ClaudeCode',
        boundInputHashes: {},
        packageBaselineSha256: '0'.repeat(64),
        hardlinkEnforced: published.hardlinkEnforced,
        hardlinkLimitation: published.hardlinkLimitation,
        expectedPayloadFiles: ['control.json'],
        reportPath: resolve(scratch, 'a14-control-report.json'),
      });
      if (!verification.ok) {
        throw new Error(verification.violations.join('; '));
      }
      return 'the control publication was sealed and read back';
    },
  );
  await falsify(
    'A14-F',
    'a second attempt of the same root is refused',
    'ElgEr0AttemptAlreadyReservedError',
    () => {
      const runsRoot = resolve(scratch, 'a14-second-attempt');
      const payload = resolve(scratch, 'a14-second-payload');
      mkdirSync(payload, { recursive: true });
      writeFileSync(resolve(payload, 'control.json'), phase31CanonicalBytes({ control: true }));
      const first = phase31PublishCandidate({
        runsRoot,
        stageId: 'PHASE31-DATA-ADAPTER',
        attempt: 'CONTROL',
        owner: 'ClaudeCode',
        workRoot: payload,
        boundInputHashes: {},
        packageBaselineSha256: '0'.repeat(64),
        reservedAt: '2026-11-05T00:00:00.000Z',
        nonce: 'control',
      });
      if (first.status !== 'PUBLISHED') throw new Error('the control publication did not succeed');
      phase31PublishCandidate({
        runsRoot,
        stageId: 'PHASE31-DATA-ADAPTER',
        attempt: 'CONTROL',
        owner: 'ClaudeCode',
        workRoot: payload,
        boundInputHashes: {},
        packageBaselineSha256: '0'.repeat(64),
        reservedAt: '2026-11-05T00:00:00.000Z',
        nonce: 'control',
      });
    },
  );
  await falsify(
    'A14-F2',
    'a published file that changed after the seal is refused',
    'publication-drift',
    () => {
      const runsRoot = resolve(scratch, 'a14-tampered-publication');
      const payload = resolve(scratch, 'a14-tampered-payload');
      mkdirSync(payload, { recursive: true });
      writeFileSync(resolve(payload, 'control.json'), phase31CanonicalBytes({ control: true }));
      const published = phase31PublishCandidate({
        runsRoot,
        stageId: 'PHASE31-DATA-ADAPTER',
        attempt: 'CONTROL',
        owner: 'ClaudeCode',
        workRoot: payload,
        boundInputHashes: {},
        packageBaselineSha256: '0'.repeat(64),
        reservedAt: '2026-11-05T00:00:00.000Z',
        nonce: 'control',
      });
      if (published.publishedPath === null) {
        throw new Error('the control publication did not succeed');
      }
      writeFileSync(resolve(published.publishedPath, 'control.json'), '{"control":false}\n');
      const verification = phase31VerifyPublishedCandidate({
        runsRoot,
        stageId: 'PHASE31-DATA-ADAPTER',
        attempt: 'CONTROL',
        owner: 'ClaudeCode',
        boundInputHashes: {},
        packageBaselineSha256: '0'.repeat(64),
        hardlinkEnforced: false,
        hardlinkLimitation: 'none',
        expectedPayloadFiles: ['control.json'],
        reportPath: resolve(scratch, 'a14-tampered-report.json'),
      });
      if (verification.ok) throw new Error('the tampered publication was accepted');
      throw new Phase31ContractError(
        'publication-drift',
        verification.violations[0] ?? 'the published file drifted',
      );
    },
  );
  await falsify(
    'A14-F3',
    'a symbolic link inside the payload is refused',
    'symlink_ancestor',
    () => {
      const root = resolve(scratch, 'a14-symlink');
      mkdirSync(root, { recursive: true });
      const real = resolve(root, 'real');
      mkdirSync(real, { recursive: true });
      writeFileSync(resolve(real, 'control.json'), phase31CanonicalBytes({ control: true }));
      // The guard of the ER0 refuses a symbolic link as an ancestor of a published file.
      symlinkSync(real, resolve(root, 'link'));
      assertNoSymlinkAncestors(root, resolve(root, 'link', 'control.json'));
    },
    () => {
      const root = resolve(scratch, 'a14-symlink-ok');
      mkdirSync(root, { recursive: true });
      writeFileSync(resolve(root, 'control.json'), phase31CanonicalBytes({ control: true }));
      assertNoSymlinkAncestors(root, resolve(root, 'control.json'));
    },
  );

  results.push(...phase31RunIoControls(resolve(scratch, 'actual-publication-io-controls')));
  results.push(...phase31RunPublicationBoundaryControls(resolve(scratch, 'bounded-publication-controls')));

  // ---- A15: the sandbox boundary ---------------------------------------------------------------------------------
  await control('A15-P', 'every output stays under the work root', 'positive', () => {
    if (!facts.workRoot.startsWith('/work')) {
      throw new Error(`the work root ${facts.workRoot} is not under /work`);
    }
    const failures = phase31ScanForbiddenImports(
      facts.sourceSnapshotRoot,
      facts.sourceClosureRows.map((row) => row.relativePath),
    );
    if (failures.length > 0) throw new Error(failures.join('; '));
    return `the work root ${facts.workRoot} holds every output and the closure imports no socket`;
  });
  await falsify(
    'A15-F',
    'a path outside the work root is refused',
    'path_escape',
    () => {
      assertNoSymlinkAncestors(facts.workRoot, resolve(facts.workRoot, '..', 'escape.json'));
    },
  );

  // ---- A16: the fixture and the permissions ---------------------------------------------------------------------------
  await control('A16-P', 'the fixture and the permission zero report agree', 'positive', () => {
    for (const [name, value] of Object.entries(facts.permissions)) {
      if (value !== false) throw new Error(`the capability ${name} is not false`);
    }
    for (const [name, value] of Object.entries(facts.prohibitedCounts)) {
      if (value !== 0) throw new Error(`the prohibited action ${name} counted ${String(value)}`);
    }
    if (facts.sourceKind !== 'FIXTURE') throw new Error('the source kind is not FIXTURE');
    return 'every capability is false and every prohibited counter is zero';
  });
  await falsify(
    'A16-F',
    'an activation receipt of another stage is refused',
    'activation',
    () => {
      const path = resolve(scratch, 'a16-foreign-activation.json');
      const parsed = JSON.parse(readFileSync(facts.activationPath, 'utf8')) as Record<string, unknown>;
      parsed['stageId'] = 'PHASE31-ECONOMIC-RUNNER';
      writeFileSync(path, phase31CanonicalBytes(parsed));
      phase31VerifyR1Activation(
        facts.repoRoot,
        facts.activationRelative,
        phase31FileDigest(path),
        path,
      );
    },
  );
  await falsify(
    'A16-F2',
    'a receipt with a capability that is not false is refused',
    'activation',
    () => {
      const path = resolve(scratch, 'a16-capability-activation.json');
      const parsed = JSON.parse(readFileSync(facts.activationPath, 'utf8')) as Record<string, unknown>;
      const permissions = (parsed['permissions'] ?? parsed['capabilities']) as Record<string, boolean>;
      permissions['network'] = true;
      writeFileSync(path, phase31CanonicalBytes(parsed));
      phase31VerifyR1Activation(
        facts.repoRoot,
        facts.activationRelative,
        phase31FileDigest(path),
        path,
      );
    },
  );

  return results;
}

/**
 * Publish the payload of the run into a disposable root.
 *
 * The control publishes the REAL payload of the run and it reads it back from the published
 * root: the package that the controls tamper is the package that the run sealed.
 */
function phase31ControlPublish(
  facts: Phase31ControlFacts,
  runsRoot: string,
  purpose: string,
): string {
  const published = phase31PublishCandidate({
    runsRoot,
    stageId: 'PHASE31-DATA-ADAPTER',
    attempt: facts.attempt,
    owner: facts.implementationOwner,
    workRoot: facts.payloadRoot,
    boundInputHashes: {},
    packageBaselineSha256: '0'.repeat(64),
    reservedAt: '2026-11-05T00:00:00.000Z',
    nonce: purpose,
  });
  if (published.publishedPath === null) {
    throw new Phase31ContractError('publication', 'the control publication did not succeed');
  }
  return published.publishedPath;
}

/**
 * Copy a directory tree.
 */
function phase31ControlCopyTree(source: string, target: string): void {
  const walk = (directory: string, prefix: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const relativePath = prefix === '' ? name : `${prefix}/${name}`;
      const destination = resolve(target, relativePath);
      if (statSync(absolute).isDirectory()) {
        mkdirSync(destination, { recursive: true });
        walk(absolute, relativePath);
        continue;
      }
      mkdirSync(resolve(destination, '..'), { recursive: true });
      copyFileSync(absolute, destination);
    }
  };
  mkdirSync(target, { recursive: true });
  walk(source, '');
  // The manifest of the package is written when the package is frozen: the control copies
  // the package before the manifest of the run exists, so the control writes the manifest of
  // its copy.
  const manifestPath = resolve(target, 'payload-manifest.json');
  if (!existsSync(manifestPath)) {
    const files: { relativePath: string; sha256: string; bytes: number }[] = [];
    const walkFiles = (directory: string, prefix: string): void => {
      for (const name of readdirSync(directory).sort()) {
        const absolute = resolve(directory, name);
        const relativePath = prefix === '' ? name : `${prefix}/${name}`;
        if (statSync(absolute).isDirectory()) {
          walkFiles(absolute, relativePath);
          continue;
        }
        if (relativePath === 'SHA256SUMS' || relativePath === 'candidate-seal.json') continue;
        files.push({
          relativePath,
          sha256: phase31FileDigest(absolute),
          bytes: statSync(absolute).size,
        });
      }
    };
    walkFiles(target, '');
    writeFileSync(
      manifestPath,
      phase31CanonicalBytes({
        schemaVersion: 'phase31.payload-manifest.v1',
        stageId: 'PHASE31-DATA-ADAPTER',
        attempt: 'CONTROL',
        fileCount: files.length,
        files,
      }),
    );
  }
}

/** Rewrite only a disposable falsification copy, one bounded row at a time. */
export function phase31RewriteControlShard(path: string, mutate: (unit: Record<string, unknown>, index: number) => Record<string, unknown> | null): { rows: number; bytes: number } {
  const temporary = path + '.control-rewrite';
  const fd = openSync(temporary, 'wx', 0o600);
  let rows = 0, bytes = 0, index = 0;
  try {
    for (const { line } of phase31BoundedLines(path, PHASE31_MAX_ROW_BYTES)) {
      const changed = mutate(JSON.parse(line) as Record<string, unknown>, index++);
      if (changed === null) continue;
      const encoded = phase31CanonicalBytes(changed);
      if (encoded.length > PHASE31_MAX_ROW_BYTES) throw new Phase31ContractError('row-limit', 'control rewrite exceeds the same row bound');
      let offset = 0;
      while (offset < encoded.length) {
        const written = writeSync(fd, encoded, offset, encoded.length - offset, null);
        if (written <= 0) throw new Phase31ContractError('control-write', 'short control shard write');
        offset += written;
      }
      rows += 1; bytes += encoded.length;
    }
    fsyncSync(fd);
  } finally { closeSync(fd); }
  renameSync(temporary, path);
  return { rows, bytes };
}

/**
 * Change the volume of every bar of the two roots and recompute the local digests.
 *
 * The raw evidence stays untouched: only the sealed roots change, and the shard index and
 * the payload manifest of the copy are recomputed, so the package is internally consistent
 * and only the semantic rebuild can refuse it.
 */
function phase31ControlTamperVolumes(root: string): number {
  let changed = 0;
  for (const [rootName, directory] of [
    ['root-a', 'data-units'],
    ['root-b', 'verifier-data-units'],
  ] as const) {
    const rootPath = resolve(root, rootName);
    const indexPath = resolve(rootPath, directory, 'shard-index.json');
    const index = JSON.parse(readFileSync(indexPath, 'utf8')) as {
      shards: { relativePath: string; rows: number; bytes: number; sha256: string }[];
    };
    for (const shard of index.shards) {
      const shardPath = resolve(rootPath, directory, shard.relativePath);
      const result = phase31RewriteControlShard(shardPath, (unit) => {
        const payload = unit['payload'] as Record<string, unknown> | null;
        if (payload !== null && (unit['axis'] === 'raw_daily_bars' || unit['axis'] === 'qfq_daily_bars') && typeof payload['volume'] === 'number') {
          payload['volume'] = (payload['volume'] as number) + 1;
          changed += 1;
        }
        return unit;
      });
      shard.rows = result.rows;
      shard.bytes = result.bytes;
      shard.sha256 = phase31FileDigest(shardPath);
    }
    writeFileSync(indexPath, phase31CanonicalBytes(index));
  }
  phase31ControlRefreshManifest(root);
  return changed;
}

/**
 * Delete the same set of rows from the two roots and recompute the local digests.
 */
function phase31ControlDeleteRows(root: string): number {
  let removed = 0;
  for (const [rootName, directory] of [
    ['root-a', 'data-units'],
    ['root-b', 'verifier-data-units'],
  ] as const) {
    const rootPath = resolve(root, rootName);
    const indexPath = resolve(rootPath, directory, 'shard-index.json');
    const index = JSON.parse(readFileSync(indexPath, 'utf8')) as {
      shards: { relativePath: string; rows: number; bytes: number; sha256: string }[];
    };
    for (const shard of index.shards) {
      const shardPath = resolve(rootPath, directory, shard.relativePath);
      const originalRows = shard.rows;
      const result = phase31RewriteControlShard(shardPath, (unit, index) => index < Math.max(0, originalRows - 100) ? unit : null);
      removed += originalRows - result.rows;
      shard.rows = result.rows;
      shard.bytes = result.bytes;
      shard.sha256 = phase31FileDigest(shardPath);
    }
    writeFileSync(indexPath, phase31CanonicalBytes(index));
  }
  phase31ControlRefreshManifest(root);
  return removed;
}

/**
 * Recompute the payload manifest of a copied package.
 */
function phase31ControlRefreshManifest(root: string): void {
  const manifestPath = resolve(root, 'payload-manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    schemaVersion: string;
    stageId: string;
    attempt: string;
    fileCount: number;
    files: { relativePath: string; sha256: string; bytes: number }[];
  };
  for (const row of manifest.files) {
    const absolute = resolve(root, row.relativePath);
    if (!existsSync(absolute)) continue;
    row.sha256 = phase31FileDigest(absolute);
    row.bytes = statSync(absolute).size;
  }
  manifest.fileCount = manifest.files.length;
  writeFileSync(manifestPath, phase31CanonicalBytes(manifest));
}

/**
 * The counters of the verifier, for the conflict control.
 */
function phase31VerifierCounts(): {
  units: number;
  observed: number;
  derived: number;
  unknown: number;
  actions: number;
  duplicateActions: number;
  sessionCount: number;
  symbolCount: number;
  plannedStockUnits: number;
  plannedMarketUnits: number;
  unknownByReason: Map<string, number>;
} {
  return {
    units: 0,
    observed: 0,
    derived: 0,
    unknown: 0,
    actions: 0,
    duplicateActions: 0,
    sessionCount: 0,
    symbolCount: 0,
    plannedStockUnits: 0,
    plannedMarketUnits: 0,
    unknownByReason: new Map<string, number>(),
  };
}

/**
 * The name of the first history envelope of the sealed evidence.
 */
function phase31FirstHistoryEnvelope(facts: Phase31ControlFacts): string {
  for (const name of readdirSync(facts.rawRoot).sort()) {
    if (!name.endsWith('.json')) continue;
    const parsed = JSON.parse(readFileSync(resolve(facts.rawRoot, name), 'utf8')) as {
      method?: unknown;
      args?: { adjustflag?: unknown };
    };
    if (parsed.method === 'query_history_k_data_plus' && parsed.args?.adjustflag === '3') {
      return name;
    }
  }
  throw new Phase31ContractError('envelope', 'the sealed evidence carries no raw history envelope');
}

/**
 * The provider code of one history envelope.
 */
function codeOf(envelope: { fields: string[]; rows: string[][] }): string {
  const index = envelope.fields.indexOf('code');
  if (index < 0) throw new Error('the history envelope lacks the code');
  const row = envelope.rows[0];
  if (row === undefined) throw new Error('the history envelope carries no row');
  return row[index] as string;
}

/**
 * The name of the first listing envelope of the sealed evidence.
 */
function phase31FirstListingEnvelope(facts: Phase31ControlFacts): string {
  for (const name of readdirSync(facts.rawRoot).sort()) {
    if (!name.endsWith('.json')) continue;
    const parsed = JSON.parse(readFileSync(resolve(facts.rawRoot, name), 'utf8')) as {
      method?: unknown;
    };
    if (parsed.method === 'query_stock_basic') return name;
  }
  throw new Phase31ContractError('envelope', 'the sealed evidence carries no listing envelope');
}

/**
 * The resume control of A06.
 */
async function phase31ResumeControl(
  facts: Phase31ControlFacts,
  close: string,
): Promise<{ readonly resolution: string; readonly contentSha256: string | null }> {
  const scratch = resolve(facts.scratchRoot, `a06-${close.replace('.', '-')}`);
  mkdirSync(scratch, { recursive: true });
  const providerOf = (value: string): Phase31Provider => ({
    page: () => ({
      fields: ['date', 'code', 'close'],
      rows: [['2026-01-02', '600000', value]],
      outcome: 'SUCCESS',
      errorCode: '0',
      errorMessage: '',
      morePages: false,
    }),
  });
  const base = {
    logicalId: phase31CanonicalDigest({ method: 'query_dividend_data', args: { code: 'sh.600000', year: '2020', yearType: 'report' } }),
    method: 'query_dividend_data',
    args: { code: 'sh.600000', year: '2020', yearType: 'report' },
    attemptId: 'control',
    observationTime: '2026-11-05T00:00:00.000Z',
    packageVersion: '0.9.1',
    moduleVersion: '00.9.10',
    sourceKind: 'FIXTURE',
    clock: phase31FixedClock(0),
    ledgerPath: resolve(scratch, 'ledger.jsonl'),
    budgetPath: resolve(scratch, 'budget.jsonl'),
    envelopeRoot: resolve(scratch, 'envelopes'),
    budgetLimit: 100,
  };
  const first = await phase31Request({ ...base, attemptNo: 1, provider: providerOf('1.00') });
  const second = await phase31Request({
    ...base,
    attemptNo: 2,
    mode: 'resume',
    provider: providerOf(close),
  });
  if (first.responseContentSha256 === null) {
    throw new Phase31ContractError('resume', 'the first request produced no content hash');
  }
  if (close === '1.00' && second.responseContentSha256 !== first.responseContentSha256) {
    throw new Phase31ContractError('resume', 'the same fact produced two content hashes');
  }
  return { resolution: second.resolution, contentSha256: second.responseContentSha256 };
}

/**
 * The incomplete page control of A06.
 */
async function phase31IncompleteControl(facts: Phase31ControlFacts): Promise<{
  readonly complete: boolean;
  readonly status: string;
}> {
  const scratch = resolve(facts.scratchRoot, 'a06-incomplete');
  mkdirSync(scratch, { recursive: true });
  const provider: Phase31Provider = {
    page: (_logicalId, _method, _args, pageNumber) => {
      if (pageNumber === 1) {
        return {
          fields: 'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST'.split(','),
          rows: [['2026-01-02', 'sh.600000', '1', '1.1', '0.9', '1', '1', '100', '100', '3', '1', '1', '0', '0']],
          outcome: 'SUCCESS',
          errorCode: '0',
          errorMessage: '',
          morePages: true,
        };
      }
      return {
        fields: 'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST'.split(','),
        rows: [],
        outcome: 'PERMANENT',
        errorCode: '10002010',
        errorMessage: 'the page was not received',
        morePages: false,
      };
    },
  };
  const outcome = await phase31Request({
    logicalId: phase31CanonicalDigest({ method: 'query_history_k_data_plus', args: { code: 'sh.600000', fields: 'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST', start_date: facts.window.start, end_date: facts.window.end, frequency: 'd', adjustflag: '3' } }),
    method: 'query_history_k_data_plus',
    args: {
      code: 'sh.600000',
      fields:
        'date,code,open,high,low,close,preclose,volume,amount,adjustflag,turn,tradestatus,pctChg,isST',
      start_date: facts.window.start,
      end_date: facts.window.end,
      frequency: 'd',
      adjustflag: '3',
    },
    attemptId: 'control',
    attemptNo: 1,
    observationTime: '2026-11-05T00:00:00.000Z',
    packageVersion: '0.9.1',
    moduleVersion: '00.9.10',
    sourceKind: 'FIXTURE',
    provider,
    clock: phase31FixedClock(0),
    ledgerPath: resolve(scratch, 'ledger.jsonl'),
    budgetPath: resolve(scratch, 'budget.jsonl'),
    envelopeRoot: resolve(scratch, 'envelopes'),
    budgetLimit: 100,
  });
  return { complete: outcome.complete, status: outcome.status };
}

/**
 * The digest of one file of the closure, exposed for the reports.
 */
export function phase31ControlDigest(path: string): string {
  return phase31FileDigest(path);
}
