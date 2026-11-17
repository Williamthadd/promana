import { useDeferredValue, useMemo, useRef } from 'react'
import {
  ArrowUpToLine,
  Braces,
  Copy,
  Download,
  Eraser,
  FlaskConical,
  PackageOpen,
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
  WarningList,
} from './ToolPrimitives'
import { getJsonStats, minifyJson, parseJsonInput, printJson } from './jsonTools'
import { formatBytes, useToolActions, utf8Length } from './toolHelpers'
import { useToolMemory } from './toolsMemory'

const SAMPLE_JSON = `{"id":9007199254740993,"name":"ProMana","active":true,"tags":["dev","tools"],"owner":{"email":"dev@example.com","roles":["admin","editor"]},"metrics":{"projects":12,"ratio":0.75,"lastRun":null}}`

const OUTPUT_OPTIONS = [
  { value: 'pretty', label: 'Pretty' },
  { value: 'minify', label: 'Minified' },
  { value: 'escaped', label: 'Escaped string' },
]

const INDENT_OPTIONS = [
  { value: '2', label: '2 spaces' },
  { value: '4', label: '4 spaces' },
  { value: 'tab', label: 'Tabs' },
]

export default function JsonFormatterTool({ addToast }) {
  const [input, setInput] = useToolMemory('json-format:input', '')
  const [outputMode, setOutputMode] = useToolMemory('json-format:mode', 'pretty')
  const [indent, setIndent] = useToolMemory('json-format:indent', '2')
  const [sortKeys, setSortKeys] = useToolMemory('json-format:sort', false)
  const [lenient, setLenient] = useToolMemory('json-format:lenient', false)
  const inputRef = useRef(null)
  const deferredInput = useDeferredValue(input)
  const isStale = deferredInput !== input
  const { copyText, downloadText } = useToolActions(addToast)

  const parsed = useMemo(() => parseJsonInput(deferredInput, lenient), [deferredInput, lenient])
  const stats = useMemo(() => (parsed.status === 'ok' ? getJsonStats(parsed.ast) : null), [parsed])

  const output = useMemo(() => {
    if (parsed.status !== 'ok') return ''
    if (outputMode === 'minify') return minifyJson(parsed.ast, { sortKeys })
    if (outputMode === 'escaped') return JSON.stringify(minifyJson(parsed.ast, { sortKeys }))
    return printJson(parsed.ast, { indent: indent === 'tab' ? 'tab' : Number(indent), sortKeys })
  }, [parsed, outputMode, indent, sortKeys])

  const embeddedJson =
    parsed.status === 'ok' &&
    parsed.ast.type === 'string' &&
    /^\s*[[{]/.test(parsed.ast.value)

  function jumpToError() {
    const textarea = inputRef.current
    const position = parsed.error?.position

    if (!textarea || typeof position !== 'number') return

    textarea.focus()
    textarea.setSelectionRange(position, Math.min(position + 1, textarea.value.length))
    const lineHeight = Number.parseFloat(window.getComputedStyle(textarea).lineHeight) || 20
    textarea.scrollTop = Math.max(0, (parsed.error.line - 4) * lineHeight)
  }

  const inputBytes = utf8Length(input)
  const outputBytes = utf8Length(output)

  return (
    <ToolCard>
      <ToolHeader
        icon={Braces}
        title="JSON Formatter"
        description="Validate, beautify, minify, or sort keys. Large integer IDs keep their exact digits."
      >
        <ToolButton icon={FlaskConical} variant="ghost" onClick={() => setInput(SAMPLE_JSON)}>
          Sample
        </ToolButton>
      </ToolHeader>

      <div className="mt-4 flex flex-wrap items-end gap-3">
        <OptionSelect label="Output" value={outputMode} onChange={setOutputMode} options={OUTPUT_OPTIONS} className="w-40" />
        {outputMode === 'pretty' ? (
          <OptionSelect label="Indent" value={indent} onChange={setIndent} options={INDENT_OPTIONS} className="w-32" />
        ) : null}
        <OptionToggle label="Sort keys A→Z" checked={sortKeys} onChange={setSortKeys} />
        <OptionToggle
          label="Lenient (comments, trailing commas)"
          checked={lenient}
          onChange={setLenient}
          title="Accept // and /* */ comments and trailing commas, then output strict JSON."
        />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <CodeArea
          ref={inputRef}
          label="Input"
          meta={input ? formatBytes(inputBytes) : null}
          value={input}
          onChange={setInput}
          tone={parsed.status === 'error' ? 'error' : 'default'}
          placeholder='Paste JSON here, e.g. {"name": "ProMana", "tools": 5}'
          actions={
            <>
              <FileOpenButton
                accept=".json,.jsonc,.txt,application/json,text/plain"
                onLoad={(text) => setInput(text)}
                onError={(message) => addToast?.(message, 'error')}
              />
              <ToolButton icon={Eraser} variant="ghost" onClick={() => setInput('')} disabled={!input}>
                Clear
              </ToolButton>
            </>
          }
        />

        <div className={isStale ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
          <CodeArea
            label="Output"
            meta={output ? `${formatBytes(outputBytes)}${inputBytes ? ` (${Math.round((outputBytes / inputBytes) * 100)}% of input)` : ''}` : null}
            value={output}
            readOnly
            placeholder="Formatted JSON appears here."
            actions={
              <>
                <ToolButton
                  icon={ArrowUpToLine}
                  variant="ghost"
                  disabled={!output}
                  onClick={() => setInput(output)}
                  title="Replace the input with this output"
                >
                  Use as input
                </ToolButton>
                <ToolButton icon={Copy} disabled={!output} onClick={() => void copyText(output, 'JSON copied.')}>
                  Copy
                </ToolButton>
                <ToolButton
                  icon={Download}
                  disabled={!output}
                  onClick={() =>
                    outputMode === 'escaped'
                      ? downloadText(output, 'escaped-json.txt')
                      : downloadText(output, outputMode === 'minify' ? 'minified.json' : 'formatted.json', 'application/json;charset=utf-8')
                  }
                >
                  Download
                </ToolButton>
              </>
            }
          />
        </div>
      </div>

      <div className="mt-4 grid gap-3">
        {parsed.status === 'error' ? (
          <ErrorBox
            title="Invalid JSON"
            message={parsed.error.reason ?? parsed.error.message}
            excerpt={parsed.excerpt}
            action={
              typeof parsed.error.position === 'number' ? (
                <ToolButton variant="secondary" onClick={jumpToError}>
                  Jump to error
                </ToolButton>
              ) : null
            }
          />
        ) : null}

        {embeddedJson ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-blue-200 bg-blue-50 p-3 text-sm font-medium text-blue-800 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-200">
            This is a JSON string that contains JSON (for example a logged or escaped payload).
            <ToolButton icon={PackageOpen} onClick={() => setInput(parsed.ast.value)}>
              Unwrap string
            </ToolButton>
          </div>
        ) : null}

        {parsed.status === 'ok' ? <WarningList warnings={parsed.warnings} /> : null}

        {stats ? (
          <StatusLine status="ok">
            Valid JSON · root {stats.rootType} · {stats.keys.toLocaleString()} key
            {stats.keys === 1 ? '' : 's'} · {stats.values.toLocaleString()} value
            {stats.values === 1 ? '' : 's'} · depth {stats.maxDepth}
          </StatusLine>
        ) : parsed.status === 'empty' ? (
          <StatusLine>Paste JSON, open a .json file, or load the sample to get started.</StatusLine>
        ) : null}
      </div>
    </ToolCard>
  )
}
