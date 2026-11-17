import { useDeferredValue, useMemo } from 'react'
import {
  ArrowUpToLine,
  Copy,
  Download,
  Eraser,
  FlaskConical,
  RotateCcw,
  WrapText,
} from 'lucide-react'
import {
  CodeArea,
  FileOpenButton,
  OptionInput,
  OptionSelect,
  OptionToggle,
  ToolButton,
  ToolCard,
  ToolHeader,
} from './ToolPrimitives'
import {
  DEFAULT_TEXT_OPTIONS,
  TEXT_CASE_OPTIONS,
  TEXT_JOIN_OPTIONS,
  TEXT_PRESETS,
  TEXT_QUOTE_OPTIONS,
  TEXT_SORT_OPTIONS,
  formatText,
  getTextStats,
} from './textTools'
import { formatBytes, useToolActions } from './toolHelpers'
import { useToolMemory } from './toolsMemory'

const SAMPLE_TEXT = `  user_42
user_7
   user_42

user_10      (duplicate above)
User_3
`

const TAB_OPTIONS = [
  { value: 'keep', label: 'Keep tabs' },
  { value: '2', label: 'Tabs → 2 spaces' },
  { value: '4', label: 'Tabs → 4 spaces' },
  { value: 'spaces-to-tabs', label: '4 spaces → tab (indent)' },
]

const LINE_ENDING_OPTIONS = [
  { value: 'lf', label: 'LF (macOS / Linux)' },
  { value: 'crlf', label: 'CRLF (Windows)' },
]

const TOGGLES = [
  { key: 'trimLines', label: 'Trim lines' },
  { key: 'collapseSpaces', label: 'Collapse spaces' },
  { key: 'removeEmptyLines', label: 'Remove empty lines' },
  { key: 'collapseEmptyLines', label: 'Collapse blank lines' },
  { key: 'removeDuplicates', label: 'Remove duplicates' },
]

function describeStats(stats) {
  return `${stats.lines.toLocaleString()} line${stats.lines === 1 ? '' : 's'} · ${stats.words.toLocaleString()} word${stats.words === 1 ? '' : 's'} · ${stats.characters.toLocaleString()} chars · ${formatBytes(stats.bytes)}`
}

export default function TextFormatterTool({ addToast }) {
  const [input, setInput] = useToolMemory('text:input', '')
  const [options, setOptions] = useToolMemory('text:options', DEFAULT_TEXT_OPTIONS)
  const deferredInput = useDeferredValue(input)
  const { copyText, downloadText } = useToolActions(addToast)

  const output = useMemo(() => formatText(deferredInput, options), [deferredInput, options])
  const inputStats = useMemo(() => getTextStats(input), [input])
  const outputStats = useMemo(() => getTextStats(output), [output])

  function updateOption(key, value) {
    setOptions((current) => ({ ...current, [key]: value }))
  }

  return (
    <ToolCard>
      <ToolHeader
        icon={WrapText}
        title="Text Formatter"
        description="Clean up, de-duplicate, sort, change case, and quote or join lines (for example into a SQL IN list)."
      >
        <ToolButton icon={FlaskConical} variant="ghost" onClick={() => setInput(SAMPLE_TEXT)}>
          Sample
        </ToolButton>
        <ToolButton icon={RotateCcw} variant="ghost" onClick={() => setOptions(DEFAULT_TEXT_OPTIONS)}>
          Reset options
        </ToolButton>
      </ToolHeader>

      <div className="mt-4 grid gap-3 rounded-2xl border border-slate-200/80 bg-white/50 p-3 dark:border-slate-700/80 dark:bg-slate-900/40">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
            Presets
          </span>
          {TEXT_PRESETS.map((preset) => (
            <ToolButton
              key={preset.id}
              variant="secondary"
              onClick={() => setOptions({ ...DEFAULT_TEXT_OPTIONS, ...preset.options })}
            >
              {preset.label}
            </ToolButton>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          {TOGGLES.map((toggle) => (
            <OptionToggle
              key={toggle.key}
              label={toggle.label}
              checked={Boolean(options[toggle.key])}
              onChange={(value) => updateOption(toggle.key, value)}
            />
          ))}
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <OptionSelect label="Case" value={options.caseMode} onChange={(value) => updateOption('caseMode', value)} options={TEXT_CASE_OPTIONS} />
          <OptionSelect label="Sort" value={options.sort} onChange={(value) => updateOption('sort', value)} options={TEXT_SORT_OPTIONS} />
          <OptionSelect label="Quote each line" value={options.quote} onChange={(value) => updateOption('quote', value)} options={TEXT_QUOTE_OPTIONS} />
          <OptionSelect label="Join lines with" value={options.join} onChange={(value) => updateOption('join', value)} options={TEXT_JOIN_OPTIONS} />
          <OptionSelect label="Tabs" value={options.tabsToSpaces} onChange={(value) => updateOption('tabsToSpaces', value)} options={TAB_OPTIONS} />
          <OptionSelect label="Line endings" value={options.lineEnding} onChange={(value) => updateOption('lineEnding', value)} options={LINE_ENDING_OPTIONS} />
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <OptionInput label="Line prefix" value={options.linePrefix} onChange={(value) => updateOption('linePrefix', value)} placeholder="e.g. - " />
          <OptionInput label="Line suffix" value={options.lineSuffix} onChange={(value) => updateOption('lineSuffix', value)} placeholder="e.g. ;" />
          <OptionInput label="Wrap output: before" value={options.wrapBefore} onChange={(value) => updateOption('wrapBefore', value)} placeholder="e.g. (" />
          <OptionInput label="Wrap output: after" value={options.wrapAfter} onChange={(value) => updateOption('wrapAfter', value)} placeholder="e.g. )" />
        </div>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <CodeArea
          label="Input"
          meta={input ? describeStats(inputStats) : null}
          value={input}
          onChange={setInput}
          wrap
          placeholder="Paste any text, one item per line works best for sorting and quoting."
          actions={
            <>
              <FileOpenButton
                accept=".txt,.log,.csv,.md,text/plain"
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
            meta={output ? describeStats(outputStats) : null}
            value={output}
            readOnly
            wrap
            placeholder="Formatted text appears here."
            actions={
              <>
                <ToolButton icon={ArrowUpToLine} variant="ghost" disabled={!output} onClick={() => setInput(output)}>
                  Use as input
                </ToolButton>
                <ToolButton icon={Copy} disabled={!output} onClick={() => void copyText(output, 'Text copied.')}>
                  Copy
                </ToolButton>
                <ToolButton icon={Download} disabled={!output} onClick={() => downloadText(output, 'formatted.txt')}>
                  Download
                </ToolButton>
              </>
            }
          />
        </div>
      </div>
    </ToolCard>
  )
}
