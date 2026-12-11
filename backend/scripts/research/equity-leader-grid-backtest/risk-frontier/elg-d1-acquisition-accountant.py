#!/usr/bin/env python3
"""PHASE31C-DIAGNOSTIC-ACQUISITION — the bootstrap accountant.

The accountant is the ONLY process of this stage that writes a persistent artifact of the
job. It holds the single instance of the accepted disk budget of the predecessor, it is
the only process that opens a persistent descriptor for the evidence and it is the only
process that publishes.

The accountant is started BEFORE any compilation of this stage, so it cannot be a
compiled module of this stage. It is therefore a FIXED Node text that is embedded in
this frozen Python entry: the text loads the accepted build of the predecessor, it opens
the durable budget and it serves the ledger and writer channels. The digest of the text
and its arguments enter the source context of the candidate.

The accountant owns the two cumulative budgets of the frozen contract, the wire
reservations and the DNS reservations. A reservation is durable BEFORE the action that
it pays for and it is never refunded. The accountant also issues the tickets of the
relay: an opaque ticket is consumed exactly once, atomically, before the relay sends a
byte, so a caller can neither mint a ticket nor pay for one exchange twice.

The text never touches the network, it never resolves a name and it never reads a
credential.
"""
from __future__ import annotations

import hashlib
import os
import sys

sys.dont_write_bytecode = True

# The fixed Node text of the bootstrap accountant.
ACCOUNTANT_BOOTSTRAP = r"""
'use strict';
// The digest of the text that this process actually runs. The pipeline replaces the
// marker with the digest of the text that it puts on the command line, so the ready
// record always names the bytes that ran.
const ACCOUNTANT_TEXT = '__ACCOUNTANT_TEXT_DIGEST__';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const zlib = require('node:zlib');
const { existsSync, readdirSync } = require('node:fs');

const WRITE_ROOT = process.env.PHASE31C_WRITE_ROOT;
const A_ROOT = process.env.PHASE31C_ACCEPTED_A_ROOT;
const JOURNAL = process.env.PHASE31C_BUDGET_JOURNAL;
const LIMIT = Number(process.env.PHASE31C_DISK_BUDGET_BYTES || String(24 * 1024 * 1024 * 1024));
// The budget of the REAL capture of the stage. The budget of the development fixture is
// a separate ledger: the fixture never consumes the budget of the real provider.
const WIRE_LIMIT = Number(process.env.PHASE31C_WIRE_LIMIT || '10000');
const FIXTURE_WIRE_LIMIT = Number(process.env.PHASE31C_FIXTURE_WIRE_LIMIT || '200000');
const DNS_LIMIT = Number(process.env.PHASE31C_DNS_LIMIT || '32');
const JOB_ID = process.env.PHASE31C_JOB_ID || '';
const STAGE_ID = process.env.PHASE31C_STAGE_ID || 'PHASE31C-DIAGNOSTIC-ACQUISITION';
const ATTEMPT = process.env.PHASE31C_ATTEMPT || 'CODEX_FIX';
const OWNER = process.env.PHASE31C_OWNER || 'Codex';
const CHANNEL_ROLES = JSON.parse(process.env.PHASE31C_CHANNEL_ROLES || '{}');
// The namespace of the job is a CAPABILITY of the job, not a claim of the caller: a
// channel of a fixture job cannot reserve, consume or persist anything of the public
// namespace, and a channel of a live job cannot reserve anything of the fixture one.
const NAMESPACE = process.env.PHASE31C_NAMESPACE || 'fixture';
const READY_FILE = process.env.PHASE31C_READY_FILE || '';

const EVIDENCE = path.join(WRITE_ROOT, 'evidence');
const WIRE_DIR = path.join(EVIDENCE, 'wire');
const TRANSPORT_DIR = path.join(EVIDENCE, 'transport');
const LEDGER_PATH = path.join(EVIDENCE, 'capture-ledger.jsonl');
const WRITE_BLOCK = 64 * 1024;
const NAMESPACES = ['fixture', 'public'];
const OUTCOMES = ['SUCCESS', 'VERIFIED_EMPTY', 'FAILED', 'QUARANTINED'];

// The fixed operation and write subtree policy of every role of the stage. A channel is
// bound to its role when it is created, so a role can never act as another role and it
// can never write outside its own subtree.
const ROLE_POLICY = {
  pipeline: {
    operations: ['mkdir', 'mkdir-exclusive', 'write', 'open', 'append', 'close', 'promote', 'state', 'counters', 'list', 'revalidate-unit', 'reconcile-unit'],
    subtrees: ['inputs', 'reports', 'runtime', 'snapshot', 'logs', 'seals', 'roots', 'plan.json'],
    files: [],
  },
  publisher: {
    operations: ['mkdir', 'mkdir-exclusive', 'write', 'open', 'append', 'close', 'promote', 'state', 'counters', 'list'],
    subtrees: ['inputs', 'reports', 'runtime', 'snapshot', 'logs', 'seals', 'roots', 'candidates', 'plan.json'],
    files: [],
  },
  broker: {
    operations: ['mkdir', 'mkdir-exclusive', 'write', 'state', 'counters', 'reserve-wire', 'complete-unit'],
    subtrees: ['evidence/broker'],
    files: [],
  },
  relay: {
    operations: ['mkdir', 'mkdir-exclusive', 'write', 'state', 'counters', 'list',
      'reserve-wire', 'consume-ticket', 'reserve-dns', 'persist-raw', 'raw-begin', 'raw-chunk', 'raw-finish'],
    subtrees: ['evidence/relay'],
    files: [],
  },
  builder: {
    operations: ['mkdir', 'mkdir-exclusive', 'write', 'open', 'append', 'close', 'promote', 'state', 'counters', 'list'],
    subtrees: ['build', 'reports'],
    files: [],
  },
  producer: {
    operations: ['mkdir', 'mkdir-exclusive', 'write', 'open', 'append', 'close', 'promote', 'state', 'counters', 'list'],
    subtrees: ['roots/producer', 'reports/producer'],
    files: [],
  },
  verifier: {
    operations: ['mkdir', 'mkdir-exclusive', 'write', 'open', 'append', 'close', 'promote', 'state', 'counters', 'list'],
    subtrees: ['roots/verifier', 'reports/verifier'],
    files: [],
  },
  readback: {
    operations: ['mkdir', 'mkdir-exclusive', 'write', 'open', 'append', 'close', 'promote', 'state', 'counters', 'list'],
    subtrees: ['roots/readback', 'reports/readback'],
    files: [],
  },
};

// The relative path of the durable ledger of the job. ONLY the accountant appends it:
// no channel may write it, and no channel may address it.
const LEDGER_RELATIVE = 'evidence/capture-ledger.jsonl';

// The logical id of an exchange is a path component of the raw evidence: it may not
// traverse, it may not be empty and it may not carry a separator.
function safeLogicalId(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 128) return false;
  if (!/^[A-Za-z0-9._-]+$/u.test(value)) return false;
  if (value === '.' || value === '..') return false;
  return true;
}

function canonical(value) {
  return JSON.stringify(sortValue(value));
}

function sortValue(value) {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = sortValue(value[key]);
    return out;
  }
  return value;
}

function digestOf(value) {
  return crypto.createHash('sha256').update(canonical(value), 'utf8').digest('hex');
}

function refuse(message) {
  // Every refusal of the accountant is logged: the complete stderr of the role is kept
  // in the log of the job, so a refusal is never lost.
  process.stderr.write('the accountant refused: ' + String(message) + '\n');
  return { ok: false, error: String(message) };
}

let budget = null;
let logBytes=0;
function accountLog(target,bytes){if(target.startsWith(path.join(WRITE_ROOT,'logs')+'/')){if(logBytes+bytes>67108864)throw new Error('aggregate_log_limit_64MiB');logBytes+=bytes;}}
function measureLogs(target){if(!existsSync(target))return 0;const st=fs.lstatSync(target);if(st.isSymbolicLink())throw new Error('log_alias');if(st.isFile())return st.size;return fs.readdirSync(target).reduce((n,x)=>n+measureLogs(path.join(target,x)),0);}
let seq = 0;
let prevHash = '0'.repeat(64);
const counters = { fixture: { wire: 0, dns: 0 }, public: { wire: 0, dns: 0 } };
const tickets = new Map();
const consumed = new Set();
const capturedUnits = new Map();

function ensureDirectory(directory) {
  const resolved = path.resolve(directory);
  if (resolved !== path.resolve(WRITE_ROOT) && !resolved.startsWith(path.resolve(WRITE_ROOT) + '/')) throw new Error('directory_outside_work');
  const relative = path.relative(WRITE_ROOT, resolved);
  let at = WRITE_ROOT;
  for (const part of relative.split(path.sep).filter(Boolean)) {
    at = path.join(at, part);
    if (!fs.existsSync(at)) fs.mkdirSync(at, { mode: 0o700 });
    const st = fs.lstatSync(at);
    if (st.isSymbolicLink() || !st.isDirectory()) throw new Error('unsafe_directory');
  }
}
function streamHash(target) {
  const hash = crypto.createHash('sha256'), fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try { const chunk = Buffer.alloc(65536); let n; while ((n=fs.readSync(fd,chunk,0,chunk.length,null))) hash.update(chunk.subarray(0,n)); }
  finally { fs.closeSync(fd); }
  return hash.digest('hex');
}
function writeDurable(target, payload, what) {
  ensureDirectory(path.dirname(target));
  if (existsSync(target)) {
    const st=fs.lstatSync(target);
    if (!st.isFile() || st.isSymbolicLink() || st.nlink !== 1) throw new Error('unsafe_existing_file');
    if (st.size === payload.length && streamHash(target) === crypto.createHash('sha256').update(payload).digest('hex')) return;
    const rel=path.relative(WRITE_ROOT,target);
    if (!rel.startsWith('reports/') && !rel.startsWith('runtime/') && !rel.startsWith('seals/')) throw new Error('append_only_artifact_already_exists:'+rel);
    // Preserve every mutable diagnostic revision; published copies never point here.
    const old=fs.readFileSync(target), previous=path.join(WRITE_ROOT,'history',crypto.createHash('sha256').update(old).digest('hex'));
    if (!existsSync(previous)) writeDurable(previous,old,'retained diagnostic revision');
    accountLog(target,payload.length);
  budget.reserve(payload.length,what);
    const tmp=target+'.pending-'+crypto.randomBytes(8).toString('hex');
    const fd=fs.openSync(tmp,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
    try { let off=0; while(off<payload.length) off+=fs.writeSync(fd,payload,off,Math.min(65536,payload.length-off)); fs.fsyncSync(fd); } finally {fs.closeSync(fd);}
    fs.renameSync(tmp,target);
  } else {
    accountLog(target,payload.length);
  budget.reserve(payload.length,what);
    const fd=fs.openSync(target,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);
    try {let off=0;while(off<payload.length)off+=fs.writeSync(fd,payload,off,Math.min(65536,payload.length-off));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  }
  const directory=fs.openSync(path.dirname(target),fs.constants.O_RDONLY);try{fs.fsyncSync(directory);}finally{fs.closeSync(directory);}
}
function appendDurable(target,payload,what) {
  ensureDirectory(path.dirname(target));
  if(existsSync(target)){const st=fs.lstatSync(target);if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1)throw new Error('unsafe_append_target');}
  accountLog(target,payload.length);
  budget.reserve(payload.length,what);
  const fd=fs.openSync(target,fs.constants.O_WRONLY|fs.constants.O_APPEND|fs.constants.O_CREAT|fs.constants.O_NOFOLLOW,0o600);
  try{let off=0;while(off<payload.length)off+=fs.writeSync(fd,payload,off,Math.min(65536,payload.length-off));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
}

function appendLedger(kind, payload) {
  seq += 1;
  const record = { seq: seq, prevHash: prevHash, type: kind, payload: payload };
  record.recordHash = digestOf(record);
  appendDurable(LEDGER_PATH, Buffer.from(canonical(record) + '\n', 'utf8'),
    'the capture ledger record of ' + kind);
  appendDurable(path.join(EVIDENCE,'capture-commitments.jsonl'),Buffer.from(canonical({seq:record.seq,recordHash:record.recordHash})+'\n'),'capture commitment');
  prevHash = record.recordHash;
  return record;
}

function recoverLedger() {
  if (!fs.existsSync(LEDGER_PATH)){if(fs.existsSync(path.join(EVIDENCE,'capture-commitments.jsonl')))throw new Error('ledger_missing_but_commitments_exist');return;}
  const text = fs.readFileSync(LEDGER_PATH, 'utf8');
  const commitmentsPath=path.join(EVIDENCE,'capture-commitments.jsonl');
  const commitments=fs.existsSync(commitmentsPath)?fs.readFileSync(commitmentsPath,'utf8').trim().split('\n').filter(Boolean).map(x=>JSON.parse(x)):[];
  const commitmentMap=new Map();let checkpointPrevious=0;for(const c of commitments){if(!Number.isSafeInteger(c.seq)||c.seq<=checkpointPrevious)throw new Error('invalid_checkpoint_sequence');checkpointPrevious=c.seq;commitmentMap.set(c.seq,c);}
  let expectedSeq = 1;
  let expectedPrev = '0'.repeat(64);
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const record = JSON.parse(line);
    // The recovery verifies the SEQUENCE, the LINK and the DIGEST of every record: a
    // broken chain, a rewritten record or a lowered counter is a refusal and the job
    // never continues on a ledger that it cannot prove.
    if (Number(record.seq || 0) !== expectedSeq) {
      throw new Error('the capture ledger carries a broken sequence at the record ' + String(expectedSeq));
    }
    if (String(record.prevHash || '') !== expectedPrev) {
      throw new Error('the capture ledger carries a broken link at the record ' + String(expectedSeq));
    }
    const rebuilt = { seq: record.seq, prevHash: record.prevHash, type: record.type, payload: record.payload };
    if (digestOf(rebuilt) !== String(record.recordHash || '')) {
      throw new Error('the capture ledger carries a rewritten record at the record ' + String(expectedSeq));
    }
    seq = Math.max(seq, Number(record.seq || 0));
    prevHash = String(record.recordHash || prevHash);
    expectedSeq += 1;
    expectedPrev = prevHash;
    const checkpoint=commitmentMap.get(Number(record.seq));
    if(checkpoint&&(checkpoint.seq!==record.seq||checkpoint.recordHash!==record.recordHash))throw new Error('ledger_checkpoint_mismatch');
    const payload = record.payload || {};
    const namespace = NAMESPACES.includes(payload.namespace) ? payload.namespace : 'fixture';
    if (record.type === 'WIRE_RESERVATION') {
      counters[namespace].wire += 1;
      if (payload.ticket && payload.ticket.ticketId) tickets.set(payload.ticket.ticketId, payload.ticket);
    } else if (record.type === 'DNS_RESERVATION') {
      counters[namespace].dns += 1;
    } else if (record.type === 'TICKET_CONSUMED') {
      if (payload.ticketId) consumed.add(payload.ticketId);
    } else if (record.type === 'RAW_CAPTURED') {
      captureFact(payload);
      if(payload.relayReport && payload.relayReport.ticketId)completedRawTickets.add(payload.relayReport.ticketId);
      if(String(payload.logicalId).startsWith('session-')&&['SUCCESS','VERIFIED_EMPTY'].includes(payload.outcome))capturedUnits.set(payload.logicalId,{outcome:payload.outcome,responseSha256:payload.responseSha256,attempt:payload.attempt});
    } else if (record.type === 'RAW_REVALIDATED') {
      captureFact(payload.transport);
    } else if (record.type === 'UNIT_COMPLETED' || record.type === 'UNIT_RECONCILED') {
      capturedUnits.set(payload.logicalId,payload);
    }
  }
  if(checkpointPrevious>seq)throw new Error('ledger_truncated_below_durable_commitment');
}

function wireLimitOf(namespace) {
  return namespace === 'public' ? WIRE_LIMIT : FIXTURE_WIRE_LIMIT;
}

function remainingWire(namespace) { return wireLimitOf(namespace) - counters[namespace].wire; }
function remainingDns(namespace) { return DNS_LIMIT - counters[namespace].dns; }

function reserveWire(request) {
  const namespace = String(request.namespace || NAMESPACE);
  if (!NAMESPACES.includes(namespace)) return refuse('unknown budget namespace');
  if (namespace !== NAMESPACE) {
    return refuse('the namespace ' + namespace + ' is not the namespace of this job');
  }
  if (remainingWire(namespace) <= 0) {
    return { ok: false, blocked: 'BUDGET_EXHAUSTED', error: 'the cumulative wire budget of the stage is exhausted' };
  }
  if (!safeLogicalId(request.logicalId) || !Number.isSafeInteger(request.attempt) || request.attempt < 1 || !Number.isSafeInteger(request.page) || request.page < 1) return refuse('invalid_exchange_identity');
  const ticket = {
    ticketId: crypto.randomBytes(16).toString('hex'),
    logicalId: String(request.logicalId || ''),
    attempt: Number(request.attempt || 0),
    page: Number(request.page || 0),
    method: String(request.method || ''),
    argsDigest: String(request.argsDigest || ''),
    namespace: namespace,
    issuedSeq: seq + 1,
  };
  const record = appendLedger('WIRE_RESERVATION', {
    namespace: namespace,
    logicalId: ticket.logicalId,
    attempt: ticket.attempt,
    page: ticket.page,
    method: ticket.method,
    argsDigest: ticket.argsDigest,
    ticket: ticket,
    wireReservedAfter: counters[namespace].wire + 1,
    wireRemainingAfter: remainingWire(namespace) - 1,
  });
  counters[namespace].wire += 1;
  tickets.set(ticket.ticketId, ticket);
  return {
    ok: true,
    ticket: ticket,
    reservationSeq: record.seq,
    recordHash: record.recordHash,
    wireReservedTotal: counters[namespace].wire,
    wireRemaining: remainingWire(namespace),
  };
}

function consumeTicket(request) {
  const ticketId = String(request.ticketId || '');
  const ticket = tickets.get(ticketId);
  if (!ticket) return refuse('the ticket is unknown to the accountant');
  if (consumed.has(ticketId)) return refuse('the ticket was already consumed');
  // The ticket is bound to the WHOLE identity of the exchange: a ticket of another
  // logical unit, of another page, of another method or of another namespace is
  // refused, even when it exists and was never consumed.
  for (const key of ['logicalId', 'attempt', 'page', 'method', 'argsDigest', 'namespace']) {
    if (String(request[key] === undefined ? '' : request[key]) !== String(ticket[key])) {
      return refuse('the ticket does not bind the identity of the exchange');
    }
  }
  const record = appendLedger('TICKET_CONSUMED', {
    ticketId: ticketId,
    logicalId: ticket.logicalId,
    attempt: ticket.attempt,
    page: ticket.page,
    method: ticket.method,
    namespace: ticket.namespace,
  });
  consumed.add(ticketId);
  return { ok: true, consumeSeq: record.seq, recordHash: record.recordHash, wireRemaining: remainingWire(ticket.namespace) };
}

function reserveDns(request) {
  if(request.host!=='public-api.baostock.com')return refuse('dns_host_not_frozen');
  const namespace = String(request.namespace || NAMESPACE);
  if (!NAMESPACES.includes(namespace)) return refuse('unknown budget namespace');
  if (namespace !== NAMESPACE) {
    return refuse('the namespace ' + namespace + ' is not the namespace of this job');
  }
  if (remainingDns(namespace) <= 0) {
    return { ok: false, blocked: 'BUDGET_EXHAUSTED', error: 'the cumulative DNS budget of the stage is exhausted' };
  }
  const record = appendLedger('DNS_RESERVATION', {
    namespace: namespace,
    host: String(request.host || ''),
    dnsReservedAfter: counters[namespace].dns + 1,
    dnsRemainingAfter: remainingDns(namespace) - 1,
  });
  counters[namespace].dns += 1;
  return {
    ok: true,
    reservationSeq: record.seq,
    recordHash: record.recordHash,
    dnsReservedTotal: counters[namespace].dns,
    dnsRemaining: remainingDns(namespace),
  };
}

const rawTransfers = new Map();
const completedRawTickets = new Set();
const pageFacts = new Map();
function captureFact(payload) {
  // Login/logout are paid session controls, not members of P. Server clock
  // fields may change on every session; retain each raw record, index no page.
  if(String(payload.logicalId).startsWith('session-'))return;
  const key=payload.logicalId+'|'+payload.page;
  const previous=pageFacts.get(key);
  if(!['SUCCESS','VERIFIED_EMPTY'].includes(payload.outcome))return;
  if(previous && previous.responseSha256!==payload.responseSha256)throw new Error('conflicting_successful_page');
  pageFacts.set(key,payload);
}
function rawBegin(request) {
  const t=tickets.get(String(request.ticketId||''));
  if(!t || !consumed.has(t.ticketId) || completedRawTickets.has(t.ticketId)) return refuse('raw_requires_unique_consumed_ticket');
  for(const k of ['logicalId','attempt','page','method','namespace'])if(String(request[k])!==String(t[k]))return refuse('raw_ticket_identity_mismatch');
  if(!safeLogicalId(t.logicalId)||!OUTCOMES.includes(request.outcome))return refuse('invalid_raw_identity');
  for(const k of ['requestBytes','responseBytes'])if(!Number.isSafeInteger(request[k])||request[k]<0||request[k]>8388608)return refuse('wire_size_bound');
  const stem=t.logicalId+'--a'+t.attempt+'--p'+t.page+'--s'+t.issuedSeq;
  const transfer={...request,stem,requestOffset:0,responseOffset:0};
  for(const kind of ['request','response']) {
    const file=path.join(WIRE_DIR,stem+'--'+kind+'.bin');
    if(existsSync(file))return refuse('raw_artifact_already_exists');
    writeDurable(file,Buffer.alloc(0),'raw open '+stem);
  }
  appendLedger('RAW_STARTED',{logicalId:t.logicalId,ticketId:t.ticketId,stem,namespace:t.namespace});
  rawTransfers.set(t.ticketId,transfer);
  return {ok:true,rawToken:t.ticketId};
}
function rawChunk(request) {
  const t=rawTransfers.get(request.rawToken);
  if(!t || !['request','response'].includes(request.kind))return refuse('unknown_raw_transfer');
  const data=Buffer.from(String(request.payloadHex||''),'hex'),key=request.kind+'Offset';
  if(!data.length||data.length>65536||request.offset!==t[key]||t[key]+data.length>t[request.kind+'Bytes'])return refuse('raw_chunk_offset_or_size');
  appendDurable(path.join(WIRE_DIR,t.stem+'--'+request.kind+'.bin'),data,'raw chunk '+t.stem);
  t[key]+=data.length;
  return {ok:true,offset:t[key]};
}
function rawFinish(request) {
  const t=rawTransfers.get(request.rawToken);
  if(!t || t.requestOffset!==t.requestBytes || t.responseOffset!==t.responseBytes)return refuse('raw_early_finish');
  const observedAt=new Date().toISOString();
  const transport={logicalId:t.logicalId,attempt:t.attempt,page:t.page,observedAt,method:t.method,outcome:t.outcome,namespace:t.namespace,
    requestBytes:t.requestBytes,responseBytes:t.responseBytes,
    requestSha256:streamHash(path.join(WIRE_DIR,t.stem+'--request.bin')),
    responseSha256:streamHash(path.join(WIRE_DIR,t.stem+'--response.bin')),
    error:String(t.error||''),relayReport:{...t.relayReport,ticketId:t.ticketId,wireSeq:tickets.get(t.ticketId).issuedSeq,responsePath:'wire/'+t.stem+'--response.bin',transportPath:'transport/'+t.stem+'.json'}};
  writeDurable(path.join(TRANSPORT_DIR,t.stem+'.json'),Buffer.from(canonical(transport)+'\n'),'transport '+t.stem);
  const record=appendLedger('RAW_CAPTURED',transport);
  captureFact(transport);
  completedRawTickets.add(t.ticketId);rawTransfers.delete(t.ticketId);
  // Session control messages are independently complete; data units require SDK completion.
  if(t.logicalId.startsWith('session-') && ['SUCCESS','VERIFIED_EMPTY'].includes(t.outcome))capturedUnits.set(t.logicalId,{outcome:t.outcome,responseSha256:transport.responseSha256,attempt:t.attempt});
  return {ok:true,seq:record.seq,recordHash:record.recordHash,stem:t.stem};
}
function completeUnit(request) {
  const id=String(request.logicalId||'');
  const facts=Array.from(pageFacts.values()).filter(x=>x.logicalId===id).sort((a,b)=>a.page-b.page);
  if(!facts.length || facts.some((x,i)=>x.page!==i+1) || facts[facts.length-1].relayReport.terminal!==true)return refuse('logical_pages_incomplete');
  if(facts.reduce((n,x)=>n+x.responseBytes,0)>33554432)return refuse('logical_cache_exceeds_32MiB');
  const totalRows=facts.reduce((n,x)=>n+Number(x.relayReport.rowCount||0),0);
  if(!Number.isSafeInteger(request.rows)||request.rows!==totalRows)return refuse('sdk_row_walk_differs_from_raw');
  const outcome=facts.every(x=>x.outcome==='VERIFIED_EMPTY')?'VERIFIED_EMPTY':'SUCCESS';
  const signature=digestOf(facts.map(x=>({page:x.page,responseSha256:x.responseSha256})));
  const previous=capturedUnits.get(id);
  if(previous){if(previous.signature!==signature)return refuse('logical_success_conflict');return {ok:true,outcome,pages:facts.length,totalRows,alreadyCompleted:true};}
  const observedAt=facts[facts.length-1].observedAt;
  const unit={schemaVersion:'phase31c.unit-evidence.v1',logicalId:id,namespace:NAMESPACE,status:outcome,observedAt,pages:facts};
  const bytes=Buffer.from(canonical(unit)+'\n'), relative='units/'+id+'.json';
  writeDurable(path.join(EVIDENCE,relative),bytes,'unit completion '+id);
  const payload={logicalId:id,outcome,signature,responseSha256:crypto.createHash('sha256').update(bytes).digest('hex'),
    unitManifestPath:relative,pageCount:facts.length,namespace:NAMESPACE,observedAt};
  appendLedger('UNIT_COMPLETED',payload);capturedUnits.set(id,payload);
  return {ok:true,outcome,pages:facts.length,totalRows};
}

// A new evidence event, never a mutation of the historical RAW_CAPTURED outcome.
// Only the controller channel can request this; every byte and SDK digest is rechecked.
function revalidateUnit(request) {
  if(Object.keys(request).sort().join(',')!=='logicalId,op,originalRecords,sdkRowSha256,sdkRows')return refuse('revalidation_request_shape');
  if(NAMESPACE!=='public')return refuse('revalidation_requires_original_public_job');
  const id=String(request.logicalId||'');
  const reconciling=request.op==='reconcile-unit',prior=capturedUnits.get(id);
  if(prior&&(!reconciling||prior.outcome==='VERIFIED_EMPTY'))return {ok:true,alreadyCompleted:true};
  if(reconciling&&(!prior||prior.outcome!=='SUCCESS'))return refuse('reconciliation_requires_completed_success');
  const contract='f0a6b53028c2625f0e139378f97e012c9eb9957a1dfba4b9a52de63fd1d0ed9c';
  const gate=JSON.parse(fs.readFileSync(path.join(WRITE_ROOT,'runtime/source-gate.json'),'utf8'));
  const receiptPath=path.join(WRITE_ROOT,'runtime/live-receipt.json'),receiptHash=streamHash(receiptPath);
  const receipt=JSON.parse(fs.readFileSync(receiptPath,'utf8'));
  if(gate.purpose!=='FULL_POOL_DIAGNOSTIC_V1_4'||gate.contractSha256!==contract||gate.liveReceiptSha256!==receiptHash||receipt.issuedBy!=='Codex'||receipt.authorised!==true||receipt.binding.jobId!==JOB_ID||receipt.binding.sourceSha256!==streamHash(path.join(WRITE_ROOT,'seals/source-freeze.json'))||receipt.binding.buildSha256!==streamHash(path.join(WRITE_ROOT,'reports/build-manifest.json')))return refuse('revalidation_authority');
  if(reconciling&&(!(gate.approvedReconciliationReceiptSha256s||[]).includes(receiptHash)||!(gate.allowedPhases||[]).includes('reconcile')||gate.publicNetworkAuthorized!==false))return refuse('reconciliation_capability_not_authorized');
  const rows=fs.readFileSync(LEDGER_PATH,'utf8').trim().split('\n').map(x=>JSON.parse(x));
  if(!Array.isArray(request.originalRecords)||!request.originalRecords.length)return refuse('revalidation_original_records');
  const originalUnit=reconciling?rows.find(r=>r.type==='UNIT_COMPLETED'&&r.payload.logicalId===id&&r.payload.responseSha256===prior.responseSha256):null;
  if(reconciling&&(!originalUnit||streamHash(path.join(EVIDENCE,originalUnit.payload.unitManifestPath))!==originalUnit.payload.responseSha256))return refuse('reconciliation_original_unit');
  const parsedPages=[];let rowCount=0;const rowHash=crypto.createHash('sha256');
  for(let i=0;i<request.originalRecords.length;i++){
    const reference=request.originalRecords[i],record=rows[reference.seq-1];
    if(!record||record.type!=='RAW_CAPTURED'||record.seq!==reference.seq||record.recordHash!==reference.recordHash)return refuse('revalidation_original_chain');
    const old=record.payload;
    if(old.logicalId!==id||old.page!==i+1||old.namespace!=='public'||!(reconciling?old.outcome==='SUCCESS':['FAILED','QUARANTINED'].includes(old.outcome)))return refuse('revalidation_original_identity');
    const proof=old.relayReport;
    const safeRelative=r=>typeof r==='string'&&!path.isAbsolute(r)&&r.split('/').every(x=>x&&x!=='.'&&x!=='..');
    if(!safeRelative(proof.responsePath)||!safeRelative(proof.transportPath))return refuse('revalidation_paths');
    const response=path.join(EVIDENCE,proof.responsePath),requestPath=response.replace(/--response\.bin$/,'--request.bin');
    if(requestPath===response||streamHash(response)!==old.responseSha256||streamHash(requestPath)!==old.requestSha256||fs.readFileSync(path.join(EVIDENCE,proof.transportPath),'utf8').trim()!==canonical(old))return refuse('revalidation_original_bytes');
    const b=fs.readFileSync(response),end=Buffer.from('<![CDATA[]]>\n');
    if(b.length!==old.responseBytes||b.length>8388608||!b.subarray(-end.length).equals(end)||b.subarray(0,21).some(x=>x>127))return refuse('revalidation_frame');
    const h=b.subarray(0,21).toString().split('\x01');if(h[0]!=='00.9.10'||!['14','16','34','46','96'].includes(h[1])||!/^\d{10}$/.test(h[2]))return refuse('revalidation_header');
    const payload=b.subarray(21,-end.length),n=Number(h[2]);let wire;
    if(h[1]==='96'){if(n>payload.length)return refuse('revalidation_length');wire=payload.subarray(0,n);}
    else {const text=new TextDecoder('utf-8',{fatal:true}).decode(payload);const points=[...text];if(points.length<n)return refuse('revalidation_length');wire=Buffer.from(points.slice(0,n).join(''));}
    const tail=payload.subarray(wire.length);let assurance='NOT_PRESENT';
    if(tail.length){const s=tail.toString('ascii'),opaque=h[1]==='96'&&!tail.some(x=>x>127)&&/^\x01(0|[1-9][0-9]{0,9})\n$/.test(s)&&Number(s.slice(1,-1))<=0xffffffff;
      if(opaque)assurance='OPAQUE_PROVIDER_TRAILER_UNVERIFIED';
      else {if(tail.some(x=>x>127)||!/^\x01(0|[1-9][0-9]{0,9})$/.test(s)||Number(s.slice(1))>0xffffffff)return refuse('revalidation_tail');let crc=-1;for(const byte of b.subarray(0,21+wire.length)){crc^=byte;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}if(((crc^-1)>>>0)!==Number(s.slice(1)))return refuse('revalidation_crc');assurance='IEEE_CRC32_VERIFIED';}
    }
    let body=wire;
    if(h[1]==='96'){const decoded=zlib.inflateSync(wire,{info:true,maxOutputLength:16777216});if(decoded.engine.bytesWritten!==wire.length)return refuse('revalidation_zlib');body=decoded.buffer;}
    if(body.length>16777216)return refuse('revalidation_inflate_limit');
    const segments=new TextDecoder('utf-8',{fatal:true}).decode(body).split('\x01');
    const data=segments[6]&&segments[6].trim()?JSON.parse(segments[6]):{record:[]};if(segments[0]!=='0'||segments[2]!==old.method||Number(segments[4])!==old.page||!data||!Array.isArray(data.record)||data.record.some(r=>!Array.isArray(r)||r.some(v=>typeof v!=='string')))return refuse('revalidation_record');
    const sourceReceipt=String(proof.liveReceiptSha256||'');
    if(!/^[a-f0-9]{64}$/.test(sourceReceipt)||![gate.liveReceiptSha256,...(gate.approvedReceiptSha256s||[])].includes(sourceReceipt)||streamHash(path.join(WRITE_ROOT,'runtime/capabilities',sourceReceipt+'.json'))!==sourceReceipt||proof.sourceKind!=='PUBLIC_PROVIDER'||proof.providerHost!=='public-api.baostock.com'||proof.providerPort!==10030||!Array.isArray(proof.resolvedAddresses)||!proof.resolvedAddresses.includes(proof.connectedAddress))return refuse('revalidation_source');
    for(const r of data.record)rowHash.update(canonical(r)+'\n');rowCount+=data.record.length;
    parsedPages.push({record,old,assurance,rowCount:data.record.length,terminal:data.record.length<Number(segments[5])});
  }
  const digest=rowHash.digest('hex');
  if(!Number.isSafeInteger(request.sdkRows)||request.sdkRows!==rowCount||request.sdkRowSha256!==digest||!parsedPages[parsedPages.length-1].terminal||parsedPages.slice(0,-1).some(p=>p.terminal))return refuse('revalidation_sdk_walk_or_pages');
  if(reconciling&&(rowCount!==0||request.sdkRows!==0||parsedPages.length!==1||parsedPages[0].old.relayReport.rowCount!==0||!parsedPages[0].old.relayReport.terminal))return refuse('reconciliation_only_verified_empty');
  const correction=reconciling?{reason:'EMPTY_RECORD_CLASSIFICATION_CORRECTION',originalUnitSeq:originalUnit.seq,originalUnitRecordHash:originalUnit.recordHash,originalUnitManifestPath:originalUnit.payload.unitManifestPath,originalUnitManifestSha256:originalUnit.payload.responseSha256}:{};
  const writeExact=(relative,bytes)=>{const target=path.join(EVIDENCE,relative);if(existsSync(target)){const s=fs.lstatSync(target);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1||s.size!==bytes.length||streamHash(target)!==crypto.createHash('sha256').update(bytes).digest('hex'))throw new Error('reconciliation_existing_bytes_differ');}else writeDurable(target,bytes,'reconciliation '+id);};
  // Validation above is complete before the first event or completion is written.
  for(const p of parsedPages){
    const relative='revalidation/'+(reconciling?'outcome-':'')+id+'--p'+p.old.page+'.json';
    const binding={originalSeq:p.record.seq,originalRecordHash:p.record.recordHash,originalTransportPath:p.old.relayReport.transportPath,contractSha256:contract,sourceSha256:receipt.binding.sourceSha256,buildSha256:receipt.binding.buildSha256,revalidationReceiptSha256:receiptHash,checksumAssurance:p.assurance,sdkRows:rowCount,sdkRowSha256:digest,...correction};
    const transport={...p.old,outcome:p.rowCount?'SUCCESS':'VERIFIED_EMPTY',error:'',relayReport:{...p.old.relayReport,transportPath:relative,terminal:p.terminal,rowCount:p.rowCount,checksumAssurance:p.assurance,revalidation:binding}};
    const existing=pageFacts.get(id+'|'+p.old.page);
    if(existing&&canonical(existing)===canonical(transport))continue;
    if(existing&&(!reconciling||canonical(existing)!==canonical(p.old)))return refuse('revalidation_conflicting_event');
    writeExact(relative,Buffer.from(canonical(transport)+'\n'));
    appendLedger('RAW_REVALIDATED',{...binding,transport});captureFact(transport);
  }
  if(!reconciling)return completeUnit({logicalId:id,rows:rowCount});
  const facts=parsedPages.map(p=>pageFacts.get(id+'|'+p.old.page)),observedAt=originalUnit.payload.observedAt;
  const unit={schemaVersion:'phase31c.unit-evidence.v1',logicalId:id,namespace:NAMESPACE,status:'VERIFIED_EMPTY',observedAt,pages:facts};
  const bytes=Buffer.from(canonical(unit)+'\n'),relative='units/reconciled/'+id+'.json';writeExact(relative,bytes);
  const payload={logicalId:id,outcome:'VERIFIED_EMPTY',signature:digestOf(facts.map(p=>({page:p.page,responseSha256:p.responseSha256}))),responseSha256:crypto.createHash('sha256').update(bytes).digest('hex'),unitManifestPath:relative,pageCount:facts.length,namespace:NAMESPACE,observedAt,...correction,contractSha256:contract,revalidationReceiptSha256:receiptHash};
  appendLedger('UNIT_RECONCILED',payload);capturedUnits.set(id,payload);
  return {ok:true,outcome:'VERIFIED_EMPTY',rows:0,reconciled:true,originalManifestUnchanged:streamHash(path.join(EVIDENCE,originalUnit.payload.unitManifestPath))===originalUnit.payload.responseSha256};
}

const openFiles = new Map();

function writeArtifact(request) {
  const role = String(request.role || 'pipeline');
  const descriptor = CHANNEL_ROLES[role] === undefined ? -1 : Number(CHANNEL_ROLES[role]);
  const policy = ROLE_POLICY[role];
  if (!policy) return refuse('unknown role');
  const operation = String(request.operation || '');
  if (!policy.operations.includes(operation)) {
    return refuse(
      'the role ' + role + ' (fd ' + String(descriptor) + ') may not perform the operation ' + operation
      + '; the operations of the role are ' + policy.operations.join(',')
    );
  }
  const relative = String(request.relativePath || '');
  if (relative === '' || relative.includes('..') || path.isAbsolute(relative)) return refuse('invalid relative path');
  const permitted = policy.subtrees.some((entry) => relative === entry || relative.startsWith(entry + '/'));
  if (!permitted && !policy.files.includes(relative)) return refuse('the role may not write outside its own subtree');
  const target = path.join(WRITE_ROOT, relative);
  const payload = Buffer.from(String(request.payloadHex || ''), 'hex');
  if (payload.length > WRITE_BLOCK) return refuse('write block exceeds 64KiB');
  if(operation==='promote') {
    const source=String(request.sourceRelativePath||'');
    if(!['reports/','runtime/','seals/'].some(x=>relative.startsWith(x)) || !source.startsWith(relative+'.v-') || source.includes('..') || path.isAbsolute(source))return refuse('invalid_diagnostic_promotion');
    const from=path.join(WRITE_ROOT,source),st=fs.lstatSync(from);
    if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1||st.size>16777216)return refuse('unsafe_diagnostic_revision');
    writeDurable(target,fs.readFileSync(from),'diagnostic pointer promotion');return {ok:true,bytes:st.size,fileSha256:streamHash(target)};
  }
  if (operation === 'mkdir') {
    ensureDirectory(target);
    return { ok: true, path: target };
  }
  if (operation === 'mkdir-exclusive') {
    if (existsSync(target)) {
      return refuse('the directory ' + relative + ' already exists');
    }
    ensureDirectory(target);
    return { ok: true, path: target };
  }
  if (operation === 'open') {
    // The file is created EXCLUSIVELY: an existing file is never truncated and never
    // overwritten. The accountant keeps the size of the open file: a write that does not
    // continue at that size is refused.
    if (existsSync(target)) {
      return refuse('the file ' + relative + ' already exists and is never overwritten');
    }
    writeDurable(target, Buffer.alloc(0), 'the open of ' + relative);
    openFiles.set(relative, { channel: role, size: 0 });
    return { ok: true, path: target, bytes: 0, spentAfter: budget.spent };
  }
  if (operation === 'append') {
    const opened = openFiles.get(relative);
    if (opened === undefined) {
      return refuse('the file was not opened by the accountant');
    }
    if (opened.channel !== role) {
      return refuse('the file ' + relative + ' was opened by another channel');
    }
    const current = opened.size;
    const offset = Number(request.offset === undefined ? current : request.offset);
    if (offset !== current) {
      return refuse('the write does not continue at the size of the open file');
    }
    if (payload.length > 64 * 1024) {
      return refuse('the write block exceeds the 64 KiB bound');
    }
    accountLog(target,payload.length);
    budget.reserve(payload.length, 'the write block of ' + relative);
    ensureDirectory(path.dirname(target));
    const descriptor = fs.openSync(target, fs.constants.O_WRONLY | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW, 0o600);
    try {
      let written = 0;
      while (written < payload.length) {
        const count = fs.writeSync(descriptor, payload, written, payload.length - written, null);
        if (count <= 0) throw new Error('short write');
        written += count;
      }
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }
    openFiles.set(relative, { channel: role, size: current + payload.length });
    return { ok: true, path: target, bytes: current + payload.length, spentAfter: budget.spent };
  }
  if (operation === 'close') {
    const opened = openFiles.get(relative);
    if (opened === undefined) {
      return refuse('the file was not opened by the accountant');
    }
    if (opened.channel !== role) {
      return refuse('the file ' + relative + ' was opened by another channel');
    }
    openFiles.delete(relative);
    return {
      ok: true,
      path: target,
      bytes: opened.size,
      fileSha256: streamHash(target),
      spentAfter: budget.spent,
    };
  }
  // The raw evidence and the canonical roots are APPEND ONLY: a completed artifact is
  // never truncated and never replaced.
  if ((relative.startsWith('evidence/') || relative.startsWith('roots/')) && existsSync(target)) {
    return refuse('the completed artifact ' + relative + ' is never overwritten');
  }
  writeDurable(target, payload, 'the write of ' + relative);
  return { ok: true, path: target, bytes: payload.length, spentAfter: budget.spent };
}

function handle(request, role) {
  const operation = String(request.op || '');
  const policy = ROLE_POLICY[role];
  if (!policy) return refuse('the channel carries an unknown role');
  try {
    // EVERY operation of the accountant is closed against the ACL of its channel: a
    // channel may not reserve, consume, persist or write what its role does not own.
    const required = {
      'reserve-wire': 'reserve-wire',
      'consume-ticket': 'consume-ticket',
      'reserve-dns': 'reserve-dns',
      'raw-begin': 'raw-begin',
      'raw-chunk': 'raw-chunk',
      'raw-finish': 'raw-finish',
      'complete-unit': 'complete-unit',
      'revalidate-unit': 'revalidate-unit',
      'reconcile-unit': 'reconcile-unit',
      'write': 'write',
      'state': 'state',
      'counters': 'counters',
      'list': 'list',
      'stat': 'list',
      'captured_units': 'counters',
    }[operation];
    if (required === undefined) return refuse('unknown accountant operation');
    if (operation === 'write') {
      // The durable ledger of the job is written by the accountant alone.
      if (String(request.relativePath || '') === LEDGER_RELATIVE) {
        return refuse('the durable ledger of the job is written by the accountant alone');
      }
    } else if (!policy.operations.includes(required)) {
      return refuse('the role ' + role + ' may not perform the operation ' + operation);
    }
    if (operation === 'reserve-wire') return reserveWire(request);
    if (operation === 'consume-ticket') return consumeTicket(request);
    if (operation === 'reserve-dns') return reserveDns(request);
    if (operation === 'raw-begin') return rawBegin(request);
    if (operation === 'raw-chunk') return rawChunk(request);
    if (operation === 'raw-finish') return rawFinish(request);
    if (operation === 'complete-unit') return completeUnit(request);
    if (operation === 'revalidate-unit' || operation === 'reconcile-unit') return revalidateUnit(request);
    if(operation==='stat') {
      const relative=String(request.relativePath||'');
      if(relative.includes('..')||path.isAbsolute(relative)||!policy.subtrees.some(x=>relative===x||relative.startsWith(x+'/')))return refuse('stat_outside_role');
      const target=path.join(WRITE_ROOT,relative);
      if(!existsSync(target))return {ok:true,exists:false};
      const st=fs.lstatSync(target);if(!st.isFile()||st.isSymbolicLink()||st.nlink!==1)return refuse('unsafe_stat');
      return {ok:true,exists:true,bytes:st.size,sha256:streamHash(target)};
    }
    if (operation === 'list') {
      const relative = String(request.relativePath || '');
      if (!policy.subtrees.some((entry) => relative === entry || relative.startsWith(entry + '/'))) {
        return refuse('the role may not list outside its own subtree');
      }
      const target = path.join(WRITE_ROOT, relative);
      if (!existsSync(target)) return { ok: true, files: [] };
      return { ok: true, files: readdirSync(target).sort() };
    }
    if(operation==='captured_units') {
      const id=String(request.logicalId||'');if(!safeLogicalId(id))return refuse('scoped_logical_id_required');
      const unit=capturedUnits.get(id);return {ok:true,capturedUnits:unit?[{logicalId:id,outcome:unit.outcome,responseSha256:unit.responseSha256}]:[]};
    }
    if (operation === 'counters') {
      return {
        ok: true,
        counters: counters,
        wireLimit: WIRE_LIMIT,
        fixtureWireLimit: FIXTURE_WIRE_LIMIT,
        dnsLimit: DNS_LIMIT,
        head: prevHash,
        seq: seq,
        spent: budget.state(),
        capturedUnits: Array.from(capturedUnits.entries()).map(([key, value]) => ({ logicalId:key,outcome:value.outcome,responseSha256:value.responseSha256 })),
      };
    }
    if (operation === 'captured_units') {
      return { ok: true, capturedUnits: Array.from(capturedUnits.entries()).map(([key, value]) => ({ logicalId: key, ...value })) };
    }
    if (operation === 'write') return writeArtifact({ ...request, role: role });
    if (operation === 'state') {
      return {
        ok: true,
        role: role,
        jobId: JOB_ID,
        stageId: STAGE_ID,
        attempt: ATTEMPT,
        owner: OWNER,
        wireRemaining: remainingWire('public'),
        dnsRemaining: remainingDns('public'),
        fixtureWireRemaining: remainingWire('fixture'),
        fixtureDnsRemaining: remainingDns('fixture'),
        spent: budget.state(),
        head: prevHash,
        seq: seq,
      };
    }
    return refuse('unknown accountant operation');
  } catch (error) {
    return refuse(
      'the accountant refused the request: '
      + String(error && error.message ? error.message : error)
      + ' | ' + String(error && error.stack ? error.stack.split('\n').slice(0, 4).join(' | ') : '')
    );
  }
}

function serve() {
  for (const role of Object.keys(CHANNEL_ROLES)) {
    const descriptor = Number(CHANNEL_ROLES[role]);
    const socket = new net.Socket({fd: descriptor, readable: true, writable: true});
    let buffer=Buffer.alloc(0), nextSeq=1;
    socket.on('data',chunk=>{
      buffer=Buffer.concat([buffer,chunk]);
      let index;
      while((index=buffer.indexOf(10))>=0){
        if(index+1>1048576){socket.destroy();return;}
        const line=buffer.subarray(0,index);buffer=buffer.subarray(index+1);
        let response;
        try{
          const message=JSON.parse(line.toString('utf8'));
          if(canonical(message)==='{"hello":true}') response={nextSeq};
          else {
            if(Object.keys(message).sort().join(',')!=='request,requestHash,seq'||message.seq!==nextSeq||message.requestHash!==digestOf(message.request))throw new Error('channel_sequence_or_hash_mismatch');
            nextSeq++;
            response={...handle(message.request,role),ackSeq:message.seq,requestHash:message.requestHash};
          }
        }catch(error){response=refuse(String(error.message||error));}
        const answer=canonical(response)+'\n';
        if(Buffer.byteLength(answer)>1048576){socket.destroy();return;}
        socket.write(answer);
      }
      if(buffer.length>=1048576)socket.destroy();
    });
    socket.on('error',()=>{});
  }
}

function copySoftware() {
  // The running software is copied from the frozen local input by the accountant and
  // every byte of the copy is prepaid against the accepted disk budget. Nothing is
  // installed, nothing is downloaded and the host site packages are never mapped.
  const manifestPath = process.env.PHASE31C_SOFTWARE_MANIFEST || '';
  if (!manifestPath) return { copied: 0, bytes: 0 };
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const target = path.join(WRITE_ROOT, 'software');
  let copied = 0;
  let bytes = 0;
  for (const entry of manifest.files) {
    const source = path.join('/software-source', entry.bundlePath);
    const destination = path.join(target, entry.bundlePath);
    if (!fs.existsSync(source)) throw new Error('the frozen software file is missing: ' + entry.bundlePath);
    const payload = fs.readFileSync(source);
    if (payload.length !== Number(entry.bytes)) {
      throw new Error('the frozen software file changed its length: ' + entry.bundlePath);
    }
    const digest = crypto.createHash('sha256').update(payload).digest('hex');
    if (entry.sha256 && digest !== String(entry.sha256)) {
      throw new Error('the frozen software file changed its digest: ' + entry.bundlePath);
    }
    writeDurable(destination, payload, 'the software copy of ' + entry.bundlePath);
    copied += 1;
    bytes += payload.length;
  }
  return { copied: copied, bytes: bytes };
}

async function main() {
  // The accepted build of the predecessor carries the disk budget, the shard writer and
  // the publication primitives. Its bytes are never modified.
  const acceptedData = path.join(A_ROOT, 'source-snapshot/build/src/research/equity-leader-grid-backtest/risk-frontier/data-v1');
  const budgetModule = await import('file://' + path.join(acceptedData, 'budget.js'));
  budget = budgetModule.Phase31DiskBudget.open(JOURNAL, LIMIT);
  logBytes=measureLogs(path.join(WRITE_ROOT,'logs'));
  ensureDirectory(path.join(WRITE_ROOT,'logs'));
  ensureDirectory(EVIDENCE);
  ensureDirectory(WIRE_DIR);
  ensureDirectory(TRANSPORT_DIR);
  ensureDirectory(path.join(WRITE_ROOT, 'runtime'));
  ensureDirectory(path.join(WRITE_ROOT, 'runtime', 'sessions'));
  ensureDirectory(path.join(WRITE_ROOT, 'reports'));
  recoverLedger();
  const software = copySoftware();
  serve();
  const ready = {
    ok: true,
    role: 'accountant',
    bootstrapSha256: ACCOUNTANT_TEXT,
    channelRoles: CHANNEL_ROLES,
    stageId: STAGE_ID,
    attempt: ATTEMPT,
    owner: OWNER,
    jobId: JOB_ID,
    seq: seq,
    head: prevHash,
    software: software,
    spent: budget.state(),
  };
  if (READY_FILE) {
    writeDurable(READY_FILE, Buffer.from(canonical(ready) + '\n', 'utf8'), 'the accountant ready record');
  }
  process.stdout.write(canonical(ready) + '\n');
  setInterval(() => {}, 1 << 30);
}

main().catch((error) => {
  process.stderr.write('the accountant failed to start: ' + String(error && error.stack ? error.stack : error) + '\n');
  process.exit(1);
});
"""


def start_accountant(
    write_root: str,
    accepted_a_root: str,
    budget_journal: str,
    disk_budget_bytes: int,
    job_id: str,
    channel_roles: dict[str, int],
    wire_limit: int,
    dns_limit: int,
    ready_file: str,
) -> list[str]:
    """The argv of the bootstrap accountant."""
    return [
        "-e",
        ACCOUNTANT_BOOTSTRAP,
    ]


def accountant_environment(
    write_root: str,
    accepted_a_root: str,
    budget_journal: str,
    disk_budget_bytes: int,
    job_id: str,
    channel_roles: dict[str, int],
    wire_limit: int,
    dns_limit: int,
    ready_file: str,
    namespace: str = "fixture",
    fixture_wire_limit: int = 200000,
) -> dict[str, str]:
    """The environment of the bootstrap accountant."""
    return {
        "PHASE31C_WRITE_ROOT": write_root,
        "PHASE31C_ACCEPTED_A_ROOT": accepted_a_root,
        "PHASE31C_BUDGET_JOURNAL": budget_journal,
        "PHASE31C_DISK_BUDGET_BYTES": str(disk_budget_bytes),
        "PHASE31C_JOB_ID": job_id,
        "PHASE31C_CHANNEL_ROLES": __import__("json").dumps(channel_roles),
        "PHASE31C_NAMESPACE": namespace,
        "PHASE31C_BOOTSTRAP_SHA256": hashlib.sha256(ACCOUNTANT_BOOTSTRAP.encode("utf-8")).hexdigest(),
        "PHASE31C_WIRE_LIMIT": str(wire_limit),
        "PHASE31C_FIXTURE_WIRE_LIMIT": str(fixture_wire_limit),
        "PHASE31C_DNS_LIMIT": str(dns_limit),
        "PHASE31C_READY_FILE": ready_file,
        "PHASE31C_STAGE_ID": "PHASE31C-DIAGNOSTIC-ACQUISITION",
        "PHASE31C_ATTEMPT": "CODEX_FIX",
        "PHASE31C_OWNER": "Codex",
    }


def bootstrap_digest() -> str:
    """The digest of the fixed text of the accountant."""
    return hashlib.sha256(ACCOUNTANT_BOOTSTRAP.encode("utf-8")).hexdigest()


def main() -> int:
    """Print the digest of the fixed text; the entry is not executable on its own."""
    sys.stdout.write(f"{bootstrap_digest()}  elg-d1-acquisition-accountant.py\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
