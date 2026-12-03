import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

if (process.env.FAMS_RESEARCH_SANDBOX !== 'platform-candidate-v1'
  || process.env.FAMS_PLATFORM_CANDIDATE !== '1' || !fs.existsSync('/limits/memory.peak'))
  throw Error('ISOLATED_NATIVE_BUILD_REQUIRED');

const mode = process.argv[2];
const workflowPackage = mode === 'workflow-package';
const packaging = mode === 'native-package' || workflowPackage;
const freshness = mode === 'workflow-freshness';
if (!packaging && !freshness && mode !== 'native-build') throw Error('NATIVE_BUILD_MODE_REFUSED');
const identity = (packaging || freshness) ? JSON.parse(fs.readFileSync('/work/source-identity.json', 'utf8')) : null;
const root = '/work/candidate', modules = root + '/node_modules';
const results = '/work/results';
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const packageTools = packaging ? await import('./native-candidate-artifacts.mjs') : null;
if (workflowPackage) {
  packageTools.workflowPackageScripts(identity);
  if (sha(fs.readFileSync('/repo/SHA256SUMS')) !== identity.sourceDigest) throw Error('PACKAGE_SOURCE_DIGEST_DRIFT');
}
fs.mkdirSync(results, { recursive: true });
fs.mkdirSync(modules, { recursive: true });
fs.cpSync('/repo/backend/src', root + '/src', { recursive: true });
fs.cpSync('/repo/backend/prisma', root + '/prisma', { recursive: true });
for (const name of ['package.json', 'tsconfig.json']) fs.copyFileSync('/repo/backend/' + name, root + '/' + name);
if (packaging) fs.copyFileSync('/repo/backend/package-lock.json', root + '/package-lock.json');
else fs.cpSync('/repo/backend/config', root + '/config', { recursive: true });
if (workflowPackage) {
  const relative = packageTools.workflowPackageConfig.path.slice('backend/'.length);
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync('/repo/' + packageTools.workflowPackageConfig.path, target, fs.constants.COPYFILE_EXCL);
}

// Reuse read-only packages but keep Prisma's wrapper and generated client local.
for (const entry of fs.readdirSync('/repo/backend/node_modules', { withFileTypes: true })) {
  if (entry.name === '.prisma') continue;
  if (entry.name !== '@prisma') {
    fs.symlinkSync('/repo/backend/node_modules/' + entry.name, modules + '/' + entry.name);
    continue;
  }
  fs.mkdirSync(modules + '/@prisma');
  for (const name of fs.readdirSync('/repo/backend/node_modules/@prisma')) {
    const from = '/repo/backend/node_modules/@prisma/' + name, to = modules + '/@prisma/' + name;
    if (name === 'client') fs.cpSync(from, to, { recursive: true });
    else fs.symlinkSync(from, to);
  }
}
const checks = [];
function run(name, script, args, extraEnv = {}, logName = name) {
  process.stdout.write('NATIVE_BUILD_STEP ' + name + '\n');
  const result = spawnSync('/usr/bin/node', [script, ...args], {
    cwd: root, encoding: 'utf8', timeout: 300000, maxBuffer: 16 * 1024 ** 2,
    env: { ...process.env, ...extraEnv, PRISMA_SKIP_POSTINSTALL_GENERATE: 'true',
      ...(packaging ? { PRISMA_GENERATE_SKIP_AUTOINSTALL: 'true' } : {}),
      CHECKPOINT_DISABLE: '1', PRISMA_HIDE_UPDATE_MESSAGE: '1' },
  });
  fs.writeFileSync(results + '/' + logName + '-stdout.log', result.stdout ?? '');
  fs.writeFileSync(results + '/' + logName + '-stderr.log', result.stderr ?? '');
  process.stdout.write(result.stdout ?? '');
  process.stderr.write(result.stderr ?? '');
  checks.push({ name, exitCode: result.status, signal: result.signal, error: result.error?.message ?? null });
  return result.status === 0;
}

// S-F internal mode: affected workflow freshness validation over the frozen source overlay.
// It builds no release package, exports nothing, builds no frontend, calls no HTTP/MCP and
// installs or restarts no service. The first failing step ends the batch and keeps its cause.
async function runWorkflowFreshness() {
  const workflow = await import('./native-workflow-source-inputs.mjs');
  const controller = workflow.createWorkflowFreshnessController();
  const schema = root + '/prisma/schema.prisma';
  const generated = modules + '/.prisma/client/schema.prisma';
  const cli = '/repo/backend/node_modules/prisma/build/index.js';
  const dbEnv = {
    DATABASE_URL: workflow.WORKFLOW_FRESHNESS_DATABASE_URL,
    FAMS_SQLITE_DATABASE_PATH: workflow.WORKFLOW_FRESHNESS_DATABASE_PATH,
    FAMS_TEST_ISOLATED_DB: '1',
  };
  let sourceSchemaSha256 = null, formattedSchemaSha256 = null, generatedSchemaSha256 = null, modelCount = null;
  const testFiles = [];

  const record = (name, exitCode, signal, error) => {
    checks.push({ name, exitCode, signal: signal ?? null, error: error ?? null });
    controller.record({ name, exitCode, signal: signal ?? null, error: error ?? null });
  };
  const runStep = (name, script, args, extraEnv = {}, logName = name, postCheck = null) => {
    const passed = run(name, script, args, extraEnv, logName);
    const entry = checks[checks.length - 1];
    let exitCode = entry.exitCode, signal = entry.signal, error = entry.error;
    if (passed && postCheck) {
      const verdict = postCheck();
      if (verdict) { exitCode = 1; error = verdict; entry.exitCode = 1; entry.error = verdict; }
    }
    controller.record({ name, exitCode, signal, error });
    return exitCode === 0;
  };

  const finish = () => {
    const summary = controller.summary();
    const dimension = name => {
      const found = controller.results.find(result => result.name === name);
      if (!found) return { status: 'not_run', exitCode: null, signal: null, error: null };
      const failed = !(found.exitCode === 0 && !found.signal && !found.error);
      return { status: failed ? 'failed' : 'passed', exitCode: found.exitCode, signal: found.signal, error: found.error };
    };
    const execution = {
      mode: 'workflow-freshness', exitCode: summary.green ? 0 : 1, checks,
      plan: controller.plan.map(step => step.name), steps: controller.results,
      summary, firstFailure: summary.firstFailure,
      schema: { sourceSchemaSha256, formattedSchemaSha256, generatedSchemaSha256, modelCount },
      client: { generatedInsideTask: generatedSchemaSha256 !== null, prismaVersion: JSON.parse(fs.readFileSync(modules + '/@prisma/client/package.json', 'utf8')).version },
      database: {
        path: workflow.WORKFLOW_FRESHNESS_DATABASE_PATH, url: workflow.WORKFLOW_FRESHNESS_DATABASE_URL,
        isolated: true, oneTime: true, environmentVariablesConsistent: true,
        createdInsideIsolatedProcess: controller.results.some(result => result.name === 'prepare-disposable-db'
          && result.exitCode === 0 && !result.signal && !result.error),
        hostPrismaUsed: false, applicationStarted: false,
      },
      testFiles, dimensions: {
        syntaxParse: dimension('parse-overlay-source'),
        strictTypes: dimension('strict-native-types'),
        sqlite: dimension('prepare-disposable-db'),
        realAccount: { status: 'not_run', reason: 'no account input admitted: realInputs=[] and financialInputMapping=false' },
        liveDeployment: { status: 'not_run', reason: 'no release package, export, frontend build, HTTP/MCP call, install or service restart in this mode' },
      },
      overlay: identity.workflowFreshnessOverlay ?? null,
      declaredStaticDependencies: workflow.WORKFLOW_FRESHNESS_STATIC_DEPENDENCIES,
      sourceDigest: identity.sourceDigest ?? null, sourceMode: identity.mode ?? null,
      realInputs: [], financialInputMapping: false, inputKind: identity.inputKind ?? null,
      releasePackageBuilt: false, windowsArtifactsExported: false, frontendBuilt: false,
      httpOrMcpCalled: false, serviceInstalledOrRestarted: false, productionActions: false,
      network: 'private_namespace_loopback_only', businessRequests: 0, researchExecution: false,
      pidLimit: fs.readFileSync('/limits/pids.max', 'utf8').trim(),
      memoryPeak: fs.readFileSync('/limits/memory.peak', 'utf8').trim(),
    };
    fs.writeFileSync(results + '/execution.json', JSON.stringify(execution, null, 2));
    process.exitCode = execution.exitCode;
    return execution.exitCode;
  };

  // 1. Syntax/parse only over the frozen overlay source set. No type checking, no emit.
  const parseName = controller.plan[0].name;
  process.stdout.write('NATIVE_BUILD_STEP ' + parseName + '\n');
  const tsModule = await import('/repo/backend/node_modules/typescript/lib/typescript.js');
  const ts = tsModule.default ?? tsModule;
  if (!ts || typeof ts.transpileModule !== 'function') throw Error('TYPESCRIPT_API_UNAVAILABLE');
  const parseOut = [], parseErr = [];
  for (const relative of workflow.WORKFLOW_FRESHNESS_OVERLAY_PATHS) {
    const absolute = root + '/' + workflow.overlayPathToBackendRelative(relative);
    if (!fs.existsSync(absolute)) { parseErr.push('OVERLAY_SOURCE_MISSING ' + relative); continue; }
    const bytes = fs.readFileSync(absolute);
    if (relative.endsWith('.json')) {
      try { JSON.parse(bytes.toString('utf8')); parseOut.push('PARSE_OK ' + relative); }
      catch (error) { parseErr.push('PARSE_ERROR ' + relative + ' ' + error.message); }
      continue;
    }
    const outcome = ts.transpileModule(bytes.toString('utf8'), {
      reportDiagnostics: true, fileName: relative,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext, isolatedModules: true },
    });
    const errors = (outcome.diagnostics ?? []).filter(diagnostic => diagnostic.category === ts.DiagnosticCategory.Error);
    if (errors.length) {
      for (const diagnostic of errors)
        parseErr.push('PARSE_ERROR ' + relative + ' ' + ts.flattenDiagnosticMessageText(diagnostic.messageText, ' '));
    } else parseOut.push('PARSE_OK ' + relative);
  }
  const parseExit = parseErr.length ? 1 : 0;
  fs.writeFileSync(results + '/' + parseName + '-stdout.log', parseOut.join('\n') + (parseOut.length ? '\n' : ''));
  fs.writeFileSync(results + '/' + parseName + '-stderr.log', parseErr.join('\n') + (parseErr.length ? '\n' : ''));
  process.stdout.write(parseOut.join('\n') + (parseOut.length ? '\n' : ''));
  process.stderr.write(parseErr.join('\n') + (parseErr.length ? '\n' : ''));
  record(parseName, parseExit, null, parseExit ? 'OVERLAY_PARSE_FAILED' : null);
  if (!controller.shouldContinue()) { finish(); return; }

  // 2. Schema format and local client generation for this task only.
  sourceSchemaSha256 = sha(fs.readFileSync(schema));
  fs.copyFileSync(schema, results + '/native-source-schema.prisma');
  fs.chmodSync(schema, 0o600);
  if (!runStep('format-task-schema', cli, ['format', '--schema', schema])) { finish(); return; }
  formattedSchemaSha256 = sha(fs.readFileSync(schema));
  if (!runStep('generate-native-client', cli, ['generate', '--schema', schema], {}, 'generate-native-client', () => {
    if (!fs.existsSync(generated) || fs.realpathSync(path.dirname(generated)) !== path.dirname(generated))
      return 'LOCAL_GENERATED_CLIENT_REQUIRED';
    generatedSchemaSha256 = sha(fs.readFileSync(generated));
    fs.copyFileSync(schema, results + '/task-formatted-schema.prisma');
    fs.copyFileSync(generated, results + '/generated-client-schema.prisma');
    modelCount = (fs.readFileSync(generated, 'utf8').match(/^model\s+\w+\s+\{/gm) ?? []).length;
    if (generatedSchemaSha256 !== formattedSchemaSha256) return 'GENERATED_SCHEMA_MISMATCH';
    if (modelCount !== workflow.WORKFLOW_FRESHNESS_MODEL_COUNT) return 'GENERATED_MODEL_COUNT_MISMATCH';
    return null;
  })) { finish(); return; }

  // 3. One strict no-emit type check over the assembled source.
  if (!runStep('strict-native-types', '/repo/backend/node_modules/typescript/bin/tsc',
    ['--noEmit', '--pretty', 'false', '-p', root + '/tsconfig.json'])) { finish(); return; }

  // 4. One-time disposable database for this mode only, inside the isolated process.
  if (fs.existsSync(workflow.WORKFLOW_FRESHNESS_DATABASE_PATH)) {
    record('prepare-disposable-db', 1, null, 'WORKFLOW_FRESHNESS_DATABASE_NOT_ONE_TIME');
    finish(); return;
  }
  if (!runStep('prepare-disposable-db', cli,
    ['db', 'push', '--schema', schema, '--skip-generate', '--accept-data-loss'], dbEnv)) { finish(); return; }

  // 5. The fixed per-file serial test list. A missing file is a failure, never a skip.
  for (const file of workflow.WORKFLOW_FRESHNESS_TEST_FILES) {
    const absolute = root + '/' + file;
    if (!fs.existsSync(absolute)) {
      record('test:' + file, 1, null, 'TEST_SOURCE_MISSING');
      testFiles.push({ file, status: 'missing', exitCode: 1, signal: null });
      finish(); return;
    }
    const logName = 'test-' + file.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    const passed = runStep('test:' + file, '/repo/backend/node_modules/tsx/dist/cli.mjs',
      ['--test', absolute], dbEnv, logName);
    const entry = checks[checks.length - 1];
    testFiles.push({ file, status: passed ? 'passed' : 'failed', exitCode: entry.exitCode, signal: entry.signal });
    if (!passed) { finish(); return; }
  }
  finish();
}

if (freshness) {
  await runWorkflowFreshness();
  process.exit(process.exitCode ?? 0);
}

const schema = root + '/prisma/schema.prisma';
const generated = modules + '/.prisma/client/schema.prisma';
const cli = '/repo/backend/node_modules/prisma/build/index.js';
fs.copyFileSync(schema, results + '/native-source-schema.prisma');
const sourceSchemaSha256 = sha(fs.readFileSync(schema));
if (packaging && (identity.financialInputMapping !== false || identity.realInputs?.length !== 0
  || sourceSchemaSha256 !== identity.packageBaseline?.sourceSchemaSha256))
  throw Error(`PACKAGE_BASELINE_INVALIDATED:${workflowPackage ? '851' : '842'} source schema or isolation`);
fs.chmodSync(schema, 0o600);
let ok = run('format-task-schema', cli, ['format', '--schema', schema]);
const formattedSchemaSha256 = sha(fs.readFileSync(schema));
if (ok) ok = run('generate-native-client', cli, ['generate', '--schema', schema]);
let generatedSchemaSha256 = null;
if (ok) {
  if (!fs.existsSync(generated) || fs.realpathSync(path.dirname(generated)) !== path.dirname(generated))
    throw Error('LOCAL_GENERATED_CLIENT_REQUIRED');
  generatedSchemaSha256 = sha(fs.readFileSync(generated));
  fs.copyFileSync(schema, results + '/task-formatted-schema.prisma');
  fs.copyFileSync(generated, results + '/generated-client-schema.prisma');
  if (generatedSchemaSha256 !== formattedSchemaSha256) throw Error('GENERATED_SCHEMA_MISMATCH');
  if (packaging && (generatedSchemaSha256 !== identity.packageBaseline.generatedSchemaSha256
    || (fs.readFileSync(generated, 'utf8').match(/^model\s+\w+\s+\{/gm) ?? []).length !== 99))
    throw Error(`PACKAGE_BASELINE_INVALIDATED:${workflowPackage ? '851' : '842'} generated 99-model schema`);
  ok = run('strict-native-types', '/repo/backend/node_modules/typescript/bin/tsc', ['--noEmit', '--pretty', 'false', '-p', root + '/tsconfig.json']);
}
if (ok) ok = run('compile-native-backend', '/repo/backend/node_modules/typescript/bin/tsc', ['--pretty', 'false', '-p', root + '/tsconfig.json']);
if (ok && !packaging) {
  const env = { DATABASE_URL: 'file:/tmp/fams-history-preheat.native-build.db',
    FAMS_SQLITE_DATABASE_PATH: '/tmp/fams-history-preheat.native-build.db', FAMS_TEST_ISOLATED_DB: '1' };
  ok = run('prepare-disposable-db', cli, ['db', 'push', '--schema', schema, '--skip-generate', '--accept-data-loss'], env);
  if (ok) {
    for (const [name, file] of [
      ['fund-identity-db-controls', 'src/services/market-data/assetTrendFundIsolationDb.test.ts'],
      ['operation-range-db-controls', 'src/routes/operationHoldingsHistoryDb.test.ts'],
      ['operation-route-controls', 'src/routes/operationHoldingsHistory.test.ts'],
    ]) {
      const passed = run(name, '/repo/backend/node_modules/tsx/dist/cli.mjs', ['--test', root + '/' + file], env);
      ok = passed && ok;
    }
  }
}
fs.writeFileSync(results + '/execution.json', JSON.stringify({
  mode, exitCode: ok ? 0 : 1, checks,
  ...(packaging ? { dbPush: false, appStarted: false, inheritedEngineeringControls: identity.packageBaseline.inheritedEngineeringControls } : {}),
  sourceSchemaSha256: sha(fs.readFileSync('/repo/backend/prisma/schema.prisma')), formattedSchemaSha256, generatedSchemaSha256,
  sourceTsconfigSha256: sha(fs.readFileSync('/repo/backend/tsconfig.json')),
  sourceManifestSha256: sha(fs.readFileSync('/repo/SHA256SUMS')),
  compilerRulesUnmodified: true, clientGeneratedInsideTask: generatedSchemaSha256 !== null,
  inputKind: 'native_source_and_synthetic_engineering_controls_only', productionActions: false,
  network: 'private_namespace_loopback_only', pidLimit: fs.readFileSync('/limits/pids.max', 'utf8').trim(),
  memoryPeak: fs.readFileSync('/limits/memory.peak', 'utf8').trim(),
}, null, 2));
if (ok && packaging) {
  const { pinnedPackageVersions, writeCandidateManifest } = packageTools;
  const runtimePackage = JSON.parse(fs.readFileSync(root + '/package.json', 'utf8'));
  const generatedPackage = JSON.parse(fs.readFileSync(modules + '/.prisma/client/package.json', 'utf8'));
  const wrapper = JSON.parse(fs.readFileSync(modules + '/@prisma/client/package.json', 'utf8'));
  if (generatedPackage.version !== wrapper.version) throw Error('PACKAGE_PRISMA_CLIENT_VERSION_MISMATCH');
  const { '@prisma/client': _bundledClient, ...externalDependencies } = runtimePackage.dependencies;
  writeCandidateManifest('/work', identity, {
    entrypoint: 'backend/dist/index.js', compilerChecks: checks, sourceSchemaSha256, formattedSchemaSha256,
    generatedSchemaSha256, modelCount: 99, prismaVersion: wrapper.version,
    builder: { node: process.version, nativePlatform: process.platform, nativeArch: process.arch, openssl: process.versions.openssl },
    externalRequirements: {
      runtimePackages: pinnedPackageVersions('/repo/backend', externalDependencies),
      buildToolchainManifestSha256: identity.toolchainManifestSha256,
      piSupplement: { manifestSha256: identity.piSupplement.manifestSha256, sumsSha256: identity.piSupplement.sumsSha256 },
      sealedRuntimeConfig: identity.packageBaseline.sealedRuntimeConfig,
      target: 'Compatible Node runtime and native Prisma engine, separately authorized service configuration and database. Prisma client is generated for the task platform.',
    },
  });
}
process.exitCode = ok ? 0 : 1;
