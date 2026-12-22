// reference-shape.mjs
// P44：六项合成引用形状与错误定位。生成形状只写字符类别与分段长度，不含标的、ID 或枚举值。
import { strictFormat, auditCode } from './draft-contract.mjs'

const ORIGINAL = '^screenshot_capture:[A-Za-z0-9_-]{1,64}$'
const PREFIX = 'screenshot_capture:'
const SUFFIX_RE = /^[A-Za-z0-9_-]{1,64}$/
const SHAPE_RE = /^screenshot_capture:[A-Za-z0-9_-]{1,64}$/
const ROWS = 6

const fixed = code => {
  const error = new Error(code)
  error.code = code
  return error
}

const classOf = ch => {
  if (ch >= '0' && ch <= '9') return '[0-9]'
  if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z')) return '[A-Za-z]'
  if (ch === '-' || ch === '_') return '[-_]'
  return null
}

// 各连续同类记 {N}；分隔也只写类别，不透露具体字符，也不拼入原始字符。
const shapeOf = suffix => {
  let out = ''
  let i = 0
  while (i < suffix.length) {
    const cls = classOf(suffix[i])
    if (cls === null) throw fixed('REFERENCE_SUFFIX_INVALID')
    let n = 1
    while (i + n < suffix.length && classOf(suffix[i + n]) === cls) n += 1
    out += cls + '{' + n + '}'
    i += n
  }
  return out
}

// 只改引用 pattern；其余格式、长度与审查一律不动，核验仍由原 auditCode 负责。
export function referenceFormat(expected) {
  if (!Array.isArray(expected) || expected.length !== ROWS) throw fixed('REFERENCE_ROWS_INVALID')
  const format = strictFormat(expected)
  const item = format.json_schema.schema.properties.attentionSummaries.items.properties.evidenceRefs.items
  if (!item || item.pattern !== ORIGINAL) throw fixed('REFERENCE_PATTERN_DRIFT')
  const ref = expected[0].evidenceRefs[0]
  const suffix = typeof ref === 'string' && ref.indexOf(PREFIX) === 0 ? ref.slice(PREFIX.length) : ''
  if (!SUFFIX_RE.test(suffix)) throw fixed('REFERENCE_SUFFIX_INVALID')
  item.pattern = '^' + PREFIX + shapeOf(suffix) + '$'
  return format
}

// 仅在 DRAFT_ROW_REF_VALUE 时定位第一处错误引用；其它码含成功 null 一律原样返回。
export function referenceAudit(expected, content) {
  const code = auditCode(expected, content)
  if (code !== 'DRAFT_ROW_REF_VALUE') return code
  try {
    const rows = JSON.parse(content).attentionSummaries
    for (let i = 0; i < rows.length; i += 1) {
      const refs = rows[i].evidenceRefs
      const at = 'DRAFT_ROW_REF_' + (i + 1) + '_'
      if (!Array.isArray(refs) || refs.length !== 1) return code
      if (typeof refs[0] !== 'string' || !SHAPE_RE.test(refs[0])) return at + 'SHAPE'
      const target = expected[i].evidenceRefs[0]
      if (refs[0].length !== target.length) return at + 'LENGTH'
      if (shapeOf(refs[0].slice(PREFIX.length)) !== shapeOf(target.slice(PREFIX.length))) return at + 'SHAPE'
      if (refs[0] !== target) return at + 'VALUE'
    }
  } catch {
    return code
  }
  return code
}
