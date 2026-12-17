// 包 C · 隔离宿主生成器 v4：从已核 list42.sh 派生隔离入口（保留全部隔离、限额、只读挂载与私网）。
// 用法：node ui46/control-host4.mjs [输出文件名=control46-v4.sh] [--guard-workspace-mounts] [--dry-run]
// 根目录按仓库相对路径自举（向上查找 list42.sh），不依赖任何个人临时目录名、不依赖上一次尝试；
// 输出以独占方式创建，绝不覆盖既有文件（v1/v2/v3/v4 字节全部保留）。
// control 分支只新增：写入前独立核验、TEST_ONLY 已结案夹具（仅 fixture / isolate 场景）。
// --guard-workspace-mounts：把源脚本中两处指向特定工作区的绝对挂载（inputs/old、inputs/new）
//   改为“源存在才挂载”，使入口可在没有该工作区的新目录重建；默认关闭，输出与 v4 逐字节一致。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

let root = path.dirname(fileURLToPath(import.meta.url))
for (let depth = 0; depth < 8 && !fs.existsSync(path.join(root, 'list42.sh')); depth += 1) root = path.dirname(root)
assert(fs.existsSync(path.join(root, 'list42.sh')), '未找到 list42.sh')
assert.equal(fs.realpathSync(root), root)

const src = fs.readFileSync(path.join(root, 'list42.sh'), 'utf8')
assert.equal(createHash('sha256').update(src).digest('hex'),
  'a8fc593269a3a700ae6c475cd5775e06f325665bf72094c4b238cfb50b19dbef')

const args = process.argv.slice(2)
const guardWorkspaceMounts = args.includes('--guard-workspace-mounts')
const dryRun = args.includes('--dry-run')
const name = args.find(arg => !arg.startsWith('--')) ?? 'control46-v4.sh'

// 源脚本中两处工作区相关挂载（路径取自源行本身，生成器不硬编码任何工作区名）
const inputsMount = /^mount_ro "([^"]+)" (inputs\/(?:old|new))$/
const unguarded = src.split('\n').filter(line => inputsMount.test(line))
assert.equal(unguarded.length, 2, '源脚本必须恰好有两处 inputs/old|new 绝对挂载')
const base = guardWorkspaceMounts
  ? src.split('\n').map(line => {
      const match = inputsMount.exec(line)
      if (!match) return line
      const [, source, destination] = match
      assert(source.startsWith('/'), 'inputs 源必须是绝对路径')
      return ['if [[ -d "' + source + '" ]]; then',
        '  mount_ro "' + source + '" ' + destination,
        'else',
        '  echo "skip ' + destination + ': source absent" >&2',
        'fi'].join('\n')
    }).join('\n')
  : src

const anchor = 'mount_ro "$base/N/backend/dist" inputs/N'
assert.equal(base.split(anchor).length, 2, '挂载锚点必须唯一')

const block = [
  'if [[ "$*" = *"retire19/control/"* ]]; then',
  '  cp "$r/work/C/backend/tests/retire19/drain.fixture" "$r/work/C/backend/tests/r6transactionDrain.ts"',
  '  cp "$r/work/C/backend/tests/retire19/server.fixture" "$r/work/C/backend/tests/r6switchServer.ts"',
  '  # —— 任何写入前独立核验：chroot 新根 / 私有 tmpfs / 无外部网络 / 独占合成库 / 隔离环境 ——',
  '  [[ "$(stat -f -c %t "$r")" = 1021994 ]]',
  '  [[ "$(stat -f -c %t "$r/tmp")" = 1021994 ]]',
  '  [[ "$(stat -f -c %t "$r/work/C")" = 1021994 ]]',
  '  [[ ! -e "$r/mnt" && ! -e "$r/home" && ! -e "$r/root" ]]',
  '  [[ ! -e "$r/work/C/test.db" && ! -e "$r/work/C/app" ]]',
  '  [[ "$(cut -d: -f1 /proc/net/dev | tail -n +3 | tr -d [:space:])" = "lo" ]]',
  '  [[ "$(tail -n +2 /proc/net/route | grep -c 00000000)" = "0" ]]',
  '  # 已结案前置状态：仅在新根内创建 TEST_ONLY 合成夹具（源码该处只做 stat 存在性检查）；',
  '  # 宿主与任何真实目录均不创建、不复制批准标志。',
  '  if [[ "$*" = *"c46.mjs fixture" || "$*" = *"c46.mjs isolate" ]]; then',
  '    mkdir -p "$r/etc/fams/paused-batch1-approved.d"',
  '    cat > "$r/etc/fams/paused-batch1-approved.d/legacy-task-exit.json" <<JSON',
  '{"fixture":"TEST_ONLY","synthetic":true,"approval":"NOT_AN_APPROVAL","scope":"隔离新根内合成夹具；仅表示 ownsWriter 的已结案前置状态（源码只做 stat 存在性检查）；不代表任何真实批准；宿主与真实目录未创建"}',
  'JSON',
  '    chmod 0400 "$r/etc/fams/paused-batch1-approved.d/legacy-task-exit.json"',
  '  fi',
  'fi',
  '',
].join('\n')

const script = base.replace(anchor, block + anchor)

assert.equal(script.split('if [[ "$*" = *"retire19/control/"* ]]; then').length, 2)
assert.equal(src.split('r6transactionDrain.ts').length, 3)
assert.equal(script.split('r6transactionDrain.ts').length, 4)
assert.equal(script.split('r6switchServer.ts').length, 4)
assert.equal(script.split('size=176m tmpfs /tmp').length, 2)
assert.equal(script.split('ip link set lo up').length, 2)
assert.equal(script.split('unshare -Urnm --fork --pid --kill-child').length, 2)
assert.equal(script.split('mount -t proc proc "$r/proc"').length, 2)
assert.equal(script.split('if [[ "$*" = *" service" || "$*" = *" drain" ]]; then').length, 2)
assert.equal(script.split('{"fixture":"TEST_ONLY"').length, 2)
assert.equal(script.split('TEST_ONLY').length, 3)
assert.equal(script.split('c46.mjs isolate').length, 2, '夹具条件必须覆盖 isolate 场景')
assert.equal(block.split("'").length, 1, '新增块不得包含单引号')
assert.equal(script.includes('formal-c'), false, '不得引入宿主产物目录')
const remaining = script.split('\n').filter(line => inputsMount.test(line)).length
assert.equal(remaining, guardWorkspaceMounts ? 0 : 2, '守卫开关必须与输出形态一致')

const digest = createHash('sha256').update(script).digest('hex')
if (dryRun) {
  console.log(JSON.stringify({ root, dryRun: true, guardWorkspaceMounts, bytes: Buffer.byteLength(script), sha256: digest }))
} else {
  assert.match(name, /^[a-zA-Z0-9._-]+$/)
  const out = path.join(root, name)
  fs.writeFileSync(out, script, { flag: 'wx', mode: 0o700 })
  console.log(JSON.stringify({ root, written: out, guardWorkspaceMounts, bytes: Buffer.byteLength(script),
    sha256: digest, sourceSha256: createHash('sha256').update(src).digest('hex') }))
}
