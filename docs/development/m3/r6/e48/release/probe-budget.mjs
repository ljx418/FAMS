// probe-budget.mjs —— P13 定向纠偏：只把四条例行业务命令开头的 timeout 35 依 359/658/458/073 改为 75/20/20/25。
// 入参必须是 P12 输出原字节；其余字节、命令、断言与退出判断一行不改；不执行壳、不挂载、不启动应用。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const sha = text => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')
const count = (text, needle) => text.split(needle).length - 1
const rest = line => line.replace(/^timeout \d+/, '')
const BEGIN = /^echo E48_PROBE_BEGIN (\w+)$/
const CASE = (line, id) => line.startsWith('timeout 35 ')
  && line.includes("bash -euo pipefail -c 'cd /work/C/backend && /usr/bin/node /work/installed-probes.mjs " + id + ' && ')
  && line.endsWith('2>&1 | tee "$r/work/C/probe-' + id + '.tap"')

export const pinned = Object.freeze({
  p12Shell: 'fdde11440fda3696e51d864763e20c050b153b8f0e8f23af25815a10555c8acd',
  order: Object.freeze(['359', '658', '458', '073']),
  budget: Object.freeze({ 359: 75, 658: 20, 458: 20, '073': 25 }),
  total: 140,
})

export function withProbeBudget(shell) {
  assert.equal(typeof shell, 'string', 'shell 必须是字符串')
  assert.equal(sha(shell), pinned.p12Shell, 'P12 输出摘要')
  const lines = shell.split('\n')
  const next = lines.slice()
  const seen = []
  for (let index = 0; index < lines.length - 1; index += 1) {
    const begin = BEGIN.exec(lines[index])
    if (!begin) continue
    const id = begin[1]
    const seconds = pinned.budget[id]
    assert.ok(Number.isInteger(seconds), '未知例')
    assert.ok(CASE(lines[index + 1], id), 'BEGIN 后的业务命令不符')
    next[index + 1] = 'timeout ' + seconds + lines[index + 1].slice('timeout 35'.length)
    seen.push([id, seconds])
  }
  assert.deepEqual(seen, pinned.order.map(id => [id, pinned.budget[id]]), '四例次序')
  assert.equal(seen.reduce((total, item) => total + item[1], 0), pinned.total, '总预算')
  const changed = []
  next.forEach((line, index) => { if (line !== lines[index]) changed.push(index) })
  assert.equal(changed.length, pinned.order.length, '只改四行')
  for (const index of changed) assert.equal(rest(next[index]), rest(lines[index]), '只改 timeout 数字')
  const text = next.join('\n')
  assert.equal(count(text, 'timeout 35 '), count(shell, 'timeout 35 ') - changed.length, '其余 timeout 35 不变')
  assert.ok(text.includes("timeout 35 /usr/sbin/chroot \"$r\" bash -euo pipefail -c 'cd /work && /usr/bin/node /work/installed-probes.mjs verify'"), 'verify 不变')
  return text
}
