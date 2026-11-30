import { useDeferredValue, useMemo, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  CircleCheck,
  Eraser,
  FlaskConical,
  GitCompareArrows,
  Sparkles,
} from 'lucide-react'
import {
  CodeArea,
  ErrorBox,
  FileOpenButton,
  OptionToggle,
  StatusLine,
  ToolButton,
  ToolCard,
  ToolHeader,
} from './ToolPrimitives'
import { FULL_VIEW_PANE_HEIGHT, FULL_VIEW_TABLE_MAX_HEIGHT, useToolView } from './toolView'
import {
  diffJson,
  isPathWithin,
  parseJsonInput,
  previewJsonNode,
  printJson,
  printJsonLines,
} from './jsonTools'
import { useToolMemory } from './toolsMemory'

const MAX_VIEW_LINES = 4000
const MAX_LISTED_DIFFERENCES = 300

const SAMPLE_LEFT = `{
  "id": 42,
  "name": "ProMana",
  "plan": "free",
  "limits": { "projects": 10, "notes": 50 },
  "tags": ["dev", "tools"],
  "owner": { "email": "dev@example.com", "verified": false }
}`

const SAMPLE_RIGHT = `{
  "name": "ProMana",
  "id": 42.0,
  "plan": "pro",
  "limits": { "projects": 100, "notes": 50, "tasks": 25 },
  "tags": ["dev", "tools", "beta"],
  "owner": { "email": "dev@example.com" }
}`

const KIND_STYLES = {
  added: {
    label: 'Added',
    badge: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-200',
    line: 'bg-emerald-100/80 dark:bg-emerald-500/15',
  },
  removed: {
    label: 'Removed',
    badge: 'bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-200',
    line: 'bg-red-100/80 dark:bg-red-500/15',
  },
  changed: {
    label: 'Changed',
    badge: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200',
    line: 'bg-amber-100/80 dark:bg-amber-500/15',
  },
}

const FILTERS = ['all', 'added', 'removed', 'changed']

const PARENT_SEGMENT = /(\.[A-Za-z_$][\w$]*|\[(?:\d+|"(?:[^"\\]|\\.)*")\])$/

function parentPath(path) {
  return path.replace(PARENT_SEGMENT, '') || '$'
}

/** Pretty-prints one side and tags each line with the difference it belongs to. */
function buildSideView(ast, differences, side) {
  const lines = printJsonLines(ast, { indent: 2, sortKeys: true })

  if (lines.length > MAX_VIEW_LINES) {
    return { tooLarge: true, lineCount: lines.length }
  }

  const kindByPath = new Map()
  for (const difference of differences) {
    const relevant =
      difference.kind === 'changed' ||
      (side === 'left' ? difference.kind === 'removed' : difference.kind === 'added')
    if (relevant) kindByPath.set(difference.path, difference.kind)
  }

  const firstLineByPath = new Map()
  let activePath = null
  let activeKind = null

  const tagged = lines.map((line, index) => {
    if (!firstLineByPath.has(line.path)) firstLineByPath.set(line.path, index)

    if (activePath && !isPathWithin(line.path, activePath)) {
      activePath = null
      activeKind = null
    }

    if (!activePath && kindByPath.has(line.path)) {
      activePath = line.path
      activeKind = kindByPath.get(line.path)
    }

    return { ...line, kind: activeKind }
  })

  return { lines: tagged, firstLineByPath }
}

function findLineIndex(view, path) {
  let current = path
  while (true) {
    if (view.firstLineByPath.has(current)) return view.firstLineByPath.get(current)
    if (current === '$') return null
    current = parentPath(current)
  }
}

function SideView({ title, view, focusedPath, paneRef }) {
  const { isFullView } = useToolView()

  if (!view) return null

  if (view.tooLarge) {
    return (
      <div className="grid gap-2">
        <span className="text-xs font-bold uppercase tracking-[0.16em] text-slate-600 dark:text-slate-300">{title}</span>
        <p className="rounded-2xl border border-slate-200 p-4 text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
          {view.lineCount.toLocaleString()} lines is too large for the side-by-side view. Use the
          differences list above.
        </p>
      </div>
    )
  }

  return (
    <div className="grid min-w-0 gap-2">
      <span className="text-xs font-bold uppercase tracking-[0.16em] text-slate-600 dark:text-slate-300">{title}</span>
      <div
        ref={paneRef}
        className={`relative ${isFullView ? FULL_VIEW_PANE_HEIGHT : 'h-[26rem]'} overflow-auto rounded-2xl border border-slate-200 bg-white/90 py-2 font-mono text-[12.5px] leading-6 text-slate-800 dark:border-slate-700 dark:bg-slate-950/80 dark:text-slate-200`}
      >
        {view.lines.map((line, index) => {
          const isFocused = focusedPath && isPathWithin(line.path, focusedPath)

          return (
            <div
              key={index}
              data-line={index}
              className={`flex min-w-max whitespace-pre ${line.kind ? KIND_STYLES[line.kind].line : ''} ${
                isFocused ? 'outline outline-2 -outline-offset-2 outline-blue-500' : ''
              }`}
            >
              <span className="w-12 shrink-0 select-none pr-3 text-right text-slate-400 dark:text-slate-600">
                {index + 1}
              </span>
              <span className="pr-4">{line.text}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default function JsonCompareTool({ addToast }) {
  const [left, setLeft] = useToolMemory('json-compare:left', '')
  const [right, setRight] = useToolMemory('json-compare:right', '')
  const [lenient, setLenient] = useToolMemory('json-compare:lenient', false)
  const [filter, setFilter] = useToolMemory('json-compare:filter', 'all')
  const { isFullView } = useToolView()
  const [focusedPath, setFocusedPath] = useState(null)
  const leftPaneRef = useRef(null)
  const rightPaneRef = useRef(null)
  const deferredLeft = useDeferredValue(left)
  const deferredRight = useDeferredValue(right)

  const leftParsed = useMemo(() => parseJsonInput(deferredLeft, lenient), [deferredLeft, lenient])
  const rightParsed = useMemo(() => parseJsonInput(deferredRight, lenient), [deferredRight, lenient])
  const bothValid = leftParsed.status === 'ok' && rightParsed.status === 'ok'

  const comparison = useMemo(
    () => (bothValid ? diffJson(leftParsed.ast, rightParsed.ast) : null),
    [bothValid, leftParsed, rightParsed],
  )

  const views = useMemo(() => {
    if (!comparison) return null
    return {
      left: buildSideView(leftParsed.ast, comparison.differences, 'left'),
      right: buildSideView(rightParsed.ast, comparison.differences, 'right'),
    }
  }, [comparison, leftParsed, rightParsed])

  const counts = useMemo(() => {
    const result = { all: 0, added: 0, removed: 0, changed: 0 }
    for (const difference of comparison?.differences ?? []) {
      result.all += 1
      result[difference.kind] += 1
    }
    return result
  }, [comparison])

  const visibleDifferences = useMemo(
    () =>
      (comparison?.differences ?? []).filter(
        (difference) => filter === 'all' || difference.kind === filter,
      ),
    [comparison, filter],
  )

  function focusDifference(path) {
    setFocusedPath(path)

    for (const [pane, view] of [
      [leftPaneRef.current, views?.left],
      [rightPaneRef.current, views?.right],
    ]) {
      if (!pane || !view || view.tooLarge) continue
      const lineIndex = findLineIndex(view, path)
      const lineElement = lineIndex == null ? null : pane.querySelector(`[data-line="${lineIndex}"]`)
      if (lineElement) {
        pane.scrollTop = Math.max(0, lineElement.offsetTop - pane.clientHeight / 2)
      }
    }
  }

  function formatSide(parsed, setter) {
    if (parsed.status === 'ok') setter(printJson(parsed.ast, { indent: 2 }))
  }

  function renderSideInput(label, value, setter, parsed) {
    return (
      <div className="grid min-w-0 gap-2">
        <CodeArea
          label={label}
          value={value}
          onChange={setter}
          heightClass="h-64"
          tone={parsed.status === 'error' ? 'error' : 'default'}
          placeholder="Paste JSON here"
          actions={
            <>
              <FileOpenButton
                accept=".json,.jsonc,.txt,application/json,text/plain"
                onLoad={(text) => setter(text)}
                onError={(message) => addToast?.(message, 'error')}
              />
              <ToolButton
                icon={Sparkles}
                variant="ghost"
                disabled={parsed.status !== 'ok'}
                onClick={() => formatSide(parsed, setter)}
              >
                Format
              </ToolButton>
            </>
          }
        />
        {parsed.status === 'error' ? (
          <ErrorBox
            title={`${label} is invalid`}
            message={parsed.error.reason ?? parsed.error.message}
            excerpt={parsed.excerpt}
          />
        ) : null}
      </div>
    )
  }

  return (
    <ToolCard>
      <ToolHeader
        icon={GitCompareArrows}
        title="JSON Compare"
        description="Structural diff: key order and number formatting (1 vs 1.0) are ignored, arrays compare by position."
      >
        <ToolButton
          icon={FlaskConical}
          variant="ghost"
          onClick={() => {
            setLeft(SAMPLE_LEFT)
            setRight(SAMPLE_RIGHT)
            setFocusedPath(null)
          }}
        >
          Sample
        </ToolButton>
        <ToolButton
          icon={ArrowLeftRight}
          variant="ghost"
          disabled={!left && !right}
          onClick={() => {
            setLeft(right)
            setRight(left)
          }}
        >
          Swap
        </ToolButton>
        <ToolButton
          icon={Eraser}
          variant="ghost"
          disabled={!left && !right}
          onClick={() => {
            setLeft('')
            setRight('')
            setFocusedPath(null)
          }}
        >
          Clear both
        </ToolButton>
      </ToolHeader>

      <div className="mt-4 flex flex-wrap gap-3">
        <OptionToggle
          label="Lenient (comments, trailing commas)"
          checked={lenient}
          onChange={setLenient}
        />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        {renderSideInput('Original (left)', left, setLeft, leftParsed)}
        {renderSideInput('Modified (right)', right, setRight, rightParsed)}
      </div>

      <div className="mt-5 grid gap-4">
        {!comparison ? (
          <StatusLine>
            {leftParsed.status === 'empty' || rightParsed.status === 'empty'
              ? 'Paste JSON on both sides to compare them.'
              : 'Fix the invalid JSON above to see the comparison.'}
          </StatusLine>
        ) : comparison.differences.length === 0 ? (
          <div className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-bold text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200">
            <CircleCheck className="h-5 w-5" />
            Both documents are equivalent.
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2">
              {FILTERS.map((kind) => {
                const isActive = filter === kind
                return (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => setFilter(kind)}
                    disabled={kind !== 'all' && counts[kind] === 0}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                      isActive
                        ? 'bg-blue-600 text-white shadow-md shadow-blue-500/15'
                        : kind === 'all'
                          ? 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200'
                          : `${KIND_STYLES[kind].badge} hover:brightness-95`
                    }`}
                  >
                    {kind === 'all' ? 'All differences' : KIND_STYLES[kind].label}
                    <span className="tabular-nums opacity-80">{counts[kind]}</span>
                  </button>
                )
              })}
              {comparison.truncated ? (
                <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
                  Stopped after {comparison.differences.length.toLocaleString()} differences.
                </span>
              ) : null}
            </div>

            <div className={`${isFullView ? FULL_VIEW_TABLE_MAX_HEIGHT : 'max-h-80'} overflow-auto rounded-2xl border border-slate-200 dark:border-slate-700`}>
              <table className="w-full min-w-[40rem] border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 bg-slate-100 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-500 dark:bg-slate-900 dark:text-slate-400">
                  <tr>
                    <th className="px-3 py-2">Change</th>
                    <th className="px-3 py-2">Path</th>
                    <th className="px-3 py-2">Left</th>
                    <th className="px-3 py-2">Right</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white/80 font-mono dark:divide-slate-800 dark:bg-slate-950/60">
                  {visibleDifferences.slice(0, MAX_LISTED_DIFFERENCES).map((difference) => (
                    <tr
                      key={`${difference.kind}:${difference.path}`}
                      onClick={() => focusDifference(difference.path)}
                      className={`cursor-pointer transition hover:bg-blue-50 dark:hover:bg-blue-500/10 ${
                        focusedPath === difference.path ? 'bg-blue-50 dark:bg-blue-500/10' : ''
                      }`}
                    >
                      <td className="whitespace-nowrap px-3 py-2 font-sans">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${KIND_STYLES[difference.kind].badge}`}>
                          {difference.typeChanged ? 'Type changed' : KIND_STYLES[difference.kind].label}
                        </span>
                      </td>
                      <td className="max-w-[16rem] break-all px-3 py-2 font-semibold text-slate-800 dark:text-slate-100">
                        {difference.path}
                      </td>
                      <td className="max-w-[18rem] break-all px-3 py-2 text-red-700 dark:text-red-300">
                        {difference.left ? previewJsonNode(difference.left) : ''}
                      </td>
                      <td className="max-w-[18rem] break-all px-3 py-2 text-emerald-700 dark:text-emerald-300">
                        {difference.right ? previewJsonNode(difference.right) : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {visibleDifferences.length > MAX_LISTED_DIFFERENCES ? (
              <StatusLine>
                Showing the first {MAX_LISTED_DIFFERENCES} of {visibleDifferences.length.toLocaleString()} differences.
              </StatusLine>
            ) : null}
            <StatusLine>Click a row to scroll both documents to it.</StatusLine>
          </>
        )}

        {views ? (
          <div className="grid gap-4 xl:grid-cols-2">
            <SideView title="Original (keys sorted)" view={views.left} focusedPath={focusedPath} paneRef={leftPaneRef} />
            <SideView title="Modified (keys sorted)" view={views.right} focusedPath={focusedPath} paneRef={rightPaneRef} />
          </div>
        ) : null}
      </div>
    </ToolCard>
  )
}
