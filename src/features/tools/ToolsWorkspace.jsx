import { useCallback, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowLeftRight,
  Braces,
  Database,
  FileSpreadsheet,
  GitCompareArrows,
  KeyRound,
  LockKeyhole,
  ShieldCheck,
  WrapText,
  X,
} from 'lucide-react'
import JsonCompareTool from './JsonCompareTool'
import JsonFormatterTool from './JsonFormatterTool'
import JsonToTableTool from './JsonToTableTool'
import JwtDecoderTool from './JwtDecoderTool'
import PasswordGeneratorTool from './PasswordGeneratorTool'
import SqlFormatterTool from './SqlFormatterTool'
import TextFormatterTool from './TextFormatterTool'
import XlsxCsvTool from './XlsxCsvTool'
import { claimToolsMemory, useToolMemory } from './toolsMemory'
import { ToolViewContext } from './toolView'

const TOOLS = [
  { id: 'json-format', label: 'JSON Formatter', icon: Braces, Component: JsonFormatterTool },
  { id: 'json-compare', label: 'JSON Compare', icon: GitCompareArrows, Component: JsonCompareTool },
  { id: 'text', label: 'Text Formatter', icon: WrapText, Component: TextFormatterTool },
  { id: 'sql', label: 'SQL Formatter', icon: Database, Component: SqlFormatterTool },
  { id: 'json-table', label: 'JSON → XLSX / CSV', icon: FileSpreadsheet, Component: JsonToTableTool },
  { id: 'xlsx-csv', label: 'XLSX ⇄ CSV', icon: ArrowLeftRight, Component: XlsxCsvTool },
  { id: 'jwt', label: 'JWT Decoder', icon: KeyRound, Component: JwtDecoderTool },
  { id: 'password', label: 'Password Generator', icon: LockKeyhole, Component: PasswordGeneratorTool },
]

function ToolTabs({ activeToolId, onSelect, className = '' }) {
  return (
    <nav
      aria-label="Tools"
      className={`w-fit max-w-full overflow-x-auto rounded-2xl border border-white/50 p-1.5 shadow-md glass-panel-light dark:border-white/10 dark:glass-panel-dark ${className}`}
    >
      <div className="flex min-w-max gap-1">
        {TOOLS.map((tool) => {
          const Icon = tool.icon
          const isActive = tool.id === activeToolId

          return (
            <button
              key={tool.id}
              type="button"
              onClick={() => onSelect(tool.id)}
              aria-current={isActive ? 'page' : undefined}
              className={
                isActive
                  ? 'inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white shadow-md shadow-blue-500/15 transition'
                  : 'inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold text-slate-600 transition hover:bg-white/50 dark:text-slate-300 dark:hover:bg-white/5'
              }
            >
              <Icon className="h-4 w-4" />
              {tool.label}
            </button>
          )
        })}
      </div>
    </nav>
  )
}

function PrivacyNote() {
  return (
    <p className="inline-flex items-start gap-2 text-xs font-medium leading-relaxed text-slate-500 dark:text-slate-400">
      <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
      Runs entirely in this browser tab. Nothing you paste is saved to the database, sent to
      Ask AI, or uploaded. It is cleared when you reload or log out.
    </p>
  )
}

// Full-screen panel, styled like the expanded note and task group views. It
// only closes from its own buttons or Esc, never from a click outside, so a
// stray click cannot interrupt work. Tool inputs live in tool memory, so
// switching between inline and full view keeps everything.
function ToolsFullView({ activeTool, onSelectTool, onClose, children }) {
  useEffect(() => {
    const previousOverflow = document.body.style.overflow

    function handleKeyDown(event) {
      if (event.key === 'Escape' && !event.defaultPrevented) onClose()
    }

    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', handleKeyDown)

    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [onClose])

  if (typeof document === 'undefined') return null

  return createPortal(
    <div className="calendar-modal-backdrop fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 p-2 backdrop-blur-md sm:p-4">
      <section
        className="calendar-modal-panel flex h-[calc(100dvh-1rem)] w-full max-w-[110rem] flex-col overflow-hidden rounded-3xl border border-white/50 bg-white/95 shadow-2xl dark:border-white/10 dark:bg-slate-950/95 sm:h-[calc(100dvh-2rem)]"
        role="dialog"
        aria-modal="true"
        aria-label={`${activeTool.label} full view`}
      >
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 p-3 dark:border-white/10 sm:px-5 sm:py-4">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
            <p className="text-sm font-bold uppercase tracking-[0.2em] text-blue-600 dark:text-blue-300">
              Tools workspace
            </p>
            <ToolTabs activeToolId={activeTool.id} onSelect={onSelectTool} className="shadow-none" />
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 transition hover:border-slate-300 hover:bg-slate-100 hover:text-slate-950 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
            aria-label="Close full view"
            title="Close full view (Esc)"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
          {children}
          <div className="mt-5">
            <PrivacyNote />
          </div>
        </div>
      </section>
    </div>,
    document.body,
  )
}

export default function ToolsWorkspace({ userId, addToast }) {
  // Must run before any tool reads its remembered input: a different account
  // on this tab starts with empty tools.
  claimToolsMemory(userId)

  const [activeToolId, setActiveToolId] = useToolMemory('tools:active', TOOLS[0].id)
  const [isFullView, setIsFullView] = useState(false)
  const activeTool = TOOLS.find((tool) => tool.id === activeToolId) ?? TOOLS[0]
  const ActiveTool = activeTool.Component

  const openFullView = useCallback(() => setIsFullView(true), [])
  const closeFullView = useCallback(() => setIsFullView(false), [])
  const viewContext = useMemo(
    () => ({ isFullView, openFullView, closeFullView }),
    [isFullView, openFullView, closeFullView],
  )

  const tool = (
    <ToolViewContext.Provider value={viewContext}>
      <ActiveTool key={activeTool.id} addToast={addToast} />
    </ToolViewContext.Provider>
  )

  return (
    <div className="grid min-w-0 grid-cols-1 gap-5">
      <div className="grid min-w-0 gap-3">
        <ToolTabs activeToolId={activeTool.id} onSelect={setActiveToolId} />
        <PrivacyNote />
      </div>

      {isFullView ? (
        <>
          <ToolsFullView activeTool={activeTool} onSelectTool={setActiveToolId} onClose={closeFullView}>
            {tool}
          </ToolsFullView>
          <p className="rounded-3xl border border-dashed border-slate-300 p-6 text-center text-sm font-medium text-slate-500 dark:border-slate-700 dark:text-slate-400">
            {activeTool.label} is open in full view.
          </p>
        </>
      ) : (
        tool
      )}
    </div>
  )
}
