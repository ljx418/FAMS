/** Durable prepaid disk credits for the single, serial writer of an offline job.
 * Credits are fsynced before reserve() returns. Unused credits are never refunded or
 * transferred to a resumed process. The journal's own bytes are included in each debit.
 * The job driver must route every persistent write through this accountant; this class
 * does not claim that a writer which bypasses it is automatically accounted for.
 */
import {
  closeSync, constants, existsSync, fstatSync, fsyncSync, mkdirSync, openSync,
  readSync, statSync, writeSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { PHASE31_DISK_BUDGET_BYTES, Phase31ContractError, phase31CanonicalBytes } from './contracts.js';

export interface Phase31DiskReservation {
  readonly seq: number;
  /** Total debit: data credit plus the bytes of this durable journal record. */
  readonly bytes: number;
  readonly what: string;
  readonly spentAfter: number;
}
export const PHASE31_DISK_BUDGET_BLOCK_BYTES = 4 * 1024 * 1024;
const JOURNAL_ROW_LIMIT = 1024 * 1024;

export class Phase31DiskBudgetError extends Error {
  constructor(readonly rule: string, detail: string) {
    super(`${['disk-budget', 'wire-budget'].includes(rule) ? 'BLOCKED_RESOURCE' : 'EVIDENCE_REJECTED'} ${rule}: ${detail}`);
    this.name = 'Phase31DiskBudgetError';
  }
}
interface JournalState {
  readonly spent: number;
  readonly seq: number;
  readonly size: bigint;
  readonly identity: string | null;
  readonly file: string | null;
}
function identityOf(stat: ReturnType<typeof exactStat>): string {
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}
function exactStat(path: string) { return statSync(path, { bigint: true }); }
function fileOf(stat: ReturnType<typeof exactStat>): string { return `${stat.dev}:${stat.ino}`; }

/** Shared strict parser for open AND refresh; never accept a partial last row. */
function readJournal(path: string, limit: number): JournalState {
  if (!existsSync(path)) return { spent: 0, seq: 0, size: 0n, identity: null, file: null };
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = fstatSync(fd, { bigint: true });
    if (!before.isFile() || before.nlink !== 1n) {
      throw new Phase31DiskBudgetError('ledger', 'the disk journal is not a regular single-link file');
    }
    let spent = 0;
    let seq = 0;
    let pending = '';
    const decoder = new StringDecoder('utf8');
    const buffer = Buffer.allocUnsafe(64 * 1024);
    const consume = (line: string): void => {
      if (Buffer.byteLength(line) > JOURNAL_ROW_LIMIT || line.length === 0) {
        throw new Phase31DiskBudgetError('ledger', 'invalid disk journal row length');
      }
      let raw: unknown;
      try { raw = JSON.parse(line) as unknown; }
      catch { throw new Phase31DiskBudgetError('ledger', 'broken disk journal JSON'); }
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Phase31DiskBudgetError('ledger', 'the disk journal row is not an object');
      }
      const row = raw as Phase31DiskReservation;
      const keys = Object.keys(row).sort().join(',');
      if (keys !== 'bytes,seq,spentAfter,what' ||
          !Number.isSafeInteger(row.seq) || row.seq !== seq ||
          !Number.isSafeInteger(row.bytes) || row.bytes <= 0 ||
          !Number.isSafeInteger(row.spentAfter) || row.spentAfter !== spent + row.bytes ||
          row.spentAfter > limit || typeof row.what !== 'string' || row.what.length === 0) {
        throw new Phase31DiskBudgetError('ledger', 'invalid disk journal fields, sequence or arithmetic');
      }
      spent = row.spentAfter;
      seq += 1;
    };
    let count: number;
    while ((count = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      pending += decoder.write(buffer.subarray(0, count));
      let newline: number;
      while ((newline = pending.indexOf('\n')) >= 0) {
        consume(pending.slice(0, newline));
        pending = pending.slice(newline + 1);
      }
      if (Buffer.byteLength(pending) > JOURNAL_ROW_LIMIT) {
        throw new Phase31DiskBudgetError('ledger', 'unterminated disk journal row exceeds the bound');
      }
    }
    pending += decoder.end();
    if (pending.length !== 0) throw new Phase31DiskBudgetError('ledger', 'partial disk journal last row');
    const after = fstatSync(fd, { bigint: true });
    if (identityOf(before) !== identityOf(after)) {
      throw new Phase31DiskBudgetError('ledger', 'disk journal changed while being read');
    }
    return { spent, seq, size: before.size, identity: identityOf(before), file: fileOf(before) };
  } finally { closeSync(fd); }
}

export class Phase31DiskBudget {
  private journal: JournalState;
  /** Only this instance may spend its own already-durable credit. */
  private credit = 0;
  private constructor(readonly path: string, readonly limitBytes: number, state: JournalState) {
    this.journal = state;
  }
  static open(path: string, limitBytes = PHASE31_DISK_BUDGET_BYTES): Phase31DiskBudget {
    if (!Number.isSafeInteger(limitBytes) || limitBytes < 0 || limitBytes > PHASE31_DISK_BUDGET_BYTES) {
      throw new Phase31DiskBudgetError('ledger', 'invalid disk budget limit');
    }
    return new Phase31DiskBudget(path, limitBytes, readJournal(path, limitBytes));
  }
  private refresh(): void {
    if (!existsSync(this.path)) {
      if (this.journal.identity !== null) {
        throw new Phase31DiskBudgetError('ledger', 'an existing disk journal disappeared');
      }
      return;
    }
    const stat = exactStat(this.path);
    if (!stat.isFile() || stat.nlink !== 1n) {
      throw new Phase31DiskBudgetError('ledger', 'invalid disk journal file identity');
    }
    if (identityOf(stat) === this.journal.identity) return;
    const next = readJournal(this.path, this.limitBytes);
    if ((this.journal.file !== null && next.file !== this.journal.file) ||
        next.spent < this.journal.spent || next.seq < this.journal.seq) {
      throw new Phase31DiskBudgetError('ledger', 'disk journal was replaced or rolled back');
    }
    this.journal = next;
  }
  get spent(): number { this.refresh(); return this.journal.spent; }
  get remaining(): number { return this.limitBytes - this.spent; }

  /** Prepay a bounded final write before hashing the journal. No unused credit is refunded. */
  ensureCredit(bytes: number, what: string): void {
    if (!Number.isSafeInteger(bytes) || bytes < 0 || what.length === 0 || what.length > 4096) {
      throw new Phase31DiskBudgetError('ledger', 'invalid final prepaid credit');
    }
    this.refresh();
    if (bytes > this.credit) this.prepay(bytes - this.credit, what);
  }

  /** Serial job writers only: no parallel writers may share this mutable journal. */
  reserve(bytes: number, what: string): number {
    if (!Number.isSafeInteger(bytes) || bytes < 0 || typeof what !== 'string' ||
        what.length === 0 || what.length > 4096) {
      throw new Phase31DiskBudgetError('ledger', 'invalid disk reservation');
    }
    this.refresh();
    if (bytes > this.credit) this.prepay(bytes - this.credit, what);
    this.credit -= bytes;
    return this.journal.spent;
  }
  private prepay(required: number, what: string): void {
    const remaining = this.limitBytes - this.journal.spent;
    // Small fixture quotas use small blocks; production-size research budgets amortize
    // fsync over 4MiB of prepaid writes, never over writes which already happened.
    const block = Math.max(1, Math.min(PHASE31_DISK_BUDGET_BLOCK_BYTES, Math.floor(this.limitBytes / 1024)));
    let credit = Math.max(required, block);
    const encode = (available: number): { row: Phase31DiskReservation; bytes: Buffer } => {
      let charge = available;
      for (let i = 0; i < 12; i += 1) {
        const row = { seq: this.journal.seq, bytes: charge, what, spentAfter: this.journal.spent + charge };
        const bytes = phase31CanonicalBytes(row);
        const total = available + bytes.byteLength;
        if (total === charge) return { row, bytes };
        charge = total;
      }
      throw new Phase31DiskBudgetError('ledger', 'disk journal debit encoding did not converge');
    };
    let entry = encode(credit);
    if (entry.row.bytes > remaining) {
      credit -= entry.row.bytes - remaining;
      if (credit < required) throw new Phase31DiskBudgetError('disk-budget', `insufficient prepaid disk space for ${what}`);
      entry = encode(credit);
    }
    if (entry.row.bytes > remaining) throw new Phase31DiskBudgetError('disk-budget', 'disk credit exceeds the job limit');
    mkdirSync(dirname(this.path), { recursive: true });
    const fd = openSync(this.path, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
    try {
      const before = fstatSync(fd, { bigint: true });
      if (!before.isFile() || before.nlink !== 1n || before.size !== this.journal.size ||
          (this.journal.file !== null && fileOf(before) !== this.journal.file)) {
        throw new Phase31DiskBudgetError('ledger', 'disk journal changed before prepayment');
      }
      let offset = 0;
      while (offset < entry.bytes.byteLength) {
        const written = writeSync(fd, entry.bytes, offset, entry.bytes.byteLength - offset, null);
        if (written <= 0) throw new Phase31DiskBudgetError('ledger', 'disk journal short write');
        offset += written;
      }
      fsyncSync(fd);
      const stat = fstatSync(fd, { bigint: true });
      if (stat.size !== before.size + BigInt(entry.bytes.byteLength)) {
        throw new Phase31DiskBudgetError('ledger', 'concurrent disk journal writer refused');
      }
      this.journal = { spent: entry.row.spentAfter, seq: entry.row.seq + 1,
        size: stat.size, identity: identityOf(stat), file: fileOf(stat) };
      if (before.size === 0n) {
        const directory = openSync(dirname(this.path), constants.O_RDONLY | constants.O_DIRECTORY);
        try { fsyncSync(directory); } finally { closeSync(directory); }
      }
      this.credit += credit;
    } finally { closeSync(fd); }
  }
  /** Compatibility boundary: there is no uncommitted tail to flush. */
  commit(): void { this.refresh(); }
  state(): { readonly limitBytes: number; readonly spentBytes: number; readonly remainingBytes: number } {
    return { limitBytes: this.limitBytes, spentBytes: this.spent, remainingBytes: this.remaining };
  }
}
export function phase31ReserveFile(budget: Phase31DiskBudget, bytes: number, what: string): void {
  if (bytes < 0) throw new Phase31ContractError('disk-budget', 'negative file size');
  budget.reserve(bytes, what);
}
