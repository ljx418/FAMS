#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
const a=resolve(process.argv[2]!),b=resolve(process.argv[3]!),out=resolve(process.argv[4]!);
const files=['result/cell-R0.json','result/cell-R1.json','result/cell-R2.json','result/diagnostic-summary.json'];
const sha=(p:string)=>createHash('sha256').update(readFileSync(p)).digest('hex');
const entries=files.map(relativePath=>{const left=sha(join(a,relativePath)),right=sha(join(b,relativePath));if(left!==right)throw new Error(`RD1_DETERMINISM:${relativePath}`);return{relativePath,leftSha256:left,rightSha256:right,identical:true}});
writeFileSync(out,`${JSON.stringify({schemaVersion:'dlv3.stage10-rd1.determinism.v1',absoluteRootsDistinct:a!==b,entries,allIdentical:true},null,2)}\n`);
