// CSV parsing for the Tools workspace (RFC 4180: quoted fields, doubled
// quotes, line breaks inside quotes, CRLF/LF, optional BOM).

export const CSV_DELIMITERS = [',', ';', '\t', '|']

/** Picks the delimiter that splits the first lines most consistently. */
export function detectDelimiter(text) {
  const sample = String(text ?? '').slice(0, 20_000)
  let best = ','
  let bestScore = -1

  for (const delimiter of CSV_DELIMITERS) {
    const rows = parseCsv(sample, { delimiter, maxRows: 20 }).rows.filter(
      (row) => row.length > 1 || row[0] !== '',
    )
    if (!rows.length) continue

    const counts = rows.map((row) => row.length)
    const first = counts[0]
    const consistent = counts.filter((count) => count === first).length
    const score = first > 1 ? consistent * 1000 + first : 0

    if (score > bestScore) {
      bestScore = score
      best = delimiter
    }
  }

  return best
}

export function parseCsv(input, { delimiter = ',', maxRows = Infinity } = {}) {
  let text = String(input ?? '')
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)

  const rows = []
  let row = []
  let field = ''
  let inQuotes = false
  let index = 0
  let unterminatedQuote = false

  while (index < text.length) {
    const char = text[index]

    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"'
          index += 2
          continue
        }
        inQuotes = false
        index += 1
        continue
      }
      field += char
      index += 1
      continue
    }

    if (char === '"' && field === '') {
      inQuotes = true
      index += 1
      continue
    }

    if (char === delimiter) {
      row.push(field)
      field = ''
      index += 1
      continue
    }

    if (char === '\r' || char === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
      index += char === '\r' && text[index + 1] === '\n' ? 2 : 1
      if (rows.length >= maxRows) return { rows, unterminatedQuote }
      continue
    }

    field += char
    index += 1
  }

  if (inQuotes) unterminatedQuote = true

  // Keep the last row unless the input simply ended with a line break.
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }

  return { rows, unterminatedQuote }
}

// Plain decimal numbers only. Leading zeros ("007"), thousands separators,
// and anything Excel would round (more than 15 significant digits) stay text
// so IDs, ZIP codes, and phone numbers are not mangled.
const NUMBER_PATTERN = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/

export function looksLikeExcelNumber(value) {
  if (!NUMBER_PATTERN.test(value)) return false
  if (!Number.isFinite(Number(value))) return false
  const digits = value
    .replace(/^-/, '')
    .replace(/[eE].*$/, '')
    .replace('.', '')
    .replace(/^0+/, '')
  return digits.length <= 15
}

/** Converts parsed CSV rows into the table shape used by the XLSX writer. */
export function csvRowsToTable(rows, { hasHeader = true, detectNumbers = true } = {}) {
  const columnCount = rows.reduce((max, row) => Math.max(max, row.length), 0)
  const toCell = (value) => {
    if (value === '') return null
    if (detectNumbers && looksLikeExcelNumber(value)) return { type: 'number', raw: value }
    return { type: 'string', value }
  }
  const pad = (row) => {
    const cells = row.slice(0, columnCount)
    while (cells.length < columnCount) cells.push('')
    return cells
  }

  const [headerRow, ...bodyRows] = rows
  const columns = hasHeader && headerRow
    ? pad(headerRow).map((name, index) => name || `Column ${index + 1}`)
    : Array.from({ length: columnCount }, (_, index) => `Column ${index + 1}`)

  return {
    columns,
    rows: (hasHeader ? bodyRows : rows).map((row) => pad(row).map(toCell)),
  }
}
