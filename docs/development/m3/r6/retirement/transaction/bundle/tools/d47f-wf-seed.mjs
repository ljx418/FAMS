// 第 47 批 D 闭环 47f · 两工作流安装后复验 · 合成种子（沿用 47e 真实用例与离线原资源）。
// 运行方式（单元内，cwd=<新根>/C/backend）：
//   node <新根>/node_modules/tsx/dist/cli.mjs /tmp/tools/d47f-wf-seed.mjs
// 纪律：只写本单元 tmpfs 合成账本；零真实账户、零真实服务、零交易；不改动新根任何字节。
// 与 47e 的唯一口径差异：不布置 vol 历史行（见 skipped 说明），同花顺正式入口本身仍被真实执行。
import fs from "node:fs"
import { createRequire } from "node:module"
import { createHash } from "node:crypto"
import { pathToFileURL } from "node:url"

const ROOT = process.env.D47F_ROOT
const OUT = process.env.D47F_OUT
const HOLD = process.env.D47F_HOLD || "d47f-wf-hold"
if (!ROOT || !OUT) { console.error("REFUSE: 需要 D47F_ROOT 与 D47F_OUT"); process.exit(2) }
const BACKEND = ROOT + "/C/backend"
const sha = (s) => createHash("sha256").update(s).digest("hex")

const require = createRequire(BACKEND + "/package.json")
const { Prisma } = require("@prisma/client")
const { prisma } = await import(pathToFileURL(BACKEND + "/src/db/prisma.js").href)
const { positionArchive } = await import(pathToFileURL(BACKEND + "/tests/r4positionArchive.js").href)

let code = 0
try {
  const pos = await positionArchive("buy")
  for (const id of ["default", "foreign"]) {
    await prisma.user.create({ data: { id, email: id + "@example.invalid", name: "fixture", passwordHash: "disabled" } })
  }
  const seeded = []
  for (const id of ["buy", "foreign"]) {
    const userId = id === "foreign" ? id : "default"
    const report = { ...pos.report, reviewId: id }
    const completedAt = new Date(pos.report.completedAt)
    if (!(+completedAt < Date.now())) throw new Error("历史夹具日期晚于当前时间")
    const operationId = "op-" + id
    await prisma.operation.create({ data: {
      id: operationId, userId, type: "daily_portfolio_review", status: "completed", completedAt,
      inputJson: JSON.stringify({ brokerWorkflow: false, oneClickContext: pos.oneClickContext }),
      resultJson: JSON.stringify({ reviewId: id, status: "completed" }),
    } })
    await prisma.dailyReviewRun.create({ data: {
      id, userId, operationId, sessionType: "manual", triggerSource: "user", status: "completed",
      completedAt, generatedAt: completedAt, reportJson: JSON.stringify(report),
    } })
    seeded.push({ reviewId: id, userId, operationId })
  }

  // 持仓截图：与 47e seedBrokerHoldingsCapture 同口径；confirmedAt 取当前，落在 15 分钟确认窗内。
  const now = new Date()
  const seedRow = async (name, data) => {
    const model = Prisma.dmmf.datamodel.models.find((m) => m.name === name)
    if (!model) throw new Error("模型不存在：" + name)
    const fields = model.fields.filter((f) => f.kind === "scalar" && (f.isRequired || f.name in data))
    const columns = fields.map((f) => '"' + f.name + '"').join(",")
    const values = fields.map((f) => data[f.name] ?? (f.type === "DateTime" ? now : (f.type === "String" || f.type === "Json") ? "{}" : 0))
    await prisma.$executeRawUnsafe(
      "INSERT INTO \"" + name + "\" (" + columns + ") VALUES (" + fields.map(() => "?").join(",") + ")", ...values)
  }
  await seedRow("ScreenshotCapture", {
    id: HOLD, userId: "default", accountSource: "tonghuashun", status: "confirmed",
    confirmedAt: now, capturedAt: now, updatedAt: now, sha256: sha(HOLD), documentType: "broker",
  })
  const rows = [
    ["holding", { symbol: "510000", quantity: 500, sellableQuantity: 500, marketValue: 10000 }],
    ["holding", { symbol: "510001", quantity: 100, sellableQuantity: 0, marketValue: 1000 }],
    ["account_summary", { cashBalance: 120000, availableCash: 118195, totalAssets: 500000, stockMarketValue: 11000 }],
  ]
  for (const [rowIndex, [rowType, fields]] of rows.entries()) {
    await seedRow("ScreenshotCaptureRow", {
      id: HOLD + "-" + rowIndex, captureId: HOLD, rowIndex, rowType, status: "confirmed",
      fieldsJson: JSON.stringify(fields), updatedAt: now,
    })
  }

  const doc = {
    phase: "d47f-wf-seed",
    ok: true,
    root: "本单元 tmpfs 内的新根（非宿主路径）",
    seededReviews: seeded,
    holdingsCaptureId: HOLD,
    skipped: [{
      fixture: "tests/r4volFixture.ts:syntheticVolatilityReport",
      reason: "该夹具硬编码断言 cwd=/work/C/backend 与 DATABASE_URL=file:/work/C/test.db；宿主不存在 /work，且不得在宿主根文件系统新建挂载点，故不布置 vol 历史行。同花顺正式入口本身仍被真实执行并生成新业务 ID。",
    }],
    syntheticOnly: true,
    realAccount: false,
    realService: false,
    trade: false,
  }
  fs.writeFileSync(OUT + "/wf-seed.json", JSON.stringify(doc, null, 2) + "\n", { flag: "wx" })
  console.log(JSON.stringify({ phase: doc.phase, ok: true, reviews: seeded.length, hold: HOLD }))
} catch (e) {
  console.error("WF_SEED_FAILED " + String((e && e.stack) || e))
  code = 6
} finally {
  try { await prisma.$disconnect() } catch { /* 断开失败不影响已写入的回执 */ }
}
process.exit(code)
