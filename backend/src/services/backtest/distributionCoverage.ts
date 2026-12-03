/** Retrospective accounting evidence, never a selection signal. Does not prove
 * completeness of rights issues, mergers or every other corporate action. */
export const verifiedNoDistributionPeriods = [{
  symbol: '688981', from: '2023-01-01', through: '2026-06-30',
  scope: '普通股现金分配及资本公积转增；不包含其他公司行动',
  sources: [
    { period: '2023-2024', url: 'https://money.finance.sina.com.cn/corp/view/vCB_AllBulletinDetail.php?id=10814201&stockid=688981', section: '合并所有者权益变动表：归属于母公司所有者的股东分配及资本公积转增股本列；子公司少数股东分配另列' },
    { period: '2025', url: 'https://vip.stock.finance.sina.com.cn/corp/view/vCB_AllBulletinDetail.php?id=12023502&stockid=688981', section: '2025年度合并所有者权益变动表：普通股股东分配及资本公积转增股本为零' },
    { period: '2026H1', url: 'https://money.finance.sina.com.cn/corp/view/vCB_AllBulletinDetail.php?id=12559855&stockid=688981', section: '2026年半年度合并所有者权益变动表：股东分配及资本公积转增股本为零' },
  ],
}, {
  symbol: '688180', from: '2024-01-01', through: '2026-06-30',
  scope: '普通股现金分配及资本公积转增；不包含其他公司行动',
  sources: [
    { period: '2024-2025', url: 'https://vip.stock.finance.sina.com.cn/corp/view/vCB_AllBulletinDetail.php?id=11994903&stockid=688180', section: '2025及2024年度合并/母公司所有者权益变动表：利润分配和内部结转为零' },
    { period: '2026H1', url: 'https://money.finance.sina.com.cn/corp/view/vCB_AllBulletinDetail.php?id=12548337&stockid=688180', section: '2026年半年度合并/母公司所有者权益变动表：利润分配和内部结转为零' },
  ],
}]
export function hasVerifiedNoDistributionPeriod(symbol: string, date: string) {
  return verifiedNoDistributionPeriods.some(x => x.symbol === symbol && x.from <= date && date <= x.through)
}
