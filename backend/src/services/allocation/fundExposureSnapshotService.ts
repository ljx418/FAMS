import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { prisma } from '../../db/prisma.js'
import { getFundExposureContract } from './fundExposureContracts.js'
import {
  PORTFOLIO_EXPOSURE_POLICY_VERSION,
  type ExposurePositionInput,
  type ExposureSnapshotInput,
  type ExposureVector,
} from './portfolioExposureCalculator.js'

const execFileAsync = promisify(execFile)
const DAY_MS = 86_400_000
const SNAPSHOT_SCHEMA_VERSION = 'fams.fund-exposure-snapshot.v1'

type PositionRow = {
  id: string
  assetId: string
  marketValue: number | null
  tags: string
  labels: string
  asset: { type: string; symbol: string; name: string; id?: string }
}

type ParsedAllocation = {
  reportDate: string
  stockPct: number
  bondPct: number
  cashPct: number
  netAssetBillion: number | null
  sourceRow: string
}

const normalizeSymbol = (symbol: string) => String(symbol || '').trim().replace(/\.(SH|SZ|BJ)$/i, '')
const parseStrings = (value: string) => {
  try {
    const parsed = JSON.parse(value || '[]')
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}
const isAlipayPosition = (position: PositionRow) => parseStrings(position.labels).includes('账户:支付宝')
  || parseStrings(position.tags).some((tag) => tag.startsWith('支付宝·'))
const classifyAlipayBucket = (position: PositionRow): 'cash' | 'gold' | 'bond' | 'equity' | null => {
  if (!isAlipayPosition(position)) return null
  const markers = [...parseStrings(position.tags), ...parseStrings(position.labels)]
  if (markers.some((value) => value.includes('资产桶:黄金') || value === '支付宝·黄金')) return 'gold'
  if (markers.some((value) => value.includes('资产桶:债券') || value === '支付宝·债券')) return 'bond'
  if (markers.some((value) => value.includes('资产桶:现金') || value === '支付宝·现金') || position.asset.type === 'cash') return 'cash'
  if (markers.some((value) => value.includes('资产桶:权益') || value === '支付宝·权益')) return 'equity'
  return null
}
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const round = (value: number, precision = 4) => {
  const factor = 10 ** precision
  return Math.round((value + Number.EPSILON) * factor) / factor
}

export function validateFundExposureSnapshotCandidate(input: {
  symbol: string
  exposureType: string
  reportDate: Date
  publishedAt: Date
  asOf: Date
  sourceProvider?: string | null
  sourceRef?: string | null
  sourceHash?: string | null
  recognizedRiskPct?: number | null
}) {
  if (!input.sourceProvider || !input.sourceRef || !input.sourceHash) return `fund_exposure_untrusted:${input.symbol}`
  if (input.publishedAt > input.asOf || input.reportDate > input.asOf) return `fund_exposure_future_report:${input.symbol}`
  const ageDays = Math.floor((input.asOf.getTime() - input.reportDate.getTime()) / DAY_MS)
  const maximumAgeDays = input.exposureType === 'contract_passthrough' ? 365 : 135
  if (ageDays > maximumAgeDays) return `fund_exposure_stale:${input.symbol}`
  if (input.exposureType !== 'contract_passthrough') {
    const recognized = Number(input.recognizedRiskPct)
    if (!Number.isFinite(recognized) || recognized < 80 || recognized > 130) {
      return `fund_exposure_normalization_out_of_range:${input.symbol}`
    }
  }
  return null
}

function directVector(bucket: ReturnType<typeof classifyAlipayBucket>): ExposureVector | null {
  if (!bucket) return null
  return {
    cash: bucket === 'cash' ? 100 : 0,
    gold: bucket === 'gold' ? 100 : 0,
    bond: bucket === 'bond' ? 100 : 0,
    equity: bucket === 'equity' ? 100 : 0,
  }
}

function isFundProduct(position: PositionRow) {
  const type = position.asset.type.toLowerCase()
  if (['fund', 'bond_fund'].includes(type)) return true
  if (!/^\d{6}$/.test(normalizeSymbol(position.asset.symbol))) return false
  return /(基金|混合|债券|指数|联接|ETF)/i.test(position.asset.name)
}

function toSnapshotInput(row: any): ExposureSnapshotInput {
  return {
    id: row.id,
    exposureType: row.exposureType,
    reportDate: row.reportDate,
    publishedAt: row.publishedAt,
    sourceProvider: row.sourceProvider,
    sourceRef: row.sourceRef,
    sourceHash: row.sourceHash,
    normalizedStockPct: row.normalizedStockPct,
    normalizedBondPct: row.normalizedBondPct,
    normalizedGoldPct: row.normalizedGoldPct,
    rawCashPct: row.rawCashPct,
    uncertaintyPctPoint: row.uncertaintyPctPoint,
    policyVersion: row.policyVersion,
  }
}

class FundExposureSnapshotService {
  async preparePositionInputs(positions: PositionRow[], asOf: Date): Promise<ExposurePositionInput[]> {
    return Promise.all(positions.filter(isAlipayPosition).map(async (position) => {
      const bucket = classifyAlipayBucket(position)
      const base = {
        positionId: position.id,
        assetId: position.assetId,
        symbol: normalizeSymbol(position.asset.symbol),
        name: position.asset.name,
        assetType: position.asset.type,
        marketValue: Number(position.marketValue || 0),
        directBucket: bucket,
      }
      if (bucket === 'cash' || !isFundProduct(position)) {
        return { ...base, snapshot: null, directVector: directVector(bucket), blocker: bucket ? null : `fund_exposure_missing:${base.symbol}` }
      }
      try {
        const snapshot = await this.getOrCreateSnapshot(position, asOf)
        return { ...base, snapshot: toSnapshotInput(snapshot), directVector: null, blocker: null }
      } catch (error) {
        const code = error instanceof Error ? error.message : String(error)
        return { ...base, snapshot: null, directVector: null, blocker: code.includes(':') ? code : `fund_exposure_missing:${base.symbol}` }
      }
    }))
  }

  async getOrCreateSnapshot(position: PositionRow, asOf: Date) {
    const symbol = normalizeSymbol(position.asset.symbol)
    const existing = await prisma.fundExposureSnapshot.findFirst({
      where: { assetId: position.assetId, publishedAt: { lte: asOf }, reportDate: { lte: asOf } },
      orderBy: [{ reportDate: 'desc' }, { createdAt: 'desc' }],
    })
    if (existing && this.isEligible(existing, asOf)) return existing

    const contract = getFundExposureContract(symbol)
    if (contract) return this.createContractSnapshot(position, contract, asOf)
    return this.createReportedSnapshot(position, asOf)
  }

  private isEligible(snapshot: any, asOf: Date) {
    return validateFundExposureSnapshotCandidate({
      symbol: snapshot.assetId,
      exposureType: snapshot.exposureType,
      reportDate: snapshot.reportDate,
      publishedAt: snapshot.publishedAt,
      asOf,
      sourceProvider: snapshot.sourceProvider,
      sourceRef: snapshot.sourceRef,
      sourceHash: snapshot.sourceHash,
      recognizedRiskPct: snapshot.recognizedRiskPct,
    }) === null
  }

  private async createContractSnapshot(position: PositionRow, contract: NonNullable<ReturnType<typeof getFundExposureContract>>, asOf: Date) {
    const reviewedAt = new Date(`${contract.reviewedAt}T00:00:00.000Z`)
    const validThrough = new Date(`${contract.validThrough}T23:59:59.999Z`)
    if (reviewedAt > asOf || asOf > validThrough) throw new Error(`fund_exposure_contract_stale:${contract.symbol}`)
    const vector = {
      stock: contract.exposureClass === 'equity' ? 100 : 0,
      bond: contract.exposureClass === 'bond' ? 100 : 0,
      gold: contract.exposureClass === 'gold' ? 100 : 0,
    }
    const uncertainty = Math.min(5, Math.max(1, (100 - contract.minimumTargetExposurePct) / 2))
    const sourceHash = hash(JSON.stringify(contract))
    const data = {
      assetId: position.assetId,
      reportDate: reviewedAt,
      publishedAt: reviewedAt,
      exposureType: 'contract_passthrough',
      sourceProvider: contract.sourceProvider,
      sourceRef: contract.sourceRef,
      sourceHash,
      rawStockPct: vector.stock,
      rawBondPct: vector.bond,
      rawGoldPct: vector.gold,
      rawCashPct: null,
      rawOtherPct: null,
      normalizedStockPct: vector.stock,
      normalizedBondPct: vector.bond,
      normalizedGoldPct: vector.gold,
      recognizedRiskPct: 100,
      normalizationMethod: 'reviewed_contract_passthrough_v1',
      confidence: 'contract_reviewed',
      uncertaintyPctPoint: uncertainty,
      minimumTargetExposurePct: contract.minimumTargetExposurePct,
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      policyVersion: PORTFOLIO_EXPOSURE_POLICY_VERSION,
      evidenceRefsJson: JSON.stringify([contract.sourceRef, contract.version, contract.evidenceNote]),
    }
    return prisma.fundExposureSnapshot.upsert({
      where: { assetId_reportDate_sourceHash: { assetId: position.assetId, reportDate: reviewedAt, sourceHash } },
      create: data,
      update: {},
    })
  }

  private async createReportedSnapshot(position: PositionRow, asOf: Date) {
    const symbol = normalizeSymbol(position.asset.symbol)
    const sourceRef = `https://fundf10.eastmoney.com/zcpz_${symbol}.html`
    const html = await this.fetchHtml(sourceRef)
    const allocation = this.parseLatestAllocation(html, asOf)
    if (!allocation) throw new Error(`fund_exposure_missing:${symbol}`)
    const reportDate = new Date(`${allocation.reportDate}T00:00:00.000Z`)
    const ageDays = Math.floor((asOf.getTime() - reportDate.getTime()) / DAY_MS)
    if (ageDays < 0) throw new Error(`fund_exposure_future_report:${symbol}`)
    if (ageDays > 135) throw new Error(`fund_exposure_stale:${symbol}`)
    const recognizedRiskPct = round(allocation.stockPct + allocation.bondPct)
    if (recognizedRiskPct < 80 || recognizedRiskPct > 130) throw new Error(`fund_exposure_normalization_out_of_range:${symbol}`)
    const normalizedStockPct = round(allocation.stockPct / recognizedRiskPct * 100)
    const normalizedBondPct = round(allocation.bondPct / recognizedRiskPct * 100)
    const normalizedGoldPct = 0
    const uncertaintyPctPoint = Math.min(3, 0.5 + 0.5 * Math.floor(ageDays / 30))
    const sourceHash = hash(allocation.sourceRow)
    const rawOtherPct = round(100 - allocation.stockPct - allocation.bondPct - allocation.cashPct)
    const data = {
      assetId: position.assetId,
      reportDate,
      // The provider page was observed at this workflow as-of. This is the earliest
      // date the local system can honestly prove it knew the report.
      publishedAt: asOf,
      exposureType: 'reported_allocation',
      sourceProvider: 'eastmoney_f10_zcpz',
      sourceRef,
      sourceHash,
      rawStockPct: allocation.stockPct,
      rawBondPct: allocation.bondPct,
      rawGoldPct: 0,
      rawCashPct: allocation.cashPct,
      rawOtherPct,
      normalizedStockPct,
      normalizedBondPct,
      normalizedGoldPct,
      recognizedRiskPct,
      normalizationMethod: 'recognized_stock_bond_gold_normalized_excluding_fund_cash_v1',
      confidence: 'trusted_mirror_report',
      uncertaintyPctPoint,
      minimumTargetExposurePct: null,
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      policyVersion: PORTFOLIO_EXPOSURE_POLICY_VERSION,
      evidenceRefsJson: JSON.stringify([sourceRef, `report-date:${allocation.reportDate}`, `source-hash:sha256:${sourceHash}`]),
    }
    return prisma.fundExposureSnapshot.upsert({
      where: { assetId_reportDate_sourceHash: { assetId: position.assetId, reportDate, sourceHash } },
      create: data,
      update: {},
    })
  }

  private async fetchHtml(sourceRef: string) {
    const { stdout } = await execFileAsync('curl', [
      '-L', '--silent', '--show-error', '--max-time', '20', '-A', 'Mozilla/5.0',
      '-e', 'https://fundf10.eastmoney.com/', sourceRef,
    ], { maxBuffer: 3 * 1024 * 1024 })
    const html = stdout.toString()
    if (!html.includes('资产配置')) throw new Error('fund_exposure_untrusted_source')
    return html
  }

  private parseLatestAllocation(html: string, asOf: Date): ParsedAllocation | null {
    const rows: ParsedAllocation[] = []
    const regex = /<tr><td>(\d{4}-\d{2}-\d{2})<\/td><td class="tor">(---|[\d.]+%)<\/td><td class="tor">(---|[\d.]+%)<\/td><td class="tor">(---|[\d.]+%)<\/td><td class="tor">([\d.]+)<\/td><\/tr>/g
    let match: RegExpExecArray | null
    while ((match = regex.exec(html)) !== null) {
      const reportDate = new Date(`${match[1]}T00:00:00.000Z`)
      if (reportDate > asOf) continue
      const number = (value: string) => value === '---' ? 0 : Number(value.replace('%', ''))
      rows.push({
        reportDate: match[1],
        stockPct: number(match[2]),
        bondPct: number(match[3]),
        cashPct: number(match[4]),
        netAssetBillion: Number.isFinite(Number(match[5])) ? Number(match[5]) : null,
        sourceRow: match[0],
      })
    }
    return rows.sort((left, right) => right.reportDate.localeCompare(left.reportDate))[0] || null
  }
}

export const fundExposureSnapshotService = new FundExposureSnapshotService()

