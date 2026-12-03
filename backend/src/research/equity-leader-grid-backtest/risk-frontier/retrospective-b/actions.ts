/**
 * Retrospective B — the corporate-action ledger.
 *
 * PRIVATE PORT of the accepted daily-control V2 `actions.ts`
 * (sha256 b6af4cf27d2bd6fd1de3f9ca25241ea897482c9cc587fda8d5a1c5826d716160).
 * The origin SHA is preserved in this header and the per-file delta is listed in the
 * candidate report.
 *
 * This module owns every state transition a corporate action can cause:
 *
 *   - the record-date entitlement snapshot (an entitlement, never an asset);
 *   - the ex-date confirmation: the exact bonus and reserve quantities and the basis
 *     allocation over Qold:Qbonus:Qtransfer;
 *   - the listing migration (a bucket migration, never an asset);
 *   - the cash dividend lifecycle, whose economics are the UNCHANGED frozen model of 916.
 *
 * DELTA against daily-control V2 `actions.ts` (contract 1077 §2.3):
 *   - the share tax is NEVER deducted in the retrospective mode. The original
 *     classification of the obligation is preserved (UNKNOWN stays UNKNOWN), the
 *     scenario books no liability, no cash is debited, and the issuance receipt carries
 *     the explicit `NOT_DEDUCTED_PRE_SHARE_TAX_DIAGNOSTIC` treatment and its reason;
 *   - a share action whose ACTUAL tax is UNKNOWN is therefore NOT refused in this mode:
 *     refusing it would silently forbid the whole retrospective scenario. It is recorded
 *     with the exclusion instead;
 *   - the cash dividend lifecycle, the entitlement base and the exact share arithmetic
 *     are UNCHANGED.
 *
 * REUSE AND DELTA against daily-control V1 `session.ts`
 * (sha256 781df80dc1fc83a9e153a05f4e9425da1d2f275710a08113e1675392ce766db6):
 *   - the cash dividend lifecycle is a private port with ONE delta: the entitlement base
 *     is the ECONOMIC quantity at the record-date close (contract 965 §3.1 and M1), not
 *     the total share count of a V1 holding.
 *   - the share issuance and the listing migration are new: V1 has no share component at
 *     all and its `zeroShareComponent: true` action type is never used here.
 */

import {
  DividendState,
  EntitlementSnapshot,
  ONE_RATIONAL,
  Rational,
  RETROSPECTIVE_B_MODE,
  RETROSPECTIVE_B_SHARE_TAX_EXCLUDED_REASON,
  ShareActionKind,
  ShareArmState,
  ShareDataset,
  ShareLifecycleAction,
  ShareLifecycleFailure,
  ShareTaxObligation,
  ZERO_RATIONAL,
  canonicalJson,
  canonicalSha256,
  approvedFactEvidence,
  isRealSourceKind,
  rational,
  rationalAdd,
  rationalFromDecimal,
  rationalIsInteger,
  rationalMul,
  rationalSub,
  rationalToDecimalString,
  shareFactorOf,
  sortedShareDividends,
  sortedShareHoldings,
} from './contracts.js';
import {
  cashDividendAmounts,
  economicQtyOf,
  integerQtyOf,
  modeDeductsShareTax,
  refreshBuckets,
  refreshLotBases,
  parseRationalText,
  unlockListedLots,
} from './state.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The first canonical session whose date is not earlier than the given date. */
export function firstSessionOnOrAfter(dataset: ShareDataset, date: string): string | null {
  for (const session of dataset.calendar) {
    if (session >= date) return session;
  }
  return null;
}

/** The pay session of one action, mapped onto the canonical calendar. */
export function paySessionOfShare(dataset: ShareDataset, action: ShareLifecycleAction): string | null {
  return firstSessionOnOrAfter(dataset, action.payDate);
}

/** The listing session of one action, mapped onto the canonical calendar. */
export function listingSessionOfShare(dataset: ShareDataset, action: ShareLifecycleAction): string | null {
  if (action.shareListingDate === null) return null;
  return firstSessionOnOrAfter(dataset, action.shareListingDate);
}

/** The economic kind of one action, derived from its exact components. */
export function actionKindOf(action: ShareLifecycleAction): ShareActionKind {
  const bonus = rationalFromDecimal(action.bonusRatio);
  const reserve = rationalFromDecimal(action.reserveRatio);
  const hasBonus = bonus.numerator > 0n;
  const hasReserve = reserve.numerator > 0n;
  if (hasBonus && hasReserve) return 'SHARE_BONUS_AND_TRANSFER';
  if (hasBonus) return 'SHARE_BONUS';
  if (hasReserve) return 'SHARE_TRANSFER';
  return 'CASH_ONLY';
}

/** Does the action carry a share component at all? */
export function hasShareComponent(action: ShareLifecycleAction): boolean {
  return actionKindOf(action) !== 'CASH_ONLY';
}

// ---------------------------------------------------------------------------
// The record-date entitlement snapshot
// ---------------------------------------------------------------------------

export interface EntitlementResult {
  readonly actionId: string;
  readonly symbol: string;
  readonly entitledQty: Rational;
  readonly entitledBasisFen: Rational;
}

/**
 * The record-date entitlement snapshot of one action.
 *
 * The snapshot includes the shares that were bought on the record session and are not
 * settled yet, and it excludes the shares that were sold. A holding of zero is an
 * explicit zero: the entitlement is never derived from the position at the end of the
 * window (contract 965 §3.1).
 */
export function recordEntitlementShare(
  state: ShareArmState,
  action: ShareLifecycleAction,
): EntitlementResult {
  const actionSha256 = canonicalSha256(action);
  const sourceRow = canonicalJson([action.logicalId, action.rowIndex]);
  const existing = [...state.entitlements.values()].find((item) => item.sourceRow === sourceRow
    || item.actionId === action.actionId);
  if (existing) {
    if (existing.actionSha256 !== actionSha256) {
      throw new ShareLifecycleFailure('ACTION_CONFLICT', `entitlement_action_conflict:${action.actionId}`);
    }
    return { actionId: existing.actionId, symbol: existing.symbol, entitledQty: existing.entitledQty, entitledBasisFen: existing.entitledBasisFen };
  }
  const holding = state.holdings.get(action.symbol);
  if (holding && holding.pendingListingQty.numerator > 0n) {
    throw new ShareLifecycleFailure('ENTITLEMENT_UNPROVEN', `overlapping_pending_entitlement:${action.actionId}`);
  }
  const entitledQty = holding ? economicQtyOf(holding) : ZERO_RATIONAL;
  const entitledBasis = holding ? holding.basisFen : ZERO_RATIONAL;
  const snapshot: EntitlementSnapshot = {
    actionId: action.actionId,
    symbol: action.symbol,
    recordDate: action.recordDate,
    entitledQty,
    entitledBasisFen: entitledBasis,
    state: 'ENTITLED',
    sourceRow,
    actionSha256,
    issuance: null,
  };
  state.entitlements.set(action.actionId, snapshot);
  return { actionId: snapshot.actionId, symbol: snapshot.symbol, entitledQty, entitledBasisFen: entitledBasis };
}

// ---------------------------------------------------------------------------
// The ex-date confirmation
// ---------------------------------------------------------------------------

export interface ShareIssuanceResult {
  readonly actionId: string;
  readonly symbol: string;
  readonly exDate: string;
  /** The exact bonus quantity issued. */
  readonly bonusQty: Rational;
  /** The exact reserve-transfer quantity issued. */
  readonly transferQty: Rational;
  /** The exact total new quantity issued. */
  readonly newQty: Rational;
  /** The exact quantity that was NOT allocated because the allocation is not proven. */
  readonly unallocatedResidualQty: Rational;
  /** The exact basis before the issuance. */
  readonly basisBeforeFen: Rational;
  /** The exact basis after the issuance; it always equals the basis before. */
  readonly basisAfterFen: Rational;
  /** The exact share-tax liability recognised at the ex open. */
  readonly shareTaxFen: Rational | null;
  readonly shareTaxClassification: ShareTaxObligation['classification'] | null;
  /** How the scenario treated the share tax of this issuance. */
  readonly shareTaxTreatment: 'DEDUCTED' | 'NOT_DEDUCTED_PRE_SHARE_TAX_DIAGNOSTIC';
  /** The known obligation that was NOT deducted; null when the tax is UNKNOWN. */
  readonly shareTaxNotDeductedFen: Rational | null;
  /** The explicit exclusion reason; null when the tax was deducted. */
  readonly shareTaxExcludedReason: string | null;
}

/**
 * The ex-date confirmation of one share action.
 *
 * The exact entitlement is multiplied by the exact bonus and reserve ratios. A
 * non-integral result is NEVER floored, rounded or replaced by cash: it is either
 * refused (FRACTIONAL_ALLOCATION_UNPROVEN) or declared explicitly by a registered
 * policy, in which case the residual is recorded exactly and the conservation
 * difference is visible (contract 965 §3.4 and S06).
 *
 * The basis of the holding is preserved exactly and distributed over
 * Qold:Qbonus:Qtransfer; the issuance itself is never an income.
 */
export function confirmExIssuanceShare(
  state: ShareArmState,
  action: ShareLifecycleAction,
  dataset: ShareDataset,
  date: string,
): ShareIssuanceResult {
  const snapshot = state.entitlements.get(action.actionId);
  if (!snapshot) {
    throw new ShareLifecycleFailure('ENTITLEMENT_UNPROVEN', `missing_entitlement_snapshot:${action.actionId}`, {
      actionId: action.actionId,
    });
  }
  if (snapshot.actionSha256 !== canonicalSha256(action)) {
    throw new ShareLifecycleFailure('ACTION_CONFLICT', `issuance_action_conflict:${action.actionId}`);
  }
  if (snapshot.issuance !== null) {
    const issued = snapshot.issuance;
    return {
      actionId: action.actionId, symbol: action.symbol, exDate: issued.exDate,
      bonusQty: parseRationalText(issued.bonusQty), transferQty: parseRationalText(issued.transferQty),
      newQty: parseRationalText(issued.newQty), unallocatedResidualQty: parseRationalText(issued.residualQty),
      basisBeforeFen: parseRationalText(issued.basisBeforeFen), basisAfterFen: parseRationalText(issued.basisBeforeFen),
      shareTaxFen: parseRationalText(issued.shareTaxFen), shareTaxClassification: issued.shareTaxClassification,
      shareTaxTreatment: issued.shareTaxTreatment,
      shareTaxNotDeductedFen: issued.shareTaxTreatment === 'DEDUCTED' ? null : parseRationalText(issued.shareTaxFen),
      shareTaxExcludedReason: issued.shareTaxExcludedReason,
    };
  }
  if (date !== action.exDate) throw new ShareLifecycleFailure('ENTITLEMENT_UNPROVEN', `issuance_not_on_ex:${action.actionId}`);
  const bonusRatio = rationalFromDecimal(action.bonusRatio);
  const reserveRatio = rationalFromDecimal(action.reserveRatio);
  const bonusExact = rationalMul(snapshot.entitledQty, bonusRatio);
  const transferExact = rationalMul(snapshot.entitledQty, reserveRatio);
  const bonusInteger = rationalIsInteger(bonusExact) ? bonusExact : null;
  const transferInteger = rationalIsInteger(transferExact) ? transferExact : null;
  let bonusQty = ZERO_RATIONAL;
  let transferQty = ZERO_RATIONAL;
  let residual = ZERO_RATIONAL;
  if (bonusInteger !== null && transferInteger !== null) {
    bonusQty = bonusInteger;
    transferQty = transferInteger;
  } else if (action.fractionalPolicy === 'EXPLICIT_RESIDUAL_DECLARED' && action.fractionalAllocation) {
    const allocation = action.fractionalAllocation;
    // The only preregistered synthetic disposition. SOURCE_FACT allocation requires
    // independent source admission; a caller-supplied label/hash is never sufficient.
    const sourceAllocation = allocation.classification === 'SOURCE_FACT' && approvedFactEvidence(dataset)?.documents.some((doc) =>
      doc.sha256 === allocation.source && doc.purpose === 'FRACTION_ALLOCATION' && doc.symbols.includes(action.symbol)
      && doc.fromDate <= date && doc.throughDate >= date && doc.availableAt !== null && doc.availableAt <= date);
    const syntheticAllocation = !isRealSourceKind(dataset.kind) && allocation.classification === 'MODEL_ASSUMPTION'
      && allocation.source === 'SYNTHETIC_EXPLICIT_ALLOCATION_V1';
    if ((!sourceAllocation && !syntheticAllocation)
      || action.fractionalPolicySource !== allocation.source || allocation.disposition !== 'NOT_ALLOCATED_NO_CLAIM') {
      throw new ShareLifecycleFailure('FRACTIONAL_ALLOCATION_UNPROVEN', `allocation_source_unproven:${action.actionId}`);
    }
    bonusQty = rationalFromDecimal(allocation.bonusQty);
    transferQty = rationalFromDecimal(allocation.transferQty);
    residual = rationalFromDecimal(allocation.residualQty);
    const difference = rationalSub(rationalAdd(bonusExact, transferExact), rationalAdd(bonusQty, transferQty));
    if (!rationalIsInteger(bonusQty) || !rationalIsInteger(transferQty)
      || bonusQty.numerator < 0n || transferQty.numerator < 0n || residual.numerator < 0n
      || rationalSub(bonusExact, bonusQty).numerator < 0n || rationalSub(transferExact, transferQty).numerator < 0n
      || rationalSub(difference, residual).numerator !== 0n) {
      throw new ShareLifecycleFailure('FRACTIONAL_ALLOCATION_UNPROVEN', `allocation_conservation_unproven:${action.actionId}`);
    }
  } else {
    throw new ShareLifecycleFailure('FRACTIONAL_ALLOCATION_UNPROVEN', `non_integral_allocation:${action.actionId}`, {
      actionId: action.actionId,
      entitledQty: rationalToDecimalString(snapshot.entitledQty),
      bonusQty: rationalToDecimalString(bonusExact),
      transferQty: rationalToDecimalString(transferExact),
    });
  }

  const holding = state.holdings.get(action.symbol);
  const basisBefore = holding ? holding.basisFen : ZERO_RATIONAL;
  const newQty = rationalAdd(bonusQty, transferQty);
  // Validate tax before adding any shares: unsupported tax cannot leave a half-issued event.
  validateShareTax(action, date, newQty, dataset, state.mode);
  if (newQty.numerator > 0n) {
    const target = holding ?? {
      symbol: action.symbol,
      tradableQty: ZERO_RATIONAL,
      buyT1Qty: ZERO_RATIONAL,
      pendingListingQty: ZERO_RATIONAL,
      basisFen: ZERO_RATIONAL,
      signalCost: 0,
      firstEntryDate: date,
      lastBuyDate: null,
      tier20Filled: false,
      tier35Filled: false,
      signalPeak: 0,
      lots: [],
    };
    if (bonusQty.numerator > 0n) {
      target.lots.push({
        lotId: `lot|${action.actionId}|bonus`,
        kind: 'BONUS',
        qty: bonusQty,
        tradableQty: ZERO_RATIONAL,
        basisFen: ZERO_RATIONAL,
        acquiredDate: date,
        listDate: action.shareListingDate,
        available: false,
      });
    }
    if (transferQty.numerator > 0n) {
      target.lots.push({
        lotId: `lot|${action.actionId}|reserve`,
        kind: 'RESERVE',
        qty: transferQty,
        tradableQty: ZERO_RATIONAL,
        basisFen: ZERO_RATIONAL,
        acquiredDate: date,
        listDate: action.shareListingDate,
        available: false,
      });
    }
    state.holdings.set(action.symbol, target);
    refreshBuckets(target);
  }
  const basisAfter = state.holdings.get(action.symbol)?.basisFen ?? ZERO_RATIONAL;

  // The share tax is recognised at the ex open, once, as an independent liability.
  const tax = recogniseShareTaxShare(state, action, date, newQty, dataset);
  snapshot.state = 'ISSUED';
  snapshot.issuance = {
    exDate: date, bonusQty: rationalToDecimalString(bonusQty), transferQty: rationalToDecimalString(transferQty),
    newQty: rationalToDecimalString(newQty), residualQty: rationalToDecimalString(residual),
    residualDisposition: action.fractionalAllocation ?? null, basisBeforeFen: rationalToDecimalString(basisBefore),
    shareTaxFen: rationalToDecimalString(tax.amountFen), shareTaxClassification: tax.classification,
    shareTaxTreatment: tax.treatment.treatment, shareTaxExcludedReason: tax.treatment.excludedReason,
  };

  return {
    actionId: action.actionId,
    symbol: action.symbol,
    exDate: date,
    bonusQty,
    transferQty,
    newQty,
    unallocatedResidualQty: residual,
    basisBeforeFen: basisBefore,
    basisAfterFen: basisAfter,
    shareTaxFen: tax.amountFen,
    shareTaxClassification: tax.classification,
    shareTaxTreatment: tax.treatment.treatment,
    shareTaxNotDeductedFen: tax.treatment.knownFen,
    shareTaxExcludedReason: tax.treatment.excludedReason,
  };
}

// ---------------------------------------------------------------------------
// The share-tax obligation
// ---------------------------------------------------------------------------

/** How the share tax of one action was treated by the scenario. */
export interface ShareTaxScenarioTreatment {
  readonly treatment: 'DEDUCTED' | 'NOT_DEDUCTED_PRE_SHARE_TAX_DIAGNOSTIC';
  /** The amount the scenario books. It is exactly zero in the retrospective mode. */
  readonly bookedFen: Rational;
  /** The known obligation, when the source proves one; null when it is UNKNOWN. */
  readonly knownFen: Rational | null;
  /** The original classification of the obligation; it is never changed. */
  readonly classification: ShareTaxObligation['classification'];
  /** The reason of the exclusion; null when the tax was deducted. */
  readonly excludedReason: string | null;
}

/** The exact tax amount of one obligation over the issued quantity. */
export function shareTaxAmountOf(obligation: ShareTaxObligation, newQty: Rational): Rational {
  if (obligation.classification === 'UNKNOWN') {
    throw new ShareLifecycleFailure('SHARE_TAX_UNKNOWN', `share_tax_unknown:${obligation.policy ?? 'UNCLASSIFIED'}`, {
      classification: obligation.classification,
    });
  }
  if ((obligation.totalFen === null) === (obligation.perShareFen === null)) {
    throw new ShareLifecycleFailure('SHARE_TAX_UNKNOWN', 'share_tax_requires_exactly_one_amount');
  }
  const unit = rationalFromDecimal((obligation.totalFen ?? obligation.perShareFen) as string);
  if (unit.numerator < 0n) throw new ShareLifecycleFailure('SHARE_TAX_UNKNOWN', 'negative_share_tax_rate_or_amount');
  const amount = obligation.totalFen !== null ? rationalFromDecimal(obligation.totalFen)
    : rationalMul(rationalFromDecimal(obligation.perShareFen as string), newQty);
  if (amount.numerator < 0n || !rationalIsInteger(amount) || !Number.isSafeInteger(Number(amount.numerator))) {
    throw new ShareLifecycleFailure('SHARE_TAX_UNKNOWN', 'share_tax_requires_nonnegative_integer_fen_settlement');
  }
  return amount;
}

/**
 * The known obligation of one action, or null when it is UNKNOWN.
 *
 * It never throws: an UNKNOWN share tax is a preserved fact of the retrospective
 * scenario, not a defect of the run.
 */
function knownShareTaxAmountOf(obligation: ShareTaxObligation, newQty: Rational): Rational | null {
  if (obligation.classification === 'UNKNOWN') return null;
  if ((obligation.totalFen === null) === (obligation.perShareFen === null)) return null;
  try {
    const amount = obligation.totalFen !== null ? rationalFromDecimal(obligation.totalFen)
      : rationalMul(rationalFromDecimal(obligation.perShareFen as string), newQty);
    if (amount.numerator < 0n || !rationalIsInteger(amount) || !Number.isSafeInteger(Number(amount.numerator))) return null;
    return amount;
  } catch {
    return null;
  }
}

/**
 * The treatment of the share tax of one action under the mode of the arm.
 *
 * In the retrospective mode the tax is NEVER deducted and NEVER booked: the ACTUAL tax
 * of the observed actions is UNKNOWN, and an unknown liability is not a zero liability.
 * The original classification is preserved and the exclusion is explicit.
 */
export function resolveShareTaxScenario(
  obligation: ShareTaxObligation,
  newQty: Rational,
  mode: string,
): ShareTaxScenarioTreatment {
  if (modeDeductsShareTax(mode)) {
    const amount = shareTaxAmountOf(obligation, newQty);
    return { treatment: 'DEDUCTED', bookedFen: amount, knownFen: amount, classification: obligation.classification, excludedReason: null };
  }
  return {
    treatment: 'NOT_DEDUCTED_PRE_SHARE_TAX_DIAGNOSTIC',
    bookedFen: ZERO_RATIONAL,
    knownFen: knownShareTaxAmountOf(obligation, newQty),
    classification: obligation.classification,
    excludedReason: RETROSPECTIVE_B_SHARE_TAX_EXCLUDED_REASON,
  };
}

/** This version supports recognition exactly at ex-open, not an unimplemented later date. */
function validateShareTax(action: ShareLifecycleAction, date: string, newQty: Rational, dataset?: ShareDataset, mode?: string): Rational {
  const obligation = action.shareTax;
  if (mode !== undefined && !modeDeductsShareTax(mode)) {
    // The retrospective mode never deducts and never books the share tax. The original
    // classification is preserved verbatim; no amount is invented.
    return resolveShareTaxScenario(obligation, newQty, mode).bookedFen;
  }
  const amount = shareTaxAmountOf(obligation, newQty);
  const recognitionDate = obligation.recognitionDate;
  const debitDate = obligation.debitDate;
  const validDate = (value: string | null) => value !== null && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
  if (obligation.classification === 'SOURCE_FACT') {
    const proof = dataset && approvedFactEvidence(dataset)?.documents.find((doc) => doc.sha256 === obligation.source
      && doc.purpose === 'SHARE_TAX' && doc.symbols.includes(action.symbol) && doc.fromDate <= date && doc.throughDate >= date
      && doc.availableAt === obligation.availableAt);
    if (!proof) throw new ShareLifecycleFailure('SHARE_TAX_UNKNOWN', `share_tax_source_unproven:${action.actionId}`);
  }
  if (recognitionDate !== action.exDate || date !== recognitionDate || debitDate === null
    || !validDate(recognitionDate) || !validDate(debitDate) || !validDate(obligation.availableAt)
    || debitDate < recognitionDate || obligation.availableAt === null || obligation.availableAt > recognitionDate
    || (obligation.classification === 'SOURCE_FACT' && !obligation.source)
    || (obligation.classification === 'MODEL_ASSUMPTION' && (obligation.policy !== 'SYNTHETIC_SHARE_TAX_POLICY_V1' || dataset?.kind === 'RETROSPECTIVE_OBSERVED_ACTIONS'))) {
    throw new ShareLifecycleFailure('SHARE_TAX_UNKNOWN', `share_tax_timing_or_source_unsupported:${action.actionId}`);
  }
  return amount;
}

/**
 * Recognise the share-tax liability of one action at the ex open.
 *
 * In the accepted share-lifecycle V2 semantics the obligation is an INDEPENDENT
 * liability: it is never the cash dividend model, it is never the provider `after tax`
 * value and it is never zero by default.
 *
 * DELTA (contract 1077 §2.3): in the retrospective mode NO liability is booked and NO
 * cash is debited; the original classification is preserved and the exclusion reason is
 * returned. The actual share tax of the observed actions stays UNKNOWN.
 */
export function recogniseShareTaxShare(
  state: ShareArmState,
  action: ShareLifecycleAction,
  date: string,
  newQty: Rational,
  dataset?: ShareDataset,
): { amountFen: Rational; classification: ShareTaxObligation['classification']; treatment: ShareTaxScenarioTreatment } {
  const obligation = action.shareTax;
  const scenario = resolveShareTaxScenario(obligation, newQty, state.mode);
  if (scenario.treatment === 'NOT_DEDUCTED_PRE_SHARE_TAX_DIAGNOSTIC') {
    return { amountFen: ZERO_RATIONAL, classification: obligation.classification, treatment: scenario };
  }
  const amount = validateShareTax(action, date, newQty, dataset, state.mode);
  const recognitionDate = obligation.recognitionDate ?? action.exDate;
  if (recognitionDate < action.exDate) {
    throw new ShareLifecycleFailure('SHARE_TAX_UNKNOWN', `share_tax_recognition_before_ex:${action.actionId}`, {
      actionId: action.actionId, recognitionDate, exDate: action.exDate,
    });
  }
  if (obligation.availableAt !== null && obligation.availableAt > recognitionDate) {
    throw new ShareLifecycleFailure('SHARE_TAX_UNKNOWN', `share_tax_available_after_recognition:${action.actionId}`, {
      actionId: action.actionId, availableAt: obligation.availableAt, recognitionDate,
    });
  }
  const debitDate = obligation.debitDate ?? recognitionDate;
  if (debitDate < recognitionDate) {
    throw new ShareLifecycleFailure('SHARE_TAX_UNKNOWN', `share_tax_debit_before_recognition:${action.actionId}`, {
      actionId: action.actionId, debitDate, recognitionDate,
    });
  }
  const existing = state.shareTaxes.get(action.actionId);
  if (existing) {
    if (existing.amountFen.numerator !== amount.numerator || existing.amountFen.denominator !== amount.denominator) {
      throw new ShareLifecycleFailure('ACTION_CONFLICT', `share_tax_conflict:${action.actionId}`, { actionId: action.actionId });
    }
    return { amountFen: existing.amountFen, classification: existing.classification, treatment: scenario };
  }
  state.shareTaxes.set(action.actionId, {
    actionId: action.actionId,
    symbol: action.symbol,
    classification: obligation.classification,
    amountFen: amount,
    recognisedDate: recognitionDate,
    debitDate,
    paidDate: null,
    state: 'RECOGNISED',
  });
  return { amountFen: amount, classification: obligation.classification, treatment: scenario };
}

export interface ShareTaxPayment {
  readonly actionId: string;
  readonly symbol: string;
  readonly amountFen: Rational;
  readonly paidDate: string;
}

/**
 * The share-tax payment of one session.
 *
 * The payment uses the FREE cash: the existing reservations are protected first. An
 * insufficient free cash is a deterministic failure that preserves the partial state; it
 * never finances the tax and never forces a sale (contract 965 M5).
 */
export function payShareTaxesShare(
  state: ShareArmState,
  dataset: ShareDataset,
  date: string,
  freeCashFen: number,
): ShareTaxPayment[] {
  freeCashFen = Math.min(freeCashFen, state.cashFen - [...state.reservations.values()].reduce((sum, row) => sum + row.reservedFen, 0));
  const payments: ShareTaxPayment[] = [];
  for (const tax of [...state.shareTaxes.values()].sort((left, right) => left.actionId.localeCompare(right.actionId))) {
    if (tax.state !== 'RECOGNISED') continue;
    if (tax.debitDate === null || tax.debitDate > date) continue;
    const debitSession = firstSessionOnOrAfter(dataset, tax.debitDate);
    if (debitSession === null) continue;
    if (debitSession !== date) continue;
    const amount = integerQtyOf(tax.amountFen);
    if (amount === null || amount < 0) throw new ShareLifecycleFailure('SHARE_TAX_UNKNOWN', 'unproven_tax_settlement');
    if (freeCashFen < amount) {
      throw new ShareLifecycleFailure('SHARE_TAX_UNPAID', `insufficient_free_cash_for_share_tax:${tax.actionId}`, {
        actionId: tax.actionId, requiredFen: amount, freeCashFen,
      });
    }
    state.cashFen -= amount;
    tax.paidDate = date;
    tax.state = 'PAID';
    freeCashFen -= amount;
    payments.push({ actionId: tax.actionId, symbol: tax.symbol, amountFen: tax.amountFen, paidDate: date });
  }
  return payments;
}

// ---------------------------------------------------------------------------
// The listing migration
// ---------------------------------------------------------------------------

/**
 * The listing unlocks that are due at the open of one session.
 *
 * A share becomes sellable at the OPEN of the first canonical session that is not
 * earlier than its listing date, and it becomes sellable BEFORE the orders of that
 * session are executed (contract 965 §3.2 and M3: "listing=ex unlock first").
 */
export function listingUnlocksForSession(
  state: ShareArmState,
  dataset: ShareDataset,
  sessionDate: string,
): { readonly lotId: string; readonly symbol: string; readonly qty: number; readonly listDate: string }[] {
  const unlocks: { lotId: string; symbol: string; qty: number; listDate: string }[] = [];
  for (const holding of sortedShareHoldings(state)) {
    for (const lot of holding.lots) {
      if (lot.kind === 'PURCHASE') continue;
      if (lot.listDate === null) continue;
      const pending = rationalSub(lot.qty, lot.tradableQty);
      if (pending.numerator <= 0n) continue;
      const listingSession = firstSessionOnOrAfter(dataset, lot.listDate);
      if (listingSession === null) continue;
      if (listingSession !== sessionDate) continue;
      const qty = integerQtyOf(pending);
      if (qty === null) {
        throw new ShareLifecycleFailure('FRACTIONAL_ALLOCATION_UNPROVEN', `non_integral_listing:${lot.lotId}`, {
          lotId: lot.lotId, pending: rationalToDecimalString(pending),
        });
      }
      unlocks.push({ lotId: lot.lotId, symbol: holding.symbol, qty, listDate: lot.listDate });
    }
  }
  return unlocks;
}

/** Apply the listing unlocks of one session. */
export function applyListingUnlocks(
  state: ShareArmState,
  unlocks: readonly { readonly lotId: string; readonly symbol: string; readonly qty: number; readonly listDate: string }[],
): void {
  unlockListedLots(state, unlocks);
}

// ---------------------------------------------------------------------------
// The cash dividend lifecycle (private port of V1 session.ts)
// ---------------------------------------------------------------------------

export interface CashDividendEvent {
  readonly actionId: string;
  readonly symbol: string;
  readonly event: 'ENTITLED' | 'RECEIVABLE' | 'PENDING' | 'AVAILABLE';
  readonly entitledQty: number;
  readonly grossFen: number;
  readonly taxFen: number;
  readonly netFen: number;
}

/** The open phase of the cash dividend lifecycle: a pending amount becomes cash. */
export function cashDividendOpenPhaseShare(state: ShareArmState, date: string): { events: CashDividendEvent[]; recognizedNetFen: number } {
  const events: CashDividendEvent[] = [];
  let recognizedNetFen = 0;
  for (const dividend of sortedShareDividends(state)) {
    if (dividend.state === 'PENDING') {
      dividend.state = 'AVAILABLE';
      state.cashFen += dividend.netFen;
      events.push({
        actionId: dividend.actionId, symbol: dividend.symbol, event: 'AVAILABLE',
        entitledQty: dividend.entitledQty, grossFen: dividend.grossFen, taxFen: dividend.taxFen, netFen: dividend.netFen,
      });
      continue;
    }
    if (dividend.state === 'ENTITLED' && dividend.exDate === date) {
      dividend.state = 'RECEIVABLE';
      recognizedNetFen += dividend.netFen;
      events.push({
        actionId: dividend.actionId, symbol: dividend.symbol, event: 'RECEIVABLE',
        entitledQty: dividend.entitledQty, grossFen: dividend.grossFen, taxFen: dividend.taxFen, netFen: dividend.netFen,
      });
    }
  }
  return { events, recognizedNetFen };
}

/**
 * The close phase of the cash dividend lifecycle: the record-date entitlement and the
 * receivable-to-pending transition on the pay session.
 */
export function cashDividendClosePhaseShare(
  state: ShareArmState,
  dataset: ShareDataset,
  date: string,
): CashDividendEvent[] {
  const events: CashDividendEvent[] = [];
  for (const action of dataset.shareActions) {
    if (action.recordDate !== date) continue;
    if (rationalFromDecimal(action.cashGrossPerShareCny).numerator === 0n) continue;
    const holding = state.holdings.get(action.symbol);
    const entitledQty = holding ? integerQtyOf(economicQtyOf(holding)) ?? 0 : 0;
    const amounts = cashDividendAmounts(action.cashGrossPerShareCny, entitledQty);
    const existing = state.dividends.get(action.actionId);
    if (existing) {
      if (existing.entitledQty !== entitledQty || existing.grossFen !== amounts.grossFen) {
        throw new ShareLifecycleFailure('ACTION_CONFLICT', `cash_dividend_conflict:${action.actionId}`, { actionId: action.actionId });
      }
      continue;
    }
    const dividend: DividendState = {
      actionId: action.actionId,
      symbol: action.symbol,
      entitledQty,
      grossFen: amounts.grossFen,
      taxFen: amounts.taxFen,
      netFen: amounts.netFen,
      recordDate: action.recordDate,
      exDate: action.exDate,
      payDate: action.payDate,
      paySessionDate: paySessionOfShare(dataset, action),
      state: 'ENTITLED',
    };
    state.dividends.set(action.actionId, dividend);
    events.push({
      actionId: dividend.actionId, symbol: dividend.symbol, event: 'ENTITLED',
      entitledQty: dividend.entitledQty, grossFen: dividend.grossFen, taxFen: dividend.taxFen, netFen: dividend.netFen,
    });
  }
  for (const dividend of sortedShareDividends(state)) {
    if (dividend.state === 'RECEIVABLE' && dividend.paySessionDate === date) {
      dividend.state = 'PENDING';
      events.push({
        actionId: dividend.actionId, symbol: dividend.symbol, event: 'PENDING',
        entitledQty: dividend.entitledQty, grossFen: dividend.grossFen, taxFen: dividend.taxFen, netFen: dividend.netFen,
      });
    }
  }
  return events;
}

export { ONE_RATIONAL, shareFactorOf };
