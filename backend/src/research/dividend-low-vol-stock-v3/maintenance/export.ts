import { createHash } from 'node:crypto';
import { canonicalJson, type HealthDecision, type MaintenanceVersion } from './contracts.js';

export interface MaintenanceAuditPacket {
  schemaVersion: 'dlv3.maintenance-audit-packet.v1';
  catalog: MaintenanceVersion[];
  health: HealthDecision[];
  capabilities: { production: false; scheduler: false; mcp: false; broker: false; orders: false; capital: false };
  contentHash: string;
}

export function buildAuditPacket(catalog: MaintenanceVersion[], health: HealthDecision[]): MaintenanceAuditPacket {
  const payload = {
    schemaVersion: 'dlv3.maintenance-audit-packet.v1' as const,
    catalog: [...catalog].sort((left, right) => left.versionId.localeCompare(right.versionId)),
    health: [...health].sort((left, right) => left.versionId.localeCompare(right.versionId)),
    capabilities: { production: false as const, scheduler: false as const, mcp: false as const, broker: false as const, orders: false as const, capital: false as const },
  };
  return { ...payload, contentHash: createHash('sha256').update(canonicalJson(payload)).digest('hex') };
}

