import type * as SheetJS from 'xlsx'
import type { SbIntake } from '../../services/platformWorkflowService'

type Rows = SbIntake['rows']
type Section = Rows[number]['section']

const maxRows = 1000
const maxColumns = 40
const maxCellLength = 4096
export const maxSbCsvBytes = 10 * 1024 * 1024

export function checkSbCsvPrepareSize(input: SbIntake) {
  // The existing intake/prepare route bounds the JSON request separately from the file.
  const encoder = new TextEncoder()
  let size = encoder.encode(JSON.stringify({ ...input, rows: [] })).byteLength
  for (const [index, row] of input.rows.entries()) {
    size += encoder.encode(JSON.stringify(row)).byteLength + (index === 0 ? 0 : 1)
    if (size > 1048576) throw Error('CSV转换后的导入请求超过1 MiB，请缩减本次导入的数据')
  }
}

export const sbCsvSections = {
  holdings: { label: '持仓', headers: ['代码', '市场', '币种', '持有份额', '可卖数量', '冻结数量', '成本金额'] },
  cash: { label: '现金', headers: ['可用金额', '冻结金额', '在途金额', '币种'] },
  account: { label: '账户', headers: ['账户ID', '账户渠道', '币种'] },
  orders: { label: '委托', headers: ['外部委托ID', '持仓ID', '代码', '市场', '币种', '方向', '数量', '委托金额', '委托状态'] },
} satisfies Record<Section, { label: string; headers: string[] }>

const workbookSections = new Map<string, Section>([
  ['持仓', 'holdings'], ['holdings', 'holdings'], ['现金', 'cash'], ['cash', 'cash'],
  ['账户', 'account'], ['account', 'account'], ['委托', 'orders'], ['orders', 'orders'],
])

function appendSheetRows(XLSX: typeof SheetJS, rows: Rows, sheet: SheetJS.WorkSheet, name: string, section: Section,
  bounds: SheetJS.Range, csv = false) {
  const values = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: null, blankrows: true,
    range: { s: { r: bounds.s.r, c: 0 }, e: bounds.e } })
  const headerIndex = csv ? 0 : values.findIndex(row => row.some(value => value !== null && value !== undefined && value !== ''))
  if (headerIndex < 0) return
  const header = values[headerIndex].map(value => value === null ? '' : String(value).trim())
  const names = header.filter(Boolean)
  if (csv && names.length !== header.length) throw Error('CSV表头不能为空')
  if (new Set(names).size !== names.length) throw Error('表头重复，请使用唯一字段名')
  const rejectFormula = (index: number, col: number, value: unknown) => {
    if (sheet[XLSX.utils.encode_cell({ r: bounds.s.r + index, c: col })]?.f
      || (csv && typeof value === 'string' && /^[=+\-@]/.test(value.trimStart()))) {
      throw Error(index === headerIndex ? '表头不能使用公式' : csv
        ? 'CSV单元格含公式或不支持的前置符号，请核对原值' : '请将公式转为已核实的值后导入')
    }
  }
  for (let col = 0; col < header.length; col++) rejectFormula(headerIndex, col, header[col])
  for (let index = headerIndex + 1; index < values.length; index++) {
    const cells = values[index]
    if (!cells.some(value => value !== null && value !== '' && (!csv || typeof value !== 'string' || value.trim()))) continue
    const fields: Rows[number]['fields'] = Object.create(null)
    for (let col = 0; col < header.length; col++) {
      if (!header[col]) {
        if (cells[col] !== null && cells[col] !== undefined) throw Error('有数据列缺少表头')
        continue
      }
      const cell = cells[col] ?? null
      if (typeof cell !== 'string' && typeof cell !== 'number' && typeof cell !== 'boolean' && cell !== null) throw Error('单元格类型不受支持')
      rejectFormula(index, col, cell)
      fields[header[col]] = cell
    }
    // CSV starts at worksheet row 2 because of the parser sentinel below.
    rows.push({ section, sheet: name, rowIndex: bounds.s.r + index + (csv ? 0 : 1), fields })
    if (rows.length > maxRows) throw Error('一次最多导入1000条数据')
  }
}

export async function readSbWorkbook(bytes: ArrayBuffer): Promise<Rows> {
  const XLSX = await import('xlsx')
  const book = XLSX.read(bytes, { type: 'array', sheetRows: 1002, cellFormula: true, cellHTML: false, cellDates: false })
  const rows: Rows = []
  for (const name of book.SheetNames) {
    const section = workbookSections.get(name)
    if (!section) continue
    const sheet = book.Sheets[name], range = sheet['!fullref'] ?? sheet['!ref']
    if (!range) continue
    const bounds = XLSX.utils.decode_range(range)
    if (bounds.e.r > maxRows || bounds.e.c >= maxColumns) throw Error('单表最多1000条数据、40列；请按账户拆分')
    appendSheetRows(XLSX, rows, sheet, name, section, bounds)
  }
  if (!rows.length) throw Error('未找到“持仓 / 现金 / 账户”工作表中的数据')
  return rows
}

// Validate structure and count decoded cell characters without extracting any values.
function checkCsvStructure(text: string) {
  let state: 'start' | 'unquoted' | 'quoted' | 'closed' = 'start'
  let record = 0, columns = 1, headerColumns = 0, cellLength = 0, recordStart = 0
  for (let i = 0; i <= text.length; i++) {
    const char = text[i]
    if (state === 'quoted') {
      if (char === undefined) throw Error('CSV引号未闭合')
      if (char === '"') {
        if (text[i + 1] === '"') i++
        else { state = 'closed'; continue }
      }
    } else if (char === '\r' || char === '\n' || char === undefined) {
      if (recordStart === i && char === undefined) break
      if (record === 0) headerColumns = columns
      else if (columns > headerColumns) throw Error('有数据列缺少表头')
      if (++record > maxRows + 1) throw Error('CSV最多1000条数据')
      if (char === '\r' && text[i + 1] === '\n') i++
      recordStart = i + 1
      columns = 1; cellLength = 0; state = 'start'
      continue
    } else if (char === ',') {
      if (++columns > maxColumns) throw Error('CSV最多40列')
      cellLength = 0; state = 'start'
      continue
    } else if (char === '"' && state === 'start') {
      state = 'quoted'
      continue
    } else {
      if (char === '"' || state === 'closed') throw Error('CSV引号位置无效')
      state = 'unquoted'
    }
    if (++cellLength > maxCellLength) throw Error('CSV单元格最多4096字符')
  }
  return { record, headerColumns }
}

export async function readSbCsv(bytes: ArrayBuffer, section: Section): Promise<Rows> {
  if (bytes.byteLength > maxSbCsvBytes) throw Error('CSV超过10MiB')
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { throw Error('CSV必须使用UTF-8编码') }
  if (!text.trim()) throw Error('CSV文件为空')
  if (text.includes('\0')) throw Error('CSV包含无效字符')
  const { record, headerColumns } = checkCsvStructure(text)
  const XLSX = await import('xlsx')
  // Force SheetJS down its comma-delimited path even for headers such as ID or sep=.
  const book = XLSX.read(`"fams-csv"\n${text}`, { type: 'string', FS: ',', raw: true, cellHTML: false })
  const rows: Rows = []
  appendSheetRows(XLSX, rows, book.Sheets[book.SheetNames[0]], sbCsvSections[section].label, section,
    { s: { r: 1, c: 0 }, e: { r: record, c: headerColumns - 1 } }, true)
  if (!rows.length) throw Error('CSV没有可导入的数据')
  return rows
}

export async function sbCsvTemplate(section: Section): Promise<string> {
  const XLSX = await import('xlsx')
  return '\uFEFF' + XLSX.utils.sheet_to_csv(XLSX.utils.aoa_to_sheet([sbCsvSections[section].headers])) + '\r\n'
}
