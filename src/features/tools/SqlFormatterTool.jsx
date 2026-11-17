import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import {
  ArrowUpToLine,
  Copy,
  Database,
  Download,
  Eraser,
  FlaskConical,
  LoaderCircle,
} from 'lucide-react'
import {
  CodeArea,
  ErrorBox,
  FileOpenButton,
  OptionSelect,
  OptionToggle,
  StatusLine,
  ToolButton,
  ToolCard,
  ToolHeader,
} from './ToolPrimitives'
import {
  DEFAULT_SQL_OPTIONS,
  SQL_DIALECTS,
  formatSqlWith,
  getSqlErrorMessage,
  loadSqlFormatter,
  minifySql,
} from './sqlTools'
import { formatBytes, useToolActions, utf8Length } from './toolHelpers'
import { useToolMemory } from './toolsMemory'

const SAMPLE_SQL = `with recent_orders as (select o.id, o.customer_id, o.total_amount, o.created_at, row_number() over (partition by o.customer_id order by o.created_at desc) as rn from orders o where o.created_at >= now() - interval '30 days' and o.status in ('paid','shipped'))
select c.id, c.email, count(r.id) as order_count, sum(r.total_amount) as revenue, case when sum(r.total_amount) > 1000 then 'vip' else 'regular' end as segment from customers c left join recent_orders r on r.customer_id = c.id and r.rn <= 5 group by c.id, c.email having count(r.id) > 0 order by revenue desc limit 50;
update customers set last_seen_at = now() where id = 42;`

const MODE_OPTIONS = [
  { value: 'format', label: 'Format' },
  { value: 'minify', label: 'Minify (one line)' },
]

const CASE_OPTIONS = [
  { value: 'upper', label: 'UPPER' },
  { value: 'lower', label: 'lower' },
  { value: 'preserve', label: 'Preserve' },
]

const INDENT_OPTIONS = [
  { value: '2', label: '2 spaces' },
  { value: '4', label: '4 spaces' },
  { value: 'tab', label: 'Tabs' },
]

const INDENT_STYLE_OPTIONS = [
  { value: 'standard', label: 'Standard' },
  { value: 'tabularLeft', label: 'Tabular, left' },
  { value: 'tabularRight', label: 'Tabular, right' },
]

const LOGICAL_NEWLINE_OPTIONS = [
  { value: 'before', label: 'Line start' },
  { value: 'after', label: 'Line end' },
]

const LINES_BETWEEN_OPTIONS = [
  { value: '1', label: '1 blank line' },
  { value: '2', label: '2 blank lines' },
  { value: '0', label: 'No blank line' },
]

export default function SqlFormatterTool({ addToast }) {
  const [input, setInput] = useToolMemory('sql:input', '')
  const [mode, setMode] = useToolMemory('sql:mode', 'format')
  const [options, setOptions] = useToolMemory('sql:options', DEFAULT_SQL_OPTIONS)
  const [formatter, setFormatter] = useState(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const deferredInput = useDeferredValue(input)
  const { copyText, downloadText } = useToolActions(addToast)

  useEffect(() => {
    let isActive = true

    loadSqlFormatter()
      .then((module) => {
        if (isActive) setFormatter(module)
      })
      .catch(() => {
        if (isActive) setLoadFailed(true)
      })

    return () => {
      isActive = false
    }
  }, [])

  const result = useMemo(() => {
    if (!deferredInput.trim()) return { status: 'empty', output: '' }

    if (mode === 'minify') {
      return { status: 'ok', output: minifySql(deferredInput, { language: options.language }) }
    }

    if (!formatter) return { status: 'loading', output: '' }

    try {
      return { status: 'ok', output: formatSqlWith(formatter, deferredInput, options) }
    } catch (error) {
      return { status: 'error', output: '', message: getSqlErrorMessage(error) }
    }
  }, [deferredInput, mode, options, formatter])

  function updateOption(key, value) {
    setOptions((current) => ({ ...current, [key]: value }))
  }

  const output = result.output

  return (
    <ToolCard>
      <ToolHeader
        icon={Database}
        title="SQL Formatter"
        description="Beautify or minify queries for 19 SQL dialects. Strings, comments, and quoted identifiers are preserved."
      >
        <ToolButton icon={FlaskConical} variant="ghost" onClick={() => setInput(SAMPLE_SQL)}>
          Sample
        </ToolButton>
      </ToolHeader>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8">
        <OptionSelect label="Mode" value={mode} onChange={setMode} options={MODE_OPTIONS} />
        <OptionSelect label="Dialect" value={options.language} onChange={(value) => updateOption('language', value)} options={SQL_DIALECTS} />
        {mode === 'format' ? (
          <>
            <OptionSelect label="Keywords" value={options.keywordCase} onChange={(value) => updateOption('keywordCase', value)} options={CASE_OPTIONS} />
            <OptionSelect label="Functions" value={options.functionCase} onChange={(value) => updateOption('functionCase', value)} options={CASE_OPTIONS} />
            <OptionSelect label="Data types" value={options.dataTypeCase} onChange={(value) => updateOption('dataTypeCase', value)} options={CASE_OPTIONS} />
            <OptionSelect label="Indent" value={options.indent} onChange={(value) => updateOption('indent', value)} options={INDENT_OPTIONS} />
            <OptionSelect label="Layout" value={options.indentStyle} onChange={(value) => updateOption('indentStyle', value)} options={INDENT_STYLE_OPTIONS} />
            <OptionSelect label="AND / OR position" value={options.logicalOperatorNewline} onChange={(value) => updateOption('logicalOperatorNewline', value)} options={LOGICAL_NEWLINE_OPTIONS} />
          </>
        ) : null}
      </div>

      {mode === 'format' ? (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <OptionSelect
            label="Between queries"
            value={options.linesBetweenQueries}
            onChange={(value) => updateOption('linesBetweenQueries', value)}
            options={LINES_BETWEEN_OPTIONS}
            className="w-40"
          />
          <OptionToggle label="Dense operators (a=b)" checked={options.denseOperators} onChange={(value) => updateOption('denseOperators', value)} />
          <OptionToggle label="Semicolon on own line" checked={options.newlineBeforeSemicolon} onChange={(value) => updateOption('newlineBeforeSemicolon', value)} />
        </div>
      ) : null}

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <CodeArea
          label="Input"
          meta={input ? formatBytes(utf8Length(input)) : null}
          value={input}
          onChange={setInput}
          tone={result.status === 'error' ? 'error' : 'default'}
          placeholder="Paste one or more SQL statements"
          actions={
            <>
              <FileOpenButton
                accept=".sql,.txt,text/plain,application/sql"
                onLoad={(text) => setInput(text)}
                onError={(message) => addToast?.(message, 'error')}
              />
              <ToolButton icon={Eraser} variant="ghost" onClick={() => setInput('')} disabled={!input}>
                Clear
              </ToolButton>
            </>
          }
        />
        <div className={deferredInput !== input ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
          <CodeArea
            label="Output"
            meta={output ? formatBytes(utf8Length(output)) : null}
            value={output}
            readOnly
            wrap={mode === 'minify'}
            placeholder={result.status === 'loading' ? 'Loading the SQL formatter…' : 'Formatted SQL appears here.'}
            actions={
              <>
                <ToolButton icon={ArrowUpToLine} variant="ghost" disabled={!output} onClick={() => setInput(output)}>
                  Use as input
                </ToolButton>
                <ToolButton icon={Copy} disabled={!output} onClick={() => void copyText(output, 'SQL copied.')}>
                  Copy
                </ToolButton>
                <ToolButton icon={Download} disabled={!output} onClick={() => downloadText(output, 'query.sql', 'application/sql;charset=utf-8')}>
                  Download
                </ToolButton>
              </>
            }
          />
        </div>
      </div>

      <div className="mt-4 grid gap-3">
        {loadFailed && mode === 'format' ? (
          <ErrorBox
            title="Formatter unavailable"
            message="The SQL formatter could not be loaded. Check your connection and reload; Minify still works."
          />
        ) : null}
        {result.status === 'error' ? (
          <ErrorBox title="Could not parse this SQL" message={result.message} />
        ) : null}
        {result.status === 'loading' && !loadFailed ? (
          <p className="inline-flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
            <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
            Loading the SQL formatter…
          </p>
        ) : null}
        {result.status === 'empty' ? (
          <StatusLine>Paste SQL, open a .sql file, or load the sample. Pick the dialect that matches your database.</StatusLine>
        ) : null}
      </div>
    </ToolCard>
  )
}
