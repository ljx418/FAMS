#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const argument = (name: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0 || !process.argv[index + 1]) throw new Error(`ARGUMENT_MISSING:${name}`);
  return resolve(process.argv[index + 1]!);
};
const a = argument('a'), b = argument('b'), output = argument('output');
const left = readFileSync(a), right = readFileSync(b), sha = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const report = {
  schemaVersion: 'dlv3.stage17a-determinism.v1',
  roots: ['canonical_workspace_root', 'alternate_absolute_readonly_root'],
  aSha256: sha(left), bSha256: sha(right), byteIdentical: left.equals(right),
};
if (!report.byteIdentical) throw new Error('STAGE17A_ROOT_PATH_NONDETERMINISM');
writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
process.stdout.write(`${JSON.stringify(report)}\n`);
