import { forwardRef, useRef } from 'react'
import { CircleCheck, FolderOpen, Maximize2, Minimize2, TriangleAlert } from 'lucide-react'
import { FULL_VIEW_PANE_HEIGHT, useToolView } from './toolView'

const MAX_TOOL_FILE_BYTES = 25 * 1024 * 1024

const BUTTON_VARIANTS = {
  primary:
    'bg-gradient-to-r from-blue-600 to-blue-500 text-white shadow-md shadow-blue-500/15 hover:brightness-110',
  secondary:
    'border border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-500/40 dark:hover:bg-blue-500/10 dark:hover:text-blue-200',
  ghost:
    'text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100',
}

export function ToolButton({
  icon: Icon,
  children,
  variant = 'secondary',
  className = '',
  ...props
}) {
  return (
    <button
      type="button"
      className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-45 ${BUTTON_VARIANTS[variant]} ${className}`}
      {...props}
    >
      {Icon ? <Icon className="h-3.5 w-3.5 shrink-0" /> : null}
      {children}
    </button>
  )
}

export function ToolCard({ children, className = '' }) {
  const { isFullView } = useToolView()

  if (isFullView) {
    return <section className={`min-w-0 ${className}`}>{children}</section>
  }

  return (
    <section
      className={`rounded-3xl border border-white/50 p-4 shadow-md glass-panel-light dark:border-white/10 dark:glass-panel-dark sm:p-5 ${className}`}
    >
      {children}
    </section>
  )
}

function FullViewToggle() {
  const { isFullView, openFullView, closeFullView } = useToolView()
  const onToggle = isFullView ? closeFullView : openFullView

  if (!onToggle) return null

  return (
    <ToolButton
      icon={isFullView ? Minimize2 : Maximize2}
      onClick={onToggle}
      title={isFullView ? 'Exit full view (Esc)' : 'Open this tool in full view'}
      className="hover:border-cyan-300 hover:bg-cyan-50 hover:text-cyan-700 dark:hover:border-cyan-500/40 dark:hover:bg-cyan-500/10 dark:hover:text-cyan-200"
    >
      {isFullView ? 'Exit full view' : 'Full view'}
    </ToolButton>
  )
}

export function ToolHeader({ icon, title, description, children }) {
  const Icon = icon

  return (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-blue-600 text-white shadow-md shadow-blue-500/20">
          <Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <h2 className="text-lg font-black tracking-tight text-slate-900 dark:text-white">
            {title}
          </h2>
          <p className="mt-0.5 text-sm font-medium text-slate-500 dark:text-slate-400">
            {description}
          </p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {children}
        <FullViewToggle />
      </div>
    </div>
  )
}

export function OptionSelect({ label, value, onChange, options, className = '' }) {
  return (
    <label className={`grid min-w-0 gap-1 ${className}`}>
      <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
        {label}
      </span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 min-w-0 cursor-pointer rounded-xl border border-slate-200 bg-white px-2.5 text-sm text-slate-800 outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-500/10 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-blue-400/20"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}

export function OptionInput({ label, value, onChange, placeholder, className = '' }) {
  return (
    <label className={`grid min-w-0 gap-1 ${className}`}>
      <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">
        {label}
      </span>
      <input
        type="text"
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        spellCheck={false}
        className="h-9 min-w-0 rounded-xl border border-slate-200 bg-white px-2.5 font-mono text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-blue-400 focus:ring-4 focus:ring-blue-500/10 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:focus:ring-blue-400/20"
      />
    </label>
  )
}

export function OptionToggle({ label, checked, onChange, title }) {
  return (
    <label
      title={title}
      className={`inline-flex h-9 cursor-pointer select-none items-center gap-2 rounded-xl border px-3 text-xs font-bold transition ${
        checked
          ? 'border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-500/40 dark:bg-blue-500/10 dark:text-blue-200'
          : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
      }`}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="h-3.5 w-3.5 accent-blue-600"
      />
      {label}
    </label>
  )
}

export const CodeArea = forwardRef(function CodeArea(
  { label, meta, value, onChange, readOnly = false, placeholder, wrap = false, heightClass = 'h-[26rem]', growInFullView = true, actions, tone = 'default' },
  ref,
) {
  const { isFullView } = useToolView()
  const paneHeightClass = isFullView && growInFullView ? FULL_VIEW_PANE_HEIGHT : heightClass
  const toneClass =
    tone === 'error'
      ? 'border-red-300 focus-within:border-red-400 dark:border-red-500/40'
      : 'border-slate-200 focus-within:border-blue-400 dark:border-slate-700'

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="text-xs font-bold uppercase tracking-[0.16em] text-slate-600 dark:text-slate-300">
            {label}
          </span>
          {meta ? (
            <span className="truncate text-xs font-medium text-slate-400">{meta}</span>
          ) : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-1.5">{actions}</div> : null}
      </div>
      <textarea
        ref={ref}
        value={value}
        onChange={readOnly ? undefined : (event) => onChange(event.target.value)}
        readOnly={readOnly}
        placeholder={placeholder}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        autoComplete="off"
        wrap={wrap ? 'soft' : 'off'}
        className={`${paneHeightClass} w-full min-w-0 resize-y rounded-2xl border bg-white/90 p-4 font-mono text-[13px] leading-relaxed text-slate-900 outline-none transition placeholder:text-slate-400 focus:ring-4 focus:ring-blue-500/10 dark:bg-slate-950/80 dark:text-slate-100 dark:placeholder:text-slate-600 dark:focus:ring-blue-400/20 ${toneClass} ${
          readOnly ? 'bg-slate-50/90 dark:bg-slate-950/60' : ''
        }`}
      />
    </div>
  )
})

export function StatusLine({ status, children }) {
  if (status === 'ok') {
    return (
      <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
        <CircleCheck className="h-3.5 w-3.5" />
        {children}
      </p>
    )
  }

  return <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{children}</p>
}

export function ErrorBox({ title = 'Invalid input', message, excerpt, action }) {
  return (
    <div
      role="alert"
      className="rounded-2xl border border-red-200 bg-red-50 p-3 text-sm text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="inline-flex items-start gap-2 font-bold">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {title}: <span className="font-medium">{message}</span>
          </span>
        </p>
        {action}
      </div>
      {excerpt ? (
        <pre className="mt-2 overflow-x-auto rounded-xl bg-white/70 p-2.5 font-mono text-xs leading-relaxed text-slate-800 dark:bg-slate-950/60 dark:text-slate-200">
          <span className="select-none text-slate-400">{String(excerpt.line).padStart(4)} | </span>
          {excerpt.text}
          {'\n'}
          <span className="select-none text-slate-400">{'     | '}</span>
          <span className="font-bold text-red-600 dark:text-red-300">{excerpt.caret}</span>
        </pre>
      ) : null}
    </div>
  )
}

export function WarningList({ warnings }) {
  if (!warnings?.length) return null

  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
      <ul className="grid gap-1">
        {warnings.slice(0, 5).map((warning) => (
          <li key={`${warning.line}:${warning.column}:${warning.message}`}>
            {warning.line !== undefined ? `Line ${warning.line}, column ${warning.column}: ` : null}
            {warning.message}
          </li>
        ))}
        {warnings.length > 5 ? <li>…and {warnings.length - 5} more.</li> : null}
      </ul>
    </div>
  )
}

/** Reads a local file into the tool. The file never leaves the browser. */
export function FileOpenButton({
  accept,
  onLoad,
  onError,
  label = 'Open file',
  readAs = 'text',
  variant = 'ghost',
}) {
  const inputRef = useRef(null)

  async function handleChange(event) {
    const [file] = event.target.files ?? []
    event.target.value = ''

    if (!file) return

    if (file.size > MAX_TOOL_FILE_BYTES) {
      onError?.(`That file is larger than ${MAX_TOOL_FILE_BYTES / 1024 / 1024} MB.`)
      return
    }

    try {
      onLoad(readAs === 'arrayBuffer' ? new Uint8Array(await file.arrayBuffer()) : await file.text(), file)
    } catch {
      onError?.('Unable to read that file.')
    }
  }

  return (
    <>
      <ToolButton icon={FolderOpen} variant={variant} onClick={() => inputRef.current?.click()}>
        {label}
      </ToolButton>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        onChange={(event) => void handleChange(event)}
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
      />
    </>
  )
}
