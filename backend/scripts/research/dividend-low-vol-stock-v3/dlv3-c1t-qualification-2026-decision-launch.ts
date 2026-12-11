/**
 * Narrow host relay: reads no strategy code or market value until a pinned
 * isolated receiver consumes the exact human activation and returns READY.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { userInfo } from 'node:os';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const ROOT = realpathSync(fileURLToPath(new URL('../../../../', import.meta.url)));
const DOCS = 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3';
const META = `${DOCS}/productization-2026-10-26`;
const ACTIVATION_REQUEST = `${META}/156_C1T_2026_DECISION_ONLY_ACTIVATION_REQUEST.json`;
const ACTIVATION_SHA = 'c8d4f8c7074d013d870a64cda3ccd0ec93f146725ab5621ef1d19acea3b08855';
const SOURCE_REQUEST = `${META}/155_C1T_2026_FIRST_SLICE_SOURCE_ADMISSION_REQUEST.json`;
const LAUNCHER = 'scripts/research-sandbox.sh';
const READY = 'C1T_FIRST_DECISION_RECEIVER_READY';
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const h = /^[0-9a-f]{64}$/u;
type ArtifactPin = { bytes: number; sha256: string; path: string };

const BOOT = String.raw`
set -euo pipefail
test "$FAMS_RESEARCH_SANDBOX" = offline-v1
test ! -e /repo/backend/data/gpt-audit
test ! -e /repo/backend/prisma
e=node_modules/@esbuild/linux-x64/bin/esbuild
f=scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-qualification-2026-decision-stdin.ts
i=src/research/dividend-low-vol-stock-v3/c1t-shadow/qualification-2026/independent-first-opening.ts
pin() { test "$(sha256sum "$1" | cut -d" " -f1)" = "$2"; }
pin /usr/bin/node "$6"
pin "$e" "$7"
"$e" "$f" --bundle --platform=node --format=esm --metafile=/work/first-decision.meta.json --outfile=/work/first-decision.mjs >&2
"$e" "$i" --bundle --platform=node --format=esm --metafile=/work/first-opening-verifier.meta.json --outfile=/work/first-opening-verifier.mjs >&2
pin /work/first-decision.mjs "$4"
pin /work/first-opening-verifier.mjs "$5"
node -e 'const fs=require("node:fs"),c=require("node:crypto"),h=x=>c.createHash("sha256").update(x).digest("hex");for (let n=1;n<=2;n++){const k=n===1?"first-decision":"first-opening-verifier"; const m=JSON.parse(fs.readFileSync("/work/"+k+".meta.json"));const a=Object.keys(m.inputs).sort().map(path=>({path,sha256:h(fs.readFileSync(path))}));if(h(JSON.stringify(a))!==process.argv[n])process.exit(2);}' "$8" "$9"
node -e 'require("node:fs").writeFileSync("/work/first-decision-activation.json",Buffer.from(process.argv[1],"base64"),{flag:"wx",mode:0o600})' "$3"
rc=0
node /work/first-decision.mjs "$1" "$2" 2>/work/decision.stderr.log | tee /work/decision.stdout.log || rc=$?
cat /work/decision.stderr.log >&2
exit "$rc"
`;

async function main() {
  const [jobId, activationArgument, ...extra] = process.argv.slice(2);
  if (!jobId || !/^c1t-qual2026-first-slice-[A-Za-z0-9-]{1,48}$/u.test(jobId) ||
      !activationArgument || !h.test(activationArgument) || extra.length) throw new Error('C1T_DECISION_LAUNCH_ARGUMENTS');
  const checkpoint = resolve(ROOT, DOCS, 'CURRENT_STAGE_CHECKPOINT.md');
  let cp = readFileSync(checkpoint, 'utf8').split(/\r?\n/u);
  function trusted(key: string): string {
    const prefix = `  ${key}: `, rows = cp.filter(line => line.startsWith(prefix));
    return rows.length === 1 ? rows[0]!.slice(prefix.length) : '';
  }
  const lease = trusted('firstDecisionApprovedOwnerLeaseSha256');
  if (trusted('firstDecisionRealValueOpenAllowed') !== 'true' || trusted('firstOpeningRealValueOpenAllowed') !== 'false' ||
      trusted('firstDecisionApprovedIsolatedJobId') !== jobId || trusted('firstDecisionApprovedActivationSha256') !== activationArgument ||
      trusted('firstDecisionExactActivationRequestSha256') !== ACTIVATION_SHA ||
      trusted('firstDecisionLaunchSha256') !== sha(readFileSync(new URL(import.meta.url))) || !h.test(lease)) {
    throw new Error('C1T_DECISION_LAUNCH_NOT_AUTHORIZED');
  }
  const activationRequest = readFileSync(resolve(ROOT, ACTIVATION_REQUEST));
  if (sha(activationRequest) !== ACTIVATION_SHA) throw new Error('C1T_DECISION_LAUNCH_REQUEST_DRIFT');
  const config = JSON.parse(activationRequest.toString('utf8'));
  const runtime = config.runtime;
  const sourceRequest = readFileSync(resolve(ROOT, SOURCE_REQUEST));
  if (sha(sourceRequest) !== config.sourceRequestSha256 ||
      sha(readFileSync(resolve(ROOT, LAUNCHER))) !== runtime.sandboxSha256 ||
      sha(readFileSync(process.execPath)) !== runtime.nodeSha256) throw new Error('C1T_DECISION_LAUNCH_REQUEST_DRIFT');
  const source = JSON.parse(sourceRequest.toString('utf8'));
  const root = realpathSync(resolve(ROOT, source.acceptedGate3.root));
  if (!root.startsWith(ROOT + sep) ||
      sha(readFileSync(resolve(root, 'SHA256SUMS'))) !== source.acceptedGate3.sealSha256) {
    throw new Error('C1T_DECISION_LAUNCH_SOURCE_SEAL');
  }
  const entries: ArtifactPin[] = source.acceptedGate3.allowedSourceEntries;
  if (entries.length !== 13 || new Set(entries.map(x => x.path)).size !== entries.length) throw new Error('C1T_DECISION_LAUNCH_SOURCE_SET');
  const checked = entries.map(pin => {
    const target = resolve(root, pin.path);
    if (!target.startsWith(root + sep) || realpathSync(target) !== target) throw new Error('C1T_DECISION_LAUNCH_PATH');
    const info = lstatSync(target, { bigint: true });
    if (!info.isFile() || info.size !== BigInt(pin.bytes)) throw new Error('C1T_DECISION_LAUNCH_SOURCE_SIZE');
    return { target, info };
  });
  const activation = Buffer.from(JSON.stringify({
    schemaVersion: 'dlv3.c1t-2026.first-slice-activation.v1', requestSha256: config.sourceRequestSha256, jobId,
    owner: 'Codex', approvedBy: 'user', decisionOnly: true, ownerLeaseSha256: lease,
    allowNetwork: false, allowAnnualReplay: false, allowProduction: false, bundleSha256: runtime.decisionBundleSha256,
    independentOpeningVerifierSha256: runtime.openingVerifierBundleSha256,
  }));
  if (sha(activation) !== activationArgument) throw new Error('C1T_DECISION_LAUNCH_ACTIVATION_DRIFT');
  const operator = userInfo();
  if (operator.homedir !== '/home/administrator' || operator.uid < 1) throw new Error('C1T_DECISION_LAUNCH_OPERATOR');
  const userRuntime = `/run/user/${operator.uid}`;
  const jobRoot = resolve(operator.homedir, '.local/share/fams-research/jobs', jobId);
  const child = spawn('/bin/bash', [resolve(ROOT, LAUNCHER), jobId, '--', 'bash', '-ec', BOOT, 'c1t',
    activationArgument, jobId, activation.toString('base64'), runtime.decisionBundleSha256, runtime.openingVerifierBundleSha256,
    runtime.nodeSha256, runtime.nativeEsbuildSha256, runtime.decisionClosureSha256, runtime.openingVerifierClosureSha256,
  ], { cwd: ROOT, stdio: ['pipe', 'pipe', 'inherit'],
    // Explicit systemd transport environment: no caller shell startup hook,
    // loader variables, inherited PATH, or alternate launcher profile.
    env: { PATH: '/usr/sbin:/usr/bin:/sbin:/bin', HOME: operator.homedir, LANG: 'C.UTF-8',
      XDG_RUNTIME_DIR: userRuntime, DBUS_SESSION_BUS_ADDRESS: `unix:path=${userRuntime}/bus`,
      FAMS_RESEARCH_TIMEOUT_SECONDS: String(runtime.maxSeconds) } });
  // Install a handler immediately so a preflight rejection cannot race the caller.
  child.stdin.on('error', () => {});
  const exit = new Promise<number>(done => {
    child.on('error', () => done(2));
    child.on('close', code => done(code ?? 2));
  });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  let ready = false;
  let relay: Promise<void> | undefined;
  async function* exactSources() {
    for (const { target, info } of checked) {
      const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const now = await file.stat({ bigint: true });
        if (!now.isFile() || now.ino !== info.ino || now.dev !== info.dev || now.size !== info.size ||
            now.mtimeNs !== info.mtimeNs || now.ctimeNs !== info.ctimeNs) throw new Error('C1T_DECISION_LAUNCH_SOURCE_CHANGED');
        for await (const chunk of file.createReadStream({ autoClose: false, start: 0, end: Number(info.size) - 1 })) yield chunk as Buffer;
      } finally { await file.close(); }
    }
  }
  for await (const line of lines) {
    if (!ready) {
      try {
        if (line !== READY) throw new Error('C1T_DECISION_LAUNCH_HANDSHAKE');
        cp = readFileSync(checkpoint, 'utf8').split(/\r?\n/u);
        if (trusted('firstDecisionRealValueOpenAllowed') !== 'true' ||
            trusted('firstOpeningRealValueOpenAllowed') !== 'false' ||
            trusted('firstDecisionApprovedActivationSha256') !== activationArgument ||
            trusted('firstDecisionApprovedIsolatedJobId') !== jobId ||
            trusted('firstDecisionApprovedOwnerLeaseSha256') !== lease) throw new Error('C1T_DECISION_LAUNCH_ACTIVATION_DRIFT');
        const consumed = resolve(jobRoot, '.first-decision-consumed');
        if (realpathSync(jobRoot) !== jobRoot || !lstatSync(jobRoot).isDirectory() ||
            !lstatSync(consumed).isFile() || readFileSync(consumed, 'utf8') !== activationArgument + '\n') {
          throw new Error('C1T_DECISION_LAUNCH_CONSUMPTION_UNPROVED');
        }
      } catch (error) {
        child.stdin.destroy();
        throw error;
      }
      ready = true;
      relay = pipeline(Readable.from(exactSources()), child.stdin);
      // Preserve rejection for the final join without an unhandled-rejection race.
      void relay.catch(() => {});
    }
    process.stdout.write(line + '\n');
  }
  if (!ready) { child.stdin.destroy(); throw new Error('C1T_DECISION_LAUNCH_NOT_READY'); }
  const rc = await exit;
  await relay;
  process.exitCode = rc;
}

void main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : '';
  process.stderr.write((/^C1T_[A-Z0-9_]+$/u.test(message) ? message : 'C1T_DECISION_LAUNCH_FAILED') + '\n');
  process.exitCode = 2;
});
