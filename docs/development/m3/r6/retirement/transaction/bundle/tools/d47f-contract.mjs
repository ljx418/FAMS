// 第 47 批 D 闭环 47f · 独立硬编码合同（代码即信任根）。
// 本文件不读取任何来件清单作为期望值；增补包、装配器、负例与安装器全部以本文件为准。
// 来件（manifest.json / files.txt / payload）只被当作「载荷载体」，其自述值一律必须与本文件逐项相等。

export const SCHEMA = 'fams.d47f.increment.v1'

// —— 封版与安装 ——
export const BUNDLE = {
  digest: '168a155f2d05c3cd55e91c7fe14e5c2f1efb2e2b021b2d752a835f638071ae8b',
  components: 23,
  totalEntries: 88934,
  totalBytes: 233670416,
}

// —— 已装根身份（写前必须成立） ——
export const INSTALLED_ROOT = {
  topLevel: [
    'C', 'N', 'R2', 'R5', 'build.ready', 'candidate', 'check13', 'control46-v5.sh',
    'd47-entry.sh', 'frontend_modules', 'interview_service', 'isolate6.sh', 'list42.sh',
    'node_modules', 'rollback', 'transaction34.sh', 'ui6',
  ],
  buildReadyLayer: 'dc31947edd9ef69f228b7740beb8c40feaa1e74bb45b3142c59505e1d64f597b',
  buildReadyFiles: 2041,
  buildReadyBytes: 24909043,
}

// —— 层摘要钉死值（layerDigest 口径） ——
export const LAYERS = {
  // 输入（来自独立新根）
  nDist: '396f09e3cba5ff534854df47f5fa1bb8a1a49255b33e5d55bbccda864ed9413c',
  nDistFiles: 2704,
  nDistBytes: 27999649,
  rInput: 'c41d8671fe62b68a3617e7f7a3d50decc8b2ffc0afe8a5b56d97c9d08b6b51ec',
  rInputFiles: 2706,
  rInputBytes: 28042039,
  forbiddenRollback: '231f3b7e8abcd97d31b23b1e3dd0f750a06d4efa5a6549e6391fa9c748970181',
  forbiddenRollbackFiles: 2705,
  forbiddenRollbackBytes: 28022434,
  cguardFrontend: '9e62b21239ab7b3d9e6bd7a9222378699cbf6df780a353fe035f1e0371877144',
  nbaselineFrontend: '0186cb0d2cf38d422b253e7d0b484df653480e837dce6458c4bbb717ff9a0acc',
  configLayer: 'bb0aadc06f635a15e19f27091d28d5441f86886246d72df448ade615e49dc6ab',
  cScriptsBase: '809c6aa6065ad7843466d2c7c551752f62a2af2c9a097dc4cea05b7dcccb38c9',
  nScriptsBase: '809c6aa6065ad7843466d2c7c551752f62a2af2c9a097dc4cea05b7dcccb38c9',
  // 输出（装配后）
  cFrozen: 'ace22aec8e2bb76e7aab7404442e179658dc10fc4a9aa1a4127844a1f310a615',
  cFrozenFiles: 2042,
  cFrozenBytes: 24920157,
  cBaseline: 'f351e65863e12edfa6a5188aa361b5acc6700a31929c1f101b67ba15ec4a1582',
  rFrozen: '6396e1a304758af01c12461e14b20be403120bae33aceced6bbb1e7fdc3f6d62',
  rFrozenFiles: 2706,
  rFrozenBytes: 28043067,
  cScriptsAssembled: 'b0d27b44b129d9b131767e14e69db180e9da994785725511f25a6ea51d3289c8',
  nScriptsAssembled: '0a65ee8d5316dbf2be71d4256aec10b96ff5fc6f3a52cd933bdb51008c3e0cc2',
  rScriptsAssembled: '0a65ee8d5316dbf2be71d4256aec10b96ff5fc6f3a52cd933bdb51008c3e0cc2',
}

// —— 账本与三段（3 计划）钉死值 ——
export const LEDGER = {
  path: 'C/backend/tests/retire19/rows.json',
  before: { sha256: '2f17d527c92f0b7299e856349af491d127bb2f6eabbb885c8534c2ca72999401', bytes: 1113988 },
  after: { sha256: '6c938ecf2a365ba00041df223d1a12c96c3107ec2097c03674342061f61f7684', bytes: 1113996 },
  rows: 3123,
  pinsRows: '6c938ecf2a365ba00041df223d1a12c96c3107ec2097c03674342061f61f7684',
  legs: [
    'bcd6449461b1000f82d0971a8ef9b848a9f3b34231cdc7925057be3967fa8341',
    '4c801f2b2fafc42352bfb461f563bb93cff72d4a4b65b7486c55c55fc6224c71',
    '0d6fec35361ed1122c9d4e79cdd1c24c53c9e8e022781e42220fb82912e69b61',
  ],
  counts: [1963, 1921, 1921],
  treeSizes: { N: 2759, C: 2105, R: 2761 },
}

// —— 源与 phase-read ——
export const SOURCE = {
  path: 'C/backend/src/services/trade-ledger/planExecutionService.ts',
  before: { sha256: '8397eccfcb43658ef9d0820b3c5deba84270970775d7f1a00a8cea3541280dbe', bytes: 19971 },
  after: { sha256: '77e38df3dbc257f3533d0f76d7126a196da312865bf302616aba03fafe6b950c', bytes: 23803 },
}
export const PHASE_READ = {
  cSourcePath: 'C/backend/tests/retire19/manifest.json',
  cSha256: '6aed268bbbcf82acd718ccb0849493c4b6363a69814617cb4ab7d9f2fc5a3403',
  cBytes: 1873,
  rSha256: '2470a88b6f832df5791378d12e86c02138b29c3844e024581cccdd9e3906fc79',
  rBytes: 1873,
  rRel: 'phase-read-manifest.json',
}

// —— 封存配置合同 ——
export const SEAL_CONFIG = {
  'asset-strategies/arc1-frozen-calendar.json': '01587f7fa197de71bd1d193a5585946bf1622d06071f352d77de95f189b3c594',
  'asset-strategies/arc1-frozen-universe.json': '95e8303c6e032fc59550d502411dd05c34a1ebd7cb6514de624835a13b426a29',
}

// —— 外层脚本（lifecycle）真实装入 ——
export const LIFECYCLE = {
  path: 'scripts/fams-task-recovery-lifecycle.mjs',
  bytes: 45529,
  source: {
    C: 'C/backend/tests/retire19/new.mjs',
    N: 'C/backend/tests/retire19/old.mjs',
    R: 'C/backend/tests/retire19/old.mjs',
  },
  sha256: {
    C: 'aa0ab1e177129b6dd9381ee514606bf0b49c5e84a112855b756cf2a806d35070',
    N: '12d3d22857c94a47bd6f837924a9931a5d4663ef9b56d570da9d2c3ae8ae0f0e',
    R: '12d3d22857c94a47bd6f837924a9931a5d4663ef9b56d570da9d2c3ae8ae0f0e',
  },
  scriptsBase: { C: 'C/scripts', N: 'N/scripts', R: 'N/scripts' },
}

// —— 旧脚本清单（装配后脚本树必须恰为「基脚本树 + lifecycle」，基文件逐字节不变） ——
export const BASE_SCRIPTS = [
  ['fams-environment-boundary.mjs', 'c01dc37893d0a1a0448a0fe8297735a1ebf7a56eb32b236b3dfe2b349e3923d6', 11098],
  ['fams-lifecycle-coordination.mjs', 'bd09f46ddef4bc661e59a76193cde145138335589f9ce8e06838cda22feabbcb', 47292],
  ['fams-platform-backend.mjs', '6ee1fb858a884e2a7842eb6304b3a1a0dcad8a650f5e09123ed3a069d8944dc6', 12262],
  ['fams-service-controller.mjs', '78052917e5d09495cec6fa71d7cfe5e8451eb417863bb2007566968036a3eddc', 17561],
  ['fams-task-recovery-marker.mjs', 'f3debc8ae73a41a59c7158ecd8d8c636e8516dc48bc84153a2efc6492c300761', 8387],
  ['fams-task-recovery-marker.ps1', '6f6846124ed8e274f6a3cce3503e0db0bd6ce3c0776f8a37d1a46ed9f541486c', 16610],
  ['fams-writer-admission-closure.mjs', '7b721c95993e670a46b4f7dafb7d0fbd68f1e811634858ed88ae4443c71fcf1f', 34780],
  ['fams-writer-admission-gate.mjs', '63e5f8cd106367c1fdd7f451a9efdaf9b6b08e10d8c8ef7922947051facb5325', 11654],
  ['mainline-publication-safety.mjs', '6b317c92f43aa57275438bd5555284305af0bda1463f89648d9cdca33b8c29ce', 11826],
]

// —— 根侧 16 项增补（scope=root；target 为新根内相对路径） ——
export const ROOT_ENTRIES = [
  { target: 'C/backend/src/services/trade-ledger/planExecutionService.ts', role: 'source', sha256: '77e38df3dbc257f3533d0f76d7126a196da312865bf302616aba03fafe6b950c', bytes: 23803, before: { sha256: '8397eccfcb43658ef9d0820b3c5deba84270970775d7f1a00a8cea3541280dbe', bytes: 19971 } },
  { target: 'C/backend/tests/retire19/rows.json', role: 'ledger', sha256: '6c938ecf2a365ba00041df223d1a12c96c3107ec2097c03674342061f61f7684', bytes: 1113996, before: { sha256: '2f17d527c92f0b7299e856349af491d127bb2f6eabbb885c8534c2ca72999401', bytes: 1113988 } },
  { target: 'build.ready/normalServer.js', role: 'baseline', sha256: 'a35c4fc9499ff502679f0600860da13f2c7e6431112de3b935b8971030c01007', bytes: 14601, before: { sha256: '57ace431812b156fec6febe8badb47c7633bcffc5c565595dfbc82746182dcaa', bytes: 14586 } },
  { target: 'build.ready/normalServer.js.map', role: 'baseline', sha256: '45eab49d4ee362b8cf3ffa2526742cd0ca70ae90259a1c7f37dfc070b83697f0', bytes: 12153, before: { sha256: '5f5903396a4fe17ea5713e0af32a4216481d3e70f9d624558a9a019fe8d7dcca', bytes: 12133 } },
  { target: 'build.ready/phase-read-manifest.json', role: 'phase-read', sha256: '6aed268bbbcf82acd718ccb0849493c4b6363a69814617cb4ab7d9f2fc5a3403', bytes: 1873, before: null },
  { target: 'build.ready/services/review/alipayResearchWorkflowScheduler.d.ts', role: 'baseline', sha256: '5a9c50440133e295889b0d3d67bd66caa42721a4fd34a0d8f611f345b2660e59', bytes: 1798, before: { sha256: '2b6031e57a23dd01c2c4953121484ab59c50938b13b7255d2aac719d2082c73c', bytes: 1762 } },
  { target: 'build.ready/services/review/alipayResearchWorkflowScheduler.d.ts.map', role: 'baseline', sha256: '9b307763988e28ad8a99f4df6ab24649dd5760277e6ee783eaa169801673a8ef', bytes: 584, before: { sha256: '77b982a73772213d3f6e735446422db1ae905763ffc335a0d1810696b5a75e11', bytes: 568 } },
  { target: 'build.ready/services/review/alipayResearchWorkflowScheduler.js', role: 'baseline', sha256: 'd0b347526b38c5d57ae702ce19a5e949edc3728f8604b81d6d47eba6263910de', bytes: 8703, before: { sha256: 'e94eab162c0e36910b7512e5a9d7c5a8b959bbbfc5167f45ff1836655fbba2e7', bytes: 8565 } },
  { target: 'build.ready/services/review/alipayResearchWorkflowScheduler.js.map', role: 'baseline', sha256: '1a0472a7f0c80bc76ec89982373ac20768472eafe1a47c51a77dc6b2e268f6ea', bytes: 8341, before: { sha256: 'b56e31e9290b80cc65d2b144065b187d4f0ce2b41195888af09f36b78a817aa2', bytes: 8225 } },
  { target: 'build.ready/services/review/alipayResearchWorkflowService.d.ts', role: 'baseline', sha256: '6b576a3b6512e80d3c289393625188599a2e710a16b9363371df2ee69c01ae78', bytes: 24069, before: { sha256: 'ccf34837456197706c0be98fafcdb8773f225684caa1bb22918cccea136a8ea3', bytes: 21001 } },
  { target: 'build.ready/services/review/alipayResearchWorkflowService.d.ts.map', role: 'baseline', sha256: '625a8cafb5eff1ed8add6896fb40515ade9630727900b6148929a2fbc5502768', bytes: 2692, before: { sha256: 'b0974fb2fad969fbf0f1f41369da548114b2a6175256ba55a2033981c94d72ca', bytes: 2516 } },
  { target: 'build.ready/services/review/alipayResearchWorkflowService.js', role: 'baseline', sha256: '99dba9108675f994452eb33fa53dcab8d6514a7aff5ae4485ed3e364c36c1a40', bytes: 48392, before: { sha256: 'd66d9bd6ff0b5ae8ecd98d61fe8f25abe6abd942589cf5a0cb800b38beb058e4', bytes: 47409 } },
  { target: 'build.ready/services/review/alipayResearchWorkflowService.js.map', role: 'baseline', sha256: 'ab249a8df6cd0fd8621f5db89b20c685a13c4c526c8ff07a0acec1a4c79f5ffb', bytes: 38356, before: { sha256: '73a81e3fba20955bd59d0617a89be7666938431853df73981f4ce3e5d40190ed', bytes: 37446 } },
  { target: 'build.ready/services/trade-ledger/planExecutionService.d.ts.map', role: 'plan', sha256: '2f4cbb08aeca9f530aa0c7ae782e636ab0777dd443ef68eccd9ff271c34a54f8', bytes: 2263, before: { sha256: '3161725d84fc9315d2304e15436efd532306f79a7c9e15c952f6d60ba9d017a4', bytes: 2263 } },
  { target: 'build.ready/services/trade-ledger/planExecutionService.js', role: 'plan', sha256: '1ce214946ada8e2fd9ae6be41918f58e29d84dbc76fd62e36c099feb80aef6e5', bytes: 22842, before: { sha256: 'e51884c76169f66b0f124c185b86c98882662fbc451e1e8a2c1bc671f042b050', bytes: 20979 } },
  { target: 'build.ready/services/trade-ledger/planExecutionService.js.map', role: 'plan', sha256: 'e74a488e9ea4aaf0b4b05668e3e10048cf27dc9ea29c48a74897a1b4c89473c0', bytes: 20969, before: { sha256: 'b2de2b454fc92184e9bbf4ab58da5beb3c91770c7c2d48a13e7355778fa9cbb3', bytes: 19069 } },
]

// —— 装配侧 R 的真实 3 项增量（scope=assembled-R；rel 为 R dist 内相对路径） ——
export const R_ENTRIES = [
  { rel: 'normalServer.js', role: 'baseline', sha256: '7e6fa3a2fc613686615053e6c5b231d35187bd84f14c98107a96f945470658fc', bytes: 15175, before: { sha256: '03324bdfd2f57fb12b5f6b4e669ce2d756a520b40b7289da7100d8789a39c378', bytes: 15160 } },
  { rel: 'services/review/alipayResearchWorkflowScheduler.js', role: 'baseline', sha256: '85dbbce167a797eaba4f9ad647d2a00b2e6d46002c1c542413421157b26462a5', bytes: 8632, before: { sha256: 'cb2e4e5df3386e12d3f63cf6d5054f095625556f6831e09f12e9d183f09e99d4', bytes: 8506 } },
  { rel: 'services/review/alipayResearchWorkflowService.js', role: 'baseline', sha256: 'd67a845e8c20932f8d4bf86afb3dbe2b2910e7b54797a46720a076619e277356', bytes: 35679, before: { sha256: '4c47e017e9689671b014a3c19c9aa838c9a4a3bd0b87a6414b688dc188411228', bytes: 34792 } },
]

// D 正式重编输出里第 4 项 R 增量与 check13 现有字节完全相同（空操作），本包不重复应用；
// 装配器必须实测确认该文件在 check13 输入中已是下列字节。
export const R_NOOP = {
  rel: 'services/trade-ledger/planExecutionService.js',
  sha256: 'dc4db9272e06a63d054ce262f622a7429eb6f2270e8249121e860d1dc63dcace',
  bytes: 17472,
}

// —— 角色唯一键（每项唯一键 = scope + 路径；角色计数必须精确） ——
export const ROLE_COUNTS = { source: 1, ledger: 1, baseline: 13, 'phase-read': 1, plan: 3 }
export const ROOT_ROLE_COUNTS = { source: 1, ledger: 1, baseline: 10, 'phase-read': 1, plan: 3 }

// —— 增补包自身摘要（构建后钉死；来件自述一律不得替代） ——
export const PACKAGE_DIGESTS = {
  manifest: '33c8f332c6772fd2ef582f8c42e68b0fb1cbb3d5b613cc9d6a46d36e73039fad',
  files: '3db8706a483c5d52a39670966b84ff6614a2cd8921cd85b9da9a203e96b8c740',
}
