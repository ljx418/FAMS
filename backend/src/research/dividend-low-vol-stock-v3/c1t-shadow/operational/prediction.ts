/**
 * DLV3 C1-T operational shadow — the prediction ledger (the ex-ante side).
 *
 * A prediction is written ONCE, BEFORE the outcome can be known, and it is never
 * overwritten. Four rules make it a prediction and not a reconstruction:
 *
 *   1. the receipt time comes from the TRUSTED CLOCK of the runner. The caller cannot
 *      provide a time; the CLI has no `--now` argument at all;
 *   2. the receipt must be strictly before the earliest moment an outcome could be known:
 *      09:15 Shanghai of the effective session (or earlier, if the exchange discovers
 *      prices earlier). A late write is REFUSED, never published;
 *   3. the receipt and the COMPLETE input exact-set commit in ONE transaction. A receipt
 *      without its inputs, or an input that was persisted after the receipt, is refused;
 *   4. every consumed fact satisfies `availableAt <= retrievedAt <= predictionRecordedAt`.
 *      `effectiveAt` keeps the REAL economic effective date and may be LATER than the
 *      receipt: a fact that becomes effective later may only influence a realization after
 *      that moment.
 *
 * There is no placeholder receipt and no envelope that is added after the fact.
 *
 * THE PLAN IS NOT CALLER-SUPPLIED. The caller supplies the BUILDER INPUT; the plan is built
 * by the ACCEPTED `C1TPlanBuilder` and bounds-verified here. A caller cannot publish an
 * arbitrary target, an arbitrary cap or an arbitrary symbol.
 *
 * THE EXACT-SET IS BYTE-EXACT. An envelope id that already exists must carry the SAME
 * bytes; a difference fails the WHOLE transaction. There is no `INSERT OR IGNORE` here.
 */

import {
  C1TShadowError, type VerifiedStart,
} from './contracts.js';
import { canonicalJson, economicHash, sha256 } from './identity.js';
import { assertExactField, assertVerifiedStart } from './startup.js';
import { buildC1TReviewPlan, assertC1TPlanBounds } from '../plan.js';
import type { C1TPlan, C1TPlanInput } from '../contracts.js';
import type { OperationalShadowStore } from './store.js';

/** The trusted clock of the runner. The caller of the CLI never provides it. */
export interface ShadowClock {
  now(): Date;
}

/** One immutable fact envelope. */
export interface FactEnvelopeRecord {
  readonly envelopeId: string;
  readonly domain: string;
  readonly identity: string;
  readonly factDate: string;
  readonly contentHash: string;
  readonly provider: string;
  readonly request: Record<string, unknown>;
  readonly retrievedAt: string;
  readonly availableAt: string;
  readonly effectiveAt: string;
  readonly rawBytesSha256: string;
  readonly envelope: Record<string, unknown>;
}

/** The prediction receipt. */
export interface PredictionReceipt {
  readonly predictionId: string;
  readonly strategyVersion: string;
  readonly decisionDate: string;
  readonly effectiveDate: string;
  readonly inputHash: string;
  readonly predictionRecordedAt: string;
  readonly earliestOutcomeAvailableAt: string;
  readonly planHash: string;
  readonly envelopeIds: readonly string[];
  readonly plan: Record<string, unknown>;
}

/** The lease scope of the shadow. */
export const C1T_SHADOW_LEASE_SCOPE = 'shadow' as const;

/** The 09:15 Shanghai boundary of a session, in UTC. */
export function outcomeBoundaryUtc(effectiveDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(effectiveDate)) {
    throw new C1TShadowError('C1T_SHADOW_PREDICTION_LATE', `the effective date ${effectiveDate} is not a date`, { effectiveDate });
  }
  return `${effectiveDate}T01:15:00.000Z`;
}

export interface RecordPredictionInput {
  readonly decisionDate: string;
  readonly effectiveDate: string;
  readonly strategyVersion: string;
  /** the INPUT of the ACCEPTED plan builder. The plan itself is built here. */
  readonly planInput: C1TPlanInput;
  /** an optional plan; when present it must equal the built plan FIELD BY FIELD. */
  readonly plan?: C1TPlan;
  /** the COMPLETE input exact-set the plan consumed. */
  readonly envelopes: readonly FactEnvelopeRecord[];
  /** the start-up receipt, for the bound identities. */
  readonly receipt: VerifiedStart;
  /** the lease token the writer holds. */
  readonly leaseToken: string;
  readonly clock: ShadowClock;
}

export interface RecordPredictionResult {
  readonly status: 'recorded' | 'already_recorded';
  readonly receipt: PredictionReceipt;
}

/** The fields of an envelope that must be byte-equal when the id already exists. */
const ENVELOPE_FIELDS = Object.freeze([
  'domain', 'identity', 'fact_date', 'content_hash', 'provider', 'request_json',
  'retrieved_at', 'available_at', 'effective_at', 'raw_bytes_sha256', 'envelope_json',
] as const);

/**
 * Record one prediction.
 *
 * The idempotency key is the economic identity: the same strategy version, the same
 * decision date and the same input hash are the SAME prediction. The second call returns
 * the first receipt and writes nothing.
 */
export function recordPrediction(
  store: OperationalShadowStore,
  input: RecordPredictionInput,
): RecordPredictionResult {
  assertVerifiedStart(input.receipt);
  const recordedAt = input.clock.now().toISOString();
  const boundary = outcomeBoundaryUtc(input.effectiveDate);
  if (recordedAt >= boundary) {
    throw new C1TShadowError('C1T_SHADOW_PREDICTION_LATE', `the prediction was written at ${recordedAt}, not before ${boundary}`, {
      recordedAt, boundary, decisionDate: input.decisionDate, effectiveDate: input.effectiveDate,
    });
  }
  if (input.envelopes.length === 0) {
    throw new C1TShadowError('C1T_SHADOW_PREDICTION_INPUT_MISSING', 'a prediction without an input exact-set is refused');
  }
  if (input.planInput.decisionAt !== input.decisionDate) {
    throw new C1TShadowError('C1T_SHADOW_PLAN_NOT_CANONICAL', 'the accepted plan input is not for the prediction decision date', {
      planDecisionAt: input.planInput.decisionAt, decisionDate: input.decisionDate,
    });
  }

  // The builder input is itself part of the immutable exact-set. This closes the causal
  // gap where a valid collection of market envelopes could be paired with an unrelated
  // caller-provided candidate/position surface.
  const planInputBytes = canonicalJson(input.planInput);
  const planInputHash = sha256(planInputBytes);
  const planInputEnvelope: FactEnvelopeRecord = {
    envelopeId: `plan-input-${planInputHash.slice(0, 24)}`,
    domain: 'plan_input',
    identity: `${input.strategyVersion}|${input.decisionDate}`,
    factDate: input.decisionDate,
    contentHash: planInputHash,
    provider: 'accepted_c1t_plan_builder_input',
    request: { strategyVersion: input.strategyVersion, decisionDate: input.decisionDate },
    retrievedAt: recordedAt,
    availableAt: recordedAt,
    effectiveAt: `${input.decisionDate}T15:00:00+08:00`,
    rawBytesSha256: planInputHash,
    envelope: input.planInput as unknown as Record<string, unknown>,
  };
  const allEnvelopes = [...input.envelopes, planInputEnvelope];
  if (new Set(allEnvelopes.map((envelope) => envelope.envelopeId)).size !== allEnvelopes.length) {
    throw new C1TShadowError('C1T_SHADOW_ENVELOPE_CONFLICT', 'the prediction exact-set contains duplicate envelope ids');
  }

  // Every consumed fact must have been AVAILABLE and RETRIEVED before the receipt.
  for (const envelope of allEnvelopes) {
    if (envelope.availableAt > envelope.retrievedAt) {
      throw new C1TShadowError('C1T_SHADOW_FACT_AVAILABILITY_INVALID', `the fact ${envelope.envelopeId} was retrieved before it was available`, {
        envelopeId: envelope.envelopeId, availableAt: envelope.availableAt, retrievedAt: envelope.retrievedAt,
      });
    }
    if (envelope.retrievedAt > recordedAt) {
      throw new C1TShadowError('C1T_SHADOW_FACT_RETRIEVED_AFTER_RECEIPT', `the fact ${envelope.envelopeId} was retrieved after the receipt`, {
        envelopeId: envelope.envelopeId, retrievedAt: envelope.retrievedAt, recordedAt,
      });
    }
  }

  // THE PLAN IS BUILT HERE, by the ACCEPTED builder, and bounds-verified.
  const built = buildC1TReviewPlan(input.planInput);
  assertC1TPlanBounds(built);
  if (input.plan !== undefined) {
    assertExactField(built as unknown as Record<string, unknown>, input.plan as unknown as Record<string, unknown>, 'plan');
  }
  const plan = built as unknown as Record<string, unknown>;

  const envelopeIds = allEnvelopes.map((envelope) => envelope.envelopeId).sort();
  const inputHash = economicHash({
    strategyVersion: input.strategyVersion,
    decisionDate: input.decisionDate,
    effectiveDate: input.effectiveDate,
    plan,
    envelopes: allEnvelopes.map((envelope) => ({
      envelopeId: envelope.envelopeId, contentHash: envelope.contentHash, factDate: envelope.factDate,
      availableAt: envelope.availableAt, effectiveAt: envelope.effectiveAt, rawBytesSha256: envelope.rawBytesSha256,
    })).sort((left, right) => left.envelopeId.localeCompare(right.envelopeId)),
  });
  const predictionId = `prediction-${sha256(canonicalJson({ strategyVersion: input.strategyVersion, decisionDate: input.decisionDate, inputHash })).slice(0, 24)}`;

  const receipt: PredictionReceipt = {
    predictionId,
    strategyVersion: input.strategyVersion,
    decisionDate: input.decisionDate,
    effectiveDate: input.effectiveDate,
    inputHash,
    predictionRecordedAt: recordedAt,
    earliestOutcomeAvailableAt: boundary,
    planHash: built.planHash,
    envelopeIds,
    plan,
  };

  // ONE transaction: the lease fence, the exact-set and the receipt.
  const transaction = store.transaction();
  try {
    // The writer must hold the lease. A writer that lost it is refused BEFORE it writes.
    try {
      transaction.requireLease(C1T_SHADOW_LEASE_SCOPE, input.leaseToken, recordedAt);
    } catch (error) {
      // The token was taken over. The writer may not commit. If the winner already
      // committed, the loser returns ITS identity instead.
      const existing = transaction.get(
        'SELECT receipt_json FROM predictions WHERE strategy_version = ? AND decision_date = ? AND input_hash = ?',
        input.strategyVersion, input.decisionDate, inputHash,
      );
      if (existing) {
        transaction.rollback();
        return {
          status: 'already_recorded',
          receipt: JSON.parse(String(existing.receipt_json)) as PredictionReceipt,
        };
      }
      throw error;
    }

    const existing = transaction.get(
      'SELECT prediction_id, receipt_json FROM predictions WHERE strategy_version = ? AND decision_date = ? AND input_hash = ?',
      input.strategyVersion, input.decisionDate, inputHash,
    );
    if (existing) {
      transaction.rollback();
      return {
        status: 'already_recorded',
        receipt: JSON.parse(String(existing.receipt_json)) as PredictionReceipt,
      };
    }

    for (const envelope of allEnvelopes) {
      const persisted = transaction.get(
        `SELECT ${ENVELOPE_FIELDS.join(', ')} FROM fact_envelopes WHERE envelope_id = ?`,
        envelope.envelopeId,
      );
      if (persisted) {
        // The SAME id must carry the SAME bytes. A difference fails the whole transaction.
        const observed = {
          domain: persisted.domain,
          identity: persisted.identity,
          fact_date: persisted.fact_date,
          content_hash: persisted.content_hash,
          provider: persisted.provider,
          request_json: persisted.request_json,
          retrieved_at: persisted.retrieved_at,
          available_at: persisted.available_at,
          effective_at: persisted.effective_at,
          raw_bytes_sha256: persisted.raw_bytes_sha256,
          envelope_json: persisted.envelope_json,
        };
        const expected = {
          domain: envelope.domain,
          identity: envelope.identity,
          fact_date: envelope.factDate,
          content_hash: envelope.contentHash,
          provider: envelope.provider,
          request_json: canonicalJson(envelope.request),
          retrieved_at: envelope.retrievedAt,
          available_at: envelope.availableAt,
          effective_at: envelope.effectiveAt,
          raw_bytes_sha256: envelope.rawBytesSha256,
          envelope_json: canonicalJson(envelope.envelope),
        };
        try {
          assertExactField(expected, observed, `envelope[${envelope.envelopeId}]`);
        } catch (error) {
          throw new C1TShadowError('C1T_SHADOW_ENVELOPE_CONFLICT', `the envelope ${envelope.envelopeId} already exists with different bytes`, {
            envelopeId: envelope.envelopeId, reason: String((error as Error).message).slice(0, 200),
          });
        }
        continue;
      }
      transaction.run(
        `INSERT INTO fact_envelopes(envelope_id, domain, identity, fact_date, content_hash, provider, request_json, retrieved_at, available_at, effective_at, raw_bytes_sha256, envelope_json)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
        envelope.envelopeId, envelope.domain, envelope.identity, envelope.factDate, envelope.contentHash, envelope.provider,
        canonicalJson(envelope.request), envelope.retrievedAt, envelope.availableAt, envelope.effectiveAt, envelope.rawBytesSha256,
        canonicalJson(envelope.envelope),
      );
    }
    transaction.run(
      `INSERT INTO predictions(prediction_id, strategy_version, decision_date, effective_date, input_hash, prediction_recorded_at, earliest_outcome_available_at, plan_hash, receipt_json, envelope_ids_json)
       VALUES(?,?,?,?,?,?,?,?,?,?)`,
      predictionId, input.strategyVersion, input.decisionDate, input.effectiveDate, inputHash, recordedAt, boundary,
      built.planHash, canonicalJson(receipt), canonicalJson(envelopeIds),
    );
    for (const target of built.targets) {
      transaction.run(
        'INSERT INTO target_positions(prediction_id, symbol, industry_code, score, weight) VALUES(?,?,?,?,?)',
        predictionId, target.symbol, target.industryCode, target.score, target.weight,
      );
    }
    transaction.commit();
  } catch (error) {
    transaction.rollback();
    throw error;
  }

  return { status: 'recorded', receipt };
}

/** Read one prediction receipt. */
export function readPrediction(store: OperationalShadowStore, predictionId: string): PredictionReceipt | null {
  const row = store.get('SELECT receipt_json FROM predictions WHERE prediction_id = ?', predictionId);
  return row ? (JSON.parse(String(row.receipt_json)) as PredictionReceipt) : null;
}

/** Every prediction receipt, ordered by the decision date. */
export function listPredictions(store: OperationalShadowStore): PredictionReceipt[] {
  return (store.all('SELECT receipt_json FROM predictions ORDER BY decision_date, prediction_id') as Array<{ receipt_json: string }>)
    .map((row) => JSON.parse(row.receipt_json) as PredictionReceipt);
}
