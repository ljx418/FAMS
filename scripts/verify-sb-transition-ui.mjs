import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
if(process.env.FAMS_RESEARCH_SANDBOX!=='platform-candidate-v1')throw Error('ISOLATION_REQUIRED');
const {chromium}=await import('/repo/dependencies/playwright-core/index.mjs');
const results=[], screenshots=[], pageErrors=[], deniedRequests=[],captureRequests=[],routeLifecycleCancellations=[];
const intakeOnly=process.argv.includes('--intake-only');
const coldOnly=process.argv.includes('--cold-only');
const performanceOnly=process.argv.includes('--performance-only');
const transitionOnly=process.argv.includes('--transition-only');
const functionalOnly=process.argv.includes('--functional-only');
const profitOnly=process.argv.includes('--profit-only');
const auditOnly=process.argv.includes('--audit-only');
const archiveOnly=process.argv.includes('--archive-observation');
const attachmentOnly=process.argv.includes('--attachment-observation');
const intakeBrowser=intakeOnly?await import('/repo/scripts/mainline-served-lifecycle.mjs'):null;
const intakeLifecycle=intakeBrowser?.servedLifecycle({journeyMs:185000,closeMs:6500,ordered:true,
  onLateFallback:record=>fs.writeFileSync('/work/results/intake-browser-late-fallback.json',JSON.stringify(record),{flag:'wx'}),
});
let intakeProcess;
const intakeProcessStages=new Set();
fs.mkdirSync('/work/results/ui',{recursive:true});
let browser,context,page;
let functionalClockInstalled=false;
const check=async(id,work)=>{
  if(functionalOnly&&!id.startsWith('SB-UI-TRANSITION functional '))return;
  if(auditOnly&&!id.startsWith('SB-UI-AUDIT '))return;
  if(!auditOnly&&id.startsWith('SB-UI-AUDIT '))return;
  if(profitOnly&&!id.startsWith('SB-UI-TRANSITION profit evidence ')&&!id.startsWith('SB-UI-TRANSITION ordinary first transfer '))return;
  if(transitionOnly&&!id.startsWith('SB-UI-TRANSITION '))return;
  if(performanceOnly&&!id.startsWith('SB-UI-PERF'))return;
  if(!performanceOnly&&id.startsWith('SB-UI-PERF'))return;
  if(intakeOnly&&!/^SB-UI-(CSV |11(?: |B |C ))/.test(id))return;
  if(coldOnly&&!id.startsWith('SB-UI-COLD '))return;
  if(!coldOnly&&id.startsWith('SB-UI-COLD '))return;
  if(intakeLifecycle){
    if(!intakeLifecycle.signal.aborted)
      fs.appendFileSync('/work/results/ui-progress.jsonl',JSON.stringify({id,state:'started',at:new Date().toISOString()})+'\n');
    const outcome=await intakeBrowser.intakeJourneyStep(intakeLifecycle,id,work,{
      restore:id.startsWith('SB-UI-11 ')?()=>page.clock.setSystemTime(new Date()):undefined,
    });
    results.push(outcome);
    fs.appendFileSync('/work/results/ui-progress.jsonl',JSON.stringify({id,state:outcome.status,at:new Date().toISOString()})+'\n');
    (outcome.status==='failed'?console.error:console.log)(outcome.status.toUpperCase()+' '+id+(outcome.error?' '+outcome.error:''));
    return;
  }
  if(/^SB-UI-0[23]/.test(id)&&results[0]?.status!=='passed'){results.push({id,status:'blocked',error:'Prior account entry failed'});return}
  fs.appendFileSync('/work/results/ui-progress.jsonl',JSON.stringify({id,state:'started',at:new Date().toISOString()})+'\n');
  try{
    await work();
    results.push({id,status:'passed'});console.log('PASS '+id);
  }catch(error){
    if(auditOnly)fs.writeFileSync('/work/results/ui-audit-diagnostic.json',JSON.stringify(await page.evaluate(()=>({
      clicks:window.__auditClicks??[],network:window.__auditNetwork??[],buttons:[...document.querySelectorAll('[data-testid="sb-operation-audit"] button')].map(e=>({text:e.textContent,disabled:e.disabled,classes:e.className}))
    })).catch(cause=>({error:String(cause)})),null,2));
    if(id.startsWith('SB-UI-TRANSITION ')){
      const history=page.getByTestId('sb-transition-history');
      fs.writeFileSync('/work/results/transition-history-diagnostic.json',JSON.stringify({
        roleCount:await history.getByRole('button',{name:'读取过渡历史',exact:true}).count().catch(()=>null),
        textCount:await history.getByText('读取过渡历史',{exact:true}).count().catch(()=>null),
        dom:await history.evaluate(element=>({html:element.outerHTML,parents:[element,...function*(node){
          while(node.parentElement){node=node.parentElement;yield node}}(element)].map(node=>({tag:node.tagName,
          className:node.className,hidden:node.hidden,ariaHidden:node.getAttribute('aria-hidden'),
          style:getComputedStyle(node).display,visibility:getComputedStyle(node).visibility}))})).catch(cause=>String(cause)),
      },null,2));
    }
    const file=`failed-${results.length+1}.png`;await page.screenshot({path:'/work/results/ui/'+file,fullPage:true,timeout:3000}).catch(()=>{});screenshots.push(file);
    results.push({id,status:'failed',error:String(error),stack:error.stack,visibleWorkspace:await root().textContent().catch(()=>null)});console.error('FAIL '+id+': '+error)
  }finally{fs.appendFileSync('/work/results/ui-progress.jsonl',JSON.stringify({id,state:results.at(-1)?.status??'unknown',at:new Date().toISOString()})+'\n');
    if(id.startsWith('SB-UI-11 '))await page.clock.setSystemTime(new Date())}};
const base='http://127.0.0.1:4173';
const root=()=>page.getByTestId('sb-account-workspace');
const chooseAccount=async(expectHolding=true)=>{
  await root().getByRole('combobox',{name:'账户',exact:true}).click();
  await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('account-b',{exact:true}).click();
  if(expectHolding)await root().getByText(/^510300/).first().waitFor();
  else await root().getByTestId('sb-confirmed-account-summary').locator('.ant-descriptions-item-content').filter({hasText:/^2026-11-22T11:00:00\.000Z$/}).waitFor();
};
const navigate=async(path,mode)=>{
  await page.evaluate(path=>{window.history.pushState({},'',path);window.dispatchEvent(new PopStateEvent('popstate'))},path);
  await page.locator(`[data-testid="sb-account-workspace"][data-mode="${mode}"][data-account="account-b"]`).waitFor();
  await root().getByTestId('sb-confirmed-account-summary').locator('.ant-descriptions-item-content').filter({hasText:/^2026-11-22T11:00:00\.000Z$/}).waitFor();
  await page.waitForFunction(()=>{const el=document.querySelector('[data-testid="sb-account-workspace"] [role="combobox"][aria-label="账户"]');return el&&!el.disabled});
};
async function verifyCsvIntake() {
  const account='synthetic-csv-account', api='/api/v1/platform-workflow/v2/';
  const read=async(id=account)=>{
    const response=await page.request.get(base+api+'context?accountId='+id);
    assert.equal(response.status(),200);
    return (await response.json()).context;
  };
  const choose=async id=>{
    await root().getByRole('combobox',{name:'账户',exact:true}).press('ArrowDown');
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText(id,{exact:true}).click();
    await page.locator(`[data-testid="sb-account-workspace"][data-context-account="${id}"]`).waitFor();
    await intake().waitFor();
    await intake().getByRole('button',{name:'导入账户CSV',exact:true}).click({trial:true});
  };
  const intake=()=>page.getByTestId('sb-facts-intake');
  const facts=()=>page.getByTestId('two-strategy-facts-form');
  const upload=async(name,text)=>intake().locator('input[accept=".csv"]').setInputFiles({name,mimeType:'text/csv',buffer:Buffer.from(text)});
  const select=async label=>{
    await intake().getByRole('combobox',{name:'CSV 数据类别',exact:true}).press('ArrowDown');
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText(label,{exact:true}).click();
  };
  const waitsFor=(endpoint,predicate=()=>true)=>{
    const pending=page.waitForResponse(reply=>reply.url().endsWith(api+endpoint)
      &&reply.request().method()==='POST'&&predicate(reply.request().postDataJSON()),{timeout:12000});
    void pending.catch(()=>{});
    return pending;
  };
  const capture=async name=>{
    await page.screenshot({path:'/work/results/ui/'+name,animations:'disabled',timeout:5000});
    screenshots.push(name);
  };
  const phase=name=>fs.appendFileSync('/work/results/csv-journey.jsonl',JSON.stringify({name,at:new Date().toISOString()})+'\n');
  const requests=[];
  const track=req=>{if(req.url().endsWith(api+'intake/prepare'))requests.push(req.postDataJSON())};
  page.on('request',track);
  const before=await read(), beforeB=await read('account-b');
  const original=before.snapshot, replies=[];
  const rows={
    '持仓':['代码,市场,持有份额,备注','\uFEFF代码,市场,持有份额,备注\r\n000001,CN,10,"合成,记载""\n第二行"\r\n\r\n90071992547409999,CN,9007199254740993.12345678,合成'],
    '账户':['账户ID,账户渠道,币种',`账户ID,账户渠道,币种\n${account},alipay,CNY`],
    '委托':['外部委托ID,持仓ID,方向,数量,委托状态','外部委托ID,持仓ID,方向,数量,委托状态\nsynthetic-csv-order,holding-1,buy,2,partial'],
    '现金':['可用金额,冻结金额,在途金额,币种','可用金额,冻结金额,在途金额,币种\n101.25,0,0,CNY'],
  };
  const sections=['holdings','account','orders','cash'];
  try{
    await choose(account);
    for(const [index,[label,[header,text]]] of Object.entries(rows).entries()){
      phase('prepare-'+sections[index]);
      await select(label);
      const name=`synthetic-csv-${sections[index]}.csv`;
      const response=waitsFor('intake/prepare',body=>body.sourceRef===name);
      await upload(name,text);
      const http=await response, draft=await http.json(), source=http.request().postDataJSON();
      assert.equal(http.status(),200,JSON.stringify(draft));
      assert.equal(source.rows[0].section,sections[index]);
      assert.ok(Object.keys(source.rows[0].fields).includes(header.split(',')[0]));
      assert.equal(draft.sourceKind,'csv');assert.equal(draft.readOnly,true);assert.equal(draft.accountId,account);
      assert.equal(draft.snapshotDraft.currency,original.currency);assert.equal(draft.snapshotDraft.asOf,original.asOf);
      assert.equal(draft.sourceRef,name);assert.equal(draft.sourceSha256,createHash('sha256').update(text).digest('hex'));
      await intake().getByText(`已载入：${name}；尚未写入账户`,{exact:true}).waitFor();
      if(index===0){
        assert.deepEqual(source.rows.map(row=>row.rowIndex),[2,4]);
        assert.equal(source.rows[0].fields['备注'],'合成,记载"\n第二行');
        assert.equal(draft.snapshotDraft.holdings[0].symbol,'000001');
        assert.equal(draft.snapshotDraft.holdings[0].costAmount,'12.25');
        assert.match(draft.snapshotDraft.holdings[0].sourceRef,/持仓:2$/);
        assert.equal(draft.snapshotDraft.holdings[1].symbol,'90071992547409999');
        assert.equal(draft.snapshotDraft.holdings[1].quantity,'9007199254740993.12345678');
        assert.match(draft.snapshotDraft.holdings[1].sourceRef,/持仓:4$/);
        assert.ok(draft.issues.some(issue=>issue.code==='PRIOR_COST_RETAINED'));
      }
      if(index!==3)assert.deepEqual(draft.snapshotDraft.cash,original.cash);
      else {assert.equal(draft.snapshotDraft.cash.availableAmount,'101.25');assert.match(draft.snapshotDraft.cash.sourceRef,/现金:2$/)}
      assert.deepEqual(draft.snapshotDraft.pendingOrders[0],original.pendingOrders[0]);
      if(index===2)assert.equal(draft.snapshotDraft.pendingOrders[1].orderId,'synthetic-csv-order');
      assert.deepEqual(await read(),before);
      replies.push({status:http.status(),source,reply:draft});
      fs.appendFileSync('/work/results/csv-prepare-http.jsonl',JSON.stringify(replies.at(-1))+'\n');
      await intakeBrowser.verifyIntakeTemplate({section:sections[index],signal:intakeLifecycle.signal,
        waitForDownload:()=>page.waitForEvent('download',{timeout:10000}),
        click:()=>intake().getByRole('button',{name:/下载CSV模板/}).click(),read:file=>fs.readFileSync(file,'utf8')});
    }
    phase('preview-and-cancel');
    await page.clock.setFixedTime(new Date(original.asOf));
    const preview=async()=>{
      for(const name of [/本次列明账户全部持仓/,/已核对该时点全部外部委托/]){
        const control=facts().getByRole('checkbox',{name});
        if(await control.count())await control.check();
      }
      const response=waitsFor('actions',body=>body.action==='previewFacts');
      await facts().getByTestId('two-strategy-preview-facts').click();
      const http=await response;assert.equal(http.status(),200,JSON.stringify(await http.json()));
      await page.getByRole('dialog',{name:'确认本次变更',exact:true}).waitFor();
    };
    for(const width of [390,768,1440]){
      await page.setViewportSize({width,height:1000});
      for(const control of [intake().getByRole('button',{name:'导入账户CSV',exact:true}),
        intake().getByRole('button',{name:/下载CSV模板/})]){
        await control.click({trial:true});
        const bounds=await control.boundingBox();assert.ok(bounds&&bounds.x>=0&&bounds.x+bounds.width<=width+1,{width,bounds});
      }
      await capture(`csv-${width}-input.png`);
      await preview();
      const dialog=page.getByRole('dialog',{name:'确认本次变更',exact:true});
      await dialog.getByRole('button',{name:'取消，不生效',exact:true}).click({trial:true});
      await capture(`csv-${width}-preview.png`);
      await dialog.getByRole('button',{name:'取消，不生效',exact:true}).click();
      await dialog.waitFor({state:'hidden'});
      assert.deepEqual(await read(),before);
      const count=requests.length;
      await upload('synthetic-csv-invalid.csv','币种,备注\nCNY,"未闭合');
      const error=root().getByText('CSV引号未闭合',{exact:true});
      await error.waitFor();await error.scrollIntoViewIfNeeded();
      await capture(`csv-${width}-error.png`);
      assert.equal(requests.length,count);
      assert.deepEqual(await read(),before);
      if(width!==1440){
        const restored=waitsFor('intake/prepare',body=>body.sourceRef==='synthetic-csv-cash.csv');
        await upload('synthetic-csv-cash.csv',rows['现金'][1]);assert.equal((await restored).status(),200);
        await intake().getByText('已载入：synthetic-csv-cash.csv；尚未写入账户',{exact:true}).waitFor();
      }
    }
    phase('negative-sources');
    const count=requests.length;
    await upload('synthetic-csv-oversize-request.csv','可用金额,备注\n'+`1,${'合'.repeat(4096)}\n`.repeat(90));
    await root().getByText(/CSV转换后的导入请求超过1 MiB/).waitFor();
    assert.equal(requests.length,count);
    for(const [label,text] of [
      ['现金','代码,市场,持有份额,币种\n000001,CN,10,CNY'],
      ['持仓','可用金额,币种\n120,CNY'],
      ['账户','委托编号,持仓ID,方向\nsynthetic-misclassified,holding-1,sell'],
    ]){
      await select(label);
      const name='synthetic-csv-wrong-section.csv';
      const response=waitsFor('intake/prepare',body=>body.sourceRef===name);
      await upload(name,text);
      const http=await response;
      assert.equal(http.status(),409);
      assert.equal((await http.json()).code,'CSV_SECTION_MISMATCH');
      await root().getByText('CSV列与所选数据类别不匹配，请选择正确类别或使用对应模板',{exact:true}).waitFor();
      assert.equal(await intake().getByText(`已载入：${name}；尚未写入账户`,{exact:true}).count(),0);
      assert.deepEqual(await read(),before);
    }
    for(const [label,text,expected] of [
      ['现金','可用金额,币种\n100,USD','INTAKE_ACCOUNT_IDENTITY_MISMATCH'],
      ['现金','可用金额,币种\n100,CNY','FUTURE_SNAPSHOT'],
      ['账户','账户ID,币种\naccount-b,CNY','ACCOUNT_MISMATCH'],
    ]){
      await select(label);
      if(expected==='FUTURE_SNAPSHOT')await intake().getByRole('textbox',{name:'导入来源时点',exact:true}).fill('2027-01-01T00:00:00Z');
      const response=waitsFor('intake/prepare',body=>body.sourceRef==='synthetic-csv-scope-negative.csv');
      await upload('synthetic-csv-scope-negative.csv',text);
      const http=await response;assert.ok(!http.ok());assert.equal((await http.json()).code,expected);
      assert.deepEqual(await read(),before);
      if(expected==='FUTURE_SNAPSHOT')await intake().getByRole('textbox',{name:'导入来源时点',exact:true}).fill(original.asOf);
      if(expected==='ACCOUNT_MISMATCH'){
        await root().getByRole('button',{name:'刷新账户',exact:true}).click();
        await intake().getByRole('button',{name:'导入账户CSV',exact:true}).click({trial:true});
      }
    }
    phase('read-cancel-duplicate-switch-unmount');
    const slow=async(kind,action,expected)=>{
      const name=`synthetic-csv-slow-${kind}.csv`, start=requests.length;
      await page.evaluate(name=>{
        const original=File.prototype.arrayBuffer;let release;
        const gate=new Promise(resolve=>{release=resolve});
        const probe={entered:0,done:0,release,restore:()=>{File.prototype.arrayBuffer=original}};
        window.__syntheticCsvRead=probe;
        File.prototype.arrayBuffer=async function(){
          if(this.name!==name)return original.call(this);
          probe.entered++;await gate;
          const bytes=await original.call(this);probe.done++;return bytes;
        };
      },name);
      try{
        await upload(name,rows['现金'][1]);
        await page.waitForFunction(()=>window.__syntheticCsvRead.entered===1);
        await action(name);
        const expectedResponse=expected?waitsFor('intake/prepare',body=>body.sourceRef===name):null;
        await page.evaluate(()=>window.__syntheticCsvRead.release());
        await page.waitForFunction(()=>window.__syntheticCsvRead.done===1);
        if(expectedResponse)assert.equal((await expectedResponse).status(),200);
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        assert.equal(requests.length-start,expected,kind);
        if(expected===0)assert.equal(await page.getByText(`已载入：${name}；尚未写入账户`,{exact:true}).count(),0);
      }catch(error){
        intakeLifecycle.fail('CSV delayed read',error);
        throw error;
      }finally{
        if(!intakeLifecycle.signal.aborted)
          await page.evaluate(()=>{window.__syntheticCsvRead.release();window.__syntheticCsvRead.restore()});
      }
    };
    await select('现金');
    await slow('cancel',async()=>intake().getByRole('button',{name:'取消读取CSV',exact:true}).click(),0);
    await intake().getByRole('button',{name:'导入账户CSV',exact:true}).click({trial:true});
    await slow('duplicate',async name=>{
      assert.equal(await intake().getByRole('button',{name:'导入账户CSV',exact:true}).isDisabled(),true);
      await upload(name,rows['现金'][1]);
    },1);
    await intake().getByText(/已载入：synthetic-csv-slow-duplicate/).waitFor();
    await slow('switch',async()=>choose('account-b'),0);
    await choose(account);await select('现金');
    await slow('unmount',async()=>{
      await page.evaluate(()=>{history.pushState({},'','/positions');dispatchEvent(new PopStateEvent('popstate'))});
      await intake().waitFor({state:'detached'});
    },0);
    await page.goto(base+'/assets');
    await choose(account);
    await intake().getByRole('button',{name:'导入账户CSV',exact:true}).click({trial:true});
    assert.deepEqual(await read(),before);assert.deepEqual(await read('account-b'),beforeB);
    phase('confirm-cas-idempotency');
    await page.clock.setFixedTime(new Date(original.asOf));
    await select('现金');
    const finalName='synthetic-csv-confirm.csv', prepared=waitsFor('intake/prepare',body=>body.sourceRef===finalName);
    await upload(finalName,rows['现金'][1]);assert.equal((await prepared).status(),200);
    await intake().getByText(`已载入：${finalName}；尚未写入账户`,{exact:true}).waitFor();
    await preview();
    const confirmed=waitsFor('actions',body=>body.action==='confirmFacts');
    await page.getByRole('dialog',{name:'确认本次变更',exact:true}).getByRole('button',{name:'确认本批变更',exact:true}).click();
    const http=await confirmed, result=await http.json(), command=http.request().postDataJSON();
    assert.equal(http.status(),200,JSON.stringify(result));
    await page.getByRole('dialog',{name:'确认本次变更',exact:true}).waitFor({state:'hidden'});
    const after=await read();
    assert.equal(after.snapshotVersion,before.snapshotVersion+1);
    assert.equal(after.snapshot.cash.availableAmount,'101.25');
    assert.deepEqual(after.snapshot.pendingOrders,original.pendingOrders);
    assert.equal(after.snapshot.holdings[0].costAmount,'12.25');
    const headers={origin:base};
    const retry=await page.request.post(base+api+'actions',{headers,data:command});
    assert.equal(retry.status(),200,JSON.stringify(await retry.json()));
    const stale=await page.request.post(base+api+'actions',{headers,data:{...command,idempotencyKey:randomUUID()}});
    assert.equal(stale.status(),409,JSON.stringify(await stale.json()));
    assert.equal((await stale.json()).code,'VERSION_CONFLICT');
    assert.deepEqual(await read(),after);assert.deepEqual(await read('account-b'),beforeB);
    assert.deepEqual(pageErrors,[]);
    fs.writeFileSync('/work/results/csv-ui.json',JSON.stringify({inputKind:'synthetic_engineering_controls_only',before,after,replies,
      confirmHttp:http.status(),duplicateHttp:retry.status(),staleHttp:stale.status(),affectedWidths:[390,768,1440],requests:requests.length},null,2));
  }catch(error){
    intakeLifecycle.fail('CSV intake',error);
    throw error;
  }finally{
    if(!intakeLifecycle.signal.aborted)page.off('request',track);
  }
  await page.clock.setFixedTime(new Date());
  await page.goto(base+'/assets');
  await root().waitFor();
  const current=await root().getAttribute('data-account');
  if(current!=='account-b')await choose('account-b');
}
if (attachmentOnly) {
  const completed = [];
  let step = 'browser';
  let syntheticStrictControl = false;
  const { allowedAccountIds: accounts } = JSON.parse(fs.readFileSync('/repo/attachment-use.json', 'utf8'));
  const observation = () => root().getByTestId('sb-attachment-observation');
  const pickerEvidence = [];
  const requestEvidence = [];
  const pickerInputEvidence = [];
  const matchesAccount = (url, endpoint, account) => {
    const parsed = new URL(url);
    return parsed.pathname === '/api/v1/platform-workflow/v2/' + endpoint && parsed.searchParams.get('accountId') === account;
  };
  const capturePicker = (selector, target) => selector.evaluate((field, expected) => {
    const selected = field.closest('.ant-select')?.querySelector('.ant-select-selection-item');
    const portals = [...document.querySelectorAll('.ant-select-dropdown')].filter(node =>
      node.getBoundingClientRect().width > 0 && getComputedStyle(node).visibility === 'visible');
    const items = portals.flatMap(portal => [...portal.querySelectorAll('.ant-select-item-option-content')]);
    const option = items.find(item => item.textContent === expected);
    const rect = option?.getBoundingClientRect();
    const center = rect && document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    const active = document.getElementById(field.getAttribute('aria-activedescendant') ?? '');
    return { expanded: field.getAttribute('aria-expanded'), hasListbox: Boolean(document.getElementById(field.getAttribute('aria-controls') ?? '')),
      focused: document.activeElement === field, selectedTarget: selected?.textContent === expected,
      hasSelectedValue: Boolean(selected?.textContent), portalCount: portals.length, optionCount: items.length,
      targetInPortal: Boolean(option), targetOccluded: Boolean(center && !option?.contains(center)),
      activeTarget: active?.textContent === expected };
  }, target);
  const settleWidget = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const choose = async (account, count, method = 'pointer') => {
    const group = count === 9 ? 'alipay' : 'tonghuashun';
    const selector = root().getByRole('combobox', { name: '账户', exact: true });
    step = group + '-ready-account-picker';
    await page.waitForFunction(() => {
      const field = document.querySelector('[data-testid="sb-account-workspace"] [role="combobox"][aria-label="账户"]');
      return field && !field.disabled;
    });
    const before = await capturePicker(selector, account);
    pickerEvidence.push({ group, stage: 'before', ...before });
    if (before.hasSelectedValue) assert.ok(!before.selectedTarget, 'a switch selects a different account');
    step = group + '-open-and-inspect-picker';
    if (method === 'keyboard') {
      await selector.focus();
      await selector.press('ArrowDown');
    } else {
      await root().locator('.ant-select').filter({ has: page.getByRole('combobox', { name: '账户', exact: true }) })
        .locator('.ant-select-selector').click();
    }
    await page.waitForFunction(() =>
      document.querySelector('[data-testid="sb-account-workspace"] [role="combobox"][aria-label="账户"]')?.getAttribute('aria-expanded') === 'true');
    const menuId = await selector.getAttribute('aria-controls');
    assert.match(menuId ?? '', /^[A-Za-z0-9_-]+$/, 'combobox owns a specific menu');
    const menu = page.locator('.ant-select-dropdown').filter({ has: page.locator(`[id="${menuId}"]`) });
    await menu.waitFor({ state: 'visible' });
    await settleWidget();
    const opened = await capturePicker(selector, account);
    pickerEvidence.push({ group, stage: 'open', ...opened });
    step = group + '-select-account-option';
    const request = page.waitForRequest(req => matchesAccount(req.url(), 'observations', account));
    const response = page.waitForResponse(reply => matchesAccount(reply.url(), 'observations', account));
    void request.catch(() => {}); void response.catch(() => {});
    if (method === 'pointer') {
      await menu.locator('.ant-select-item-option-content').getByText(account, { exact: true }).click();
    } else {
      await selector.focus();
      for (let attempt = 0; attempt < 4; attempt++) {
        await settleWidget();
        const state = await capturePicker(selector, account);
        pickerEvidence.push({ group, stage: 'active-option', ...state });
        if (state.activeTarget) {
          await selector.press('Enter');
          break;
        }
        if (attempt === 3) throw Error('AUTHORIZED_ACCOUNT_NOT_ACTIVE');
        await selector.press('ArrowDown');
      }
    }
    step = group + '-controlled-value';
    await page.waitForFunction(expected => document.querySelector('[data-testid="sb-account-workspace"]')?.dataset.account === expected, account);
    pickerEvidence.push({ group, stage: 'submitted', method, ...await capturePicker(selector, account) });
    step = group + '-observation-request';
    await request;
    step = group + '-observation-response';
    assert.equal((await response).status(), 200, 'selected account observation status');
    step = group + '-read-profile';
    await observation().getByText('来源持仓（' + count + '）', { exact: true }).waitFor();
    const rows = observation().getByTestId('sb-attachment-row');
    await rows.nth(count - 1).waitFor();
    assert.ok(await root().evaluate((element, expected) => element.dataset.account === expected, account), 'selected scope matches the actual request');
    assert.equal(await rows.count(), count, 'source row count');
    const edit = { name: '编辑已确认持仓归属', exact: true };
    assert.equal(await observation().getByRole('button', edit).count(), 0, 'attachment must not render an edit control');
    const confirmedEdit = root().getByRole('button', edit);
    if (!syntheticStrictControl && await confirmedEdit.count())
      assert.ok(await confirmedEdit.isDisabled(), 'detached source rows cannot enable the strict context editor');
    pickerEvidence.push({ group, stage: 'rendered', rowCount: count, status: 200, ...await capturePicker(selector, account) });
  };
  const refresh = async () => {
    const button = root().getByRole('button', { name: '刷新账户', exact: true });
    await page.waitForFunction(() => {
      const control = document.querySelector('[data-testid="sb-account-workspace"] button[aria-label="刷新账户"]');
      return control && !control.disabled && !control.classList.contains('ant-btn-loading');
    });
    const expected = await root().getAttribute('data-account');
    const request = page.waitForRequest(req => matchesAccount(req.url(), 'context', expected));
    void request.catch(() => {});
    await button.click();
    await request;
  };
  const checkWidths = async group => {
    for (const width of [390, 768, 1440]) {
      step = group + '-width-' + width;
      await page.setViewportSize({ width, height: 950 });
      await page.waitForFunction(expected => {
        const panel = document.querySelector('[data-testid="sb-attachment-observation"]');
        const workspace = document.querySelector('[data-testid="sb-account-workspace"]');
        const bounds = workspace?.getBoundingClientRect();
        return window.innerWidth === expected && panel && panel.scrollWidth <= panel.clientWidth + 1
          && workspace && workspace.scrollWidth <= workspace.clientWidth + 1 && bounds.left >= -1 && bounds.right <= expected + 1;
      }, width, { timeout: 3000 });
      await observation().screenshot({ path: '/work/results/ui/attachment-' + group + '-' + width + '.png', animations: 'disabled' });
      completed.push(step);
    }
  };
  try {
    browser = await chromium.launch({ headless: true, executablePath: '/repo/dependencies/browser/headless_shell', args: [
      '--no-sandbox', '--no-proxy-server', '--no-zygote', '--single-process', '--in-process-gpu',
      '--num-raster-threads=1', '--disable-audio-output', '--disable-dev-shm-usage'] });
    context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
    page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.addInitScript(() => {
      window.__sbPickerEvents = [];
      for (const type of ['keydown', 'keyup', 'click']) document.addEventListener(type, event => {
        if (!(event.target instanceof Element)) return;
        const field = event.target.closest('.ant-select')?.querySelector('input[role="combobox"][aria-label="账户"]');
        if (field && window.__sbPickerEvents.length < 128) window.__sbPickerEvents.push({
          type, key: event instanceof KeyboardEvent ? event.key : null, trusted: event.isTrusted,
          focused: document.activeElement === field, expanded: field.getAttribute('aria-expanded'),
        });
      }, true);
    });
    page.on('pageerror', () => pageErrors.push('PAGE_RUNTIME_ERROR'));
    const recordRequest = (url, event, status) => {
      for (let index = 0; index < accounts.length; index++) for (const endpoint of ['observations', 'context'])
        if (matchesAccount(url, endpoint, accounts[index])) requestEvidence.push({ event, endpoint, group: index === 0 ? 'alipay' : 'tonghuashun', ...(status === undefined ? {} : { status }) });
    };
    page.on('request', req => recordRequest(req.url(), 'request'));
    page.on('response', reply => recordRequest(reply.url(), 'response', reply.status()));
    page.on('requestfailed', req => recordRequest(req.url(), 'requestfailed'));
    step = 'alipay';
    await page.goto(base + '/positions', { waitUntil: 'domcontentloaded' });
    await choose(accounts[0], 9);
    step = 'alipay-amount-only';
    assert.equal(await observation().getByTestId('sb-attachment-row').filter({ hasText: /数量\/份额\s*未知/ }).count(), 9,
      'fund units unknown on all source rows');
    step = 'alipay-user-availability';
    await observation().getByText('用户声明无冻结、均可用。基金份额仍待确认。', { exact: true }).waitFor();
    completed.push('alipay-9-amount-only');
    await choose(accounts[1], 6, 'keyboard');
    await observation().getByTestId('sb-attachment-pnl-conflict').waitFor();
    step = 'tonghuashun-declared-fee';
    await observation().getByText(/金额比例，单边/).first().waitFor();
    assert.equal(await observation().getByTestId('sb-attachment-row').filter({ hasText: '截图显示价' }).count(), 6, 'display price per source row');
    completed.push('tonghuashun-6-with-display-conflict');
    await checkWidths('tonghuashun');
    await choose(accounts[0], 9);
    await checkWidths('alipay');
    await choose(accounts[1], 6, 'keyboard');
    const scoped = url => matchesAccount(url.href, 'context', accounts[1]);
    const observed = url => matchesAccount(url.href, 'observations', accounts[1]);
    const contextResponse = await page.request.get(base + '/api/v1/platform-workflow/v2/context?accountId=' + encodeURIComponent(accounts[1]));
    const observationResponse = await page.request.get(base + '/api/v1/platform-workflow/v2/observations?accountId=' + encodeURIComponent(accounts[1]));
    assert.equal(contextResponse.status(), 200); assert.equal(observationResponse.status(), 200);
    const strictControl = await contextResponse.json(), observationControl = await observationResponse.json();
    // Negative UI controls only: no fixture below is sent to a backend write endpoint.
    strictControl.inputKind = 'synthetic_control';
    strictControl.context.snapshotVersion = strictControl.snapshotVersion = 1;
    strictControl.context.snapshot = {
      schemaVersion: 'fams.account-snapshot.v1', snapshotId: 'synthetic-ui-read-control',
      principalId: strictControl.principalId, accountId: accounts[1], accountGroup: 'tonghuashun', currency: 'CNY',
      asOf: '2026-11-28T09:00:00Z', recordedAt: '2026-11-28T09:00:00Z', sourceSetSha256: '0'.repeat(64),
      holdings: [{ holdingId: 'synthetic-ui-holding', version: 1, assetId: 'synthetic-ui-asset', symbol: 'SYNTHETIC_UI_ONLY',
        market: 'CN', currency: 'CNY', quantity: '1', sellableQuantity: '1', frozenQuantity: '0', costAmount: null,
        sourceRef: 'synthetic-ui-read-control', asOf: '2026-11-28T09:00:00Z' }],
      cash: { availableAmount: '1', frozenAmount: '0', inTransitAmount: '0', asOf: '2026-11-28T09:00:00Z', sourceRef: 'synthetic-ui-read-control' },
      pendingOrders: [], confirmedInputReceiptRef: 'synthetic-not-user-acceptance',
    };
    let contextPlan = { status: 200 }, observationPlan = { status: 200 };
    const gate = () => {
      let enter, release;
      return { entered: new Promise(resolve => { enter = resolve; }), enter: () => enter(),
        released: new Promise(resolve => { release = resolve; }), release: () => release() };
    };
    const bounded = async promise => {
      let timer;
      try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('CONTROL_GATE_TIMEOUT')), 5000); })]); }
      finally { clearTimeout(timer); }
    };
    const fulfillControl = async (route, plan, body) => {
      if (plan.gate) { plan.gate.enter(); await plan.gate.released; }
      await route.fulfill({ status: plan.status, json: plan.status === 200 ? plan.body ?? body : {
        code: plan.status === 503 ? 'PLATFORM_STORAGE_NOT_READY' : 'CONTROL_AUTH_DENIED', message: '受控授权拒绝',
      } });
    };
    await page.route(scoped, route => fulfillControl(route, contextPlan, strictControl));
    await page.route(observed, route => fulfillControl(route, observationPlan, observationControl));
    await page.route(url => url.pathname === '/api/v1/platform-workflow/v2/capabilities', async route => {
      const reply = await route.fetch();
      await route.fulfill({ response: reply, json: { ...await reply.json(), writeEnabled: true, inputKind: 'synthetic_control' } });
    });
    await page.addInitScript(() => {
      const originalFetch = window.fetch;
      window.fetch = (input, options) => {
        const url = new URL(input instanceof Request ? input.url : String(input), location.href);
        // Exercise generation guards even when a transport delivers after cancellation.
        if (/^\/api\/v1\/platform-workflow\/v2\/(context|observations)$/.test(url.pathname))
          return originalFetch(input, { ...options, signal: undefined });
        return originalFetch(input, options);
      };
    });
    pickerInputEvidence.push(...await page.evaluate(() => window.__sbPickerEvents ?? []));
    syntheticStrictControl = true;
    await page.reload({ waitUntil: 'domcontentloaded' });
    if (await root().getAttribute('data-account') !== accounts[1]) await choose(accounts[1], 6);
    const edit = () => root().getByRole('button', { name: '编辑已确认持仓归属', exact: true });
    const strictReady = async () => {
      await page.waitForFunction(() => {
        const panel = document.querySelector('[data-testid="sb-account-workspace"]');
        return panel?.dataset.contextAccount && panel.querySelector('[data-testid="sb-attachment-observation"]');
      });
      assert.ok(await edit().isEnabled(), 'synthetic strict precondition exposes an enabled editor');
    };
    await strictReady();
    completed.push('synthetic-strict-context-precondition-not-real-account-acceptance');
    const assertCleared = async () => {
      await page.waitForFunction(() => {
        const panel = document.querySelector('[data-testid="sb-account-workspace"]');
        return panel && !panel.dataset.contextAccount && !panel.querySelector('[data-testid="sb-attachment-observation"]');
      });
      assert.equal(await edit().count(), 0);
      assert.equal(await root().getByRole('button', { name: /预览归属变更/ }).count(), 0);
      assert.equal(await root().getByRole('button', { name: '重试同一请求', exact: true }).count(), 0);
      assert.equal(await page.getByTestId('sb-legacy-view').count(), 0);
    };
    step = 'storage-503-keeps-prior-observation-during-delayed-refresh';
    const delayedObservation = gate();
    contextPlan = { status: 503 }; observationPlan = { status: 200, gate: delayedObservation };
    await refresh(); await bounded(delayedObservation.entered);
    await root().getByText('账户工作区存储尚未接入', { exact: true }).waitFor();
    assert.equal(await observation().getByTestId('sb-attachment-row').count(), 6);
    assert.equal(await root().getAttribute('data-context-account'), '');
    assert.equal(await edit().count(), 0);
    delayedObservation.release();
    await observation().getByTestId('sb-attachment-pnl-conflict').waitFor();
    completed.push(step);
    step = 'storage-503-keeps-prior-observation-after-observation-failure';
    observationPlan = { status: 503 };
    await refresh();
    await root().getByText('账户存档读取失败', { exact: true }).waitFor();
    assert.equal(await observation().getByTestId('sb-attachment-row').count(), 6);
    completed.push(step);
    for (const endpoint of ['context', 'observations']) for (const status of [401, 403]) for (const order of ['denial-first', 'denial-last']) {
      step = 'synthetic-' + endpoint + '-' + status + '-' + order + '-precondition';
      contextPlan = { status: 200 }; observationPlan = { status: 200 };
      await refresh(); await strictReady();
      await edit().click();
      await root().getByRole('button', { name: /预览归属变更/ }).waitFor();
      step = 'synthetic-' + endpoint + '-' + status + '-' + order;
      const held = gate();
      const deny = { status, ...(order === 'denial-last' ? { gate: held } : {}) };
      const allow = { status: 200, ...(order === 'denial-first' ? { gate: held } : {}) };
      contextPlan = endpoint === 'context' ? deny : allow;
      observationPlan = endpoint === 'observations' ? deny : allow;
      const allowedResponse = page.waitForResponse(reply => matchesAccount(reply.url(), endpoint === 'context' ? 'observations' : 'context', accounts[1]) && reply.status() === 200);
      void allowedResponse.catch(() => {});
      await refresh(); await bounded(held.entered);
      if (order === 'denial-first') {
        await assertCleared();
        held.release(); await allowedResponse; await settleWidget();
      } else {
        await allowedResponse; await settleWidget();
        if (endpoint === 'observations') {
          assert.equal(await root().getAttribute('data-context-account'), accounts[1]);
          await root().getByRole('button', { name: /预览归属变更/ }).waitFor();
        }
        else await observation().getByTestId('sb-attachment-pnl-conflict').waitFor();
        held.release();
      }
      await assertCleared();
      completed.push(step);
    }
    step = 'synthetic-denial-clears-cached-strict-context';
    const heldContext = gate();
    contextPlan = { status: 200, gate: heldContext }; observationPlan = { status: 200 };
    const go = async (path, mode) => {
      await page.evaluate(value => { history.pushState({}, '', value); dispatchEvent(new PopStateEvent('popstate')); }, path);
      await page.locator(`[data-testid="sb-account-workspace"][data-mode="${mode}"]`).waitFor();
    };
    await go('/assets', 'facts');
    await go('/positions', 'assignment');
    await choose(accounts[1], 6);
    await bounded(heldContext.entered);
    assert.equal(await root().getAttribute('data-context-account'), '', 'old strict cache must not precede a fresh context response');
    assert.equal(await edit().count(), 0);
    heldContext.release(); await strictReady();
    completed.push(step);
    step = 'synthetic-delayed-B-response-cannot-replace-new-B-after-B-A-B';
    const oldObservation = gate();
    contextPlan = { status: 200 };
    observationPlan = { status: 200, gate: oldObservation,
      body: { ...observationControl, observation: null, status: 'insufficient', blockers: ['SYNTHETIC_OLD_RESPONSE'] } };
    await refresh(); await bounded(oldObservation.entered);
    await choose(accounts[0], 9);
    observationPlan = { status: 200 };
    await choose(accounts[1], 6);
    const lateObservation = page.waitForResponse(reply => matchesAccount(reply.url(), 'observations', accounts[1]) && reply.status() === 200);
    oldObservation.release(); await lateObservation; await settleWidget();
    assert.equal(await observation().getByTestId('sb-attachment-row').count(), 6);
    assert.equal(await root().getByText('SYNTHETIC_OLD_RESPONSE', { exact: true }).count(), 0);
    completed.push(step);
    assert.equal(pageErrors.length, 0);
  } catch (error) {
    const label = error instanceof assert.AssertionError ? error.message.split('\n')[0] : error?.name ?? 'Error';
    const diagnostic = await page?.evaluate(() => {
      const root = document.querySelector('[data-testid="sb-account-workspace"]');
      const select = root?.querySelector('input[role="combobox"][aria-label="账户"]');
      const panel = root?.querySelector('[data-testid="sb-attachment-observation"]');
      const edge = panel?.getBoundingClientRect().right;
      const overflowing = edge === undefined ? [] : [...panel.querySelectorAll('*')]
        .filter(node => node.getBoundingClientRect().right > edge + 2)
        .slice(0, 8).map(node => [node.tagName, node.getAttribute('class'), Math.round(node.getBoundingClientRect().width)]);
      return { disabled: select?.disabled, expanded: select?.getAttribute('aria-expanded'),
        panelWidth: panel?.clientWidth, panelScrollWidth: panel?.scrollWidth, overflowing,
        readyContext: Boolean(root?.dataset.contextAccount), observationRows: root?.querySelectorAll('[data-testid="sb-attachment-row"]').length,
        alerts: root?.querySelectorAll('[role="alert"]').length };
    }).catch(() => null);
    process.stderr.write(JSON.stringify(diagnostic) + '\n');
    process.stderr.write(`ATTACHMENT_UI_FAILED ${step} ${label}\n`);
    await page?.screenshot({ path: '/work/results/ui/attachment-failed.png', timeout: 2000 }).catch(() => undefined);
    process.exitCode = 1;
  } finally {
    const pickerEvents = [...pickerInputEvidence, ...await page?.evaluate(() => window.__sbPickerEvents ?? []).catch(() => []) ?? []];
    await context?.close();
    await browser?.close();
    fs.writeFileSync('/work/results/ui/attachment.json', JSON.stringify({ checks: completed, pickerEvidence, pickerEvents, requestEvidence,
      permissionControlsKind: 'synthetic_strict_context_and_cancellation_resistant_transport_no_backend_writes',
      browserClosed: true, pageErrors, step, exitCode: process.exitCode ?? 0 }));
  }
  process.exit(process.exitCode ?? 0);
}
if(archiveOnly){
  const archiveChecks=[];
  let step='browser', diagnostic;
  const pages=[['/assets','facts'],['/positions','assignment'],['/investment-policy','policy'],['/strategy-run/portfolio','run']];
  const accounts=JSON.parse(fs.readFileSync('/repo/normal-assembly-observation-use.json','utf8')).allowedAccountIds;
  const verify=async(account,expected)=>{
    step='choose-account';
    const selector=root().getByRole('combobox',{name:'账户',exact:true});
    await selector.focus();
    await selector.press('ArrowDown');
    step='select-account-option';
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText(account,{exact:true}).click();
    const archive=root().getByTestId('sb-archive-observation');
    step='archive-account-data';
    await archive.getByText(expected,{exact:false}).first().waitFor();
    assert.equal(await root().getByRole('button',{name:'编辑已确认持仓归属',exact:true}).count(),0);
    return archive;
  };
  try{
    browser=await chromium.launch({headless:true,executablePath:'/repo/dependencies/browser/headless_shell',args:[
      '--no-sandbox','--no-proxy-server','--no-zygote','--single-process','--in-process-gpu','--num-raster-threads=1','--disable-audio-output','--disable-dev-shm-usage']});
    context=await browser.newContext({viewport:{width:1440,height:1000}});page=await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror',()=>pageErrors.push('PAGE_RUNTIME_ERROR'));
    for(const [path, mode] of pages){
      step='navigate-'+mode;
      await page.goto(base+path,{waitUntil:'domcontentloaded'});
      step='workspace-'+mode;
      await page.locator(`[data-testid="sb-account-workspace"][data-mode="${mode}"]`).waitFor();
      const archive=await verify(accounts[0],'支付宝');
      step='alipay-count';
      await archive.getByText('存档持仓（8）',{exact:true}).waitFor();
      await verify(accounts[1],'同花顺');
      step='ths-obligations';
      await archive.getByText('义务、费率与政策依据',{exact:true}).click();
      await archive.getByText(/249 条.*240 条/).waitFor();
      archiveChecks.push(mode);
    }
    const performance=new URL('/actual-performance',base);
    step='navigate-performance';
    performance.search=new URLSearchParams({source:'platform',accountId:accounts[1],currency:'CNY',start:'2026-10-23',end:'2026-11-27'});
    await page.goto(performance.href);
    const archive=page.getByTestId('sb-archive-observation');
    await archive.getByText('完整实仓绩效仍需结算外部现金流及起止估值。').waitFor();
    assert.equal(await page.getByTestId('actual-performance-chart').count(),0);
    for(const width of [390,768,1440]){
      await page.setViewportSize({width,height:950});
      assert.ok(await archive.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'archive responsive overflow');
      await archive.screenshot({path:`/work/results/ui/archive-${width}.png`,animations:'disabled'});
    }
    assert.equal(pageErrors.length,0);
    archiveChecks.push('actual-performance','390/768/1440');
  } catch (error) {
    diagnostic=await page?.evaluate(()=>({
      workspace:document.querySelectorAll('[data-testid="sb-account-workspace"]').length,
      archive:document.querySelectorAll('[data-testid="sb-archive-observation"]').length,
      openDialogs:document.querySelectorAll('[role="dialog"]').length,
      accountSelectors:[...document.querySelectorAll('[data-testid="sb-account-workspace"] [aria-label="账户"]')]
        .map(el=>({disabled:el.disabled,hidden:el.getBoundingClientRect().width===0})),
    })).catch(()=>null);
    if(diagnostic)diagnostic.actionReason=['not enabled','intercepts pointer events','not visible','resolved to','strict mode violation']
      .filter(reason=>String(error?.message??'').includes(reason));
    await page?.screenshot({path:'/work/results/ui/archive-failed.png',timeout:2000}).catch(()=>undefined);
    process.stderr.write(`ARCHIVE_UI_FAILED_AFTER_${archiveChecks.length} ${step} ${error?.name??'Error'}\n`);
    process.exitCode=1;
  } finally {
    await context?.close();
    await browser?.close();
    fs.writeFileSync('/work/results/ui/observation.json',JSON.stringify({checks:archiveChecks,pageErrors,step,diagnostic,exitCode:process.exitCode??0}));
  }
  process.exit(process.exitCode??0);
}
const watchPage=()=>{
  page.on('pageerror',error=>pageErrors.push(error.message));
  page.on('response',response=>{if(response.status()>=400)deniedRequests.push({url:response.url(),status:response.status()})});
  page.on('request',request=>{if(request.url().endsWith('/v2/capture/prepare'))captureRequests.push({url:request.url()})});
};
try{
  if(intakeLifecycle){
    const startup=await intakeBrowser.intakeJourneyStep(intakeLifecycle,'SB-UI-startup',async()=>{
      const {observeBrowserProcess}=await import('/repo/scripts/verify-frontend-result-live.mjs');
      const server=await intakeLifecycle.acquire('browser-process',async()=>{
        const owned=await chromium.launchServer({
          headless:true,executablePath:'/repo/dependencies/browser/headless_shell',args:[],timeout:12000,
        });
        intakeProcess=observeBrowserProcess(owned.process(),(stage,data)=>{
          fs.writeFileSync('/work/results/intake-browser-'+stage+'.json',JSON.stringify(data),{flag:'wx'});
          intakeProcessStages.add(stage);
        });
        return intakeBrowser.ownedBrowserServer(owned,{ordered:true});
      });
      browser=await intakeLifecycle.acquire('browser-connection',()=>chromium.connect(server.endpoint,{timeout:8000}));
      context=await intakeLifecycle.acquire('browser-context',()=>browser.newContext({viewport:{width:1440,height:1000}}));
      const rawPage=await intakeLifecycle.acquire('browser-page',()=>context.newPage());
      page=intakeBrowser.guardIntakePage(rawPage,intakeLifecycle);
      page.setDefaultTimeout(8000);
      page.setDefaultNavigationTimeout(18000);
      watchPage();
      await page.goto(base+'/assets');
      await root().waitFor({timeout:20000});
      await chooseAccount(false);
    });
    results.push(startup);
  }else{
    browser=await chromium.launch({headless:true,executablePath:'/repo/dependencies/browser/headless_shell',args:[
      '--no-sandbox','--no-proxy-server','--no-zygote','--single-process','--in-process-gpu','--num-raster-threads=1','--disable-audio-output','--disable-dev-shm-usage']});
    context=await browser.newContext({viewport:{width:1440,height:1000}});page=await context.newPage();
    watchPage();
  }
  if(intakeOnly)await check('SB-UI-CSV original App template, scoped facts, cancellation and confirmation',verifyCsvIntake);
  await check('SB-UI-COLD cold capability and account reads show preparation within 3 seconds; unavailable never becomes a false-ready account',async()=>{
    const capabilitiesPattern='**/api/v1/platform-workflow/v2/capabilities';
    let releaseCapabilities;
    const capabilitiesGate=new Promise(resolve=>{releaseCapabilities=resolve});
    await page.route(capabilitiesPattern,async route=>{await capabilitiesGate;await route.continue().catch(()=>{})});
    const started=performance.now();let capabilityPreparationMs;
    try{
      await page.goto(base+'/positions',{waitUntil:'domcontentloaded'});
      await page.getByRole('status').filter({hasText:'正在确认账户工作区…'}).waitFor({timeout:Math.max(1,3000-(performance.now()-started))});
      capabilityPreparationMs=performance.now()-started;
      assert.ok(capabilityPreparationMs<=3000,`capability preparation ${capabilityPreparationMs}ms`);
      assert.equal(await root().count(),0);
    }finally{releaseCapabilities();await page.unroute(capabilitiesPattern)}
    await root().waitFor();
    const accountPattern='**/api/v1/platform-workflow/v2/context?accountId=account-b';
    let releaseAccount,accountArrived;
    const accountGate=new Promise(resolve=>{releaseAccount=resolve}),arrived=new Promise(resolve=>{accountArrived=resolve});
    await page.route(accountPattern,async route=>{accountArrived();await accountGate;await route.continue().catch(()=>{})});
    let accountPreparationMs;
    try{
      await root().getByRole('combobox',{name:'账户',exact:true}).click();
      const accountStarted=performance.now();
      await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('account-b',{exact:true}).click();
      await root().getByRole('status').filter({hasText:'正在读取 account-b 的账户资料…'}).waitFor({timeout:Math.max(1,3000-(performance.now()-accountStarted))});
      accountPreparationMs=performance.now()-accountStarted;await arrived;
      assert.ok(accountPreparationMs<=3000,`account preparation ${accountPreparationMs}ms`);
      assert.equal(await root().getAttribute('data-context-account'),'');
      assert.equal(await root().getByRole('button',{name:'编辑已确认持仓归属',exact:true}).count(),0);
      await root().screenshot({path:'/work/results/ui/00-cold-account-preparation.png',animations:'disabled'});screenshots.push('00-cold-account-preparation.png');
    }finally{releaseAccount();await page.unroute(accountPattern)}
    await page.locator('[data-testid="sb-account-workspace"][data-context-account="account-b"]').waitFor();
    await root().getByText(/^510300/).first().waitFor();
    const original=await(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-b')).json();
    await page.route(capabilitiesPattern,route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({code:'TEST_CAPABILITIES_UNAVAILABLE'})}));
    try{
      await page.reload({waitUntil:'domcontentloaded'});
      await page.getByTestId('sb-unavailable').getByText('该账户闭环尚未接通',{exact:true}).waitFor();
      assert.equal(await root().count(),0);
      const after=await(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-b')).json();
      assert.deepEqual(after.context,original.context);
      await page.getByTestId('sb-unavailable').screenshot({path:'/work/results/ui/00-cold-unavailable.png',animations:'disabled'});screenshots.push('00-cold-unavailable.png');
    }finally{await page.unroute(capabilitiesPattern)}
    await page.reload({waitUntil:'domcontentloaded'});await root().waitFor();await chooseAccount();
    const restored=await(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-b')).json();
    assert.deepEqual(restored.context,original.context);assert.equal(pageErrors.length,0,JSON.stringify(pageErrors));
    fs.writeFileSync('/work/results/cold-ui.json',JSON.stringify({inputKind:'synthetic_engineering_controls_only',
      capabilitiesPreparationMs:capabilityPreparationMs,accountPreparationMs,maximumPreparationMs:3000,
      pendingAccountControlsAbsent:true,explicitUnavailable:true,readOnlyRestoration:true,
      normalDeployment:'NOT_PERFORMED',realAccounts:'BLOCKED_EXTERNAL'},null,2));
  });
  await check('SB-UI-01 original position page, granted account, batch preview and cancel',async()=>{
    await page.goto(base+'/positions');await root().waitFor({timeout:20000});await chooseAccount();
    await root().getByRole('button',{name:'编辑已确认持仓归属'}).click();
    await root().getByRole('combobox',{name:'候选-holding-1'}).click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('红利低波',{exact:true}).click();await page.keyboard.press('Escape');
    await root().getByRole('textbox',{name:'原因-holding-1'}).fill('合成工程控制：保留亏损持仓，等待研究资格');
    await root().getByRole('button',{name:'预览归属变更'}).click();
    await page.getByRole('dialog').waitFor();
    await page.getByRole('dialog').getByRole('button',{name:'取消，不生效'}).click();
    const read=await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-b');
    assert.equal((await read.json()).context.candidateVersion??0,0);
    await root().screenshot({path:'/work/results/ui/01-candidate-preview-cancel.png'});screenshots.push('01-candidate-preview-cancel.png');
  });
  await check('SB-UI-02 one batch confirm updates candidate only, raw account quantity and cost conserved',async()=>{
    await root().getByRole('button',{name:'预览归属变更'}).click();
    await page.getByRole('dialog').getByRole('button',{name:'确认本批变更'}).click();
    await root().getByRole('button',{name:'编辑已确认持仓归属'}).waitFor();
    const response=await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-b');const value=await response.json();
    assert.equal(value.context.candidateVersion,1);assert.equal(value.context.snapshot.holdings[0].quantity,'10');
    assert.deepEqual(value.context.candidates['holding-1'].researchCandidates,['dividend_low_vol']);
    await root().getByRole('button',{name:'编辑已确认持仓归属'}).click();
    await root().getByRole('textbox',{name:'原因-holding-1'}).fill('合成工程控制：再次编辑已确认归属');
    await root().getByRole('button',{name:'预览归属变更'}).click();
    await page.getByRole('dialog').getByRole('button',{name:'确认本批变更'}).click();
    await root().getByRole('button',{name:'编辑已确认持仓归属'}).waitFor();
    const repeated=await(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-b')).json();
    assert.equal(repeated.context.candidateVersion,2);assert.equal(repeated.context.snapshot.holdings[0].quantity,'10');
    await root().screenshot({path:'/work/results/ui/02-candidate-confirmed.png'});screenshots.push('02-candidate-confirmed.png');
  });
  await check('SB-UI-03 responsive original page 390/768/1440 and keyboard entry',async()=>{
    for(const width of [390,768,1440]){
      await page.setViewportSize({width,height:1000});
      await page.waitForFunction(()=>{const element=document.querySelector('[data-testid="sb-account-workspace"]');const r=element?.getBoundingClientRect();return r&&r.width>250&&r.right<=innerWidth+1},{},{timeout:5000});
      const bounds=await root().boundingBox();assert.ok(bounds&&bounds.width>250&&bounds.x+bounds.width<=width+1,JSON.stringify({width,bounds}));
      const file=`03-positions-${width}.png`;await root().screenshot({path:'/work/results/ui/'+file});screenshots.push(file);
    }
    await root().getByRole('combobox',{name:'账户',exact:true}).focus();assert.equal(await root().getByRole('combobox',{name:'账户',exact:true}).evaluate(el=>document.activeElement===el),true);
  });
  await check('SB-UI-04 scoped page does not load legacy default ledger or C4 before explicit entry',async()=>{
    const oldPaths=['/positions/by-tag','/positions/targets','/positions/allocation-plan','/investment-policy/current','/investment-workflow/c4-forward-shadow',
      '/investment-workflow/strategy-assignments','/investment-workflow/asset-strategies'];
    assert.deepEqual(deniedRequests.filter(row=>oldPaths.some(path=>row.url.includes(path))),[]);
    assert.equal(pageErrors.length,0,JSON.stringify(pageErrors));
    await root().getByText('策略归属区间绩效',{exact:true}).click();
    const performance=page.getByTestId('sb-performance');await performance.getByText('synthetic-ui-ledger-account-b',{exact:true}).first().waitFor();
    const value=await(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-b')).json();
    assert.equal(value.transition.holdings[0].postHandoffPnl,'0');assert.equal(value.performance.intervals[0].status,'available');
    await performance.getByRole('columnheader',{name:'区间贡献',exact:true}).waitFor();
    await performance.screenshot({path:'/work/results/ui/02-interval-performance.png',animations:'disabled'});screenshots.push('02-interval-performance.png');
  });
  await check('SB-UI-04B original asset page imports valuation and performance source through the same scoped preview',async()=>{
    await navigate('/assets','facts');
    const read=async()=>(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-b')).json();
    const before=await read(),source={name:'synthetic-valuation.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(before.context.valuation))};
    await root().getByText('估值与绩效来源',{exact:true}).click();
    await root().locator('input[type="file"]').last().setInputFiles(source);
    await page.getByRole('dialog').waitFor();
    await page.getByRole('dialog').screenshot({path:'/work/results/ui/03-valuation-ledger-preview.png'});screenshots.push('03-valuation-ledger-preview.png');
    await page.getByRole('dialog').getByRole('button',{name:'取消，不生效'}).click();
    assert.deepEqual((await read()).context,before.context);
    await root().getByRole('button',{name:'预览估值与绩效',exact:true}).click();
    await page.getByRole('dialog').getByRole('button',{name:'确认本批变更'}).click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    const after=await read();assert.deepEqual(after.context,before.context);assert.equal(after.performance.intervals[0].pnlCny,'0');
    await navigate('/positions','assignment');
  });
  await check('SB-UI-04A original position page corrects formal shares with readable immutable intervals',async()=>{
    await navigate('/positions','assignment');
    const read=async()=>(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-b')).json();
    const before=await read();
    await root().getByText('正式策略份额（候选标签不会自动接管）',{exact:true}).click();
    const quantity=root().getByRole('textbox',{name:'正式份额-0',exact:true});
    await quantity.fill('5');
    await root().getByRole('textbox',{name:'正式归属更正原因',exact:true}).fill('synthetic UI reduction');
    await root().getByRole('button',{name:'预览正式份额',exact:true}).click();
    await page.getByRole('dialog').getByRole('button',{name:'确认本批变更'}).click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled);
    const reduced=await read();
    assert.equal(reduced.context.managedSlices[0].allocatedQuantity,'5');
    assert.deepEqual(reduced.context.snapshot,before.context.snapshot);
    assert.deepEqual(reduced.context.candidates,before.context.candidates);
    assert.equal(reduced.assignmentHistory.length,1);assert.equal(reduced.assignmentHistory[0].allocatedQuantity,'10');
    await root().getByText(/^归属变更历史（1条已载入）$/).click();
    await page.getByTestId('sb-assignment-history').getByRole('cell',{name:'10',exact:true}).waitFor();
    await root().screenshot({path:'/work/results/ui/03-assignment-history.png'});screenshots.push('03-assignment-history.png');
    // Restore the exact original assignment identity; do not manufacture new qualification evidence.
    await quantity.fill('10');await root().getByRole('textbox',{name:'正式归属更正原因',exact:true}).fill(before.context.assignment.reason);
    await root().getByRole('button',{name:'预览正式份额',exact:true}).click();
    await page.getByRole('dialog').getByRole('button',{name:'确认本批变更'}).click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    const restored=await read();
    assert.deepEqual(restored.context.assignment,before.context.assignment);
    assert.equal(restored.assignmentHistory.length,2);
    await root().getByText('策略上限与存量占用',{exact:true}).click();
    const budgetTable=root().locator('.ant-table-wrapper').filter({hasText:'全部账户已知占用'});
    await budgetTable.getByRole('columnheader',{name:'全局新增空间',exact:true}).waitFor();
    const budget=restored.transition.budgets.find(row=>row.strategyKey==='industry_etf_rotation_cn');
    assert.equal(budget.globalHeadroomCny,'19940');
    await budgetTable.getByRole('row').filter({hasText:'A股ETF轮动'}).getByRole('cell',{name:'19940',exact:true}).waitFor();
  });
  await check('SB-UI-05 original facts/policy/run pages retain the selected authorised account',async()=>{
    for(const [path,mode]of[['/assets','facts'],['/investment-policy','policy'],['/strategy-run/portfolio','run']]){
      await navigate(path,mode);const file=`04-${mode}.png`;await root().screenshot({path:'/work/results/ui/'+file});screenshots.push(file);
    }
  });
  await check('SB-UI-05B policy confirmation shows both original and edited four-bucket weights and cancel preserves policy',async()=>{
    const read=async()=>(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-a')).json(),before=await read();
    await page.goto(base+'/investment-policy?accountId=account-a');
    await page.locator('[data-testid="sb-account-workspace"][data-context-account="account-a"]').waitFor();
    await root().getByRole('combobox',{name:'策略仓',exact:true}).click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({hasText:'永久组合'}).click();
    await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled);
    await root().getByRole('spinbutton',{name:'现金 %',exact:true}).first().fill('10');
    await root().getByRole('spinbutton',{name:'权益 %',exact:true}).first().fill('40');
    await root().getByTestId('two-strategy-preview-policy').click();const dialog=page.getByRole('dialog');
    await dialog.getByText('25 / 25 / 25 / 25 → 10 / 25 / 25 / 40',{exact:true}).waitFor();
    await dialog.getByText('25 / 25 / 25 / 25 → 25 / 25 / 25 / 25',{exact:true}).waitFor();
    await dialog.getByRole('button',{name:'取消，不生效'}).click();assert.deepEqual((await read()).context,before.context);
    await page.goto(base+'/strategy-run/portfolio?accountId=account-b');
    await page.locator('[data-testid="sb-account-workspace"][data-context-account="account-b"]').waitFor();
    await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled);
  });
  await check('SB-UI-06 real candidate run progress, advice, history and confirmed plan reservation',async()=>{
    await root().getByRole('combobox',{name:'策略仓',exact:true}).click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({hasText:'A股ETF轮动'}).click();
    const button=root().getByRole('button',{name:'运行A股ETF轮动建议'});await button.waitFor();await button.click();
    await root().locator('.sb-result').getByRole('cell',{name:'asset-1',exact:true}).waitFor({timeout:10000});
    await root().getByRole('button',{name:'打开运行记录'}).first().click();
    await root().getByRole('button',{name:'接受计划',exact:true}).click();
    const dialog=page.getByRole('dialog');await dialog.waitFor();
    await dialog.locator('.ant-modal-confirm-btns .ant-btn-primary').click();await dialog.waitFor({state:'hidden'});
    const response=await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-b');const value=await response.json();
    assert.equal(value.sharedCash.usableAmount,'40');assert.equal(value.context.snapshot.holdings[0].quantity,'10');
    assert.equal(value.transition.budgets.find(row=>row.strategyKey==='industry_etf_rotation_cn').globalKnownOccupiedCny,'120');
    await root().screenshot({path:'/work/results/ui/05-advice-and-history.png'});screenshots.push('05-advice-and-history.png');
  });
  await check('SB-UI-07 100 complete cached client-route navigations, p95 <= 1000ms',async()=>{
    const cases=[['/assets','facts'],['/positions','assignment'],['/investment-policy','policy'],['/strategy-run/portfolio','run']];
    for(const c of cases)await navigate(...c);
    const times=[];
    for(let i=0;i<100;i++){const start=performance.now();await navigate(...cases[i%cases.length]);times.push(performance.now()-start)}
    const sorted=[...times].sort((a,b)=>a-b),p95=sorted[Math.ceil(sorted.length*.95)-1];
    fs.writeFileSync('/work/results/ui-navigation.json',JSON.stringify({kind:'browser_history_client_navigation_in_original_app',count:100,p95Ms:p95,times,
      freshness:'30s memory cache; actual API CAS rechecks mutations',inputKind:'synthetic_control'},null,2));
    assert.ok(p95<=1000,`p95=${p95}`);assert.equal(pageErrors.length,0,JSON.stringify(pageErrors));
  });
  await check('SB-UI-08 switching account never exposes old cached financial controls under a new account',async()=>{
    await navigate('/positions','assignment');
    const pattern='**/api/v1/platform-workflow/v2/context?accountId=account-a';
    let release,captured;
    const gate=new Promise(resolve=>{release=resolve}),arrived=new Promise(resolve=>{captured=resolve});
    await page.route(pattern,async route=>{captured();await gate;await route.continue()});
    try{
      await root().getByRole('combobox',{name:'账户',exact:true}).press('ArrowDown');
      await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({hasText:/^account-a$/}).click();
      await arrived;
      assert.equal(await root().getAttribute('data-context-account'),'');
      assert.equal(await root().getByRole('button',{name:'编辑已确认持仓归属'}).count(),0);
      release();await page.locator('[data-testid="sb-account-workspace"][data-context-account="account-a"]').waitFor();
    }finally{release();await page.unroute(pattern)}
    await root().getByRole('combobox',{name:'账户',exact:true}).press('ArrowDown');
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({hasText:/^account-b$/}).click();
    await page.locator('[data-testid="sb-account-workspace"][data-context-account="account-b"]').waitFor();
  });
  await check('SB-UI-09 delayed history detail cannot reappear after A-B-A scope changes',async()=>{
    await navigate('/strategy-run/portfolio','run');
    const selectEtf=async()=>{
      await root().getByRole('combobox',{name:'策略仓',exact:true}).press('ArrowDown');
      await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({hasText:'A股ETF轮动'}).click();
      await root().getByRole('button',{name:'打开运行记录'}).first().waitFor();
      await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled);
    };
    await selectEtf();
    const pattern='**/api/v1/platform-workflow/v2/history/*?accountId=account-b&instanceId=*';
    let release,captured;
    const gate=new Promise(resolve=>{release=resolve}),arrived=new Promise(resolve=>{captured=resolve});
    await page.route(pattern,async route=>{captured();await gate;await route.continue().catch(()=>{})});
    try{
      await root().getByRole('button',{name:'打开运行记录'}).first().click();await arrived;
      for(const account of ['account-a','account-b']){
        await root().getByRole('combobox',{name:'账户',exact:true}).press('ArrowDown');
        await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText(account,{exact:true}).click();
        await page.locator(`[data-testid="sb-account-workspace"][data-context-account="${account}"]`).waitFor();
        await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled);
      }
      await selectEtf();release();
      await page.waitForTimeout(100);
      assert.equal(await root().locator('.sb-result').count(),0);
    }finally{release();await page.unroute(pattern)}
    await root().getByRole('button',{name:'打开运行记录'}).first().click();
    await root().locator('.sb-result .sb-plan-id').waitFor();
    assert.equal(pageErrors.length,0,JSON.stringify(pageErrors));
    await root().screenshot({path:'/work/results/ui/06-history-scope.png'});screenshots.push('06-history-scope.png');
  });
  await check('SB-UI-09B the last history selection wins when two same-scope details return in reverse order',async()=>{
    await root().getByRole('button',{name:'运行A股ETF轮动建议'}).click();
    await page.waitForFunction(()=>document.querySelector('.sb-result')?.textContent?.includes('blocked_external'));
    await page.waitForFunction(()=>[...document.querySelectorAll('[data-testid="sb-account-workspace"] button')].filter(button=>button.textContent.includes('打开运行记录')).length>=2);
    const pattern='**/api/v1/platform-workflow/v2/history/*?accountId=account-b&instanceId=*';
    let release,firstArrived,firstDelivered,secondDelivered,firstId;
    const gate=new Promise(resolve=>{release=resolve}),arrived=new Promise(resolve=>{firstArrived=resolve});
    const slowDone=new Promise(resolve=>{firstDelivered=resolve}),fastDone=new Promise(resolve=>{secondDelivered=resolve});
    await page.route(pattern,async route=>{
      const response=await route.fetch(),value=await response.json();
      if(!firstId){firstId=value.run.id;firstArrived();await gate;await route.fulfill({response});firstDelivered()}
      else{await route.fulfill({response});secondDelivered(value.run.id)}
    });
    try{
      await root().getByRole('button',{name:'打开运行记录'}).nth(0).click();await arrived;
      await root().getByRole('button',{name:'打开运行记录'}).nth(1).click();
      const expected=await fastDone;assert.notEqual(expected,firstId);
      await root().getByText('计划标识：'+expected,{exact:true}).waitFor();
      release();await slowDone;
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.equal(await root().locator('.sb-plan-id').textContent(),'计划标识：'+expected);
      await root().screenshot({path:'/work/results/ui/06-history-latest-selection.png'});screenshots.push('06-history-latest-selection.png');
    }finally{release();await page.unroute(pattern)}
  });
  await check('SB-UI-10 legacy account APIs are loaded only after explicit entry and stop on return',async()=>{
    await navigate('/positions','assignment');
    const legacyPaths=['/positions/by-tag','/positions/targets','/positions/allocation-plan','/investment-workflow/c4-forward-shadow',
      '/investment-workflow/strategy-assignments'];
    const count=()=>deniedRequests.filter(row=>legacyPaths.some(path=>row.url.includes(path))).length;
    assert.equal(count(),0);
    await root().getByRole('button',{name:'打开旧账户视图',exact:true}).click();
    await page.getByTestId('sb-legacy-view').waitFor();
    await page.waitForFunction(()=>document.querySelector('[data-testid="c4-shadow-card-wrapper"]')!==null);
    await page.waitForTimeout(150);assert.ok(count()>0);
    await page.getByRole('button',{name:'返回账户工作区',exact:true}).click();
    await chooseAccount();await page.waitForTimeout(150);
    const initial=count();await page.waitForTimeout(150);assert.equal(count(),initial);
    assert.equal(await page.getByTestId('c4-shadow-card-wrapper').count(),0);
    assert.equal(await root().getByRole('button',{name:'编辑已确认持仓归属',exact:true}).count(),1);
    fs.writeFileSync('/work/results/legacy-entry-control.json',JSON.stringify({explicitLegacyEntryOnly:true,defaultLedgerRequestsBeforeEntry:0,
      stoppedAfterReturn:true,legacyUnavailableRequestsAfterExplicitEntry:initial,inputKind:'synthetic_control'},null,2));
  });
  await check('SB-UI-10B per-leg snapshot coverage is reachable and uses the existing scoped preview without changing confirmed facts',async()=>{
    await navigate('/assets','facts');
    const read=async()=>(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-b')).json();
    const before=await read(),leg=before.pendingCoverageLegs[0];assert.ok(leg);
    await root().getByText(/^委托 \/ 成交覆盖（/).click();
    const form=page.getByTestId('two-strategy-facts-form');
    await form.getByRole('textbox',{name:'快照时点（含时区）',exact:true}).fill('2026-11-22T11:00:30.000Z');
    await form.getByTestId('two-strategy-add-reconciliationRows').click();
    for(const [name,value]of Object.entries({'预留 ID':leg.reservationId,'计划腿 ID':leg.legId,'策略仓 ID':leg.instanceId,'外部委托 ID':'synthetic-not-submitted',
      '覆盖事实 ID':'synthetic-ui-uncovered','覆盖本金':'0','覆盖费用':'0','覆盖数量':'0','事实时点（含时区）':'2026-11-22T11:00:30.000Z','覆盖来源':'synthetic-control-only'})){
      await form.getByRole('textbox',{name,exact:true}).fill(value);
    }
    await form.getByRole('combobox',{name:'覆盖类型',exact:true}).click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('未反映在快照',{exact:true}).click();
    const sent=page.waitForRequest(request=>request.url().endsWith('/v2/actions')&&request.postDataJSON()?.action==='previewFacts');
    await form.getByTestId('two-strategy-preview-facts').click();
    const payload=(await sent).postDataJSON().payload;
    assert.equal(payload.reconciliation.rows[0].legId,leg.legId);assert.equal(payload.reconciliation.rows[0].coverageKind,'uncovered');
    const coverageSummary=page.getByRole('dialog').getByTestId('facts-reconciliation-summary');
    assert.ok((await coverageSummary.innerText()).includes(leg.reservationId));assert.ok((await coverageSummary.innerText()).includes(leg.legId));
    assert.ok((await coverageSummary.innerText()).includes('未反映在快照'));assert.ok((await coverageSummary.innerText()).includes('synthetic-control-only'));
    await page.getByRole('dialog').getByRole('button',{name:'取消，不生效'}).click();
    assert.deepEqual((await read()).context,before.context);
    await root().screenshot({path:'/work/results/ui/07-coverage-preview-cancel.png',animations:'disabled'});screenshots.push('07-coverage-preview-cancel.png');
  });
  await check('SB-UI-12 unified plan names its sources, separates core from swing and reserves nothing when it is cancelled',async()=>{
    await root().getByRole('combobox',{name:'账户',exact:true}).press('ArrowDown');
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('account-c',{exact:true}).click();
    await page.locator('[data-testid="sb-account-workspace"][data-context-account="account-c"]').waitFor();
    await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled);
    await page.evaluate(path=>{window.history.pushState({},'',path);window.dispatchEvent(new PopStateEvent('popstate'))},'/strategy-run/portfolio');
    await page.locator('[data-testid="sb-account-workspace"][data-mode="run"][data-account="account-c"]').waitFor();
    await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled);
    await root().getByRole('combobox',{name:'策略仓',exact:true}).click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({hasText:'永久组合'}).first().click();
    await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled);
    const read=async()=>(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-c')).json();
    await root().getByRole('button',{name:'运行永久组合建议'}).click();
    await root().locator('.sb-result').getByRole('cell',{name:'asset-1',exact:true}).waitFor({timeout:20000});
    const published=await read();
    assert.ok(published.coordinationInputs.runs.length>=1,'the context publishes a named core run');
    assert.ok(published.coordinationInputs.legacyPlans.length>=1,'the context publishes the registered legacy source');
    const invalidatedActions=[],trackInvalidation=request=>{if(request.url().endsWith('/v2/actions')&&['decidePlan','cancelRun'].includes(request.postDataJSON()?.action))invalidatedActions.push(request.postDataJSON())};
    const unavailableContext='**/api/v1/platform-workflow/v2/context?**';
    page.on('request',trackInvalidation);
    await root().getByRole('button',{name:'接受计划',exact:true}).click();await page.getByRole('dialog').waitFor();
    await page.route(unavailableContext,route=>route.fulfill({status:503,json:{code:'PLATFORM_STORAGE_NOT_READY'}}));
    try{
      // Fault injection uses the real refresh handler while a modal is open, not a forged action.
      await root().getByRole('button',{name:'刷新账户',exact:true}).evaluate(button=>button.click());
      await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"]')?.dataset.contextAccount);
      await page.getByRole('dialog').waitFor({state:'hidden'});
      assert.equal(invalidatedActions.length,0,'an invalidated static confirmation cannot send its old decision');
    }finally{page.off('request',trackInvalidation);await page.unroute(unavailableContext)}
    await root().getByRole('button',{name:'刷新账户',exact:true}).click();
    await page.locator('[data-testid="sb-account-workspace"][data-context-account="account-c"]').waitFor();
    await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled);
    await root().getByRole('button',{name:'打开运行记录',exact:true}).first().click();
    await root().locator('.sb-result').getByRole('cell',{name:'asset-1',exact:true}).waitFor();
    await root().getByRole('button',{name:'纳入当前运行结果'}).click();
    await root().getByRole('combobox',{name:'统一计划旧波动来源'}).click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({hasText:'synthetic-legacy-plan-1'}).click();
    await page.keyboard.press('Escape');
    await root().getByRole('textbox',{name:'统一计划原因'}).fill('synthetic UI control: one unified plan from a named core run and a registered legacy source');
    await root().getByRole('button',{name:'预览统一清单'}).click();
    const plan=root().getByTestId('sb-plan-result');
    await plan.waitFor({timeout:20000});
    await root().getByTestId('sb-plan-status').filter({hasText:'可确认'}).waitFor();
    assert.equal(await plan.locator('.ant-table-tbody tr').filter({hasText:'核心'}).count(),1,'one core leg in the unified list');
    assert.equal(await plan.locator('.ant-table-tbody tr').filter({hasText:'波动'}).count(),1,'one swing leg in the unified list');
    const coreRow=plan.locator('.ant-table-tbody tr').filter({hasText:'核心'});
    await coreRow.getByRole('cell',{name:'asset-1',exact:true}).waitFor({timeout:10000});
    await coreRow.getByRole('cell',{name:'buy',exact:true}).waitFor({timeout:10000});
    await coreRow.getByRole('cell',{name:'10',exact:true}).waitFor({timeout:10000});
    await coreRow.getByRole('cell',{name:'6',exact:true}).waitFor({timeout:10000});
    await coreRow.getByRole('cell',{name:'60',exact:true}).waitFor({timeout:10000});
    const swingRow=plan.locator('.ant-table-tbody tr').filter({hasText:'波动'});
    await swingRow.getByRole('cell',{name:'sell',exact:true}).waitFor({timeout:10000});
    await swingRow.getByRole('cell',{name:'2',exact:true}).waitFor({timeout:10000});
    await swingRow.getByRole('cell',{name:'12',exact:true}).waitFor({timeout:10000});
    assert.equal(await root().getByRole('button',{name:'接受统一计划'}).isEnabled(),true,'a ready plan can be accepted');
    const workflow=page.getByTestId('global-workflow-map');
    const flowHeader=workflow.locator('.ant-collapse-header').first();
    if(await flowHeader.getAttribute('aria-expanded')==='true')await flowHeader.click();
    await page.waitForFunction(()=>{const content=document.querySelector('[data-testid="global-workflow-map"] .ant-collapse-content');
      return !content||getComputedStyle(content).display==='none'});
    for(const width of [390,768,1440]){
      await page.setViewportSize({width,height:1000});
      await page.waitForFunction(()=>!document.getAnimations().some(animation=>animation.playState==='running'&&animation.effect?.getComputedTiming().iterations!==Infinity));
      const bounds=await root().getByTestId('sb-unified-plan').boundingBox();
      assert.ok(bounds&&bounds.width>250&&bounds.x+bounds.width<=width+1,JSON.stringify({width,bounds}));
      const file=`10-unified-plan-${width}.png`;
      await root().getByTestId('sb-unified-plan').screenshot({path:'/work/results/ui/'+file,animations:'disabled'});screenshots.push(file);
    }
    await page.setViewportSize({width:1440,height:1000});
    await root().getByRole('button',{name:'取消统一计划草稿'}).click();
    await root().getByTestId('sb-plan-result').waitFor({state:'hidden'});
    const after=await read();
    assert.equal((after.coordinatedPlans??[]).length,0,'a cancelled preview writes no parent plan');
    assert.equal(after.sharedCash.reservedAmount,'0','a cancelled preview reserves no capital');
    assert.equal(after.sharedCash.usableAmount,'100','a cancelled preview leaves the shared cash untouched');
    await root().getByTestId('sb-unified-plan').screenshot({path:'/work/results/ui/10-unified-plan-preview.png',animations:'disabled'});screenshots.push('10-unified-plan-preview.png');
  });
  await check('SB-UI-13 one modified confirmation writes one parent plan and its child reservations, and the backfill carries the child identity',async()=>{
    const read=async()=>(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-c')).json();
    await root().getByRole('button',{name:'预览统一清单'}).click();
    await root().getByTestId('sb-plan-result').waitFor({timeout:20000});
    await root().getByRole('button',{name:'修改统一计划'}).click();
    const dialog=page.getByRole('dialog');
    await dialog.waitFor();
    const swing=dialog.locator('.sb-plan-leg').filter({hasText:'波动'});
    await swing.getByRole('textbox',{name:/修改统一计划-.*-quantity/}).fill('1');
    assert.equal(await swing.getByRole('textbox',{name:/修改统一计划-.*-amount/}).inputValue(),'6','the amount follows the edited quantity');
    await dialog.getByRole('button',{name:'确认修改并复核'}).click();
    await dialog.waitFor({state:'hidden'});
    await root().getByText(/^统一计划历史（/).click();
    await root().getByTestId('sb-plan-history').getByText('修改后接受',{exact:true}).waitFor({timeout:20000});
    const after=await read();
    assert.equal(after.coordinatedPlans.length,1,'exactly one parent plan');
    const parent=after.coordinatedPlans[0];
    assert.equal(parent.decision,'modified');
    assert.equal(parent.reservations.length,2,'one child reservation per leg');
    const core=parent.reservations.find(row=>row.legs[0]?.id==='leg-1');
    assert.ok(core,'the core child reservation exists');
    assert.notEqual(core.id,parent.request.runRefs[0].runId,'a child reservation id is never the run id');
    assert.equal(core.instanceId,parent.request.runRefs[0].instanceId,'the child belongs to the instance of its source');
    assert.ok(!after.coordinationInputs.runs.some(row=>row.runId===parent.request.runRefs[0].runId),'an accepted run is not offered as a source again');
    assert.equal(await root().getByRole('button',{name:'撤回未提交计划'}).count(),0,'the old withdrawal of a unified run is gone');
    await root().getByRole('button',{name:`回填外部事实-${core.id}`}).click();
    const form=page.getByTestId('two-strategy-execution-form');
    await form.waitFor({timeout:10000});
    assert.equal(await form.getByRole('textbox',{name:'关联内部预留 ID',exact:true}).inputValue(),core.id,'the backfill carries the child reservation id');
    assert.equal(await form.getByRole('textbox',{name:'关联建议腿 ID',exact:true}).inputValue(),'leg-1','the backfill carries the original leg id');
    await root().getByTestId('sb-plan-history').screenshot({path:'/work/results/ui/11-unified-plan-accepted.png',animations:'disabled'});screenshots.push('11-unified-plan-accepted.png');
  });
  await check('SB-UI-13A synthetic multi-leg display A-B-A remounts the form and mutation 503 clears strict state',async()=>{
    const contextPattern='**/api/v1/platform-workflow/v2/context?**',actionPattern='**/api/v1/platform-workflow/v2/actions';
    const original=await(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-c')).json();
    const originalChild=original.coordinatedPlans[0].reservations[0],legA=originalChild.legs[0];
    const legB={...legA,id:'synthetic-ui-leg-b',instrumentId:'synthetic-ui-instrument-b'};
    const overlay=async route=>{const response=await route.fetch(),value=await response.json();
      if(value.accountId==='account-c')for(const parent of value.coordinatedPlans??[])for(const child of parent.reservations)
        if(child.id===originalChild.id)child.legs=[legA,legB];
      await route.fulfill({response,json:value})};
    await page.route(contextPattern,overlay);
    try{
      await root().getByRole('button',{name:'刷新账户',exact:true}).click();
      const select=root().getByRole('combobox',{name:`选择回填腿-${originalChild.id}`,exact:true});await select.waitFor();
      const choose=async leg=>{const selector=select.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ant-select ")][1]').locator('.ant-select-selector');
        await selector.evaluate(el=>el.scrollIntoView({block:'center'}));await selector.click();
        await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({hasText:leg.instrumentId}).click();
        await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled);
        const form=page.getByTestId('two-strategy-execution-form');await form.waitFor();
        assert.equal(await form.getByRole('textbox',{name:'关联建议腿 ID',exact:true}).inputValue(),leg.id);
        assert.equal(await form.getByRole('textbox',{name:'标的 ID',exact:true}).inputValue(),leg.instrumentId);return form};
      const first=await choose(legA);await first.getByRole('textbox',{name:'外部唯一事实 ID',exact:true}).fill('synthetic-a-draft');
      const second=await choose(legB);assert.notEqual(await second.getByRole('textbox',{name:'外部唯一事实 ID',exact:true}).inputValue(),'synthetic-a-draft');
      const again=await choose(legA);assert.equal(await again.getByRole('textbox',{name:'外部唯一事实 ID',exact:true}).inputValue(),'synthetic-a-draft');
      await again.getByRole('combobox',{name:'事件类型',exact:true}).click();await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('已撤单',{exact:true}).click();
      for(const [name,value]of [['发生时点（含时区）','2026-11-22T11:00:30.000Z'],['真实外部证据引用','synthetic-ui-multileg'],['关联成交 ID','synthetic-ui-multileg']])
        await again.getByRole('textbox',{name,exact:true}).fill(value);
      await again.getByRole('combobox',{name:'快照是否已含此成交',exact:true}).click();await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('不适用（不是成交事件）',{exact:true}).click();
      await again.getByRole('combobox',{name:'持仓处理方式',exact:true}).click();await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('由服务端按事件类型核验入账',{exact:true}).click();
      let submitted;await page.route(actionPattern,route=>{submitted=route.request().postDataJSON();return route.fulfill({status:503,json:{code:'PLATFORM_STORAGE_NOT_READY'}})});
      await again.getByTestId('two-strategy-preview-execution').click();
      await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"]')?.dataset.contextAccount);
      assert.equal(submitted.payload.legId,legA.id);assert.equal(submitted.payload.instrumentId,legA.instrumentId);
      assert.equal(await page.getByTestId('two-strategy-execution-form').count(),0,'mutation 503 removes strict forms and drafts');
      assert.deepEqual((await(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-c')).json()).context,original.context);
    }finally{await page.unroute(contextPattern,overlay);await page.unroute(actionPattern);
      const errorDialog=page.getByRole('dialog').filter({hasText:'外部事实输入未完成'});
      if(await errorDialog.count())await errorDialog.locator('.ant-modal-confirm-btns .ant-btn-primary').click();
      await root().getByRole('button',{name:'刷新账户',exact:true}).click();
      await page.locator('[data-testid="sb-account-workspace"][data-context-account="account-c"]').waitFor();
      await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled)}
    fs.writeFileSync('/work/results/multileg-ui.json',JSON.stringify({inputKind:'synthetic_response_overlay_only_not_kernel_acceptance',
      sameReservationLegABA:true,requestLegAndInstrumentChecked:true,mutation503ClearsStrictState:true,accountUnchanged:true}));
  });
  await check('SB-UI-13B the unsubmitted child legs of the unified plan are cancelled in the original page, so the account keeps no open obligation',async()=>{
    const read=async()=>(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-c')).json();
    const parent=(await read()).coordinatedPlans[0];
    assert.ok(parent&&parent.reservations.length===2,'the accepted plan owns two child reservations');
    if(!await root().getByTestId('sb-plan-history').isVisible())await root().getByText(/^统一计划历史（/).click();
    for(const reservation of parent.reservations){
      await root().getByRole('button',{name:`回填外部事实-${reservation.id}`}).click();
      const form=page.getByTestId('two-strategy-execution-form');
      await form.waitFor({timeout:10000});
      await form.getByRole('combobox',{name:'事件类型',exact:true}).click();
      await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('已撤单',{exact:true}).click();
      await form.getByRole('textbox',{name:'外部唯一事实 ID',exact:true}).fill(`synthetic-cancel-${reservation.id}`);
      await form.getByRole('textbox',{name:'发生时点（含时区）',exact:true}).fill('2026-11-22T11:00:30.000Z');
      await form.getByRole('textbox',{name:'真实外部证据引用',exact:true}).fill(`synthetic-control-cancel-${reservation.id}`);
      await form.getByRole('textbox',{name:'关联成交 ID',exact:true}).fill(`synthetic-cancel-${reservation.id}`);
      await form.getByRole('combobox',{name:'快照是否已含此成交',exact:true}).click();
      await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('不适用（不是成交事件）',{exact:true}).click();
      await form.getByRole('combobox',{name:'持仓处理方式',exact:true}).click();
      await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('由服务端按事件类型核验入账',{exact:true}).click();
      await form.getByTestId('two-strategy-preview-execution').click();
      assert.ok((await page.getByRole('dialog').innerText()).includes(`${reservation.id} / ${reservation.legs[0].id}`),'the human summary shows the actual reservation and leg, outside technical JSON');
      await page.getByRole('dialog').getByRole('button',{name:'确认本批变更'}).click();
      await page.getByRole('dialog').waitFor({state:'hidden'});
      await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled);
    }
    const released=await read();
    assert.equal(released.sharedCash.reservedAmount,'0','a cancelled child leg releases the reserved cash');
    assert.equal((released.pendingCoverageLegs??[]).length,0,'the account keeps no open child leg');
    await root().getByTestId('sb-plan-history').screenshot({path:'/work/results/ui/12-unified-plan-cancelled-children.png',animations:'disabled'});screenshots.push('12-unified-plan-cancelled-children.png');
    if(intakeOnly){await page.goto(base+'/assets?accountId=account-b');await root().waitFor();
      await page.locator('[data-testid="sb-account-workspace"][data-context-account="account-b"]').waitFor();
      await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled)}
  });
  await check('SB-UI-14 a scope change drops the draft of the previous scope and a source that no longer matches the account is not accepted again',async()=>{
    await root().getByRole('combobox',{name:'账户',exact:true}).press('ArrowDown');
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('account-b',{exact:true}).click();
    await page.locator('[data-testid="sb-account-workspace"][data-context-account="account-b"]').waitFor();
    await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled);
    assert.equal(await root().getByTestId('sb-plan-result').count(),0,'the draft of the previous account is dropped');
    assert.equal(await root().getByRole('combobox',{name:'统一计划核心来源'}).inputValue(),'','the core source of the previous account is dropped');
    assert.equal(await root().getByRole('combobox',{name:'统一计划旧波动来源'}).inputValue(),'','the legacy source of the previous account is dropped');
    assert.equal(await page.getByTestId('two-strategy-execution-form').count(),0,'the backfill of the previous account is dropped');
    await root().getByTestId('sb-legacy-not-handed-over').waitFor({timeout:10000});
    await root().getByRole('combobox',{name:'账户',exact:true}).press('ArrowDown');
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('account-c',{exact:true}).click();
    await page.locator('[data-testid="sb-account-workspace"][data-context-account="account-c"]').waitFor();
    await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled);
    await root().getByRole('combobox',{name:'统一计划旧波动来源'}).click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({hasText:'synthetic-legacy-plan-1'}).click();
    await page.keyboard.press('Escape');
    await root().getByRole('textbox',{name:'统一计划原因'}).fill('synthetic UI control: the same legacy source must not be accepted twice');
    await root().getByRole('button',{name:'预览统一清单'}).click();
    await root().getByTestId('sb-plan-result').waitFor({timeout:20000});
    await root().getByTestId('sb-plan-status').filter({hasText:'待补充'}).waitFor();
    assert.equal(await root().getByRole('button',{name:'接受统一计划'}).isEnabled(),false,'a plan that is not ready cannot be accepted');
    await root().getByTestId('sb-plan-blockers').waitFor({timeout:10000});
    assert.ok((await root().getByTestId('sb-plan-blockers').locator('.ant-tag').count())>0,'the reason of the blocked plan is named');
    await root().getByTestId('sb-plan-blockers').getByText('PLAN_ALREADY_DECIDED',{exact:true}).waitFor({timeout:10000});
    const prior=await(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-c')).json();
    await root().getByRole('button',{name:'拒绝统一计划',exact:true}).click();
    await page.waitForFunction(()=>document.querySelectorAll('[data-testid="sb-plan-result"]').length===0);
    const rejected=await(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-c')).json();
    const priorIds=new Set(prior.coordinatedPlans.map(plan=>plan.id));
    const additions=rejected.coordinatedPlans.filter(plan=>!priorIds.has(plan.id));
    assert.equal(additions.length,1,'the refusal is persisted once');
    assert.equal(additions[0].decision,'rejected');
    assert.deepEqual(additions[0].childReservationIds,[],'a refusal creates no child reservation');
    assert.deepEqual(rejected.sharedCash,prior.sharedCash,'a refusal changes no cash reservation');
    const historyHeader=root().locator('.ant-collapse-header').filter({hasText:/统一计划历史/});
    if(await historyHeader.getAttribute('aria-expanded')!=='true')await historyHeader.click();
    await root().getByTestId('sb-plan-history').getByText('已拒绝',{exact:true}).waitFor();
    await root().getByTestId('sb-plan-history').screenshot({path:'/work/results/ui/12-unified-plan-rejected.png',animations:'disabled'});screenshots.push('12-unified-plan-rejected.png');
    assert.equal(pageErrors.length,0,JSON.stringify(pageErrors));
    await root().getByRole('combobox',{name:'账户',exact:true}).press('ArrowDown');
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('account-b',{exact:true}).click();
    await page.locator('[data-testid="sb-account-workspace"][data-context-account="account-b"]').waitFor();
    await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled);
    assert.equal(await root().getByTestId('sb-plan-result').count(),0,'the open draft is dropped with the account');
  });
  await check('SB-UI-15 the platform performance source without a confirmed series states the gap, shows no zero and never falls back to the main line account',async()=>{
    const performanceRequests=[];
    const onRequest=request=>{if(request.url().includes('/api/v1/platform-performance')||request.url().includes('/v2/performance'))performanceRequests.push(request.url())};
    page.on('request',onRequest);
    try{
      await page.evaluate(path=>{window.history.pushState({},'',path);window.dispatchEvent(new PopStateEvent('popstate'))},'/actual-performance?source=platform&accountId=account-c&currency=CNY&start=2026-11-20&end=2026-11-22');
      const view=page.getByTestId('actual-performance-page');
      await view.waitFor({timeout:20000});
      await view.getByText('合成工程控制',{exact:true}).waitFor({timeout:20000});
      await view.getByTestId('actual-performance-capability-missing').waitFor({timeout:20000});
      await view.getByText('该账户尚未确认绩效序列',{exact:true}).waitFor({timeout:10000});
      await view.getByTestId('actual-performance-error').waitFor({timeout:20000});
      assert.equal(await view.getByTestId('actual-performance-metric-value').count(),0,'a missing source shows no metric value at all');
      assert.equal(await view.getByTestId('actual-performance-result').count(),0,'a missing source shows no result');
      assert.equal(performanceRequests.filter(url=>url.includes('/api/v1/platform-performance/actual')).length,0,'the platform source never falls back to the main line account route');
      assert.equal(performanceRequests.filter(url=>url.includes('/api/v1/platform-performance/capabilities')).length,0,'the platform source never reads the main line capability');
      await view.screenshot({path:'/work/results/ui/13-performance-platform-missing-series.png',animations:'disabled'});screenshots.push('13-performance-platform-missing-series.png');
    }finally{page.off('request',onRequest)}
  });
  await check('SB-UI-11 actual Excel to scoped facts, missing shares stay missing, preview cancel and confirmed readback; capture receipt uses same form',async()=>{
    const contextPattern='**/api/v1/platform-workflow/v2/context?**';
    const withCoverage=async route=>{const response=await route.fetch();const json=await response.json();
      if(response.ok()&&json.accountId==='account-a'&&json.platformState)json.platformState.coverageRequired=true;
      await route.fulfill({response,json})};
    await page.route(contextPattern,withCoverage);
    await navigate('/assets','facts');
    await root().getByRole('combobox',{name:'账户',exact:true}).press('ArrowDown');
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('account-a',{exact:true}).click();
    await page.locator('[data-testid="sb-account-workspace"][data-context-account="account-a"]').waitFor();
    await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled);
    await root().getByRole('button',{name:'刷新账户',exact:true}).click();
    await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled);
    const read=async()=>(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-a')).json();
    const before=await read(),h=before.context.snapshot.holdings[0];
    await page.clock.setFixedTime(new Date(before.platformState.evaluatedAt));
    const XLSX=await import('/repo/frontend/node_modules/xlsx/xlsx.mjs');
    const workbook=(shares=true,shift=false,formula=false)=>{
      const book=XLSX.utils.book_new();
      const sheet=XLSX.utils.aoa_to_sheet([]);
      XLSX.utils.sheet_add_aoa(sheet,[
        ['代码','市场','币种',shares?'持有份额':'市值','可卖数量','冻结数量','成本金额'],
        [h.symbol,h.market,h.currency,shares?h.quantity:'60',h.sellableQuantity,h.frozenQuantity,h.costAmount],
      ],{origin:shift?'C5':'A1'});
      if(formula)sheet[shift?'F6':'D2'].f='5+5';
      XLSX.utils.book_append_sheet(book,sheet,'持仓');
      XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet([['可用金额','冻结金额','在途金额','币种'],['100','0','0','CNY']]),'现金');
      return {name:formula?'synthetic-formula.xlsx':shares?'synthetic-account.xlsx':'synthetic-missing-shares.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from(XLSX.write(book,{type:'buffer',bookType:'xlsx'}))};
    };
    const intake=page.getByTestId('sb-facts-intake');
    await intake.locator('input[type="file"]').first().setInputFiles(workbook(false));
    await intake.getByText('缺少明确事实，请补齐',{exact:true}).waitFor();
    const facts=page.getByTestId('two-strategy-facts-form');
    assert.equal(await facts.getByRole('textbox',{name:'持有份额',exact:true}).inputValue(),'');
    assert.deepEqual((await read()).context,before.context);
    await intake.locator('input[type="file"]').first().setInputFiles(workbook(true,true,true));
    await root().getByText('请将公式转为已核实的值后导入',{exact:true}).waitFor();
    assert.deepEqual((await read()).context,before.context);
    const originalWorkbook=workbook(true,true),preparedReply=page.waitForResponse(response=>response.url().endsWith('/v2/intake/prepare')&&response.ok());
    await intake.locator('input[type="file"]').first().setInputFiles(originalWorkbook);
    const originalPrepared=await (await preparedReply).json();
    await intake.getByText(/已载入：synthetic-account.xlsx/).waitFor();
    assert.equal(await facts.getByRole('textbox',{name:'持有份额',exact:true}).inputValue(),h.quantity);
    await facts.getByRole('checkbox',{name:/本次列明账户全部持仓/}).check();
    await facts.getByRole('checkbox',{name:/已核对该时点全部外部委托/}).check();
    const firstIdentity=page.waitForRequest(request=>request.url().endsWith('/v2/actions')&&request.postDataJSON()?.action==='previewFacts');
    await facts.getByTestId('two-strategy-preview-facts').click();
    const originalPayload=(await firstIdentity).postDataJSON().payload.snapshot;
    assert.equal(originalPayload.snapshotId,originalPrepared.snapshotDraft.snapshotId,'completeness acknowledgments do not rename the original source snapshot');
    assert.equal(originalPayload.sourceSetSha256,originalPrepared.snapshotDraft.sourceSetSha256);
    await page.getByRole('dialog').getByRole('button',{name:'取消，不生效'}).click();
    assert.deepEqual((await read()).context,before.context);
    await page.clock.setFixedTime(new Date(Date.parse(before.platformState.evaluatedAt)+60000));
    await facts.getByTestId('two-strategy-preview-facts').click();
    const futureRejected=page.waitForResponse(response=>response.url().endsWith('/v2/actions')
      &&response.request().postDataJSON()?.action==='confirmFacts'&&!response.ok());
    await page.getByRole('dialog').getByRole('button',{name:'确认本批变更'}).click();
    assert.equal((await (await futureRejected).json()).code,'FUTURE_ACCOUNT_FACT');
    assert.deepEqual((await read()).context,before.context,'a future recordedAt cannot change account facts');
    await page.getByRole('dialog').getByRole('button',{name:'取消，不生效'}).click();
    await page.clock.setFixedTime(new Date(before.platformState.evaluatedAt));
    await facts.getByRole('textbox',{name:'可用金额（未知留空）',exact:true}).fill('99');
    const correctedIdentity=page.waitForRequest(request=>request.url().endsWith('/v2/actions')&&request.postDataJSON()?.action==='previewFacts');
    await facts.getByTestId('two-strategy-preview-facts').click();
    const correctedPayload=(await correctedIdentity).postDataJSON().payload.snapshot;
    assert.notEqual(correctedPayload.snapshotId,originalPayload.snapshotId);assert.ok(correctedPayload.snapshotId.startsWith('manual-'));
    assert.notEqual(correctedPayload.sourceSetSha256,originalPayload.sourceSetSha256);
    assert.equal(correctedPayload.holdings[0].sourceRef,originalPayload.holdings[0].sourceRef,'the original row evidence survives a genuine manual correction');
    await page.getByRole('dialog').getByRole('button',{name:'取消，不生效'}).click();
    await facts.getByRole('textbox',{name:'可用金额（未知留空）',exact:true}).fill('100');
    const restoredIdentity=page.waitForRequest(request=>request.url().endsWith('/v2/actions')&&request.postDataJSON()?.action==='previewFacts');
    await facts.getByTestId('two-strategy-preview-facts').click();
    assert.equal((await restoredIdentity).postDataJSON().payload.snapshot.snapshotId,originalPayload.snapshotId);
    await page.getByRole('dialog').getByRole('button',{name:'确认本批变更'}).click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled);
    const after=await read();
    assert.equal(after.context.snapshotVersion,before.context.snapshotVersion+1);
    assert.equal(after.context.snapshot.holdings[0].quantity,h.quantity);assert.equal(after.context.snapshot.holdings[0].costAmount,h.costAmount);
    assert.equal(after.context.snapshot.cash.availableAmount,'100');assert.equal(after.context.snapshot.holdings[0].holdingId,h.holdingId);
    assert.ok(after.context.snapshot.holdings[0].sourceRef.includes('持仓:6'));
    const repeatedReply=page.waitForResponse(response=>response.url().endsWith('/v2/intake/prepare')&&response.ok());
    await intake.locator('input[type="file"]').first().setInputFiles(originalWorkbook);
    const repeated=await (await repeatedReply).json();
    assert.equal(repeated.snapshotDraft.holdings[0].version,originalPrepared.snapshotDraft.holdings[0].version+1);
    assert.equal(repeated.snapshotDraft.snapshotId,originalPrepared.snapshotDraft.snapshotId);
    await intake.getByText(/已载入：synthetic-account.xlsx/).waitFor();
    const repeatedPreview=page.waitForRequest(request=>request.url().endsWith('/v2/actions')&&request.postDataJSON()?.action==='previewFacts');
    await facts.getByTestId('two-strategy-preview-facts').click();
    const repeatedPayload=(await repeatedPreview).postDataJSON().payload.snapshot;
    assert.equal(repeatedPayload.snapshotId,originalPayload.snapshotId);assert.equal(repeatedPayload.sourceSetSha256,originalPayload.sourceSetSha256);
    await page.getByRole('dialog').getByRole('button',{name:'取消，不生效'}).click();
    assert.deepEqual((await read()).context,after.context);
    const receipt={schemaVersion:'fams.capture-extraction.v1',accountId:'account-a',sourceKind:'capture_extraction',sourceRef:'synthetic-capture.png',sourceSha256:'a'.repeat(64),
      accountGroup:'alipay',currency:'CNY',asOf:'2026-11-22T11:00:00.000Z',rows:[{section:'holdings',sheet:'截图提取',rowIndex:1,fields:{symbol:h.symbol,market:h.market,currency:h.currency,quantity:h.quantity}}]};
    await intake.locator('input[type="file"]').nth(1).setInputFiles({name:'synthetic-extraction.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(receipt))});
    await intake.getByText(/已载入：synthetic-capture.png/).waitFor();
    assert.deepEqual((await read()).context,after.context);
    await facts.getByRole('checkbox',{name:/本次列明账户全部持仓/}).check();
    await facts.getByRole('checkbox',{name:/已核对该时点全部外部委托/}).check();
    await facts.getByTestId('two-strategy-preview-facts').click();
    await page.getByRole('dialog').getByRole('button',{name:'取消，不生效'}).click();
    const eventReceipt={...receipt,sourceRef:'synthetic-event-only.png',rows:[],executionRows:[{rowIndex:7,fields:{
      eventType:'submitted',brokerExecutionId:'synthetic-offline-order',symbol:h.symbol,market:h.market,
      direction:'buy',quantity:'1',occurredAt:'2026-11-22T11:00:00.000Z',
    }}]};
    const uploadReceipt=async value=>intake.locator('input[type="file"]').nth(1).setInputFiles({name:'synthetic-event-receipt.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))});
    await uploadReceipt(eventReceipt);
    await root().getByText(/原件第7行.*synthetic-offline-order/).waitFor();
    assert.equal(await intake.getByText(/已载入：synthetic-capture.png/).count(),0,'an event-only receipt removes the prior material facts');
    assert.deepEqual((await read()).context,after.context,'offline event preparation never writes account facts');
    await uploadReceipt({...eventReceipt,executionRows:[{...eventReceipt.executionRows[0],fields:{...eventReceipt.executionRows[0].fields,arbitrarySecret:'forbidden'}}]});
    await root().getByText('外部事实行包含未知字段或无效单元格',{exact:true}).waitFor();
    assert.deepEqual((await read()).context,after.context,'an invalid receipt cannot write any state');
    await uploadReceipt(receipt);
    await intake.getByText(/已载入：synthetic-capture.png/).waitFor();
    assert.equal(await root().getByRole('combobox',{name:'截图外部事实行',exact:true}).count(),0,'a replacement asset receipt removes the old external event draft');
    await root().getByRole('combobox',{name:'策略仓',exact:true}).click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({hasText:'永久组合'}).click();
    await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled);
    const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jQioAAAAASUVORK5CYII=','base64');
    const upload=async name=>intake.locator('input[type="file"]').nth(2).setInputFiles({name,mimeType:'image/png',buffer:pixel});
    await upload('synthetic-pixel.png');
    const raw=page.getByTestId('sb-capture-file');await raw.getByText(/^synthetic-pixel.png · SHA-256/).waitFor();
    await raw.getByRole('img',{name:'本次选中的账户截图'}).evaluate(img=>new Promise((resolve,reject)=>{
      if(img.complete)return img.naturalWidth>0?resolve(true):reject(Error('SYNTHETIC_IMAGE_FAILED_TO_DECODE'));
      img.onload=()=>resolve(true);img.onerror=()=>reject(Error('SYNTHETIC_IMAGE_FAILED_TO_DECODE'));
    }));
    assert.equal(await raw.getByRole('button',{name:'识别本次截图',exact:true}).isDisabled(),true);assert.equal(captureRequests.length,0);
    await raw.getByRole('checkbox',{name:'同意处理本次截图',exact:true}).check();
    await upload('synthetic-pixel-second.png');await raw.getByText(/^synthetic-pixel-second.png · SHA-256/).waitFor();
    assert.equal(await raw.getByRole('checkbox',{name:'同意处理本次截图',exact:true}).isChecked(),false);assert.equal(captureRequests.length,0);
    await raw.getByRole('checkbox',{name:'同意处理本次截图',exact:true}).check();
    await raw.getByRole('button',{name:'识别本次截图',exact:true}).click();
    await intake.getByText(/已载入：synthetic-pixel-second.png/).waitFor();
    assert.equal(captureRequests.length,1);assert.deepEqual((await read()).context,after.context);
    const flow=page.getByTestId('global-workflow-map').locator('.ant-collapse-header').first();
    if(await flow.getAttribute('aria-expanded')==='true')await flow.click();
    await page.waitForFunction(()=>{const el=document.querySelector('[data-testid="global-workflow-map"] .ant-collapse-content');return !el||getComputedStyle(el).display==='none'});
    await intake.evaluate(el=>el.scrollIntoView({block:'center'}));
    await intake.screenshot({path:'/work/results/ui/09-capture-consent-and-draft.png',animations:'disabled'});screenshots.push('09-capture-consent-and-draft.png');
    await facts.getByRole('checkbox',{name:/本次列明账户全部持仓/}).check();
    await facts.getByRole('checkbox',{name:/已核对该时点全部外部委托/}).check();
    await facts.getByTestId('two-strategy-preview-facts').click();
    await page.getByRole('dialog').getByRole('button',{name:'取消，不生效'}).click();
    const execution=page.getByTestId('two-strategy-execution-form');
    assert.equal(await execution.getByRole('textbox',{name:'外部唯一事实 ID',exact:true}).inputValue(),'synthetic-image-order');
    await execution.getByRole('combobox',{name:'快照是否已含此成交',exact:true}).click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('不适用（不是成交事件）',{exact:true}).click();
    await execution.getByRole('combobox',{name:'持仓处理方式',exact:true}).click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('由服务端按事件类型核验入账',{exact:true}).click();
    await execution.getByTestId('two-strategy-preview-execution').click();
    await page.getByRole('dialog').getByRole('button',{name:'取消，不生效'}).click();
    assert.deepEqual((await read()).context,after.context);
    await root().getByText(/^全账户资产：/).click();await page.getByTestId('sb-account-risk').waitFor();
    for(const width of [390,768,1440]){
      await page.setViewportSize({width,height:1000});
      await page.waitForFunction(()=>!document.getAnimations().some(animation=>animation.playState==='running'));
      const bounds=await root().boundingBox();assert.ok(bounds&&bounds.x+bounds.width<=width+1,JSON.stringify({width,bounds}));
      const layout=await page.evaluate(()=>({width:innerWidth,scrollWidth:document.documentElement.scrollWidth,offenders:[...document.querySelectorAll('body *')].map(element=>{
        const rect=element.getBoundingClientRect();return {tag:element.tagName,classes:element.className?.toString().slice(0,140),testId:element.getAttribute('data-testid'),left:rect.left,right:rect.right,width:rect.width};
      }).filter(row=>row.right>innerWidth+1&&row.width>0).slice(0,25)}));
      fs.writeFileSync(`/work/results/intake-layout-${width}.json`,JSON.stringify(layout,null,2));
      assert.ok(layout.scrollWidth<=width+1,`page overflow at ${width}: ${JSON.stringify(layout)}`);
    }
    const workflow=page.getByTestId('global-workflow-map');
    const flowHeader=workflow.locator('.ant-collapse-header').first();
    if(await flowHeader.getAttribute('aria-expanded')==='true')await flowHeader.click();
    await page.waitForFunction(()=>{
      const content=document.querySelector('[data-testid="global-workflow-map"] .ant-collapse-content');
      return !content||getComputedStyle(content).display==='none';
    });
    await intake.evaluate(el=>el.scrollIntoView({block:'center'}));
    await intake.screenshot({path:'/work/results/ui/08-source-intake.png',animations:'disabled'});screenshots.push('08-source-intake.png');
    const risk=page.getByTestId('sb-account-risk');await risk.evaluate(el=>el.scrollIntoView({block:'center'}));
    await risk.screenshot({path:'/work/results/ui/08-account-risk.png',animations:'disabled'});screenshots.push('08-account-risk.png');
    fs.writeFileSync('/work/results/intake-ui.json',JSON.stringify({source:'synthetic_workbook_and_capture_extraction_receipt',actualXlsxBytesParsed:true,
      noInferredShares:true,previewCancelReadOnly:true,confirmedSnapshotVersion:after.context.snapshotVersion,quantityConserved:true,cashConserved:true,
      shiftedSheetActualRow:6,formulaCellRejectedBeforePreparation:true,
      flowCollapsedForStableScreenshots:true,
      captureReceiptReadOnly:true,rawImagePreparedReadOnly:true,perFileConsentAndResetVerified:true,captureRequests:captureRequests.length,
      offlineEventReceiptPreparedReadOnly:true,eventOnlyClearsPriorFacts:true,replacementAssetsClearPriorEvents:true,unknownEventFieldsRejected:true,
      fixtureClockMatchesBackend:true,futureRecordedAtRejectedWithoutFactMutation:true,
      originalSourceIdentityPreservedWithCoverage:true,manualFactCorrectionChangesIdentity:true,storageVersionDoesNotChangeRepeatedMaterialIdentity:true,
      externalFactPreparedAfterExplicitInstanceSelection:true,externalFactPreviewCancelReadOnly:true,
      realOcr:'NOT_TESTED_INJECTED_SYNTHETIC_EXTRACTOR_ONLY',realAccounts:'BLOCKED_EXTERNAL'},null,2));
    await page.unroute(contextPattern,withCoverage);
  });
  await check('SB-UI-11B scope change clears event drafts; preparation and history 503 clear strict state; observation expires without polling',async()=>{
    const api='/api/v1/platform-workflow/v2/',capabilityPattern='**'+api+'capabilities',observationPattern='**'+api+'observations?**';
    const preparePattern='**'+api+'intake/prepare',historyPattern='**'+api+'history?**';
    const before=await(await page.request.get(base+api+'context?accountId=account-a')).json();
    // Only this browser projection is synthetic; no observation, grant or state is installed in the server.
    const fact={value:'100',reason:null,basis:{ref:'synthetic-expiry',sourceSha256:'b'.repeat(64),sourceKind:'synthetic_control',factAt:'2026-11-22T11:00:00Z',recordedAt:null,extractedAt:null}};
    let ttl=60000,delay=0,observationReads=0,materialTtl=null,observationRouteActive=true;
    const capability=async route=>{const response=await route.fetch(),json=await response.json();json.observationsEnabled=true;await route.fulfill({response,json})};
    const observe=async route=>{++observationReads;const accountId=new URL(route.request().url()).searchParams.get('accountId'),evaluatedAt=new Date().toISOString();
      const value={schemaVersion:'fams.sb-account-observation.v1',principalId:before.principalId,accountId,status:'succeeded',readOnly:true,blockers:[],evaluatedAt,
        executionBoundary:{formalTradingUnlocked:false,autoTradeUnlocked:false,canCreateOrder:false,orderCreateAllowed:false},
        factsIntakeValidUntil:materialTtl===null?null:new Date(Date.parse(evaluatedAt)+materialTtl).toISOString(),
        factsIntakeDraft:materialTtl===null?null:{accountId,sourceKind:'capture_extraction',sourceRef:'synthetic-short-record-use',sourceSha256:'b'.repeat(64),accountGroup:'alipay',currency:'CNY',asOf:'2026-11-22T11:00:00Z',rows:[]},
        validUntil:new Date(Date.parse(evaluatedAt)+ttl).toISOString(),observation:{accountGroup:'alipay',currency:'CNY',sourceSetSha256:'b'.repeat(64),basis:fact.basis,
          holdings:[],cash:{available:fact,balance:fact,withdrawable:fact,frozen:fact},currentFee:fact,
          obligations:{userStatement:null,historicalOrders:null,reconciliation:'synthetic'},policies:[],historicalFeeCoverage:null}};
      if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
      try{await route.fulfill({json:value})}catch(error){
        if(!observationRouteActive&&/Route is already handled|Target page, context or browser has been closed/.test(String(error)))
          routeLifecycleCancellations.push({scope:'SB-UI-11B-observation-after-scope-exit',error:String(error),failure:route.request().failure()});
        else throw error;
      }};
    const ready=async()=>{await page.locator('[data-testid="sb-account-workspace"][data-context-account="account-a"]').waitFor();
      await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"] [aria-label="账户"]').disabled)};
    const selectInstance=async label=>{await root().getByRole('combobox',{name:'策略仓',exact:true}).click();
      await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({hasText:label}).click();await ready()};
    await page.route(capabilityPattern,capability);await page.route(observationPattern,observe);
    try{
      await page.goto(base+'/assets?accountId=account-a');await ready();await selectInstance('永久组合');
      const intake=page.getByTestId('sb-facts-intake'),receipt={schemaVersion:'fams.capture-extraction.v1',accountId:'account-a',sourceKind:'capture_extraction',
        sourceRef:'synthetic-scope-events.png',sourceSha256:'c'.repeat(64),accountGroup:'alipay',currency:'CNY',asOf:'2026-11-22T11:00:00Z',rows:[],
        executionRows:[{rowIndex:1,fields:{eventType:'submitted',brokerExecutionId:'synthetic-scope-draft',symbol:'510300',market:'CN',direction:'buy',quantity:'1',occurredAt:'2026-11-22T11:00:00Z'}}]};
      const upload=()=>intake.locator('input[type="file"]').nth(1).setInputFiles({name:'synthetic-scope.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(receipt))});
      await upload();await root().getByRole('combobox',{name:'截图外部事实行',exact:true}).waitFor();
      const selector=root().locator('.ant-select').filter({has:page.locator('[role="combobox"][aria-label="策略仓"]')}).first();
      await selector.hover();await selector.locator('.ant-select-clear').click();await ready();
      assert.equal(await root().getByRole('combobox',{name:'截图外部事实行',exact:true}).count(),0);
      await selectInstance('永久组合');assert.equal(await root().getByRole('combobox',{name:'截图外部事实行',exact:true}).count(),0,'returning to the old instance cannot revive its event draft');
      await page.route(preparePattern,route=>route.fulfill({status:503,json:{code:'PLATFORM_STORAGE_NOT_READY'}}));
      const assetReceipt={...receipt,executionRows:[],rows:[{section:'holdings',sheet:'synthetic',rowIndex:1,fields:{symbol:'510300',market:'CN',currency:'CNY',quantity:'10'}}]};
      await intake.locator('input[type="file"]').nth(1).setInputFiles({name:'synthetic-preparation.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(assetReceipt))});
      await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"]')?.dataset.contextAccount);
      assert.equal(await page.getByTestId('two-strategy-facts-form').count(),0);await root().getByTestId('sb-archive-observation').waitFor();
      await page.unroute(preparePattern);await root().getByRole('button',{name:'刷新账户',exact:true}).click();await ready();
      await page.route(historyPattern,route=>route.fulfill({status:503,json:{code:'PLATFORM_STORAGE_NOT_READY'}}));
      await root().getByRole('button',{name:'刷新账户',exact:true}).click();
      await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-account-workspace"]')?.dataset.contextAccount);
      assert.equal(await page.getByTestId('two-strategy-facts-form').count(),0);await root().getByTestId('sb-archive-observation').waitFor();
      await page.unroute(historyPattern);
      materialTtl=1500;await root().getByRole('button',{name:'刷新账户',exact:true}).click();await ready();
      await root().getByTestId('sb-prepare-fixed-material').waitFor();const materialReads=observationReads;
      await root().getByTestId('sb-prepare-fixed-material').waitFor({state:'hidden',timeout:5000});
      assert.equal(observationReads,materialReads);await root().getByTestId('sb-archive-observation').waitFor();materialTtl=null;
      ttl=1500;await root().getByRole('button',{name:'刷新账户',exact:true}).click();await ready();
      await root().getByTestId('sb-archive-observation').waitFor();const count=observationReads;
      await root().getByTestId('sb-archive-observation').waitFor({state:'hidden',timeout:5000});
      assert.equal(observationReads,count,'expiry clears local private data without a polling request');
      ttl=20;delay=250;await root().getByRole('button',{name:'刷新账户',exact:true}).click();await ready();
      await root().getByText('材料有效期未获确认或已过期，请重新读取',{exact:true}).waitFor();
      assert.equal(await root().getByTestId('sb-archive-observation').count(),0,'a late expired observation never renders');
      const staleRequests=[],track=request=>{if(request.url().endsWith('/v2/actions'))staleRequests.push(request.postDataJSON())};
      page.on('request',track);
      await page.evaluate(()=>{const original=crypto.subtle.digest.bind(crypto.subtle);let release;const gate=new Promise(resolve=>{release=resolve});
        const probe={entered:false,done:false,release,restore:()=>{crypto.subtle.digest=original}};
        window.__sbDigestProbe=probe;crypto.subtle.digest=async(...args)=>{if(probe.entered)return original(...args);probe.entered=true;await gate;
          const result=await original(...args);probe.done=true;return result}});
      try{
        await page.getByTestId('two-strategy-facts-form').getByRole('textbox',{name:'可用金额（未知留空）',exact:true}).fill('99');
        await page.getByTestId('two-strategy-preview-facts').click();await page.waitForFunction(()=>window.__sbDigestProbe.entered);
        await root().getByRole('combobox',{name:'账户',exact:true}).press('ArrowDown');
        await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('account-b',{exact:true}).click();
        await page.locator('[data-testid="sb-account-workspace"][data-context-account="account-b"]').waitFor();
        await page.evaluate(()=>window.__sbDigestProbe.release());await page.waitForFunction(()=>window.__sbDigestProbe.done);
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        assert.equal(staleRequests.length,0,'an old fact form cannot dispatch after its asynchronous digest completes in another scope');
      }catch(error){
        intakeLifecycle?.fail('SB-UI-11B digest',error);
        throw error;
      }finally{
        if(!intakeLifecycle?.signal.aborted){
          await page.evaluate(()=>{window.__sbDigestProbe.release();window.__sbDigestProbe.restore()});page.off('request',track);
          const dialog=page.getByRole('dialog').filter({hasText:'资产输入未完成'});if(await dialog.count())await dialog.locator('.ant-modal-confirm-btns .ant-btn-primary').click();
        }
      }
      assert.deepEqual((await(await page.request.get(base+api+'context?accountId=account-a')).json()).context,before.context);
      fs.writeFileSync('/work/results/scope-expiry-ui.json',JSON.stringify({inputKind:'synthetic_response_projections_only',eventDraftScopeABA:true,
        preparation503ClearsStrict:true,history503ClearsStrict:true,onlyFreshObservationSurvives503:true,expiryWithoutPolling:true,lateExpiredResponseRejected:true,
        recordPurposeExpiresBeforeObservation:true,lateDigestAfterScopeChangeCannotSend:true,serverContextUnchanged:true}));
    }catch(error){
      intakeLifecycle?.fail('SB-UI-11B',error);
      throw error;
    }finally{
      observationRouteActive=false;
      if(!intakeLifecycle?.signal.aborted)await page.unrouteAll({behavior:'wait'});
    }
  });
  await check('SB-UI-11C isolated shared component preserves V1 explicit source hash and V2 row-order identity semantics',async()=>{
    await page.goto(base+'/sb-form-control.html');
    const form=page.getByTestId('two-strategy-facts-form');await form.waitFor();
    await form.getByRole('button',{name:'删除持仓第1行',exact:true}).click();await form.getByTestId('two-strategy-add-holdings').click();
    for(const [name,value]of Object.entries({'持仓 ID':'h1','资产 ID':'a1','代码':'SYNTHETIC1','市场':'CN','持有份额':'10','可卖（未知留空）':'10',
      '冻结（未知留空）':'0','成本（未知留空）':'100','来源 / 行号':'synthetic-h1','时点（留空同快照）':'2026-11-22T11:00:00Z'}))
      await form.getByRole('textbox',{name,exact:true}).nth(1).fill(value);
    await form.getByRole('spinbutton',{name:'来源内版本',exact:true}).nth(1).fill('1');
    await form.getByRole('combobox',{name:'币种',exact:true}).nth(1).click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('CNY',{exact:true}).click();
    await form.getByTestId('two-strategy-preview-facts').click();
    await page.waitForFunction(()=>JSON.parse(document.querySelector('[data-testid="synthetic-form-result"]').textContent)?.action==='previewFacts');
    const reordered=JSON.parse(await page.getByTestId('synthetic-form-result').textContent()).payload;
    assert.deepEqual(reordered.holdings.map(row=>row.holdingId),['h2','h1']);assert.notEqual(reordered.snapshotId,'synthetic-form-source');
    assert.notEqual(reordered.sourceSetSha256,'a'.repeat(64));assert.ok(reordered.snapshotId.startsWith('manual-'));
    assert.equal(reordered.holdings[1].sourceRef,'synthetic-h1');
    await page.getByRole('button',{name:'切换V1组件',exact:true}).click();
    await form.getByRole('textbox',{name:'原件SHA256',exact:true}).fill('d'.repeat(64));await form.getByTestId('two-strategy-preview-facts').click();
    await page.waitForFunction(()=>JSON.parse(document.querySelector('[data-testid="synthetic-form-result"]').textContent)?.payload?.sourceSetSha256==='d'.repeat(64));
    const legacy=JSON.parse(await page.getByTestId('synthetic-form-result').textContent()).payload;
    assert.equal(legacy.sourceSetSha256,'d'.repeat(64));assert.equal(legacy.snapshotId,'manual-'+'d'.repeat(32));
    fs.writeFileSync('/work/results/shared-form-compatibility.json',JSON.stringify({inputKind:'isolated_shared_React_component_not_original_app_or_backend_acceptance',
      v1ExplicitSourceHash:true,v2RowOrderMatchesSubmittedIdentity:true,originalRowEvidencePreserved:true}));
  });
  await check('SB-UI-PERF-01 the platform source reads the confirmed series: the same source, the account metrics and the historical core and swing roles',async()=>{
    const reads=[];
    const onRequest=request=>{if(request.url().includes('/v2/performance')||request.url().includes('/api/v1/platform-performance'))reads.push(request.url())};
    page.on('request',onRequest);
    try{
      await page.goto(base+'/actual-performance?source=platform&accountId=account-c&currency=CNY&start=2026-11-22&end=2026-11-22',{waitUntil:'domcontentloaded'});
      const view=page.getByTestId('actual-performance-page');
      await view.waitFor({timeout:20000});
      await view.getByTestId('actual-performance-result').waitFor({timeout:30000});
      await view.getByTestId('actual-performance-chart').waitFor({timeout:20000});
      // The hand computed expectation of the fixed synthetic series, read back from the real
      // application API: 100 -> 110 -> 99 without an external flow.
      const response=await page.request.get(base+'/api/v1/platform-workflow/v2/performance?accountId=account-c&currency=CNY&start=2026-11-22&end=2026-11-22');
      const value=await response.json();
      assert.equal(value.status,'available',JSON.stringify(value.blockers));
      const near=(actual,expected,label)=>assert.ok(actual!==null&&Math.abs(actual-expected)<=1e-9,`${label}: expected ${expected}, got ${actual}`);
      near(value.performance.series.metrics.periodPnl.value,-1,'the account period profit');
      near(value.performance.series.metrics.periodReturn.value,-0.01,'the account time weighted return');
      near(value.performance.series.metrics.maxDrawdown.value,-0.1,'the account maximum drawdown');
      near(value.performance.series.metrics.netExternalFlow.value,0,'the account external flow');
      const core=value.performance.contributions.find(row=>row.basketId==='basket-core');
      const swing=value.performance.contributions.find(row=>row.basketId==='basket-swing');
      assert.ok(core&&swing,'both role baskets contribute');
      near(core.periodPnl.value,-0.6,'the core contribution');
      near(swing.periodPnl.value,-0.4,'the swing contribution');
      near(value.performance.reconciliation.residual,0,'the reconciliation residual');
      assert.equal((value.roleLabels??[]).length,2,'the response carries the historical role labels');
      assert.equal(value.roleLabels.find(label=>label.basketId==='basket-core').role,'core','the core role of the first basket');
      assert.equal(value.roleLabels.find(label=>label.basketId==='basket-swing').role,'swing','the swing role of the second basket');
      const contributions=view.getByTestId('actual-performance-contributions');
      await contributions.getByText('核心',{exact:true}).waitFor({timeout:10000});
      await contributions.getByText('波动',{exact:true}).waitFor({timeout:10000});
      await view.getByTestId('actual-performance-metric').filter({hasText:'区间盈亏'}).getByText('-1.00',{exact:false}).waitFor({timeout:10000});
      await view.getByTestId('actual-performance-metric').filter({hasText:'区间收益率'}).getByText('-1.0000%',{exact:false}).waitFor({timeout:10000});
      await view.getByTestId('actual-performance-metric').filter({hasText:'最大回撤'}).getByText('-10.0000%',{exact:false}).waitFor({timeout:10000});
      await view.screenshot({path:'/work/results/ui/20-performance-platform-series.png',animations:'disabled'});screenshots.push('20-performance-platform-series.png');
      const before=reads.length;
      await page.waitForTimeout(3000);
      assert.equal(reads.length,before,'the platform source does not repeat its request');
      assert.ok(reads.length<=2,'the platform source reads the submitted scope once');
      assert.equal(reads.filter(url=>url.includes('/api/v1/platform-performance/')).length,0,'the platform source never reads the main line route');
    }finally{page.off('request',onRequest)}
  });
  await check('SB-UI-PERF-02 the basket drill down of the same source shows the role basket and its own numbers',async()=>{
    const view=page.getByTestId('actual-performance-page');
    const contributions=view.getByTestId('actual-performance-contributions');
    const coreCell=contributions.getByText('basket-core',{exact:true});
    await coreCell.waitFor({timeout:10000});
    await coreCell.evaluate(element=>{const row=element.closest('tr')??element;row.click()});
    await view.getByText('basket-core',{exact:false}).first().waitFor({timeout:10000});
    await view.getByTestId('actual-performance-holdings').waitFor({timeout:10000});
    await view.screenshot({path:'/work/results/ui/21-performance-basket-drilldown.png',animations:'disabled'});screenshots.push('21-performance-basket-drilldown.png');
  });
  await check('SB-UI-PERF-03 a scope change hides the payload of the previous scope at once and the same scope restores it',async()=>{
    const view=page.getByTestId('actual-performance-page');
    await page.evaluate(()=>{window.history.pushState({},'',location.pathname+'?source=platform&accountId=account-b&currency=CNY&start=2026-11-22&end=2026-11-22');window.dispatchEvent(new PopStateEvent('popstate'))});
    await view.getByTestId('actual-performance-capability-missing').waitFor({timeout:20000});
    assert.equal(await view.getByTestId('actual-performance-result').count(),0,'the payload of the previous account is hidden');
    await page.evaluate(()=>{window.history.pushState({},'',location.pathname+'?source=platform&accountId=account-c&currency=CNY&start=2026-11-22&end=2026-11-22');window.dispatchEvent(new PopStateEvent('popstate'))});
    await view.getByTestId('actual-performance-result').waitFor({timeout:30000});
    await view.getByTestId('actual-performance-contributions').getByText('核心',{exact:true}).waitFor({timeout:10000});
  });
  await check('SB-UI-PERF-04 a wrong source states the gap and never shows the payload of the other source',async()=>{
    const view=page.getByTestId('actual-performance-page');
    await page.evaluate(()=>{window.history.pushState({},'',location.pathname+'?source=mainline&accountId=account-c&currency=CNY&start=2026-11-22&end=2026-11-22');window.dispatchEvent(new PopStateEvent('popstate'))});
    await view.getByTestId('actual-performance-capability-error').waitFor({timeout:20000});
    assert.equal(await view.getByTestId('actual-performance-result').count(),0,'the platform payload is hidden when the source changes');
    assert.equal(await view.getByTestId('actual-performance-metric-value').count(),0,'no metric of the other source is shown');
  });
  await check('SB-UI-PERF-05 the performance page stays reachable and unobstructed at 390, 768 and 1440',async()=>{
    await page.evaluate(()=>{window.history.pushState({},'',location.pathname+'?source=platform&accountId=account-c&currency=CNY&start=2026-11-22&end=2026-11-22');window.dispatchEvent(new PopStateEvent('popstate'))});
    const view=page.getByTestId('actual-performance-page');
    await view.getByTestId('actual-performance-result').waitFor({timeout:30000});
    for(const width of [390,768,1440]){
      await page.setViewportSize({width,height:1000});
      await page.waitForFunction(()=>!document.getAnimations().some(animation=>animation.playState==='running'));
      const bounds=await view.boundingBox();
      assert.ok(bounds&&bounds.width>250&&bounds.x+bounds.width<=width+1,JSON.stringify({width,bounds}));
      const file=`22-performance-${width}.png`;await view.screenshot({path:'/work/results/ui/'+file,animations:'disabled'});screenshots.push(file);
    }
    await page.setViewportSize({width:1440,height:1000});
    assert.equal(pageErrors.length,0,JSON.stringify(pageErrors));
  });
  await check('SB-UI-PERF-06 a confirmed replacement increments the version and hides the old result while the new source is delayed',async()=>{
    const endpoint=base+'/api/v1/platform-workflow/v2/context?accountId=account-c';
    const replacement=JSON.parse(fs.readFileSync('/work/results/performance-series-replacement.json','utf8'));
    const before=await(await page.request.get(endpoint)).json();
    assert.equal(before.seriesVersion,1);
    const command=async(action,payload,payloadSha256,confirmed=false)=>{
      const current=await(await page.request.get(endpoint)).json();
      const response=await page.request.post(base+'/api/v1/platform-workflow/v2/actions',{headers:{Origin:base},data:{
        schemaVersion:'fams.account-command.v2',accountId:'account-c',action,payload,payloadSha256,
        idempotencyKey:randomUUID(),expectedSnapshotVersion:current.context.snapshotVersion,
        expectedSliceVersion:current.context.sliceVersion,
        confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}});
      const value=await response.json();assert.ok(response.ok(),JSON.stringify(value));return value;
    };
    const draft=await command('previewPerformanceSeries',replacement.payload,replacement.payloadSha256);
    const confirmation={draftId:draft.draft.id};
    // The confirmation has one known ASCII field; hash its exact JSON encoding as the
    // canonical contract specifies, not an expected financial result from the API.
    const {createHash}=await import('node:crypto');
    await command('confirmPerformanceSeries',confirmation,createHash('sha256').update(JSON.stringify(confirmation)).digest('hex'),true);
    const after=await(await page.request.get(endpoint)).json();
    assert.equal(after.seriesVersion,2);assert.equal(after.activeSeriesId,'synthetic-series-account-c-v2');
    let release,arrive;
    const gate=new Promise(resolve=>{release=resolve}),arrived=new Promise(resolve=>{arrive=resolve});
    const pattern='**/api/v1/platform-workflow/v2/performance?*';
    await page.route(pattern,async route=>{arrive();await gate;await route.continue().catch(()=>{})});
    const view=page.getByTestId('actual-performance-page');
    try{
      await view.getByTestId('actual-performance-load').click();
      let timer;
      try{await Promise.race([arrived,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('VERSION_READ_NOT_REQUESTED_WITHIN_20_SECONDS')),20000)})])}
      finally{clearTimeout(timer)}
      assert.equal(await view.getByTestId('actual-performance-result').count(),0,'version-one payload is hidden before the new response');
      assert.equal(await view.getByTestId('actual-performance-metric-value').count(),0);
      await view.screenshot({path:'/work/results/ui/23-performance-version-pending.png',animations:'disabled'});screenshots.push('23-performance-version-pending.png');
    }finally{release();await page.unroute(pattern)}
    await view.getByTestId('actual-performance-result').waitFor({timeout:20000});
    await view.locator('[data-metric="periodPnl"]').getByTestId('actual-performance-metric-value').filter({hasText:'-2.00'}).waitFor();
    await view.locator('[data-metric="periodReturn"]').getByText('-2.0000%',{exact:true}).waitFor();
    await view.locator('[data-metric="maxDrawdown"]').getByText('-10.9091%',{exact:true}).waitFor();
    await view.screenshot({path:'/work/results/ui/23-performance-version-two.png',animations:'disabled'});screenshots.push('23-performance-version-two.png');
  });
  await check('SB-UI-PERF-07 a wrong response principal hides all metrics, recovers at most once and never falls back to mainline',async()=>{
    const pattern='**/api/v1/platform-workflow/v2/performance?*';
    const view=page.getByTestId('actual-performance-page');let wrongResponses=0;
    const mainlineReads=[];
    const onRequest=request=>{if(request.url().includes('/api/v1/platform-performance/'))mainlineReads.push(request.url())};
    page.on('request',onRequest);
    // Negative control only: retain the real response but corrupt its identity. This
    // fixture must never be used as evidence of a positive financial result.
    await page.route(pattern,async route=>{
      const response=await route.fetch();const body=await response.json();wrongResponses++;
      await route.fulfill({response,json:{...body,principalId:'wrong-principal-control'}});
    });
    try{
      await view.getByTestId('actual-performance-load').click();
      await view.getByTestId('actual-performance-error').filter({hasText:'主体'}).waitFor({timeout:10000});
      await page.waitForFunction(()=>!document.querySelector('[data-testid="actual-performance-load"]')?.disabled);
      await page.waitForTimeout(1000);
      assert.equal(wrongResponses,2,'one initial read plus one automatic source recovery');
      assert.equal(await view.getByTestId('actual-performance-result').count(),0);
      assert.equal(await view.getByTestId('actual-performance-metric-value').count(),0);
      const settled=wrongResponses;await page.waitForTimeout(2000);assert.equal(wrongResponses,settled,'the failure does not start an unlimited request loop');
      assert.equal(mainlineReads.length,0,'wrong principal cannot fall back to the other source');
      await view.screenshot({path:'/work/results/ui/24-performance-wrong-principal.png',animations:'disabled'});screenshots.push('24-performance-wrong-principal.png');
    }finally{
      fs.writeFileSync('/work/results/performance-wrong-principal-diagnostic.json',JSON.stringify({
        wrongResponses,mainlineReads,resultVisible:await view.getByTestId('actual-performance-result').count(),
        errorText:await view.getByTestId('actual-performance-error').textContent().catch(()=>null)},null,2));
      await page.unroute(pattern);page.off('request',onRequest)
    }
    await view.getByTestId('actual-performance-load').click();
    await view.getByTestId('actual-performance-result').waitFor({timeout:20000});
    await view.locator('[data-metric="periodPnl"]').getByTestId('actual-performance-metric-value').filter({hasText:'-2.00'}).waitFor();
  });
  const authCases = [
    { id:'08', endpoint:'capabilities', status:401, code:'INVALID_RESPONSE' },
    { id:'09', endpoint:'context', status:403, code:'SYNTHETIC_CONTEXT_DENIED' },
    { id:'10', endpoint:'performance', status:403, code:'SYNTHETIC_PERFORMANCE_DENIED', checkCache:true },
    { id:'11', endpoint:'context', status:503, code:'PLATFORM_STORAGE_NOT_READY' },
    { id:'12', endpoint:'performance', status:503, code:'PLATFORM_STORAGE_NOT_READY' },
    { id:'13', endpoint:'observations', status:403, code:'SYNTHETIC_OBSERVATION_DENIED', delayPerformance:true },
  ];
  for (const control of authCases) {
    await check(`SB-UI-PERF-${control.id} synthetic same-account ${control.endpoint} ${control.status} ${control.status===503?'keeps granted archive observation':'clears archive and old performance until a fresh grant'}`,async()=>{
      const api = '/api/v1/platform-workflow/v2/';
      const scope = 'accountId=account-c&currency=CNY&start=2026-11-22&end=2026-11-22';
      const query = 'source=platform&'+scope;
      const path = '/actual-performance?'+query;
      const response = await page.request.get(base+api+'performance?'+scope);
      assert.ok(response.ok(),'the existing disposable synthetic performance fixture is available');
      const performanceFixture = await response.json();
      const {principalId, status} = performanceFixture;
      assert.equal(status,'available');
      assert.ok(principalId,'bind the interception to the synthetic fixture principal');

      const boundary = {formalTradingUnlocked:false,autoTradeUnlocked:false,canCreateOrder:false,orderCreateAllowed:false};
      const grant = {principalId,allowedAccounts:['account-c'],allowedStrategies:[],inputKind:'synthetic_control',
        writeEnabled:false,observationsEnabled:true,storageReady:true,performanceSeries:'available',executionBoundary:boundary};
      const firstFact = '2026-11-22T01:02:03.000Z';
      const delayedFact = '2026-11-22T04:05:06.000Z';
      const recoveredFact = '2026-11-22T07:08:09.000Z';
      const observation = factAt => ({
        schemaVersion:'fams.sb-account-observation.v1',status:'succeeded',readOnly:true,blockers:[],
        evaluatedAt:new Date().toISOString(),validUntil:new Date(Date.now()+60000).toISOString(),
        principalId,accountId:'account-c',executionBoundary:boundary,
        observation:{basis:{ref:'synthetic-ui-f10-'+control.id,sourceKind:'synthetic_control',factAt,recordedAt:null}},
      });

      const view = page.getByTestId('actual-performance-page');
      const archive = view.getByTestId('sb-archive-observation');
      const result = view.getByTestId('actual-performance-result');
      const button = view.getByTestId('actual-performance-load');
      const endpoint = url => new URL(url).pathname === api+control.endpoint;
      const go = url => page.evaluate(next=>{
        window.history.pushState({},'',next);
        window.dispatchEvent(new PopStateEvent('popstate'));
      },url);
      const pattern = '**/api/v1/platform-workflow/v2/**';
      let phase = 'initial';
      const delayedPath = api+(control.delayPerformance?'performance':'observations');
      let allowDenial, releaseSuccess, finishSuccess;
      const denialGate = new Promise(resolve=>{allowDenial=resolve});
      const successGate = new Promise(resolve=>{releaseSuccess=resolve});
      const successFinished = new Promise(resolve=>{finishSuccess=resolve});
      let denied = 0;
      let delayedReadProbe;
      const initialPageErrors = pageErrors.length;
      const intercept = async route=>{
        const pathname = new URL(route.request().url()).pathname;
        if (phase==='revalidate' && endpoint(route.request().url())) {
          denied++;
          await denialGate;
          const failure = control.status===401
            ? {status:401,contentType:'text/plain',body:'synthetic expired authentication'}
            : {status:control.status,json:{code:control.code,message:control.code}};
          await route.fulfill(failure).catch(()=>{}); // A sibling capability read may also be canceled.
          return;
        }
        if (phase==='revalidate' && pathname===delayedPath) {
          await successGate;
          const body = control.delayPerformance ? performanceFixture : observation(delayedFact);
          try {
            await route.fulfill({json:body});
            finishSuccess('fulfilled');
          } catch {
            finishSuccess('canceled');
          }
          return;
        }
        if (pathname===api+'observations') {
          await route.fulfill({json:observation(phase==='initial'?firstFact:recoveredFact)});
        } else if (pathname===api+'capabilities') {
          await route.fulfill({json:grant});
        } else {
          await route.fallback();
        }
      };
      await page.route(pattern,intercept);
      try {
        await page.goto(base+path,{waitUntil:'domcontentloaded'});
        await archive.getByText(firstFact,{exact:false}).waitFor();
        await result.waitFor();
        if (control.checkCache) {
          // Warm a second entry with the same principal, account and series versions but another cache key.
          const alternate = path+'&strategy=null';
          const warmed = page.waitForResponse(reply=>new URL(reply.url()).pathname===api+'performance'&&reply.ok());
          await go(alternate);
          await warmed;
          await result.waitFor();
          await go(path);
          await result.waitFor();
        }
        const originalUrl = page.url();
        const revoked = control.status!==503;
        if (revoked) {
          // Simulate transport completing old work despite abort. Observe the signal and deliver
          // this one response anyway, so the test also exercises the page's late guard.
          delayedReadProbe = await page.evaluateHandle(endpointPath=>{
            const originalFetch = window.fetch;
            const probe = {aborted:false,decoded:false,restore:()=>{window.fetch=originalFetch}};
            window.fetch = async (input, init)=>{
              if (typeof input!=='string'||new URL(input,location.href).pathname!==endpointPath) {
                return originalFetch.call(window,input,init);
              }
              const {signal,...options} = init;
              if (signal.aborted) probe.aborted=true;
              else signal.addEventListener('abort',()=>{probe.aborted=true},{once:true});
              const response = await originalFetch.call(window,input,options);
              const decode = response.json.bind(response);
              response.json = async ()=>{
                const body = await decode();
                probe.decoded=true;
                return body;
              };
              return response;
            };
            return probe;
          },delayedPath);
        }
        phase = 'revalidate';
        const successRequested = page.waitForRequest(request=>new URL(request.url()).pathname===delayedPath);
        const denialRequested = page.waitForRequest(request=>endpoint(request.url()));
        await button.click();
        await Promise.all([successRequested,denialRequested]);
        assert.equal(page.url(),originalUrl,'revalidate the identical submitted URL');
        await archive.getByText(firstFact,{exact:false}).waitFor();
        const deniedResponse = page.waitForResponse(reply=>endpoint(reply.url())&&reply.status()===control.status);
        allowDenial();
        await deniedResponse;
        const rejection = control.endpoint==='performance'
          ? view.getByTestId('actual-performance-error')
          : view.getByTestId('actual-performance-capability-error');
        await rejection.waitFor();
        if (control.status!==401) assert.ok((await rejection.innerText()).includes(control.code));
        assert.equal(await result.count(),0,'failed performance read presents no old result');
        assert.equal(await view.getByTestId('actual-performance-metric-value').count(),0);
        if (revoked) {
          assert.equal(await archive.count(),0,'a denial clears the previously visible archive');
          await page.waitForFunction(probe=>probe.aborted,delayedReadProbe);
        } else {
          await archive.getByText(firstFact,{exact:false}).waitFor();
        }

        releaseSuccess();
        assert.equal(await successFinished,'fulfilled','deliver the synthetic success response to the browser');
        if (revoked) {
          await page.waitForFunction(probe=>probe.decoded,delayedReadProbe);
          await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
          assert.equal(await archive.count(),0,'a decoded stale success cannot revive the archive');
          assert.equal(await result.count(),0,'a decoded stale success cannot revive performance');
        } else {
          await archive.getByText(delayedFact,{exact:false}).waitFor();
        }
        assert.equal(page.url(),originalUrl);
        assert.ok(denied>=1&&denied<=(control.endpoint==='capabilities'?2:1),'the rejection starts no automatic retry');
        await view.screenshot({path:`/work/results/ui/25-performance-${control.id}.png`,animations:'disabled'});
        screenshots.push(`25-performance-${control.id}.png`);

        await delayedReadProbe?.evaluate(probe=>probe.restore());
        phase = 'recovered';
        await button.click();
        await archive.getByText(recoveredFact,{exact:false}).waitFor();
        await result.waitFor();
        assert.equal(await rejection.count(),0);
        if (control.checkCache) {
          const reread = page.waitForResponse(reply=>new URL(reply.url()).pathname===api+'performance'&&reply.ok());
          await go(path+'&strategy=null');
          await reread;
          await result.waitFor();
        }
        assert.deepEqual(pageErrors.slice(initialPageErrors),[],'no page error during synthetic revalidation and recovery');
      } finally {
        allowDenial();
        releaseSuccess();
        await delayedReadProbe?.evaluate(probe=>probe.restore()).catch(()=>{});
        await delayedReadProbe?.dispose();
        await page.unroute(pattern,intercept);
      }
    });
  }
  if(functionalOnly)await check('SB-UI-TRANSITION functional two account runs grouped preview cancel identity expiry and atomic accept',async()=>{
    const setup=await page.request.post(base+'/__synthetic/functional-group',{data:{}});
    assert.equal(setup.status(),200,await setup.text());const prepared=await setup.json();
    assert.equal(prepared.inputKind,'synthetic_engineering_controls_only');assert.equal(prepared.runs.length,2);
    await page.goto(base+'/positions?accountId='+prepared.accountId);await root().waitFor();
    const panel=root().getByTestId('sb-transition-panel'),editor=()=>panel.getByTestId('sb-transition-editor');
    await panel.getByRole('heading',{name:'当前事实',exact:true}).waitFor();
    await panel.getByText('编制与确认过渡计划',{exact:true}).click();
    const state=async()=>{const response=await page.request.get(base+'/__synthetic/functional-group-state');assert.equal(response.status(),200,await response.text());return response.json()};
    const before=await state();
    const choose=async(name,part)=>{
      const field=editor().getByRole('combobox',{name,exact:true});
      await field.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ant-select ")][1]').locator('.ant-select-selector').click();
      const options=page.locator('.ant-select-dropdown:visible .ant-select-item-option-content');
      await options.filter({hasText:part}).click();
    };
    const action=async(work,name)=>{
      const response=page.waitForResponse(r=>r.url().endsWith('/v2/actions')&&r.request().postDataJSON()?.action===name);
      await work();const value=await response;return {response:value,body:await value.json(),request:value.request().postDataJSON()};
    };
    const command=async(name,payload,confirmed=false)=>{
      const context=await(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId='+prepared.accountId)).json();
      const canonical=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonical).join(',')+']'
        :'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
      return page.request.post(base+'/api/v1/platform-workflow/v2/actions',{headers:{Origin:base},data:{schemaVersion:'fams.account-command.v2',
        accountId:prepared.accountId,action:name,payload,payloadSha256:createHash('sha256').update(canonical(payload)).digest('hex'),
        idempotencyKey:randomUUID(),expectedSnapshotVersion:context.context.snapshotVersion,expectedSliceVersion:context.context.sliceVersion,
        confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}});
    };
    for(let i=1;i<=2;i++){
      await editor().getByRole('button',{name:'添加过渡步骤',exact:true}).click();
      await choose(`步骤 ${i} 类型`,'策略整份计划');
      await choose(`步骤 ${i} 策略运行`,prepared.runs[0].runId);
      await choose(`步骤 ${i} 运行资金绑定`,prepared.runs[0].bindingId);
    }
    await editor().getByRole('textbox',{name:'过渡计划决定原因',exact:true}).fill('合成双实例一次性组批，非真实策略资格');
    const duplicate=await action(()=>editor().getByRole('button',{name:'预览过渡计划',exact:true}).click(),'previewTransitionPlan');
    assert.equal(duplicate.body.code,'DUPLICATE_PLAN_SOURCE');assert.equal((await state()).read.planHeadVersion,before.read.planHeadVersion);
    await choose('步骤 2 策略运行',prepared.runs[1].runId);await choose('步骤 2 运行资金绑定',prepared.runs[1].bindingId);
    const preview=await action(()=>editor().getByRole('button',{name:'预览过渡计划',exact:true}).click(),'previewTransitionPlan');
    assert.equal(preview.response.status(),200,JSON.stringify(preview.body));assert(preview.body.steps.every(s=>s.readiness==='ready'));
    assert.equal(new Set(preview.request.payload.selection.map(s=>s.instanceId)).size,2);
    await editor().getByTestId('sb-transition-plan-preview').waitFor();
    assert.equal(await editor().getByRole('checkbox').count(),2);assert.equal(await editor().getByRole('checkbox').first().isChecked(),false);
    await editor().getByRole('button',{name:'取消，不生效',exact:true}).click();
    const cancelled=await state();assert.deepEqual(cancelled.reservations,before.reservations);assert.equal(cancelled.planHash,before.planHash);
    const wrong=structuredClone(preview.request.payload);wrong.selection[1].instanceId=wrong.selection[0].instanceId;
    const wrongResponse=await command('previewTransitionPlan',wrong),wrongBody=await wrongResponse.json();assert.equal(wrongResponse.status(),200);
    assert(wrongBody.steps[1].blockers.includes('TRANSITION_RUN_IDENTITY_CHANGED'));
    const reject=await command('decideTransitionPlan',{draftId:wrongBody.draft.id,decision:'accept_subset',
      selectedStepIds:wrong.selection.map(s=>s.stepId),withdrawals:[],reason:'合成错实例反控'},true);
    assert.notEqual(reject.status(),200);assert.deepEqual((await state()).reservations,before.reservations);
    const expired=await page.request.post(base+'/__synthetic/functional-clock',{data:{expired:true}});assert.equal(expired.status(),200);
    try{
      const response=await command('previewTransitionPlan',preview.request.payload),value=await response.json();assert.equal(response.status(),200);
      assert(value.steps.every(s=>s.readiness!=='ready'));
      const denied=await command('decideTransitionPlan',{draftId:value.draft.id,decision:'accept_subset',
        selectedStepIds:preview.request.payload.selection.map(s=>s.stepId),withdrawals:[],reason:'合成过期反控'},true);
      assert.notEqual(denied.status(),200);assert.deepEqual((await state()).reservations,before.reservations);
    }finally{await page.request.post(base+'/__synthetic/functional-clock',{data:{expired:false}})}
    const ready=await action(()=>editor().getByRole('button',{name:'预览过渡计划',exact:true}).click(),'previewTransitionPlan');
    assert.equal(ready.response.status(),200,JSON.stringify(ready.body));assert(ready.body.steps.every(s=>s.readiness==='ready'));
    for(const box of await editor().getByRole('checkbox').all())await box.check();
    const accepted=await action(()=>editor().getByRole('button',{name:'确认所选过渡步骤',exact:true}).click(),'decideTransitionPlan');
    assert.equal(accepted.response.status(),200,JSON.stringify(accepted.body));
    const after=await state();assert.equal(after.reservations.length,2);assert.equal(new Set(after.reservations.map(r=>r.instanceId)).size,2);
    assert.equal(after.reservations.reduce((n,r)=>n+Number(r.remainingCash),0),60);assert.equal(after.read.planHeadVersion,before.read.planHeadVersion+1);
    assert.deepEqual(after.read.current,before.read.current);assert.equal(after.otherAccountHash,before.otherAccountHash);
    const replay=await page.request.post(base+'/api/v1/platform-workflow/v2/actions',{headers:{Origin:base},data:accepted.request});
    assert.equal(replay.status(),200,await replay.text());assert.deepEqual(await replay.json(),accepted.body);assert.equal((await state()).planHash,after.planHash);
    const file='functional-two-run-accepted.png';await panel.screenshot({path:'/work/results/ui/'+file,animations:'disabled'});screenshots.push(file);
  });
  if(functionalOnly)await check('SB-UI-TRANSITION functional actual partial fill settlement updates comparison without rewriting plan',async()=>{
    const before=await(await page.request.get(base+'/__synthetic/functional-group-state')).json();
    const original=before.read.comparison.rows.find(r=>r.budgetKey==='industry_etf_rotation_cn');assert.equal(original.currentAmount,'60');assert.equal(original.differenceAmount,'40');
    const response=await page.request.post(base+'/__synthetic/functional-partial-fill',{data:{}});assert.equal(response.status(),200,await response.text());
    const value=await response.json();assert.equal(value.inputKind,'synthetic_engineering_controls_only');assert.equal(value.planUnchanged,true);
    const row=value.read.comparison.rows.find(r=>r.budgetKey==='industry_etf_rotation_cn');assert.equal(row.currentAmount,'72');assert.equal(row.differenceAmount,'28');
    assert(value.read.snapshotVersion>before.read.snapshotVersion);assert.equal(value.read.current.holdings[0].quantity,'12');assert.equal(value.read.current.cash.availableAmount,'88');
    await page.goto(base+'/positions?accountId=account-b');await root().getByTestId('sb-transition-comparison').getByText('待增加 28',{exact:true}).waitFor();
    const file='functional-post-partial-fill-comparison.png';await root().getByTestId('sb-transition-panel').screenshot({path:'/work/results/ui/'+file,animations:'disabled'});screenshots.push(file);
  });
  if(transitionOnly)await check('SB-UI-TRANSITION funding binding ordinary choice preview cancel confirm and readback',async()=>{
    const setup=await page.request.post(base+'/__synthetic/prepare-funding-binding-choice',{data:{}})
    assert.equal(setup.status(),200,await setup.text());const prepared=await setup.json()
    assert.equal(prepared.inputKind,'synthetic_engineering_controls_only');assert.equal(prepared.investmentCapacityGranted,false)
    await page.goto(base+'/positions?accountId='+prepared.accountId)
    const panel=root().getByTestId('sb-transition-panel')
    await panel.getByRole('heading',{name:'当前事实',exact:true}).waitFor()
    await panel.getByText('配置账户过渡政策',{exact:true}).click()
    const editor=panel.getByTestId('sb-transition-policy-editor'),field=editor.getByRole('combobox',{name:'建议与资金来源',exact:true})
    await field.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ant-select ")][1]').locator('.ant-select-selector').click()
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText(prepared.label,{exact:true}).click()
    await editor.getByRole('button',{name:'添加资金绑定',exact:true}).click()
    const read=async()=>{const response=await page.request.get(base+'/api/v1/platform-workflow/v2/transition?accountId='+prepared.accountId)
      assert.equal(response.status(),200,await response.text());return response.json()}
    const before=await read()
    await editor.getByRole('button',{name:'预览账户过渡政策',exact:true}).click()
    await editor.getByTestId('sb-transition-policy-preview').waitFor()
    await editor.getByRole('button',{name:'取消政策预览，不生效',exact:true}).click()
    assert.deepEqual((await read()).policy,before.policy,'binding preview/cancel changes no confirmed policy')
    await editor.getByRole('button',{name:'预览账户过渡政策',exact:true}).click()
    await editor.getByTestId('sb-transition-policy-preview').waitFor()
    const response=page.waitForResponse(r=>r.url().endsWith('/v2/actions')&&r.request().postDataJSON()?.action==='confirmTransitionPolicy')
    await editor.getByRole('button',{name:'确认账户过渡政策',exact:true}).click()
    const confirmed=await response;assert.equal(confirmed.status(),200,await confirmed.text())
    const result=await read(),bindings=result.policy.policy.runFundingBindings
    assert.equal(result.policyVersion,prepared.policyVersion+1)
    assert.equal(bindings.filter(row=>row.bindingId===prepared.bindingId&&row.runId===prepared.runId).length,1)
    assert.deepEqual(result.current,before.current,'policy binding does not transfer, spend or take over any shares')
    const proof='transition-funding-binding-confirmed.png';await panel.screenshot({path:'/work/results/ui/'+proof});screenshots.push(proof)
  })
  await check('SB-UI-TRANSITION original account read model, persisted history, widths and stale-scope isolation',async()=>{
    await page.goto(base+'/positions');await root().waitFor({timeout:20000});await chooseAccount();
    const globalWorkflowHeader=page.getByTestId('global-workflow-map').locator('.ant-collapse-header').first();
    if(await globalWorkflowHeader.getAttribute('aria-expanded')==='true')await globalWorkflowHeader.click();
    const panel=()=>root().getByTestId('sb-transition-panel');
    await panel().getByRole('heading',{name:'当前事实',exact:true}).waitFor();
    for(const title of ['实施目标','最终目标'])await panel().getByRole('heading',{name:title,exact:true}).waitFor();
    const endpoint=path=>base+'/api/v1/platform-workflow/v2/'+path;
    const read=async()=>{const response=await page.request.get(endpoint('context?accountId=account-b'));assert.equal(response.status(),200);return response.json()};
    const selectOption=async(field,label)=>{
      const widget=field.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ant-select ")][1]');
      await widget.evaluate(element=>element.scrollIntoView({block:'center',behavior:'instant'}));
      await widget.locator('.ant-select-selector').click();
      const menuId=await field.getAttribute('aria-controls');assert.ok(menuId);
      const menu=page.locator('.ant-select-dropdown:visible').filter({has:page.locator(`[id="${menuId}"]`)});
      await menu.locator('.ant-select-item-option-content').getByText(label,{exact:true}).click();
      await menu.waitFor({state:'hidden'});
    };
    const readHistory=async()=>{
      const response=page.waitForResponse(reply=>new URL(reply.url()).pathname==='/api/v1/platform-workflow/v2/transition-history');
      void response.catch(()=>{});
      const button=panel().getByRole('button',{name:'读取过渡历史',exact:true});
      const geometry=await button.evaluate(async element=>{
        element.scrollIntoView({block:'center',behavior:'instant'});
        const frames=[];for(let n=0;n<4;n++){await new Promise(resolve=>requestAnimationFrame(resolve));const rect=element.getBoundingClientRect();
          const hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
          frames.push({left:rect.left,top:rect.top,width:rect.width,height:rect.height,hit:hit?.outerHTML.slice(0,240),
            hitInside:hit===element||element.contains(hit)})}return frames;
      });
      fs.appendFileSync('/work/results/transition-history-geometry.jsonl',JSON.stringify(geometry)+'\n');
      await button.click();
      const reply=await response;assert.equal(reply.status(),200,await reply.text());
      await page.waitForFunction(()=>{const element=document.querySelector('[data-testid="sb-transition-history"]');
        return element&&!element.querySelector('.ant-btn-loading')&&!element.querySelector('input[role="combobox"]:disabled')});
    };
    const before=await read();
    const canonical=value=>value===null||typeof value!=='object'?JSON.stringify(value):Array.isArray(value)
      ?'['+value.map(canonical).join(',')+']':'{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}';
    const digest=value=>createHash('sha256').update(canonical(value)).digest('hex');
    const command=async(action,payload,confirmed=false)=>{
      const current=await read();
      const response=await page.request.post(endpoint('actions'),{headers:{Origin:base},data:{schemaVersion:'fams.account-command.v2',
        accountId:'account-b',action,payload,payloadSha256:digest(payload),idempotencyKey:randomUUID(),
        expectedSnapshotVersion:current.context.snapshotVersion,expectedSliceVersion:current.context.sliceVersion,
        confirmation:confirmed?{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}:null}});
      assert.equal(response.status(),200,await response.text());return response.json();
    };
    const initial=await (await page.request.get(endpoint('transition?accountId=account-b'))).json();
    // Small reproducer first: changing history type must keep the original read
    // control operable, before any policy, plan or financial event is created.
    await panel().getByText('过渡政策与执行历史',{exact:true}).click();
    for(const label of ['过渡计划','事实对账','过渡政策']){
      await selectOption(panel().getByRole('combobox',{name:'过渡历史类型',exact:true}),label);
      await readHistory();
    }
    assert.deepEqual((await read()).context,before.context,'history-type changes are read-only');
    await panel().getByText('过渡政策与执行历史',{exact:true}).click();
    const source={sourceRef:'synthetic-ui-transition',sourceSha256:digest('synthetic-ui-transition'),rowId:'ui-row',asOf:'2026-11-22T11:00:00Z'};
    const policy={schemaVersion:'fams.transition-policy.v1',mode:'transition',selectedStage:'synthetic-ui-implementation',
      templateRefs:[],scope:[],releaseRules:[],fundingBatches:[],runFundingBindings:[],
      targets:[{layer:'implementation',budgetKey:'permanent_portfolio',currency:'CNY',amount:'10',priority:0,weightPercent:null},
        {layer:'terminal',budgetKey:'permanent_portfolio',currency:'CNY',amount:'20',priority:0,weightPercent:null}],
      cashBufferAmount:null,completionTolerance:null,rules:[],effectiveFrom:'2026-11-21T00:00:00Z',validUntil:'2026-11-23T00:00:00Z',...source};
    await panel().getByText('配置账户过渡政策',{exact:true}).click();
    const policyEditor=()=>panel().getByTestId('sb-transition-policy-editor');
    await policyEditor().getByRole('textbox',{name:'过渡政策实施安排',exact:true}).fill(policy.selectedStage);
    await policyEditor().getByRole('textbox',{name:'过渡政策生效时间',exact:true}).fill(policy.effectiveFrom);
    await policyEditor().getByRole('textbox',{name:'过渡政策有效至',exact:true}).fill(policy.validUntil);
    for(const [field,label]of [['sourceRef','来源引用'],['sourceSha256','来源SHA-256'],['rowId','来源行编号'],['asOf','来源事实时点']])
      await policyEditor().getByRole('textbox',{name:'过渡政策'+label,exact:true}).fill(source[field]);
    await policyEditor().getByText('跨账户到账资金绑定',{exact:true}).click();
    const importedBindings=policyEditor().getByRole('textbox',{name:'过渡政策跨账户到账资金绑定',exact:true});
    await importedBindings.fill('{}');
    await policyEditor().getByRole('button',{name:'预览账户过渡政策',exact:true}).click();
    await policyEditor().getByText('跨账户到账资金绑定必须为数组',{exact:true}).waitFor();
    assert.equal((await(await page.request.get(endpoint('transition?accountId=account-b'))).json()).policyVersion,initial.policyVersion);
    await importedBindings.fill('[]');
    for(const [index,row]of policy.targets.entries()){
      await policyEditor().getByRole('button',{name:'添加过渡目标',exact:true}).click();
      await policyEditor().getByRole('textbox',{name:`过渡目标 ${index+1} 金额`,exact:true}).fill(row.amount);
      if(row.layer==='terminal'){
        const select=policyEditor().getByRole('combobox',{name:`过渡目标 ${index+1} 层次`,exact:true});
        await select.focus();await select.press('ArrowDown');
        await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('最终目标',{exact:true}).click();
      }
    }
    await policyEditor().getByRole('button',{name:'预览账户过渡政策',exact:true}).click();
    await policyEditor().getByTestId('sb-transition-policy-preview').waitFor();
    const previewOnly=await (await page.request.get(endpoint('transition?accountId=account-b'))).json();
    assert.equal(previewOnly.policyVersion,initial.policyVersion);assert.equal(previewOnly.policy,null);
    assert.deepEqual((await read()).context.snapshot,before.context.snapshot);
    await policyEditor().getByRole('button',{name:'取消政策预览，不生效',exact:true}).click();
    assert.equal((await (await page.request.get(endpoint('transition?accountId=account-b'))).json()).policyVersion,initial.policyVersion);
    await policyEditor().getByRole('button',{name:'预览账户过渡政策',exact:true}).click();
    await policyEditor().getByTestId('sb-transition-policy-preview').waitFor();
    const confirmation=page.waitForResponse(response=>response.url().endsWith('/api/v1/platform-workflow/v2/actions')
      &&response.request().method()==='POST'&&response.request().postDataJSON()?.action==='confirmTransitionPolicy');
    await policyEditor().getByRole('button',{name:'确认账户过渡政策',exact:true}).click();
    const receipt=await confirmation;assert.equal(receipt.status(),200,await receipt.text());const confirmed=await receipt.json();
    await panel().getByText('synthetic-ui-implementation',{exact:true}).waitFor();
    await panel().getByTestId('sb-transition-layers').getByText('10 CNY',{exact:true}).waitFor();
    await panel().getByTestId('sb-transition-layers').getByText('20 CNY',{exact:true}).waitFor();
    const after=await read();assert.deepEqual(after.context.snapshot,before.context.snapshot);
    await panel().getByText('编制与确认过渡计划',{exact:true}).click();
    const editor=()=>panel().getByTestId('sb-transition-editor');
    await editor().getByRole('button',{name:'添加过渡步骤',exact:true}).click();
    await editor().getByRole('textbox',{name:'步骤 1 意向金额',exact:true}).fill('5');
    await editor().getByRole('textbox',{name:'过渡计划决定原因',exact:true}).fill('synthetic-ui-selected-intent');
    await editor().getByRole('button',{name:'预览过渡计划',exact:true}).click();
    await editor().getByTestId('sb-transition-plan-preview').waitFor();
    assert.equal(await page.getByRole('dialog').count(),0,'transition preview must not enter old generic confirmation');
    assert.equal(await editor().getByRole('checkbox').isChecked(),false,'preview never auto-selects acceptance');
    assert.equal(await editor().getByRole('button',{name:'确认所选过渡步骤',exact:true}).isDisabled(),true);
    const previewState=await (await page.request.get(endpoint('transition?accountId=account-b'))).json();
    assert.equal(previewState.planHeadVersion,0,'preview creates no accepted plan or obligation');
    assert.equal(previewState.obligations.length,0);
    await editor().getByRole('button',{name:'取消，不生效',exact:true}).click();
    assert.equal((await (await page.request.get(endpoint('transition?accountId=account-b'))).json()).planHeadVersion,0);
    await editor().getByRole('button',{name:'预览过渡计划',exact:true}).click();
    await editor().getByRole('checkbox').check();
    await editor().getByRole('button',{name:'确认所选过渡步骤',exact:true}).click();
    await page.waitForFunction(async url=>{const response=await fetch(url,{credentials:'same-origin'});if(!response.ok)return false;
      const value=await response.json();return value.planHeadVersion===1},endpoint('transition?accountId=account-b'));
    await panel().getByRole('heading',{name:'当前事实',exact:true}).waitFor();
    const committedResponse=await page.request.get(endpoint('transition?accountId=account-b'));
    assert.equal(committedResponse.status(),200,await committedResponse.text());const committed=await committedResponse.json();
    assert.equal(committed.plans[0].steps[0].selection.amount,'5');assert.equal(committed.plans[0].selectedStepIds.length,1);
    assert.equal(committed.obligations.length,0,'funding intent is not a cash or sell reservation');
    assert.deepEqual((await read()).context.snapshot,before.context.snapshot,'intent acceptance never posts economic facts');
    await panel().getByText('过渡政策与执行历史',{exact:true}).click();
    await readHistory();
    await panel().getByRole('button',{name:confirmed.policy.id,exact:true}).click();
    await page.getByRole('dialog').getByText(confirmed.policy.id,{exact:true}).waitFor();
    await page.getByRole('dialog').getByRole('heading',{name:'实施与最终目标',exact:true}).waitFor();
    await page.getByRole('dialog').getByText('10 CNY / 未设权重',{exact:true}).waitFor();
    await page.getByRole('dialog').locator('.ant-modal-close').focus();
    await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'detached'});
    const historyType=panel().getByRole('combobox',{name:'过渡历史类型',exact:true});
    await selectOption(historyType,'过渡计划');
    await readHistory();
    await panel().getByRole('button',{name:committed.plans[0].id,exact:true}).click();
    await page.getByRole('dialog').getByRole('heading',{name:'形成时的步骤与依赖',exact:true}).waitFor();
    await page.getByRole('dialog').getByText('形成时条件满足',{exact:true}).waitFor();
    assert.equal(await page.getByRole('dialog').getByText('本次可确认',{exact:true}).count(),0);
    await page.getByRole('dialog').locator('.ant-modal-close').focus();await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({state:'detached'});
    // Real candidate API preparation, with labelled synthetic facts: leave two
    // shares unmanaged. The browser, not a seeded obligation, accepts the release.
    const owner=(await read()).transition.instances[0];assert.ok(owner?.instanceId);
    const assignmentContext=(await read()).context;
    const assignment=await command('previewAssignment',{...assignmentContext.assignment,
      allocations:assignmentContext.assignment.allocations.map(row=>({...row,instanceId:owner.instanceId,
        allocatedQuantity:'8',managedEffectiveFrom:assignmentContext.snapshot.asOf}))});
    await command('confirmAssignment',{draftId:assignment.draft.id},true);
    const updated=await (await page.request.get(endpoint('transition?accountId=account-b'))).json();
    const releaseRule={...source,ruleId:'synthetic-ui-release-rule',reasonType:'user_selected_release',holdingIds:['holding-1'],
      maximumQuantity:'2',limitPrice:null,minimumNetProfit:null};
    const updatedPolicy=await command('previewTransitionPolicy',{expectedModeVersion:updated.modeVersion,
      expectedTransitionPolicyVersion:updated.policyVersion,policy:{...updated.policy.policy,
        scope:[{holdingId:'holding-1',roleId:null}],releaseRules:[releaseRule]}});
    await command('confirmTransitionPolicy',{draftId:updatedPolicy.draft.id},true);
    await page.reload();await root().waitFor();await chooseAccount();await panel().getByRole('heading',{name:'当前事实',exact:true}).waitFor();
    await panel().getByText('编制与确认过渡计划',{exact:true}).click();
    await editor().getByRole('button',{name:'添加过渡步骤',exact:true}).click();
    await selectOption(editor().getByRole('combobox',{name:'步骤 1 类型',exact:true}),'释放存量');
    await selectOption(editor().getByRole('combobox',{name:'步骤 1 释放规则',exact:true}),'510300 · 未接管余量 · synthetic-ui-release-rule');
    await editor().getByRole('textbox',{name:'步骤 1 释放数量',exact:true}).fill('1');
    await editor().getByRole('textbox',{name:'过渡计划决定原因',exact:true}).fill('synthetic-ui-release-one-not-a-broker-order');
    await editor().getByRole('button',{name:'预览过渡计划',exact:true}).click();
    await editor().getByRole('checkbox').check();await editor().getByRole('button',{name:'确认所选过渡步骤',exact:true}).click();
    await page.waitForFunction(async url=>{const value=await(await fetch(url)).json();return value.obligations?.length===1},endpoint('transition?accountId=account-b'));
    await panel().getByText('当前计划 v2 · 执行义务 1',{exact:true}).waitFor();
    await panel().getByText('登记执行与核对账户事实',{exact:true}).click();
    const reconcile=()=>panel().getByTestId('sb-transition-reconciliation-editor');
    const eventContext=await read(),obligation=(await(await page.request.get(endpoint('transition?accountId=account-b'))).json()).obligations[0];
    assert.equal(await reconcile().getByRole('button',{name:'使用本次准备的资产快照',exact:true}).count(),0);
    for(const [index,eventType]of ['submitted','fill'].entries()){
      const n=index+1;await reconcile().getByRole('button',{name:'添加执行事件',exact:true}).click();
      await selectOption(reconcile().getByRole('combobox',{name:`对账事件 ${n} 义务`,exact:true}),`510300 · ${obligation.id} · v${obligation.version}`);
      if(eventType==='fill'){
        await selectOption(reconcile().getByRole('combobox',{name:`对账事件 ${n} 类型`,exact:true}),'实际成交');
      }
      const fields={'事件编号':'synthetic-ui-'+eventType,'券商命名空间':'synthetic-ui-broker','真实外部订单编号':'synthetic-ui-order',
        '实际发生时间':source.asOf,'原证据记录时间':source.asOf,'数量':'1','来源引用':'synthetic-ui-'+eventType,
        '来源SHA-256':digest('synthetic-ui-'+eventType),'来源行编号':'ui-'+eventType,'来源事实时点':source.asOf,
        ...(eventType==='fill'?{'外部事实编号':'synthetic-ui-broker-fill','gross':'6','fee':'0','tax':'0','net':'6'}:{})};
      for(const [label,value]of Object.entries(fields))await reconcile().getByRole('textbox',{name:`对账事件 ${n} ${label}`,exact:true}).fill(value);
    }
    await reconcile().getByRole('textbox',{name:'对账事件 2 数量',exact:true}).fill('0');
    await reconcile().getByRole('button',{name:'预览执行与事实对账',exact:true}).click();
    await reconcile().getByText('数量必须大于零',{exact:true}).waitFor();
    assert.deepEqual((await read()).context,eventContext.context,'invalid quantities never post facts or events');
    await reconcile().getByRole('textbox',{name:'对账事件 2 数量',exact:true}).fill('1');
    await reconcile().getByRole('button',{name:'预览执行与事实对账',exact:true}).click();
    await reconcile().getByTestId('sb-transition-reconciliation-preview').waitFor();
    await reconcile().getByText('只登记证据：不改变持仓与余额',{exact:true}).waitFor();
    assert.equal(await page.getByRole('dialog').count(),0);
    assert.deepEqual((await read()).context,eventContext.context);
    assert.equal((await(await page.request.get(endpoint('transition?accountId=account-b'))).json()).obligations[0].events.length,0);
    await reconcile().getByRole('button',{name:'取消对账预览，不生效',exact:true}).click();
    assert.equal((await(await page.request.get(endpoint('transition?accountId=account-b'))).json()).obligations[0].version,obligation.version);
    await reconcile().getByRole('button',{name:'预览执行与事实对账',exact:true}).click();
    const reconciledResponse=page.waitForResponse(response=>response.url().endsWith('/api/v1/platform-workflow/v2/actions')
      &&response.request().postDataJSON()?.action==='confirmTransitionReconciliation');
    await reconcile().getByRole('button',{name:'确认执行与事实对账',exact:true}).click();
    const reconciliationReply=await reconciledResponse;assert.equal(reconciliationReply.status(),200,await reconciliationReply.text());
    const reconciliation=await reconciliationReply.json();assert.equal(reconciliation.economicEffect,'none');
    await page.waitForFunction(version=>document.querySelector('[data-testid="sb-transition-panel"]')?.getAttribute('data-obligation-set-version')===String(version),
      reconciliation.context.transitionManagement.obligationSetVersion);
    const eventRead=await(await page.request.get(endpoint('transition?accountId=account-b'))).json();
    assert.equal(eventRead.obligations[0].events.length,2);assert.equal(eventRead.obligations[0].progress.uncoveredFillQuantity,'1');
    assert.deepEqual((await read()).context.snapshot,eventContext.context.snapshot,'event-only confirmation cannot add cash or subtract holdings');
    await panel().getByText('过渡政策与执行历史',{exact:true}).click();
    await selectOption(panel().getByRole('combobox',{name:'过渡历史类型',exact:true}),'事实对账');
    await readHistory();
    await panel().getByRole('button',{name:reconciliation.reconciliation.id,exact:true}).click();
    await page.getByRole('dialog').getByText('确认内容与收据摘要一致',{exact:true}).waitFor();
    await page.getByRole('dialog').getByText('synthetic-ui-broker-fill',{exact:true}).waitFor();
    await page.getByRole('dialog').locator('.ant-modal-close').focus();await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({state:'detached'});
    // A new source snapshot covers the same fill once. No settlement or reusable
    // released-funding claim is manufactured by this UI control.
    await panel().getByText('登记执行与核对账户事实',{exact:true}).click();
    await selectOption(reconcile().getByRole('combobox',{name:'对账处理方式',exact:true}),'以新来源快照统一核对');
    assert.equal(await reconcile().getByRole('button',{name:'使用本次准备的资产快照',exact:true}).isDisabled(),true,'no prepared snapshot is invented');
    const nextSnapshot=structuredClone(eventContext.context.snapshot);nextSnapshot.snapshotId='synthetic-ui-covered-snapshot';
    nextSnapshot.sourceSetSha256=digest('synthetic-ui-covered-snapshot');nextSnapshot.holdings[0].quantity='9';
    nextSnapshot.holdings[0].sellableQuantity='9';nextSnapshot.cash.inTransitAmount='6';
    await reconcile().getByRole('textbox',{name:'对账新来源快照',exact:true}).fill(JSON.stringify(nextSnapshot));
    await reconcile().getByRole('textbox',{name:'对账完整性覆盖依据',exact:true}).fill('synthetic-ui-full-coverage');
    await reconcile().getByRole('checkbox',{name:'持仓完整性已核对',exact:true}).check();
    await reconcile().getByRole('checkbox',{name:'委托完整性已核对',exact:true}).check();
    await reconcile().getByText('覆盖、现金证明与跨账户事实',{exact:true}).click();
    const fill=eventRead.obligations[0].events.find(row=>row.eventType==='fill');
    const fillCoverage={kind:'included_fill',obligationId:obligation.id,legId:obligation.releaseLegId,
      expectedVersion:eventRead.obligations[0].version,snapshotId:nextSnapshot.snapshotId,eventId:fill.eventId,fillId:fill.brokerExecutionId,
      orderKey:digest([fill.brokerNamespace,fill.market,fill.brokerOrderId]),quantity:'1',gross:'6',fee:'0',tax:'0',net:'6',
      includedInHolding:true,cashLocation:'inTransit',source:{...source,sourceRef:'synthetic-ui-covered-fill',rowId:'ui-covered-fill'}};
    await reconcile().getByRole('textbox',{name:'对账过渡执行覆盖',exact:true}).fill(JSON.stringify([fillCoverage]));
    await reconcile().getByRole('button',{name:'预览执行与事实对账',exact:true}).click();
    await reconcile().getByTestId('sb-transition-reconciliation-preview').waitFor();
    assert.deepEqual((await read()).context.snapshot,eventContext.context.snapshot,'snapshot preview is not financial posting');
    await reconcile().getByRole('button',{name:'确认执行与事实对账',exact:true}).click();
    await page.waitForFunction(async url=>{const value=await(await fetch(url)).json();return value.context.snapshot?.snapshotId==='synthetic-ui-covered-snapshot'},endpoint('context?accountId=account-b'));
    const covered=await read();assert.equal(covered.context.snapshot.holdings[0].quantity,'9');
    assert.equal(covered.context.snapshot.cash.inTransitAmount,'6');assert.equal(covered.context.snapshot.cash.availableAmount,eventContext.context.snapshot.cash.availableAmount);
    assert.equal(covered.context.snapshotVersion,eventContext.context.snapshotVersion+1);
    const coveredTransition=await(await page.request.get(endpoint('transition?accountId=account-b'))).json();
    assert.equal(coveredTransition.obligations[0].progress.uncoveredFillQuantity,'0');
    await page.waitForFunction(version=>document.querySelector('[data-testid="sb-transition-panel"]')?.getAttribute('data-snapshot-version')===String(version),covered.context.snapshotVersion);
    await panel().getByText('登记执行与核对账户事实',{exact:true}).click();
    // The original settlement wire is entered through labelled fields, not JSON.
    // Evidence-only confirmation cannot turn an in-transit sale into bank cash.
    const beforeSettlement=await read();
    const currentObligation=(await(await page.request.get(endpoint('transition?accountId=account-b'))).json()).obligations[0];
    await reconcile().getByRole('button',{name:'添加执行事件',exact:true}).click();
    await selectOption(reconcile().getByRole('combobox',{name:'对账事件 1 义务',exact:true}),
      `510300 · ${currentObligation.id} · v${currentObligation.version}`);
    await selectOption(reconcile().getByRole('combobox',{name:'对账事件 1 类型',exact:true}),'结算到账');
    const settlementFields={'事件编号':'synthetic-ui-settled','券商命名空间':'synthetic-ui-broker',
      '真实外部订单编号':'synthetic-ui-order','实际发生时间':source.asOf,'原证据记录时间':source.asOf,
      '外部事实编号':'synthetic-ui-settlement','来源引用':'synthetic-ui-settled',
      '来源SHA-256':digest('synthetic-ui-settled'),'来源行编号':'ui-settled','来源事实时点':source.asOf};
    for(const [label,value]of Object.entries(settlementFields))
      await reconcile().getByRole('textbox',{name:`对账事件 1 ${label}`,exact:true}).fill(value);
    await reconcile().getByRole('button',{name:'预览执行与事实对账',exact:true}).click();
    await reconcile().getByText('请添加至少一个到账分项',{exact:true}).waitFor();
    await reconcile().getByRole('button',{name:'对账事件 1 添加到账分项',exact:true}).click();
    const partFields={'到账分项编号':'synthetic-ui-settlement-part','原成交编号':'synthetic-ui-broker-fill','数量':'1','总额':'6'};
    for(const [label,value]of Object.entries(partFields))
      await reconcile().getByRole('textbox',{name:`到账分项 1-1 ${label}`,exact:true}).fill(value);
    await reconcile().getByRole('textbox',{name:'到账分项 1-1 数量',exact:true}).fill('0');
    await reconcile().getByRole('button',{name:'预览执行与事实对账',exact:true}).click();
    await reconcile().getByText('数量必须大于零',{exact:true}).waitFor();
    await reconcile().getByRole('textbox',{name:'到账分项 1-1 数量',exact:true}).fill('1');
    await reconcile().getByRole('button',{name:'对账事件 1 添加到账分项',exact:true}).click();
    await reconcile().getByRole('textbox',{name:'到账分项 1-2 到账分项编号',exact:true}).fill(partFields['到账分项编号']);
    await reconcile().getByRole('button',{name:'预览执行与事实对账',exact:true}).click();
    await reconcile().getByText('到账分项编号不能重复',{exact:true}).waitFor();
    await reconcile().getByRole('button',{name:'移除到账分项 1-2',exact:true}).click();
    const unknownPreviewResponse=page.waitForResponse(response=>response.url().endsWith('/api/v1/platform-workflow/v2/actions')
      &&response.request().postDataJSON()?.action==='previewTransitionReconciliation');
    await reconcile().getByRole('button',{name:'预览执行与事实对账',exact:true}).click();
    const unknownPreview=await unknownPreviewResponse;assert.equal(unknownPreview.status(),200,await unknownPreview.text());
    const unknownWire=unknownPreview.request().postDataJSON().payload.events[0].parts[0];
    assert.equal(unknownWire.fee,null);assert.equal(unknownWire.tax,null);assert.equal(unknownWire.net,null);
    await reconcile().getByTestId('sb-transition-reconciliation-preview').waitFor();
    const partPreview=reconcile().getByRole('table',{name:'到账预览 1',exact:true});
    await partPreview.getByText('synthetic-ui-settlement-part / synthetic-ui-broker-fill',{exact:true}).waitFor();
    assert.equal(await partPreview.getByText('未知',{exact:true}).count(),3);
    await reconcile().getByRole('button',{name:'取消对账预览，不生效',exact:true}).click();
    assert.deepEqual((await read()).context,beforeSettlement.context,'unknown-fee preview/cancel posts no facts');
    assert.equal((await(await page.request.get(endpoint('transition?accountId=account-b'))).json()).obligations[0].events.length,2);
    for(const [label,value]of Object.entries({'费用':'0','税费':'0','净额':'6'}))
      await reconcile().getByRole('textbox',{name:`到账分项 1-1 ${label}`,exact:true}).fill(value);
    await reconcile().getByRole('button',{name:'预览执行与事实对账',exact:true}).click();
    await reconcile().getByTestId('sb-transition-reconciliation-preview').waitFor();
    const settledReplyPromise=page.waitForResponse(response=>response.url().endsWith('/api/v1/platform-workflow/v2/actions')
      &&response.request().postDataJSON()?.action==='confirmTransitionReconciliation');
    await reconcile().getByRole('button',{name:'确认执行与事实对账',exact:true}).click();
    const settledReply=await settledReplyPromise;assert.equal(settledReply.status(),200,await settledReply.text());
    const settledReceipt=await settledReply.json();assert.equal(settledReceipt.economicEffect,'none');
    await page.waitForFunction(version=>document.querySelector('[data-testid="sb-transition-panel"]')?.getAttribute('data-obligation-set-version')===String(version),
      settledReceipt.context.transitionManagement.obligationSetVersion);
    assert.deepEqual((await read()).context.snapshot,beforeSettlement.context.snapshot,'settlement evidence alone never posts bank cash or holdings');
    const settledRead=await(await page.request.get(endpoint('transition?accountId=account-b'))).json();
    assert.equal(settledRead.obligations[0].events.length,3);
    assert.deepEqual(settledRead.obligations[0].events.find(row=>row.eventType==='settled').parts,[{
      settlementPartId:'synthetic-ui-settlement-part',fillId:'synthetic-ui-broker-fill',quantity:'1',gross:'6',fee:'0',tax:'0',net:'6'}]);
    await panel().getByText('过渡政策与执行历史',{exact:true}).click();
    await selectOption(panel().getByRole('combobox',{name:'过渡历史类型',exact:true}),'事实对账');await readHistory();
    await panel().getByRole('button',{name:settledReceipt.reconciliation.id,exact:true}).click();
    await page.getByRole('dialog').getByText('确认内容与收据摘要一致',{exact:true}).waitFor();
    await page.getByRole('dialog').getByText('synthetic-ui-settlement-part',{exact:false}).first().waitFor();
    const modalBody=page.getByRole('dialog').locator('.ant-modal-body');
    assert.equal(await modalBody.evaluate(element=>getComputedStyle(element).overflowY),'auto','long financial history has its own scroll surface');
    await page.getByRole('dialog').getByRole('heading',{name:'本次登记到账分项 · synthetic-ui-settlement',exact:true}).scrollIntoViewIfNeeded();
    await page.getByRole('dialog').screenshot({path:'/work/results/ui/transition-settlement-history.png',animations:'disabled'});
    screenshots.push('transition-settlement-history.png');
    await page.getByRole('dialog').locator('.ant-modal-close').focus();await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({state:'detached'});
    await panel().getByText('登记执行与核对账户事实',{exact:true}).click();
    // Leave the actual new form expanded in the responsive captures.
    await reconcile().getByRole('button',{name:'添加执行事件',exact:true}).click();
    await selectOption(reconcile().getByRole('combobox',{name:'对账事件 1 类型',exact:true}),'结算到账');
    await reconcile().getByRole('button',{name:'对账事件 1 添加到账分项',exact:true}).click();
    const workflowHeader=page.getByTestId('global-workflow-map').locator('.ant-collapse-header').first();
    if(await workflowHeader.getAttribute('aria-expanded')==='true')await workflowHeader.click();
    for(const width of [390,768,1440]){
      await page.setViewportSize({width,height:1400});
      await panel().evaluate(element=>element.scrollIntoView({block:'center'}));
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      try{
        await page.waitForFunction(expected=>{const element=document.querySelector('[data-testid="sb-transition-panel"]');
          const rect=element?.getBoundingClientRect();return innerWidth===expected&&rect&&rect.left>=-1&&rect.right<=innerWidth+1
            &&element.scrollWidth<=element.clientWidth+1},width,{timeout:3000});
      }finally{
        const layout=await panel().evaluate(element=>{const rect=element.getBoundingClientRect();return{viewport:innerWidth,viewportHeight:innerHeight,
          left:rect.left,right:rect.right,scrollWidth:element.scrollWidth,clientWidth:element.clientWidth,
          children:[...element.querySelectorAll('*')].map(child=>{const box=child.getBoundingClientRect();return{tag:child.tagName,
            className:child.className?.toString().slice(0,100),left:box.left,right:box.right,scrollWidth:child.scrollWidth,clientWidth:child.clientWidth}})
            .filter(child=>child.right>rect.right+1||child.scrollWidth>child.clientWidth+1).slice(0,15)}});
        fs.writeFileSync(`/work/results/transition-layout-${width}.json`,JSON.stringify(layout,null,2));
      }
      const screenshot=`transition-account-${width}.png`;await panel().screenshot({path:'/work/results/ui/'+screenshot,animations:'disabled'});screenshots.push(screenshot);
    }
    const bPattern='**/api/v1/platform-workflow/v2/transition?accountId=account-b';
    let release,arrived,finished;
    const gate=new Promise(resolve=>{release=resolve}),waiting=new Promise(resolve=>{arrived=resolve}),settled=new Promise(resolve=>{finished=resolve});
    await page.route(bPattern,async route=>{try{const response=await route.fetch();arrived();await gate;await route.fulfill({response}).catch(()=>{})}finally{finished()}});
    try{
      await panel().getByRole('button',{name:'刷新过渡计划',exact:true}).click();await waiting;
      await root().getByRole('combobox',{name:'账户',exact:true}).focus();
      await root().getByRole('combobox',{name:'账户',exact:true}).press('ArrowDown');
      await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('account-a',{exact:true}).click();
      await page.locator('[data-testid="sb-transition-panel"][data-account="account-a"]').getByRole('heading',{name:'当前事实',exact:true}).waitFor();
      release();await settled;
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.equal(await panel().getAttribute('data-account'),'account-a');
      assert.equal(await panel().getByText('synthetic-ui-implementation',{exact:true}).count(),0);
      assert.equal(await page.getByRole('dialog').count(),0);
    }finally{release();await page.unroute(bPattern)}
    const aPattern='**/api/v1/platform-workflow/v2/transition?accountId=account-a';
    await page.route(aPattern,async route=>{const response=await route.fetch(),value=await response.json();
      await route.fulfill({response,json:{...value,snapshotVersion:value.snapshotVersion+1}});});
    try{
      await panel().getByRole('button',{name:'刷新过渡计划',exact:true}).click();
      await panel().getByText('账户事实版本已变化，请刷新账户资料',{exact:true}).waitFor();
      assert.equal(await root().getAttribute('data-context-account'),'account-a');
      assert.equal(await panel().getByRole('heading',{name:'当前事实',exact:true}).count(),0,'inconsistent versions cannot be presented together');
    }finally{await page.unroute(aPattern)}
    await panel().getByRole('button',{name:'刷新过渡计划',exact:true}).click();
    await panel().getByRole('heading',{name:'当前事实',exact:true}).waitFor();
    await page.route(aPattern,async route=>{const response=await route.fetch(),value=await response.json();
      assert.equal('status'in value,false,'new account read model has no status field');
      await route.fulfill({response,json:{...value,executionBoundary:{...value.executionBoundary,canCreateOrder:true}}});});
    try{
      await panel().getByRole('button',{name:'刷新过渡计划',exact:true}).click();
      await root().getByText('过渡响应的交易边界不完整，已停止读取',{exact:true}).waitFor();
      assert.equal(await panel().count(),0,'invalid new read boundary clears strict workspace');
    }finally{await page.unroute(aPattern)}
    await root().getByRole('button',{name:'刷新账户',exact:true}).click();
    await panel().getByRole('heading',{name:'当前事实',exact:true}).waitFor();
    assert.equal(await panel().getAttribute('data-account'),'account-a');
    assert.equal(pageErrors.length,0,JSON.stringify(pageErrors));
  });
  if(transitionOnly&&!profitOnly)await check(`SB-UI-TRANSITION ${functionalOnly?'functional ':''}unselected proof expiry preserves unrelated editor and in-flight preview`,async()=>{
    const pattern='**/api/v1/platform-workflow/v2/transition?accountId=account-b',actions='**/api/v1/platform-workflow/v2/actions';
    let release=()=>{},arrived,finished;
    const waiting=new Promise(resolve=>{arrived=resolve}),gate=new Promise(resolve=>{release=resolve}),settled=new Promise(resolve=>{finished=resolve});
    if(!functionalClockInstalled){await page.clock.install({time:new Date()});functionalClockInstalled=true}
    await page.route(pattern,async route=>{
      const response=await route.fetch(),value=await response.json();
      const validUntil=new Date(Date.parse(value.fundingChoicesEvaluatedAt)+10000).toISOString();
      await route.fulfill({response,json:{...value,fundingChoices:[...(value.fundingChoices??[]),{
        id:'synthetic-unselected-proof',kind:'profit_release',holdingId:'holding-1',ruleId:'unused-proof',label:'未选证据',
        status:'ready',blockers:[],validUntil,lockedInput:null,summary:{},versions:{snapshotVersion:value.snapshotVersion,
          sliceVersion:value.sliceVersion,roleVersion:value.roleVersion,policyVersion:value.policyVersion,planHeadVersion:value.planHeadVersion}}]}});
    });
    const intercept=async route=>{
      if(route.request().postDataJSON()?.action!=='previewTransitionPlan'){await route.continue();return}
      try{const response=await route.fetch();arrived();await gate;await route.fulfill({response}).catch(()=>{})}finally{finished()}
    };
    await page.route(actions,intercept);
    try{
      await page.goto(base+'/positions?accountId=account-b');await root().waitFor();
      const panel=root().getByTestId('sb-transition-panel');await panel.getByRole('heading',{name:'当前事实',exact:true}).waitFor();
      await panel.getByTestId('sb-transition-comparison').waitFor();
      await panel.getByText('编制与确认过渡计划',{exact:true}).click();
      const editor=panel.getByTestId('sb-transition-editor');
      await editor.getByRole('button',{name:'添加过渡步骤',exact:true}).click();
      await editor.getByRole('textbox',{name:'步骤 1 意向金额',exact:true}).fill('5');
      await editor.getByRole('textbox',{name:'过渡计划决定原因',exact:true}).fill('保留无关意向与在途预览');
      await editor.getByRole('button',{name:'预览过渡计划',exact:true}).click();await waiting;
      await page.clock.fastForward(11000);
      release();await settled;
      await editor.getByTestId('sb-transition-plan-preview').waitFor();
      assert.equal(await editor.getByRole('textbox',{name:'过渡计划决定原因',exact:true}).inputValue(),'保留无关意向与在途预览');
      await editor.getByRole('button',{name:'取消，不生效',exact:true}).click();
      assert.equal(await editor.getByRole('textbox',{name:'步骤 1 意向金额',exact:true}).inputValue(),'5');
      assert.equal(await editor.getByText('所选获利证据已失效，原编辑步骤保留，请重新核验证据',{exact:true}).count(),0);
      const read=await(await page.request.get(base+'/api/v1/platform-workflow/v2/transition?accountId=account-b')).json();
      const target=read.comparison.rows.find(row=>row.layer==='implementation'&&row.budgetKey==='permanent_portfolio');
      if(functionalOnly){
        assert.equal(target.status,'comparable')
        const suggested=editor.getByTestId('sb-transition-next-actions').getByRole('button',{name:'预览下一步 next-'+target.id,exact:true});
        await suggested.click();
        const description=editor.getByTestId('sb-transition-plan-preview').getByRole('cell').filter({hasText:'永久组合 · 10 CNY'});
        await description.waitFor();assert.match(await description.innerText(),/当前 .*目标 .*差额 .*快照 .*估值 .*来源 [a-f0-9]{64}/);
        assert.equal(await editor.getByRole('checkbox').isChecked(),false,'a derived next step is never auto-confirmed');
        await editor.getByRole('button',{name:'取消，不生效',exact:true}).click();
      }else{
        assert.equal(target.differenceAmount,null);assert(target.blockers.includes('UNCONFIRMED_BUDGET_ATTRIBUTION'));
        assert(!read.nextActions.some(action=>action.selection?.kind==='funding_intent'),'missing attribution cannot create a precise derived intent');
      }
      assert.equal(await editor.getByRole('textbox',{name:'步骤 1 意向金额',exact:true}).inputValue(),'5');
      const screenshot='transition-unselected-proof-expiry-retained.png';
      await editor.screenshot({path:'/work/results/ui/'+screenshot,animations:'disabled'});screenshots.push(screenshot);
    }finally{release();await page.unroute(pattern);await page.unroute(actions,intercept);await page.clock.setSystemTime(new Date())}
  });
  if(functionalOnly)await check('SB-UI-TRANSITION functional selected profit proof expiry retains rows and rejects stale confirmation',async()=>{
    await page.request.post(base+'/__synthetic/functional-local-scope',{data:{restricted:false}});
    await page.goto(base+'/positions?accountId=account-d');await root().waitFor();
    const panel=root().getByTestId('sb-transition-panel'),editor=()=>panel.getByTestId('sb-transition-editor');
    await panel.getByRole('heading',{name:'当前事实',exact:true}).waitFor();
    const read=async()=>{const r=await page.request.get(base+'/api/v1/platform-workflow/v2/transition?accountId=account-d');assert.equal(r.status(),200,await r.text());return r.json()};
    const before=await read(),choice=before.fundingChoices.find(row=>row.status==='ready');assert.ok(choice);
    const choose=async(name,label)=>{
      const field=editor().getByRole('combobox',{name,exact:true});
      await field.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ant-select ")][1]').locator('.ant-select-selector').click();
      await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText(label,{exact:true}).click();
    };
    if(!functionalClockInstalled){await page.clock.install({time:new Date()});functionalClockInstalled=true}
    await panel.getByText('编制与确认过渡计划',{exact:true}).click();
    await editor().getByRole('button',{name:'添加过渡步骤',exact:true}).click();
    await choose('步骤 1 类型','释放存量');await choose('步骤 1 释放规则','510300 · 未接管余量 · ui-profit-rule');
    await choose('步骤 1 获利证据',choice.label);
    await editor().getByRole('textbox',{name:'过渡计划决定原因',exact:true}).fill('所选证据失效反控，保留编辑');
    const responsePromise=page.waitForResponse(r=>r.url().endsWith('/v2/actions')&&r.request().postDataJSON()?.action==='previewTransitionPlan');
    await editor().getByRole('button',{name:'预览过渡计划',exact:true}).click();
    const response=await responsePromise;assert.equal(response.status(),200,await response.text());const preview=await response.json();
    await editor().getByRole('checkbox').waitFor();
    try{
      await page.clock.fastForward(Math.max(0,Date.parse(choice.validUntil)-Date.parse(before.fundingChoicesEvaluatedAt))+1000);
      await editor().getByText('所选获利证据已失效，原编辑步骤保留，请重新核验证据',{exact:true}).waitFor();
      assert.equal(await editor().getByTestId('sb-transition-plan-preview').count(),0);
      assert.equal(await editor().getByRole('textbox',{name:'步骤 1 释放数量',exact:true}).inputValue(),'1');
      assert.equal(await editor().getByRole('textbox',{name:'过渡计划决定原因',exact:true}).inputValue(),'所选证据失效反控，保留编辑');
      const changed=await page.request.post(base+'/__synthetic/functional-clock',{data:{expired:true}});assert.equal(changed.status(),200);
      const payload={draftId:preview.draft.id,decision:'accept_subset',selectedStepIds:[choice.lockedInput.stepId],withdrawals:[],reason:'expired selected proof'};
      const canonical=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonical).join(',')+']'
        :'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
      const context=await(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-d')).json();
      const denied=await page.request.post(base+'/api/v1/platform-workflow/v2/actions',{headers:{Origin:base},data:{
        schemaVersion:'fams.account-command.v2',accountId:'account-d',action:'decideTransitionPlan',payload,
        payloadSha256:createHash('sha256').update(canonical(payload)).digest('hex'),idempotencyKey:randomUUID(),
        expectedSnapshotVersion:context.context.snapshotVersion,expectedSliceVersion:context.context.sliceVersion,
        confirmation:{confirmed:true,confirmationSource:'agent_reported',userEvidenceRef:null}}});
      assert.notEqual(denied.status(),200);const code=(await denied.json()).code;
      assert.match(code,/VERSION_CONFLICT|LOT_|PLAN_|TRANSITION_/);
      const after=await read();assert.equal(after.planHeadVersion,before.planHeadVersion);assert.equal(after.obligations.length,0);assert.deepEqual(after.current,before.current);
      const file='functional-selected-proof-expired.png';await editor().screenshot({path:'/work/results/ui/'+file,animations:'disabled'});screenshots.push(file);
    }finally{await page.request.post(base+'/__synthetic/functional-clock',{data:{expired:false}});await page.clock.setSystemTime(new Date())}
  });
  if(functionalOnly)await check('SB-UI-TRANSITION functional mixed preview expiry preserves independent selected subset',async()=>{
    if(!functionalClockInstalled){await page.clock.install({time:new Date()});functionalClockInstalled=true}
    await page.request.post(base+'/__synthetic/functional-local-scope',{data:{restricted:false}});
    const loadStarted=await page.evaluate(()=>Date.now());
    await page.goto(base+'/positions?accountId=account-d');await root().waitFor();
    const panel=root().getByTestId('sb-transition-panel'),editor=()=>panel.getByTestId('sb-transition-editor');
    await panel.getByRole('heading',{name:'当前事实',exact:true}).waitFor();
    const read=async()=>{const r=await page.request.get(base+'/api/v1/platform-workflow/v2/transition?accountId=account-d');assert.equal(r.status(),200,await r.text());return r.json()};
    const before=await read(),choice=before.fundingChoices.find(row=>row.status==='ready');assert.ok(choice);
    const loadFinished=await page.evaluate(()=>Date.now());
    const choose=async(name,label)=>{
      const field=editor().getByRole('combobox',{name,exact:true});
      await field.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ant-select ")][1]').locator('.ant-select-selector').click();
      await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText(label,{exact:true}).click();
    };
    await panel.getByText('编制与确认过渡计划',{exact:true}).click();
    await editor().getByRole('button',{name:'添加过渡步骤',exact:true}).click();
    await choose('步骤 1 类型','释放存量');await choose('步骤 1 释放规则','510300 · 未接管余量 · ui-profit-rule');
    await choose('步骤 1 获利证据',choice.label);
    await editor().getByRole('button',{name:'添加过渡步骤',exact:true}).click();
    await editor().getByRole('textbox',{name:'步骤 2 意向金额',exact:true}).fill('7');
    await editor().getByRole('textbox',{name:'过渡计划决定原因',exact:true}).fill('混合预览仅接受独立意向，不接受过期获利步骤');
    const actions='**/api/v1/platform-workflow/v2/actions';let release=()=>{},arrived;
    const waiting=new Promise(resolve=>{arrived=resolve}),gate=new Promise(resolve=>{release=resolve});
    let preview;
    const intercept=async route=>{
      if(route.request().postDataJSON()?.action!=='previewTransitionPlan'){await route.continue();return}
      const response=await route.fetch();assert.equal(response.status(),200,await response.text());preview=await response.json();
      arrived();await gate;await route.fulfill({response});
    };
    await page.route(actions,intercept);
    const elapsed=await page.evaluate(()=>Date.now())-loadStarted;
    await page.clock.fastForward(Math.max(0,Date.parse(choice.validUntil)-Date.parse(before.fundingChoicesEvaluatedAt)-elapsed-1000));
    await editor().getByRole('button',{name:'预览过渡计划',exact:true}).click();await waiting;
    await page.clock.fastForward(loadFinished-loadStarted+2000);
    release();await editor().getByTestId('sb-transition-plan-preview').waitFor();await page.unroute(actions,intercept);
    const independent=preview.steps.find(row=>row.selection.kind==='funding_intent');assert.ok(independent);
    const selected=editor().getByRole('checkbox',{name:'选入 '+independent.stepId,exact:true});await selected.check();
    try{
      await editor().getByText('证据已失效',{exact:true}).waitFor();
      assert.equal(await selected.isChecked(),true);assert.equal(await selected.isEnabled(),true);
      assert.equal(await editor().getByRole('checkbox',{name:'选入 '+choice.lockedInput.stepId,exact:true}).isDisabled(),true);
      await page.request.post(base+'/__synthetic/functional-clock',{data:{expired:true}});
      const accepted=page.waitForResponse(r=>r.url().endsWith('/v2/actions')&&r.request().postDataJSON()?.action==='decideTransitionPlan');
      await editor().getByRole('button',{name:'确认所选过渡步骤',exact:true}).click();
      const outcome=await accepted;assert.equal(outcome.status(),200,await outcome.text());
      const after=await read();assert.equal(after.planHeadVersion,before.planHeadVersion+1);
      assert.equal(after.obligations.length,before.obligations.length);assert.deepEqual(after.current,before.current);
      const plan=(await outcome.json()).plan;assert.deepEqual(plan.selectedStepIds,[independent.stepId]);
      const file='functional-mixed-expiry-independent-subset.png';await panel.screenshot({path:'/work/results/ui/'+file,animations:'disabled'});screenshots.push(file);
    }finally{release();await page.unroute(actions,intercept);await page.request.post(base+'/__synthetic/functional-clock',{data:{expired:false}});await page.clock.setSystemTime(new Date())}
  });
  if(functionalOnly)await check('SB-UI-TRANSITION functional restricted local event and unrelated withdrawal survive proof expiry',async()=>{
    await page.request.post(base+'/__synthetic/functional-local-scope',{data:{restricted:false}});
    const preparedReply=await page.request.post(base+'/__synthetic/functional-local-obligation',{data:{}});
    assert.equal(preparedReply.status(),200,await preparedReply.text());const prepared=await preparedReply.json();
    assert.equal(prepared.historySeed,'preconfirmed_synthetic_transfer_coverage_not_new_transfer');assert.ok(prepared.transferCoveragePartKey);
    const restricted=await page.request.post(base+'/__synthetic/functional-local-scope',{data:{restricted:true}});assert.equal(restricted.status(),200);
    const read=async()=>{const response=await page.request.get(base+'/api/v1/platform-workflow/v2/transition?accountId=account-d');assert.equal(response.status(),200,await response.text());return response.json()};
    const choose=async(locator,name,part)=>{
      const field=locator.getByRole('combobox',{name,exact:true});
      const select=field.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ant-select ")][1]');
      await select.locator('.ant-select-selector').click();
      await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').filter({hasText:part}).waitFor();
      await field.press('ArrowDown');await field.press('Enter');
      assert((await select.locator('.ant-select-selection-item').innerText()).includes(part));
    };
    const action=async(work,name)=>{
      const promise=page.waitForResponse(r=>r.url().endsWith('/v2/actions')&&r.request().postDataJSON()?.action===name);
      await work();const response=await promise;assert.equal(response.status(),200,await response.text());return response.json();
    };
    let release=()=>{},arrived,finished;
    const gate=new Promise(resolve=>{release=resolve}),waiting=new Promise(resolve=>{arrived=resolve}),settled=new Promise(resolve=>{finished=resolve});
    const pattern='**/api/v1/platform-workflow/v2/transition?accountId=account-d',actions='**/api/v1/platform-workflow/v2/actions';
    try{
      await page.goto(base+'/positions?accountId=account-d');await root().waitFor();
      const panel=()=>root().getByTestId('sb-transition-panel'),limited=()=>panel().getByTestId('sb-transition-restricted');
      await limited().waitFor();const initial=await read();assert.equal(initial.redaction.canonicalPayloadAvailable,false);
      assert.equal(initial.obligations.length,1);assert.equal(initial.obligations[0].progress.unsubmittedQuantity,'2');
      assert(!JSON.stringify(initial).includes('account-a'));assert.equal(await panel().getByTestId('sb-transition-policy-editor').count(),0);
      await limited().getByText('登记本账户执行与补证',{exact:true}).click();
      const reconcile=()=>limited().getByTestId('sb-transition-reconciliation-editor');
      const ownTransfer=initial.transferChoices.find(row=>row.lockedInput?.transferPartSelections?.includes(prepared.secondLocalSelector));
      assert.ok(ownTransfer);assert.equal(ownTransfer.status,'ready');assert.deepEqual(ownTransfer.lockedInput.transferPartSelections,[prepared.secondLocalSelector]);
      assert.equal(ownTransfer.lockedInput.transferParts.length,0);
      const fakePayload={snapshot:null,expectedObligationVersions:[],events:[],cashProof:null,transferParts:[],transferLinks:[],
        transferPartSelections:[createHash('sha256').update('not-an-authorized-own-selector').digest('hex')],
        coverage:{baselineSnapshotVersion:initial.snapshotVersion,sourceSetSha256:null,factCoverage:null,originalRows:[],transitionRows:[],externalChanges:[]}};
      const canonicalInput=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonicalInput).join(',')+']'
        :'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonicalInput(v[k])).join(',')+'}';
      const deniedSelector=await page.request.post(base+'/api/v1/platform-workflow/v2/actions',{headers:{Origin:base},data:{
        schemaVersion:'fams.account-command.v2',accountId:'account-d',action:'previewTransitionReconciliation',payload:fakePayload,
        payloadSha256:createHash('sha256').update(canonicalInput(fakePayload)).digest('hex'),idempotencyKey:randomUUID(),
        expectedSnapshotVersion:initial.snapshotVersion,expectedSliceVersion:initial.sliceVersion,confirmation:null}});
      assert.notEqual(deniedSelector.status(),200);assert.equal((await deniedSelector.json()).code,'TRANSFER_PART_SOURCE_REQUIRED');
      assert.deepEqual((await read()).current,initial.current);
      await choose(reconcile(),'转资事实与双方关联',ownTransfer.label);
      await reconcile().getByRole('button',{name:'预览执行与事实对账',exact:true}).click();
      await reconcile().getByTestId('sb-transition-reconciliation-preview').waitFor();
      assert(!await reconcile().getByTestId('sb-transition-reconciliation-preview').innerText().then(text=>text.includes('account-a')));
      await reconcile().getByRole('button',{name:'取消对账预览，不生效',exact:true}).click();
      await reconcile().getByRole('button',{name:'预览执行与事实对账',exact:true}).click();
      await reconcile().getByTestId('sb-transition-reconciliation-preview').waitFor();
      await action(()=>reconcile().getByRole('button',{name:'确认执行与事实对账',exact:true}).click(),'confirmTransitionReconciliation');
      const afterTransfer=await read();assert.deepEqual(afterTransfer.current,initial.current);
      assert.deepEqual(afterTransfer.sharedCash,initial.sharedCash,'single-side receipt cannot release existing cross-account protection');
      assert(!afterTransfer.transferChoices.some(row=>row.lockedInput?.transferPartSelections?.includes(prepared.secondLocalSelector)),
        'the confirmed own source is no longer offered as an unregistered part');
      const nextResponse=await page.request.post(base+'/__synthetic/functional-next-transfer',{data:{}});
      assert.equal(nextResponse.status(),200,await nextResponse.text());const nextInput=await nextResponse.json();
      await page.goto(base+'/assets?accountId=account-d');await root().waitFor();await limited().waitFor();
      const beforeCut=await read(),newChoice=beforeCut.transferChoices.find(row=>row.lockedInput?.transferPartSelections?.includes(nextInput.selector));
      assert(newChoice);assert.equal(newChoice.status,'ready');
      assert.deepEqual(newChoice.requiredSnapshot,{snapshotId:nextInput.snapshotId,sourceSetSha256:nextInput.sourceSetSha256});
      const intake=root().getByTestId('sb-facts-intake');
      await intake.locator('input[type="file"]').nth(1).setInputFiles({name:'synthetic-followup-transfer.json',mimeType:'application/json',
        buffer:Buffer.from(JSON.stringify(nextInput.receipt))});
      await intake.getByText(/^已载入：synthetic-followup-transfer\.png;receipt-sha256=/).waitFor();
      await limited().getByText('登记本账户执行与补证',{exact:true}).click();
      await choose(reconcile(),'转资事实与双方关联',newChoice.label);
      const snapshotField=reconcile().getByRole('textbox',{name:'对账新来源快照',exact:true});
      const newSnapshot=JSON.parse(await snapshotField.inputValue());assert.equal(newSnapshot.snapshotId,nextInput.snapshotId);
      await reconcile().getByRole('textbox',{name:'对账完整性覆盖依据',exact:true}).fill('synthetic-complete-followup-cut');
      await reconcile().getByRole('checkbox',{name:'持仓完整性已核对',exact:true}).check();
      await reconcile().getByRole('checkbox',{name:'委托完整性已核对',exact:true}).check();
      await reconcile().getByText('覆盖、现金证明与跨账户事实',{exact:true}).click();
      const obligation=beforeCut.obligations[0];
      await reconcile().getByRole('textbox',{name:'对账过渡执行覆盖',exact:true}).fill(JSON.stringify([{kind:'uncovered',
        obligationId:obligation.id,legId:obligation.releaseLegId,expectedVersion:obligation.version,snapshotId:newSnapshot.snapshotId,
        unsubmittedQuantity:'2',uncoveredOrders:[],uncoveredFillIds:[]} ]));
      await snapshotField.fill(JSON.stringify({...newSnapshot,sourceSetSha256:'f'.repeat(64)}));
      await reconcile().getByRole('button',{name:'预览执行与事实对账',exact:true}).click();
      await reconcile().getByText('请先载入与转资事实对应的新账户快照，不能用转资金额推算余额',{exact:true}).waitFor();
      assert.deepEqual((await read()).current,beforeCut.current);
      await reconcile().getByRole('button',{name:'使用本次准备的资产快照',exact:true}).click();
      const newCutPreviews=[];
      const previewNew=async()=>{
        const pending=page.waitForResponse(r=>r.url().endsWith('/v2/actions')&&r.request().postDataJSON()?.action==='previewTransitionReconciliation');
        await reconcile().getByRole('button',{name:'预览执行与事实对账',exact:true}).click();
        const response=await pending;assert.equal(response.status(),200,await response.text());
        const value=await response.json(),request=response.request().postDataJSON();
        assert.equal(value.draft.kind,'previewTransitionReconciliation');
        assert.equal(value.draft.payloadHash,createHash('sha256').update(canonicalInput(request.payload)).digest('hex'));
        assert.equal(value.requiredConfirmation.draftId,value.draft.id);assert.equal(value.requiredConfirmation.payloadHash,value.draft.payloadHash);
        assert.equal(value.draft.payload.snapshot.snapshotId,nextInput.snapshotId);
        assert.equal(value.draft.payload.snapshot.accountId,'account-d');
        assert.equal(value.draft.payload.snapshot.principalId,value.principalId);
        assert.equal(value.draft.payload.transferParts.length,0);assert.equal(value.draft.payload.transferLinks.length,0);
        assert(!JSON.stringify(value).includes('account-a'));await reconcile().getByTestId('sb-transition-reconciliation-preview').waitFor();
        newCutPreviews.push({draftId:value.draft.id,payloadHash:value.draft.payloadHash,hasContext:Object.hasOwn(value,'context'),
          redaction:value.redaction??null,snapshotId:value.draft.payload.snapshot.snapshotId,requiredConfirmation:value.requiredConfirmation});
        return {value,request};
      };
      const firstNew=await previewNew();
      const newBadPayload={...firstNew.request.payload,transferPartSelections:fakePayload.transferPartSelections};
      const badNew=await page.request.post(base+'/api/v1/platform-workflow/v2/actions',{headers:{Origin:base},data:{...firstNew.request,
        payload:newBadPayload,payloadSha256:createHash('sha256').update(canonicalInput(newBadPayload)).digest('hex'),idempotencyKey:randomUUID()}});
      assert.notEqual(badNew.status(),200);assert.equal((await badNew.json()).code,'TRANSFER_PART_SOURCE_REQUIRED');
      await reconcile().getByRole('button',{name:'取消对账预览，不生效',exact:true}).click();
      assert.deepEqual((await read()).current,beforeCut.current,'cancel never posts a new snapshot or incoming credit');
      await previewNew();
      await page.request.post(base+'/__synthetic/functional-next-transfer-expiry',{data:{expired:true}});
      const staleReply=page.waitForResponse(r=>r.url().endsWith('/v2/actions')&&r.request().postDataJSON()?.action==='confirmTransitionReconciliation');
      await reconcile().getByRole('button',{name:'确认执行与事实对账',exact:true}).click();
      const staleResult=await staleReply;assert.equal(staleResult.status(),409,await staleResult.text());
      assert.equal((await staleResult.json()).code,'TRANSFER_PART_SOURCE_REQUIRED');assert.deepEqual((await read()).current,beforeCut.current);
      await page.request.post(base+'/__synthetic/functional-next-transfer-expiry',{data:{expired:false}});
      await reconcile().getByRole('button',{name:'取消对账预览，不生效',exact:true}).click();
      await previewNew();
      const newFile='functional-covered-account-new-cut-preview.png';
      await reconcile().getByTestId('sb-transition-reconciliation-preview').screenshot({path:'/work/results/ui/'+newFile,animations:'disabled'});screenshots.push(newFile);
      const newConfirmation=page.waitForResponse(r=>r.url().endsWith('/v2/actions')&&r.request().postDataJSON()?.action==='confirmTransitionReconciliation');
      await reconcile().getByRole('button',{name:'确认执行与事实对账',exact:true}).click();
      const confirmedCut=await newConfirmation;assert.equal(confirmedCut.status(),200,await confirmedCut.text());
      const confirmedRequest=confirmedCut.request().postDataJSON(),confirmedReply=await confirmedCut.json();assert(!JSON.stringify(confirmedReply).includes('account-a'));
      const afterCut=await read();assert.equal(afterCut.snapshotVersion,beforeCut.snapshotVersion+1);
      assert.equal(afterCut.current.cash.availableAmount,'101','authoritative balance is installed once, not plus another credit');
      assert.equal(afterCut.current.holdings[0].quantity,beforeCut.current.holdings[0].quantity);
      assert.equal(afterCut.sharedCash.transitionProtectedAmount,'3','two unresolved old debits and the new unpaired credit remain protected');
      assert.equal(afterCut.sharedCash.usableForTransition,'98');
      assert(!afterCut.transferChoices.some(row=>row.lockedInput?.transferPartSelections?.includes(nextInput.selector)));
      const replayed=await page.request.post(base+'/api/v1/platform-workflow/v2/actions',{headers:{Origin:base},data:confirmedRequest});
      assert.equal(replayed.status(),200,await replayed.text());assert.equal((await read()).snapshotVersion,afterCut.snapshotVersion);
      fs.writeFileSync('/work/results/functional-covered-new-cut-evidence.json',JSON.stringify({inputKind:'synthetic_engineering_controls_only',
        originalApp:true,realCandidateApi:true,previews:newCutPreviews,baselineSnapshotVersion:beforeCut.snapshotVersion,
        resultSnapshotVersion:afterCut.snapshotVersion,bankBefore:beforeCut.current.cash.availableAmount,bankAfter:afterCut.current.cash.availableAmount,
        protectedAfter:afterCut.sharedCash.transitionProtectedAmount,usableAfter:afterCut.sharedCash.usableForTransition,
        wrongSnapshotRejected:true,fakeSelectorRejected:true,expiredSourceRejected:true,cancelHasNoEconomicEffect:true,replayHasNoEconomicEffect:true},null,2));
      const workingCurrent=afterCut.current;
      await page.goto(base+'/positions?accountId=account-d');await root().waitFor();
      await limited().waitFor();await limited().getByText('登记本账户执行与补证',{exact:true}).click();
      await reconcile().getByRole('button',{name:'添加执行事件',exact:true}).click();await choose(reconcile(),'对账事件 1 义务',prepared.obligationId);
      const stamp=initial.fundingChoicesEvaluatedAt,fields={'事件编号':'synthetic-local-submit','券商命名空间':'synthetic-functional-broker',
        '真实外部订单编号':'synthetic-local-order','实际发生时间':stamp,'原证据记录时间':stamp,'数量':'1',
        '来源引用':'synthetic-functional-submit','来源SHA-256':createHash('sha256').update('synthetic-functional-submit').digest('hex'),'来源行编号':'local-submit','来源事实时点':stamp};
      for(const [name,value]of Object.entries(fields))await reconcile().getByRole('textbox',{name:'对账事件 1 '+name,exact:true}).fill(value);
      await reconcile().getByRole('button',{name:'预览执行与事实对账',exact:true}).click();await reconcile().getByTestId('sb-transition-reconciliation-preview').waitFor();
      assert.equal((await read()).obligations[0].events.length,0,'preview does not post the local event');
      await reconcile().getByRole('button',{name:'取消对账预览，不生效',exact:true}).click();
      await reconcile().getByRole('button',{name:'预览执行与事实对账',exact:true}).click();await reconcile().getByTestId('sb-transition-reconciliation-preview').waitFor();
      await action(()=>reconcile().getByRole('button',{name:'确认执行与事实对账',exact:true}).click(),'confirmTransitionReconciliation');
      await limited().waitFor();const submitted=await read();assert.equal(submitted.obligations[0].events.length,1);assert.deepEqual(submitted.current,workingCurrent);
      assert.equal(submitted.obligations[0].progress.unsubmittedQuantity,'1');
      await page.route(pattern,async route=>{const response=await route.fetch(),value=await response.json();
        await route.fulfill({response,json:{...value,fundingChoices:[{id:'unused-local-proof',kind:'profit_release',holdingId:'holding-1',ruleId:'unused',label:'未选证据',
          status:'ready',lockedInput:null,blockers:[],summary:{},versions:{},validUntil:new Date(Date.parse(value.fundingChoicesEvaluatedAt)+10000).toISOString()}]}})});
      await page.goto(base+'/positions?accountId=account-d');await limited().waitFor();
      await limited().getByText('撤回本账户未提交义务',{exact:true}).click();const editor=()=>limited().getByTestId('sb-transition-editor');
      await choose(editor(),'待撤回过渡义务',prepared.obligationId);
      await editor().getByRole('textbox',{name:'过渡撤回数量',exact:true}).fill('1');
      await editor().getByRole('textbox',{name:'过渡计划决定原因',exact:true}).fill('独立本地撤回，不依赖外户或未选获利证据');
      const intercept=async route=>{
        if(route.request().postDataJSON()?.action!=='previewTransitionPlan'){await route.continue();return}
        try{const response=await route.fetch();arrived();await gate;await route.fulfill({response}).catch(()=>{})}finally{finished()}
      };
      await page.route(actions,intercept);
      await editor().getByRole('button',{name:'预览未提交撤回',exact:true}).click();await waiting;await page.clock.fastForward(11000);release();await settled;
      await page.unroute(actions,intercept);await editor().getByTestId('sb-transition-plan-preview').waitFor();
      assert.equal(await editor().getByRole('textbox',{name:'过渡计划决定原因',exact:true}).inputValue(),'独立本地撤回，不依赖外户或未选获利证据');
      await editor().getByRole('button',{name:'取消，不生效',exact:true}).click();
      assert.equal((await read()).obligations[0].progress.withdrawnQuantity,'0');
      await editor().getByRole('button',{name:'预览未提交撤回',exact:true}).click();await editor().getByTestId('sb-transition-plan-preview').waitFor();
      await action(()=>editor().getByRole('button',{name:'确认撤回未提交义务',exact:true}).click(),'decideTransitionPlan');
      const after=await read();assert.equal(after.obligations[0].progress.withdrawnQuantity,'1');assert.equal(after.obligations[0].progress.unsubmittedQuantity,'0');
      assert.equal(after.obligations[0].events.length,1);assert.deepEqual(after.current,workingCurrent);assert(!JSON.stringify(after).includes('account-a'));
      const denied=await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-a');assert.equal(denied.status(),403);
      await limited().waitFor();const file='functional-restricted-local-withdrawal.png';await limited().screenshot({path:'/work/results/ui/'+file,animations:'disabled'});screenshots.push(file);
      await page.request.post(base+'/__synthetic/functional-local-scope',{data:{restricted:false}});
      const other=await(await page.request.get(base+'/api/v1/platform-workflow/v2/context?accountId=account-a')).json();
      const canonical=v=>v===null||typeof v!=='object'?JSON.stringify(v):Array.isArray(v)?'['+v.map(canonical).join(',')+']'
        :'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}';
      assert.equal(createHash('sha256').update(canonical(other.context)).digest('hex'),prepared.otherAccountHash);
    }finally{release();await page.unroute(pattern);await page.unroute(actions);await page.request.post(base+'/__synthetic/functional-local-scope',{data:{restricted:false}});await page.clock.setSystemTime(new Date())}
  });
  if(transitionOnly)await check('SB-UI-TRANSITION profit evidence original App selection preview cancel confirm history and restricted summary',async()=>{
    await page.goto(base+'/positions?accountId=account-d');await root().waitFor({timeout:20000});
    const panel=()=>root().getByTestId('sb-transition-panel'),editor=()=>panel().getByTestId('sb-transition-editor');
    await panel().getByRole('heading',{name:'当前事实',exact:true}).waitFor();
    const endpoint=path=>base+'/api/v1/platform-workflow/v2/'+path;
    const read=async()=>{const response=await page.request.get(endpoint('transition?accountId=account-d'));assert.equal(response.status(),200,await response.text());return response.json()};
    const selectOption=async(name,label)=>{
      const field=editor().getByRole('combobox',{name,exact:true});
      const widget=field.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ant-select ")][1]');
      await widget.scrollIntoViewIfNeeded();await widget.locator('.ant-select-selector').click();
      await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText(label,{exact:true}).click();
    };
    const before=await read(),choice=before.fundingChoices.find(row=>row.status==='ready');assert.ok(choice);
    assert.equal(choice.lockedInput.stepId,'synthetic-ui-profit-target');assert.equal(choice.summary.netProfitLowerBound,'2');
    await panel().getByText('编制与确认过渡计划',{exact:true}).click();
    await editor().getByRole('button',{name:'添加过渡步骤',exact:true}).click();
    await selectOption('步骤 1 类型','释放存量');await selectOption('步骤 1 释放规则','510300 · 未接管余量 · ui-profit-rule');
    await editor().getByRole('button',{name:'预览过渡计划',exact:true}).click();
    await editor().getByText('请选择当前持仓与范围的有效获利证据',{exact:true}).waitFor();
    await selectOption('步骤 1 获利证据',choice.label);
    await editor().getByTestId('sb-profit-evidence-summary').getByText('2 CNY',{exact:true}).waitFor();
    const proofScreenshot='transition-profit-selected-proof.png';
    await editor().getByTestId('sb-profit-evidence-summary').screenshot({path:'/work/results/ui/'+proofScreenshot,animations:'disabled'});screenshots.push(proofScreenshot);
    assert.equal(await editor().getByRole('textbox',{name:'步骤 1 释放数量',exact:true}).inputValue(),'1');
    await editor().getByRole('textbox',{name:'过渡计划决定原因',exact:true}).fill('synthetic UI profit evidence acceptance, not a real trade');
    await editor().getByRole('button',{name:'预览过渡计划',exact:true}).click();
    await editor().getByRole('checkbox',{name:'选入 synthetic-ui-profit-target',exact:true}).waitFor();
    await editor().getByRole('button',{name:'取消，不生效',exact:true}).click();
    assert.equal((await read()).obligations.length,0,'cancelled preview reserves no cost or quantity');
    await editor().getByRole('button',{name:'预览过渡计划',exact:true}).click();
    await editor().getByRole('checkbox',{name:'选入 synthetic-ui-profit-target',exact:true}).check();
    await editor().getByRole('button',{name:'确认所选过渡步骤',exact:true}).click();
    await page.waitForFunction(async url=>(await(await fetch(url)).json()).obligations?.length===1,endpoint('transition?accountId=account-d'));
    const accepted=await read();assert.equal(accepted.obligations[0].lotProfitProof.netProfit,'2');
    assert.equal(accepted.plans[0].selectedStepIds[0],'synthetic-ui-profit-target');
    await panel().getByText('编制与确认过渡计划',{exact:true}).click();
    await editor().getByRole('button',{name:'添加过渡步骤',exact:true}).click();
    await selectOption('步骤 1 类型','跨账户转资意向');
    await selectOption('步骤 1 目标账户','account-a · CNY');
    await selectOption('步骤 1 目标工作台','同花顺');
    await editor().getByText('目标账户待定',{exact:true}).waitFor();
    await selectOption('步骤 1 目标账户','account-b · CNY');
    await selectOption('步骤 1 目标工作台','支付宝');
    await editor().getByText('目标账户待定',{exact:true}).waitFor();
    await selectOption('步骤 1 目标账户','account-a · CNY');
    await editor().getByRole('textbox',{name:'步骤 1 意向金额',exact:true}).fill('2');
    const transferPreviewResponse=page.waitForResponse(reply=>reply.url().endsWith('/v2/actions')
      &&reply.request().postDataJSON()?.action==='previewTransitionPlan');
    await editor().getByRole('button',{name:'预览过渡计划',exact:true}).click();
    const transferPreview=await transferPreviewResponse;assert.equal(transferPreview.status(),200,await transferPreview.text());
    const transferStep=(await transferPreview.json()).steps[0];
    assert.equal(transferStep.selection.kind,'transfer_intent');assert.equal(transferStep.selection.targetAccountId,'account-a');
    assert.equal(transferStep.selection.targetWorkbench,'alipay');assert.equal(transferStep.selection.amount,'2');
    await editor().getByRole('button',{name:'取消，不生效',exact:true}).click();
    const afterTransferCancel=await read();assert.equal(afterTransferCancel.planHeadVersion,accepted.planHeadVersion);
    assert.deepEqual(afterTransferCancel.current,accepted.current);assert.deepEqual(afterTransferCancel.obligations,accepted.obligations);
    await panel().getByText('过渡政策与执行历史',{exact:true}).click();
    const field=panel().getByRole('combobox',{name:'过渡历史类型',exact:true});await field.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ant-select ")][1]').click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('过渡计划',{exact:true}).click();
    await panel().getByRole('button',{name:'读取过渡历史',exact:true}).click();
    await panel().getByRole('button',{name:accepted.plans[0].id,exact:true}).click();
    await page.getByRole('dialog').getByTestId('sb-history-profit-proof').getByText('2 CNY',{exact:true}).waitFor();
    const historyProofScreenshot='transition-profit-history-proof.png';
    const historyProof=page.getByRole('dialog').getByTestId('sb-history-profit-proof');
    const geometry=()=>historyProof.evaluate(element=>({rect:element.getBoundingClientRect().toJSON(),
      ancestors:[element,...function*(node){while(node.parentElement){node=node.parentElement;yield node}}(element)].map(node=>({
        tag:node.tagName,className:node.className?.toString(),rect:node.getBoundingClientRect().toJSON(),
        display:getComputedStyle(node).display,visibility:getComputedStyle(node).visibility,opacity:getComputedStyle(node).opacity,
        transform:getComputedStyle(node).transform,overflow:getComputedStyle(node).overflow,
      }))}));
    fs.writeFileSync('/work/results/profit-history-geometry-before.json',JSON.stringify(await geometry(),null,2));
    await page.waitForFunction(()=>{const element=document.querySelector('[data-testid="sb-history-profit-proof"]'),dialog=element?.closest('[role="dialog"]');
      return dialog&&getComputedStyle(dialog).transform==='none'&&!/ant-zoom-(?:enter|appear|leave)/.test(dialog.className)
        &&element.getBoundingClientRect().height>80},null,{timeout:3000});
    await historyProof.scrollIntoViewIfNeeded();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    fs.writeFileSync('/work/results/profit-history-geometry-after.json',JSON.stringify(await geometry(),null,2));
    await page.screenshot({path:'/work/results/ui/transition-profit-history-viewport.png'});screenshots.push('transition-profit-history-viewport.png');
    await historyProof.screenshot({path:'/work/results/ui/'+historyProofScreenshot});screenshots.push(historyProofScreenshot);
    await page.getByRole('dialog').locator('.ant-modal-close').click();
    const preparedCost=await page.request.post(base+'/__synthetic/prepare-realized-cost',{data:{}});
    assert.equal(preparedCost.status(),200,await preparedCost.text());const costSource=await preparedCost.json();
    assert.equal(costSource.inputKind,'synthetic_engineering_controls_only');assert.equal(costSource.normalCostLeafLoader,true);
    await page.reload();await panel().getByRole('heading',{name:'当前事实',exact:true}).waitFor();
    const costRead=await read(),costChoice=costRead.realizedCostChoices.find(row=>row.status==='ready');
    assert(costChoice);assert.equal(costChoice.lockedInput.ref,costSource.ref);assert.equal(costChoice.summary.actualNetProfit,'-1.5');
    const costEditor=()=>panel().getByTestId('sb-transition-reconciliation-editor');
    await panel().getByText('登记执行与核对账户事实',{exact:true}).click();
    const picker=costEditor().getByRole('combobox',{name:'实际成交成本证据',exact:true});
    await picker.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ant-select ")][1]').locator('.ant-select-selector').click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText(costChoice.label,{exact:true}).click();
    await picker.press('Escape');
    await costEditor().getByTestId('sb-realized-cost-summary').getByText('-1.5 CNY',{exact:true}).waitFor();
    await costEditor().getByRole('button',{name:'预览执行与事实对账',exact:true}).click();
    await costEditor().getByTestId('sb-transition-reconciliation-preview').waitFor();
    assert.equal((await read()).obligations[0].realizedLotProofs?.length??0,0,'cost preview does not persist its in-memory proof');
    await costEditor().getByRole('button',{name:'取消对账预览，不生效',exact:true}).click();
    assert.deepEqual((await read()).current,costRead.current,'cancelled cost attribution does not change bank or holdings');
    await costEditor().getByRole('button',{name:'预览执行与事实对账',exact:true}).click();
    await costEditor().getByRole('button',{name:'确认执行与事实对账',exact:true}).click();
    await page.waitForFunction(async url=>{const response=await fetch(url);if(!response.ok)return false;const value=await response.json();
      return value.obligations?.[0]?.realizedLotProofs?.[0]?.netProfit==='-1.5'},endpoint('transition?accountId=account-d'));
    const costed=await read();assert.deepEqual(costed.current,costRead.current);assert.equal(costed.realizedCostChoices.length,0);
    await panel().getByText('过渡政策与执行历史',{exact:true}).click();
    const costHistoryKind=panel().getByRole('combobox',{name:'过渡历史类型',exact:true});
    await costHistoryKind.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ant-select ")][1]').click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('执行义务',{exact:true}).click();
    await panel().getByRole('button',{name:'读取过渡历史',exact:true}).click();
    await panel().getByRole('button',{name:costSource.obligationId,exact:true}).click();
    const actualProof=page.getByRole('dialog').getByTestId('sb-history-profit-proof').filter({has:page.getByRole('heading',{name:'实际损益证据',exact:true})});
    await actualProof.getByText('-1.5 CNY',{exact:true}).waitFor();
    await page.waitForFunction(()=>{const dialog=document.querySelector('[role="dialog"]');return dialog&&getComputedStyle(dialog).opacity==='1'
      &&! /ant-zoom-(?:enter|appear|leave)/.test(dialog.className)});
    await actualProof.scrollIntoViewIfNeeded();
    const actualCostScreenshot='transition-actual-cost-loss.png';await actualProof.screenshot({path:'/work/results/ui/'+actualCostScreenshot});screenshots.push(actualCostScreenshot);
    await page.getByRole('dialog').locator('.ant-modal-close').click();
    const preparedSpend=await page.request.post(base+'/__synthetic/prepare-external-spend',{data:{}});
    assert.equal(preparedSpend.status(),200,await preparedSpend.text());const spendSource=await preparedSpend.json();
    assert.equal(spendSource.inputKind,'synthetic_engineering_controls_only');assert.equal(spendSource.normalLeafLoader,true);
    assert.equal(spendSource.investableCapacityGranted,false);
    await page.reload();await panel().getByRole('heading',{name:'当前事实',exact:true}).waitFor();
    const spendRead=await read(),spendChoice=spendRead.externalSpendChoices.find(row=>row.status==='ready');
    assert(spendChoice);assert.equal(spendChoice.lockedInput.ref,spendSource.ref);
    await panel().getByText('登记执行与核对账户事实',{exact:true}).click();
    const spendPicker=costEditor().getByRole('combobox',{name:'外部实际支出归因',exact:true});
    await spendPicker.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ant-select ")][1]').locator('.ant-select-selector').click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText(spendChoice.label,{exact:true}).click();
    await spendPicker.press('Escape');
    await costEditor().getByTestId('sb-external-spend-summary').getByText('1 CNY',{exact:true}).waitFor();
    const spendPreview=page.waitForResponse(reply=>reply.url().endsWith('/v2/actions')&&reply.request().postDataJSON()?.action==='previewTransitionReconciliation');
    await costEditor().getByRole('button',{name:'预览执行与事实对账',exact:true}).click();
    const spendPreviewReply=await spendPreview;assert.equal(spendPreviewReply.status(),200,await spendPreviewReply.text());
    assert.deepEqual((await spendPreviewReply.json()).draft.payload.externalSpendEvidence,[spendChoice.lockedInput]);
    await costEditor().getByTestId('sb-transition-reconciliation-preview').waitFor();
    await costEditor().getByRole('button',{name:'取消对账预览，不生效',exact:true}).click();
    assert.deepEqual((await read()).current,spendRead.current);assert.equal((await read()).externalSpendChoices.length,1);
    await costEditor().getByRole('button',{name:'预览执行与事实对账',exact:true}).click();
    const spendConfirmed=page.waitForResponse(reply=>reply.url().endsWith('/v2/actions')&&reply.request().postDataJSON()?.action==='confirmTransitionReconciliation');
    await costEditor().getByRole('button',{name:'确认执行与事实对账',exact:true}).click();
    const spendConfirmedReply=await spendConfirmed;assert.equal(spendConfirmedReply.status(),200,await spendConfirmedReply.text());
    const spendReceipt=(await spendConfirmedReply.json()).reconciliation;
    await page.waitForFunction(async url=>{const response=await fetch(url);return response.ok&&(await response.json()).externalSpendChoices?.length===0},endpoint('transition?accountId=account-d'));
    assert.deepEqual((await read()).current,spendRead.current,'confirmed spending evidence does not debit an already-included snapshot twice');
    await panel().getByText('过渡政策与执行历史',{exact:true}).click();
    const spendHistoryKind=panel().getByRole('combobox',{name:'过渡历史类型',exact:true});
    await spendHistoryKind.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ant-select ")][1]').click();
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('事实对账',{exact:true}).click();
    await panel().getByRole('button',{name:'读取过渡历史',exact:true}).click();
    await panel().getByRole('button',{name:spendReceipt.id,exact:true}).click();
    const spendHistory=page.getByRole('dialog').getByTestId('sb-history-external-spend');
    await spendHistory.getByText('1 CNY',{exact:true}).waitFor();
    await page.waitForFunction(()=>{const dialog=document.querySelector('[role="dialog"]');return dialog&&getComputedStyle(dialog).opacity==='1'
      &&! /ant-zoom-(?:enter|appear|leave)/.test(dialog.className)});
    const spendScreenshot='transition-external-spend-history.png';await spendHistory.screenshot({path:'/work/results/ui/'+spendScreenshot});screenshots.push(spendScreenshot);
    await page.getByRole('dialog').locator('.ant-modal-close').click();
    for(const width of [390,768,1440]){
      await page.setViewportSize({width,height:1000});
      const file=`transition-profit-${width}.png`;await panel().screenshot({path:'/work/results/ui/'+file,animations:'disabled'});screenshots.push(file);
    }
    // UI-shape negative control only. Actual grant filtering/replay is exercised
    // through the original dual-token HTTP controls, not claimed from this projection.
    const pattern='**/api/v1/platform-workflow/v2/transition?accountId=account-d';
    const detailPattern='**/api/v1/platform-workflow/v2/transition-history/'+accepted.plans[0].id+'?*';
    await page.route(detailPattern,async route=>{const response=await route.fetch(),value=await response.json();
      await route.fulfill({response,json:{schemaVersion:value.schemaVersion,principalId:value.principalId,accountId:value.accountId,kind:value.kind,
        row:{id:value.row.id,version:value.row.version,createdAt:value.row.createdAt},executionBoundary:value.executionBoundary,
        redaction:{status:'source_unavailable',reason:'CURRENT_READ_SCOPE_REQUIRED',canonicalPayloadAvailable:false}}});
    });
    await page.route(pattern,async route=>{const response=await route.fetch(),value=await response.json();
      const redaction={status:'source_unavailable',reason:'CURRENT_READ_SCOPE_REQUIRED',canonicalPayloadAvailable:false};
      const {schemaVersion,principalId,accountId,mode,source,factsStatus,snapshotVersion,sliceVersion,roleVersion,modeVersion,policyVersion,planHeadVersion,obligationSetVersion,current,executionBoundary}=value;
      await route.fulfill({response,json:{schemaVersion,principalId,accountId,mode,source,factsStatus,snapshotVersion,sliceVersion,roleVersion,modeVersion,policyVersion,planHeadVersion,obligationSetVersion,current,executionBoundary,redaction}});
    });
    try{
      await panel().getByRole('button',{name:'刷新过渡计划',exact:true}).click();
      await panel().getByTestId('sb-transition-restricted').getByText('来源账户不可读，关联计划待核',{exact:true}).waitFor();
      assert.equal(await panel().getByTestId('sb-transition-policy-editor').count(),0,'restricted policy cannot be replaced with an empty editor');
      await panel().getByTestId('sb-transition-restricted').getByText('510300',{exact:true}).waitFor();
      await panel().getByText('本账户历史摘要',{exact:true}).click();
      const restrictedHistoryKind=panel().getByRole('combobox',{name:'过渡历史类型',exact:true});
      await restrictedHistoryKind.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ant-select ")][1]').click();
      await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('过渡计划',{exact:true}).click();
      await panel().getByRole('button',{name:'读取过渡历史',exact:true}).click();
      await panel().getByRole('button',{name:accepted.plans[0].id,exact:true}).click();
      await page.getByRole('dialog').getByTestId('sb-transition-history-restricted').waitFor();
      assert.equal(await page.getByRole('dialog').getByText('完整不可变记录与来源摘要',{exact:true}).count(),0);
      await page.getByRole('dialog').locator('.ant-modal-close').click();
      const file='transition-restricted-summary.png';await panel().screenshot({path:'/work/results/ui/'+file,animations:'disabled'});screenshots.push(file);
    }finally{await page.unroute(pattern);await page.unroute(detailPattern)}
    await panel().getByRole('button',{name:'刷新过渡计划',exact:true}).click();await panel().getByRole('heading',{name:'当前事实',exact:true}).waitFor();
    assert.deepEqual((await read()).current,accepted.current,'restricted rendering has no financial effect');
    assert.equal(pageErrors.length,0,JSON.stringify(pageErrors));
  });
  if(transitionOnly)await check('SB-UI-TRANSITION ordinary first transfer parts pairing preview cancel confirm and history',async()=>{
    await page.setViewportSize({width:1440,height:1000})
    const setup=await page.request.post(base+'/__synthetic/prepare-transfer-choice',{data:{}})
    assert.equal(setup.status(),200,await setup.text());const prepared=await setup.json()
    assert.equal(prepared.inputKind,'synthetic_engineering_controls_only')
    const panel=()=>root().getByTestId('sb-transition-panel'),editor=()=>panel().getByTestId('sb-transition-reconciliation-editor')
    const read=async accountId=>{const r=await page.request.get(base+'/api/v1/platform-workflow/v2/transition?accountId='+accountId)
      assert.equal(r.status(),200,await r.text());return r.json()}
    const select=async label=>{
      const field=editor().getByRole('combobox',{name:'转资事实与双方关联',exact:true})
      await field.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ant-select ")][1]').locator('.ant-select-selector').click()
      await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText(label,{exact:true}).click()
      await field.press('Escape')
    }
    const preview=async()=>{await editor().getByRole('button',{name:'预览执行与事实对账',exact:true}).click()
      await editor().getByTestId('sb-transition-reconciliation-preview').waitFor()}
    const confirm=async()=>{const response=page.waitForResponse(r=>r.url().endsWith('/v2/actions')
        &&r.request().postDataJSON()?.action==='confirmTransitionReconciliation')
      await editor().getByRole('button',{name:'确认执行与事实对账',exact:true}).click()
      const done=await response;assert.equal(done.status(),200,await done.text());return done.json()}
    for(const accountId of [prepared.sourceAccount,prepared.targetAccount]){
      const restricted=accountId===prepared.targetAccount
      if(restricted){const changed=await page.request.post(base+'/__synthetic/transfer-read-scope',{data:{restricted:true}})
        assert.equal(changed.status(),200,await changed.text())}
      await page.goto(base+'/positions?accountId='+accountId);await panel().getByRole('heading',{name:'当前事实',exact:true}).waitFor()
      const before=await read(accountId),choice=before.transferChoices.find(row=>row.kind==='transfer_part'&&row.status==='ready')
      assert(choice);assert.equal(choice.requiredSnapshot,null,'UI control uses an explicitly seeded already-inclusive synthetic cut')
      await panel().getByText('登记执行与核对账户事实',{exact:true}).click();await select(choice.label)
      await editor().getByTestId('sb-transfer-choice-summary').getByText('1 CNY',{exact:true}).waitFor()
      const file='transition-transfer-part-'+accountId+'.png'
      await editor().getByTestId('sb-transfer-choice-summary').screenshot({path:'/work/results/ui/'+file,animations:'disabled'});screenshots.push(file)
      await preview();await editor().getByRole('button',{name:'取消对账预览，不生效',exact:true}).click()
      assert.deepEqual((await read(accountId)).current,before.current,'part preview/cancel never transfers money')
      if(restricted){
        assert.equal(choice.lockedInput.transferParts.length,0)
        assert.equal(choice.lockedInput.transferPartSelections.length,1)
        assert(!JSON.stringify(before).includes(prepared.sourceAccount),'single-side response exposes no counterparty details')
        assert(!before.transferChoices.some(row=>row.kind==='transfer_link'),'pairing still requires both account reads')
      }
      await preview();const receipt=await confirm()
      if(restricted){
        assert(!JSON.stringify(receipt).includes(prepared.sourceAccount),'confirmation redacts the canonical foreign body')
      }else assert.equal(receipt.reconciliation.transferPartKeys.length,1)
      assert.deepEqual((await read(accountId)).current,before.current,'register already-inclusive transfer fact never re-applies bank delta')
      if(restricted){const restored=await page.request.post(base+'/__synthetic/transfer-read-scope',{data:{restricted:false}})
        assert.equal(restored.status(),200,await restored.text())}
    }
    await page.goto(base+'/positions?accountId='+prepared.sourceAccount);await panel().getByRole('heading',{name:'当前事实',exact:true}).waitFor()
    const before=await read(prepared.sourceAccount),choice=before.transferChoices.find(row=>row.kind==='transfer_link'&&row.status==='ready')
    assert(choice)
    await panel().getByText('登记执行与核对账户事实',{exact:true}).click();await select(choice.label);await preview()
    const linked=await confirm();assert.equal(linked.reconciliation.transferLinkIds.length,1)
    assert.deepEqual((await read(prepared.sourceAccount)).current,before.current,'pairing facts never sends another transfer')
    await panel().getByText('过渡政策与执行历史',{exact:true}).click()
    const history=panel().getByRole('combobox',{name:'过渡历史类型',exact:true})
    await history.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ant-select ")][1]').click()
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('事实对账',{exact:true}).click()
    await panel().getByRole('button',{name:'读取过渡历史',exact:true}).click()
    await panel().getByRole('button',{name:linked.reconciliation.id,exact:true}).click();await page.getByRole('dialog').waitFor()
    await page.waitForFunction(()=>{const dialog=document.querySelector('[role="dialog"]');return dialog
      &&getComputedStyle(dialog).transform==='none'&&!/ant-zoom-(?:enter|appear|leave)/.test(dialog.className)})
    const summary=page.getByRole('dialog').getByTestId('sb-history-transfer-summary')
    await summary.getByText('已关联转出与到账',{exact:true}).waitFor()
    await summary.getByText('仅关联已确认事实，不重复增减余额',{exact:true}).waitFor()
    const file='transition-transfer-linked-history.png';await summary.screenshot({path:'/work/results/ui/'+file,animations:'disabled'});screenshots.push(file)
    await page.getByRole('dialog').locator('.ant-modal-close').click()
    assert.equal(pageErrors.length,0,JSON.stringify(pageErrors))
  });
  if(transitionOnly)await check('SB-UI-TRANSITION first snapshot target-only transfer ordinary selection and expiry',async()=>{
    const setup=await page.request.post(base+'/__synthetic/prepare-first-transfer-choice',{data:{}})
    assert.equal(setup.status(),200,await setup.text());const prepared=await setup.json()
    assert.equal(prepared.inputKind,'synthetic_engineering_controls_only');assert.equal(prepared.investmentCapacityGranted,false)
    const read=async()=>{const response=await page.request.get(base+'/api/v1/platform-workflow/v2/transition?accountId='+prepared.accountId)
      assert.equal(response.status(),200,await response.text());return response.json()}
    await page.goto(base+'/assets?accountId='+prepared.accountId)
    const panel=()=>root().getByTestId('sb-transition-panel'),editor=()=>panel().getByTestId('sb-transition-reconciliation-editor')
    await panel().getByRole('heading',{name:'当前事实',exact:true}).waitFor()
    const before=await read();assert.equal(before.snapshotVersion,0);assert.equal(before.current.asOf,null)
    const choice=before.transferChoices.find(row=>row.kind==='transfer_part'&&row.status==='ready')
    assert(choice);assert.deepEqual(choice.requiredSnapshot,{snapshotId:prepared.snapshotId,sourceSetSha256:prepared.sourceSetSha256})
    assert(!JSON.stringify(before).includes('account-e'));assert(!before.transferChoices.some(row=>row.kind==='transfer_link'))
    const intake=root().getByTestId('sb-facts-intake')
    await intake.locator('input[type="file"]').nth(1).setInputFiles({name:'synthetic-first-transfer.json',mimeType:'application/json',
      buffer:Buffer.from(JSON.stringify(prepared.receipt))})
    await intake.getByText(/^已载入：synthetic-first-transfer\.png;receipt-sha256=/).waitFor()
    assert.deepEqual((await read()).current,before.current,'first snapshot preparation never confirms account facts')
    await panel().getByText('登记执行与核对账户事实',{exact:true}).click()
    const field=editor().getByRole('combobox',{name:'转资事实与双方关联',exact:true})
    await field.locator('xpath=ancestor::div[contains(concat(" ",normalize-space(@class)," ")," ant-select ")][1]').locator('.ant-select-selector').click()
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText(choice.label+' · 需匹配新快照',{exact:true}).click()
    await field.press('Escape')
    const snapshotField=editor().getByRole('textbox',{name:'对账新来源快照',exact:true})
    const snapshot=JSON.parse(await snapshotField.inputValue());assert.equal(snapshot.snapshotId,prepared.snapshotId)
    await editor().getByRole('textbox',{name:'对账完整性覆盖依据',exact:true}).fill('synthetic-complete-first-cut')
    await editor().getByRole('checkbox',{name:'持仓完整性已核对',exact:true}).check()
    await editor().getByRole('checkbox',{name:'委托完整性已核对',exact:true}).check()
    await snapshotField.fill(JSON.stringify({...snapshot,sourceSetSha256:'f'.repeat(64)}))
    await editor().getByRole('button',{name:'预览执行与事实对账',exact:true}).click()
    await editor().getByText('请先载入与转资事实对应的新账户快照，不能用转资金额推算余额',{exact:true}).waitFor()
    assert.deepEqual((await read()).current,before.current)
    await editor().getByRole('button',{name:'使用本次准备的资产快照',exact:true}).click()
    const proof='transition-first-transfer-local-summary.png'
    await editor().getByTestId('sb-transfer-choice-summary').screenshot({path:'/work/results/ui/'+proof,animations:'disabled'});screenshots.push(proof)
    const preview=async()=>{await editor().getByRole('button',{name:'预览执行与事实对账',exact:true}).click()
      await editor().getByTestId('sb-transition-reconciliation-preview').waitFor()}
    await preview()
    const expired=await page.request.post(base+'/__synthetic/first-transfer-source-expiry',{data:{expired:true}})
    assert.equal(expired.status(),200,await expired.text())
    const failed=page.waitForResponse(r=>r.url().endsWith('/v2/actions')&&r.request().postDataJSON()?.action==='confirmTransitionReconciliation')
    await editor().getByRole('button',{name:'确认执行与事实对账',exact:true}).click()
    const rejected=await failed;assert.equal(rejected.status(),409,await rejected.text())
    assert.equal((await rejected.json()).code,'TRANSFER_PART_SOURCE_REQUIRED')
    assert.deepEqual((await read()).current,before.current,'an expired selector cannot confirm the first snapshot')
    const restored=await page.request.post(base+'/__synthetic/first-transfer-source-expiry',{data:{expired:false}})
    assert.equal(restored.status(),200,await restored.text())
    await editor().getByRole('button',{name:'取消对账预览，不生效',exact:true}).click()
    await preview()
    const done=page.waitForResponse(r=>r.url().endsWith('/v2/actions')&&r.request().postDataJSON()?.action==='confirmTransitionReconciliation')
    await editor().getByRole('button',{name:'确认执行与事实对账',exact:true}).click()
    const accepted=await done;assert.equal(accepted.status(),200,await accepted.text());assert(!(await accepted.text()).includes('account-e'))
    const after=await read();assert.equal(after.snapshotVersion,1);assert.equal(after.current.cash.availableAmount,'1')
    assert.equal(after.sharedCash.usableForTransition,'0','unpaired incoming money is not spendable')
    assert(!(after.transferChoices??[]).some(row=>row.kind==='transfer_link'));assert(!JSON.stringify(after).includes('account-e'))
  })
  await check('SB-UI-AUDIT original workspace bounded audit paging filters scope and widths',async()=>{
    const step=name=>fs.appendFileSync('/work/results/ui-audit-steps.jsonl',JSON.stringify({step:name,at:new Date().toISOString()})+'\n')
    const click=async locator=>{await locator.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));await locator.click({timeout:12000})}
    const requestAndClick=async locator=>{
      const response=page.waitForResponse(r=>r.url().includes('/v2/operation-audit')&&r.status()===200,{timeout:15000})
      void response.catch(()=>{})
      await click(locator);return await response
    }
    step('navigate')
    await page.goto(base+'/positions?accountId=account-b')
    await page.evaluate(()=>{window.__auditClicks=[];window.__auditNetwork=[];document.addEventListener('click',e=>window.__auditClicks.push({target:e.target.outerHTML.slice(0,400),button:e.target.closest('button')?.outerHTML.slice(0,800)}),true)})
    page.on('response',response=>{if(/\/(operation-audit|data-operations)\?/.test(response.url()))void page.evaluate(item=>window.__auditNetwork.push(item),{url:response.url(),status:response.status()}).catch(()=>{})})
    await page.locator('[data-testid="sb-account-workspace"][data-context-account="account-b"]').waitFor()
    const workflowHeader=page.getByTestId('global-workflow-map').locator('.ant-collapse-header').first()
    if(await workflowHeader.getAttribute('aria-expanded')==='true')await workflowHeader.click()
    const reads=[],writes=[]
    page.on('request',request=>{if(request.url().includes('/v2/operation-audit'))reads.push(request.url());if(request.url().endsWith('/v2/actions'))writes.push(request.postDataJSON()?.action)})
    const audit=()=>page.getByTestId('sb-operation-audit')
    assert.equal(await audit().getByRole('button',{name:'查询操作审计'}).count(),0)
    step('expand');await click(audit().getByText('数据操作与审计',{exact:true}))
    await audit().getByText('本批无匹配记录，可继续读取较早记录',{exact:true}).waitFor()
    const older=audit().getByRole('button',{name:/较早记录/})
    await page.waitForFunction(()=>{const buttons=[...document.querySelectorAll('[data-testid="sb-operation-audit"] button')];return buttons.some(e=>e.textContent==='较早记录'&&!e.disabled&&!e.classList.contains('ant-btn-loading'))})
    step('older-page');const response=await requestAndClick(older)
    const visible=await response.json();assert.equal(visible.items.length,20)
    await audit().locator('tbody tr').filter({hasText:'previewFacts'}).first().waitFor()
    step('invalid-filter');await audit().getByRole('textbox',{name:'审计操作摘要',exact:true}).fill('broken')
    const prior=reads.length;await click(audit().getByRole('button',{name:'查询操作审计'}))
    await audit().getByText('请输入完整的64位操作摘要',{exact:true}).waitFor();assert.equal(reads.length,prior)
    await audit().getByRole('textbox',{name:'审计操作摘要',exact:true}).fill('')
    step('refresh');await requestAndClick(audit().getByRole('button',{name:'刷新操作审计'}))
    for(const width of [390,768,1440]){
      await page.setViewportSize({width,height:1000});await page.waitForTimeout(500)
      const bounds=await audit().evaluate(e=>{const r=e.getBoundingClientRect();return{x:r.x,right:r.right,viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth}})
      assert.ok(bounds.x>=0&&bounds.right<=width+1&&bounds.scrollWidth<=width+1,JSON.stringify(bounds))
      const file='operation-audit-'+width+'.png';await audit().screenshot({path:'/work/results/ui/'+file,animations:'disabled',timeout:5000});screenshots.push(file)
    }
    await page.setViewportSize({width:1440,height:1000})
    let releaseLate,startedLate
    const lateGate=new Promise(resolve=>{releaseLate=resolve}),lateStarted=new Promise(resolve=>{startedLate=resolve})
    const pattern='**/v2/operation-audit?**'
    await page.route(pattern,async route=>{
      if(new URL(route.request().url()).searchParams.get('accountId')==='account-b'){
        const actual=await route.fetch();startedLate();await lateGate;await route.fulfill({response:actual}).catch(()=>{})
      }else await route.continue()
    })
    try{
      step('late-refresh');await click(audit().getByRole('button',{name:'刷新操作审计'}))
      await Promise.race([lateStarted,page.waitForTimeout(20000).then(()=>{throw Error('AUDIT_LATE_REQUEST_NOT_STARTED')})])
      const selector=root().locator('.ant-select').filter({has:page.getByRole('combobox',{name:'账户',exact:true})}).locator('.ant-select-selector')
      step('switch-account');await click(selector)
      await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('account-a',{exact:true}).click()
      await page.locator('[data-testid="sb-account-workspace"][data-context-account="account-a"]').waitFor()
      step('new-account-audit');await click(audit().getByText('数据操作与审计',{exact:true}));releaseLate()
      await audit().getByText('本批无匹配记录，可继续读取较早记录',{exact:true}).waitFor()
      assert.equal(await audit().locator('tbody').getByText('previewFacts',{exact:true}).count(),0)
    }finally{releaseLate();await page.unroute(pattern)}
    assert.deepEqual(writes,[]);assert.deepEqual(pageErrors,[]);step('complete')
  })
  await check('SB-UI-AUDIT review controls valid filters retry revocation and cancelled first read',async()=>{
    page.setDefaultTimeout(12000)
    const audit=()=>page.getByTestId('sb-operation-audit'),pattern='**/v2/operation-audit?**'
    const step=name=>fs.appendFileSync('/work/results/ui-audit-steps.jsonl',JSON.stringify({step:name,at:new Date().toISOString()})+'\n')
    const click=async locator=>{await locator.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));await locator.click()}
    const readClick=async(locator,status=200)=>{
      const result=page.waitForResponse(r=>r.url().includes('/v2/operation-audit?')&&r.status()===status)
      void result.catch(()=>{});await click(locator);return await result
    }
    const older=()=>audit().getByRole('button',{name:/较早记录/})
    const initial=async()=>{
      await page.goto(base+'/positions?accountId=account-b')
      await page.locator('[data-testid="sb-account-workspace"][data-context-account="account-b"]').waitFor()
      const header=page.getByTestId('global-workflow-map').locator('.ant-collapse-header').first()
      if(await header.getAttribute('aria-expanded')==='true')await header.click()
    }
    const open=async()=>{await click(audit().getByText('数据操作与审计',{exact:true}));await audit().getByText('本批无匹配记录，可继续读取较早记录',{exact:true}).waitFor()}
    const rows=async()=>{await initial();await open();const reply=await readClick(older());const value=await reply.json()
      assert.equal(value.items.length,20);await audit().locator('tbody tr').filter({hasText:'previewFacts'}).first().waitFor();return value}
    step('valid-filter');const first=await rows(),payloadHash=first.items[0].payloadHash
    await audit().getByRole('textbox',{name:'审计操作摘要',exact:true}).fill(payloadHash)
    const action=audit().locator('.ant-select').filter({has:page.getByRole('combobox',{name:'审计动作筛选',exact:true})})
    await click(action.locator('.ant-select-selector'))
    await page.locator('.ant-select-dropdown:visible .ant-select-item-option-content').getByText('previewFacts',{exact:true}).click()
    const filtered=await readClick(audit().getByRole('button',{name:'查询操作审计'}))
    const query=new URL(filtered.url()).searchParams
    assert.equal(query.get('action'),'previewFacts');assert.equal(query.get('payloadSha256'),payloadHash);assert.equal(query.has('cursor'),false)
    const matched=await(await readClick(older())).json();assert.equal(matched.items.length,20)
    assert.ok(matched.items.every(row=>row.action==='previewFacts'&&row.payloadHash===payloadHash))
    await audit().locator('tbody tr').filter({hasText:'previewFacts'}).first().waitFor()
    const proof='operation-audit-filtered-records.png';await audit().screenshot({path:'/work/results/ui/'+proof,animations:'disabled'});screenshots.push(proof)
    step('read-error-retry-same-cursor')
    const fail=route=>route.fulfill({status:503,json:{code:'PLATFORM_STORAGE_NOT_READY',message:'审计读取暂不可用',retryable:true}})
    await page.route(pattern,fail)
    let failedUrl
    try{
      const failed=await readClick(older(),503);failedUrl=failed.url()
      await audit().getByText('审计读取暂不可用',{exact:true}).waitFor()
      assert.equal(await audit().locator('tbody tr').filter({hasText:'previewFacts'}).count(),20)
    }finally{await page.unroute(pattern,fail)}
    const retried=await readClick(older());assert.equal(retried.url(),failedUrl)
    const tail=await retried.json();assert.equal(tail.items.length,5)
    await audit().locator('tbody tr').filter({hasText:'previewFacts'}).first().waitFor()
    assert.equal(await audit().getByText('审计读取暂不可用',{exact:true}).count(),0)
    step('terminal-empty-batch')
    await audit().getByRole('textbox',{name:'审计操作摘要',exact:true}).fill('0'.repeat(64))
    await readClick(audit().getByRole('button',{name:'查询操作审计'}));await readClick(older())
    await audit().getByText('已读到较早记录末尾，本批无匹配',{exact:true}).waitFor()

    step('cancelled-first-read-reopen');await initial()
    let release,arrived
    const gate=new Promise(resolve=>{release=resolve}),started=new Promise(resolve=>{arrived=resolve})
    const defer=async route=>{const actual=await route.fetch();arrived();await gate;await route.fulfill({response:actual}).catch(()=>{})}
    await page.route(pattern,defer)
    try{
      await click(audit().getByText('数据操作与审计',{exact:true}));await started
      await audit().getByText('已接入',{exact:true}).waitFor()
      await click(audit().getByText('数据操作与审计',{exact:true}))
    }finally{release();await page.unroute(pattern,defer)}
    await readClick(audit().getByText('数据操作与审计',{exact:true}))
    await audit().getByText('本批无匹配记录，可继续读取较早记录',{exact:true}).waitFor()

    step('audit-403-clears-old-page');await rows()
    const forbidden=route=>route.fulfill({status:403,json:{code:'MCP_SCOPE_REQUIRED',message:'MCP_SCOPE_REQUIRED'}})
    await page.route(pattern,forbidden)
    try{await readClick(audit().getByRole('button',{name:'刷新操作审计'}),403)
      await root().getByText('MCP_SCOPE_REQUIRED',{exact:true}).first().waitFor()
      await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-operation-audit"] tbody'))
      assert.equal(await audit().getByRole('button',{name:'查询操作审计'}).count(),0)
    }finally{await page.unroute(pattern,forbidden)}

    step('workspace-403-clears-pending-audit');await rows()
    let releaseLate,lateStarted
    const lateGate=new Promise(resolve=>{releaseLate=resolve}),lateArrival=new Promise(resolve=>{lateStarted=resolve})
    const late=async route=>{const actual=await route.fetch();lateStarted();await lateGate;await route.fulfill({response:actual}).catch(()=>{})}
    const contextPattern='**/api/v1/platform-workflow/v2/context?**'
    await page.route(pattern,late);await page.route(contextPattern,forbidden)
    try{
      await click(older());await lateArrival
      await click(root().getByRole('button',{name:'刷新账户',exact:true}))
      await root().getByText('MCP_SCOPE_REQUIRED',{exact:true}).first().waitFor()
      await page.waitForFunction(()=>!document.querySelector('[data-testid="sb-operation-audit"] tbody'))
      releaseLate();await page.waitForTimeout(250)
      assert.equal(await audit().locator('tbody').count(),0)
      assert.equal(await audit().getByRole('button',{name:'查询操作审计'}).count(),0)
    }finally{releaseLate();await page.unroute(pattern,late);await page.unroute(contextPattern,forbidden)}
    assert.deepEqual(pageErrors,[]);step('review-controls-complete')
  })
}catch(error){
  intakeLifecycle?.fail('intake harness',error);
  results.push({id:intakeLifecycle?'SB-UI-harness':'SB-UI-startup',status:'failed',error:String(intakeLifecycle?.primary??error)});
}
finally{
  let browserClosed=true;
  let browserObservation;
  if(intakeLifecycle){
    await intakeLifecycle.finish();
    browserObservation=intakeBrowser.intakeBrowserOutcome(intakeLifecycle.cleanup,intakeProcess,intakeProcessStages.has('stderr'));
    browserClosed=browserObservation.browserClosed;
    if(!browserClosed)results.push({id:'SB-UI-browser-cleanup',status:'failed',error:JSON.stringify(intakeLifecycle.cleanup)});
  }else{await context?.close();await browser?.close()}
  fs.writeFileSync('/work/results/ui-result.json',JSON.stringify({stage:'S-B',inputKind:'synthetic_engineering_controls_only',
    testScope:auditOnly?'operation_audit_original_App_bounded_paging_filters_scope_and_widths_not_full_stage':profitOnly?'profit_evidence_history_restricted_summary_and_ordinary_transfer_targeted_not_full_ui':transitionOnly?'transition_policy_plan_events_snapshot_history_affected_ui_not_full_stage_acceptance':performanceOnly?'platform_performance_only_not_full_ui_regression':coldOnly?'cold_preparation_only_not_full_ui_regression':intakeOnly?'intake_and_backfill_only_not_full_ui_regression':'original_app_affected_ui',
    originalAppBundle:true,realCandidateApi:true,production:false,realAccountPositive:'BLOCKED_EXTERNAL',
    results,screenshots,pageErrors,routeLifecycleCancellations,unrelatedLegacyServiceRequests:deniedRequests,browserClosed,
    ...(intakeLifecycle?{browserCleanup:intakeLifecycle.cleanup,browserDeadlineDiagnostic:intakeLifecycle.diagnostic,
      browserProcess:intakeProcess??null,stderrCoverage:browserObservation.stderrCoverage}:{}),
    overallStatus:results.some(r=>r.status!=='passed')?'failed':'passed'},null,2));
}
process.exitCode=results.some(r=>r.status!=='passed')?1:0;
