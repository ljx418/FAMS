/** Manually checked implementation notices. Gross cash entitlement is NOT the
 * exchange's ex-dividend reference adjustment. Not a complete action universe. */
export type CashActionCandidate = {
  symbol: string; exDate: string; recordDate: string | null;
  cashPerShare: number; bonusSharesPerShare: number;
}
export type VerifiedCashAction = CashActionCandidate & {
  name: string; recordDate: string; payoutDate: string; noticeDate: string;
  sourceUrl: string; referenceCashPerShare: number | null;
}
export const verifiedCashActions: VerifiedCashAction[] = [
  { symbol: '600036', name: '招商银行', noticeDate: '2025-07-03', recordDate: '2025-07-10', exDate: '2025-07-11', payoutDate: '2025-07-11', cashPerShare: 2, bonusSharesPerShare: 0, referenceCashPerShare: 2, sourceUrl: 'https://money.finance.sina.com.cn/corp/view/vCB_AllBulletinDetail.php?id=11220549&stockid=600036' },
  { symbol: '601127', name: '赛力斯', noticeDate: '2024-12-07', recordDate: '2024-12-12', exDate: '2024-12-13', payoutDate: '2024-12-13', cashPerShare: .331, bonusSharesPerShare: 0, referenceCashPerShare: .331, sourceUrl: 'https://pdf.dfcfw.com/pdf/H2_AN202412061641210559_1.pdf' },
  { symbol: '600309', name: '万华化学', noticeDate: '2024-04-16', recordDate: '2024-04-19', exDate: '2024-04-22', payoutDate: '2024-04-22', cashPerShare: 1.625, bonusSharesPerShare: 0, referenceCashPerShare: 1.625, sourceUrl: 'https://vip.stock.finance.sina.com.cn/corp/view/vCB_AllBulletinDetail.php?id=9971375&stockid=600309' },
  { symbol: '601318', name: '中国平安', noticeDate: '2025-06-20', recordDate: '2025-06-27', exDate: '2025-06-30', payoutDate: '2025-06-30', cashPerShare: 1.62, bonusSharesPerShare: 0, referenceCashPerShare: 1.6046, sourceUrl: 'https://money.finance.sina.com.cn/corp/view/vCB_AllBulletinDetail.php?id=11190464&stockid=601318' },
  { symbol: '300308', name: '中际旭创', noticeDate: '2025-09-26', recordDate: '2025-10-10', exDate: '2025-10-13', payoutDate: '2025-10-13', cashPerShare: .4, bonusSharesPerShare: 0, referenceCashPerShare: null, sourceUrl: 'https://static.cninfo.com.cn/finalpage/2025-09-26/1224687466.PDF' },
  { symbol: '000333', name: '美的集团', noticeDate: '2024-05-09', recordDate: '2024-05-14', exDate: '2024-05-15', payoutDate: '2024-05-15', cashPerShare: 3, bonusSharesPerShare: 0, referenceCashPerShare: 2.9791154, sourceUrl: 'https://vip.stock.finance.sina.com.cn/corp/view/vCB_AllBulletinDetail.php?id=10193530&stockid=000333' },
  { symbol: '600660', name: '福耀玻璃', noticeDate: '2024-05-10', recordDate: '2024-05-16', exDate: '2024-05-17', payoutDate: '2024-05-17', cashPerShare: 1.3, bonusSharesPerShare: 0, referenceCashPerShare: 1.3, sourceUrl: 'https://vip.stock.finance.sina.com.cn/corp/view/vCB_AllBulletinDetail.php?id=10194835&stockid=600660' },
  { symbol: '300274', name: '阳光电源', noticeDate: '2025-10-14', recordDate: '2025-10-17', exDate: '2025-10-20', payoutDate: '2025-10-20', cashPerShare: .95, bonusSharesPerShare: 0, referenceCashPerShare: .9406576, sourceUrl: 'https://money.finance.sina.com.cn/corp/view/vCB_AllBulletinDetail.php?id=11506011&stockid=300274' },
  { symbol: '601899', name: '紫金矿业', noticeDate: '2025-06-05', recordDate: '2025-06-12', exDate: '2025-06-13', payoutDate: '2025-06-13', cashPerShare: .28, bonusSharesPerShare: 0, referenceCashPerShare: .28, sourceUrl: 'https://vip.stock.finance.sina.com.cn/corp/view/vCB_AllBulletinDetail.php?id=11162377&stockid=601899' },
  { symbol: '601318', name: '中国平安', noticeDate: '2024-10-11', recordDate: '2024-10-17', exDate: '2024-10-18', payoutDate: '2024-10-18', cashPerShare: .93, bonusSharesPerShare: 0, referenceCashPerShare: .9211, sourceUrl: 'https://vip.stock.finance.sina.com.cn/corp/view/vCB_AllBulletinDetail.php?id=10518038&stockid=601318' },
]

/** Unknown events stay unknown; identity or amount conflicts must stop the run. */
export function verifyCashAction(candidate: CashActionCandidate): VerifiedCashAction | null {
  const matches = verifiedCashActions.filter(x => x.symbol === candidate.symbol && x.exDate === candidate.exDate)
  if (!matches.length) return null
  if (matches.length !== 1) throw new Error('Duplicate verified corporate action')
  const action = matches[0]
  if (candidate.recordDate !== action.recordDate ||
      !Number.isFinite(candidate.cashPerShare) || Math.abs(candidate.cashPerShare - action.cashPerShare) > 1e-9 ||
      candidate.bonusSharesPerShare !== action.bonusSharesPerShare) {
    throw new Error(`Corporate action evidence conflict: ${candidate.symbol}/${candidate.exDate}`)
  }
  return { ...action }
}
