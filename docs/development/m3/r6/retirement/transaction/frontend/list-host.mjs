import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import fs from 'node:fs'

const work=process.argv[2]
assert.match(work,/^\/home\/administrator\/\.local\/state\/fams\/r2-replay\.[a-zA-Z0-9]{8}$/)
assert.equal(fs.realpathSync(work),work)
const src=fs.readFileSync(work+'/transaction34.sh','utf8')
assert.equal(createHash('sha256').update(src).digest('hex'),'b05dc4bee91a2faf732b23887ee6187ca7aff0ceb487a561e64687a8b09274b0')
assert.equal(src.split('size=128m tmpfs /tmp').length,2)
fs.writeFileSync(work+'/list42.sh',src.replace('size=128m tmpfs /tmp','size=176m tmpfs /tmp'),{flag:'wx',mode:0o700})
