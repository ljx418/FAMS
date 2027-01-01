import assert from 'node:assert/strict';
import fs from 'node:fs';
import cp from 'node:child_process';
import netPath from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { Prisma } from '@prisma/client';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import { sandbox, replayAt, sampleTape } from './market.mjs';
sandbox();
const dir = '/work/C/backend', file = '/work/C/test.db';
assert.equal(process.cwd(), dir);
assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1');
assert.equal(process.env.FAMS_PLATFORM_CANDIDATE, '1');
assert.equal(process.env.FAMS_TEST_ISOLATED_DB, '1');
assert.equal(process.env.DATABASE_URL, 'file:' + file);
assert.equal(process.env.FAMS_SQLITE_DATABASE_PATH, file);
assert.equal(fs.statfsSync('/work/C').type, 0x1021994);
assert(!fs.existsSync(file) && !fs.existsSync('/mnt') && !fs.existsSync('/home'));
assert.deepEqual(fs.readFileSync('/proc/net/dev', 'utf8').trim().split('\n').slice(2).map(l => l.split(':')[0].trim()), ['lo']);
const hash = (v) => createHash('sha256').update(v).digest('hex'), sha = hash;
const say = (tag, v) => console.log('EXP325 ' + tag + ' ' + JSON.stringify(v));
const schema = fs.readFileSync('prisma/schema.prisma');
say('schema', { digest: sha(schema), count: Prisma.dmmf.datamodel.models.length });
assert.equal(sha(schema), '00cda8317398815efb1cd70350ce6fda989192f4454ace34cf779e20af97c164');
const sql = cp.execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'diff', '--from-empty', '--to-schema-datamodel', 'prisma/schema.prisma', '--script'], { encoding: 'utf8', timeout: 15000, env: { ...process.env, CHECKPOINT_DISABLE: '1', PRISMA_HIDE_UPDATE_MESSAGE: '1', PRISMA_CLI_QUERY_ENGINE_TYPE: 'library', PRISMA_SCHEMA_ENGINE_BINARY: '/work/C/backend/node_modules/@prisma/engines/schema-engine-debian-openssl-3.0.x' } });
assert(!/ATTACH|DROP TABLE|VACUUM/i.test(sql));
const deltaMs = Date.parse('2026-12-30T02:00:00+00:00') - Date.now();
replayAt(deltaMs);
const ddl = new DatabaseSync(file);
ddl.exec(sql);
const windows = ['Operation', 'DailyReviewRun'];
for (const table of windows)
    ddl.exec('CREATE INDEX ' + table + '_updatedAt_idx ON ' + table + '(updatedAt)');
const count = ddl.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").get().n;
assert.equal(count, Prisma.dmmf.datamodel.models.length);
say('ddl', { count, sha: sha(sql), page: ddl.prepare('PRAGMA page_size').get().page_size });
ddl.close();
const { prisma: db } = await import('../dist/db/prisma.js');
const prisma = db;
const { hash: canonicalHash } = await import('../dist/platform/account-context/contracts.js');
const { portfolioAllocationPlanService: plans } = await import('../dist/services/allocation/portfolioAllocationPlanService.js');
const { ALIPAY_CONSERVATIVE_TRANSITION_POLICY: policy, ALIPAY_TARGET_INSTRUMENT_PLAN: instruments, ALIPAY_TARGET_TRANSITION_SCHEDULE: schedule } = await import('../dist/services/allocation/alipayAllocationStrategy.js');
const userId = 'default', channel = 'tonghuashun', symbol = '510000';
const now = new Date(), before = new Date(+now - 6 * 86400000);
const shanghaiDay = (at) => new Date(at.getTime() + 28800000).toISOString().slice(0, 10);
const dayOf = (d) => shanghaiDay(new Date(+now - d * 86400000));
const weekday = (new Date(+now + 28800000).getUTCDay() + 6) % 7;
const dayA = dayOf(weekday + 4), dayB = dayOf(weekday + 3), prevDay = dayOf(1), sampleDay = dayOf(0);
const path = '/work/C/demo-broker.json';
const writeFile = fs.promises.writeFile;
const input = {
    now, assetType: 'stock', currentQuantity: 500, sellableQuantity: 500,
    currentClose: 20, livePrice: 20, atr14: 1, quoteFresh: true, quoteAgeSeconds: 120,
    quoteAsOf: new Date(+now - 120000).toISOString(),
    portfolioValue: 50000, cashBudget: 12000, availablePortfolioBuyBudget: 4000,
    config: {
        schemaVersion: 'fams.grid-strategy.v2', templateId: 'synthetic', name: '合成防御网格',
        mode: 'downtrend_defensive',
        fixedAnchor: { price: 20, asOf: prevDay, reanchorOnlyAfter: ['completed_fill_cycle'] },
        allocation: { core: 400, satellite: 300, reboundExit: 100, hardCap: 800 },
        riskPolicy: {
            cashFloorPercent: 15, feeReserve: 8, unfilledSellProceedsCountAsCash: false,
            pauseRule: { metric: 'daily_close', operator: 'below', threshold: 18,
                action: 'pause_pending_net_buys', appliesTo: 'capacity_build' },
        },
        levels: [
            { orderRef: 'B', side: 'buy', price: 19, quantity: 200, orderRole: 'capacity_build',
                activationStatus: 'active', rationale: '建仓' },
            { orderRef: 'S', side: 'sell', price: 21, quantity: 100, orderRole: 'satellite_cycle',
                activationStatus: 'active', rationale: '卫星卖出' },
        ],
    },
};
const [main] = await db.$queryRaw `PRAGMA database_list`;
assert.equal(main.file, '/work/C/test.db');
const { createAccountApplicationHost, attachExistingAccountApplicationHost } = await import('../dist/platform/account-context/applicationHost.js');
const settings = { database: db, closeDatabase: async () => { }, principals: [], inputKind: 'synthetic_control' };
assert.equal(await attachExistingAccountApplicationHost(settings), null);
const host = await createAccountApplicationHost(settings);
await host.close();
const live = await attachExistingAccountApplicationHost(settings);
assert(live?.application, 'ACCOUNT_HOST_FAILED');
await live.close();
say('initialized', { attached: true });
async function seed(model, values) {
    const fields = Prisma.dmmf.datamodel.models.find(m => m.name === model).fields
        .filter(f => f.kind === 'scalar' && (f.name in values || (f.isRequired && !f.hasDefaultValue)));
    const names = fields.map(f => '"' + (f.dbName ?? f.name) + '"');
    await db.$executeRawUnsafe('INSERT INTO "' + model + '" (' + names.join(',') + ') VALUES (' + fields.map(() => '?').join(',') + ')', ...fields.map(f => values[f.name] ?? (f.type === 'DateTime' ? before : f.type === 'String' ? '{}' : 0)));
}
const asOf = before.toISOString(), validUntil = new Date(+now + 86400000).toISOString();
const state = JSON.stringify({ strategy_version: 'synthetic', positions: [], grid_pair_ledger: [],
    historical_fill_ledger: { events: [
            { local_event_id: 'a-buy', symbol, event_type: 'BUY', date: dayA, reference_quantity_as_displayed: 200, unit_price: 18 },
            { local_event_id: 'b-buy', symbol, event_type: 'BUY', date: dayB, reference_quantity_as_displayed: 200, unit_price: 17 },
            { local_event_id: 'b-sell', symbol, event_type: 'SELL', date: dayB, reference_quantity_as_displayed: 100, unit_price: 21 },
        ] }, cash_policy: {
        userId, accountId: channel, asOf, validUntil, transactionGrade: true, preciseDrafts: true,
        exceptionLedger: 'clear', exceptionReceipt: 'synthetic', inventoryFloors: { [symbol]: { S: 21 } }
    } });
await writeFile(path, state, { flag: 'wx', mode: 0o400 });
const calendar = { sourceRef: 'SYNTHETIC-EXPERIENCE', asOf, validUntil, latestCompleteSession: prevDay,
    tradingIntervals: [prevDay, sampleDay].map(day => ({ opensAt: day + 'T01:30:00Z', closesAt: day + 'T07:00:00Z' })) };
const ledger = { userId, accountId: channel, statePath: path, stateSha256: hash(state),
    calendar: { ...calendar, sourceSha256: canonicalHash(calendar) } };
const strategyKey = 'grid:downtrend:' + userId + ':CN:' + symbol;
const config = { ...input.config, fixedAnchor: { ...input.config.fixedAnchor, price: 24, asOf: dayA },
    levels: input.config.levels.map(level => ({ ...level, price: level.side === 'buy' ? 22.8 : 25.2 })) };
await seed('User', { id: userId, name: '隔离体验样例', email: 'example@invalid.test', passwordHash: 'disabled' });
await seed('Asset', { id: 'asset', symbol, name: '隔离样例·防御仓', type: 'stock', exchange: 'SH' });
await seed('Position', { id: 'holding', assetId: 'asset', userId, status: 'open', quantity: 500, avgCost: 20, currentPrice: 20,
    marketValue: 10000, tags: '[]', labels: '[]', updatedAt: before });
await seed('Strategy', { id: 'strategy', userId, type: 'grid_downtrend_defensive', name: '样例防御波动', isActive: true });
await seed('StrategyVersion', { id: 'base', strategyId: 'strategy', strategyKey, activatedAt: before, isActive: true,
    versionBundleJson: JSON.stringify(config), validationJson: JSON.stringify({ reanchor: { symbol, market: 'CN', assetType: 'stock' } }) });
await seed('ScreenshotCapture', { id: 'hold', userId, accountSource: channel, status: 'confirmed', confirmedAt: now,
    capturedAt: now, sha256: hash('hold'), documentType: 'broker', updatedAt: now });
const rows = [['holding', { symbol, quantity: 500, sellableQuantity: 500, marketValue: 10000 }],
    ['account_summary', { cashBalance: 490000, availableCash: 490000, totalAssets: 500000, stockMarketValue: 10000 }]];
for (const [rowIndex, [rowType, fields]] of rows.entries()) {
    await seed('ScreenshotCaptureRow', { id: 'row-' + rowIndex, captureId: 'hold', rowIndex, rowType,
        fieldsJson: JSON.stringify(fields), status: 'confirmed', updatedAt: now });
}
// 上周两批已完成历史：全部成交、无活动外单、无预算占用；同名父单分属两批。
const hxA = 'hx-0606', hxB = 'hx-0607';
const atA = new Date(dayA + 'T02:00:00Z'), atB = new Date(dayB + 'T02:00:00Z');
let placeholder = 0;
async function seedHistory(model, values) {
    const fields = Prisma.dmmf.datamodel.models.find(m => m.name === model).fields
        .filter(f => f.kind === 'scalar' && (f.name in values || (f.isRequired && !f.hasDefaultValue)));
    const names = fields.map(f => '"' + (f.dbName ?? f.name) + '"');
    await db.$executeRawUnsafe('INSERT INTO "' + model + '" (' + names.join(',') + ') VALUES (' + fields.map(() => '?').join(',') + ')', ...fields.map(f => f.name in values ? values[f.name]
        : f.type === 'DateTime' ? before : f.type === 'String' ? '{"seed":' + (++placeholder) + '}' : 0));
}
async function hxCapture(id, when, rows) {
    await seedHistory('ScreenshotCapture', { id, userId, accountSource: channel, status: 'confirmed', confirmedAt: when,
        capturedAt: when, sha256: hash(id), documentType: 'broker', updatedAt: when });
    for (const [rowIndex, [rowType, fields]] of rows.entries())
        await seedHistory('ScreenshotCaptureRow', { id: id + '-' + rowIndex, captureId: id, rowIndex, rowType, status: 'confirmed',
            fieldsJson: JSON.stringify(fields), updatedAt: when });
}
async function hxBatch(id, at) {
    await seedHistory('Operation', { id: 'op-' + id, userId, type: 'daily_portfolio_review', status: 'completed', completedAt: at,
        idempotencyKey: 'idem-' + id, inputJson: JSON.stringify({ brokerWorkflow: true }) });
    await seedHistory('DailyReviewRun', { id, userId, operationId: 'op-' + id, sessionType: 'manual', status: 'completed',
        generatedAt: at, completedAt: at, reportJson: JSON.stringify({ reviewId: id }) });
    await seedHistory('GridPlan', { id: 'plan-' + id, userId, dailyReviewRunId: id, assetId: 'asset', strategyVersionId: 'base',
        mode: 'downtrend_defensive', status: 'draft' });
}
async function hxLeg(draft, ref, batchId, level, side, quantity, price, parentRef) {
    await seedHistory('GridOrderDraft', { id: draft, gridPlanId: 'plan-' + batchId, level, side, price, quantity, amount: price * quantity, status: 'active',
        conflictStatus: 'none', triggerConditionJson: JSON.stringify({ orderRef: ref, parentOrderRef: parentRef,
            orderRole: side === 'buy' ? 'capacity_build' : 'satellite_cycle' }) });
}
async function hxFill(txId, draft, side, quantity, price, fee, at) {
    const captureId = 'cap-' + txId, linked = new Date(+at + 1000);
    await hxCapture(captureId, at, [['trade', { symbol, side, quantity, price, fee, confirmationNo: txId }]]);
    await seedHistory('Transaction', { id: txId, userId, assetId: 'asset', type: side, quantity, price, amount: quantity * price, fee, broker: 'tonghuashun', notes: '隔离样例', status: 'confirmed',
        confirmationNo: txId, sleeveType: 'volatility', executedAt: at, positionEffect: 'record_only',
        positionId: 'holding', sourceCaptureRowId: captureId + '-0', sourceImportKey: 'import-' + txId });
    await seedHistory('PlanExecutionLink', { id: 'link-' + txId, userId, gridOrderDraftId: draft, confirmedBy: userId,
        confirmedAt: linked, matchStatus: 'confirmed', transactionId: txId, externalOrderObservationId: null });
    await seedHistory('GridOrderDraftEvent', { id: 'event-' + txId, gridOrderDraftId: draft, occurredAt: linked, quantity, price,
        eventType: 'filled', sourceType: 'transaction', sourceRef: 'transaction:' + txId,
        metadataJson: JSON.stringify({ planExecutionLinkId: 'link-' + txId }) });
}
await hxBatch(hxA, atA);
await hxBatch(hxB, atB);
await hxLeg('d-a-parent', 'PB', hxA, 1, 'buy', 200, 18, null);
await hxLeg('d-b-parent', 'PB', hxB, 1, 'buy', 200, 17, null);
await hxLeg('d-b-child', 'PS', hxB, 2, 'sell', 100, 21, 'PB');
await hxFill('t-a-buy', 'd-a-parent', 'buy', 200, 18, 5, new Date(+atA + 10000));
await hxFill('t-b-buy', 'd-b-parent', 'buy', 200, 17, 5, new Date(+atB + 10000));
await hxFill('t-b-sell', 'd-b-child', 'sell', 100, 21, 5, new Date(+atB + 70000));
let sampleFund, samplePortfolio, sampleRow;
export let reviewEvidenceId;
const admission = await (async () => {
    const now = new Date();
    const today = shanghaiDay(now);
    const dayStart = Date.parse(today + 'T00:00:00+08:00');
    const capturedAt = new Date(Math.max(dayStart + 1000, now.getTime() - 1800000));
    const exposureAsOf = new Date(Math.min(now.getTime(), Math.max(capturedAt.getTime() + 1000, now.getTime() - 900000)));
    const from = new Date(policy.controls.lastKnownRiskBucketIncreaseDate.gold + 'T00:00:00+08:00');
    const executedAt = new Date(Math.min(capturedAt.getTime(), Math.max(from.getTime() + 60000, capturedAt.getTime() - 86400000)));
    assert.ok(capturedAt <= now && shanghaiDay(capturedAt) === today, 'CAPTURE_DAY_MISMATCH');
    assert.ok(exposureAsOf >= capturedAt && exposureAsOf <= now, 'EXPOSURE_WINDOW_INVALID');
    assert.ok(executedAt >= from && executedAt <= capturedAt, 'LEDGER_WINDOW_INVALID:' + from.toISOString());
    // 确认的持仓截图与流水截图；流水只放一笔已结算卖出，净到账日由请求收据给出。
    const portfolioId = randomUUID();
    const ledgerId = randomUUID();
    const portfolioSha = sha('synthetic-portfolio-capture');
    const ledgerSha = sha('synthetic-ledger-capture');
    const assetId = randomUUID();
    const holdingRowId = randomUUID();
    const tradeRowId = randomUUID();
    const tradeKey = ledgerSha + ':0:trade';
    const symbol = '002611';
    assert.equal(instruments.find(i => i.symbol === symbol)?.bucket, 'gold');
    await prisma.asset.create({ data: { id: assetId, symbol, name: '合成基金', type: 'fund', currency: 'CNY', exchange: 'CN' } });
    await prisma.screenshotCapture.create({ data: {
            id: portfolioId, userId, accountSource: 'alipay', documentType: 'fund_portfolio', mimeType: 'image/png',
            storagePath: '/work/C/synthetic-portfolio.png', sha256: portfolioSha, sizeBytes: 1024,
            capturedAt, status: 'confirmed', confirmedAt: capturedAt, confirmedBy: 'synthetic-test-only',
        } });
    await prisma.screenshotCaptureRow.create({ data: {
            id: holdingRowId, captureId: portfolioId, assetId, rowType: 'holding', rowIndex: 0, status: 'confirmed',
            fieldsJson: JSON.stringify({ symbol }), importKey: 'holding:0', confirmedAt: capturedAt,
        } });
    await prisma.screenshotCapture.create({ data: {
            id: ledgerId, userId, accountSource: 'alipay', documentType: 'fund_transaction', mimeType: 'image/png',
            storagePath: '/work/C/synthetic-ledger.png', sha256: ledgerSha, sizeBytes: 1024,
            capturedAt, status: 'confirmed', confirmedAt: capturedAt, confirmedBy: 'synthetic-test-only',
        } });
    const tradeFields = {
        symbol, accountId: 'alipay', transactionBasis: 'fund_notional', entryType: 'sell', status: 'confirmed',
        amount: 495, shares: 250, executedAt: executedAt.toISOString(),
    };
    await prisma.screenshotCaptureRow.create({ data: {
            id: tradeRowId, captureId: ledgerId, assetId, rowType: 'trade', rowIndex: 0, status: 'confirmed',
            fieldsJson: JSON.stringify(tradeFields), importKey: tradeKey, confirmedAt: capturedAt,
        } });
    await prisma.externalFundLedgerEntry.create({ data: {
            id: randomUUID(), userId, accountId: 'alipay', assetId, sourceCaptureRowId: tradeRowId,
            sourceImportKey: tradeKey, entryType: 'sell', amount: 495, shares: 250, status: 'confirmed', executedAt,
        } });
    // 目标策略版本：真实 transitionPolicy / transitionSchedule 与 10/30/30/30。
    const targetConfig = {
        schemaVersion: 'fams.portfolio-strategy-config.v1',
        role: 'target_policy',
        accountScope: 'alipay_investment_account',
        outsideCashIncluded: false,
        weights: { cash: 10, gold: 30, bond: 30, equity: 30 },
        accountTotal: 10000,
        asOf: exposureAsOf.toISOString(),
        sourceRef: 'synthetic-target-policy',
        sourceHash: sha('synthetic-target-policy'),
        rebalance: {
            reviewFrequency: 'weekly_last_common_trading_day',
            driftThresholdPercentagePoints: 3,
            comparison: 'strictly_greater_than',
            executionTiming: 'next_common_trading_day_close',
        },
        instrumentSlices: instruments,
        transitionSchedule: schedule,
        transitionPolicy: policy,
        sourceOperationId: 'synthetic-target-operation',
    };
    await prisma.managedStrategyConfigVersion.create({ data: {
            id: randomUUID(), userId, strategyKey: 'defensive_permanent_portfolio', version: 1, status: 'active',
            schemaVersion: targetConfig.schemaVersion, configJson: JSON.stringify(targetConfig),
            configHash: sha(JSON.stringify(targetConfig)), reason: 'synthetic-test-only',
            createdBy: 'synthetic-test-only', activatedBy: 'synthetic-test-only', activatedAt: now,
        } });
    // 就绪暴露：桶金额合计等于账户总额，区间自洽，且带 ratioPct 供建议构建读取。
    const accountTotal = 10000;
    const bucketAmounts = { cash: 3000, gold: 1000, bond: 4000, equity: 2000 };
    const effectiveExposure = Object.fromEntries(Object.entries(bucketAmounts).map(([key, amount]) => [key, {
            amount, lowerAmount: amount, upperAmount: amount, ratioPct: amount * 100 / accountTotal,
        }]));
    const exposureId = randomUUID();
    const exposureMaterial = {
        positionSnapshotRef: 'screenshot-capture:' + portfolioId,
        accountTotal,
        policyHash: sha('synthetic-exposure-policy'),
        effectiveExposureJson: JSON.stringify(effectiveExposure),
        positionContributionsJson: '[]',
        fundExposureInputsJson: '{}',
        dataQualityJson: '{"status":"ready"}',
    };
    await prisma.portfolioExposureSnapshot.create({ data: {
            id: exposureId, userId, operationId: null, positionSnapshotRef: exposureMaterial.positionSnapshotRef,
            accountTotal, positionMarketValueTotal: 7000, unreconciledAccountValue: 0,
            calculationMode: 'economic_exposure_lookthrough', policyVersion: 'synthetic-v1',
            policyHash: exposureMaterial.policyHash, asOf: exposureAsOf,
            directAllocationJson: '{}', effectiveExposureJson: exposureMaterial.effectiveExposureJson,
            positionContributionsJson: exposureMaterial.positionContributionsJson,
            fundExposureInputsJson: exposureMaterial.fundExposureInputsJson,
            dataQualityJson: exposureMaterial.dataQualityJson, blockerCodesJson: '[]', warningCodesJson: '[]',
            inputHash: 'sha256:' + sha(JSON.stringify(exposureMaterial)),
            schemaVersion: 'fams.portfolio-exposure-snapshot.v1',
        } });
    // 长期回测历史结果：无资格、不足、analysisRows=[]，仅按现有合同组装，不合成研究通过。
    const study = {
        strategies: [
            { strategy: { role: 'current', weights: { cash: 30, gold: 10, bond: 40, equity: 20 } }, metrics: {} },
            { strategy: { role: 'target', weights: { cash: 10, gold: 30, bond: 30, equity: 30 } }, metrics: {} },
        ],
        currentExposureSnapshot: { id: exposureId },
        frozenRules: { driftThresholdPercentagePoints: 3 },
        dataAudit: { status: 'insufficient', items: [], sourceHash: sha('synthetic-study-source') },
        proxyContract: [],
        conclusion: { limitations: [] },
        period: { startDate: '2020-01-01', endDate: today },
    };
    const bundle = { schemaVersion: 'portfolio.lookthrough_long_horizon.bundle.v2', study, analysisRows: [] };
    const plain = Buffer.from(JSON.stringify(bundle), 'utf8');
    const compressed = gzipSync(plain, { level: 9 });
    const backtestOperationId = randomUUID();
    // This small input supports the review reader, not the research report viewer.
    reviewEvidenceId = backtestOperationId;
    await prisma.operation.create({ data: {
            id: backtestOperationId, userId, type: 'portfolio_lookthrough_long_horizon_run', status: 'completed',
            startedAt: now, completedAt: now, progressPct: 100, createdBy: 'synthetic-test-only',
            inputJson: '{}',
            resultJson: JSON.stringify({ summary: { synthetic: true, headline: '复盘专用样例，无研究曲线' }, payload: {
                    encoding: 'gzip+base64', checksumAlgorithm: 'sha256_bytes_v1', sha256: sha(plain),
                    uncompressedBytes: plain.byteLength, compressedBytes: compressed.byteLength,
                    data: compressed.toString('base64'),
                } }),
        } });
    // 前次有效计划仅作历史：活动行、真实读器可读，且不带 currentAdviceBinding。
    const { id: planId, planHash, reused: oldPlanReused } = await plans.saveActive({
        userId, expectedActivePlanHash: null, sourceOperationId: backtestOperationId,
        createdBy: 'synthetic-test-only',
        plan: {
            schemaVersion: 'fams.portfolio-allocation-plan.v3',
            planningModelVersion: 'all_bucket_cashflow.v2',
            asOfDate: today, userId, sourceOperationId: backtestOperationId,
        },
    });
    assert.equal(oldPlanReused, false);
    const activePlan = await plans.getActiveRowUsing(prisma, userId);
    assert.ok(activePlan, 'PLAN_ROW_UNREADABLE');
    assert.equal(activePlan.id, planId);
    assert.equal(activePlan.planHash, planHash);
    assert.equal(activePlan.version, 1);
    assert.ok(activePlan.plan, 'PLAN_JSON_UNREADABLE');
    assert.equal(activePlan.plan.currentAdviceBinding ?? null, null, '历史计划不得带当期建议绑定');
    sampleFund = assetId;
    samplePortfolio = portfolioId;
    sampleRow = holdingRowId;
    return { ledgerId, ledgerSha256: ledgerSha, receipts: [{ index: 0, day: shanghaiDay(executedAt) }] };
})();
const { portfolioDecisionSnapshotService } = await import('../dist/services/allocation/portfolioDecisionSnapshotService.js');
await portfolioDecisionSnapshotService.ensureStorage();
assert.equal((await db.$queryRawUnsafe('SELECT count(*) AS n FROM PortfolioDecisionSnapshot'))[0].n,0n);
const { accounts } = await import('./accounts.mjs');
const books=await accounts({db,userId,settings,now,channel,symbol,sampleFund,sampleRow,samplePortfolio,say});
say('seed', { trx: await db.transaction.count(), links: await db.planExecutionLink.count(), reviews: await db.dailyReviewRun.count(), config: await db.managedStrategyConfigVersion.count(), day: sampleDay });
const { positionAdviceService } = await import('../dist/services/position/positionAdviceService.js');
const { loadVerifiedCalendar, holdingsHistoryPreheatService, expectedPublishedStockDate } = await import('../dist/services/market-data/holdingsHistoryPreheatService.js');
const calendarData = await loadVerifiedCalendar();
assert(calendarData, 'MISSING_VERIFIED_CN_CALENDAR');
const through = expectedPublishedStockDate(now, calendarData.closedDates);
const market = sampleTape(through, calendarData.closedDates);
try {
    const { HoldingsHistoryPreheatService } = await import('../dist/services/market-data/holdingsHistoryPreheatService.js');
    const funds = new Map(books.alipay.shares.map(h=>[h.symbol,h.price]));
    // Exercise the original paging, valuation and history checks with local quote inputs.
    const adapter = {
        async identity(symbol) { assert(funds.has(symbol)); return 'var fS_code="'+symbol+'";'; },
        async page(symbol, pageIndex, from, to) {
            assert(funds.has(symbol));
            const rows=[];
            for(let i=0;i<260;i++){
                const d = new Date(Date.parse(through+'T00:00:00Z')-i*86400000), t=d.toISOString().slice(0,10);
                if(t>=from && t<=to && ![0,6].includes(d.getUTCDay()) && !new Set(calendarData.closedDates).has(t))
                    rows.push({FSRQ:t,LJJZ:funds.get(symbol)});
            }
            return { TotalCount: rows.length, PageIndex:pageIndex,
                Data:{ FundCode:symbol,LSJZList:rows.slice((pageIndex-1)*50,pageIndex*50) } };
        },
    };
    const nav = await new HoldingsHistoryPreheatService(db,adapter).run({userId,scope:'alipay'});
    say('syntheticNav',{through,items:nav.items.map(r=>[r.symbol,r.afterLastDate,r.status,r.insertedRows,r.errorCode])});
    assert.equal(nav.items.length,3);
    assert(nav.items.every(r=>r.afterLastDate===through&&r.insertedRows>90));
    const hot = await holdingsHistoryPreheatService.run({ userId, scope: 'broker', assetIds: ['asset'] });
    const a = await positionAdviceService.getPositionAdvice('holding', { useCache: true, externalAnalysisMode: 'none', skipBackgroundRefresh: true });
    const b = await positionAdviceService.getPositionAdvice('holding', { cacheOnly: true, skipBackgroundRefresh: true });
    say('lab-input', { calls: market.calls, cache: b.cache?.status, through, limit: calendarData.coverageThrough, rows: hot.items.map(r => [r.status, r.errorCode, r.afterLastDate, r.blockingReason, r.insertedRows]) });
    assert.equal(hot.items.length, 1);
    assert.equal(hot.items[0]?.afterLastDate, through);
}
finally {
    market.restore();
}
if (fs.existsSync('/work/C/docs/demo/classic.gz')) {
    const { installArchive } = await import('./archives.mjs');
    await installArchive(db, userId, say);
}
await db.$disconnect();
const { mkdtempSync, mkdirSync, writeFileSync } = fs;
function pins() {
    const principalId = userId, clock = () => now, asOf = now.toISOString(), until = validUntil, accountIds = ['alipay', 'tonghuashun'];
    const dir = mkdtempSync('/work/C/observed-');
    const root = dir + '/observation';
    mkdirSync(root, { mode: 0o700 });
    const write = (path, value) => {
        const bytes = Buffer.from(JSON.stringify(value));
        writeFileSync(path, bytes, { mode: 0o600, flag: 'wx' });
        return { bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    };
    const inputFiles = [];
    function member(path, role, value) {
        const pin = write(root + '/' + path, value);
        inputFiles.push({ path, role, ...pin });
        return pin;
    }
    const earlier = (seconds) => new Date(+clock() - seconds * 1000).toISOString();
    const observedAsOf = earlier(4), recordedAt = earlier(3);
    const observations = {};
    function packet(accountId) {
        const {captureId,cash,shares}=books[accountId]
        const columns={quantity:'quantity',sellableQuantity:'availableQuantity',frozenQuantity:'frozenQuantity',
            marketValue:'marketValue',averageCost:'avgCost',price:'currentPrice',symbol:'symbol'}
        const mapped=[], rows=[{rowId:accountId+'-summary',assetId:null,rowType:'account_summary',observedAsOf,recordedAt,
            values:{accountId,availableCash:String(cash)}}]
        for(const {rowId,assetId,price,quantity,symbol,holdingId,snapshotId} of shares){
            const values=accountId==='alipay'?{accountId,symbol,marketValue:String(price*quantity)}:{accountId,symbol,marketValue:String(price*quantity),quantity:String(quantity),availableQuantity:String(quantity),
                frozenQuantity:'0',avgCost:String(price),currentPrice:String(price)}
            const fields=Object.fromEntries(Object.entries(columns).map(([k,c])=>[k,{sourceRowId:rowId,sourceColumn:'ScreenshotCaptureRow.fieldsJson.'+c,value:values[c]??null}]))
            mapped.push({rowId,assetId,observedAsOf,recordedAt,sourcePositionIds:[holdingId],sourceSnapshotIds:[snapshotId],fields})
            rows.push({rowId,assetId,rowType:'holding',observedAsOf,recordedAt,values})
        }
        observations[accountId]={strictSnapshotIssued:false,fieldMappedHoldingsFromBaseSnapshot:mapped}
        return {current:{accountGroup:accountId,principalId,sourceAccountId:accountId,
            latestConfirmedCapture:{id:captureId,userId,createdAt:Date.parse(recordedAt),status:'confirmed'},captureFieldRows:rows,
            currentFeeRate:null,
            // Original legacy packet discriminator; no permission to trade or qualify a strategy.
            userCurrentConfirmation:{authority:'user_conversation_instruction',reference:'synthetic-test-only',
                confirmedLocalDate:'2026-11-27',inTransitObservation:'none',pendingOrdersObservation:'none',brokerVerified:false}},
            linkedPositionRows:shares.map(h=>({id:h.holdingId,userId,assetId:h.assetId})),
            linkedPositionSnapshots:shares.map(h=>({id:h.snapshotId,userId,assetId:h.assetId,positionId:h.holdingId,sourceCaptureId:captureId})),
            linkedAssets:shares.map(h=>({id:h.assetId,exchange:h.market,symbol:h.symbol,currency:'CNY'})),
            captureLinkedOrderObservations:[],captureLinkedTransactions:[]}
    }
    const files = {
        'alipay.json': member('alipay.json', 'observation', packet('alipay')),
        'tonghuashun.json': member('tonghuashun.json', 'observation', packet('tonghuashun')),
        'policies-and-assignments.json': member('policies-and-assignments.json', 'observation', { investmentPolicyVersions: [], managedStrategyVersions: [] }),
        'canonical-bars.json': member('canonical-bars.json', 'reference_only', []),
        'strategy-state-selected.json': member('strategy-state-selected.json', 'reference_only', []),
        'volatility-execution.json': member('volatility-execution.json', 'reference_only', []),
    };
    const manifest = member('manifest.json', 'source_manifest', {
        schema: 'fams.sb.current-source-return.v1', readOnly: true, db: { queryOnly: true, consistentTransaction: true },
        readWindowUtc: [earlier(2), earlier(1)], scope: { principalId, accountGroups: ['alipay', 'tonghuashun'] }, files,
    });
    member('partial-mapping.json', 'observation', {
        schema: 'fams.sb.current-source-partial-mapping.v1', baseManifestSha256: manifest.sha256,
        transactionsAreSeparate: true, supplementalReadWindowUtc: [earlier(1), asOf],
        accounts: observations,
    });
    member('readback.json', 'receipt', { baseManifestSha256: manifest.sha256, synthetic: true });
    const declarationPath = dir + '/usage.json';
    const declaration = write(declarationPath, { schemaVersion: 'fams.sb-source-use.v1', stageId: 'S-B',
        consumerPrincipal: principalId, userEvidenceRef: 'synthetic-test-only', allowedAccountIds: accountIds,
        allowedActions: ['observe_account'], issuedAt: asOf, validUntil: until, inputFiles });
    return { root, declarationPath, declarationBytes: declaration.bytes, declarationSha256: declaration.sha256,
        expectedPrincipalId: principalId, expectedAccountIds: accountIds, requiredUse: 'observe_account' };
}
const observation = pins();
const mount = f => { cp.execFileSync('/usr/bin/mount', ['--bind', f, f]); cp.execFileSync('/usr/bin/mount', ['-o', 'remount,bind,ro,nosuid,nodev', f]); };
mount(netPath.dirname(observation.root));
const { loadNormalSources } = await import('../dist/platform/account-context/normalSources.js');
const source = loadNormalSources({ observation }, new Date());
assert.equal(source.observations.size, 2, JSON.stringify([...source.blocked]));
const { runVerifiedSqliteBackup } = await import('../dist/services/runtime/sqliteBackupService.js');
const backup = await runVerifiedSqliteBackup({ databasePath: file, backupDir: '/work/C/backups/automatic', reason: 'isolated-experience-sample', retention: 3 });
assert.equal(backup.status, 'completed');
assert.equal(backup.manifest.foreignKeyViolationCount, 0);
assert.equal(backup.manifest.integrityCheck, 'ok');
assert.equal(hash(fs.readFileSync(backup.manifest.backupPath)), backup.manifest.sha256);
say('verified-backup', { bytes: backup.manifest.backupSizeBytes });
const port = 4000, front = 37813;
const origin = 'http://127.0.0.1:' + front;
const cfg = '/work/sample-appSettings.json';
const grant = { principalId: userId, accountIds: ['alipay', channel], scopes: ['platform:read', 'platform:write'] };
const appSettings = Buffer.from(JSON.stringify({
    schemaVersion: 'fams.sb-normal-startup.v1', mode: 'attached',
    entryPolicy: { trustedOrigins: [origin], sessionCookieName: 'fams_demo_session' },
    restGrants: [{ tokenEnv: 'FAMS_PLATFORM_GRANT_LAB', grant }], mcpGrants: [], localSessionGrant: { ...grant, scopes: [...grant.scopes, "archive.read"] }, observation, brokerLedger: ledger,
}));
fs.writeFileSync(cfg, appSettings, { flag: 'wx', mode: 0o400 });
for (const f of [cfg, path]) {
    cp.execFileSync('/usr/bin/mount', ['--bind', f, f]);
    cp.execFileSync('/usr/bin/mount', ['-o', 'remount,bind,ro,nosuid,nodev', f]);
}
const serverEnv = { SAMPLE_OFFSET: String(deltaMs), SAMPLE_THROUGH: through, SAMPLE_CLOSED: JSON.stringify([...calendarData.closedDates]), ...process.env, FAMS_CORS_ORIGINS: origin, FAMS_PLATFORM_MODE: 'attached', FAMS_PLATFORM_CONFIG_PATH: cfg, FAMS_PLATFORM_CONFIG_BYTES: String(appSettings.length), FAMS_PLATFORM_CONFIG_SHA256: sha(appSettings), FAMS_PLATFORM_GRANT_LAB: randomBytes(32).toString('hex'), FAMS_BROKER_STRATEGY_STATE_PATH: path, FAMS_DAILY_REVIEW_LLM_ENABLED: 'false', PORT: String(port), FAMS_BIND_HOST: '127.0.0.1' };
const locked = 'http://127.0.0.1:' + port;
async function api(url, payload, extra = {}) {
    assert(url.startsWith('/') && !url.startsWith('//'));
    const req = await fetch(locked + url, { method: payload ? 'POST' : 'GET', headers: { origin, ...(payload ? { 'content-type': 'application/json' } : {}), ...extra }, body: payload ? JSON.stringify(payload) : undefined, redirect: 'error', signal: AbortSignal.timeout(18000) });
    const txt = await req.text();
    let body;
    try {
        body = JSON.parse(txt);
    }
    catch {
        body = { size: txt.length };
    }
    return { code: req.status, body };
}
let logs = '', child, closed;
const append = (x) => { logs = (logs + String(x)).slice(-45000); };
async function stop() {
    if (!child)
        return;
    const running = child.exitCode === null && child.signalCode === null;
    if (running)
        child.kill('SIGTERM');
    const [code, signal] = await closed;
    say('exit', { running, code, signal, inputs: logs.match(/SYNTHETIC_QUOTE .+/)?.[0] });
    child = undefined;
    assert(running && code === 0 && signal === null);
}
async function start() {
    const args = ['--import', './presentation/synthetic.mjs', 'dist/index.js'];
    const proc = child = cp.spawn(process.execPath, args, { env: serverEnv, cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
    closed = once(proc, 'exit');
    proc.stdout.on('data', append);
    proc.stderr.on('data', append);
    const at = performance.now();
    let health;
    for (; performance.now() - at < 12000 && proc.exitCode === null && proc.signalCode === null;) {
        try {
            health = await api('/health');
        }
        catch (e) {
            if (e.cause?.code !== 'ECONNREFUSED')
                throw e;
        }
        if (health?.body.status === 'ok')
            break;
        await delay(480);
    }
    say('health', { ms: Math.round(performance.now() - at), ok: health?.body.status, lock: health?.body.writerLockValid, db: health?.body.database, storage: health?.body.runtimeHealth?.sqliteHealthy, ready: health?.body.runtimeHealth?.recoveryReady, recovery: health?.body.recovery?.status, exit: proc.exitCode });
    assert.equal(health?.body.status, 'ok');
}
const prefix = '/api/v1/daily-reviews', base = '/api/v1/positions/allocation-plan/default/review';
const request = { userId, sessionType: 'manual', holdingsCaptureId: 'hold', zeroNewTradesConfirmed: true, zeroOrdinaryOrdersConfirmed: true, zeroConditionalOrdersConfirmed: true };
export { start, stop, api, origin, front, prefix, base, request, admission, deltaMs, say, userId, channel, symbol, hxA, hxB, file, logs, hash, dir };
