import { useDeferredValue, useMemo, useState } from 'react'
import {
  Copy,
  Eraser,
  FileSpreadsheet,
  FileText,
  FlaskConical,
} from 'lucide-react'
import {
  CodeArea,
  ErrorBox,
  FileOpenButton,
  OptionInput,
  OptionSelect,
  OptionToggle,
  StatusLine,
  ToolButton,
  ToolCard,
  ToolHeader,
} from './ToolPrimitives'
import { FULL_VIEW_TABLE_MAX_HEIGHT, useToolView } from './toolView'
import { parseJsonInput } from './jsonTools'
import {
  EXCEL_MAX_COLUMNS,
  EXCEL_MAX_ROWS,
  cellToText,
  findRowSources,
  jsonToTable,
  tableToCsv,
  tableToXlsx,
} from './tabularExport'
import { useToolActions } from './toolHelpers'
import { useToolMemory } from './toolsMemory'
import { downloadBlob, toSafeFileBaseName } from '../../utils/downloadFile'

const PREVIEW_ROWS = 100
const PREVIEW_COLUMNS = 40

const SAMPLE_JSON = `{
  "page": 1,
  "data": [
    { "id": 1, "name": "Ada Lovelace", "email": "ada@example.com", "active": true,
      "address": { "city": "London", "country": "UK" }, "roles": ["admin", "editor"], "balance": 1250.5 },
    { "id": 2, "name": "Linus Torvalds", "email": "linus@example.com", "active": false,
      "address": { "city": "Portland", "country": "US" }, "roles": ["viewer"], "balance": -42 },
    { "id": 9007199254740993, "name": "Grace Hopper", "email": "grace@example.com", "active": true,
      "address": { "city": "New York", "country": "US" }, "roles": [], "note": "=HYPERLINK(\\"x\\")" }
  ]
}`

const NESTED_OPTIONS = [
  { value: 'flatten', label: 'Flatten (address.city)' },
  { value: 'json', label: 'Keep as JSON text' },
]

const ARRAY_OPTIONS = [
  { value: 'json', label: 'JSON text ["a","b"]' },
  { value: 'join', label: 'Join values (a, b)' },
  { value: 'columns', label: 'Columns (roles.0, roles.1)' },
]

const DELIMITER_OPTIONS = [
  { value: ',', label: 'Comma ,' },
  { value: ';', label: 'Semicolon ;' },
  { value: '\t', label: 'Tab (TSV)' },
  { value: '|', label: 'Pipe |' },
]

export default function JsonToTableTool({ addToast }) {
  const [input, setInput] = useToolMemory('json-table:input', '')
  const [lenient, setLenient] = useToolMemory('json-table:lenient', false)
  const [sourcePath, setSourcePath] = useToolMemory('json-table:source', '')
  const { isFullView } = useToolView()
  const [nested, setNested] = useToolMemory('json-table:nested', 'flatten')
  const [arrays, setArrays] = useToolMemory('json-table:arrays', 'join')
  const [delimiter, setDelimiter] = useToolMemory('json-table:delimiter', ',')
  const [includeHeader, setIncludeHeader] = useToolMemory('json-table:header', true)
  const [excelBom, setExcelBom] = useToolMemory('json-table:bom', true)
  const [protectFormulas, setProtectFormulas] = useToolMemory('json-table:formulas', true)
  const [fileName, setFileName] = useToolMemory('json-table:file-name', 'data')
  const [isExportingXlsx, setIsExportingXlsx] = useState(false)
  const deferredInput = useDeferredValue(input)
  const { copyText } = useToolActions(addToast)

  const parsed = useMemo(() => parseJsonInput(deferredInput, lenient), [deferredInput, lenient])
  const sources = useMemo(() => (parsed.status === 'ok' ? findRowSources(parsed.ast) : []), [parsed])
  const selectedSource = sources.find((source) => source.path === sourcePath) ?? sources[0] ?? null

  const table = useMemo(
    () => (selectedSource ? jsonToTable(selectedSource.node, { nested, arrays }) : null),
    [selectedSource, nested, arrays],
  )

  const baseName = toSafeFileBaseName(fileName, 'data')
  const tooBigForExcel =
    table &&
    (table.rows.length + (includeHeader ? 1 : 0) > EXCEL_MAX_ROWS || table.columns.length > EXCEL_MAX_COLUMNS)

  function buildCsv() {
    return tableToCsv(table, { delimiter, includeHeader, protectFormulas })
  }

  function handleDownloadCsv() {
    if (!table) return
    const isTsv = delimiter === '\t'
    const csv = buildCsv()
    const fullName = `${baseName}.${isTsv ? 'tsv' : 'csv'}`
    downloadBlob(
      new Blob([excelBom ? '\uFEFF' : '', csv], {
        type: isTsv ? 'text/tab-separated-values;charset=utf-8' : 'text/csv;charset=utf-8',
      }),
      fullName,
    )
    addToast?.(`Downloaded ${fullName}.`, 'success')
  }

  async function handleDownloadXlsx() {
    if (!table || isExportingXlsx) return
    setIsExportingXlsx(true)

    try {
      const { bytes, truncatedCells } = await tableToXlsx(table, {
        sheetName: baseName,
        includeHeader,
      })
      downloadBlob(
        new Blob([bytes], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
        `${baseName}.xlsx`,
      )
      addToast?.(
        truncatedCells
          ? `Downloaded ${baseName}.xlsx. ${truncatedCells} cell(s) were cut to Excel's 32,767-character limit.`
          : `Downloaded ${baseName}.xlsx.`,
        truncatedCells ? 'info' : 'success',
      )
    } catch (error) {
      addToast?.(error?.message || 'Unable to create the XLSX file.', 'error')
    } finally {
      setIsExportingXlsx(false)
    }
  }

  const previewColumns = table ? table.columns.slice(0, PREVIEW_COLUMNS) : []

  return (
    <ToolCard>
      <ToolHeader
        icon={FileSpreadsheet}
        title="JSON → XLSX / CSV"
        description="Turn a JSON array (or an API response such as { data: [...] }) into a spreadsheet. Nested objects become columns."
      >
        <ToolButton
          icon={FlaskConical}
          variant="ghost"
          onClick={() => {
            setInput(SAMPLE_JSON)
            setSourcePath('')
          }}
        >
          Sample
        </ToolButton>
      </ToolHeader>

      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
        <div className="grid content-start gap-3">
          <CodeArea
            label="JSON input"
            value={input}
            onChange={(value) => {
              setInput(value)
            }}
            heightClass="h-80"
            tone={parsed.status === 'error' ? 'error' : 'default'}
            placeholder='[{"id": 1, "name": "Ada"}, {"id": 2, "name": "Linus"}]'
            actions={
              <>
                <FileOpenButton
                  accept=".json,.jsonc,.txt,application/json,text/plain"
                  onLoad={(text) => {
                    setInput(text)
                    setSourcePath('')
                  }}
                  onError={(message) => addToast?.(message, 'error')}
                />
                <ToolButton icon={Eraser} variant="ghost" onClick={() => setInput('')} disabled={!input}>
                  Clear
                </ToolButton>
              </>
            }
          />
          {parsed.status === 'error' ? (
            <ErrorBox
              title="Invalid JSON"
              message={parsed.error.reason ?? parsed.error.message}
              excerpt={parsed.excerpt}
            />
          ) : null}
        </div>

        <div className="grid content-start gap-3 rounded-2xl border border-slate-200/80 bg-white/50 p-3 dark:border-slate-700/80 dark:bg-slate-900/40">
          <OptionSelect
            label="Rows come from"
            value={selectedSource?.path ?? ''}
            onChange={setSourcePath}
            options={
              sources.length
                ? sources.map((source) => ({ value: source.path, label: source.label }))
                : [{ value: '', label: 'Paste JSON to detect rows' }]
            }
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <OptionSelect label="Nested objects" value={nested} onChange={setNested} options={NESTED_OPTIONS} />
            <OptionSelect label="Arrays" value={arrays} onChange={setArrays} options={ARRAY_OPTIONS} />
            <OptionSelect label="CSV delimiter" value={delimiter} onChange={setDelimiter} options={DELIMITER_OPTIONS} />
            <OptionInput label="File name" value={fileName} onChange={setFileName} placeholder="data" />
          </div>
          <div className="flex flex-wrap gap-2">
            <OptionToggle label="Header row" checked={includeHeader} onChange={setIncludeHeader} />
            <OptionToggle
              label="Excel UTF-8 (BOM)"
              checked={excelBom}
              onChange={setExcelBom}
              title="Adds a byte-order mark so Excel opens accented and non-Latin characters correctly."
            />
            <OptionToggle
              label="Block CSV formulas"
              checked={protectFormulas}
              onChange={setProtectFormulas}
              title="Prefixes text starting with = + - @ with an apostrophe so spreadsheet apps do not execute it as a formula."
            />
            <OptionToggle label="Lenient JSON" checked={lenient} onChange={setLenient} />
          </div>

          <div className="mt-1 flex flex-wrap gap-2 border-t border-slate-200/80 pt-3 dark:border-slate-700/80">
            <ToolButton
              icon={FileSpreadsheet}
              variant="primary"
              disabled={!table || !table.rows.length || tooBigForExcel || isExportingXlsx}
              onClick={() => void handleDownloadXlsx()}
              title={tooBigForExcel ? 'Too large for Excel: use CSV instead.' : undefined}
            >
              {isExportingXlsx ? 'Building XLSX…' : 'Download XLSX'}
            </ToolButton>
            <ToolButton icon={FileText} disabled={!table || !table.rows.length} onClick={handleDownloadCsv}>
              Download {delimiter === '\t' ? 'TSV' : 'CSV'}
            </ToolButton>
            <ToolButton
              icon={Copy}
              variant="ghost"
              disabled={!table || !table.rows.length}
              onClick={() => void copyText(buildCsv(), 'CSV copied.')}
            >
              Copy CSV
            </ToolButton>
          </div>
          {table ? (
            <StatusLine status="ok">
              {table.rows.length.toLocaleString()} row{table.rows.length === 1 ? '' : 's'} ×{' '}
              {table.columns.length.toLocaleString()} column{table.columns.length === 1 ? '' : 's'}
              {tooBigForExcel ? ' · too large for Excel, use CSV' : ''}
            </StatusLine>
          ) : (
            <StatusLine>Paste a JSON array of objects, or load the sample.</StatusLine>
          )}
        </div>
      </div>

      {table && table.rows.length ? (
        <div className="mt-4 grid gap-2">
          <span className="text-xs font-bold uppercase tracking-[0.16em] text-slate-600 dark:text-slate-300">
            Preview
          </span>
          <div className={`${isFullView ? FULL_VIEW_TABLE_MAX_HEIGHT : 'max-h-96'} overflow-auto rounded-2xl border border-slate-200 dark:border-slate-700`}>
            <table className="min-w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-900">
                <tr>
                  <th className="sticky left-0 z-10 bg-slate-100 px-3 py-2 text-right font-mono text-[10px] text-slate-400 dark:bg-slate-900">
                    #
                  </th>
                  {previewColumns.map((column) => (
                    <th key={column} className="whitespace-nowrap px-3 py-2 font-bold text-slate-700 dark:text-slate-200">
                      {column}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white/80 dark:divide-slate-800 dark:bg-slate-950/60">
                {table.rows.slice(0, PREVIEW_ROWS).map((row, rowIndex) => (
                  <tr key={rowIndex}>
                    <td className="sticky left-0 bg-white px-3 py-1.5 text-right font-mono text-[10px] text-slate-400 dark:bg-slate-950">
                      {rowIndex + 1}
                    </td>
                    {previewColumns.map((column, columnIndex) => {
                      const cell = row[columnIndex]
                      return (
                        <td
                          key={column}
                          className={`max-w-[20rem] truncate px-3 py-1.5 text-slate-700 dark:text-slate-200 ${
                            cell?.type === 'number' ? 'text-right font-mono tabular-nums' : ''
                          } ${cell?.type === 'boolean' ? 'font-mono text-violet-700 dark:text-violet-300' : ''}`}
                          title={cellToText(cell)}
                        >
                          {cellToText(cell)}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {table.rows.length > PREVIEW_ROWS || table.columns.length > PREVIEW_COLUMNS ? (
            <StatusLine>
              Preview shows the first {Math.min(PREVIEW_ROWS, table.rows.length)} rows and{' '}
              {Math.min(PREVIEW_COLUMNS, table.columns.length)} columns. Downloads include everything.
            </StatusLine>
          ) : null}
        </div>
      ) : null}
    </ToolCard>
  )
}
