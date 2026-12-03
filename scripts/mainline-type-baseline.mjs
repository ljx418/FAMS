const pins = {
  backend: {
    'backend/tsconfig.json': 'b9877005e44d6fa0faf530975903640faa234625888ccb7144856e3051fd6226',
    'backend/src/services/chat/chatLlmPlannerService.ts': '8581c98af3185687a04caeda46d9149e3c8e87e4ae8e493fa8962a5e4990a8d8',
    'backend/src/services/chat/piAgentCoreAdapter.ts': 'a4336a88b04d218a3a08c0a6c29eb5fa2cf7861eb8e7dd48291d6a38e3c77263',
    'backend/src/services/review/dailyReviewSynthesisService.ts': 'd86ace32225de6bd63923857e305906c96944eae89bd6bec6ac0dc4f7918a5cd',
  },
  frontend: {
    'frontend/tsconfig.json': 'b017356b4fee3df5dfdf2a5622679d879a6180a25e654423402a6a83e389273a',
    'frontend/src/qqq-app-integration/CapitalWeights.ts': '8802722bf79deb32c8943c4b1cdff037de35755ce81b693f7f5af6fcde9607d0',
    'frontend/src/qqq-app-integration/entry-research/EntryResearch.tsx': 'ad8423136cec08c61f40581ea437c4493e1eecc5d415c1804ca227bfeb415dd1',
    'frontend/src/qqq-research/main.tsx': '7321eb01053f2ca5a9c37aacc26dbe47ef2373a5ba124f0667bafab95f33c986',
    'frontend/src/qqq-six-chart/main.tsx': '476a1f4442c5bd981e789a1173b6b4170af5d8be0dbfc0705803df4f9f0946cc',
  },
};
const missingModule = name => `Cannot find module '${name}' or its corresponding type declarations.`;
const unused = name => `'${name}' is declared but its value is never read.`;
const hasOwn = "Property 'hasOwn' does not exist on type 'ObjectConstructor'. Do you need to change your target library? Try changing the 'lib' compiler option to 'es2022' or later.";
const messages = {
  backend: [
    `src/services/chat/chatLlmPlannerService.ts(1,52): error TS2307: ${missingModule('@earendil-works/pi-ai')}`,
    `src/services/chat/piAgentCoreAdapter.ts(1,75): error TS2307: ${missingModule('@earendil-works/pi-agent-core')}`,
    `src/services/chat/piAgentCoreAdapter.ts(74,20): error TS2307: ${missingModule('@earendil-works/pi-agent-core')}`,
    `src/services/review/dailyReviewSynthesisService.ts(1,30): error TS2307: ${missingModule('@earendil-works/pi-ai')}`,
  ],
  frontend: [
    `src/qqq-app-integration/CapitalWeights.ts(57,7): error TS6133: ${unused('selectedLabel')}`,
    `src/qqq-app-integration/entry-research/EntryResearch.tsx(26,125): error TS2550: ${hasOwn}`,
    `src/qqq-app-integration/entry-research/EntryResearch.tsx(29,152): error TS2550: ${hasOwn}`,
    `src/qqq-research/main.tsx(1,8): error TS6133: ${unused('React')}`,
    `src/qqq-six-chart/main.tsx(1,8): error TS6133: ${unused('React')}`,
    `src/qqq-six-chart/main.tsx(15,474): error TS6133: ${unused('i')}`,
  ],
};
const toolchain = '7caa941ec0fe94bd1bebae818099c1187d30fcf39f195cc4acd81a2682a51417';

export function legacyTypeBaseline(target) {
  if (!pins[target]) throw Error('UNKNOWN_TYPECHECK_TARGET');
  return { files: { ...pins[target] }, messages: [...messages[target]], toolchainManifestSha256: toolchain };
}

// Compare the whole known compiler transcript, not a path pattern that could hide a
// new diagnostic in an old module. Raw tsc exit codes and logs are never rewritten.
export function classifyTypecheck(target, { code, signal, stdout, stderr, sourceFiles, toolchainManifestSha256 }) {
  const baseline = legacyTypeBaseline(target);
  if (code === 0 && !signal && !stdout.trim() && !stderr.trim()) {
    return { fullProjectStatus: 'passed', rawExitCode: code, affectedTypesPassed: true, legacyBaselineBlocked: false };
  }
  const actual = stdout.trim().split(/\r?\n/).filter(Boolean).sort();
  const expected = [...baseline.messages].sort();
  const sourceHashes = new Map(sourceFiles.map(row => [row.path, row.sha256]));
  const exact = code === 2 && !signal && !stderr.trim()
    && JSON.stringify(actual) === JSON.stringify(expected)
    && toolchainManifestSha256 === baseline.toolchainManifestSha256
    && Object.entries(baseline.files).every(([file, sha]) => sourceHashes.get(file) === sha);
  return {
    fullProjectStatus: exact ? 'legacy_baseline_blocked' : 'failed', rawExitCode: code,
    affectedTypesPassed: exact, legacyBaselineBlocked: exact,
    knownDiagnostics: exact ? actual : [],
    basis: exact ? 'exact unchanged source/config/toolchain and entire prior compiler transcript' : 'new diagnostic, source/config/toolchain drift or command failure',
  };
}
