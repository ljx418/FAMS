import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import {homedir} from 'node:os'
const work=process.argv[2]
assert.match(work,/^\/home\/administrator\/\.local\/state\/fams\/r2-replay\.[a-zA-Z0-9]{8}$/)
assert.equal(fs.realpathSync(work),work)
const src=fs.readFileSync(work+'/transaction34.sh','utf8')
assert.equal(createHash('sha256').update(src).digest('hex'),'b05dc4bee91a2faf732b23887ee6187ca7aff0ceb487a561e64687a8b09274b0')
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
const mounts=Object.entries(libs).map(([key,path])=>'mount_ro "'+path+'" '+key)
const balanced=process.argv[3]==='balanced'
assert.equal(src.split('size=128m tmpfs /tmp').length,2)
const script=balanced?src.replace('size=128m tmpfs /tmp','size=176m tmpfs /tmp'):src
fs.writeFileSync(work+(balanced?'/browser41.sh':'/browser38.sh'),script.replace(anchor,[anchor,...mounts,
  'mkdir "$r/dev/shm" "$r/work/profile"',
  'ln -s /work/fonts "$r/etc/fonts"',
  'mount -t tmpfs -o size='+(balanced?48:96)+'m tmpfs "$r/work/profile"',
  'export R6_BROWSER=1'
].join('\n')),{flag:'wx',mode:0o700})
