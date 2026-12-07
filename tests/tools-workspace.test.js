// Tools workspace: JSON engine, text formatter, SQL helpers, JSON -> CSV/XLSX,
// and a static guard that the tools never persist or transmit user input.
import assert from 'node:assert/strict'
import test from 'node:test'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { Buffer } from 'node:buffer'
import { fileURLToPath } from 'node:url'
import {
  JsonSyntaxError,
  diffJson,
  minifyJson,
  numbersEqual,
  parseJson,
  parseJsonInput,
  printJson,
  printJsonLines,
} from '../src/features/tools/jsonTools.js'
import { formatText, convertCase, getTextStats } from '../src/features/tools/textTools.js'
import { formatSqlWith, loadSqlFormatter, minifySql } from '../src/features/tools/sqlTools.js'
import {
  columnLetter,
  createZip,
  findRowSources,
  jsonToTable,
  sanitizeSheetName,
  sanitizeXmlText,
  tableToCsv,
  tableToXlsx,
} from '../src/features/tools/tabularExport.js'
import { toSafeFileBaseName } from '../src/utils/downloadFile.js'

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function parseError(source, options) {
  try {
    parseJson(source, options)
  } catch (error) {
    assert.ok(error instanceof JsonSyntaxError, `expected JsonSyntaxError, got ${error}`)
    return error
  }
  assert.fail(`expected ${JSON.stringify(source)} to be rejected`)
}

/** Minimal ZIP reader for the generated XLSX (handles store + deflate). */
function readZip(bytes) {
  const buffer = Buffer.from(bytes)
  const endOffset = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  const count = buffer.readUInt16LE(endOffset + 10)
  let offset = buffer.readUInt32LE(endOffset + 16)
  const files = new Map()

  for (let index = 0; index < count; index += 1) {
    assert.equal(buffer.readUInt32LE(offset), 0x02014b50)
    const method = buffer.readUInt16LE(offset + 10)
    const crc = buffer.readUInt32LE(offset + 16)
    const compressedSize = buffer.readUInt32LE(offset + 20)
    const nameLength = buffer.readUInt16LE(offset + 28)
    const localOffset = buffer.readUInt32LE(offset + 42)
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength)
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const dataStart = localOffset + 30 + localNameLength
    const payload = buffer.subarray(dataStart, dataStart + compressedSize)
    const data = method === 8 ? zlib.inflateRawSync(payload) : payload
    assert.equal(zlib.crc32(data), crc, `crc mismatch for ${name}`)
    files.set(name, data.toString('utf8'))
    offset += 46 + nameLength
  }

  return files
}

// ---------- JSON engine ----------

test('large integers and number text survive formatting untouched', () => {
  const source = '{"id":1234567890123456789,"price":2.50,"exp":1E+3,"neg":-0.0}'
  const { ast } = parseJson(source)
  assert.equal(minifyJson(ast), source)
  assert.match(printJson(ast, { indent: 2 }), /"id": 1234567890123456789/)
})

test('pretty printing matches JSON.stringify for ordinary documents', () => {
  const value = {
    name: 'ProMana',
    nested: { list: [1, 'two', true, null, { deep: [] }], empty: {} },
    unicode: 'café ✓ \u0007',
    escaped: 'quote " backslash \\ newline \n',
  }
  const source = JSON.stringify(value)
  const { ast } = parseJson(source)
  assert.equal(printJson(ast, { indent: 2 }), JSON.stringify(value, null, 2))
  assert.equal(printJson(ast, { indent: 4 }), JSON.stringify(value, null, 4))
  assert.equal(printJson(ast, { indent: 'tab' }), JSON.stringify(value, null, '\t'))
  assert.equal(minifyJson(ast), source)
  assert.deepEqual(JSON.parse(printJson(ast, { indent: 2, sortKeys: true })), value)
})

test('sort keys orders every object level', () => {
  const { ast } = parseJson('{"b":1,"a":{"d":1,"c":2}}')
  assert.equal(minifyJson(ast, { sortKeys: true }), '{"a":{"c":2,"d":1},"b":1}')
})

test('syntax errors report a precise line and column with a helpful reason', () => {
  const cases = [
    ['{\n  "a": 1,\n}', 'Trailing commas', 2, 9],
    ['{"a" 1}', "Expected ':'", 1, 6],
    ["{'a': 1}", 'double quotes', 1, 2],
    ['[1, 2', "Expected ',' or ']'", 1, 6],
    ['{"a": 01}', 'leading zeros', 1, 7],
    ['{"a": "x\ny"}', 'Line break inside a string', 1, 9],
    ['{"a": 1} {"b": 2}', 'Unexpected content after', 1, 10],
    ['// note\n{}', 'Comments are not allowed', 1, 1],
    ['{"a": NaN}', "'NaN' is not valid JSON", 1, 7],
    ['{"a": undefined}', "'undefined' is not valid JSON", 1, 7],
    ['{"a": "\\x"}', 'Invalid escape', 1, 8],
    ['', 'Input is empty', 1, 1],
  ]

  for (const [source, reason, line, column] of cases) {
    const error = parseError(source)
    assert.ok(error.reason.includes(reason), `${JSON.stringify(source)}: ${error.reason}`)
    assert.deepEqual([error.line, error.column], [line, column], JSON.stringify(source))
  }
})

test('lenient mode accepts comments and trailing commas and outputs strict JSON', () => {
  const source = '// config\n{\n  "a": 1, /* inline */\n  "b": [1, 2,],\n}\n'
  const { ast } = parseJson(source, { lenient: true })
  assert.equal(minifyJson(ast), '{"a":1,"b":[1,2]}')
})

test('duplicate keys produce a warning, BOM and deep nesting are handled', () => {
  const { warnings } = parseJson('{"a":1,"a":2}')
  assert.equal(warnings.length, 1)
  assert.equal(warnings[0].line, 1)
  assert.equal(minifyJson(parseJson('\uFEFF{"a":1}').ast), '{"a":1}')
  assert.match(parseError('['.repeat(3000) + ']'.repeat(3000)).reason, /Nesting is deeper/)
  assert.equal(parseJsonInput('   ').status, 'empty')
  assert.equal(parseJsonInput('{').status, 'error')
})

test('printed lines carry JSON paths for highlighting', () => {
  const { ast } = parseJson('{"a":{"b":[10,20]},"weird key":1}')
  const lines = printJsonLines(ast, { indent: 2 })
  assert.deepEqual(
    lines.map((line) => line.path),
    ['$', '$.a', '$.a.b', '$.a.b[0]', '$.a.b[1]', '$.a.b', '$.a', '$["weird key"]', '$'],
  )
})

// ---------- JSON compare ----------

test('diff ignores key order and number formatting but catches real changes', () => {
  const left = parseJson('{"a":1,"b":[1,2,3],"c":{"d":"x"},"big":12345678901234567890,"same":1e2}').ast
  const right = parseJson('{"same":100,"big":12345678901234567891,"c":{"e":2,"d":"y"},"b":[1,5],"a":1.0,"z":null}').ast
  const { differences, truncated } = diffJson(left, right)
  assert.equal(truncated, false)
  assert.deepEqual(
    differences.map((difference) => `${difference.kind} ${difference.path}`),
    ['changed $.b[1]', 'removed $.b[2]', 'changed $.c.d', 'added $.c.e', 'changed $.big', 'added $.z'],
  )

  const typeChange = diffJson(parseJson('{"a":"1"}').ast, parseJson('{"a":1}').ast).differences[0]
  assert.equal(typeChange.typeChanged, true)
  assert.equal(diffJson(parseJson('[1,{"x":[]}]').ast, parseJson('[1.0,{"x":[]}]').ast).differences.length, 0)
})

test('number equality keeps big integer precision', () => {
  assert.equal(numbersEqual('1', '1.0'), true)
  assert.equal(numbersEqual('9007199254740993', '9007199254740992'), false)
  assert.equal(numbersEqual('100', '1e2'), true)
})

// ---------- text formatter ----------

test('text presets build SQL IN lists and JSON arrays with correct escaping', () => {
  const input = "  b\n\na\nb\nO'Brien\n"
  assert.equal(
    formatText(input, {
      removeEmptyLines: true,
      removeDuplicates: true,
      sort: 'asc',
      quote: 'single',
      join: 'comma-space',
      wrapBefore: '(',
      wrapAfter: ')',
    }),
    "('a', 'b', 'O''Brien')",
  )
  assert.equal(
    formatText('say "hi"\npath\\to', { quote: 'double', join: 'comma-space', wrapBefore: '[', wrapAfter: ']' }),
    '["say \\"hi\\"", "path\\\\to"]',
  )
  assert.deepEqual(JSON.parse(formatText('x\n"y"', { quote: 'double', join: 'comma', wrapBefore: '[', wrapAfter: ']' })), ['x', '"y"'])
})

test('text clean-up, sorting and case conversion', () => {
  assert.equal(formatText('  a   b  \n\n\n\nc', { collapseSpaces: true }), 'a b\n\nc')
  assert.equal(formatText('item10\nitem2\nitem1', { sort: 'natural' }), 'item1\nitem2\nitem10')
  assert.equal(formatText('a\nb', { lineEnding: 'crlf' }), 'a\r\nb')
  assert.equal(convertCase('hello world-foo_bar', 'camel'), 'helloWorldFooBar')
  assert.equal(convertCase('XMLHttpRequest id', 'snake'), 'xml_http_request_id')
  assert.equal(convertCase('user id', 'constant'), 'USER_ID')
  assert.equal(convertCase('user id', 'kebab'), 'user-id')
  assert.equal(convertCase('user id', 'pascal'), 'UserId')
  assert.equal(convertCase('hELLO wORLD', 'title'), 'Hello World')
  assert.equal(getTextStats('héllo world\nx').bytes, 14)
})

// ---------- SQL ----------

test('sql minify keeps strings, quoted identifiers and hints; drops comments', () => {
  const sql = `SELECT a, -- comment ; with keyword\n  'it''s -- not a comment' AS "x  y" /* drop */ /*+ INDEX(t i) */\nFROM  t\nWHERE x IN ( 1 , 2 );`
  assert.equal(
    minifySql(sql),
    `SELECT a,'it''s -- not a comment' AS "x  y" /*+ INDEX(t i) */ FROM t WHERE x IN (1,2);`,
  )
  assert.equal(minifySql('select $$ a  b $$, [col  name] from #tmp', { language: 'transactsql' }), 'select $$ a  b $$,[col  name] from #tmp')
  assert.equal(minifySql("select 'a\\'b'  ,  1 # note\nfrom t", { language: 'mysql' }), "select 'a\\'b',1 from t")
})

test('sql formatter formats multiple dialects', async () => {
  const formatter = await loadSqlFormatter()
  const output = formatSqlWith(formatter, 'select a,b from t where x=1 and y=2', { language: 'postgresql' })
  assert.equal(output, 'SELECT\n  a,\n  b\nFROM\n  t\nWHERE\n  x = 1\n  AND y = 2')
  assert.equal(
    formatSqlWith(formatter, 'select top 5 * from [dbo].[t]', { language: 'transactsql', indent: '4' }),
    'SELECT\n    TOP 5 *\nFROM\n    [dbo].[t]',
  )
})

// ---------- JSON -> table ----------

const API_RESPONSE = parseJson(`{
  "meta": { "page": 1 },
  "data": [
    { "id": 1, "user": { "name": "A", "tags": ["x", "y"] }, "amount": -5, "note": "=SUM(A1)" },
    { "id": 99999999999999999999, "user": { "name": "B, \\"Jr\\"" }, "extra": true, "empty": {} }
  ]
}`).ast

test('row sources prefer arrays of objects nested in API responses', () => {
  const sources = findRowSources(API_RESPONSE)
  assert.equal(sources[0].path, '$.data')
  assert.equal(sources.at(-1).path, '$ (single row)')
})

test('nested objects flatten into dotted columns with configurable arrays', () => {
  const source = findRowSources(API_RESPONSE)[0].node
  const joined = jsonToTable(source, { nested: 'flatten', arrays: 'join' })
  assert.deepEqual(joined.columns, ['id', 'user.name', 'user.tags', 'amount', 'note', 'extra', 'empty'])
  assert.equal(joined.rows[0][2].value, 'x, y')
  assert.equal(joined.rows[1][6].value, '{}')

  const expanded = jsonToTable(source, { nested: 'flatten', arrays: 'columns' })
  assert.ok(expanded.columns.includes('user.tags.0') && expanded.columns.includes('user.tags.1'))

  const asJson = jsonToTable(source, { nested: 'json', arrays: 'json' })
  assert.equal(asJson.rows[0][1].value, '{"name":"A","tags":["x","y"]}')
  assert.deepEqual(jsonToTable(parseJson('[1,"a",null]').ast).columns, ['value'])
})

test('csv quoting, delimiters and formula-injection protection', () => {
  const table = jsonToTable(findRowSources(API_RESPONSE)[0].node, { arrays: 'join' })
  const csv = tableToCsv(table)
  assert.equal(
    csv,
    [
      'id,user.name,user.tags,amount,note,extra,empty',
      `1,A,"x, y",-5,'=SUM(A1),,`,
      `99999999999999999999,"B, ""Jr""",,,,true,{}`,
    ].join('\r\n'),
  )
  assert.ok(tableToCsv(table, { protectFormulas: false }).includes(',=SUM(A1),'))
  assert.ok(tableToCsv(table, { delimiter: ';', includeHeader: false }).startsWith('1;A;x, y;-5'))
})

test('xlsx output is a valid zip with typed, escaped cells', async () => {
  const table = jsonToTable(findRowSources(API_RESPONSE)[0].node, { arrays: 'join' })
  const { bytes, truncatedCells } = await tableToXlsx(table, { sheetName: 'API: data/2026' })
  assert.equal(truncatedCells, 0)
  const files = readZip(bytes)

  assert.deepEqual([...files.keys()].sort(), [
    '[Content_Types].xml',
    '_rels/.rels',
    'xl/_rels/workbook.xml.rels',
    'xl/styles.xml',
    'xl/workbook.xml',
    'xl/worksheets/sheet1.xml',
  ])
  assert.match(files.get('xl/workbook.xml'), /<sheet name="API {2}data 2026"/)

  const sheet = files.get('xl/worksheets/sheet1.xml')
  assert.match(sheet, /<c r="A2"><v>1<\/v><\/c>/, 'safe numbers are numeric cells')
  assert.match(sheet, /<c r="D2"><v>-5<\/v><\/c>/)
  assert.match(sheet, /<c r="A3" t="inlineStr"><is><t xml:space="preserve">99999999999999999999<\/t>/, 'long IDs stay text')
  assert.match(sheet, /B, &quot;Jr&quot;/)
  assert.match(sheet, /<pane ySplit="1"/)
  assert.match(sheet, /<autoFilter ref="A1:G3"\/>/)
})

test('xlsx helpers: column letters, sheet names, xml sanitising, limits', async () => {
  assert.deepEqual([0, 25, 26, 701, 16383].map(columnLetter), ['A', 'Z', 'AA', 'ZZ', 'XFD'])
  assert.equal(sanitizeSheetName("'Q1/Q2: [draft]?'"), 'Q1 Q2   draft')
  assert.equal(sanitizeSheetName(''), 'Data')
  assert.equal(sanitizeXmlText('a\u0000b\u0008c\td\uD800e😀'), 'abc\tde😀')

  const huge = { columns: ['a'], rows: { length: 1_048_576 } }
  await assert.rejects(() => tableToXlsx(huge), /at most 1,048,576 rows/)

  const longCell = { columns: ['a'], rows: [[{ type: 'string', value: 'x'.repeat(40_000) }]] }
  assert.equal((await tableToXlsx(longCell)).truncatedCells, 1)
})

test('zip writer works without compression too', async () => {
  const data = new TextEncoder().encode('hello hello hello hello')
  const files = readZip(await createZip([{ name: 'a.txt', data }], { compress: false }))
  assert.equal(files.get('a.txt'), 'hello hello hello hello')
})

test('download names are sanitised', () => {
  assert.equal(toSafeFileBaseName('../../etc/passwd.csv'), 'etc-passwd')
  assert.equal(toSafeFileBaseName('Q1 report: final.xlsx'), 'Q1-report-final')
  assert.equal(toSafeFileBaseName('   '), 'download')
})

// ---------- privacy guard ----------

test('tools never persist or transmit user input', () => {
  const toolsDir = path.join(projectRoot, 'src/features/tools')
  const forbidden = [
    /from ['"]firebase/,
    /['"]\.\.\/\.\.\/firebase['"]/,
    /localStorage/,
    /sessionStorage/,
    /indexedDB/,
    /\bfetch\(/,
    /XMLHttpRequest\(/,
    /sendBeacon/,
    /WebSocket\(/,
  ]

  for (const file of fs.readdirSync(toolsDir)) {
    // Comments may *mention* storage APIs (to say they are not used).
    const source = fs
      .readFileSync(path.join(toolsDir, file), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')
    for (const pattern of forbidden) {
      assert.doesNotMatch(source, pattern, `${file} must not use ${pattern}`)
    }
  }
})

// ---------- XLSX <-> CSV ----------

test('csv parser handles quotes, embedded newlines, CRLF and BOM', async () => {
  const { parseCsv, detectDelimiter } = await import('../src/features/tools/csvTools.js')
  const text = '\uFEFFa,b,c\r\n1,"x, ""y""","multi\nline"\r\n2,,last\n'
  assert.deepEqual(parseCsv(text).rows, [
    ['a', 'b', 'c'],
    ['1', 'x, "y"', 'multi\nline'],
    ['2', '', 'last'],
  ])
  assert.equal(parseCsv('a,"open').unterminatedQuote, true)
  assert.equal(detectDelimiter('a;b;c\n1;2,5;3\n4;5;6'), ';')
  assert.equal(detectDelimiter('a\tb\n1\t2'), '\t')
  assert.equal(detectDelimiter('a,b\n1,2'), ',')
})

test('csv number detection never mangles IDs, zip codes or formatted values', async () => {
  const { csvRowsToTable, looksLikeExcelNumber } = await import('../src/features/tools/csvTools.js')
  for (const value of ['12', '-4.5', '0', '1e3', '0.25']) assert.equal(looksLikeExcelNumber(value), true, value)
  for (const value of ['007', '1,234', '12345678901234567890', '+5', '1.', '.5', 'NaN', '']) {
    assert.equal(looksLikeExcelNumber(value), false, value)
  }
  const table = csvRowsToTable([['id', 'zip', ''], ['1', '00501'], ['2', '97201', 'x', 'extra']])
  // Rows wider than the header gain generated columns instead of losing data.
  assert.deepEqual(table.columns, ['id', 'zip', 'Column 3', 'Column 4'])
  assert.deepEqual(table.rows[0], [{ type: 'number', raw: '1' }, { type: 'string', value: '00501' }, null, null])
  assert.equal(table.rows[1][3].value, 'extra')
  assert.equal(csvRowsToTable([['a'], ['b']], { hasHeader: false }).rows.length, 2)
})

test('csv -> xlsx -> csv round-trips values through the workbook reader', async () => {
  const { parseCsv, csvRowsToTable } = await import('../src/features/tools/csvTools.js')
  const { readXlsx, sheetToTable } = await import('../src/features/tools/xlsxReader.js')
  const csv = 'id,name,zip,amount\n1,"Torvalds, Linus",00501,-42.5\n12345678901234567890,=cmd|x,02134,0.1'
  const table = csvRowsToTable(parseCsv(csv).rows)
  const { bytes } = await tableToXlsx(table, { sheetName: 'Round trip' })
  const [sheet] = await readXlsx(bytes)
  assert.equal(sheet.name, 'Round trip')
  assert.equal(
    tableToCsv(sheetToTable(sheet), { includeHeader: false, lineEnding: '\n' }),
    `id,name,zip,amount\n1,"Torvalds, Linus",00501,-42.5\n12345678901234567890,'=cmd|x,02134,0.1`,
  )
})

function workbookFiles(sheetXml, { sharedStrings = '', styles = '', date1904 = false } = {}) {
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
  const encoder = new TextEncoder()
  return [
    ['xl/workbook.xml', `<?xml version="1.0"?><workbook ${ns}><workbookPr date1904="${date1904 ? 1 : 0}"/><sheets><sheet name="Data &amp; more" sheetId="1" r:id="rId1"/><sheet name="Chart" sheetId="2" r:id="rId9"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId9" Target="/xl/chartsheets/sheet1.xml"/></Relationships>'],
    ['xl/worksheets/sheet1.xml', `<worksheet ${ns}><sheetData>${sheetXml}</sheetData></worksheet>`],
    ['xl/chartsheets/sheet1.xml', '<chartsheet/>'],
    ...(sharedStrings ? [['xl/sharedStrings.xml', `<sst ${ns}>${sharedStrings}</sst>`]] : []),
    ...(styles ? [['xl/styles.xml', `<styleSheet ${ns}>${styles}</styleSheet>`]] : []),
  ].map(([name, text]) => ({ name, data: encoder.encode(text) }))
}

test('xlsx reader: shared/rich strings, dates, booleans, errors, gaps', async () => {
  const { readXlsx, sheetToTable, excelSerialToIso } = await import('../src/features/tools/xlsxReader.js')
  const styles = '<numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd hh:mm"/></numFmts><cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="20"/></cellXfs>'
  const sharedStrings = '<si><t>plain &amp; &lt;escaped&gt;</t></si><si><r><t>rich </t></r><r><t>text</t></r><rPh><t>PHONETIC</t></rPh></si>'
  const sheet = [
    '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>',
    '<row r="3"><c r="A3" s="1"><v>46082</v></c><c r="B3" s="2"><v>46082.5</v></c><c r="C3" s="3"><v>0.75</v></c></row>',
    '<row r="4"><c r="A4" t="b"><v>1</v></c><c r="B4" t="e"><v>#DIV/0!</v></c><c r="C4" t="inlineStr"><is><t>inline</t></is></c><c r="D4" t="str"><f>A1</f><v>formula result</v></c><c r="E4"><v>0.30000000000000004</v></c></row>',
  ].join('')
  const sheets = await readXlsx(await createZip(workbookFiles(sheet, { sharedStrings, styles })))

  assert.deepEqual(sheets.map((entry) => entry.name), ['Data & more'], 'chart sheets are skipped')
  assert.equal(
    tableToCsv(sheetToTable(sheets[0], { skipBlankRows: false }), { includeHeader: false, lineEnding: '\n' }),
    [
      'plain & <escaped>,,rich text,,',
      ',,,,',
      '2026-03-01,2026-03-01 12:00:00,18:00:00,,',
      'TRUE,#DIV/0!,inline,formula result,0.3',
    ].join('\n'),
  )
  assert.equal(sheetToTable(sheets[0]).rows.length, 3, 'blank rows skipped by default')
  assert.equal(excelSerialToIso(60, 'date'), '1900-02-29')
  assert.equal(excelSerialToIso(61, 'date'), '1900-03-01')
  assert.equal(excelSerialToIso(0, 'date', true), '1904-01-01')

  const raw = await readXlsx(await createZip(workbookFiles('<row r="1"><c r="A1" s="1"><v>46082</v></c></row>', { styles })), { datesAsIso: false })
  assert.equal(raw[0].rows[0][0].text, '46082')
})

test('xlsx reader rejects DOCTYPEs, legacy .xls and non-zip input', async () => {
  const { readXlsx, SpreadsheetReadError } = await import('../src/features/tools/xlsxReader.js')
  const doctype = workbookFiles('<row r="1"><c r="A1"><v>1</v></c></row>')
  doctype[2].data = new TextEncoder().encode('<!DOCTYPE x [<!ENTITY a "aaaa">]><worksheet><sheetData/></worksheet>')
  const doctypeZip = await createZipSync(doctype)
  await assert.rejects(() => readXlsx(doctypeZip), (error) => error instanceof SpreadsheetReadError && /DOCTYPE/.test(error.message))
  await assert.rejects(() => readXlsx(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0])), /legacy \.xls/)
  await assert.rejects(() => readXlsx(new TextEncoder().encode('id,name\n1,a')), /not an \.xlsx/)

  function createZipSync(files) {
    return createZip(files, { compress: false })
  }
})

// ---------- JWT decoder ----------

test('jwt decoder: prefixes, colored parts, big numbers, warnings and errors', async () => {
  const { decodeJwt, extractToken, JwtError } = await import('../src/features/tools/jwtTools.js')
  const b64u = (text) => Buffer.from(text).toString('base64url')
  const token = `${b64u('{"alg":"HS256","typ":"JWT"}')}.${b64u('{"sub":"1","id":12345678901234567890,"exp":1}')}.c2ln`

  assert.equal(extractToken(`Authorization: Bearer ${token.slice(0, 10)}\n${token.slice(10)}`), token)
  assert.equal(extractToken(`"${token}"`), token)

  const decoded = decodeJwt(`Bearer ${token}`)
  assert.equal(decoded.kind, 'jws')
  assert.equal(decoded.parts.length, 3)
  assert.equal(decoded.header.value.alg, 'HS256')
  assert.match(decoded.payload.pretty, /"id": 12345678901234567890/)
  assert.deepEqual(decoded.warnings, [])

  const unsigned = decodeJwt(`${b64u('{"alg":"none"}')}.${b64u('{"a":1}')}.`)
  assert.match(unsigned.warnings.join(' '), /Unsecured token/)

  const textPayload = decodeJwt(`${b64u('{"alg":"HS256"}')}.${b64u('hello')}.c2ln`)
  assert.equal(textPayload.payload.isJson, false)
  assert.equal(textPayload.payload.pretty, 'hello')

  const jwe = decodeJwt(`${b64u('{"alg":"RSA-OAEP","enc":"A256GCM"}')}.a.b.c.d`)
  assert.equal(jwe.kind, 'jwe')
  assert.match(jwe.warnings[0], /encrypted/)

  assert.throws(() => decodeJwt('not-a-token'), JwtError)
  assert.throws(() => decodeJwt('a.b'), /three dot-separated parts/)
  assert.throws(() => decodeJwt(`${b64u('[1]')}.${b64u('{}')}.x`), /must be a JSON object/)
  assert.throws(() => decodeJwt(`${b64u('{"alg"')}.${b64u('{}')}.x`), /header is not valid JSON/)
  assert.throws(() => decodeJwt(`${b64u('{"alg":"HS256"}')}.ab$c.x`), /"\$", which is not valid base64url/)
})

test('jwt claims: expiry status, relative times and millisecond detection', async () => {
  const { getTokenTimeStatus, describeTimestamp, formatRelative } = await import('../src/features/tools/jwtTools.js')
  const now = 1_800_000_000

  assert.equal(getTokenTimeStatus({ exp: now + 3600, iat: now - 60 }, now).state, 'valid')
  assert.equal(getTokenTimeStatus({ exp: now + 3600, iat: now - 60 }, now).lifetime, 3660)
  assert.equal(getTokenTimeStatus({ exp: now }, now).state, 'expired')
  assert.equal(getTokenTimeStatus({ exp: now + 10, nbf: now + 5 }, now).state, 'not-yet-valid')
  assert.equal(getTokenTimeStatus({ sub: 'x' }, now).state, 'no-expiry')
  assert.equal(getTokenTimeStatus({ exp: '123' }, now).state, 'unknown')

  assert.equal(formatRelative(3 * 3600 + 5 * 60), 'in 3h 5m')
  assert.equal(formatRelative(-2 * 86_400), '2d 0h ago')
  assert.equal(describeTimestamp(0, now).iso, '1970-01-01T00:00:00Z')
  assert.match(describeTimestamp(now * 1000, now).note, /milliseconds/)
  assert.equal(describeTimestamp('soon', now).valid, false)
})

test('jwt verification: HMAC, RSA, RSA-PSS, ECDSA, EdDSA, certificates and JWKS', async () => {
  const crypto = await import('node:crypto')
  const { decodeJwt, verifyJwt, parsePublicKeyInput, looksLikePublicKey } = await import('../src/features/tools/jwtTools.js')
  const b64u = (bytes) => Buffer.from(bytes).toString('base64url')

  function sign(alg, key, kid = 'k1') {
    const input = `${b64u(JSON.stringify({ alg, typ: 'JWT', kid }))}.${b64u('{"sub":"42"}')}`
    const hash = `sha${alg.slice(2)}`
    let signature
    if (alg.startsWith('HS')) signature = crypto.createHmac(hash, key).update(input).digest()
    else if (alg.startsWith('RS')) signature = crypto.sign(hash, Buffer.from(input), key)
    else if (alg.startsWith('PS')) signature = crypto.sign(hash, Buffer.from(input), { key, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: Number(alg.slice(2)) / 8 })
    else if (alg.startsWith('ES')) signature = crypto.sign(hash, Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' })
    else signature = crypto.sign(null, Buffer.from(input), key)
    return `${input}.${b64u(signature)}`
  }
  const verify = (token, key, options) => verifyJwt(decodeJwt(token), { key, ...options })

  // HMAC, including a base64-encoded secret.
  assert.equal((await verify(sign('HS256', 'secret'), 'secret')).status, 'valid')
  assert.equal((await verify(sign('HS512', 'secret'), 'Secret')).status, 'invalid')
  assert.equal((await verify(sign('HS384', Buffer.from([1, 2, 255])), 'AQL/', { secretEncoding: 'base64' })).status, 'valid')

  const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const spki = rsa.publicKey.export({ type: 'spki', format: 'pem' })
  const pkcs1 = rsa.publicKey.export({ type: 'pkcs1', format: 'pem' })
  const jwks = JSON.stringify({ keys: [{ kty: 'oct', kid: 'other', k: 'AA' }, { ...rsa.publicKey.export({ format: 'jwk' }), kid: 'k1', use: 'sig' }] })
  for (const alg of ['RS256', 'RS384', 'PS256', 'PS512']) {
    const token = sign(alg, rsa.privateKey)
    for (const key of [spki, pkcs1, jwks]) assert.equal((await verify(token, key)).status, 'valid', `${alg} with ${key.slice(0, 20)}`)
  }
  const tampered = sign('RS256', rsa.privateKey).replace('.eyJzdWIiOiI0MiJ9.', `.${b64u('{"sub":"43"}')}.`)
  assert.equal((await verify(tampered, spki)).status, 'invalid')
  assert.match((await verify(sign('RS256', rsa.privateKey, 'missing'), jwks)).message, /No key in this JWKS/)
  assert.match((await verify(sign('RS256', rsa.privateKey), rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }))).message, /private key/)

  for (const [alg, namedCurve] of [['ES256', 'P-256'], ['ES384', 'P-384'], ['ES512', 'P-521']]) {
    const pair = crypto.generateKeyPairSync('ec', { namedCurve })
    assert.equal((await verify(sign(alg, pair.privateKey), pair.publicKey.export({ type: 'spki', format: 'pem' }))).status, 'valid', alg)
  }

  const ed = crypto.generateKeyPairSync('ed25519')
  assert.equal((await verify(sign('EdDSA', ed.privateKey), ed.publicKey.export({ type: 'spki', format: 'pem' }))).status, 'valid')

  // X.509 certificate: the SPKI is extracted with the built-in DER reader.
  // Only the certificate is committed (no private key), so compare the
  // extracted key with Node's own parsing of the same certificate.
  const certificatePem = fs.readFileSync(path.join(projectRoot, 'tests/fixtures/jwt-test-cert.pem'), 'utf8')
  const certificate = new crypto.X509Certificate(certificatePem)
  const parsed = parsePublicKeyInput(certificatePem)
  assert.equal(parsed.format, 'spki')
  assert.deepEqual(Buffer.from(parsed.data), certificate.publicKey.export({ type: 'spki', format: 'der' }))

  assert.equal((await verify(`${b64u('{"alg":"none"}')}.${b64u('{}')}.`, 'x')).status, 'invalid')
  assert.equal(looksLikePublicKey(spki), true)
  assert.equal(looksLikePublicKey('secret'), false)
})

test('jwt sample token in the UI verifies with its documented secret', async () => {
  const { decodeJwt, verifyJwt } = await import('../src/features/tools/jwtTools.js')
  const source = fs.readFileSync(path.join(projectRoot, 'src/features/tools/JwtDecoderTool.jsx'), 'utf8')
  const token = source.match(/const SAMPLE_TOKEN =\s*'([^']+)'/)[1]
  const secret = source.match(/const SAMPLE_SECRET = '([^']+)'/)[1]
  const decoded = decodeJwt(token)
  assert.equal(decoded.header.value.alg, 'HS256')
  assert.equal((await verifyJwt(decoded, { key: secret })).status, 'valid')
})

// ---------- Password generator ----------

test('password generator: unbiased sampling and exact entropy', async () => {
  const { randomIndex, countPasswords, log2BigInt, buildCharacterGroups } = await import('../src/features/tools/passwordTools.js')

  // Values at or above the largest multiple of max are rejected, not folded.
  const queue = [2 ** 32 - 1, 2 ** 32 - 2, 7]
  const fake = (array) => {
    array[0] = queue.shift()
    return array
  }
  assert.equal(randomIndex(10, fake), 7)
  assert.equal(queue.length, 0)
  assert.equal(randomIndex(1), 0)

  // Every index is reachable and roughly uniform with the real CSPRNG.
  const counts = new Array(7).fill(0)
  for (let index = 0; index < 70_000; index += 1) counts[randomIndex(7)] += 1
  for (const value of counts) assert.ok(value > 9_000 && value < 11_000, `count ${value}`)

  // Inclusion-exclusion matches brute force for a small alphabet.
  const groups = [{ chars: 'ab' }, { chars: '0' }]
  let brute = 0
  for (const a of 'ab0') for (const b of 'ab0') for (const c of 'ab0') {
    const text = a + b + c
    if (/[ab]/.test(text) && text.includes('0')) brute += 1
  }
  assert.equal(countPasswords(groups, 3, true), BigInt(brute))
  assert.equal(countPasswords(groups, 3, false), 27n)
  assert.equal(countPasswords([{ chars: 'a' }, { chars: 'b' }, { chars: 'c' }], 2, true), 0n)

  assert.equal(log2BigInt(1024n), 10)
  assert.ok(Math.abs(log2BigInt(94n ** 20n) - 20 * Math.log2(94)) < 1e-9)

  // Custom symbols that repeat letters, and exclusions, are not double-counted.
  const resolved = buildCharacterGroups({ lower: true, symbols: true, symbolChars: 'a!!?', exclude: '?', excludeAmbiguous: true })
  assert.equal(resolved.pool, 'abcdefghijkmnpqrstuvwxyz!')
})

test('password generator: options, required types and validation', async () => {
  const { generatePassword, getPasswordStats, PasswordOptionsError, DEFAULT_PASSWORD_OPTIONS } = await import('../src/features/tools/passwordTools.js')

  for (let round = 0; round < 200; round += 1) {
    const password = generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, length: 8 })
    assert.equal(password.length, 8)
    assert.match(password, /[A-Z]/)
    assert.match(password, /[a-z]/)
    assert.match(password, /\d/)
    assert.match(password, /[^A-Za-z0-9]/)
  }

  const digitsOnly = generatePassword({ length: 64, digits: true, excludeAmbiguous: true, requireEach: true })
  assert.match(digitsOnly, /^[2-9]{64}$/)

  const custom = generatePassword({ length: 40, symbols: true, symbolChars: '#_ #', requireEach: false })
  assert.match(custom, /^[#_]{40}$/)

  const stats = getPasswordStats({ ...DEFAULT_PASSWORD_OPTIONS, length: 20, requireEach: false })
  assert.equal(stats.poolSize, 26 + 26 + 10 + 27)
  assert.ok(Math.abs(stats.bits - 20 * Math.log2(89)) < 1e-9)
  assert.ok(getPasswordStats({ ...DEFAULT_PASSWORD_OPTIONS, length: 20 }).bits < stats.bits)

  assert.throws(() => generatePassword({ ...DEFAULT_PASSWORD_OPTIONS, length: 3 }), PasswordOptionsError)
  assert.throws(() => generatePassword({ length: 12 }), /at least one character type/)
  assert.throws(() => generatePassword({ length: 12, digits: true, exclude: '0123456789' }), /at least one character type/)
  assert.equal(generatePassword({ length: 4, upper: true, lower: true, digits: true, symbols: true, symbolChars: '!', requireEach: true }).length, 4)
})

test('passphrase generator: word list, separators, numbers and entropy', async () => {
  const { EFF_LARGE_WORDLIST } = await import('../src/features/tools/effWordlist.js')
  const { generatePassphrase, getPassphraseStats, describeStrength, formatCrackTime } = await import('../src/features/tools/passwordTools.js')

  assert.equal(EFF_LARGE_WORDLIST.length, 7776)
  assert.equal(new Set(EFF_LARGE_WORDLIST).size, 7776)
  assert.equal(EFF_LARGE_WORDLIST[0], 'abacus')

  const words = new Set(EFF_LARGE_WORDLIST)
  const plain = generatePassphrase({ wordCount: 5, separator: ' ', capitalize: false, includeNumber: false }, EFF_LARGE_WORDLIST)
  const parts = plain.split(' ')
  assert.equal(parts.length, 5)
  for (const part of parts) assert.ok(words.has(part), part)

  const fancy = generatePassphrase({ wordCount: 4, separator: '.', capitalize: true, includeNumber: true }, EFF_LARGE_WORDLIST)
  assert.equal(fancy.split('.').length, 4)
  assert.equal((fancy.match(/\d/g) ?? []).length, 1)
  for (const part of fancy.split('.')) assert.match(part, /^[A-Z]/)

  const digitSeparated = generatePassphrase({ wordCount: 3, separator: 'digit', capitalize: false, includeNumber: false }, EFF_LARGE_WORDLIST)
  assert.match(digitSeparated, /^[a-z-]+\d[a-z-]+\d[a-z-]+$/)

  const stats = getPassphraseStats({ wordCount: 6, separator: '-', includeNumber: false }, EFF_LARGE_WORDLIST)
  assert.ok(Math.abs(stats.bits - 6 * Math.log2(7776)) < 1e-9)
  assert.throws(() => generatePassphrase({ wordCount: 2 }, EFF_LARGE_WORDLIST), /3 to 20 words/)

  assert.equal(describeStrength(20).label, 'Very weak')
  assert.equal(describeStrength(77.5).label, 'Strong')
  assert.equal(describeStrength(128).label, 'Very strong')
  assert.equal(formatCrackTime(0.2), 'instantly')
  assert.equal(formatCrackTime(7200), '2 hours')
  assert.equal(formatCrackTime(31_557_600 * 5e9), '5 billion years')
  assert.equal(formatCrackTime(Infinity), 'longer than the age of the universe')
})
