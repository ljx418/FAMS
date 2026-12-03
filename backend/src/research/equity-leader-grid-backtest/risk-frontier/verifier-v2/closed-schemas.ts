/**
 * ELG-E2 — the verifier's own closed schemas.
 *
 * The verifier owns an INDEPENDENT declaration of every closed artifact shape it
 * validates. It never imports the producer's schema module: the two source closures stay
 * disjoint, and the verifier's declaration is written in its own compact language.
 *
 * The validator fails closed: a missing field and an unknown field are both failures.
 */

/** One schema node of the verifier's language. */
export type VSchema =
  | { readonly k: 'obj'; readonly req: readonly string[]; readonly props: Readonly<Record<string, VSchema>>; readonly nul?: boolean }
  | { readonly k: 'arr'; readonly items: VSchema }
  | { readonly k: 'str'; readonly enum?: readonly string[]; readonly nul?: boolean }
  | { readonly k: 'int'; readonly nul?: boolean }
  | { readonly k: 'bool'; readonly nul?: boolean }
  | { readonly k: 'map'; readonly v: 'str' | 'num' | 'bool' | 'str[]' | 'num[]' }
  | { readonly k: 'any' };

/** The result of one closed-shape validation. */
export interface VSchemaResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

/** A required string. */
const S = (): VSchema => ({ k: 'str' });
/** A required string of one enum value. */
const E = (...values: string[]): VSchema => ({ k: 'str', enum: values });
/** A required integer. */
const I = (): VSchema => ({ k: 'int' });
/** A nullable integer. */
const NI = (): VSchema => ({ k: 'int', nul: true });
/** A nullable string. */
const NS = (): VSchema => ({ k: 'str', nul: true });
/** A boolean. */
const B = (): VSchema => ({ k: 'bool' });
/** An array of one shape. */
const A = (items: VSchema): VSchema => ({ k: 'arr', items });
/** A closed object. */
const O = (req: readonly string[], props: Readonly<Record<string, VSchema>>): VSchema => ({
  k: 'obj',
  req,
  props,
});

/** Validate a document against a closed schema. */
export function validateClosed(schema: VSchema, document: unknown, at = '$'): VSchemaResult {
  const errors: string[] = [];
  const walk = (node: VSchema, value: unknown, path: string): void => {
    if (node.k === 'any') return;
    if (node.k === 'obj') {
      if (value === null && node.nul === true) return;
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        errors.push(`${path} is not an object`);
        return;
      }
      const record = value as Record<string, unknown>;
      for (const key of node.req) {
        if (!(key in record)) errors.push(`${path}.${key} is missing`);
      }
      for (const key of Object.keys(record)) {
        const child = node.props[key];
        if (child === undefined) {
          errors.push(`${path}.${key} is not allowed`);
          continue;
        }
        walk(child, record[key], `${path}.${key}`);
      }
      return;
    }
    if (node.k === 'arr') {
      if (!Array.isArray(value)) {
        errors.push(`${path} is not an array`);
        return;
      }
      value.forEach((entry, index) => walk(node.items, entry, `${path}[${index}]`));
      return;
    }
    if (node.k === 'map') {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        errors.push(`${path} is not an object`);
        return;
      }
      for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
        if (node.v === 'num') {
          if (typeof entry !== 'number' || !Number.isFinite(entry)) {
            errors.push(`${path}.${key} is not a finite number`);
          }
        } else if (node.v === 'str[]') {
          if (!Array.isArray(entry) || entry.some((item) => typeof item !== 'string')) {
            errors.push(`${path}.${key} is not an array of strings`);
          }
        } else if (node.v === 'num[]') {
          if (!Array.isArray(entry) || entry.some((item) => typeof item !== 'number')) {
            errors.push(`${path}.${key} is not an array of numbers`);
          }
        } else if (node.v === 'bool') {
          if (typeof entry !== 'boolean') errors.push(`${path}.${key} is not a boolean`);
        } else if (typeof entry !== 'string') {
          errors.push(`${path}.${key} is not a string`);
        }
      }
      return;
    }
    if (value === null) {
      if (node.nul === true) return;
      errors.push(`${path} is null`);
      return;
    }
    if (node.k === 'str') {
      if (typeof value !== 'string') {
        errors.push(`${path} is not a string`);
        return;
      }
      if (node.enum !== undefined && !node.enum.includes(value)) {
        errors.push(`${path} is not one of ${node.enum.join(',')}`);
      }
      return;
    }
    if (node.k === 'int') {
      if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
        errors.push(`${path} is not an integer`);
      }
      return;
    }
    if (typeof value !== 'boolean') errors.push(`${path} is not a boolean`);
  };
  walk(schema, document, at);
  return { ok: errors.length === 0, errors };
}

/** The order row. */
const ORDER = O(
  [
    'orderId', 'chainId', 'generation', 'symbol', 'sleeve', 'side', 'orderType', 'reason',
    'requestedQty', 'filledQty', 'remainingQty', 'limitPriceFen', 'createdSessionIndex',
    'earliestSessionIndex', 'state',
  ],
  {
    orderId: S(), chainId: NS(), generation: I(), symbol: S(), sleeve: E('core', 'tactical'),
    side: E('buy', 'sell'), orderType: S(), reason: S(), requestedQty: I(), filledQty: I(),
    remainingQty: I(), limitPriceFen: NI(), createdSessionIndex: I(), earliestSessionIndex: I(),
    state: E('INTENT', 'RESERVED', 'SUBMITTED', 'PARTIALLY_FILLED', 'FILLED', 'CANCELLED', 'EXPIRED'),
  },
);

/** The reservation row. */
const RESERVATION = O(['reservationId', 'orderId', 'initialAmountFen', 'remainingAmountFen', 'state'], {
  reservationId: S(), orderId: S(), initialAmountFen: I(), remainingAmountFen: I(),
  state: E('ACTIVE', 'RELEASED'),
});

/** The attempt row. */
const ATTEMPT = O(
  ['attemptId', 'orderId', 'attemptNo', 'sessionIndex', 'outcome', 'reasonCode', 'requestedQty',
    'remainingBeforeQty', 'maxFillQty', 'filledQty', 'rawOpenFen'],
  {
    attemptId: S(), orderId: S(), attemptNo: I(), sessionIndex: I(),
    outcome: E('FILLED', 'PARTIAL', 'NO_FILL', 'BLOCKED'), reasonCode: NS(), requestedQty: I(),
    remainingBeforeQty: I(), maxFillQty: NI(), filledQty: I(), rawOpenFen: NI(),
  },
);

/** The fill row. */
const FILL = O(
  ['fillId', 'orderId', 'declaredChainId', 'symbol', 'sleeve', 'side', 'qty', 'rawOpenFen',
    'rawNotionalFen', 'costBps', 'costFen', 'cashDeltaFen', 'allocationIds'],
  {
    fillId: S(), orderId: S(), declaredChainId: NS(), symbol: S(), sleeve: E('core', 'tactical'),
    side: E('buy', 'sell'), qty: I(), rawOpenFen: I(), rawNotionalFen: I(), costBps: I(),
    costFen: I(), cashDeltaFen: I(), allocationIds: A(S()),
  },
);

/** The lot row. */
const LOT = O(
  ['lotId', 'symbol', 'sleeve', 'owningChainId', 'acquiredSessionIndex', 'settlesAtSessionIndex',
    'qty', 'settledQty', 'remainingRawBasisFen', 'allocatedBuyCostFen', 'realizedPnlFen'],
  {
    lotId: S(), symbol: S(), sleeve: E('core', 'tactical'), owningChainId: NS(),
    acquiredSessionIndex: I(), settlesAtSessionIndex: NI(), qty: I(), settledQty: I(),
    remainingRawBasisFen: I(), allocatedBuyCostFen: I(), realizedPnlFen: I(),
  },
);

/** The chain row. */
const CHAIN = O(
  ['chainId', 'kind', 'parentChainId', 'owningChainId', 'generation', 'symbol', 'sleeve',
    'gridLevel', 'state', 'memberLotIds', 'anchorRawFen', 'executionRealizedPnlFen',
    'ownedRealizedPnlFen'],
  {
    chainId: S(), kind: E('parent_buy', 'child_sell', 'conditional_rebuy'), parentChainId: NS(),
    owningChainId: S(), generation: I(), symbol: S(), sleeve: E('core', 'tactical'), gridLevel: I(),
    state: E('INTENT', 'RESERVED', 'SUBMITTED', 'PARTIALLY_FILLED', 'FILLED', 'CANCELLED', 'EXPIRED'),
    memberLotIds: A(S()), anchorRawFen: NI(), executionRealizedPnlFen: I(), ownedRealizedPnlFen: I(),
  },
);

/** The receivable row. */
const RECEIVABLE = O(
  ['receivableId', 'actionId', 'symbol', 'grossFen', 'taxFen', 'netFen', 'state',
    'createdSessionIndex', 'paySessionIndex', 'pendingSessionIndex', 'creditedSessionIndex'],
  {
    receivableId: S(), actionId: S(), symbol: S(), grossFen: I(), taxFen: I(), netFen: I(),
    state: E('RECEIVABLE', 'PENDING_CREDIT', 'CREDITED'), createdSessionIndex: I(),
    paySessionIndex: NI(), pendingSessionIndex: NI(), creditedSessionIndex: NI(),
  },
);

/** The liability row. */
const LIABILITY = O(['liabilityId', 'sourceId', 'amountFen', 'state'], {
  liabilityId: S(), sourceId: S(), amountFen: I(), state: E('OPEN', 'SETTLED'),
});

/** The applied-action row. */
const APPLIED_ACTION = O(
  ['actionId', 'factSha256', 'symbol', 'actionType', 'effectiveSessionIndex', 'appliedEventId'],
  {
    actionId: S(), factSha256: S(), symbol: S(), actionType: S(), effectiveSessionIndex: I(),
    appliedEventId: S(),
  },
);

/** The market-facts row. */
const MARKET_FACTS = O(
  ['sessionIndex', 'sessionFactSha256', 'symbolFactBindings', 'rawMarksFen', 'qfqSignalBindings',
    'navMarkFactIds'],
  {
    sessionIndex: I(), sessionFactSha256: S(),
    symbolFactBindings: A(O(['symbol', 'factSha256'], { symbol: S(), factSha256: S() })),
    rawMarksFen: A(O(['symbol', 'rawCloseFen'], { symbol: S(), rawCloseFen: I() })),
    qfqSignalBindings: A(O(['symbol', 'qfqCloseFen'], { symbol: S(), qfqCloseFen: I() })),
    navMarkFactIds: A(S()),
  },
);

/** The position-policy row. */
const POSITION_POLICY = O(
  ['symbol', 'lastVerifiedRawCloseFen', 'signalPeakRawFen', 'profitTier1Taken', 'profitTier2Taken',
    'liquidationGeneration'],
  {
    symbol: S(), lastVerifiedRawCloseFen: NI(), signalPeakRawFen: NI(), profitTier1Taken: B(),
    profitTier2Taken: B(), liquidationGeneration: I(),
  },
);

/** The risk-state row. */
const RISK_STATE = O(
  ['scopeId', 'localOrGlobal', 'state', 'reportingPeakFen', 'policyPeakFen', 'drawdownPpm',
    'durationCounter', 'cooldownUntilIndex', 'recoveryCounter', 'targetExposurePpm', 'scalePpm'],
  {
    scopeId: S(), localOrGlobal: E('LOCAL', 'GLOBAL'), state: S(), reportingPeakFen: I(),
    policyPeakFen: I(), drawdownPpm: I(), durationCounter: I(), cooldownUntilIndex: NI(),
    recoveryCounter: I(), targetExposurePpm: I(), scalePpm: I(),
  },
);

/** The session-close row. */
const SESSION_CLOSE = O(
  ['sessionIndex', 'sessionDate', 'preCloseStateSha256', 'priorJournalPrefixSha256', 'navFen',
    'markedCoreFen', 'markedTacticalFen', 'closedByEventId'],
  {
    sessionIndex: I(), sessionDate: S(), preCloseStateSha256: S(), priorJournalPrefixSha256: S(),
    navFen: I(), markedCoreFen: I(), markedTacticalFen: I(), closedByEventId: S(),
  },
);

/** The allocation row. */
const ALLOCATION = O(
  ['allocationId', 'lotId', 'owningChainId', 'qty', 'rawBasisFen', 'buyCostFen', 'sellCostFen',
    'realizedPnlFen', 'lotQtyAfter', 'lotBasisAfterFen', 'lotBuyCostAfterFen'],
  {
    allocationId: S(), lotId: S(), owningChainId: NS(), qty: I(), rawBasisFen: I(), buyCostFen: I(),
    sellCostFen: I(), realizedPnlFen: I(), lotQtyAfter: I(), lotBasisAfterFen: I(),
    lotBuyCostAfterFen: I(),
  },
);

/** The owning-chain delta row. */
const OWNING_CHAIN_DELTA = O(
  ['owningChainId', 'qty', 'basisFen', 'buyCostFen', 'sellCostFen', 'realizedPnlFen'],
  {
    owningChainId: S(), qty: I(), basisFen: I(), buyCostFen: I(), sellCostFen: I(),
    realizedPnlFen: I(),
  },
);

/** The lot-transform row. */
const LOT_TRANSFORM = O(
  ['lotId', 'qtyBefore', 'qtyAfter', 'settledQtyBefore', 'settledQtyAfter', 'basisBeforeFen',
    'basisAfterFen', 'buyCostBeforeFen', 'buyCostAfterFen'],
  {
    lotId: S(), qtyBefore: I(), qtyAfter: I(), settledQtyBefore: I(), settledQtyAfter: I(),
    basisBeforeFen: I(), basisAfterFen: I(), buyCostBeforeFen: I(), buyCostAfterFen: I(),
  },
);

/** The symbol fact. */
const SYMBOL_FACT = O(
  ['factId', 'symbol', 'observedAt', 'effectiveAt', 'grade', 'qfqOpenFen', 'qfqHighFen',
    'qfqLowFen', 'qfqCloseFen', 'qfqAtr20Fen', 'rawOpenFen', 'rawHighFen', 'rawLowFen',
    'rawCloseFen', 'rawVolume', 'maxFillQty', 'isSuspended', 'isSt', 'upperLimitFen',
    'lowerLimitFen', 'qfqProvenanceId', 'rawProvenanceId', 'trendValid', 'factSha256'],
  {
    factId: S(), symbol: S(), observedAt: S(), effectiveAt: S(), grade: E('A', 'B', 'C', 'U'),
    qfqOpenFen: NI(), qfqHighFen: NI(), qfqLowFen: NI(), qfqCloseFen: NI(), qfqAtr20Fen: NI(),
    rawOpenFen: NI(), rawHighFen: NI(), rawLowFen: NI(), rawCloseFen: NI(), rawVolume: NI(),
    maxFillQty: NI(), isSuspended: { k: 'bool', nul: true }, isSt: { k: 'bool', nul: true },
    upperLimitFen: NI(), lowerLimitFen: NI(), qfqProvenanceId: S(), rawProvenanceId: S(),
    trendValid: { k: 'bool', nul: true }, factSha256: S(),
  },
);

/** The company-action fact. */
const COMPANY_ACTION_FACT = O(
  ['factId', 'actionId', 'symbol', 'actionType', 'announcedAt', 'recordDate', 'exDate', 'payDate',
    'dividendPerShareFen', 'shareFactorNumerator', 'shareFactorDenominator', 'factSha256'],
  {
    factId: S(), actionId: S(), symbol: S(),
    actionType: E('CASH_DIVIDEND', 'STOCK_DIVIDEND', 'SPLIT'), announcedAt: S(), recordDate: NS(),
    exDate: NS(), payDate: NS(), dividendPerShareFen: NI(), shareFactorNumerator: NI(),
    shareFactorDenominator: NI(), factSha256: S(),
  },
);

/** The session fact. */
const SESSION_FACT = O(
  ['factId', 'sessionIndex', 'sessionDate', 'sessionCloseAt', 'isCanonicalSession', 'regime',
    'breadth20Ppm', 'breadth60Ppm', 'selectedSymbols', 'symbolWeights', 'factSha256'],
  {
    factId: S(), sessionIndex: I(), sessionDate: S(), sessionCloseAt: S(), isCanonicalSession: B(),
    regime: E('strong', 'riskOn', 'recovery', 'riskOff'), breadth20Ppm: NI(), breadth60Ppm: NI(),
    selectedSymbols: A(S()),
    symbolWeights: A(O(['symbol', 'weightPpm'], { symbol: S(), weightPpm: I() })),
    factSha256: S(),
  },
);

/** The closed payload schema of every event kind. */
export const V_EVENT_PAYLOAD_SCHEMAS: Readonly<Record<string, VSchema>> = Object.freeze({
  ENGINE_INITIALIZED: O(['initialization', 'initializationSha256'], {
    initialization: O(
      ['initialCashFen', 'orders', 'reservations', 'attempts', 'fills', 'lots', 'chains',
        'receivables', 'liabilities', 'appliedActions', 'positionPolicies', 'riskStates'],
      {
        initialCashFen: I(), orders: A(ORDER), reservations: A(RESERVATION), attempts: A(ATTEMPT),
        fills: A(FILL), lots: A(LOT), chains: A(CHAIN), receivables: A(RECEIVABLE),
        liabilities: A(LIABILITY), appliedActions: A(APPLIED_ACTION),
        positionPolicies: A(POSITION_POLICY), riskStates: A(RISK_STATE),
      },
    ),
    initializationSha256: S(),
  }),
  MARKET_FACTS_BOUND: O(
    ['sessionFactSha256', 'symbolFactBindings', 'rawMarksFen', 'qfqSignalBindings', 'navMarkFactIds'],
    {
      sessionFactSha256: S(),
      symbolFactBindings: A(O(['symbol', 'factSha256'], { symbol: S(), factSha256: S() })),
      rawMarksFen: A(O(['symbol', 'rawCloseFen'], { symbol: S(), rawCloseFen: I() })),
      qfqSignalBindings: A(O(['symbol', 'qfqCloseFen'], { symbol: S(), qfqCloseFen: I() })),
      navMarkFactIds: A(S()),
    },
  ),
  CHAIN_CREATED: O(['chain'], { chain: CHAIN }),
  CHAIN_STATE_CHANGED: O(['chainId', 'fromState', 'toState', 'reasonCode'], {
    chainId: S(), fromState: S(), toState: S(), reasonCode: S(),
  }),
  ORDER_CREATED: O(['order'], { order: ORDER }),
  RESERVATION_CREATED: O(['reservation', 'availableCashDecreaseFen'], {
    reservation: RESERVATION, availableCashDecreaseFen: I(),
  }),
  ATTEMPT_RECORDED: O(
    ['attemptId', 'orderId', 'attemptNo', 'sessionIndex', 'outcome', 'reasonCode', 'requestedQty',
      'remainingBeforeQty', 'maxFillQty', 'filledQty', 'rawOpenFen'],
    {
      attemptId: S(), orderId: S(), attemptNo: I(), sessionIndex: I(),
      outcome: E('FILLED', 'PARTIAL', 'NO_FILL', 'BLOCKED'), reasonCode: NS(), requestedQty: I(),
      remainingBeforeQty: I(), maxFillQty: NI(), filledQty: I(), rawOpenFen: NI(),
    },
  ),
  BUY_FILL_APPLIED: O(
    ['fill', 'reservationId', 'reservedCashConsumedFen', 'availableCashConsumedFen',
      'reservationReleasedFen', 'orderFilledDeltaQty', 'lotAfter'],
    {
      fill: FILL, reservationId: NS(), reservedCashConsumedFen: I(), availableCashConsumedFen: I(),
      reservationReleasedFen: I(), orderFilledDeltaQty: I(), lotAfter: LOT,
    },
  ),
  SELL_FILL_APPLIED: O(
    ['fill', 'orderFilledDeltaQty', 'cashIncreaseFen', 'allocations', 'owningChainDeltas',
      'unassignedRealizedPnlDeltaFen'],
    {
      fill: FILL, orderFilledDeltaQty: I(), cashIncreaseFen: I(), allocations: A(ALLOCATION),
      owningChainDeltas: A(OWNING_CHAIN_DELTA), unassignedRealizedPnlDeltaFen: I(),
    },
  ),
  ORDER_TERMINATED: O(
    ['orderId', 'fromState', 'toState', 'filledQty', 'expiredOrCancelledQty', 'reservationId',
      'reservationReleasedFen', 'reasonCode'],
    {
      orderId: S(), fromState: S(), toState: S(), filledQty: I(), expiredOrCancelledQty: I(),
      reservationId: NS(), reservationReleasedFen: I(), reasonCode: S(),
    },
  ),
  LOT_SETTLED: O(['lotId', 'settledQtyBefore', 'settledQtyAfter'], {
    lotId: S(), settledQtyBefore: I(), settledQtyAfter: I(),
  }),
  COMPANY_ACTION_APPLIED: O(
    ['actionId', 'factSha256', 'symbol', 'actionType', 'entitledLotIds', 'shareFactorNumerator',
      'shareFactorDenominator', 'dividendPerShareFen', 'lotTransforms', 'createdReceivable'],
    {
      actionId: S(), factSha256: S(), symbol: S(),
      actionType: E('CASH_DIVIDEND', 'STOCK_DIVIDEND', 'SPLIT'), entitledLotIds: A(S()),
      shareFactorNumerator: NI(), shareFactorDenominator: NI(), dividendPerShareFen: NI(),
      lotTransforms: A(LOT_TRANSFORM),
      createdReceivable: { ...RECEIVABLE, nul: true } as VSchema,
    },
  ),
  RECEIVABLE_TO_PENDING: O(['receivableId', 'netFen', 'fromState', 'toState'], {
    receivableId: S(), netFen: I(), fromState: E('RECEIVABLE'), toState: E('PENDING_CREDIT'),
  }),
  PENDING_CASH_CREDITED: O(['receivableId', 'netFen', 'fromState', 'toState'], {
    receivableId: S(), netFen: I(), fromState: E('PENDING_CREDIT'), toState: E('CREDITED'),
  }),
  POSITION_POLICY_CHANGED: O(['symbol', 'before', 'after', 'reasonCode'], {
    symbol: S(), before: POSITION_POLICY, after: POSITION_POLICY, reasonCode: S(),
  }),
  RISK_STATE_CHANGED: O(['scopeId', 'localOrGlobal', 'before', 'after', 'triggerKind', 'priorityRank'], {
    scopeId: S(), localOrGlobal: E('LOCAL', 'GLOBAL'), before: RISK_STATE, after: RISK_STATE,
    triggerKind: S(), priorityRank: I(),
  }),
  SESSION_CLOSED: O(
    ['sessionIndex', 'sessionDate', 'priorJournalPrefixSha256', 'preCloseStateSha256', 'navFen',
      'markedCoreFen', 'markedTacticalFen'],
    {
      sessionIndex: I(), sessionDate: S(), priorJournalPrefixSha256: S(), preCloseStateSha256: S(),
      navFen: I(), markedCoreFen: I(), markedTacticalFen: I(),
    },
  ),
});


/** The event envelope. */
export const V_EVENT_ENVELOPE_SCHEMA: VSchema = O(
  ['schemaVersion', 'eventId', 'fixtureId', 'sequence', 'previousEventSha256', 'eventSha256',
    'sessionIndex', 'sessionDate', 'kind', 'sourceFactIds', 'payload'],
  {
    schemaVersion: S(), eventId: S(), fixtureId: S(), sequence: I(), previousEventSha256: S(),
    eventSha256: S(), sessionIndex: I(), sessionDate: S(), kind: S(), sourceFactIds: A(S()),
    payload: { k: 'any' },
  },
);

/** The projected state. */
export const V_STATE_SCHEMA: VSchema = O(
  ['schemaVersion', 'fixtureId', 'armId', 'cellId', 'lastSequence', 'lastEventSha256',
    'lastClosedSessionIndex', 'availableCashFen', 'reservedCashFen', 'pendingCashCreditFen',
    'receivablesFen', 'liabilitiesFen', 'unassignedRealizedPnlFen', 'cumulativeCostFen', 'orders',
    'reservations', 'attempts', 'fills', 'lots', 'chains', 'receivables', 'liabilities',
    'appliedActions', 'marketFacts', 'positionPolicies', 'riskStates', 'sessionCloses'],
  {
    schemaVersion: S(), fixtureId: S(), armId: S(), cellId: S(), lastSequence: I(),
    lastEventSha256: S(), lastClosedSessionIndex: I(), availableCashFen: I(), reservedCashFen: I(),
    pendingCashCreditFen: I(), receivablesFen: I(), liabilitiesFen: I(),
    unassignedRealizedPnlFen: I(), cumulativeCostFen: I(), orders: A(ORDER),
    reservations: A(RESERVATION), attempts: A(ATTEMPT), fills: A(FILL), lots: A(LOT),
    chains: A(CHAIN), receivables: A(RECEIVABLE), liabilities: A(LIABILITY),
    appliedActions: A(APPLIED_ACTION), marketFacts: A(MARKET_FACTS),
    positionPolicies: A(POSITION_POLICY), riskStates: A(RISK_STATE),
    sessionCloses: A(SESSION_CLOSE),
  },
);

/** The final-state bundle. */
export const V_FINAL_STATE_BUNDLE_SCHEMA: VSchema = O(
  ['schemaVersion', 'stageId', 'attempt', 'fixtures'],
  {
    schemaVersion: S(),
    stageId: S(),
    attempt: S(),
    fixtures: A(O(['fixtureId', 'finalState'], { fixtureId: S(), finalState: V_STATE_SCHEMA })),
  },
);

/** The session-state bundle. */
export const V_SESSION_STATE_BUNDLE_SCHEMA: VSchema = O(
  ['schemaVersion', 'stageId', 'attempt', 'fixtures'],
  {
    schemaVersion: S(),
    stageId: S(),
    attempt: S(),
    fixtures: A(
      O(['fixtureId', 'sessionStateSha256s'], { fixtureId: S(), sessionStateSha256s: A(S()) }),
    ),
  },
);

/** The E2 fixture. */
export const V_FIXTURE_SCHEMA: VSchema = O(
  ['schemaVersion', 'fixtureId', 'sourceFixturePath', 'sourceFixtureSha256', 'armId', 'cellId',
    'depthProfileId', 'durationPolicyId', 'costSliceId', 'initialization', 'sessions'],
  {
    schemaVersion: S(), fixtureId: S(), sourceFixturePath: S(), sourceFixtureSha256: S(),
    armId: S(), cellId: S(), depthProfileId: S(), durationPolicyId: S(), costSliceId: S(),
    initialization: O(
      ['initialCashFen', 'orders', 'reservations', 'attempts', 'fills', 'lots', 'chains',
        'receivables', 'liabilities', 'appliedActions', 'positionPolicies', 'riskStates'],
      {
        initialCashFen: I(), orders: A(ORDER), reservations: A(RESERVATION), attempts: A(ATTEMPT),
        fills: A(FILL), lots: A(LOT), chains: A(CHAIN), receivables: A(RECEIVABLE),
        liabilities: A(LIABILITY), appliedActions: A(APPLIED_ACTION),
        positionPolicies: A(POSITION_POLICY), riskStates: A(RISK_STATE),
      },
    ),
    sessions: A(
      O(
        ['sessionIndex', 'sessionDate', 'isCanonicalSession', 'sessionCloseAt', 'sessionFact',
          'symbolFacts', 'companyActionFacts', 'expectedVectorId'],
        {
          sessionIndex: I(), sessionDate: S(), isCanonicalSession: B(), sessionCloseAt: S(),
          sessionFact: SESSION_FACT, symbolFacts: A(SYMBOL_FACT),
          companyActionFacts: A(COMPANY_ACTION_FACT), expectedVectorId: S(),
        },
      ),
    ),
  },
);

/** The root artifact of one root. */
export const V_ROOT_ARTIFACT_SCHEMA: VSchema = O(
  ['schemaVersion', 'stageId', 'attempt', 'fixtureManifestSha256', 'sourceClosureSha256',
    'permissions', 'counts', 'journal', 'finalState', 'sessionStateSha256s', 'limitations'],
  {
    schemaVersion: S(), stageId: S(), attempt: S(), fixtureManifestSha256: S(),
    sourceClosureSha256: S(), permissions: { k: 'map', v: 'bool' }, counts: { k: 'map', v: 'num' },
    journal: A(
      O(
        ['fixtureId', 'sourceFixtureSha256', 'sourceFileSha256', 'sessionCount', 'eventCount',
          'events'],
        {
          fixtureId: S(), sourceFixtureSha256: S(), sourceFileSha256: S(), sessionCount: I(),
          eventCount: I(), events: A(V_EVENT_ENVELOPE_SCHEMA),
        },
      ),
    ),
    finalState: A(O(['fixtureId', 'finalState'], { fixtureId: S(), finalState: V_STATE_SCHEMA })),
    sessionStateSha256s: A(
      O(['fixtureId', 'sessionStateSha256s'], { fixtureId: S(), sessionStateSha256s: A(S()) }),
    ),
    limitations: A(S()),
  },
);

/** The verification report. */
export const V_VERIFICATION_REPORT_SCHEMA: VSchema = O(
  ['schemaVersion', 'stageId', 'attempt', 'status', 'observedFixtureIds', 'expectedEventCount',
    'observedEventCount', 'verifiedBoundaryCount', 'failedCheckIds', 'checks', 'hashes',
    'permissions'],
  {
    schemaVersion: { k: 'str', enum: ['fams.elg-e2.verification-report.v1'] },
    stageId: S(), attempt: S(), status: S(), observedFixtureIds: A(S()),
    expectedEventCount: I(), observedEventCount: I(), verifiedBoundaryCount: I(),
    failedCheckIds: A(S()),
    checks: A(
      O(['checkId', 'name', 'ok', 'detail'], {
        checkId: S(), name: S(), ok: B(), detail: S(),
      }),
    ),
    hashes: { k: 'map', v: 'str' }, permissions: { k: 'map', v: 'bool' },
  },
);

/** The candidate report. */
export const V_CANDIDATE_REPORT_SCHEMA: VSchema = O(
  ['schemaVersion', 'stageId', 'attempt', 'status', 'changedFiles', 'boundAuthorityFiles',
    'commands', 'counts', 'hashes', 'failedCheckIds', 'limitations', 'forbiddenActionCounters',
    'nextGate'],
  {
    schemaVersion: S(), stageId: S(), attempt: S(), status: S(), changedFiles: A(S()),
    boundAuthorityFiles: A(S()),
    commands: A(
      O(
        ['ordinal', 'command', 'startedAt', 'finishedAt', 'exitCode', 'signal', 'timedOut',
          'stdoutSha256', 'stderrSha256', 'sourceTreeSha256', 'workRootIdentity'],
        {
          ordinal: I(), command: S(), startedAt: S(), finishedAt: S(), exitCode: NI(), signal: NS(),
          timedOut: B(), stdoutSha256: S(), stderrSha256: S(), sourceTreeSha256: S(),
          workRootIdentity: S(),
        },
      ),
    ),
    counts: { k: 'map', v: 'num' }, hashes: { k: 'map', v: 'str' }, failedCheckIds: A(S()),
    limitations: A(S()), forbiddenActionCounters: { k: 'map', v: 'num' }, nextGate: S(),
  },
);

/** The command evidence. */
export const V_COMMAND_EVIDENCE_SCHEMA: VSchema = O(
  ['schemaVersion', 'stageId', 'attempt', 'status', 'timeoutMs', 'sourceTreeSha256', 'commandCount',
    'commands'],
  {
    schemaVersion: S(), stageId: S(), attempt: S(), status: E('COMPLETED', 'BLOCKED'), timeoutMs: I(),
    sourceTreeSha256: S(), commandCount: I(),
    commands: A(
      O(
        ['ordinal', 'command', 'startedAt', 'finishedAt', 'exitCode', 'signal', 'timedOut',
          'stdoutSha256', 'stderrSha256', 'sourceTreeSha256', 'workRootIdentity'],
        {
          ordinal: I(), command: S(), startedAt: S(), finishedAt: S(), exitCode: NI(), signal: NS(),
          timedOut: B(), stdoutSha256: S(), stderrSha256: S(), sourceTreeSha256: S(),
          workRootIdentity: S(),
        },
      ),
    ),
  },
);

/** The hand vector row of the fixture manifest. */
const HAND_VECTOR = O(
  [
    'fixtureId', 'sessionIndex', 'expectedEventKinds', 'expectedEventIds', 'expectedEventCount',
    'expectedPreCloseStateSha256', 'expectedOrderCount', 'expectedFillCount', 'expectedLotCount',
    'expectedEventId',
  ],
  {
    fixtureId: S(),
    sessionIndex: I(),
    expectedEventKinds: A(S()),
    expectedEventIds: A(S()),
    expectedEventCount: I(),
    expectedPreCloseStateSha256: S(),
    expectedOrderCount: I(),
    expectedFillCount: I(),
    expectedLotCount: I(),
    expectedEventId: S(),
  },
);

/** The fixture manifest row of the fixture manifest. */
const FIXTURE_MANIFEST_ROW = O(
  [
    'fixtureId', 'sourceFixturePath', 'sourceFixtureSha256', 'armId', 'cellId', 'depthProfileId',
    'durationPolicyId', 'costSliceId', 'sessionCount', 'canonicalSessionCount',
    'companyActionCount', 'expectedVectorIds', 'handVectors',
  ],
  {
    fixtureId: S(),
    sourceFixturePath: S(),
    sourceFixtureSha256: S(),
    armId: S(),
    cellId: S(),
    depthProfileId: S(),
    durationPolicyId: S(),
    costSliceId: S(),
    sessionCount: I(),
    canonicalSessionCount: I(),
    companyActionCount: I(),
    expectedVectorIds: A(S()),
    handVectors: A(HAND_VECTOR),
  },
);

/** The fixture manifest. */
export const V_FIXTURE_MANIFEST_SCHEMA: VSchema = O(
  [
    'schemaVersion', 'stageId', 'attempt', 'contractSha256', 'diagnosticRoot', 'diagnosticFiles',
    'fixtureCount', 'fixtures',
  ],
  {
    schemaVersion: S(),
    stageId: S(),
    attempt: S(),
    contractSha256: S(),
    diagnosticRoot: S(),
    diagnosticFiles: A(O(['path', 'sha256'], { path: S(), sha256: S() })),
    fixtureCount: I(),
    fixtures: A(FIXTURE_MANIFEST_ROW),
  },
);


/** The engine contract schema. */
export const V_ENGINE_CONTRACT_SCHEMA: VSchema = O(
  [
    'schemaVersion', 'stageId', 'attempt', 'contractSha256', 'fixtureSchemaSha256', 'initialCashFen',
    'buyLotSize', 'costSliceBps', 'eventKinds', 'sessionEventOrder', 'transitionOwnership',
    'conservationFormula', 'canonicalRules', 'identityRules', 'fixtureConversionRules',
    'companyActionRules', 'settlementRules', 'chainRules', 'decisionPriority', 'regimeBudgetPpm',
    'riskConstants', 'positionConstants', 'gridConstants', 'permissions', 'permissionKeys',
    'limitations',
  ],
  {
    schemaVersion: S(),
    stageId: S(),
    attempt: S(),
    contractSha256: S(),
    fixtureSchemaSha256: S(),
    initialCashFen: I(),
    buyLotSize: I(),
    costSliceBps: { k: 'map', v: 'num' },
    eventKinds: A(S()),
    sessionEventOrder: A(S()),
    transitionOwnership: { k: 'map', v: 'str[]' },
    conservationFormula: S(),
    canonicalRules: A(S()),
    identityRules: A(S()),
    fixtureConversionRules: A(S()),
    companyActionRules: A(S()),
    settlementRules: A(S()),
    chainRules: A(S()),
    decisionPriority: A(S()),
    regimeBudgetPpm: { k: 'map', v: 'num' },
    riskConstants: { k: 'map', v: 'num' },
    positionConstants: { k: 'map', v: 'num' },
    gridConstants: { k: 'map', v: 'num' },
    permissions: { k: 'map', v: 'bool' },
    permissionKeys: A(S()),
    limitations: A(S()),
  },
);

/** The input manifest schema. */
export const V_INPUT_MANIFEST_SCHEMA: VSchema = O(
  [
    'schemaVersion', 'stageId', 'attempt', 'authority', 'diagnosticFixtures', 'legacyPublication',
    'fixtureManifestSha256', 'commandEvidenceSha256', 'implementationOwner', 'nextGate',
  ],
  {
    schemaVersion: S(),
    stageId: S(),
    attempt: S(),
    authority: { k: 'map', v: 'str' },
    diagnosticFixtures: A(O(['path', 'sha256'], { path: S(), sha256: S() })),
    legacyPublication: A(O(['path', 'sha256'], { path: S(), sha256: S() })),
    fixtureManifestSha256: S(),
    commandEvidenceSha256: S(),
    implementationOwner: S(),
    nextGate: S(),
  },
);

/** The source closure row. */
export const V_SOURCE_CLOSURE_SCHEMA: VSchema = O(['closure', 'files', 'treeSha256'], {
  closure: E('producer', 'verifier', 'publication'),
  files: A(O(['path', 'sha256'], { path: S(), sha256: S() })),
  treeSha256: S(),
});

/** The source closures. */
export const V_SOURCE_CLOSURES_SCHEMA: VSchema = O(
  ['schemaVersion', 'stageId', 'attempt', 'disjoint', 'sharedImportAllowlist', 'producer',
    'verifier', 'publication', 'note'],
  {
    schemaVersion: S(), stageId: S(), attempt: S(), disjoint: B(), sharedImportAllowlist: A(S()),
    producer: V_SOURCE_CLOSURE_SCHEMA, verifier: V_SOURCE_CLOSURE_SCHEMA,
    publication: V_SOURCE_CLOSURE_SCHEMA, note: S(),
  },
);

/** The dual-root report. */
export const V_DUAL_ROOT_REPORT_SCHEMA: VSchema = O(
  ['schemaVersion', 'stageId', 'attempt', 'rootA', 'rootB', 'comparedFiles', 'identical',
    'differingFiles', 'note'],
  {
    schemaVersion: S(), stageId: S(), attempt: S(), rootA: S(), rootB: S(),
    comparedFiles: A(S()), identical: B(), differingFiles: A(S()), note: S(),
  },
);

/** The legacy regression report. */
export const V_LEGACY_REGRESSION_SCHEMA: VSchema = O(
  ['schemaVersion', 'stageId', 'attempt', 'suite', 'role', 'caseCount', 'failureCount', 'summary',
    'passed', 'note'],
  {
    schemaVersion: S(), stageId: S(), attempt: S(), suite: S(), role: S(), caseCount: I(),
    failureCount: I(), summary: S(), passed: B(), note: S(),
  },
);

/** The falsification matrix report. */
export const V_FALSIFICATION_MATRIX_SCHEMA: VSchema = O(
  ['schemaVersion', 'stageId', 'attempt', 'coveredRows', 'unitCaseCount', 'falsificationCaseCount',
    'caseCount', 'failureCount', 'unit', 'falsification'],
  {
    schemaVersion: S(), stageId: S(), attempt: S(), coveredRows: A(I()), unitCaseCount: I(),
    falsificationCaseCount: I(), caseCount: I(), failureCount: I(), unit: { k: 'any' },
    falsification: { k: 'any' },
  },
);

/** Validate the payload of one event against the closed schema of its kind. */
export function validateEventPayload(kind: string, payload: unknown): VSchemaResult {
  const schema = V_EVENT_PAYLOAD_SCHEMAS[kind];
  if (schema === undefined) {
    return { ok: false, errors: [`the event kind ${kind} has no declared payload schema`] };
  }
  return validateClosed(schema, payload);
}
