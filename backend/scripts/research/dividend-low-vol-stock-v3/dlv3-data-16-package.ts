#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { arg, BACKEND, CONTRACT, CONTRACT_SHA256 } from './dlv3-data-16-common.js';
const sha = (v: Buffer | string) => createHash('sha256').update(v).digest('hex'), work = arg('work'), output = arg('output'), runId = basename(output);
if (!/^DLV3-STAGE16-R1-CODEX-\d{8}T\d{6}Z$/.test(runId) || existsSync(output) || resolve(output, '..') !== resolve(BACKEND, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch'))
    throw new Error('STAGE16_UNSAFE_OUTPUT');
const evidenceFiles = ['denominator.json', 'results.json', 'verification.json', 'falsification.json', 'unit.json', 'determinism.json', 'regression.json'];
for (const f of evidenceFiles)
    if (!existsSync(resolve(work, f)))
        throw new Error(`STAGE16_MISSING:${f}`);
const result = JSON.parse(readFileSync(resolve(work, 'results.json'), 'utf8')), verify = JSON.parse(readFileSync(resolve(work, 'verification.json'), 'utf8')), fals = JSON.parse(readFileSync(resolve(work, 'falsification.json'), 'utf8')), unit = JSON.parse(readFileSync(resolve(work, 'unit.json'), 'utf8')), det = JSON.parse(readFileSync(resolve(work, 'determinism.json'), 'utf8')), reg = JSON.parse(readFileSync(resolve(work, 'regression.json'), 'utf8'));
if (verify.status !== 'VERIFIED' || fals.failed || unit.failed || !det.identical || reg.failed)
    throw new Error('STAGE16_PREFLIGHT');
mkdirSync(resolve(output, 'evidence'), { recursive: true });
for (const f of evidenceFiles)
    cpSync(resolve(work, f), resolve(output, 'evidence', f));
cpSync(CONTRACT, resolve(output, 'contract.md'));
const roots = [resolve(BACKEND, 'src/research/dividend-low-vol-stock-v3/orthogonal-alpha/targets.ts'), resolve(BACKEND, 'src/research/dividend-low-vol-stock-v3/orthogonal-alpha/index.ts'), ...readdirSync(resolve(BACKEND, 'scripts/research/dividend-low-vol-stock-v3')).filter(n => /^dlv3-data-16-.*\.ts$/.test(n)).map(n => resolve(BACKEND, 'scripts/research/dividend-low-vol-stock-v3', n))], closure = new Set<string>(), visit = (p: string) => { p = resolve(p); if (closure.has(p) || !existsSync(p))
    return; closure.add(p); for (const m of readFileSync(p, 'utf8').matchAll(/(?:from\s*|import\s*\()(['"])(\.[^'"]+)\1/g)) {
    let child = resolve(dirname(p), m[2]!);
    if (child.endsWith('.js'))
        child = child.slice(0, -3) + '.ts';
    else if (!/\.[cm]?[jt]s$/.test(child))
        child += '.ts';
    visit(child);
} };
for (const root of roots)
    visit(root);
for (const p of [resolve(BACKEND, 'package.json'), resolve(BACKEND, 'tsconfig.dlv3-scripts.json')])
    closure.add(p);
for (const source of [...closure].sort()) {
    const rel = relative(BACKEND, source).replaceAll('\\', '/'), dest = resolve(output, 'source-surface', rel);
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(source, dest);
}
const sourceRows = [...closure].sort().map(p => ({ path: relative(BACKEND, p).replaceAll('\\', '/'), sha256: sha(readFileSync(p)), bytes: statSync(p).size }));
writeFileSync(resolve(output, 'SOURCES.json'), `${JSON.stringify({ files: sourceRows, treeDigest: sha(sourceRows.map(r => `${r.sha256}  ${r.path}`).join('\n') + '\n') }, null, 2)}\n`);
const walk = (root: string): string[] => readdirSync(root, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(resolve(root, e.name)) : [resolve(root, e.name)]), payload = walk(output).sort().map(p => ({ path: relative(output, p).replaceAll('\\', '/'), sha256: sha(readFileSync(p)), bytes: statSync(p).size })), digest = sha(payload.map(r => `${r.sha256}  ${r.path}`).join('\n') + '\n');
writeFileSync(resolve(output, 'payload-manifest.json'), `${JSON.stringify({ files: payload, treeDigest: digest }, null, 2)}\n`);
writeFileSync(resolve(output, 'CANDIDATE.json'), `${JSON.stringify({ runId, attempt: 'R1', status: result.status, contractSha256: CONTRACT_SHA256, candidateArms: result.candidates, denominator: result.denominator, payloadTreeDigest: digest, sourceFileCount: sourceRows.length, gateAccepted: false, productionEligible: false, downstreamEntryAllowed: false, nextGate: 'GATE16_HISTORICAL_RESEARCH_ACCEPTANCE' }, null, 2)}\n`);
writeFileSync(resolve(output, 'STATUS'), `${result.status}\n`);
const seal = walk(output).sort();
writeFileSync(resolve(output, 'SHA256SUMS'), seal.map(p => `${sha(readFileSync(p))}  ${relative(output, p).replaceAll('\\', '/')}`).join('\n') + '\n');
console.log(JSON.stringify({ runId, status: result.status, payloadTreeDigest: digest, sourceFiles: sourceRows.length, files: seal.length + 1 }));
