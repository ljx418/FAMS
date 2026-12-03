/**
 * PHASE31C-DIAGNOSTIC-ACQUISITION — the client of the accountant's writer.
 *
 * A role NEVER opens a persistent artifact and NEVER creates a budget instance of its
 * own. It sends its bytes to the accountant, which is the only process that holds the
 * durable prepaid credit, and it waits for the acknowledgement of the accountant.
 *
 * The channel is a closed field JSON line conversation over an inherited descriptor. A
 * refused answer never writes a byte, so a role that is refused leaves no partial
 * artifact behind.
 */

import { closeSync, readSync, writeSync } from 'node:fs';

import {
  Phase31CError,
  PHASE31C_WRITE_BLOCK_BYTES,
  phase31cCanonicalJson,
  phase31cSha256,
} from './contracts.js';

/** The synchronous channel to the accountant. */
export class Phase31cAccountantChannel {
  private buffer = Buffer.alloc(0);
  private sequence: number | null = null;
  constructor(private readonly descriptor: number) {}
  private send(value: unknown): void {
    const data=Buffer.from(phase31cCanonicalJson(value)+'\n');
    if(data.length>1048576)throw new Phase31CError('ipc','request exceeds 1MiB');
    let off=0;while(off<data.length){const n=writeSync(this.descriptor,data,off,data.length-off);if(n<=0)throw new Error('short IPC write');off+=n;}
  }
  private receive(): Record<string, unknown> {
    while(true){
      const end=this.buffer.indexOf(10);
      if(end>=0){if(end+1>1048576)throw new Error('IPC line exceeds 1MiB');const line=this.buffer.subarray(0,end);this.buffer=this.buffer.subarray(end+1);return JSON.parse(line.toString('utf8')) as Record<string,unknown>;}
      if(this.buffer.length>=1048576)throw new Error('unterminated IPC exceeds 1MiB');
      const chunk=Buffer.alloc(Math.min(65536,1048576-this.buffer.length));const n=readSync(this.descriptor,chunk,0,chunk.length,null);
      if(n<=0)throw new Error('accountant early EOF');this.buffer=Buffer.concat([this.buffer,chunk.subarray(0,n)]);
    }
  }
  call(request: Record<string, unknown>): Record<string, unknown> {
    if(this.sequence===null){this.send({hello:true});this.sequence=Number(this.receive()['nextSeq']);if(!Number.isSafeInteger(this.sequence))throw new Error('invalid channel sequence');}
    const seq=this.sequence;const requestHash=phase31cSha256(Buffer.from(phase31cCanonicalJson(request)));
    this.send({seq,requestHash,request});const answer=this.receive();
    if(answer['ackSeq']!==seq||answer['requestHash']!==requestHash)throw new Error('accountant ACK binding mismatch');
    this.sequence=seq+1;return answer;
  }
  close(): void {try{closeSync(this.descriptor);}catch{}}
}

/** The writer of a role of the capture. */
export class Phase31cWriterClient {
  private readonly open = new Map<string, number>();

  constructor(
    private readonly channel: Phase31cAccountantChannel,
    private readonly role: string,
  ) {}

  mkdirExclusive(relativePath:string):void {
    const result=this.channel.call({op:'write',operation:'mkdir-exclusive',relativePath});
    if(result['ok']!==true)throw new Error('exclusive publication directory refused: '+String(result['error']));
  }

  /** Open a file of the write root of the role. */
  openFile(relativePath: string): void {
    const answer = this.channel.call({
      op: 'write',
      operation: 'open',
      relativePath: relativePath,
    });
    if (answer['ok'] !== true) {
      throw new Phase31CError(
        'writer',
        `the accountant refused to open ${relativePath} for the role ${this.role}: ${String(answer['error'])}`,
      );
    }
    this.open.set(relativePath, 0);
  }

  /** Append one block of at most 64 KiB to an open file. */
  append(relativePath: string, payload: Buffer): void {
    const current = this.open.get(relativePath);
    if (current === undefined) {
      throw new Phase31CError('writer', `the file ${relativePath} was not opened`);
    }
    if (payload.length > PHASE31C_WRITE_BLOCK_BYTES) {
      throw new Phase31CError('writer', `the write block of ${relativePath} exceeds the 64 KiB bound`);
    }
    const answer = this.channel.call({
      op: 'write',
      operation: 'append',
      relativePath: relativePath,
      offset: current,
      payloadHex: payload.toString('hex'),
    });
    if (answer['ok'] !== true) {
      throw new Phase31CError('writer', `the accountant refused the write of ${relativePath}: ${String(answer['error'])}`);
    }
    this.open.set(relativePath, Number(answer['bytes']));
  }

  /** Close an open file and return its size and its digest. */
  closeFile(relativePath: string): { readonly bytes: number; readonly sha256: string } {
    const answer = this.channel.call({
      op: 'write',
      operation: 'close',
      relativePath: relativePath,
    });
    if (answer['ok'] !== true) {
      throw new Phase31CError('writer', `the accountant refused to close ${relativePath}: ${String(answer['error'])}`);
    }
    this.open.delete(relativePath);
    return { bytes: Number(answer['bytes']), sha256: String(answer['fileSha256']) };
  }

  /**
   * Write one complete file in blocks of at most 64 KiB.
   *
   * The file is created EXCLUSIVELY: an existing file is never truncated and never
   * replaced. The sealed artifacts of the job use this path.
   */
  appendOnlyFile(
    relativePath: string,
    payload: Buffer,
  ): { readonly bytes: number; readonly sha256: string } {
    this.openFile(relativePath);
    for (let offset = 0; offset < payload.length; offset += PHASE31C_WRITE_BLOCK_BYTES) {
      const block = payload.subarray(offset, offset + PHASE31C_WRITE_BLOCK_BYTES);
      this.append(relativePath, block);
    }
    return this.closeFile(relativePath);
  }

  /**
   * Write one REPLACEABLE file of the job.
   *
   * The reports of a run are replaceable: they carry the terminal state of the run and
   * a later run of the same job must be able to write them again.
   */
  writeFile(relativePath: string, payload: Buffer): { readonly bytes: number; readonly sha256: string } {
    if(relativePath.startsWith('roots/'))return this.appendOnlyFile(relativePath,payload);
    if(payload.length>65536){
      const revision=relativePath+'.v-'+phase31cSha256(payload);
      this.appendOnlyFile(revision,payload);
      const promoted=this.channel.call({op:'write',operation:'promote',relativePath,sourceRelativePath:revision});
      if(promoted['ok']!==true)throw new Error('diagnostic promotion refused');
      return {bytes:payload.length,sha256:phase31cSha256(payload)};
    }
    const answer = this.channel.call({
      op: 'write',
      operation: 'write',
      relativePath: relativePath,
      payloadHex: payload.toString('hex'),
    });
    if (answer['ok'] !== true) {
      throw new Phase31CError(
        'writer',
        `the accountant refused to write ${relativePath} for the role ${this.role}: ${String(answer['error'])}`,
      );
    }
    return { bytes: Number(answer['bytes'] ?? payload.length), sha256: '' };
  }
}

/** The digest of a byte sequence, re-exported for the convenience of the roles. */
export { phase31cSha256 };
