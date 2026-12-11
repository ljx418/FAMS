export type ContractExposureClass = 'gold' | 'bond' | 'equity'

export type FundExposureContract = {
  symbol: string
  version: string
  exposureClass: ContractExposureClass
  minimumTargetExposurePct: number
  reviewedAt: string
  validThrough: string
  sourceProvider: string
  sourceRef: string
  evidenceNote: string
}

// This registry is deliberately explicit. Runtime code must never infer a passthrough
// vector from a fund name or an Alipay product-bucket label.
const contracts: FundExposureContract[] = [
  {
    symbol: '007467', version: 'contract-007467-2026-10-23-v1', exposureClass: 'equity',
    minimumTargetExposurePct: 90, reviewedAt: '2026-10-23', validThrough: '2027-10-22',
    sourceProvider: 'reviewed_fund_contract_registry',
    sourceRef: 'https://fundf10.eastmoney.com/jbgk_007467.html',
    evidenceNote: '中证红利低波动 ETF 联接基金；经人工审查的产品合同要求主要基金资产投资目标 ETF。',
  },
  {
    symbol: '002611', version: 'contract-002611-2026-10-23-v1', exposureClass: 'gold',
    minimumTargetExposurePct: 90, reviewedAt: '2026-10-23', validThrough: '2027-10-22',
    sourceProvider: 'reviewed_fund_contract_registry',
    sourceRef: 'https://fundf10.eastmoney.com/jbgk_002611.html',
    evidenceNote: '黄金 ETF 联接基金；经人工审查的产品合同要求主要基金资产投资目标黄金 ETF。',
  },
  {
    symbol: '021634', version: 'contract-021634-2026-10-23-v1', exposureClass: 'equity',
    minimumTargetExposurePct: 90, reviewedAt: '2026-10-23', validThrough: '2027-10-22',
    sourceProvider: 'reviewed_fund_contract_registry',
    sourceRef: 'https://fundf10.eastmoney.com/jbgk_021634.html',
    evidenceNote: '中证香港科技 ETF 联接（QDII）；经人工审查的产品合同要求主要基金资产投资目标 ETF。',
  },
  {
    symbol: '022430', version: 'contract-022430-2026-10-23-v1', exposureClass: 'equity',
    minimumTargetExposurePct: 90, reviewedAt: '2026-10-23', validThrough: '2027-10-22',
    sourceProvider: 'reviewed_fund_contract_registry',
    sourceRef: 'https://fundf10.eastmoney.com/jbgk_022430.html',
    evidenceNote: '中证 A500 ETF 联接基金；经人工审查的产品合同要求主要基金资产投资目标 ETF。',
  },
]

const bySymbol = new Map(contracts.map((contract) => [contract.symbol, contract]))

export function getFundExposureContract(symbol: string) {
  return bySymbol.get(String(symbol || '').trim().replace(/\.(SH|SZ|BJ)$/i, '')) || null
}

export const FUND_EXPOSURE_CONTRACTS = Object.freeze(contracts)

