// 包 B · 隔离宿主生成器：生成新分区（install 176 MiB + profile 96 MiB）的浏览器隔离脚本
// 用法：node ui45/browser-host.mjs <work>
// 约束：只新建 browser45.sh（独占创建），不改 browser38.sh / browser41.sh / transaction34.sh。
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import {homedir} from 'node:os'

const work=process.argv[2]
assert.match(work,/^\/home\/administrator\/\.local\/state\/fams\/r2-replay\.[a-zA-Z0-9]{8}$/)
assert.equal(fs.realpathSync(work),work)

const src=fs.readFileSync(work+'/transaction34.sh','utf8')
assert.equal(createHash('sha256').update(src).digest('hex'),
  'b05dc4bee91a2faf732b23887ee6187ca7aff0ceb487a561e64687a8b09274b0')

const libs={
  pw:homedir()+'/.npm/_npx/9833c18b2d85bc59/node_modules',
  chrome:homedir()+'/.cache/ms-playwright/chromium_headless_shell-1228/chrome-headless-shell-linux64',
  fonts:'/etc/fonts'
}
for(const path of Object.values(libs)){
  assert.equal(fs.realpathSync(path),path)
  assert.match(path,/^\/[a-zA-Z0-9_./-]+$/)
}

const anchor='mount -t proc proc "$r/proc"'
assert.equal(src.split(anchor).length,2,'挂载锚点必须唯一')
assert.equal(src.split('size=128m tmpfs /tmp').length,2,'install 挂载行必须唯一')

const mounts=Object.entries(libs).map(([key,path])=>'mount_ro "'+path+'" '+key)
const script=src
  .replace('size=128m tmpfs /tmp','size=176m tmpfs /tmp')
  .replace(anchor,[anchor,...mounts,
    'mkdir "$r/dev/shm" "$r/work/profile"',
    'ln -s /work/fonts "$r/etc/fonts"',
    'mount -t tmpfs -o size=96m tmpfs "$r/work/profile"',
    'export R6_BROWSER=1',
    'export R6_B_PARTITION=1'
  ].join('\n'))

// 生成物自检：两个独立配额与两个开关各出现一次；原 128m 行不得残留
assert.equal(script.split('size=176m tmpfs /tmp').length,2)
assert.equal(script.split('size=96m tmpfs "$r/work/profile"').length,2)
assert.equal(script.split('size=128m tmpfs /tmp').length,1)
assert.equal(script.split('export R6_BROWSER=1').length,2)
assert.equal(script.split('export R6_B_PARTITION=1').length,2)
// /dev/shm 保持为 install 上的普通目录（不改 Chromium 参数）
assert.equal(script.split('mkdir "$r/dev/shm" "$r/work/profile"').length,2)

const out=work+'/browser45.sh'
fs.writeFileSync(out,script,{flag:'wx',mode:0o700})
console.log(JSON.stringify({written:out,bytes:Buffer.byteLength(script),
  sha256:createHash('sha256').update(script).digest('hex')}))
