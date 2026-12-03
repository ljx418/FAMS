import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ReleaseError, type ReadRequest } from './contracts.js';
import { validateRelease, assertUnchanged, exactEqual, type SyntheticReadProbe } from './validate.js';
import { buildReadDTO } from './readiness.js';

export function readRelease(request: ReadRequest, now = new Date(), syntheticProbe?: SyntheticReadProbe) {
  const verified = validateRelease(request, now, syntheticProbe);
  const dto = buildReadDTO(verified.result, request.anchor);
  if (!exactEqual(dto, verified.expectedProjection)) throw new ReleaseError('IDENTITY_MISMATCH');
  assertUnchanged(verified);
  return {
    dto,
    runtime: {
      observedAt: now.toISOString(), consumptionAuthorizationValidNow: true,
      qualificationCurrentlyExpired: dto.qualificationValidUntil !== null && Date.parse(dto.qualificationValidUntil) <= now.getTime(),
      inputTreeSha256: verified.inputTreeSha256,
    },
  };
}

// link is atomic and refuses existing destinations, unlike POSIX rename's overwrite semantics.
export function publishExclusive(output: string, value: unknown): void {
  const directory = path.dirname(output);
  const temporary = path.join(directory, `.p1-${randomUUID()}.tmp`);
  let created = false;
  try {
    const fd = fs.openSync(temporary, 'wx', 0o600); created = true;
    try { fs.writeFileSync(fd, `${JSON.stringify(value, null, 2)}\n`); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.linkSync(temporary, output);
    const parent = fs.openSync(directory, fs.constants.O_RDONLY);
    try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
  } catch (error) {
    throw new ReleaseError((error as NodeJS.ErrnoException).code === 'EEXIST' ? 'OUTPUT_EXISTS' : 'IO_FAILURE');
  } finally { if (created) fs.unlinkSync(temporary); }
}
