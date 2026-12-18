# 证据索引（脱敏）· 47f 基线沿用 + 47g 追加

本文件由私有侧导出器依据实际回执生成（导出器不在本包内）；完整索引见 evidence/index.json。
所有入包回执均通过脱敏闸门（无宿主绝对路径、无主机名、无原始大日志、无二进制、≤256 KiB）。

## 1. 围栏单元（真实 systemd-run 退出码与终止方式）

| 单元 | rc | result | mainTerm | 峰值字节 | 单元 swap | 运行时长 |
| --- | --- | --- | --- | --- | --- | --- |
| fams-d47f-archive-meta-20261218T004022Z-4038985 | 0 | success | code=exited/status=0 | 44793856 | 0B | 9.723s |
| fams-d47f-archive-paths-20261218T005553Z-4046913 | 0 | success | code=exited/status=0 | 30601216 | 0B | 2.938s |
| fams-d47f-build-increment-20261218T001836Z-4026932 | 0 | success | code=exited/status=0 | 15310848 | null | 33ms |
| fams-d47f-empty-root-20261218T003046Z-4033017 | 6 | exit-code | code=exited/status=6 | 79089664 | 0B | 3.426s |
| fams-d47f-empty-root-r2-20261218T005415Z-4045742 | 5 | exit-code | code=exited/status=5 | 1443020800 | 0B | 22.746s |
| fams-d47f-empty-root-r3-20261218T005647Z-4047310 | 6 | exit-code | code=exited/status=6 | 1597272064 | 0B | 24.330s |
| fams-d47f-empty-root-r4-20261218T005801Z-4048887 | 0 | success | code=exited/status=0 | 1685573632 | 0B | 26.970s |
| fams-d47f-empty-root-r5-20261218T010305Z-4052541 | 0 | success | code=exited/status=0 | 1690480640 | 0B | 27.086s |
| fams-d47f-loopback-probe-20261218T010206Z-4051881 | 6 | exit-code | code=exited/status=6 | 18219008 | null | 67ms |
| fams-d47f-loopback-probe-r2-20261218T010226Z-4052082 | 0 | success | code=exited/status=0 | 18157568 | null | 162ms |
| fams-d47f-negatives-pre-r3-20261218T005348Z-4045062 | 0 | success | code=exited/status=0 | 77160448 | 0B | 1.073s |
| fams-d47f-negatives-small-20261218T002804Z-4030917 | 1 | exit-code | code=exited/status=1 | 79495168 | null | 1.029s |
| fams-d47f-negatives-small-r2-20261218T002829Z-4031619 | 0 | success | code=exited/status=0 | 69865472 | null | 1.050s |
| fams-d47f-preflight-20261218T002343Z-4028956 | 9 | exit-code | code=exited/status=9 | 2981888 | null | 10ms |
| fams-d47f-preflight-20261218T002400Z-4029157 | 0 | success | code=exited/status=0 | 17653760 | null | 318ms |
| fams-d47f-preflight-r2-20261218T005343Z-4044848 | 0 | success | code=exited/status=0 | 18894848 | null | 330ms |
| fams-d47f-preimage-mk-check-20261218T005553Z-4046866 | 0 | success | code=exited/status=0 | 10674176 | null | 25ms |
| fams-d47f-small-sample-20261218T003036Z-4032883 | 9 | exit-code | code=exited/status=9 | 13664256 | null | 90ms |
| fams-d47f-tar-sample-20261218T004418Z-4040788 | 9 | exit-code | code=exited/status=9 | 3760128 | null | 17ms |
| fams-d47f-tar-sample-r2-20261218T004449Z-4041023 | 9 | exit-code | code=exited/status=9 | 14954496 | 0B | 4.990s |
| fams-d47f-tar-sample-r3-20261218T004544Z-4041564 | 0 | success | code=exited/status=0 | 20385792 | 0B | 9.738s |
| fams-d47f-wf-r1-20261218T012216Z-4061516 | 0 | success | code=exited/status=0 | 1714814976 | 0B | 37.790s |

## 1b. 失败单元首因（rc≠0）

- fams-d47f-empty-root-20261218T003046Z-4033017 rc=6：REFUSE: 解包失败：payload/C.tar.xz
- fams-d47f-empty-root-r2-20261218T005415Z-4045742 rc=5：EMPTY_ROOT_INSTALL_FAILED stage=increment rc=5
- fams-d47f-empty-root-r3-20261218T005647Z-4047310 rc=6：EMPTY_ROOT_ACCEPTANCE_FAILED stage=boot rc=6
- fams-d47f-loopback-probe-20261218T010206Z-4051881 rc=6：REFUSE: 回环未启用时竟然可以绑定 127.0.0.1
- fams-d47f-negatives-small-20261218T002804Z-4030917 rc=1：REFUSE: 清单自述摘要与重算不符：440d8931796f231d409487f6520fd8aed57e9f434f883a5ecba1e07ca60b96c9
- fams-d47f-preflight-20261218T002343Z-4028956 rc=9：REFUSE: /proc/filesystems 不含 tmpfs
- fams-d47f-small-sample-20261218T003036Z-4032883 rc=9：REFUSE: 包身份校验失败
- fams-d47f-tar-sample-20261218T004418Z-4040788 rc=9：REFUSE: uid_map 非单一映射（不得新增 uid 映射）：         0       1000          1
- fams-d47f-tar-sample-r2-20261218T004449Z-4041023 rc=9：REFUSE: 仍有 /tmp 挂载：1

## 2. 入包回执

| 包内路径 | 字节 | sha256 | 方式 |
| --- | --- | --- | --- |
| receipts/archive-meta.json | 14740 | 5acb458361560688230558b9bf0113db9d44ed2ec65b94ba55fff1883c823787 | 原样 |
| receipts/preflight-r2.json | 1341 | 69f158d8c09c14b4f630286f0ee02ff9823aff5ea5da4c1880832dc71f8c013a | 原样 |
| receipts/empty-root-r5/unit-identity.json | 634 | a6a9b0143d2c9dc4029494f9619bacc8a5c629c38ec545190bbc94981ed8d03b | 原样 |
| receipts/empty-root-r5/install/install-receipt.json | 703 | 3737b160a09f441f795b44e888c9b05b503bc6e871df34632cdd52bab990bf4f | 原样 |
| receipts/empty-root-r5/verify-trees.json | 2777 | 27a55dd5d271a0b8b853460105d6f7cb1bd85237948e57b9383c2730e9200473 | 原样 |
| receipts/empty-root-r5/owner-audit.json | 306 | 5c6bbf5f28517aaf79ebf2f08bae1cc4d2198f452519336b7ad92a62c773e6e5 | 原样 |
| receipts/empty-root-r5/exit-check.json | 189 | 7de2b92b7f8065279b2133a9d04a934659e99109d78379db4089988194ddf604 | 原样 |
| receipts/empty-root-r5/negatives-post.json | 8893 | ec1e0141328cca777483e3bbd0c55bd61666e65119003f3ca949c6e0fcb5bcb8 | 原样 |
| receipts/empty-root-r5/unmount.json | 183 | 2375292e97eafbebfa79ba5d138deb43f07fd9806ee2dffcec26f6a8cd4f94e1 | 原样 |
| receipts/empty-root-r5/empty-root-acceptance.sanitized.json | 21360 | 84728182b7fc560075a985ab6f2fecdca5bfbc67564a00feeb999e3a8a25d00e | 脱敏投影（原件 sha256=db845e910cbb9fe15434727d90c57ef899660b5e0efa44639ee395b549522bb1） |
| receipts/wf-r1/unit-identity.json | 634 | a6a9b0143d2c9dc4029494f9619bacc8a5c629c38ec545190bbc94981ed8d03b | 原样 |
| receipts/wf-r1/install/install-receipt.json | 703 | 3737b160a09f441f795b44e888c9b05b503bc6e871df34632cdd52bab990bf4f | 原样 |
| receipts/wf-r1/verify-trees.json | 2777 | 27a55dd5d271a0b8b853460105d6f7cb1bd85237948e57b9383c2730e9200473 | 原样 |
| receipts/wf-r1/owner-audit.json | 306 | 5c6bbf5f28517aaf79ebf2f08bae1cc4d2198f452519336b7ad92a62c773e6e5 | 原样 |
| receipts/wf-r1/exit-check.json | 189 | 016d7b53818d8c5aa2fd192d29a9bd37fa6cc959b838e3bcf875a4734179b824 | 原样 |
| receipts/wf-r1/wf-seed.json | 837 | d76548f2b0855296bf616f7f6b6ad5d8abfd5284c902f56dedff810613428bdf | 原样 |
| receipts/wf-r1/workflow-ths.json | 10313 | 9644d79af48830b5d894c688a73e06ba04e5c9a92514b88892ca1842d0fb6000 | 原样 |
| receipts/wf-r1/workflow-alipay.json | 8203 | 8448dbe24b40f8289cd59b5af9368a9b25b15581211717540a5cf33bda5d8b4e | 原样 |
| receipts/wf-r1/unmount.json | 183 | 2375292e97eafbebfa79ba5d138deb43f07fd9806ee2dffcec26f6a8cd4f94e1 | 原样 |
| receipts/wf-r1/wf-acceptance.sanitized.json | 29736 | d83bb9c1c85b9b601ae01f51857241d960dd18989ac258960eeda325ae272352 | 脱敏投影（原件 sha256=a7631e198cc9403a0b12f90ecec54b3eb2cac3b43f81c62350c47ac1041c9abe） |
| receipts/tar-sample-r3/ns-a-meta.json | 3885 | 538e7707f37f331b92b06602434886e9ac5f0574df88725af7419ca1861f39ba | 原样 |
| receipts/tar-sample-r3/ns-b-meta.json | 1087 | c6bb64736cc63e3d7475b3d1bce0d808a5181df4832e7a0afbc840ae73929501 | 原样 |
| receipts/tar-sample-r3/ns-identity.json | 219 | 8881a6dc7999d8211e793a135dc998e110874b378660e4ffb8aaca4b6675fca3 | 原样 |
| receipts/tar-sample-r3/tar-sample.json | 875 | b71261481937d6f2ad13cd66a2c16d25d4bb55c1d967f85b9b14ac3f031392ae | 原样 |
| receipts/loopback-probe-r2/loopback-down.json | 333 | a8bdb4c217ba7b5d009b60d6440b3d87ec256e2c0f553748e1e1566780e8f0d8 | 原样 |
| receipts/loopback-probe-r2/loopback-probe.json | 849 | 9748685036e200c8c5ce9789d3bb0d9d8f14934e2d714f89ed97e418e2f894d6 | 原样 |
| receipts/loopback-probe-r2/loopback-up.json | 473 | 3822caafdfa1bd68d87979ec3e32f84d08e5bafe0ccd8981f3b594c0f3b0729b | 原样 |

## 3. 未入包回执（仅摘要，完整件留在工作区）

| 原回执 | 字节 | sha256 | 未入包原因 |
| --- | --- | --- | --- |
| tar-sample-r3/ref-a-meta.json | 4088 | 94280c47343edc8edf8e74fe26a4125a72835499e86006ef17aebc5b57210357 | 含宿主绝对路径或主机名 |
| tar-sample-r3/ref-b-meta.json | 1228 | 1098780566a2ec6a90682782c9d76af5ef2d948687307568efc3748c7116d392 | 含宿主绝对路径或主机名 |

## 4. 47g 最小诊断（新增）

| 单元 | rc | result | mainTerm | 峰值字节 | 单元 swap | 运行时长 |
| --- | --- | --- | --- | --- | --- | --- |
| fams-d47g-diag-r1-20261218T015029Z-4078881 | 6 | exit-code | code=exited/status=6 | 147341312 | 0B | 1.642s |
| fams-d47g-diag-r2-20261218T015108Z-4079486 | 9 | exit-code | code=exited/status=9 | 228167680 | 0B | 14.928s |
| fams-d47g-diag-r3-20261218T015204Z-4080244 | 0 | success | code=exited/status=0 | 233058304 | 0B | 15.482s |
| fams-d47g-diag-r4-20261218T015308Z-4081050 | 0 | success | code=exited/status=0 | 241942528 | 0B | 15.546s |

### 4b. 失败单元（rc≠0）

- fams-d47g-diag-r1-20261218T015029Z-4078881 rc=6：WF_ACCEPTANCE_FAILED stage=boot rc=6
- fams-d47g-diag-r2-20261218T015108Z-4079486 rc=9：REFUSE: 未取得新业务 ID，无法读取结果面
- 通过但有缺陷的单元与一次宿主侧调用错误见 receipts/diag-failures.json（未以通过件覆盖）。

### 4c. 入包诊断回执

| 包内路径 | 字节 | sha256 | 方式 |
| --- | --- | --- | --- |
| receipts/diag-r4/boot.sanitized.json | 2594 | 1821f1ea0a43ce301d724bf31cdc91dca1940b9108ea7ba25e2e1eb749b38a1b | 脱敏投影（原件 sha256=a197e73489237bba2e33f9546d55eab8cee6b4635effa8cc6e49e9487726898d） |
| receipts/diag-r4/diag-acceptance.sanitized.json | 75061 | cc7c270bd42b440b52baac3ae96e9ac63378cf21592e33a00c14100566cec0ed | 脱敏投影（原件 sha256=f89da4227c736b1def6b47f7ac27b84bcbf99b73324b76a88ccd625cebd44611） |
| receipts/diag-r4/diag-alipay.json | 2471 | 6e8b12eacf3194a908f8d6075e505b91669fb1d9296e256ad4f9fed2b74e163f | 原样 |
| receipts/diag-r4/diag-ths.json | 47406 | c2c756802d2d32c8b97c748a735cac51dd86e775525091c97710ba9e2664f33b | 原样 |
| receipts/diag-r4/diag-volatility-result.json | 4708 | 8ceb94072b13009c2cf7f4a8fb6c3fd9b2caf604d7964dc2ca07c60c132e4598 | 原样 |
| receipts/diag-r4/diag-workflow-raw.json | 2468 | e1e6b46e0c0ee8f87f8fd9508be8d199bbc051602c1cb6547d7fd0c254318fdd | 原样 |
| receipts/diag-r4/exit-check.json | 189 | 12a2435085a8c0c3f827dd4686b5e93eddc85330cc82c04da735586dad47ffd8 | 原样 |
| receipts/diag-r4/overlay-verify.json | 7478 | 56d85dbabfe303ada5808f3d154b07ca04ccddbdc1fff5b65729ece782d82d4d | 原样 |
| receipts/diag-r4/stage-diagresult.txt | 134 | 98ade05e70947f03d885f1f76df7e3a72c3678a832120fde2cbe504f468fdb67 | 原样 |
| receipts/diag-r4/stage-diagsummary.txt | 105 | f3432fcca393187c3b647a4500cd5b8fad288c7a4832396f33c08970fe7dc87f | 原样 |
| receipts/diag-r4/stage-exitcheck.txt | 75 | 6f834c95240138472736fa201676087a6073be9f7051dba936cdf6934ca419bc | 原样 |
| receipts/diag-r4/stage-linkapply.txt | 847 | 3e5bff487fdf0e63617624e173f761fe061b7799b02fb76f4e09537c86325256 | 原样 |
| receipts/diag-r4/stage-linkaudit.txt | 51 | abce43051fbd28c2347620c213e132bf6446b31f7e96505030ec41b32e8d9e64 | 原样 |
| receipts/diag-r4/stage-overlayverify.txt | 84 | a6959fddecdc9ac75e8422039de3c982f08a30c874470942b1cba768a5994aa4 | 原样 |
| receipts/diag-r4/stage-seed.txt | 69 | c86ec7c027a7079ff2f9edddbd282cf1f5a68e9808761d85fea3e56ed4a85b6a | 原样 |
| receipts/diag-r4/unit-identity.json | 731 | 9ae7eefa0b50f9949e4a079dfbe79ab82b32b77d66f77e751e1f6c405a974e1b | 原样 |
| receipts/diag-r4/unmount.json | 190 | 82a06690385f1ef20771ad6c1b268da2954b167f21bfdd306547decb6b04ba8c | 原样 |
| receipts/diag-r4/wf-seed.json | 837 | d76548f2b0855296bf616f7f6b6ad5d8abfd5284c902f56dedff810613428bdf | 原样 |
| receipts/diag-failures.json | 2430 | b0af32e55f01c2d529fc5bbb0335e8bdf4ff0f17e0d7fcc77e2f8e251438862a | 原样 |

### 4d. 未入包诊断回执（仅摘要）

| 原回执 | 字节 | sha256 | 未入包原因 |
| --- | --- | --- | --- |

### 4e. 47e 回归交付面（新增）

| 包内路径 | 字节 | sha256 |
| --- | --- | --- |
| regression/REGRESS-106.json | 91558 | c3143b92da0669d52bc7d35b4d8ae9d87a25e07cc4e6db2184e4576e183af873 |
| regression/REGRESS-106.md | 16994 | 4b48ddd09f8e5ad0ff13e7ab8e24be2dbc2f78cf33a774e777cd1ec543e1ab0c |
| regression/d47e-formal-dual.test.ts | 28759 | 84c018a43ac6f69ae1df56b14ed355a286e0bcc86e3673d627c0f37659465abf |
| regression/d47e-queue-control.test.ts | 5611 | 8bffc2fcc6b03b2ac1d91b4742ab1e824f018e7742df31a0c79ab37dcd36fb19 |
| regression/d47e-queue.test.ts | 19672 | b0e4c7651b3e8a4e90f4175f2c241f4a8f00187062d383399a002b6deb2697a4 |
| regression/full-regress.txt | 133680 | 9a7bc637764c86d6876f1acef08875a79e31beb85f1f58be014f1f871396bbdf |
| regression/full-regress.log.report.json | 1325 | 614946358112356c6bf1ed943c7f9007bdf5ff32ceb0023c112f1f89bd84549e |
| regression/regress-106-recompute.mjs | 2497 | 1cf68e9988afe5d14c7575eeac1afc9631915b059916cd70924318359815bc82 |

### 4f. 47g 追加工具

| 包内路径 | 字节 | sha256 |
| --- | --- | --- |
| tools/d47g-diag-entry.sh | 1584 | a14be421e456e0cb8431aa59e598458d736318772c9fc23d4e1dee75fef5acdc |
| tools/d47g-diag-isolate.sh | 18059 | 0f44321e542c141da93e621b2f9314321ea7c63b1df1dd3cb839f9287865812a |
| tools/d47g-diag-result.mjs | 4262 | fa186303c5e3e438214cde79bc9fa73a88b2e5f3473a4078453dffba767ff330 |
| tools/d47g-diag-summary.mjs | 3825 | 0ca09d919e2b94dd6c33382483dc969934b2461c422a4b90f55731c58819f4e8 |
| tools/d47g-diag-verify.mjs | 26144 | fbefb971a3ac8891b8124f30cdce8103773c84c2cf545970a6f7657337d3256b |
| tools/d47g-heavy.sh | 4298 | 292b2b1c9b2079fe1e8018d0e373dd5df9b6dd62e58bc98d6f1f7822ab3d5da5 |
| tools/d47g-overlay-verify.mjs | 5937 | 23ff23129f3da106286089b8add3781ab48091023e881454bd5a072111af8986 |
| tools/d47g-peak.sh | 222 | ba566e8a2f3b5ddbfd2c8d45f568f62c91a00743e6cda5e88ce2f871fa9eb6c2 |

## 5. v3 公开投影（新增）

本包是 export-v2 的公开投影，v2 原样保留。相对 v2 只有两类机械改动：

1. 8 个 *.log 统一改名为 *.txt（Git 对 *.log 忽略）：regression/full-regress.log -> regression/full-regress.txt；
   receipts/diag-r4 目录下的 7 个 stage 日志同样改为 .txt；regression/full-regress.log.report.json 名称不变（不以 .log 结尾）。
2. 真实根前缀替换为固定 <WORK>/d47/：命中 6 处，数值与 JSON 结构不变。

工具、文档、索引与清单对上述文件的引用一律改用投影名与新值；原始 sha256 与字节数作为来源保留在
evidence/projection-v3.json。本轮未重跑任何安装、诊断或原始业务。

| 源（v2） | 投影（v3） | 源字节 | 源 sha256 | 投影字节 | 投影 sha256 |
| --- | --- | --- | --- | --- | --- |
| receipts/diag-r4/stage-diagresult.log | receipts/diag-r4/stage-diagresult.txt | 134 | 98ade05e70947f03d885f1f76df7e3a72c3678a832120fde2cbe504f468fdb67 | 134 | 98ade05e70947f03d885f1f76df7e3a72c3678a832120fde2cbe504f468fdb67 |
| receipts/diag-r4/stage-diagsummary.log | receipts/diag-r4/stage-diagsummary.txt | 105 | f3432fcca393187c3b647a4500cd5b8fad288c7a4832396f33c08970fe7dc87f | 105 | f3432fcca393187c3b647a4500cd5b8fad288c7a4832396f33c08970fe7dc87f |
| receipts/diag-r4/stage-exitcheck.log | receipts/diag-r4/stage-exitcheck.txt | 75 | 6f834c95240138472736fa201676087a6073be9f7051dba936cdf6934ca419bc | 75 | 6f834c95240138472736fa201676087a6073be9f7051dba936cdf6934ca419bc |
| receipts/diag-r4/stage-linkapply.log | receipts/diag-r4/stage-linkapply.txt | 847 | 3e5bff487fdf0e63617624e173f761fe061b7799b02fb76f4e09537c86325256 | 847 | 3e5bff487fdf0e63617624e173f761fe061b7799b02fb76f4e09537c86325256 |
| receipts/diag-r4/stage-linkaudit.log | receipts/diag-r4/stage-linkaudit.txt | 51 | abce43051fbd28c2347620c213e132bf6446b31f7e96505030ec41b32e8d9e64 | 51 | abce43051fbd28c2347620c213e132bf6446b31f7e96505030ec41b32e8d9e64 |
| receipts/diag-r4/stage-overlayverify.log | receipts/diag-r4/stage-overlayverify.txt | 84 | a6959fddecdc9ac75e8422039de3c982f08a30c874470942b1cba768a5994aa4 | 84 | a6959fddecdc9ac75e8422039de3c982f08a30c874470942b1cba768a5994aa4 |
| receipts/diag-r4/stage-seed.log | receipts/diag-r4/stage-seed.txt | 69 | c86ec7c027a7079ff2f9edddbd282cf1f5a68e9808761d85fea3e56ed4a85b6a | 69 | c86ec7c027a7079ff2f9edddbd282cf1f5a68e9808761d85fea3e56ed4a85b6a |
| regression/full-regress.log | regression/full-regress.txt | 133866 | 42fdcfac85177c4c5dd61881a3bcae075e6ee76bb1fdcb2b17a42655f8521d3c | 133680 | 9a7bc637764c86d6876f1acef08875a79e31beb85f1f58be014f1f871396bbdf |

其余 92 个文件与 v2 逐字节相同；引用改写共 29 处，明细见 evidence/projection-v3.json。
