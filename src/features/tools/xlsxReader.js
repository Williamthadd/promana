// Dependency-free .xlsx reader for the Tools workspace (XLSX -> CSV).
//
// Untrusted-input safeguards:
//  - decompressed output is capped per entry and in total (zip-bomb guard),
//  - XML is scanned by a tiny tokenizer that never processes DTDs: any
//    <!DOCTYPE> is rejected, so entity-expansion / XXE tricks cannot work,
//  - nothing is fetched, stored, or executed; formulas are read as their
//    cached values only.

const MAX_ENTRY_BYTES = 200 * 1024 * 1024
const MAX_TOTAL_BYTES = 400 * 1024 * 1024
const MAX_SHEET_CELLS = 5_000_000

export class SpreadsheetReadError extends Error {
  constructor(message) {
    super(message)
    this.name = 'SpreadsheetReadError'
  }
}

// ---------- ZIP ----------

function readZipDirectory(bytes) {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) {
    throw new SpreadsheetReadError(
      'This looks like a legacy .xls file or a password-protected workbook. Save it as an unprotected .xlsx in Excel and try again.',
    )
  }

  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new SpreadsheetReadError('This is not an .xlsx file (it is not a ZIP-based Excel workbook).')
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = -1
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65_557); offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      end = offset
      break
    }
  }
  if (end === -1) throw new SpreadsheetReadError('The workbook is damaged (ZIP directory not found).')

  const count = view.getUint16(end + 10, true)
  let offset = view.getUint32(end + 16, true)
  const entries = new Map()
  const decoder = new TextDecoder()

  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) {
      throw new SpreadsheetReadError('The workbook is damaged (bad ZIP entry).')
    }

    const flags = view.getUint16(offset + 8, true)
    const method = view.getUint16(offset + 10, true)
    const compressedSize = view.getUint32(offset + 20, true)
    const size = view.getUint32(offset + 24, true)
    const nameLength = view.getUint16(offset + 28, true)
    const extraLength = view.getUint16(offset + 30, true)
    const commentLength = view.getUint16(offset + 32, true)
    const localOffset = view.getUint32(offset + 42, true)
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength))

    if (flags & 0x1) throw new SpreadsheetReadError('Encrypted workbooks are not supported.')
    if (compressedSize === 0xffffffff || size === 0xffffffff) {
      throw new SpreadsheetReadError('This workbook is too large (ZIP64) for the in-browser converter.')
    }

    entries.set(name, { name, method, compressedSize, size, localOffset })
    offset += 46 + nameLength + extraLength + commentLength
  }

  return { view, entries }
}

async function inflateRaw(data, limit) {
  if (typeof DecompressionStream === 'undefined') {
    throw new SpreadsheetReadError('This browser cannot decompress .xlsx files. Please update it.')
  }

  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const chunks = []
  let total = 0

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > limit) {
      await reader.cancel()
      throw new SpreadsheetReadError('The workbook expands to more data than the converter allows.')
    }
    chunks.push(value)
  }

  const output = new Uint8Array(total)
  let position = 0
  for (const chunk of chunks) {
    output.set(chunk, position)
    position += chunk.length
  }
  return output
}

function createEntryReader(bytes) {
  const { view, entries } = readZipDirectory(bytes)
  const decoder = new TextDecoder()
  let budget = MAX_TOTAL_BYTES

  async function readText(name) {
    const entry = entries.get(name)
    if (!entry) return null

    const start = entry.localOffset
    if (view.getUint32(start, true) !== 0x04034b50) {
      throw new SpreadsheetReadError('The workbook is damaged (bad local header).')
    }
    const dataStart = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true)
    const data = bytes.subarray(dataStart, dataStart + entry.compressedSize)
    const limit = Math.min(MAX_ENTRY_BYTES, budget)

    let output
    if (entry.method === 0) {
      output = data
    } else if (entry.method === 8) {
      output = await inflateRaw(data, limit)
    } else {
      throw new SpreadsheetReadError(`Unsupported ZIP compression method ${entry.method}.`)
    }

    if (output.length > limit) {
      throw new SpreadsheetReadError('The workbook expands to more data than the converter allows.')
    }
    budget -= output.length
    return decoder.decode(output)
  }

  return { entries, readText }
}

// ---------- XML ----------

const ENTITY_MAP = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }

function decodeXml(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (match, entity) => {
    if (entity[0] !== '#') return ENTITY_MAP[entity]
    const codePoint = entity[1] === 'x' ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10)
    return codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : ''
  })
}

const TOKEN_PATTERN = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!([A-Za-z]+)|<(\/?)([^\s>/]+)([^>]*?)(\/?)>|([^<]+)/g
const ATTRIBUTE_PATTERN = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

function localName(name) {
  const colon = name.indexOf(':')
  return colon === -1 ? name : name.slice(colon + 1)
}

function parseAttributes(source) {
  const attributes = {}
  if (!source) return attributes
  ATTRIBUTE_PATTERN.lastIndex = 0
  let match
  while ((match = ATTRIBUTE_PATTERN.exec(source))) {
    attributes[match[1]] = decodeXml(match[2] ?? match[3] ?? '')
  }
  return attributes
}

/** Streams elements and text to callbacks. Rejects DTDs outright. */
export function walkXml(xml, { open, close, text }) {
  TOKEN_PATTERN.lastIndex = 0
  let match

  while ((match = TOKEN_PATTERN.exec(xml))) {
    if (match[1] !== undefined) {
      text?.(match[1])
    } else if (match[2] !== undefined) {
      throw new SpreadsheetReadError('The workbook contains a DOCTYPE declaration, which is not allowed.')
    } else if (match[4] !== undefined) {
      const name = localName(match[4])
      if (match[3]) {
        close?.(name)
      } else {
        open?.(name, parseAttributes(match[5]))
        if (match[6]) close?.(name)
      }
    } else if (match[7] !== undefined) {
      text?.(decodeXml(match[7]))
    }
  }
}

// ---------- workbook parts ----------

function parseSharedStrings(xml) {
  const strings = []
  if (!xml) return strings
  let current = null
  let inText = false
  let phoneticDepth = 0

  walkXml(xml, {
    open(name) {
      if (name === 'si') current = ''
      else if (name === 'rPh') phoneticDepth += 1
      else if (name === 't' && current !== null && !phoneticDepth) inText = true
    },
    close(name) {
      if (name === 'si') {
        strings.push(current ?? '')
        current = null
      } else if (name === 'rPh') phoneticDepth -= 1
      else if (name === 't') inText = false
    },
    text(value) {
      if (inText && current !== null) current += value
    },
  })

  return strings
}

// Built-in Excel number formats that display dates/times.
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58])
const BUILTIN_TIME_ONLY = new Set([18, 19, 20, 21, 45, 46, 47])

function classifyFormatCode(code) {
  const cleaned = code
    .replace(/"[^"]*"/g, '')
    .replace(/\\./g, '')
    .replace(/\[(?!h\]|m\]|s\])[^\]]*\]/gi, '')
    .toLowerCase()
  if (!/[dmyhs]/.test(cleaned) || cleaned.includes('general')) return null
  const hasDate = /[dy]/.test(cleaned) || /(^|[^h:])m+([^:s]|$)/.test(cleaned)
  const hasTime = /[hs]/.test(cleaned)
  if (hasDate && hasTime) return 'datetime'
  if (hasTime) return 'time'
  return 'date'
}

function parseStyles(xml) {
  const customFormats = new Map()
  const cellFormats = []
  if (!xml) return cellFormats
  let inCellXfs = false

  walkXml(xml, {
    open(name, attributes) {
      if (name === 'numFmt') customFormats.set(Number(attributes.numFmtId), attributes.formatCode ?? '')
      else if (name === 'cellXfs') inCellXfs = true
      else if (name === 'xf' && inCellXfs) cellFormats.push(Number(attributes.numFmtId ?? 0))
    },
    close(name) {
      if (name === 'cellXfs') inCellXfs = false
    },
  })

  return cellFormats.map((formatId) => {
    if (customFormats.has(formatId)) return classifyFormatCode(customFormats.get(formatId))
    if (BUILTIN_TIME_ONLY.has(formatId)) return 'time'
    if (formatId === 22) return 'datetime'
    return BUILTIN_DATE_FORMATS.has(formatId) ? 'date' : null
  })
}

function resolveTarget(target) {
  const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`
  const parts = []
  for (const part of path.split('/')) {
    if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  }
  return parts.join('/')
}

function parseWorkbook(workbookXml, relsXml) {
  const relationships = new Map()
  walkXml(relsXml ?? '', {
    open(name, attributes) {
      if (name === 'Relationship') relationships.set(attributes.Id, attributes.Target ?? '')
    },
  })

  const sheets = []
  let date1904 = false
  walkXml(workbookXml, {
    open(name, attributes) {
      if (name === 'workbookPr') {
        date1904 = attributes.date1904 === '1' || attributes.date1904 === 'true'
      } else if (name === 'sheet') {
        const relationshipKey = Object.keys(attributes).find((key) => key === 'r:id' || key.endsWith(':id'))
        const target = relationships.get(attributes[relationshipKey])
        if (target) sheets.push({ name: attributes.name ?? `Sheet${sheets.length + 1}`, path: resolveTarget(target) })
      }
    },
  })

  return { sheets, date1904 }
}

// ---------- values ----------

function pad2(value) {
  return String(value).padStart(2, '0')
}

export function excelSerialToIso(serial, kind, date1904 = false) {
  if (!Number.isFinite(serial)) return String(serial)
  let wholeDays = Math.floor(serial)
  const seconds = Math.round((serial - wholeDays) * 86_400)
  const extraDays = Math.floor(seconds / 86_400)
  wholeDays += extraDays
  const secondsInDay = seconds - extraDays * 86_400

  let datePart = ''
  if (kind !== 'time') {
    let epoch
    if (date1904) epoch = Date.UTC(1904, 0, 1)
    // Excel's 1900 system pretends 1900-02-29 existed (serial 60).
    else if (wholeDays >= 61) epoch = Date.UTC(1899, 11, 30)
    else epoch = Date.UTC(1899, 11, 31)
    const date = new Date(epoch + wholeDays * 86_400_000)
    datePart = wholeDays === 60 && !date1904
      ? '1900-02-29'
      : `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`
  }

  const timePart = `${pad2(Math.floor(secondsInDay / 3600))}:${pad2(Math.floor((secondsInDay % 3600) / 60))}:${pad2(secondsInDay % 60)}`

  if (kind === 'time') return timePart
  if (kind === 'datetime' || secondsInDay) return `${datePart} ${timePart}`
  return datePart
}

function normalizeNumber(raw) {
  const value = Number(raw)
  if (!Number.isFinite(value)) return raw
  // Excel keeps 15 significant digits; trim binary noise like 0.30000000000000004.
  return String(Number.parseFloat(value.toPrecision(15)))
}

export function columnIndexFromReference(reference) {
  const letters = /^[A-Z]+/i.exec(reference ?? '')?.[0]
  if (!letters) return -1
  let index = 0
  for (const letter of letters.toUpperCase()) index = index * 26 + (letter.charCodeAt(0) - 64)
  return index - 1
}

function parseSheet(xml, { sharedStrings, styles, date1904, datesAsIso }) {
  const rows = []
  let rowIndex = -1
  let columnIndex = -1
  let cell = null
  let capture = null
  let inInlineString = false
  let phoneticDepth = 0
  let cellCount = 0

  walkXml(xml, {
    open(name, attributes) {
      if (name === 'row') {
        const declared = Number(attributes.r)
        rowIndex = Number.isInteger(declared) && declared > 0 ? declared - 1 : rowIndex + 1
        columnIndex = -1
      } else if (name === 'c') {
        const declaredColumn = columnIndexFromReference(attributes.r)
        columnIndex = declaredColumn >= 0 ? declaredColumn : columnIndex + 1
        cell = { type: attributes.t ?? 'n', style: Number(attributes.s ?? 0), value: '', inline: '' }
      } else if (cell && name === 'v') {
        capture = 'value'
      } else if (cell && name === 'is') {
        inInlineString = true
      } else if (name === 'rPh') {
        phoneticDepth += 1
      } else if (cell && inInlineString && name === 't' && !phoneticDepth) {
        capture = 'inline'
      }
    },
    close(name) {
      if (name === 'v' || name === 't') {
        capture = null
      } else if (name === 'is') {
        inInlineString = false
      } else if (name === 'rPh') {
        phoneticDepth -= 1
      } else if (name === 'c' && cell) {
        const value = toCellValue(cell, { sharedStrings, styles, date1904, datesAsIso })
        if (value) {
          cellCount += 1
          if (cellCount > MAX_SHEET_CELLS) {
            throw new SpreadsheetReadError('This sheet has more cells than the in-browser converter supports.')
          }
          ;(rows[rowIndex] ??= [])[columnIndex] = value
        }
        cell = null
      }
    },
    text(value) {
      if (!cell) return
      if (capture === 'value') cell.value += value
      else if (capture === 'inline') cell.inline += value
    },
  })

  return rows
}

function toCellValue(cell, { sharedStrings, styles, date1904, datesAsIso }) {
  switch (cell.type) {
    case 's': {
      const text = sharedStrings[Number(cell.value)]
      return text ? { kind: 'string', text } : null
    }
    case 'inlineStr':
      return cell.inline ? { kind: 'string', text: cell.inline } : null
    case 'str':
      return cell.value ? { kind: 'string', text: cell.value } : null
    case 'b':
      return cell.value === '' ? null : { kind: 'boolean', text: cell.value === '1' ? 'TRUE' : 'FALSE' }
    case 'e':
      return cell.value ? { kind: 'error', text: cell.value } : null
    case 'd':
      return cell.value ? { kind: 'date', text: cell.value } : null
    default: {
      if (cell.value === '') return null
      const dateKind = styles[cell.style]
      if (dateKind && datesAsIso) {
        return { kind: 'date', text: excelSerialToIso(Number(cell.value), dateKind, date1904) }
      }
      return { kind: 'number', text: normalizeNumber(cell.value) }
    }
  }
}

/**
 * Reads every worksheet of an .xlsx file (Uint8Array) into sparse rows of
 * { kind, text } cells. Chart sheets and unsupported parts are skipped.
 */
export async function readXlsx(bytes, { datesAsIso = true } = {}) {
  const { readText } = createEntryReader(bytes)
  const workbookXml = await readText('xl/workbook.xml')
  if (!workbookXml) throw new SpreadsheetReadError('No workbook found inside this file. Is it really an .xlsx?')

  const { sheets, date1904 } = parseWorkbook(workbookXml, await readText('xl/_rels/workbook.xml.rels'))
  const sharedStrings = parseSharedStrings(await readText('xl/sharedStrings.xml'))
  const styles = parseStyles(await readText('xl/styles.xml'))
  const result = []

  for (const sheet of sheets) {
    const xml = await readText(sheet.path)
    if (!xml || !sheet.path.includes('worksheets/')) continue
    result.push({
      name: sheet.name,
      rows: parseSheet(xml, { sharedStrings, styles, date1904, datesAsIso }),
    })
  }

  if (!result.length) throw new SpreadsheetReadError('This workbook has no worksheets with data.')
  return result
}

/** Turns sparse sheet rows into the dense table shape used for CSV output. */
export function sheetToTable(sheet, { skipBlankRows = true } = {}) {
  const width = sheet.rows.reduce((max, row) => Math.max(max, row ? row.length : 0), 0)
  const rows = []

  for (let index = 0; index < sheet.rows.length; index += 1) {
    const row = sheet.rows[index]
    if (!row || !row.some(Boolean)) {
      if (!skipBlankRows) rows.push(Array.from({ length: width }, () => null))
      continue
    }
    rows.push(
      Array.from({ length: width }, (_, column) => {
        const cell = row[column]
        if (!cell) return null
        // Only free text is subject to CSV formula protection.
        return cell.kind === 'string'
          ? { type: 'string', value: cell.text }
          : { type: 'number', raw: cell.text }
      }),
    )
  }

  return { columns: Array.from({ length: width }, (_, index) => `Column ${index + 1}`), rows }
}
