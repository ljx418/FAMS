import assert from 'node:assert/strict'
import { read, sha } from '../history/files.mjs'

export const rel = 'services/review/dailyReviewService'
export const previous = '18265de08793d8cb7470a540fd57a9b02cc357cf26c1d452c62620136b22d690'
const from = 'const publicReview = projectReviewStorageForPublic(review, transactionGrade)'
// These slots are overwritten, in the same key order, by the dedicated
// public report, advice and grid serializers directly below. No generic
// storage projection is ever used as an endpoint DTO by itself.
const to = 'const publicReview = transactionGrade ? review : projectReviewStorageForPublic({ ...review, reportJson: undefined, advice: undefined, gridPlans: undefined }, false)'

export function edit(input) {
  assert.equal(input.split(from).length, 2)
  const section = input.slice(input.indexOf(from), input.indexOf(from) + 610)
  for (const assignment of [
    'reportJson: transactionGrade ? review.reportJson : JSON.stringify(publicReport)',
    'advice: projectTradePrecisionForPublic(review.advice, transactionGrade)',
    'gridPlans: projectTradePrecisionForPublic(review.gridPlans, transactionGrade)',
  ]) assert(section.includes(assignment))
  return input.replace(from, to)
}

export function detail(increment) {
  const root = increment + '/payload/root/'
  const source = read(root + 'C/backend/src/' + rel + '.ts', previous).toString()
  const code = read(root + 'build.ready/' + rel + '.js',
    '821096d5f3ebdcf90a2e6c9e48d99554be8cf31c55cf40691b77cc97bdff6aed').toString()
  return { source, after: edit(source), expected: edit(code), sha256: sha(edit(source)) }
}
