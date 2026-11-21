import {
  ArrowLeftRight,
  Braces,
  Database,
  FileSpreadsheet,
  GitCompareArrows,
  ShieldCheck,
  WrapText,
} from 'lucide-react'
import JsonCompareTool from './JsonCompareTool'
import JsonFormatterTool from './JsonFormatterTool'
import JsonToTableTool from './JsonToTableTool'
import SqlFormatterTool from './SqlFormatterTool'
import TextFormatterTool from './TextFormatterTool'
import XlsxCsvTool from './XlsxCsvTool'
import { claimToolsMemory, useToolMemory } from './toolsMemory'

const TOOLS = [
  { id: 'json-format', label: 'JSON Formatter', icon: Braces, Component: JsonFormatterTool },
  { id: 'json-compare', label: 'JSON Compare', icon: GitCompareArrows, Component: JsonCompareTool },
  { id: 'text', label: 'Text Formatter', icon: WrapText, Component: TextFormatterTool },
  { id: 'sql', label: 'SQL Formatter', icon: Database, Component: SqlFormatterTool },
  { id: 'json-table', label: 'JSON → XLSX / CSV', icon: FileSpreadsheet, Component: JsonToTableTool },
  { id: 'xlsx-csv', label: 'XLSX ⇄ CSV', icon: ArrowLeftRight, Component: XlsxCsvTool },
]

export default function ToolsWorkspace({ userId, addToast }) {
  // Must run before any tool reads its remembered input: a different account
  // on this tab starts with empty tools.
  claimToolsMemory(userId)

  const [activeToolId, setActiveToolId] = useToolMemory('tools:active', TOOLS[0].id)
  const activeTool = TOOLS.find((tool) => tool.id === activeToolId) ?? TOOLS[0]
  const ActiveTool = activeTool.Component

  return (
    <div className="grid min-w-0 grid-cols-1 gap-5">
      <div className="grid min-w-0 gap-3">
        <nav
          aria-label="Tools"
          className="w-fit max-w-full overflow-x-auto rounded-2xl border border-white/50 p-1.5 shadow-md glass-panel-light dark:border-white/10 dark:glass-panel-dark"
        >
          <div className="flex min-w-max gap-1">
            {TOOLS.map((tool) => {
              const Icon = tool.icon
              const isActive = tool.id === activeTool.id

              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => setActiveToolId(tool.id)}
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

        <p className="inline-flex items-start gap-2 text-xs font-medium leading-relaxed text-slate-500 dark:text-slate-400">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          Runs entirely in this browser tab. Nothing you paste is saved to the database, sent to
          Ask AI, or uploaded. It is cleared when you reload or log out.
        </p>
      </div>

      <ActiveTool key={activeTool.id} addToast={addToast} />
    </div>
  )
}
