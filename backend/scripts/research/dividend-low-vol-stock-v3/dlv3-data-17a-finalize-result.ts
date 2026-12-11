#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const argument = (name: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0 || !process.argv[index + 1]) throw new Error(`ARGUMENT_MISSING:${name}`);
  return resolve(process.argv[index + 1]!);
};
const input = argument('input'), verificationPath = argument('verification'), output = argument('output');
const result = JSON.parse(readFileSync(input, 'utf8')) as any;
const verification = JSON.parse(readFileSync(verificationPath, 'utf8')) as any;
if (verification.status !== 'VERIFIED' || verification.findings?.length !== 0) {
  throw new Error('STAGE17A_INDEPENDENT_VERIFICATION_NOT_GREEN');
}
const gate = result.gates.find((row: any) => row.id === 'Q17A-10');
if (!gate || gate.pass !== null) throw new Error('STAGE17A_Q10_STATE_INVALID');
gate.pass = true;
gate.observation = {
  status: verification.status,
  findings: verification.findings.length,
  verificationSha256: createHash('sha256').update(readFileSync(verificationPath)).digest('hex'),
};
result.status = result.gates.every((row: any) => row.pass === true)
  ? 'STAGE17A_QUALIFICATION_CANDIDATE_AWAITING_CODEX'
  : 'STAGE17A_REJECTED_ECONOMIC_AWAITING_HUMAN';
result.finalization = {
  sourceResultSha256: createHash('sha256').update(readFileSync(input)).digest('hex'),
  independentVerificationSha256: gate.observation.verificationSha256,
  economicGateFailures: result.gates.filter((row: any) => row.pass === false).map((row: any) => row.id),
};
writeFileSync(output, `${JSON.stringify(result, null, 2)}\n`, { flag: 'wx' });
process.stdout.write(`${JSON.stringify({ status: result.status, failedGates: result.finalization.economicGateFailures,
  sha256: createHash('sha256').update(readFileSync(output)).digest('hex') })}\n`);
