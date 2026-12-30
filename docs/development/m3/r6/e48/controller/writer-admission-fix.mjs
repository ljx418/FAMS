import { createHash } from 'node:crypto'

const preimage = '63e5f8cd106367c1fdd7f451a9efdaf9b6b08e10d8c8ef7922947051facb5325'

export function repairWriterGate(source) {
  if (typeof source !== 'string') throw new TypeError('Expected writer gate source text')
  if (createHash('sha256').update(source).digest('hex') !== preimage) {
    throw new Error('Writer gate SHA-256 preimage mismatch')
  }
  const start = source.indexOf('function gateIsLocked(')
  const end = source.indexOf('\n}', start) + 2
  return source.slice(0, start) + gateIsLocked.toString() + source.slice(end)
}

// This function is transplanted into the pinned script, using its fs and deviceToken.
function gateIsLocked(dev, ino, ownsWriter) {
  const token = `${deviceToken(dev)}:${ino.toString()}`
  // Kernel device numbers use two or more hex digits; the inode is decimal.
  const identity = /^(?:(?:[0-9a-f]{2}|[1-9a-f][0-9a-f]{2,}):){2}(?:0|[1-9]\d*)$/
  let pids
  try { pids = fs.readdirSync('/proc') } catch { return { busy: false, complete: false } }
  let complete = true
  for (const pid of pids) {
    if (!/^\d+$/.test(pid)) continue
    const directory = `/proc/${pid}/fdinfo`
    let self
    try {
      let descriptors
      if (pid === String(process.pid)) {
        // Our listing contains its own directory fd. Keep it live through the reads.
        try {
          self = fs.opendirSync(directory)
          descriptors = []
          for (let entry; (entry = self.readSync()) !== null;) descriptors.push(entry.name)
        } catch { complete = false; continue }
      } else {
        try { descriptors = fs.readdirSync(directory) } catch { continue }
      }
      for (const descriptor of descriptors) {
        let info
        try { info = fs.readFileSync(`${directory}/${descriptor}`, 'utf8') } catch {
          complete = false
          continue
        }
        for (const line of info.split('\n')) {
          if (!line.startsWith('lock:')) continue
          const fields = line.trim().split(/\s+/)
          const keys = fields.filter(field => identity.test(field))
          if (keys.length !== 1) return { busy: true, complete: false }
          if (keys[0] !== token) continue
          // DrvFS/9p can report POSIX. Check the descriptor holder, not the flock helper.
          const owned = fields.length === 9 && fields[0] === 'lock:' && /^\d+:$/.test(fields[1]) &&
            ['FLOCK', 'POSIX'].includes(fields[2]) && fields[3] === 'ADVISORY' &&
            fields[4] === 'WRITE' && /^-?\d+$/.test(fields[5]) && fields[6] === token &&
            fields[7] === '0' && fields[8] === 'EOF' && ownsWriter?.(Number(pid)) === true
          if (!owned) return { busy: true, complete }
        }
      }
    } finally {
      self?.closeSync()
    }
  }
  return { busy: false, complete }
}
