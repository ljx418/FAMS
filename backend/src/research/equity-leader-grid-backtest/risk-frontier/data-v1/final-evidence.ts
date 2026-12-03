/** Bind post-publication reports and the FINAL prepaid journal without a hash cycle. */
import { createHash } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, readdirSync, writeSync } from 'node:fs';
import { resolve } from 'node:path';
import { assertDescriptorMatchesPath, fsyncDirectory, fsyncFd, openCreateExclusiveNoFollow } from '../publication/fs-guard.js';
import { Phase31DiskBudget } from './budget.js';
import { Phase31ContractError, phase31CanonicalBytes, phase31CanonicalDigest } from './contracts.js';
import { phase31PhysicalFileSha256, phase31ReadBoundedText } from './io.js';

const RECEIPT_BOUND = 128 * 1024;
const PREPAID_FINAL_WRITE_BOUND = 512 * 1024;
export function phase31JobFootprint(root: string, excludeReceipt = false): { files: number; directories: number; symlinks: number; logicalBytes: number; inventorySha256: string } {
  let files = 0, directories = 0, symlinks = 0, logicalBytes = 0;
  const hash = createHash('sha256');
  const walk = (directory: string, prefix: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const path = resolve(directory, name), relative = `${prefix}${name}`;
      if (excludeReceipt && relative === 'final-run-evidence.json') continue;
      const stat = lstatSync(path, { bigint: true });
      if (stat.isDirectory()) { directories += 1; walk(path, relative + '/'); }
      else if (stat.isFile() || stat.isSymbolicLink()) {
        const size = Number(stat.size);
        if (!Number.isSafeInteger(size) || !Number.isSafeInteger(logicalBytes + size)) throw new Phase31ContractError('footprint', 'unsafe file byte count');
        logicalBytes += size;
        if (stat.isSymbolicLink()) symlinks += 1; else files += 1;
        hash.update(`${relative}|${stat.isSymbolicLink() ? 'symlink' : 'file'}|${size}\n`);
      } else throw new Phase31ContractError('footprint', `unsupported object ${relative}`);
    }
  };
  walk(root, '');
  return { files, directories, symlinks, logicalBytes, inventorySha256: hash.digest('hex') };
}

/** Must be the last persistent write of the driver. The receipt is pending external acceptance. */
export function phase31WriteFinalEvidence(input: {
  root: string; budget: Phase31DiskBudget; nativeRoot: string;
  publishedPath: string; payloadTreeHash: string; contextSha256: string;
  reportPaths: readonly string[]; commands: unknown; permissions: Readonly<Record<string, boolean>>;
}): { path: string; sha256: string } {
  const permissionNames = ['network', 'productionDatabase', 'productionServices', 'performance', 'api', 'frontend', 'scheduler', 'mcp', 'brokerOrder', 'capital', 'deployment'].sort();
  if (Object.keys(input.permissions).sort().join(',') !== permissionNames.join(',') || Object.values(input.permissions).some((value) => value !== false)) throw new Phase31ContractError('final-evidence', 'permissions are not the eleven false capabilities');
  const reportRows = [...new Set(input.reportPaths)].sort().map((path) => {
    if (path.startsWith('/') || path.split('/').some((part) => part === '..' || part === '' || part === '.')) throw new Phase31ContractError('final-evidence', 'report path escapes root');
    const absolute = resolve(input.root, path);
    return { path, bytes: Number(lstatSync(absolute, { bigint: true }).size), sha256: phase31PhysicalFileSha256(absolute) };
  });
  input.budget.ensureCredit(PREPAID_FINAL_WRITE_BOUND, 'final immutable post-publication evidence envelope');
  const diskBudget = input.budget.state();
  const journalSha256 = phase31PhysicalFileSha256(input.budget.path);
  const footprint = phase31JobFootprint(input.root);
  const body = { schemaVersion: 'phase31.final-run-evidence.v1', stageId: 'PHASE31-DATA-ADAPTER', attempt: 'CODEX_FIX', owner: 'Codex',
    status: 'AWAITING_EXTERNAL_CODEX_ACCEPTANCE', nativeRoot: input.nativeRoot, outRoot: input.root,
    publishedPath: input.publishedPath, payloadTreeHash: input.payloadTreeHash, contextSha256: input.contextSha256,
    reportRows, commands: input.commands, permissions: input.permissions, diskBudget, journalSha256, footprint,
    accountingScope: 'all retained /work/phase31 regular file path lengths plus symlink lengths; hardlink paths conservatively counted separately; no symlink following; directory allocation and external sandbox stdout are not logical artifact bytes',
    receiptExcludedFromFootprint: true, maximumReceiptBytes: RECEIPT_BOUND,
    noFurtherPersistentWrites: true };
  const bytes = phase31CanonicalBytes({ ...body, bodySha256: phase31CanonicalDigest(body) });
  if (bytes.length > RECEIPT_BOUND || footprint.logicalBytes + bytes.length > diskBudget.spentBytes) throw new Phase31ContractError('final-evidence', 'actual logical artifact bytes exceed prepaid total or final receipt exceeds its bound');
  const path = resolve(input.root, 'final-run-evidence.json');
  const fd = openCreateExclusiveNoFollow(path);
  const writtenHash = createHash('sha256');
  try {
    let offset = 0;
    while (offset < bytes.length) {
      const written = writeSync(fd, bytes, offset, bytes.length - offset, offset);
      if (written <= 0) throw new Phase31ContractError('final-evidence', 'short final evidence write');
      writtenHash.update(bytes.subarray(offset, offset + written));
      offset += written;
    }
    fsyncFd(fd, path);
    const stat = fstatSync(fd, { bigint: true });
    if (stat.size !== BigInt(bytes.length) || stat.nlink !== 1n) throw new Phase31ContractError('final-evidence', 'final evidence byte length or link identity drift');
    assertDescriptorMatchesPath(path, fd, { dev: stat.dev, ino: stat.ino, size: stat.size, nlink: stat.nlink });
  } finally { closeSync(fd); }
  fsyncDirectory(input.root);
  if (phase31PhysicalFileSha256(input.budget.path) !== journalSha256) throw new Phase31ContractError('final-evidence', 'journal changed while recording final evidence');
  const sha256 = writtenHash.digest('hex');
  if (phase31PhysicalFileSha256(path) !== sha256) throw new Phase31ContractError('final-evidence', 'final evidence bytes differ from the written descriptor');
  return { path, sha256 };
}

/** External read-only check: no writer credit, no mutation and no owner acceptance claim. */
export function phase31VerifyFinalEvidence(root: string): void {
  const value = JSON.parse(phase31ReadBoundedText(resolve(root, 'final-run-evidence.json'), RECEIPT_BOUND)) as Record<string, unknown>;
  const { bodySha256, ...body } = value;
  if (phase31CanonicalDigest(body) !== bodySha256 || value['schemaVersion'] !== 'phase31.final-run-evidence.v1') throw new Phase31ContractError('final-evidence', 'receipt digest/schema mismatch');
  if (phase31PhysicalFileSha256(resolve(root, 'disk-budget.jsonl')) !== value['journalSha256']) throw new Phase31ContractError('final-evidence', 'final journal drift');
  for (const row of value['reportRows'] as { path: string; bytes: number; sha256: string }[]) {
    if (row.path.startsWith('/') || row.path.split('/').includes('..')) throw new Phase31ContractError('final-evidence', 'report escapes root');
    if (Number(lstatSync(resolve(root, row.path), { bigint: true }).size) !== row.bytes || phase31PhysicalFileSha256(resolve(root, row.path)) !== row.sha256) throw new Phase31ContractError('final-evidence', 'post-publication report drift');
  }
  const diskBudget = Phase31DiskBudget.open(resolve(root, 'disk-budget.jsonl')).state();
  const footprint = phase31JobFootprint(root, true);
  if (phase31CanonicalDigest(diskBudget) !== phase31CanonicalDigest(value['diskBudget']) || phase31CanonicalDigest(footprint) !== phase31CanonicalDigest(value['footprint'])) throw new Phase31ContractError('final-evidence', 'final budget or retained artifact footprint drift');
  if (footprint.logicalBytes + Number(lstatSync(resolve(root, 'final-run-evidence.json'), { bigint: true }).size) > diskBudget.spentBytes) throw new Phase31ContractError('final-evidence', 'retained bytes exceed prepaid total');
}
