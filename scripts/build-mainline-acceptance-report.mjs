import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

const repo = '/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1';
const root = `${repo}/docs/audits/platform-mainline-integration-2026-11-23`;
const [jobId, safetyJobId] = process.argv.slice(2);
for (const id of [jobId, safetyJobId]) assert.match(id || '', /^fams-mainline-integration-\d{3}$/);
const jobs = '/home/administrator/.local/share/fams-research/jobs';
const job = `${jobs}/${jobId}`;
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const identity = read(`${job}/source-identity.json`), launch = read(`${job}/launcher-result.json`);
const component = read(`${job}/results/mainline-integration-component.json`);
const ui = read(`${job}/results/mainline-integration-ui-verification.json`);
const candidateServed = read(`${job}/results/served/served-selfcheck.json`);
const safety = read(`${jobs}/${safetyJobId}/results/publication-safety-controls.json`);
const review = read(`${root}/FINAL_REVIEW.json`);
const deployment = fs.existsSync(`${root}/DEPLOYMENT_RESULT.json`) ? read(`${root}/DEPLOYMENT_RESULT.json`) : null;
const served = fs.existsSync(`${job}/normal-served/served-selfcheck.json`) ? read(`${job}/normal-served/served-selfcheck.json`) : null;
const liveLaunch = fs.existsSync(`${job}/live-check-launcher.json`) ? read(`${job}/live-check-launcher.json`) : null;
const normalHot = fs.existsSync(`${job}/normal-hot-navigation.json`) ? read(`${job}/normal-hot-navigation.json`) : null;
assert.equal(launch.exitCode, 0); assert(launch.cleanupVerified);
assert.equal(identity.mode, 'final'); assert.equal(ui.failed, 0); assert(ui.mandatoryCoverageComplete);
assert.equal(review.sourceDigest, identity.sourceDigest);
const liveReady = served?.normalFrontendVerified === true && served.status === 'passed' && served.browserCloseVerified
  && liveLaunch?.exitCode === 0 && liveLaunch.cleanupVerified === true && normalHot?.status === 'passed'
  && normalHot.durations.length === 30 && normalHot.p95Ms <= 1000;
const domain = read(`${job}/results/verification-domains.json`);
const result = {
  schemaVersion: 'fams.mainline.delivery.v1', generatedAt: new Date().toISOString(), stage: ['S-C', 'S-F'],
  status: liveReady ? 'NORMAL_HISTORY_READY_FOR_HUMAN_ACCEPTANCE' : 'DEVELOPMENT_VERIFIED_NORMAL_ACCEPTANCE_PENDING',
  sourceDigest: identity.sourceDigest, contractSha256: identity.contractSha256, addendumSha256: identity.addendumSha256,
  attempt: { C0: 1, R1: 1, remainingClaudeCorrections: 0, currentOwner: 'Codex' },
  jobs: { final: jobId, safety: safetyJobId }, component: component.summary ?? { total: component.total, passed: component.passed, failed: component.failed, blocked: component.blocked },
  ui: { passed: ui.passed, failed: ui.failed, blocked: ui.blocked, executionScope: ui.executionScope },
  normalFrontendVerified: liveReady, deploymentStatus: deployment?.status ?? 'not_published',
  normalHotPerformance: normalHot,
  normalServedEvidence: liveReady ? { checks: served.checks, errors: served.errors, sourceDigest: served.sourceDigest,
    runtimeSha256: served.runtimeSha256, browserCloseVerified: served.browserCloseVerified, launcher: liveLaunch } : null,
  evidenceRootWindows: `\\\\wsl.localhost\\Ubuntu-24.04\\home\\administrator\\.local\\share\\fams-research\\jobs\\${jobId}`,
  typechecks: domain.projectTypechecks, actualAccountPositive: 'BLOCKED_EXTERNAL', oldBusinessLive: 'NOT_AUTHORIZED_NOT_TESTED',
  humanAcceptance: false, wholePrdComplete: false,
  remaining: ['S-B完整真实账户事实与实仓正向', 'S-D各策略独立研究资格', 'S-E当前建议与MCP闭环', '本批集中人工验收'],
  forbiddenActionsNotPerformed: ['业务数据库/备份/锁访问', '后台/控制器重启', '策略研究重算或调参', '新增MCP发布', '订单创建或交易解锁'],
};
fs.writeFileSync(`${root}/DELIVERY_RESULT.json`, JSON.stringify(result, null, 2) + '\n');
const gallery = [];
fs.mkdirSync(`${root}/screenshots`, { recursive: true });
function copyImage(source, name, caption, environment) {
  assert(/^[A-Za-z0-9_.-]+\.png$/.test(name));
  const bytes = fs.readFileSync(source), destination = `${root}/screenshots/${name}`;
  fs.writeFileSync(destination, bytes);
  gallery.push({ path: `screenshots/${name}`, caption, environment, sha256: hash(bytes) });
}
const evidence = liveReady ? served : candidateServed;
const evidenceDir = liveReady ? `${job}/normal-served` : `${job}/results/served`;
for (const item of evidence.gallery) copyImage(`${evidenceDir}/${item.screenshot}`, item.screenshot,
  item.journey || `${item.strategy === 'permanent_portfolio' ? '永久组合' : '行业ETF轮动'} · ${item.width}px`, liveReady ? '正常FAMS' : '隔离候选，不是线上');
for (const name of ['workflow-map-1440.png', 'workflow-map-390.png', 'workflow-map-768.png', 'keyboard-flow.png', 'touch-390.png']) {
  if (fs.existsSync(`${job}/results/${name}`)) copyImage(`${job}/results/${name}`, `candidate-${name}`, `交互检查 ${name}`, '隔离候选/合成业务控制');
}
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const rows = values => values.map(row => `<tr>${row.map(value => `<td>${escape(value)}</td>`).join('')}</tr>`).join('');
const human = [
  ['H1', '从使用说明进入顶部流程图，点击研究、策略回测', '进入策略目录/四视图选择页，而非全部跳投资组合；高亮和浏览器返回一致。资格复核旧业务数据仅有隔离验证，不纳入本次线上已验声明'],
  ['H2', '策略研究 → 历史，分别选择永久组合与行业ETF轮动，切换场景并查看证据', '曲线、版本、源日期可读；永久组合保留经典四桶25%和历史限制，不冒充当前账户政策'],
  ['H3', '策略回测 → 实仓绩效', '资料未准入时显示明确缺件，不出现虚构零收益或替代曲线'],
  ['H4', '观察390/768/1440宽度下的菜单、流程图和曲线', '无页面横向溢出；节点和箭头可见，图片可放大，键盘可用'],
  ['H5', '确认本次范围和未完成项', '这里只验正常前端历史接入与体验；不将真实账户、所有研究策略、当前建议/MCP或全PRD判完成'],
];
const cards = gallery.map(image => `<figure><button type="button" data-zoom="${escape(image.path)}" aria-label="放大：${escape(image.caption)}"><img src="${escape(image.path)}" alt="${escape(image.caption)}" loading="lazy"></button><figcaption>${escape(image.caption)}<small>${escape(image.environment)}</small></figcaption></figure>`).join('');
const checkRows = [...component.checks, ...ui.checks, ...evidence.checks, ...safety.checks,
  ...(normalHot ? [{ id: 'NORMAL-HOT-READONLY', name: '正常前端30次只读热切换', status: normalHot.status, detail: `p95=${normalHot.p95Ms}ms；门槛1000ms；不覆盖旧业务LIVE` }] : []),
].map(item => [item.id, item.name || item.title || item.domain || '实际served检查', item.status, item.detail || ui.routeReceipts.find(row => row.checkId === item.id)?.detail || (item.points ? `${item.points}点，冷绘制${item.coldChartMs ?? '未记录'}ms` : '')]);
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FAMS正常接入验收报告</title>
<style>*{box-sizing:border-box}body{margin:0;background:#f3f5f7;color:#202932;font:15px/1.65 system-ui,"Microsoft YaHei",sans-serif}main{max-width:1240px;margin:auto;padding:28px 20px}h1{font-size:28px;margin:0}h2{font-size:21px;margin:26px 0 12px}h3{font-size:17px}p{margin:8px 0 14px}.status{border-left:5px solid #17805c;padding:12px 16px;background:white}.warn{border-color:#ba741c}table{border-collapse:collapse;width:100%;background:white;font-size:14px}td,th{padding:10px;text-align:left;vertical-align:top;border:1px solid #d8dfe5;overflow-wrap:anywhere}th{background:#e9eef2}.table-wrap{overflow:auto}section{border-top:1px solid #d4dce2;padding-bottom:12px}.gallery{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}figure{margin:0;background:white;border:1px solid #d8dfe5;border-radius:6px;overflow:hidden}figure button{border:0;padding:0;width:100%;display:block;background:#fff;cursor:zoom-in}img{display:block;width:100%;height:auto}figcaption{padding:10px}small{display:block;color:#53616e}code{overflow-wrap:anywhere;font-size:12px}button,select,textarea{font:inherit}button{cursor:pointer}select,textarea{padding:8px;border:1px solid #8795a1;border-radius:4px;max-width:100%}textarea{width:100%;min-height:90px}.command{background:#2257b2;color:white;border:0;border-radius:4px;padding:9px 15px}dialog{border:0;border-radius:6px;padding:14px;max-width:96vw;max-height:96vh}dialog::backdrop{background:#111b}dialog img{max-height:84vh;object-fit:contain}#zoom-close{float:right}a{color:#1d53aa}.links{display:flex;flex-wrap:wrap;gap:14px}@media(max-width:600px){main{padding:16px 12px}h1{font-size:23px}.gallery{grid-template-columns:1fr}td,th{padding:7px}}@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto}}</style>
<main><header><h1>FAMS 正常接入与体验验收</h1><p>原App整合 · S-C / S-F · ${escape(result.generatedAt)}</p><div class="status ${liveReady ? '' : 'warn'}"><strong>${liveReady ? '正常前端自检通过，等待本次集中人工验收' : '隔离候选验证通过，正常前端尚未验收'}</strong><br>真实账户正向仍阻塞；旧业务线上未测；全PRD未完成。人工接受默认未确认。</div></header>
<p class="links"><a href="#summary">结论</a><a href="#architecture">架构与变更</a><a href="#evidence">路径截图</a><a href="#checks">测试明细</a><a href="#human">人工回填</a></p>
<section id="summary"><h2>1. 本次结论与边界</h2><div class="table-wrap"><table><tr><th>域</th><th>实际结果</th></tr>${rows([
['确定性与真实历史', '完整候选组件与UI受影响用例通过；历史使用原准入PP/ETF数据，业务写入行为使用明确合成控制'],
['正常前端', liveReady ? `实际页面、加载资源SHA、认证API、曲线和三宽自检通过；30次只读热切换p95=${normalHot.p95Ms}ms。UI原LIVE blocked是发布前快照，本行及交付结果是发布后结论。` : '未验证，不能邀请线上验收'],
['完整项目类型', '仍有原后端4/前端6条受pin旧诊断；原始tsc exit2保留，本批受影响类型通过，不称全项目类型通过'],
['实仓正向', '完整真实账户包/reader/grant未准入；缺件显示已验证，不是实仓收益验收'],
['旧业务运行/复盘/治理', '隔离真实组件+合成HTTP控制；旧业务线上未授权实测'],
['研究与交易', '未重跑研究、未提升策略资格，四交易锁保持false；当前建议与MCP余门继续保留'],
['尝试与返工', '原C0=1、唯一R1=1均保留；R1后漏项由Codex收尾，无R2。早期失败、越界与清理记录不删除'],
])}</table></div><p>历史限制：经典永久组合四桶各25%，六场景各727个原点；ETF728个原点。两者是既有历史交付，不代表当前实仓政策或建议资格。</p></section>
<section id="architecture"><h2>2. 目标与实际架构</h2><div class="table-wrap"><table><tr><th>层</th><th>原风险</th><th>当前实现</th><th>仍未开放</th></tr>${rows([
['入口与导航','旧工作流重复、命名和跳转不一致','App/workspaceNavigation/strategyContext + 顶部GlobalWorkflowMap，选择页与适用上下文、旧深链保留','不因导航运行任务'],
['视图与缓存','冷深链空白、会话串代、热切反复请求','ResearchHistoryWorkspace、ActualPerformance、readOnlySession、mainlinePageCache；scope隔离与过期显示','实仓无源不造曲线'],
['只读API','正常后台接线会引入数据库与调度权限','原Vite进程 → mainline-readonly-plugin → 打包presentationHost → 认证router → 原G1 reader/十项显示副本','不改原4000后台，不引入Prisma或新监听'],
['事实与指标','授权范围和贡献计算未封闭','platformPerformance + actualPerformanceReadModel；仅隔离注入synthetic reader/grant验证','normal不注入actual reader/grant'],
['运行与治理','伪进度、无限观察、导航隐式预检','真实Operation终态/取消观察；DailyReviews仅显式预检；历史按确切记录恢复','后台算法和交易权限不变'],
['发布与回退','可覆盖外来字节、PID身份不充分','固定候选字节/CAS/备份/精确进程/只回退自身安装，实际served校验','不重启后台/控制器，不碰业务库锁'],
])}</table></div></section>
<section id="evidence"><h2>3. 用户路径与截图证据</h2><p>使用说明 → 资产/仓位/策略配置 → 策略运行/研究/回测 → 执行治理。以下每张截图标明采证环境；点击或键盘Enter可查看原图。</p><div class="gallery">${cards}</div></section>
<section id="checks"><h2>4. 自动化测试及失败历史</h2><p>测试命令：<code>bash scripts/research-sandbox.sh ${jobId} --mainline-integration final</code>；发布底层控制：<code>${safetyJobId} --mainline-integration isolation</code>。普通运行次数不是权限门。</p><details><summary>展开当前测试逐项明细</summary><div class="table-wrap"><table><tr><th>ID</th><th>内容</th><th>结果</th><th>证据说明</th></tr>${rows(checkRows)}</table></div></details><p>早期完整UI失败含隔离任务上限、跨用例浏览器资源、合成fixture缺字段及实际DailyReviews隐式POST。修复后定向验证，再完整复验；没有降低阈值或删除失败。完整路径与原始stdout/stderr见结果清单。</p><p><a href="DELIVERY_RESULT.json">交付结果JSON</a> · <a href="FINAL_REVIEW.json">最终审查JSON</a> · <a href="R1_COORDINATOR_PROGRESS.md">原失败及修复记录</a></p><p><code>sourceDigest=${escape(identity.sourceDigest)}</code><br><code>contract=${escape(identity.contractSha256)}</code></p></section>
<section id="human"><h2>5. 一次集中人工验收</h2><p>${liveReady ? '体验地址：http://localhost:3000/user-guide 。以下只核本次已自检范围，不要求实盘交易或重新签收原历史。' : '当前尚未完成正常部署自检，请勿将隔离截图当作线上已就绪。'}</p><form id="review-form"><div class="table-wrap"><table><tr><th>步骤</th><th>操作</th><th>预期</th><th>你的实际结果</th></tr>${human.map(([id, action, expected]) => `<tr><td>${id}</td><td>${escape(action)}</td><td>${escape(expected)}</td><td><select name="${id}" aria-label="${id}核验结果"><option>未核验</option><option>符合预期</option><option>发现问题</option><option>无法核验</option></select></td></tr>`).join('')}</table></div><p><label for="notes">实际问题、操作位置及反馈</label><textarea id="notes" placeholder="请描述实际结果，未核验项可以保留。"></textarea></p><button type="submit" class="command">整理反馈</button> <button id="download-feedback" type="button">下载反馈JSON</button><p><textarea id="feedback-summary" readonly aria-label="整理后的反馈"></textarea></p></form><small>页面只在本地整理反馈，不提交业务API，也不代替你的验收决定。</small></section>
<dialog id="zoom"><button id="zoom-close" type="button" aria-label="关闭原图">关闭</button><img id="zoom-image" alt="截图原图"></dialog></main>
<script>const dialog=document.getElementById('zoom'),zoomImage=document.getElementById('zoom-image');let trigger;document.querySelectorAll('[data-zoom]').forEach(button=>button.addEventListener('click',()=>{trigger=button;zoomImage.src=button.dataset.zoom;zoomImage.alt=button.getAttribute('aria-label');dialog.showModal()}));document.getElementById('zoom-close').onclick=()=>dialog.close();dialog.addEventListener('close',()=>trigger?.focus());const form=document.getElementById('review-form');function feedback(){return {schemaVersion:'fams.mainline.human-feedback.v1',sourceDigest:${JSON.stringify(identity.sourceDigest)},normalFrontendVerified:${JSON.stringify(liveReady)},feedback:Object.fromEntries(new FormData(form)),notes:document.getElementById('notes').value,kind:'human_supplied_feedback_not_agent_acceptance'}}form.onsubmit=event=>{event.preventDefault();document.getElementById('feedback-summary').value=JSON.stringify(feedback(),null,2)};document.getElementById('download-feedback').onclick=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(feedback(),null,2)],{type:'application/json'}));const link=document.createElement('a');link.href=url;link.download='fams-mainline-feedback.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000)};</script></html>`;
fs.writeFileSync(`${root}/MAINLINE_ACCEPTANCE_REPORT.html`, html);
const files = ['MAINLINE_ACCEPTANCE_REPORT.html', 'DELIVERY_RESULT.json', 'FINAL_REVIEW.json', 'R1_COORDINATOR_PROGRESS.md', ...gallery.map(item => item.path)]
  .map(relative => { const bytes = fs.readFileSync(path.join(root, relative)); return { path: `docs/audits/platform-mainline-integration-2026-11-23/${relative}`, sha256: hash(bytes), bytes: bytes.length }; });
fs.writeFileSync(`${root}/REPORT_ASSET_MANIFEST.json`, JSON.stringify({ files, liveReady, humanAcceptance: false }, null, 2) + '\n');
console.log(JSON.stringify({ report: `${root}/MAINLINE_ACCEPTANCE_REPORT.html`, liveReady, screenshots: gallery.length }));
