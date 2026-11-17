// JSON -> table conversion plus CSV and XLSX writers for the Tools workspace.
//
// The XLSX writer is dependency-free: an .xlsx file is a ZIP of a few XML
// parts, and the ZIP container is produced here with the browser's native
// CompressionStream('deflate-raw') (falling back to uncompressed "store"
// entries). This avoids shipping the unmaintained npm `xlsx` package.
import { minifyJson } from './jsonTools.js'

export const EXCEL_MAX_ROWS = 1_048_576
export const EXCEL_MAX_COLUMNS = 16_384
export const EXCEL_MAX_CELL_LENGTH = 32_767
const MAX_SOURCE_SEARCH_DEPTH = 4

// ---------- JSON -> rows ----------

function describeArray(node) {
  const count = node.items.length
  const objectCount = node.items.filter((item) => item.type === 'object').length
  return `${count} item${count === 1 ? '' : 's'}${objectCount ? `, ${objectCount} object${objectCount === 1 ? '' : 's'}` : ''}`
}

/**
 * Lists the arrays inside the document that can be used as table rows,
 * e.g. the root array or `$.data` in an API response.
 */
export function findRowSources(ast) {
  const sources = []

  function visit(node, path, depth) {
    if (node.type === 'array') {
      sources.push({ path, node, label: `${path === '$' ? 'Root array' : path} (${describeArray(node)})` })
    }

    if (depth >= MAX_SOURCE_SEARCH_DEPTH) return

    if (node.type === 'object') {
      for (const entry of node.entries) {
        const childPath = /^[A-Za-z_$][\w$]*$/.test(entry.key)
          ? `${path}.${entry.key}`
          : `${path}[${JSON.stringify(entry.key)}]`
        visit(entry.value, childPath, depth + 1)
      }
    }
  }

  visit(ast, '$', 0)

  if (ast.type !== 'array') {
    sources.push({ path: '$ (single row)', node: ast, label: 'Root value as a single row' })
  }

  // Prefer arrays of objects: those are almost always the intended rows.
  sources.sort((left, right) => {
    const score = (source) =>
      source.node.type === 'array'
        ? source.node.items.some((item) => item.type === 'object')
          ? 2
          : 1
        : 0
    return score(right) - score(left)
  })

  return sources
}

function toCell(node) {
  switch (node.type) {
    case 'number':
      return { type: 'number', raw: node.raw }
    case 'string':
      return { type: 'string', value: node.value }
    case 'boolean':
      return { type: 'boolean', value: node.value }
    case 'null':
      return null
    default:
      return { type: 'string', value: minifyJson(node) }
  }
}

function scalarText(node) {
  if (node.type === 'string') return node.value
  if (node.type === 'number') return node.raw
  if (node.type === 'boolean') return node.value ? 'true' : 'false'
  return ''
}

export function jsonToTable(sourceNode, { nested = 'flatten', arrays = 'json' } = {}) {
  const columns = new Map()
  const records = []

  function setCell(record, key, cell) {
    if (!columns.has(key)) columns.set(key, columns.size)
    record.set(key, cell)
  }

  function flattenInto(record, node, prefix) {
    for (const entry of node.entries) {
      const key = prefix ? `${prefix}.${entry.key}` : entry.key
      addValue(record, key, entry.value)
    }
  }

  function addValue(record, key, value) {
    if (value.type === 'object') {
      if (nested === 'flatten' && value.entries.length) flattenInto(record, value, key)
      else setCell(record, key, toCell(value))
      return
    }

    if (value.type === 'array') {
      if (arrays === 'columns' && value.items.length) {
        value.items.forEach((item, index) => addValue(record, `${key}.${index}`, item))
        return
      }

      if (
        arrays === 'join' &&
        value.items.every((item) => item.type !== 'object' && item.type !== 'array')
      ) {
        setCell(record, key, {
          type: 'string',
          value: value.items.map(scalarText).join(', '),
        })
        return
      }

      setCell(record, key, toCell(value))
      return
    }

    setCell(record, key, toCell(value))
  }

  const items = sourceNode.type === 'array' ? sourceNode.items : [sourceNode]

  for (const item of items) {
    const record = new Map()

    if (item.type === 'object') flattenInto(record, item, '')
    else addValue(record, 'value', item)

    records.push(record)
  }

  const columnNames = [...columns.keys()]

  return {
    columns: columnNames,
    rows: records.map((record) => columnNames.map((name) => record.get(name) ?? null)),
  }
}

export function cellToText(cell) {
  if (!cell) return ''
  if (cell.type === 'number') return cell.raw
  if (cell.type === 'boolean') return cell.value ? 'true' : 'false'
  return cell.value
}

// ---------- CSV ----------

const FORMULA_PREFIX = /^[=+\-@\t\r]/

export function tableToCsv(
  table,
  { delimiter = ',', includeHeader = true, protectFormulas = true, lineEnding = '\r\n' } = {},
) {
  const escapeField = (text, isString) => {
    let value = text

    // Spreadsheet apps execute cells starting with = + - @ as formulas
    // ("CSV injection"). Numbers are exempt so negative values stay numeric.
    if (protectFormulas && isString && FORMULA_PREFIX.test(value)) {
      value = `'${value}`
    }

    if (
      value.includes(delimiter) ||
      value.includes('"') ||
      value.includes('\n') ||
      value.includes('\r') ||
      /^\s|\s$/.test(value)
    ) {
      return `"${value.replace(/"/g, '""')}"`
    }

    return value
  }

  const lines = []

  if (includeHeader) {
    lines.push(table.columns.map((column) => escapeField(column, true)).join(delimiter))
  }

  for (const row of table.rows) {
    lines.push(
      row
        .map((cell) => escapeField(cellToText(cell), cell?.type === 'string'))
        .join(delimiter),
    )
  }

  return lines.join(lineEnding)
}

// ---------- XLSX ----------

export function columnLetter(index) {
  let value = index + 1
  let letters = ''

  while (value > 0) {
    const remainder = (value - 1) % 26
    letters = String.fromCharCode(65 + remainder) + letters
    value = Math.floor((value - 1) / 26)
  }

  return letters
}

/** Removes characters that are illegal in XML 1.0 documents. */
export function sanitizeXmlText(value) {
  const text = String(value ?? '')
  let result = ''
  let start = 0

  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    let valid = true

    if (code < 32) {
      valid = code === 9 || code === 10 || code === 13
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(index + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        index += 1
      } else {
        valid = false
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      valid = false
    } else if (code === 0xfffe || code === 0xffff) {
      valid = false
    }

    if (!valid) {
      result += text.slice(start, index)
      start = index + 1
    }
  }

  return result + text.slice(start)
}

function escapeXml(value) {
  return sanitizeXmlText(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** Excel stores numbers as doubles; keep longer numbers as text so IDs survive. */
function isExcelSafeNumber(raw) {
  if (!Number.isFinite(Number(raw))) return false
  const digits = raw
    .replace(/^-/, '')
    .replace(/[eE].*$/, '')
    .replace('.', '')
    .replace(/^0+/, '')
  return digits.length <= 15
}

export function sanitizeSheetName(name) {
  const cleaned = String(name ?? '')
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/^'+|'+$/g, '')
    .trim()
    .slice(0, 31)
  return cleaned || 'Data'
}

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

function buildSheetXml(table, { includeHeader }) {
  const columnCount = table.columns.length
  const rowCount = table.rows.length + (includeHeader ? 1 : 0)
  const lastColumn = columnLetter(Math.max(columnCount, 1) - 1)
  const parts = []
  let truncatedCells = 0

  const widths = table.columns.map((column) => Math.min(Math.max(column.length, 6), 60))
  table.rows.slice(0, 1000).forEach((row) => {
    row.forEach((cell, columnIndex) => {
      const length = cellToText(cell).length
      if (length > widths[columnIndex]) widths[columnIndex] = Math.min(length, 60)
    })
  })

  parts.push(
    XML_HEADER,
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">',
    `<dimension ref="A1:${lastColumn}${Math.max(rowCount, 1)}"/>`,
  )

  if (includeHeader && rowCount > 1) {
    parts.push(
      '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/></sheetView></sheetViews>',
    )
  } else {
    parts.push('<sheetViews><sheetView workbookViewId="0"/></sheetViews>')
  }

  parts.push('<sheetFormatPr defaultRowHeight="15"/>')

  if (columnCount) {
    parts.push('<cols>')
    widths.forEach((width, index) => {
      parts.push(`<col min="${index + 1}" max="${index + 1}" width="${width + 2}" customWidth="1"/>`)
    })
    parts.push('</cols>')
  }

  parts.push('<sheetData>')

  const stringCell = (reference, text, style = '') => {
    let value = text
    if (value.length > EXCEL_MAX_CELL_LENGTH) {
      value = value.slice(0, EXCEL_MAX_CELL_LENGTH)
      truncatedCells += 1
    }
    return `<c r="${reference}" t="inlineStr"${style}><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`
  }

  let rowNumber = 1

  if (includeHeader) {
    parts.push(`<row r="1">`)
    table.columns.forEach((column, columnIndex) => {
      parts.push(stringCell(`${columnLetter(columnIndex)}1`, column, ' s="1"'))
    })
    parts.push('</row>')
    rowNumber = 2
  }

  for (const row of table.rows) {
    parts.push(`<row r="${rowNumber}">`)
    row.forEach((cell, columnIndex) => {
      if (!cell) return
      const reference = `${columnLetter(columnIndex)}${rowNumber}`

      if (cell.type === 'number' && isExcelSafeNumber(cell.raw)) {
        parts.push(`<c r="${reference}"><v>${cell.raw}</v></c>`)
      } else {
        // Booleans are written as "true"/"false" text: the native boolean
        // cell type is blank in some viewers (e.g. macOS Quick Look).
        parts.push(stringCell(reference, cellToText(cell)))
      }
    })
    parts.push('</row>')
    rowNumber += 1
  }

  parts.push('</sheetData>')

  if (includeHeader && columnCount && rowCount > 1) {
    parts.push(`<autoFilter ref="A1:${lastColumn}${rowCount}"/>`)
  }

  parts.push('</worksheet>')
  return { xml: parts.join(''), truncatedCells }
}

const STYLES_XML = `${XML_HEADER}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`

export async function tableToXlsx(table, { sheetName = 'Data', includeHeader = true } = {}) {
  const totalRows = table.rows.length + (includeHeader ? 1 : 0)

  if (totalRows > EXCEL_MAX_ROWS) {
    throw new Error(`Excel supports at most ${EXCEL_MAX_ROWS.toLocaleString()} rows; this table has ${totalRows.toLocaleString()}.`)
  }

  if (table.columns.length > EXCEL_MAX_COLUMNS) {
    throw new Error(`Excel supports at most ${EXCEL_MAX_COLUMNS.toLocaleString()} columns; this table has ${table.columns.length.toLocaleString()}.`)
  }

  const safeSheetName = sanitizeSheetName(sheetName)
  const { xml: sheetXml, truncatedCells } = buildSheetXml(table, { includeHeader })
  const encoder = new TextEncoder()
  const files = [
    {
      name: '[Content_Types].xml',
      text: `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    },
    {
      name: '_rels/.rels',
      text: `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    },
    {
      name: 'xl/workbook.xml',
      text: `${XML_HEADER}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets><sheet name="${escapeXml(safeSheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      text: `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    },
    { name: 'xl/styles.xml', text: STYLES_XML },
    { name: 'xl/worksheets/sheet1.xml', text: sheetXml },
  ].map((file) => ({ name: file.name, data: encoder.encode(file.text) }))

  return { bytes: await createZip(files), truncatedCells }
}

// ---------- ZIP container ----------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n += 1) {
    let c = n
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[n] = c >>> 0
  }
  return table
})()

export function crc32(bytes) {
  let crc = 0xffffffff
  for (let index = 0; index < bytes.length; index += 1) {
    crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

async function deflateRaw(bytes) {
  if (typeof CompressionStream === 'undefined') return null

  try {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  } catch {
    return null
  }
}

function dosDateTime(date) {
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    date: ((Math.max(date.getFullYear(), 1980) - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  }
}

export async function createZip(files, { compress = true, now = new Date() } = {}) {
  const encoder = new TextEncoder()
  const stamp = dosDateTime(now)
  const entries = []

  for (const file of files) {
    const name = encoder.encode(file.name)
    const compressed = compress ? await deflateRaw(file.data) : null
    const useDeflate = Boolean(compressed && compressed.length < file.data.length)

    entries.push({
      name,
      crc: crc32(file.data),
      method: useDeflate ? 8 : 0,
      payload: useDeflate ? compressed : file.data,
      size: file.data.length,
    })
  }

  const localSize = entries.reduce((sum, entry) => sum + 30 + entry.name.length + entry.payload.length, 0)
  const centralSize = entries.reduce((sum, entry) => sum + 46 + entry.name.length, 0)
  const output = new Uint8Array(localSize + centralSize + 22)
  const view = new DataView(output.buffer)
  let offset = 0

  for (const entry of entries) {
    entry.offset = offset
    view.setUint32(offset, 0x04034b50, true)
    view.setUint16(offset + 4, 20, true)
    view.setUint16(offset + 6, 0x0800, true)
    view.setUint16(offset + 8, entry.method, true)
    view.setUint16(offset + 10, stamp.time, true)
    view.setUint16(offset + 12, stamp.date, true)
    view.setUint32(offset + 14, entry.crc, true)
    view.setUint32(offset + 18, entry.payload.length, true)
    view.setUint32(offset + 22, entry.size, true)
    view.setUint16(offset + 26, entry.name.length, true)
    view.setUint16(offset + 28, 0, true)
    output.set(entry.name, offset + 30)
    output.set(entry.payload, offset + 30 + entry.name.length)
    offset += 30 + entry.name.length + entry.payload.length
  }

  const centralOffset = offset

  for (const entry of entries) {
    view.setUint32(offset, 0x02014b50, true)
    view.setUint16(offset + 4, 20, true)
    view.setUint16(offset + 6, 20, true)
    view.setUint16(offset + 8, 0x0800, true)
    view.setUint16(offset + 10, entry.method, true)
    view.setUint16(offset + 12, stamp.time, true)
    view.setUint16(offset + 14, stamp.date, true)
    view.setUint32(offset + 16, entry.crc, true)
    view.setUint32(offset + 20, entry.payload.length, true)
    view.setUint32(offset + 24, entry.size, true)
    view.setUint16(offset + 28, entry.name.length, true)
    view.setUint16(offset + 30, 0, true)
    view.setUint16(offset + 32, 0, true)
    view.setUint16(offset + 34, 0, true)
    view.setUint16(offset + 36, 0, true)
    view.setUint32(offset + 38, 0, true)
    view.setUint32(offset + 42, entry.offset, true)
    output.set(entry.name, offset + 46)
    offset += 46 + entry.name.length
  }

  view.setUint32(offset, 0x06054b50, true)
  view.setUint16(offset + 4, 0, true)
  view.setUint16(offset + 6, 0, true)
  view.setUint16(offset + 8, entries.length, true)
  view.setUint16(offset + 10, entries.length, true)
  view.setUint32(offset + 12, offset - centralOffset, true)
  view.setUint32(offset + 16, centralOffset, true)
  view.setUint16(offset + 20, 0, true)

  return output
}
