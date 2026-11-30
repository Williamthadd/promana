import { useDeferredValue, useMemo, useState } from 'react'
import {
  ArrowLeftRight,
  Copy,
  Eraser,
  FileSpreadsheet,
  FileText,
  FlaskConical,
  LoaderCircle,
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
import { csvRowsToTable, detectDelimiter, parseCsv } from './csvTools'
import { EXCEL_MAX_COLUMNS, EXCEL_MAX_ROWS, cellToText, tableToCsv, tableToXlsx } from './tabularExport'
import { formatBytes, useToolActions } from './toolHelpers'
import { useToolMemory } from './toolsMemory'
import { readXlsx, sheetToTable } from './xlsxReader'
import { downloadBlob, toSafeFileBaseName } from '../../utils/downloadFile'

const PREVIEW_ROWS = 100
const PREVIEW_COLUMNS = 40

const MODES = [
  { value: 'xlsx-to-csv', label: 'XLSX → CSV' },
  { value: 'csv-to-xlsx', label: 'CSV → XLSX' },
]

const DELIMITER_OPTIONS = [
  { value: ',', label: 'Comma ,' },
  { value: ';', label: 'Semicolon ;' },
  { value: '\t', label: 'Tab (TSV)' },
  { value: '|', label: 'Pipe |' },
]

const SAMPLE_CSV = `id,name,email,signup_date,zip,balance
1,Ada Lovelace,ada@example.com,2026-03-01,02134,1250.50
2,"Torvalds, Linus",linus@example.com,2026-04-12,97201,-42
3,Grace Hopper,"grace@example.com",2026-05-30,10001,0
12345678901234567890,"Quote ""test""",,2026-06-01,00501,7`

function PreviewTable({ table, headerRow }) {
  const { isFullView } = useToolView()

  if (!table?.rows.length) return null
  const columns = table.columns.slice(0, PREVIEW_COLUMNS)

  return (
    <div className="mt-4 grid gap-2">
      <span className="text-xs font-bold uppercase tracking-[0.16em] text-slate-600 dark:text-slate-300">Preview</span>
      <div className={`${isFullView ? FULL_VIEW_TABLE_MAX_HEIGHT : 'max-h-96'} overflow-auto rounded-2xl border border-slate-200 dark:border-slate-700`}>
        <table className="min-w-full border-collapse text-left text-xs">
          {headerRow ? (
            <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-900">
              <tr>
                <th className="sticky left-0 z-10 bg-slate-100 px-3 py-2 text-right font-mono text-[10px] text-slate-400 dark:bg-slate-900">#</th>
                {columns.map((column, index) => (
                  <th key={index} className="whitespace-nowrap px-3 py-2 font-bold text-slate-700 dark:text-slate-200">{column}</th>
                ))}
              </tr>
            </thead>
          ) : null}
          <tbody className="divide-y divide-slate-100 bg-white/80 dark:divide-slate-800 dark:bg-slate-950/60">
            {table.rows.slice(0, PREVIEW_ROWS).map((row, rowIndex) => (
              <tr key={rowIndex}>
                <td className="sticky left-0 bg-white px-3 py-1.5 text-right font-mono text-[10px] text-slate-400 dark:bg-slate-950">{rowIndex + 1}</td>
                {columns.map((column, columnIndex) => {
                  const cell = row[columnIndex]
                  return (
                    <td
                      key={columnIndex}
                      title={cellToText(cell)}
                      className={`max-w-[20rem] truncate px-3 py-1.5 text-slate-700 dark:text-slate-200 ${cell?.type === 'number' ? 'text-right font-mono tabular-nums' : ''}`}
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
  )
}

function XlsxToCsvPanel({ addToast }) {
  const [workbook, setWorkbook] = useToolMemory('xlsx-csv:workbook', null)
  const [sheetIndex, setSheetIndex] = useToolMemory('xlsx-csv:sheet', '0')
  const [delimiter, setDelimiter] = useToolMemory('xlsx-csv:delimiter', ',')
  const [excelBom, setExcelBom] = useToolMemory('xlsx-csv:bom', true)
  const [protectFormulas, setProtectFormulas] = useToolMemory('xlsx-csv:formulas', true)
  const [skipBlankRows, setSkipBlankRows] = useToolMemory('xlsx-csv:skip-blank', true)
  const [isReading, setIsReading] = useState(false)
  const [error, setError] = useToolMemory('xlsx-csv:error', null)
  const { copyText } = useToolActions(addToast)

  const sheet = workbook?.sheets[Number(sheetIndex)] ?? workbook?.sheets[0] ?? null
  const table = useMemo(() => (sheet ? sheetToTable(sheet, { skipBlankRows }) : null), [sheet, skipBlankRows])
  const baseName = toSafeFileBaseName(
    `${workbook?.fileName ?? 'sheet'}${workbook?.sheets.length > 1 && sheet ? `-${sheet.name}` : ''}`,
    'sheet',
  )

  async function handleOpen(bytes, file) {
    setIsReading(true)
    setError(null)
    try {
      const sheets = await readXlsx(bytes)
      setWorkbook({ fileName: file.name.replace(/\.xlsx?$/i, ''), size: file.size, sheets })
      setSheetIndex('0')
    } catch (readError) {
      setWorkbook(null)
      setError(readError?.message || 'Unable to read this workbook.')
    } finally {
      setIsReading(false)
    }
  }

  function buildCsv() {
    return tableToCsv(table, { delimiter, includeHeader: false, protectFormulas })
  }

  function handleDownload() {
    const isTsv = delimiter === '\t'
    const fullName = `${baseName}.${isTsv ? 'tsv' : 'csv'}`
    downloadBlob(
      new Blob([excelBom ? '\uFEFF' : '', buildCsv()], {
        type: isTsv ? 'text/tab-separated-values;charset=utf-8' : 'text/csv;charset=utf-8',
      }),
      fullName,
    )
    addToast?.(`Downloaded ${fullName}.`, 'success')
  }

  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-slate-300 bg-white/50 p-4 dark:border-slate-600 dark:bg-slate-900/40">
        <FileOpenButton
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          readAs="arrayBuffer"
          variant="primary"
          label={isReading ? 'Reading…' : 'Open .xlsx file'}
          onLoad={(bytes, file) => void handleOpen(bytes, file)}
          onError={(message) => setError(message)}
        />
        {isReading ? <LoaderCircle className="h-4 w-4 animate-spin text-blue-600" /> : null}
        <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
          {workbook
            ? `${workbook.fileName}.xlsx · ${formatBytes(workbook.size)} · ${workbook.sheets.length} sheet${workbook.sheets.length === 1 ? '' : 's'}`
            : 'The file is read inside this tab only. Formulas export the value Excel last calculated.'}
        </p>
        {workbook ? (
          <ToolButton icon={Eraser} variant="ghost" onClick={() => setWorkbook(null)}>
            Clear
          </ToolButton>
        ) : null}
      </div>

      {error ? <div className="mt-3"><ErrorBox title="Could not read the workbook" message={error} /></div> : null}

      {workbook ? (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <OptionSelect
              label="Sheet"
              value={String(workbook.sheets.indexOf(sheet))}
              onChange={setSheetIndex}
              options={workbook.sheets.map((entry, index) => ({ value: String(index), label: entry.name }))}
            />
            <OptionSelect label="CSV delimiter" value={delimiter} onChange={setDelimiter} options={DELIMITER_OPTIONS} />
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <OptionToggle label="Skip blank rows" checked={skipBlankRows} onChange={setSkipBlankRows} />
            <OptionToggle label="Excel UTF-8 (BOM)" checked={excelBom} onChange={setExcelBom} />
            <OptionToggle
              label="Block CSV formulas"
              checked={protectFormulas}
              onChange={setProtectFormulas}
              title="Prefixes text starting with = + - @ with an apostrophe so spreadsheet apps do not execute it."
            />
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <ToolButton icon={FileText} variant="primary" disabled={!table?.rows.length} onClick={handleDownload}>
              Download {delimiter === '\t' ? 'TSV' : 'CSV'}
            </ToolButton>
            <ToolButton icon={Copy} disabled={!table?.rows.length} onClick={() => void copyText(buildCsv(), 'CSV copied.')}>
              Copy CSV
            </ToolButton>
            {table ? (
              <StatusLine status={table.rows.length ? 'ok' : undefined}>
                {table.rows.length
                  ? `${table.rows.length.toLocaleString()} rows × ${table.columns.length.toLocaleString()} columns`
                  : 'This sheet is empty.'}
              </StatusLine>
            ) : null}
          </div>
          <PreviewTable table={table} headerRow={false} />
        </>
      ) : null}
    </>
  )
}

function CsvToXlsxPanel({ addToast }) {
  const [input, setInput] = useToolMemory('csv-xlsx:input', '')
  const [delimiterChoice, setDelimiterChoice] = useToolMemory('csv-xlsx:delimiter', 'auto')
  const [hasHeader, setHasHeader] = useToolMemory('csv-xlsx:header', true)
  const [detectNumbers, setDetectNumbers] = useToolMemory('csv-xlsx:numbers', true)
  const [fileName, setFileName] = useToolMemory('csv-xlsx:file-name', 'data')
  const [isExporting, setIsExporting] = useState(false)
  const deferredInput = useDeferredValue(input)

  const delimiter = useMemo(
    () => (delimiterChoice === 'auto' ? detectDelimiter(deferredInput) : delimiterChoice),
    [delimiterChoice, deferredInput],
  )
  const parsed = useMemo(
    () => (deferredInput.trim() ? parseCsv(deferredInput, { delimiter }) : null),
    [deferredInput, delimiter],
  )
  const table = useMemo(
    () => (parsed ? csvRowsToTable(parsed.rows, { hasHeader, detectNumbers }) : null),
    [parsed, hasHeader, detectNumbers],
  )
  const baseName = toSafeFileBaseName(fileName, 'data')
  const tooBig =
    table && (table.rows.length + (hasHeader ? 1 : 0) > EXCEL_MAX_ROWS || table.columns.length > EXCEL_MAX_COLUMNS)

  async function handleDownload() {
    if (!table || isExporting) return
    setIsExporting(true)
    try {
      const { bytes, truncatedCells } = await tableToXlsx(table, { sheetName: baseName, includeHeader: hasHeader })
      downloadBlob(
        new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
        `${baseName}.xlsx`,
      )
      addToast?.(
        truncatedCells
          ? `Downloaded ${baseName}.xlsx. ${truncatedCells} cell(s) were cut to Excel's 32,767-character limit.`
          : `Downloaded ${baseName}.xlsx.`,
        truncatedCells ? 'info' : 'success',
      )
    } catch (exportError) {
      addToast?.(exportError?.message || 'Unable to create the XLSX file.', 'error')
    } finally {
      setIsExporting(false)
    }
  }

  const detectedLabel = DELIMITER_OPTIONS.find((option) => option.value === delimiter)?.label

  return (
    <>
      <div className="mt-4 grid gap-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,3fr)]">
        <CodeArea
          label="CSV input"
          value={input}
          onChange={setInput}
          heightClass="h-72"
          placeholder={'id,name\n1,Ada\n2,Linus'}
          actions={
            <>
              <ToolButton icon={FlaskConical} variant="ghost" onClick={() => setInput(SAMPLE_CSV)}>
                Sample
              </ToolButton>
              <FileOpenButton
                accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values,text/plain"
                onLoad={(text, file) => {
                  setInput(text)
                  setFileName(file.name.replace(/\.(csv|tsv|txt)$/i, ''))
                }}
                onError={(message) => addToast?.(message, 'error')}
              />
              <ToolButton icon={Eraser} variant="ghost" onClick={() => setInput('')} disabled={!input}>
                Clear
              </ToolButton>
            </>
          }
        />

        <div className="grid content-start gap-3 rounded-2xl border border-slate-200/80 bg-white/50 p-3 dark:border-slate-700/80 dark:bg-slate-900/40">
          <OptionSelect
            label="Delimiter"
            value={delimiterChoice}
            onChange={setDelimiterChoice}
            options={[
              { value: 'auto', label: `Auto-detect${input.trim() ? ` (${detectedLabel})` : ''}` },
              ...DELIMITER_OPTIONS,
            ]}
          />
          <OptionInput label="File name" value={fileName} onChange={setFileName} placeholder="data" />
          <div className="flex flex-wrap gap-2">
            <OptionToggle label="First row is header" checked={hasHeader} onChange={setHasHeader} />
            <OptionToggle
              label="Detect numbers"
              checked={detectNumbers}
              onChange={setDetectNumbers}
              title="Plain numbers become numeric cells. Values like 00501, 12345678901234567890 or 1,234 stay text so they are not altered."
            />
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t border-slate-200/80 pt-3 dark:border-slate-700/80">
            <ToolButton
              icon={FileSpreadsheet}
              variant="primary"
              disabled={!table?.rows.length || tooBig || isExporting}
              onClick={() => void handleDownload()}
            >
              {isExporting ? 'Building XLSX…' : 'Download XLSX'}
            </ToolButton>
          </div>
          {parsed?.unterminatedQuote ? (
            <ErrorBox title="Check your quotes" message="A quoted field is never closed, so the rest of the file was read as one value." />
          ) : null}
          {table ? (
            <StatusLine status="ok">
              {table.rows.length.toLocaleString()} rows × {table.columns.length.toLocaleString()} columns
              {tooBig ? ' · too large for Excel' : ''}
            </StatusLine>
          ) : (
            <StatusLine>Paste CSV, open a .csv file, or load the sample.</StatusLine>
          )}
        </div>
      </div>
      <PreviewTable table={table} headerRow={hasHeader} />
    </>
  )
}

export default function XlsxCsvTool({ addToast }) {
  const [mode, setMode] = useToolMemory('xlsx-csv:mode', 'xlsx-to-csv')

  return (
    <ToolCard>
      <ToolHeader
        icon={ArrowLeftRight}
        title="XLSX ⇄ CSV"
        description="Convert an Excel workbook sheet to CSV, or CSV to a formatted Excel file. Files never leave this tab."
      >
        <div className="flex rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-700 dark:bg-slate-900">
          {MODES.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => setMode(option.value)}
              aria-pressed={mode === option.value}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                mode === option.value
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </ToolHeader>

      {mode === 'xlsx-to-csv' ? <XlsxToCsvPanel addToast={addToast} /> : <CsvToXlsxPanel addToast={addToast} />}
    </ToolCard>
  )
}
