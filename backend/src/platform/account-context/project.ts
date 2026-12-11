import {
  assignmentSchema, decimal, fail, snapshotSchema, units,
  type Assignment, type Snapshot,
} from './contracts.js';

export function projectAccount(snapshot: Snapshot, assignment: Assignment | null): {
  snapshot: Snapshot;
  allocations: Assignment['allocations'];
  unallocated: Array<{ holdingId: string; quantity: string }>;
  blockers: string[];
} {
  // Authentication/ownership is supplied by the caller; projection performs no I/O.
  const parsedSnapshot = snapshotSchema.parse(snapshot);
  const parsedAssignment = assignment === null ? null : assignmentSchema.parse(assignment);
  const holdings = new Map(parsedSnapshot.holdings.map((holding) => [holding.holdingId, holding]));
  const allocated = new Map<string, bigint>();
  const allocations = parsedAssignment?.allocations ?? [];

  if (parsedAssignment !== null && parsedAssignment.sourceSnapshotId !== parsedSnapshot.snapshotId) {
    fail('SNAPSHOT_MISMATCH');
  }
  for (const slice of allocations) {
    if (slice.accountId !== parsedSnapshot.accountId) fail('ACCOUNT_MISMATCH');
    const holding = holdings.get(slice.holdingId);
    if (!holding) fail('HOLDING_NOT_FOUND');
    if (slice.expectedHoldingVersion !== holding.version) fail('VERSION_CONFLICT');
    const quantity = (allocated.get(slice.holdingId) ?? 0n) + units(slice.allocatedQuantity);
    if (quantity > units(holding.quantity)) fail('SLICE_OVERALLOCATED');
    allocated.set(slice.holdingId, quantity);
  }

  const blockers: string[] = [];
  if (parsedSnapshot.confirmedInputReceiptRef === null) blockers.push('SNAPSHOT_NOT_CONFIRMED');
  if (parsedAssignment === null) blockers.push('ASSIGNMENT_REQUIRED');
  if (parsedSnapshot.cash.availableAmount === null) blockers.push('CASH_AVAILABLE_UNKNOWN');
  if (parsedSnapshot.cash.frozenAmount === null) blockers.push('CASH_FROZEN_UNKNOWN');
  if (parsedSnapshot.cash.inTransitAmount === null) blockers.push('CASH_IN_TRANSIT_UNKNOWN');
  for (const holding of parsedSnapshot.holdings) {
    if (holding.sellableQuantity === null) blockers.push(`SELLABLE_QUANTITY_UNKNOWN:${holding.holdingId}`);
    if (holding.frozenQuantity === null) blockers.push(`FROZEN_QUANTITY_UNKNOWN:${holding.holdingId}`);
  }
  for (const order of parsedSnapshot.pendingOrders) {
    if (order.quantity === null) blockers.push(`PENDING_QUANTITY_UNKNOWN:${order.orderId}`);
    if (order.amount === null) blockers.push(`PENDING_AMOUNT_UNKNOWN:${order.orderId}`);
  }

  return {
    snapshot: parsedSnapshot,
    allocations,
    unallocated: parsedSnapshot.holdings.map((holding) => ({
      holdingId: holding.holdingId,
      quantity: decimal(units(holding.quantity) - (allocated.get(holding.holdingId) ?? 0n)),
    })),
    blockers,
  };
}
