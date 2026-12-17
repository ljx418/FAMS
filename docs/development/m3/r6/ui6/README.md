# R6a 前端隔离复验

## 冻结 N 与 Cguard（当前口径）

独立构建 Cguard，未覆盖 Cfull、Nbaseline/paired.json 或旧截图。当前可直接在 W 执行 `bash ui6/run.sh compare-guard Nbaseline`；原件及首次复验目录存在时不重复提取、构建或写回。干净候选中的顺序如下：

```bash
bash ui6/run.sh extract Nbaseline
bash ui6/fixture.sh
bash ui6/run.sh build Cguard
bash ui6/run.sh recheck Nbaseline
bash ui6/run.sh recheck Cguard
bash ui6/run.sh compare-guard Nbaseline
```

guard.deflate.b64 是扩展后的八份合成路由响应。只使用策略目录工作台归属及平台当前建议、操作绑定、严格 LLM 和只读执行边界合同。普通历史、正确渠道、有效 no_action 均可读；缺证保持待核，错渠道拒绝。额外 API 测试覆盖过期、替代来源、缺门禁、错决策摘要、截图漂移和执行资格异常。浏览器两侧的 guard-check/paired.json 和 ready.png、guarded.png、channel.png 为本轮证据。Nbaseline/recheck 保留初次正样本措辞断言失败；当前依据内容核验无调整结论、门禁、时点、到期及工作台入口。原 Cfull 源摘要与已修改 C 不再相同，不可将旧比较当成新版本验收。仅验证合成读取，不覆盖真实建议发布、业务续写、切换或上线。

## 冻结 N 与补件 C（修复前记录）

仅在干净的 W 中执行 extract/build，已有产物可直接 compare；浏览器复跑会覆盖同名截图和 paired.json，先留原回执。

```bash
bash ui6/run.sh extract Nbaseline
bash ui6/run.sh build Cfull
flock .serial bash isolate.sh node --import tsx --test tests/r6ui-api.test.ts
bash ui6/run.sh browser Nbaseline
bash ui6/run.sh browser Cfull
bash ui6/run.sh compare Nbaseline
```

Nbaseline 仅从获准 installed.tar.gz 提取入口、其引用的 JS/CSS 及两个包清单。未重编译 N，strictErrors=null。Cfull 复用 C 源，增加公开指南、两份人验清单及流程图。presentation 的三个适配器按原摘要验证；原六图组件取 R3 纯源码并通过适配器原生哈希校验，C 中同名文件不替换、不改签。实际验证虚拟模块加载与转换，并使用普通构建插件，不代表已验证 QQQ 封存服务或经济结果。截图、真实研究报告、账户工件、实际配置不在补件范围。缺少获准的原件或部署源继续阻塞。

paired.deflate.b64 是更新后六份合成 Fastify 回执；复跑 API 测试输出 R6UI_SYNTHETIC，不自动改写输入。两版以普通历史 ui-legacy、固定旧研究版本及使用说明为主内容计时，ui-default 缺证建议和错渠道另作独立拒绝检查。旧 ui-default 结论计时失败不能改记为成功：冻结 N 正确显示待核，不显示结论。Nbaseline 与 Cfull 的 paired.json 保存原始计时及两个拒绝结果；guarded.png、channel.png 为对应证据。Cfull 两项均未通过，浏览器和 compare 必须非零。需总控定位与已安装 N 等价的 DailyReviews、ResearchHistoryWorkspace 及其保护依赖源码，再在独立候选恢复保护并复验。不得从打包 JS 倒推生成源文件。

## 首轮构建记录（非当前基线）

仅在授权 W 根执行。构建假定干净的 ui6/<版本>，拒绝覆盖已有 dist。浏览器可独立读取现有构建，复跑会更新相应 navigation.json 和截图，先由总控保留原始回执。不要解引用打包 ui6 中的依赖链接；仅 dist 是静态候选，非生产授权。

```bash
bash ui6/run.sh build C
flock .serial bash isolate.sh node --import tsx --test tests/r6ui-api.test.ts
bash ui6/run.sh browser C
```

run.sh 内部使用 flock .serial unshare -Urn 和清空环境，浏览器只处理拦截响应，不监听端口。依赖 W/frontend_modules、对应版本 backend 源码类型、Playwright 和 Chromium；可显式指定 PLAYWRIGHT_MODULE 与 ARCHIFY_CHROME。receipt.json 列出依赖版本、输入和产物 SHA-256。strict.txt 为全前端诊断。静态入口和 PostCSS/Tailwind 模板、分包函数来自原纯源码；不加载宿主配置、.env、public 数据、QQQ 适配器、展示服务或代理，不含 sourcemap。故不能证明完整安装态、外部专页、旧静态指南或服务启动有效。

synthetic.deflate.b64 为 r6ui-api.test.ts 在临时库运行后 R6UI_SYNTHETIC= 后的单行回执（zlib + base64），来自四个 C Fastify 注入请求。测试中验证跨户、冻结及观察连接 data_version。浏览器复用同一份响应，非实时 API 延迟。/health、未读提醒、旧历史只读会话/目录/固定版本为单独的合成响应。其他请求均拒绝。网络命名空间内的 URL 只是浏览器路由键。

冷导航：每入口新浏览器上下文，导航起点至指定主内容和两帧；不是整个进程冷启动。热导航：同页按固定顺序路由切换，一轮预热后各 30 次，取排序第 29 个。保留应用缓存，历史命中不等同 30 次后端读。运行时检查旧 ID、C 的冻结分支和使用说明入口，不执行业务写入。只覆盖复盘、历史、使用说明。

以下是先前拟用的源码基线路径，当前改用上方冻结产物，不执行：

```bash
bash ui6/run.sh build N
bash ui6/run.sh browser N
bash ui6/run.sh compare N
```

compare 校验已记录源文件与产物哈希、依赖版本、浏览器及合成样本一致性、冷热绝对预算和 N 比值。没有 N 不作正式判断。R3 仅为旧 UI 诊断：build R3、browser R3 保留严格检查失败及非零退出；未修改旧版，不允许据此通过切换门槛。
