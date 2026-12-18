// 第 47 批 D 闭环 47f · cgroup 硬限探针：证明本进程（及其子进程）继承同一内存/交换/任务硬限。
// 用法：node d47f-cgroup-probe.mjs   （在围栏 unit 内运行）
import fs from 'node:fs'

const cg = fs.readFileSync('/proc/self/cgroup', 'utf8')
const line = cg.split('\n').find((l) => l.startsWith('0::'))
if (!line) { console.error('REFUSE: 无法解析 cgroup v2 路径'); process.exit(2) }
const p = line.slice(3)
const rd = (n) => { try { return fs.readFileSync('/sys/fs/cgroup' + p + '/' + n, 'utf8').trim() } catch { return null } }
console.log(JSON.stringify({
  phase: 'd47f-cgroup-probe',
  cgroup: p,
  memoryMax: rd('memory.max'),
  memorySwapMax: rd('memory.swap.max'),
  cpuMax: rd('cpu.max'),
  pidsMax: rd('pids.max'),
  memoryPeak: rd('memory.peak'),
  memorySwapPeak: rd('memory.swap.peak'),
}))
