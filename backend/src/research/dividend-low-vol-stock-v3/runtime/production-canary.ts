import { Stage9aError } from './contracts.js';
import { type ForwardSnapshotAuthority, parseForwardSnapshotAuthorityRequest, type ForwardSnapshotAuthorityRequest } from './production-authority.js';

export const H1A2_MANIFEST_SHA256 = '2d7c1310a4ff40fc3159e092bd7d63ea461c41ac498bfe12ba27b523b1b5ce16';
export const H1A2_SEAL_SHA256 = '6252bdf91bc2c6cb36095f4eec6f7a058d7dec4f0a619a7a9e36e35ece44bb0d';
export const H1A2_RECEIPT_SHA256 = '411a1e4b9f52c52c645f796853b903e20ede20c45653b73461481de4905cc323';

export function assertValidateOnlyCanaryArgs(argv: readonly string[]): void {
  const forbidden = argv.find((arg) => ['--execute', '--production', '--write', '--enable-scheduler'].includes(arg));
  if (forbidden) throw new Stage9aError('STAGE9B_CANARY_VALIDATE_ONLY', `${forbidden} is forbidden in the code-only canary`);
}

export function assertH1a2Receipt(receipt: Record<string, unknown>): void {
  if (receipt['status'] !== 'H1A2_STALE_LOCK_ARCHIVED') throw new Stage9aError('STAGE9B_H1A2_RECEIPT_INVALID', 'H1-A.2 receipt status is not accepted');
  const post = receipt['postconditions'] as Record<string, unknown> | undefined;
  const archived = receipt['archivedLock'] as Record<string, unknown> | undefined;
  if (post?.['postArchiveHostScanComplete'] !== true || post?.['postArchiveHolderCount'] !== 0 || post?.['productionDatabaseIdentityUnchanged'] !== true) throw new Stage9aError('STAGE9B_H1A2_RECEIPT_INVALID', 'H1-A.2 postconditions are incomplete');
  if (archived?.['sha256'] !== '2da14b2c41a6a96fbf3876d137961b5a34325870772a242a620c74944674af98') throw new Stage9aError('STAGE9B_H1A2_RECEIPT_INVALID', 'archived lock identity is not frozen');
}

export async function validateCodeOnlyCanary(input: {
  argv: readonly string[];
  request: ForwardSnapshotAuthorityRequest;
  receipt: Record<string, unknown>;
  receiptSha256: string;
  authority: ForwardSnapshotAuthority;
}): Promise<Record<string, unknown>> {
  assertValidateOnlyCanaryArgs(input.argv);
  if (input.receiptSha256 !== H1A2_RECEIPT_SHA256) throw new Stage9aError('STAGE9B_H1A2_RECEIPT_INVALID', 'H1-A.2 receipt bytes do not match the frozen identity');
  assertH1a2Receipt(input.receipt);
  const request = parseForwardSnapshotAuthorityRequest(input.request as unknown as Record<string, unknown>);
  try {
    await input.authority.build(request);
    return { status: 'READY_FOR_SEPARATE_ACTIVATION_AUTHORIZATION', validateOnly: true, productionDatabaseOpens: 0, productionDatabaseWrites: 0 };
  } catch (error) {
    if (error instanceof Stage9aError && ['STAGE9B_BLOCKED_DATA', 'STAGE9B_HOLDOUT_FORBIDDEN'].includes(error.code)) {
      return { status: 'BLOCKED_DATA', code: error.code, message: error.message, validateOnly: true, productionDatabaseOpens: 0, productionDatabaseWrites: 0 };
    }
    throw error;
  }
}
