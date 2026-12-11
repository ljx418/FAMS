/**
 * PHASE31C-DIAGNOSTIC-ACQUISITION — the entry point of the CAPACITY GATE.
 *
 * The gate runs AFTER the counting of the raw capture and BEFORE the two canonical
 * roots exist. It reads the two counting reports, it measures the ACTUAL occupancy of the
 * job and it derives the bytes of the two roots and of their publication copy from the
 * counting of the stream. A caller can therefore never under-report the peak.
 *
 * The gate never writes an entity: it only writes its own verdict.
 */

import { existsSync, readFileSync, readdirSync, lstatSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { phase31cCapacityGate, type Phase31cOccupancy } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/capacity.js';
import { phase31cCanonicalJson } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/data-acquisition-v1/contracts.js';

function argument(name: string): string {
  const index = process.argv.indexOf(name);
  if (index < 0 || index + 1 >= process.argv.length) {
    throw new Error(`the argument ${name} is missing`);
  }
  return process.argv[index + 1] as string;
}

/** The bytes of one directory of the job, recursively. */
export function phase31cDirectoryBytes(directory: string): number {
  if (!existsSync(directory)) return 0;
  let bytes = 0;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      bytes += phase31cDirectoryBytes(path);
      continue;
    }
    if (!entry.isFile()) throw new Error("capacity alias or special file");
    const st=lstatSync(path);if(st.nlink!==1)throw new Error("capacity hard link");bytes+=st.size;
  }
  return bytes;
}

export function phase31cMeasureOccupancy(jobRoot:string,paid:number){
if(!Number.isSafeInteger(paid)||paid<=0)throw new Error('missing actual accountant occupancy');
  const allExisting=Math.max(paid,phase31cDirectoryBytes(jobRoot));
  const copiedEvidence=['evidence','software','snapshot','build','logs','reports','seals','history','runtime/capture-plan.json','runtime/source-gate.json','runtime/live-receipt.json','runtime/capabilities'].reduce((n,p)=>{
    const path=join(jobRoot,p);if(!existsSync(path))return n;
    const st=lstatSync(path);return n+(st.isDirectory()?phase31cDirectoryBytes(path):st.size);
  },0);
  return {allExisting,copiedEvidence};
}

function main(): number {
  if(process.argv.includes('--self-test')){
    const root=mkdtempSync('/tmp/phase31c-capacity-log-');mkdirSync(join(root,'logs'));mkdirSync(join(root,'reports'));
    writeFileSync(join(root,'logs','retained.log'),Buffer.alloc(1024));writeFileSync(join(root,'reports','proof.json'),'{}');
    const before=phase31cMeasureOccupancy(root,1);
    if(before.allExisting!==1026||before.copiedEvidence!==1026)throw new Error('existing log publication copy omitted');
    writeFileSync(join(root,'logs','retained.log'),Buffer.alloc(1031));const after=phase31cMeasureOccupancy(root,1);
    if(after.allExisting-before.allExisting!==7||after.copiedEvidence-before.copiedEvidence!==7)throw new Error('log growth does not count both original and copy');
    const count={sessions:1,actions:0,units:1104,rows:1104,bytes:1104,digest:'a'.repeat(64)};
    const occupancy={rawBytes:24*1024*1024*1024-4*1104-7,softwareBytes:0,sourceBytes:0,logBytes:0,failureBytes:0,sealBytes:0,remainingLogBytes:0};
    const initial=phase31cCapacityGate({producer:count,verifier:count,occupancy});
    const changed=phase31cCapacityGate({producer:count,verifier:count,occupancy:{...occupancy,logBytes:14}});
    if(!initial.ok||changed.ok)throw new Error('near-limit log copy negative control failed');
    console.log(phase31cCanonicalJson({ok:true,checks:{existingLogsInPublicationCopy:true,futureGrowthCountsBothCopies:true,nearLimitFailsClosed:true},before,after}));return 0;
  }
  const jobRoot = argument('--job-root');
  const producerReport = join(jobRoot, 'reports', 'producer', 'producer-count.json');
  const verifierReport = join(jobRoot, 'reports', 'verifier', 'verifier-count.json');
  if (!existsSync(producerReport) || !existsSync(verifierReport)) {
    throw new Error('the counting reports of the two sides are missing');
  }
  const producer = JSON.parse(readFileSync(producerReport, 'utf8')) as {
    sessions: number; actions: number; units: number; rows: number; bytes: number; digest: string;
  };
  const verifier = JSON.parse(readFileSync(verifierReport, 'utf8')) as {
    sessions: number; actions: number; units: number; rows: number; bytes: number; digest: string;
  };
  // The ACTUAL occupancy of the job: the raw evidence, the software, the source, the
  // logs and the retained failures. The two roots do NOT exist yet: they are projected
  // from the counting of the stream.
  // Measure every retained byte, including prior developer epochs and partials.
  // Publication clones both new roots AND all raw, software, source and build
  // evidence. Reserved metadata includes bounded SUMS/seal/context and reports.
  const {allExisting,copiedEvidence}=phase31cMeasureOccupancy(jobRoot,Number(argument('--paid-occupancy-bytes')));
  const occupancy: Phase31cOccupancy = {
    rawBytes:allExisting,softwareBytes:copiedEvidence,sourceBytes:0,logBytes:0,
    failureBytes:0,sealBytes:64*1024*1024,remainingLogBytes:2*64*1024*1024,
  };
  const verdict = phase31cCapacityGate({
    producer: { ...producer, units: producer.units },
    verifier: { ...verifier, units: verifier.units },
    occupancy,
  });
  const report = {
    schemaVersion: 'phase31c.capacity.v1',
    ok: verdict.ok,
    reason: verdict.reason,
    totalBytes: verdict.totalBytes,
    limitBytes: verdict.limitBytes,
    remainingBytes: verdict.remainingBytes,
    components: verdict.components,
    measuredExistingBytes:allExisting,publicationEvidenceBytes:copiedEvidence,
    projection:"all existing bytes + two canonical roots + full publication copy including existing logs + metadata + both retained and publication copies of future logs",
    futureLogOriginalAndCopyBytes:2*64*1024*1024,
    producer: {
      sessions: producer.sessions,
      actions: producer.actions,
      units: producer.units,
      rows: producer.rows,
      bytes: producer.bytes,
      digest: producer.digest,
    },
    verifier: {
      sessions: verifier.sessions,
      actions: verifier.actions,
      units: verifier.units,
      rows: verifier.rows,
      bytes: verifier.bytes,
      digest: verifier.digest,
    },
  };
  process.stdout.write(`${phase31cCanonicalJson(report)}\n`);
  return verdict.ok ? 0 : 1;
}

try {
  process.exitCode = main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`the capacity gate failed: ${message}\n`);
  process.stdout.write(`${phase31cCanonicalJson({ ok: false, error: message })}\n`);
  process.exitCode = 1;
}
