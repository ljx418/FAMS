#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';

const i=process.argv.indexOf('--candidate');const candidate=i>=0&&process.argv[i+1]?resolve(process.argv[i+1]!):'';if(!candidate)throw new Error('missing --candidate');
const sha=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
const replay=(prefix:string)=>{const root=mkdtempSync(join(tmpdir(),prefix));cpSync(resolve(candidate,'source-surface'),resolve(root,'source-surface'),{recursive:true});cpSync(resolve(candidate,'governance'),resolve(root,'governance'),{recursive:true});const entries:string[]=[];const walk=(dir:string)=>{for(const name of readdirSync(dir).sort()){const path=resolve(dir,name);if(statSync(path).isDirectory())walk(path);else entries.push(relative(root,path).split(sep).join('/'));}};walk(root);const manifest=entries.sort().map((path)=>({path,sha256:sha(readFileSync(resolve(root,path)))}));return{root,manifest,digest:sha(JSON.stringify(manifest))};};
const a=replay('dlv3-stage9b-replay-a-'),b=replay('dlv3-stage9b-replay-b-');assert.notEqual(a.root,b.root);assert.equal(a.digest,b.digest);assert.deepEqual(a.manifest,b.manifest);
const surface=JSON.parse(readFileSync(resolve(candidate,'source-surface.json'),'utf8')) as {count:number;files:Array<{path:string;sha256:string}>};assert.equal(surface.count,surface.files.length);for(const row of surface.files){const path=resolve(candidate,'source-surface',row.path);assert.equal(sha(readFileSync(path)),row.sha256)}
process.stdout.write(`${JSON.stringify({schemaVersion:'dlv3.stage9b-r1-two-root-replay.v1',passed:surface.files.length+2,failed:0,skipped:0,rootsDistinct:true,manifestIdentical:true,pathIndependentDigest:a.digest,sourceFiles:surface.files.length})}\n`);
