// runtime-layer.mjs —— P12 装后 scripts 层映射（纯函数；只用内置模块，不写文件、不联网、不碰库）。
//
// withRuntimeLayer(shell) 只在 P10 原 shell 上补装后映射：原控制、runner、timeout 与计数一行不改，
// 不新增 tmpfs、不补假脚本、不触 ps1 与宿主；真实安装与执行由 L0 负责。
// 九件 scripts 只从已验的 $root/C/scripts、$r/work/kit/$role/scripts 与 $root/build/preimage/scripts 复制：
// 复制前核原件为普通非链接文件，复制后逐件对原件校验，另验环境、生命周期与维护三处关键摘要。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const sha = text => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')
const count = (text, needle) => text.split(needle).length - 1

const SHARED = Object.freeze([
  'fams-environment-boundary.mjs',
  'fams-lifecycle-coordination.mjs',
  'fams-platform-backend.mjs',
  'fams-service-controller.mjs',
  'fams-task-recovery-marker.mjs',
  'fams-writer-admission-closure.mjs',
  'fams-writer-admission-gate.mjs',
])
const ROLE_NAMES = Object.freeze([...SHARED, 'fams-task-recovery-lifecycle.mjs', 'mainline-publication-safety.mjs'])

// 全部预批准值固定在模块里，不取 caller。
export const pinned = Object.freeze({
  p10Shell: '0f72c3b09975292c750bc7e18e499337175496cdda5a9ef3e5c923d0525b24ce',
  environment: 'c01dc37893d0a1a0448a0fe8297735a1ebf7a56eb32b236b3dfe2b349e3923d6',
  lifecycleN: '12d3d22857c94a47bd6f837924a9931a5d4663ef9b56d570da9d2c3ae8ae0f0e',
  lifecycleC: 'aa0ab1e177129b6dd9381ee514606bf0b49c5e84a112855b756cf2a806d35070',
  mainlineN: '6b317c92f43aa57275438bd5555284305af0bda1463f89648d9cdca33b8c29ce',
  mainlineC: '11a6b61da958f50fce83e82bccd081899246b5fd0026d1b65fe2c262628c5356',
  prisma: '00cda8317398815efb1cd70350ce6fda989192f4454ace34cf779e20af97c164',
  order: Object.freeze(['359', '658', '458', '073']),
  shared: SHARED,
  roleNames: ROLE_NAMES,
})

// 插在 probe_setup() { 之前：建两个新空目录、逐件复制校验、N 只挂一次。
const head = Object.freeze([
  '# P12 装后 scripts 层：只补映射，不改 P9/P10 原件，不新增 tmpfs，不补假脚本，不触 ps1 与宿主。',
  'shared_names=(' + SHARED.join(' ') + ')',
  'role_names=("${shared_names[@]}" fams-task-recovery-lifecycle.mjs mainline-publication-safety.mjs)',
  'role_layer() {',
  '  local role=$1 lifecycle=$2 mainline=$3 dir src name',
  '  dir=/tmp/role-$role',
  '  [[ -d "$dir" && "$(find "$dir" -mindepth 1 -maxdepth 1 | wc -l)" == 0 ]]',
  '  for name in "${shared_names[@]}"; do',
  '    src="$root/C/scripts/$name"',
  '    [[ -f "$src" && ! -L "$src" ]]',
  '    [[ ! -e "$dir/$name" ]]',
  '    cp "$src" "$dir/$name"',
  '    [[ "$(sha256sum "$dir/$name" | cut -c1-64)" == "$(sha256sum "$src" | cut -c1-64)" ]]',
  '  done',
  '  src="$r/work/kit/$role/scripts/fams-task-recovery-lifecycle.mjs"',
  '  [[ -f "$src" && ! -L "$src" ]]',
  '  [[ ! -e "$dir/fams-task-recovery-lifecycle.mjs" ]]',
  '  cp "$src" "$dir/fams-task-recovery-lifecycle.mjs"',
  '  [[ "$(sha256sum "$dir/fams-task-recovery-lifecycle.mjs" | cut -c1-64)" == "$(sha256sum "$src" | cut -c1-64)" ]]',
  '  if [[ $role == N ]]; then',
  '    src="$root/build/preimage/scripts/mainline-publication-safety.mjs"',
  '  else',
  '    src="$root/C/scripts/mainline-publication-safety.mjs"',
  '  fi',
  '  [[ -f "$src" && ! -L "$src" ]]',
  '  [[ ! -e "$dir/mainline-publication-safety.mjs" ]]',
  '  cp "$src" "$dir/mainline-publication-safety.mjs"',
  '  [[ "$(sha256sum "$dir/mainline-publication-safety.mjs" | cut -c1-64)" == "$(sha256sum "$src" | cut -c1-64)" ]]',
  '  [[ "$(sha256sum "$dir/fams-environment-boundary.mjs" | cut -c1-64)" == ' + pinned.environment + ' ]]',
  '  [[ "$(sha256sum "$dir/fams-task-recovery-lifecycle.mjs" | cut -c1-64)" == "$lifecycle" ]]',
  '  [[ "$(sha256sum "$dir/mainline-publication-safety.mjs" | cut -c1-64)" == "$mainline" ]]',
  '  [[ "$(find "$dir" -mindepth 1 -maxdepth 1 -type f -name "*.mjs" | wc -l)" == 9 ]]',
  '  [[ "$(find "$dir" -mindepth 1 -maxdepth 1 -not -name "*.mjs" | wc -l)" == 0 ]]',
  '}',
  'role_visible() {',
  '  local base=$1 name',
  '  for name in "${role_names[@]}"; do',
  '    [[ -f "$base/$name" ]]',
  '  done',
  '  [[ "$(find "$base" -mindepth 1 -maxdepth 1 -type f -name "*.mjs" | wc -l)" == 9 ]]',
  '  [[ "$(find "$base" -mindepth 1 -maxdepth 1 -not -name "*.mjs" | wc -l)" == 0 ]]',
  '}',
  'mkdir /tmp/role-N',
  'mkdir /tmp/role-C',
  'role_layer N ' + pinned.lifecycleN + ' ' + pinned.mainlineN,
  'role_layer C ' + pinned.lifecycleC + ' ' + pinned.mainlineC,
  '[[ ! -e "$r/work/N/scripts" ]]',
  'bind /tmp/role-N N/scripts',
  '[[ ! -e "$r/work/N/backend/config" ]]',
  'bind "$root/C/backend/config" N/backend/config',
  '[[ ! -e "$r/work/N/backend/prisma" ]]',
  'bind "$root/C/backend/prisma" N/backend/prisma',
  'role_visible "$r/work/N/scripts"',
  '[[ "$(sha256sum "$r/work/N/backend/prisma/schema.prisma" | cut -c1-64)" == ' + pinned.prisma + ' ]]',
])

// 插在 probe_setup 体内：每例重新挂 C/scripts 与 C/backend/prisma 并核对可见路径。
const caseLines = Object.freeze([
  '  [[ ! -e "$r/work/C/scripts" ]]',
  '  bind /tmp/role-C C/scripts',
  '  [[ ! -e "$r/work/C/backend/prisma" ]]',
  '  bind "$root/C/backend/prisma" C/backend/prisma',
  '  role_visible "$r/work/C/scripts"',
  '  [[ "$(sha256sum "$r/work/C/backend/prisma/schema.prisma" | cut -c1-64)" == ' + pinned.prisma + ' ]]',
])

const tag = id => 'echo E48_RUNTIME_LAYER ' + id

export const layer = Object.freeze({ head, case: caseLines, tag })

const findLine = (lines, text, label) => {
  const hits = []
  lines.forEach((line, index) => { if (line.trim() === text) hits.push(index) })
  assert.equal(hits.length, 1, '锚点: ' + label)
  return hits[0]
}

export function withRuntimeLayer(shell) {
  assert.equal(typeof shell, 'string', 'shell 必须是字符串')
  assert.equal(sha(shell), pinned.p10Shell, 'P10 原 shell 摘要')
  const lines = shell.split('\n')
  const headAt = findLine(lines, 'probe_setup() {', 'probe_setup')
  const caseAt = findLine(lines, 'chmod 0400 "$r/work/C/backend/package.json"', 'C package.json')
  assert.ok(caseAt > headAt, 'probe_setup 体位置')
  const beginAt = pinned.order.map(id => findLine(lines, 'echo E48_PROBE_BEGIN ' + id, 'BEGIN ' + id))
  for (let index = 1; index < beginAt.length; index += 1) assert.ok(beginAt[index] > beginAt[index - 1], 'BEGIN 次序')
  assert.equal(count(shell, 'mount -t tmpfs'), 1, '原 tmpfs 数量异常')

  const inserted = [...head, ...caseLines, ...pinned.order.map(tag)]
  const out = []
  const skip = new Set()
  const add = line => { skip.add(out.length); out.push(line) }
  lines.forEach((line, index) => {
    if (index === headAt) head.forEach(add)
    if (index === caseAt) caseLines.forEach(add)
    pinned.order.forEach((id, position) => { if (index === beginAt[position]) add(tag(id)) })
    out.push(line)
  })
  const next = out.join('\n')
  assert.equal(count(next, 'mount -t tmpfs'), 1, '不得新增 tmpfs')
  assert.equal(out.length, lines.length + inserted.length, '行数')
  assert.deepEqual(out.filter((line, index) => !skip.has(index)), lines, '原控制被改动')
  assert.equal(count(next, 'bind /tmp/role-N N/scripts'), 1, 'N scripts 挂载次数')
  assert.equal(count(next, '  bind /tmp/role-C C/scripts'), 1, 'C scripts 挂载次数')
  return next
}
