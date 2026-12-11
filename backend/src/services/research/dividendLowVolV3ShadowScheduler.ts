import { createHash } from 'node:crypto';

import { prisma } from '../../db/prisma.js';
import { Stage9aError, type Clock } from '../../research/dividend-low-vol-stock-v3/runtime/contracts.js';
import { GATE9B_RELEASE_AUDIT_HASH } from '../../research/dividend-low-vol-stock-v3/runtime/production-authority.js';
import { configuredDividendLowVolV3RuntimeService, type DividendLowVolV3RuntimeService } from './dividendLowVolV3RuntimeService.js';

export const DLV3_SHADOW_SCHEDULER_NAME = 'dlv3-forward-shadow-v3';
export const DLV3_SHADOW_SCHEDULER_TIMEZONE = 'Asia/Shanghai';
export const DLV3_SHADOW_SCHEDULER_SLOT = '16:30';

interface SchedulerLogger { info(value: unknown, message?: string): void; error(value: unknown, message?: string): void }
export interface ShadowSchedulerLeaseStore {
  acquire(input: { leaseId: string; owner: string; now: Date; expiresAt: Date }): Promise<boolean>;
  release(input: { leaseId: string; owner: string; now: Date; result: Record<string, unknown> }): Promise<void>;
}

export class PrismaShadowSchedulerLeaseStore implements ShadowSchedulerLeaseStore {
  async acquire(input: { leaseId: string; owner: string; now: Date; expiresAt: Date }): Promise<boolean> {
    await prisma.schedulerLease.upsert({ where: { name: DLV3_SHADOW_SCHEDULER_NAME }, create: { name: DLV3_SHADOW_SCHEDULER_NAME }, update: {} });
    const changed = await prisma.schedulerLease.updateMany({
      where: { name: DLV3_SHADOW_SCHEDULER_NAME, OR: [{ leaseOwner: null }, { leaseExpiresAt: null }, { leaseExpiresAt: { lte: input.now } }] },
      data: { leaseOwner: input.owner, leaseExpiresAt: input.expiresAt, heartbeatAt: input.now },
    });
    return changed.count === 1;
  }
  async release(input: { leaseId: string; owner: string; now: Date; result: Record<string, unknown> }): Promise<void> {
    await prisma.schedulerLease.updateMany({ where: { name: DLV3_SHADOW_SCHEDULER_NAME, leaseOwner: input.owner }, data: { leaseOwner: null, leaseExpiresAt: null, heartbeatAt: input.now, lastRunAt: input.now, lastResultJson: JSON.stringify({ slotId: input.leaseId, ...input.result }) } });
  }
}

interface SchedulerConfig {
  enabled: boolean;
  userId: string;
  instanceId: string;
  workerId: string;
  releaseAuditHash: string;
}

const configured = (): SchedulerConfig => ({
  enabled: process.env['DLV3_GATE9B_SHADOW_SCHEDULER_ENABLED'] === 'true',
  userId: process.env['DLV3_GATE9B_USER_ID']?.trim() ?? '',
  instanceId: process.env['DLV3_GATE9B_INSTANCE_ID']?.trim() ?? '',
  workerId: process.env['DLV3_GATE9B_SCHEDULER_WORKER_ID']?.trim() ?? '',
  releaseAuditHash: process.env['DLV3_STAGE9A_RELEASE_AUDIT_HASH']?.trim() ?? GATE9B_RELEASE_AUDIT_HASH,
});

const shanghaiDay = (now: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: DLV3_SHADOW_SCHEDULER_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
const shanghaiParts = (now: Date): { weekday: string; hour: number; minute: number } => {
  const formatter = new Intl.DateTimeFormat('en-US', { timeZone: DLV3_SHADOW_SCHEDULER_TIMEZONE, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const parts = Object.fromEntries(formatter.formatToParts(now).map((part) => [part.type, part.value]));
  return { weekday: parts['weekday'] ?? '', hour: Number(parts['hour']), minute: Number(parts['minute']) };
};

export class DividendLowVolV3ShadowScheduler {
  private timer: NodeJS.Timeout | null = null;
  private lastResult: Record<string, unknown> | null = null;
  constructor(
    private readonly config: SchedulerConfig = configured(),
    private readonly runtime: DividendLowVolV3RuntimeService = configuredDividendLowVolV3RuntimeService(),
    private readonly leases: ShadowSchedulerLeaseStore = new PrismaShadowSchedulerLeaseStore(),
    private readonly clock: Clock = { now: () => new Date() },
  ) {}

  getStatus(): Record<string, unknown> {
    return { name: DLV3_SHADOW_SCHEDULER_NAME, enabled: this.config.enabled, running: this.timer !== null, timezone: DLV3_SHADOW_SCHEDULER_TIMEZONE, slot: DLV3_SHADOW_SCHEDULER_SLOT, lastResult: this.lastResult };
  }

  start(logger: SchedulerLogger): Record<string, unknown> {
    if (!this.config.enabled) return this.getStatus();
    this.assertConfigured();
    if (!this.timer) this.timer = setInterval(() => { void this.runDue().catch((error) => logger.error(error, `${DLV3_SHADOW_SCHEDULER_NAME} failed closed`)); }, 60_000);
    logger.info(this.getStatus(), `${DLV3_SHADOW_SCHEDULER_NAME} started`);
    return this.getStatus();
  }

  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = null; }

  async runDue(): Promise<Record<string, unknown>> {
    this.assertConfigured();
    const now = this.clock.now();
    const local = shanghaiParts(now);
    if (['Sat', 'Sun'].includes(local.weekday) || local.hour !== 16 || local.minute !== 30) return { status: 'NOT_DUE', at: now.toISOString() };
    return this.runOnce(now);
  }

  async runOnce(now = this.clock.now()): Promise<Record<string, unknown>> {
    this.assertConfigured();
    const day = shanghaiDay(now);
    const leaseId = createHash('sha256').update(`${DLV3_SHADOW_SCHEDULER_NAME}|${this.config.userId}|${this.config.instanceId}|${day}`).digest('hex');
    const acquired = await this.leases.acquire({ leaseId, owner: this.config.workerId, now, expiresAt: new Date(now.getTime() + 10 * 60_000) });
    if (!acquired) return { status: 'LEASE_NOT_ACQUIRED', day };
    let outcome: Record<string, unknown> = { status: 'FAILED_CLOSED', day };
    try {
      const scheduledAsOf = `${day}T08:30:00.000Z`;
      const created = await this.runtime.createAuthorizedShadowRun({ userId: this.config.userId, releaseAuditHash: this.config.releaseAuditHash, instanceId: this.config.instanceId, asOf: scheduledAsOf }, 'scheduler');
      const result = await this.runtime.executeAuthorizedShadowRun(this.config.userId, String(created['id']));
      outcome = { status: 'COMPLETED_SHADOW', day, operationId: result['operationId'] };
      return this.lastResult = outcome;
    } catch (error) {
      if (error instanceof Stage9aError && ['STAGE9B_BLOCKED_DATA', 'STAGE9B_HOLDOUT_FORBIDDEN'].includes(error.code)) {
        outcome = { status: 'BLOCKED_DATA', code: error.code, day };
        return this.lastResult = outcome;
      }
      outcome = { status: 'FAILED_CLOSED', day, error: error instanceof Error ? error.message : String(error) };
      throw error;
    } finally { await this.leases.release({ leaseId, owner: this.config.workerId, now: this.clock.now(), result: outcome }); }
  }

  private assertConfigured(): void {
    if (!this.config.enabled) throw new Stage9aError('STAGE9B_SCHEDULER_DISABLED', 'dedicated scheduler is disabled by default');
    if (this.config.releaseAuditHash !== GATE9B_RELEASE_AUDIT_HASH) throw new Stage9aError('STAGE9B_UPSTREAM_MISMATCH', 'scheduler release is not pinned');
    if (![this.config.userId, this.config.instanceId, this.config.workerId].every((value) => value && !value.includes('*'))) throw new Stage9aError('STAGE9B_SCOPE_REQUIRED', 'scheduler requires exact user, instance, and worker identities');
  }
}

export const dividendLowVolV3ShadowScheduler = new DividendLowVolV3ShadowScheduler();
