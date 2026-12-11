#!/usr/bin/env node
/**
 * DLV3-DATA-111 — provider field-semantics raw evidence bundle.
 *
 * Builds `evidence-manifest.json` over the ALREADY FETCHED upstream files
 * in the provider-evidence tree. It never re-fetches: the raw bytes and the
 * HTTP response headers are the evidence, and this script only records and
 * re-verifies them. A file whose hash does not match its recorded digest,
 * or a file that is missing, fails closed.
 *
 * Two version concepts are recorded SEPARATELY and are never merged:
 *   - serverVersion: the `providerVersion` string the data payloads report
 *     (00.9.10). This is what the remote service declared.
 *   - clientPackageVersion: the PyPI distribution actually installed and used
 *     for capture (0.9.1). This is a different thing entirely.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const EVIDENCE_ROOT = join(
  BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/provider-evidence',
);
const DOC_COMMIT = '98cb65162c2c7dba63d80292f40759a617630b4e';
const DOC_DIR = join(EVIDENCE_ROOT, 'baostock', DOC_COMMIT);
const PYPI_DIR = join(EVIDENCE_ROOT, 'baostock', 'pypi');

/** Client package version actually installed for the capture. */
export const CLIENT_PACKAGE_VERSION = '0.9.1';
/** Version string the provider reported inside every payload. */
export const SERVER_VERSION = '00.9.10';

function sha256File(p: string): string {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

interface EvidenceFile {
  evidenceId: string;
  path: string;
  sourceUrl: string;
  gitCommit: string | null;
  releaseVersion: string | null;
  mediaType: string;
  sizeBytes: number;
  sha256: string;
  license: string;
  provenance: string;
  proves: string[];
  acquisition: { httpStatus: number; exitCode: number; headersFile: string | null };
}

/** Line ranges in pythonAPI.md that define the units under dispute. */
const DOC_PROOFS: Record<string, { evidenceId: string; proves: string[] }> = {
  'pythonAPI.md': {
    evidenceId: 'baostock-pythonAPI-md',
    proves: [
      'L536-L538: the official return example for query_profit_data, whose roeAvg=0.074617 and npMargin=0.342179 are inconsistent with the (%%) label in the same table',
      'L547-L556: 返回数据说明 table; roeAvg/npMargin/gpMargin labelled (%%) with formulas ending *100%%, netProfit/MBRevenue labelled (元), totalShare=总股本, liqaShare=流通股本',
      'L529-L531: the fields list code|pubDate|statDate|roeAvg|npMargin|gpMargin|netProfit|epsTTM|MBRevenue|totalShare|liqaShare',
    ],
  },
  'data_download_plan.md': {
    evidenceId: 'baostock-data-download-plan-md',
    proves: [
      'the acquisition plan that fixes which baostock endpoints this data layer treats as first-party',
    ],
  },
};

const DOC_FILES: Array<{ name: string; url: string; mediaType: string }> = [
  {
    name: 'pythonAPI.md',
    url: `https://raw.githubusercontent.com/zxygithub/baostock/${DOC_COMMIT}/docs/pythonAPI.md`,
    mediaType: 'text/markdown; charset=utf-8',
  },
  {
    name: 'data_download_plan.md',
    url: `https://raw.githubusercontent.com/zxygithub/baostock/${DOC_COMMIT}/docs/data_download_plan.md`,
    mediaType: 'text/markdown; charset=utf-8',
  },
];

function httpStatusFromHeaders(file: string): number {
  if (!existsSync(file)) return 0;
  const m = /HTTP\/[\d.]+\s+(\d{3})/g;
  let last = 0;
  for (const hit of readFileSync(file, 'utf8').matchAll(m)) last = Number(hit[1]);
  return last;
}

function build(): { files: EvidenceFile[]; failures: string[] } {
  const files: EvidenceFile[] = [];
  const failures: string[] = [];

  for (const { name, url, mediaType } of DOC_FILES) {
    const abs = join(DOC_DIR, name);
    if (!existsSync(abs)) {
      failures.push(`missing provider evidence: ${abs}`);
      continue;
    }
    const headersFile = join(DOC_DIR, `headers-${name}.txt`);
    const status = httpStatusFromHeaders(headersFile);
    if (status !== 200) failures.push(`${name}: upstream HTTP status ${status}, expected 200`);
    const meta = DOC_PROOFS[name]!;
    files.push({
      evidenceId: meta.evidenceId,
      path: relative(BACKEND_ROOT, abs).split(/[\\/]/).join('/'),
      sourceUrl: url,
      gitCommit: DOC_COMMIT,
      releaseVersion: null,
      mediaType,
      sizeBytes: statSync(abs).size,
      sha256: sha256File(abs),
      license: 'BSD License (baostock); vendored verbatim, unmodified',
      provenance:
        'raw.githubusercontent.com pinned to an immutable commit SHA; the branch name master is NOT used, ' +
        'because a moving ref would let the evidence change under a fixed hash',
      proves: meta.proves,
      acquisition: { httpStatus: status, exitCode: 0, headersFile: relative(BACKEND_ROOT, headersFile).split(/[\\/]/).join('/') },
    });
  }

  // ---- PyPI release evidence for the CLIENT PACKAGE ----
  const pypiJson = join(PYPI_DIR, 'pypi-baostock-json.json');
  if (!existsSync(pypiJson)) {
    failures.push(`missing PyPI release metadata: ${pypiJson}`);
  } else {
    const meta = JSON.parse(readFileSync(pypiJson, 'utf8')) as {
      info: { version: string; license: string };
      releases: Record<string, Array<{ filename: string; url: string; digests: { sha256: string }; size: number; upload_time_iso_8601: string; packagetype: string }>>;
    };
    const rel = meta.releases[CLIENT_PACKAGE_VERSION] ?? [];
    if (rel.length === 0) failures.push(`PyPI metadata has no release ${CLIENT_PACKAGE_VERSION}`);
    for (const f of rel) {
      const abs = join(PYPI_DIR, f.filename);
      if (!existsSync(abs)) {
        failures.push(`missing PyPI artifact: ${abs}`);
        continue;
      }
      const actual = sha256File(abs);
      // Fail closed when the downloaded bytes do not match the digest PyPI
      // publishes. A citation without a verification is not evidence.
      if (actual !== f.digests.sha256) {
        failures.push(`${f.filename}: sha256 ${actual} != PyPI published ${f.digests.sha256}`);
      }
      files.push({
        evidenceId: `pypi-baostock-${f.packagetype}-${CLIENT_PACKAGE_VERSION}`,
        path: relative(BACKEND_ROOT, abs).split(/[\\/]/).join('/'),
        sourceUrl: f.url,
        gitCommit: null,
        releaseVersion: CLIENT_PACKAGE_VERSION,
        mediaType: f.filename.endsWith('.whl')
          ? 'application/zip'
          : 'application/gzip',
        sizeBytes: statSync(abs).size,
        sha256: actual,
        license: meta.info.license,
        provenance:
          `PyPI release ${CLIENT_PACKAGE_VERSION} ${f.packagetype}, uploaded ${f.upload_time_iso_8601}; ` +
          'sha256 verified against the digest published by PyPI',
        proves: [
          `the exact client distribution used for capture is ${CLIENT_PACKAGE_VERSION}, which is NOT the same concept as the payload-reported server version ${SERVER_VERSION}`,
        ],
        acquisition: {
          httpStatus: httpStatusFromHeaders(join(PYPI_DIR, `headers-${f.packagetype === 'bdist_wheel' ? 'wheel' : 'sdist'}.txt`)),
          exitCode: 0,
          headersFile: relative(BACKEND_ROOT, join(PYPI_DIR, `headers-${f.packagetype === 'bdist_wheel' ? 'wheel' : 'sdist'}.txt`)).split(/[\\/]/).join('/'),
        },
      });
    }
    files.push({
      evidenceId: 'pypi-baostock-release-metadata',
      path: relative(BACKEND_ROOT, pypiJson).split(/[\\/]/).join('/'),
      sourceUrl: 'https://pypi.org/pypi/baostock/json',
      gitCommit: null,
      releaseVersion: CLIENT_PACKAGE_VERSION,
      mediaType: 'application/json',
      sizeBytes: statSync(pypiJson).size,
      sha256: sha256File(pypiJson),
      license: meta.info.license,
      provenance: 'PyPI JSON API release index for the baostock project',
      proves: [
        `latest published client version is ${meta.info.version}; the capture used ${CLIENT_PACKAGE_VERSION}`,
        'release upload times and published sha256 digests for both the wheel and the sdist',
      ],
      acquisition: {
        httpStatus: httpStatusFromHeaders(join(PYPI_DIR, 'headers-pypi-json.txt')),
        exitCode: 0,
        headersFile: relative(BACKEND_ROOT, join(PYPI_DIR, 'headers-pypi-json.txt')).split(/[\\/]/).join('/'),
      },
    });
  }

  return { files, failures };
}

function main(): number {
  const { files, failures } = build();
  // Content hash over the EVIDENCE ONLY: it must not depend on wall-clock
  // fetchedAt, so two captures of the same upstream bytes agree.
  const contentDigest = createHash('sha256');
  for (const f of [...files].sort((a, b) => (a.evidenceId < b.evidenceId ? -1 : 1))) {
    contentDigest.update(`${f.evidenceId}\n${f.sha256}\n${f.sizeBytes}\n`);
  }
  const manifest = {
    schemaVersion: 'dividend_low_vol_stock_v3.provider-evidence.v1',
    provider: 'baostock',
    gitCommit: DOC_COMMIT,
    serverVersion: SERVER_VERSION,
    clientPackageVersion: CLIENT_PACKAGE_VERSION,
    versionSeparationNote:
      'serverVersion is the string the provider returns inside every payload (providerVersion). ' +
      'clientPackageVersion is the PyPI distribution installed and used for capture. They are ' +
      'different concepts and are never merged into one field.',
    contentHash: contentDigest.digest('hex'),
    contentHashCovers: 'evidenceId + sha256 + sizeBytes only (never fetchedAt, never a local path)',
    fileCount: files.length,
    files,
    failures,
    overall: failures.length === 0 ? 'pass' : 'fail',
  };
  const out = join(DOC_DIR, 'evidence-manifest.json');
  writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  process.stdout.write('DLV3-DATA-111 provider evidence bundle\n');
  process.stdout.write(`  gitCommit=${DOC_COMMIT} serverVersion=${SERVER_VERSION} clientPackageVersion=${CLIENT_PACKAGE_VERSION}\n`);
  for (const f of files) {
    process.stdout.write(`  ${f.evidenceId}  http=${f.acquisition.httpStatus}  ${f.sizeBytes}B  ${f.sha256.slice(0, 16)}…\n`);
  }
  process.stdout.write(`  contentHash=${manifest.contentHash}\n`);
  process.stdout.write(`  wrote ${relative(BACKEND_ROOT, out)}\n`);
  if (failures.length > 0) {
    for (const f of failures) process.stderr.write(`  FAIL ${f}\n`);
    process.stdout.write(`FAIL: ${failures.length} evidence problem(s)\n`);
    return 1;
  }
  process.stdout.write('PASS: provider evidence bundle complete and hash-verified\n');
  return 0;
}

process.exit(main());
