import { useEffect, useState } from 'react'
import { Copy, Eye, EyeOff, LoaderCircle, LockKeyhole, RefreshCw, RotateCcw } from 'lucide-react'
import {
  ErrorBox,
  OptionInput,
  OptionSelect,
  OptionToggle,
  StatusLine,
  ToolButton,
  ToolCard,
  ToolHeader,
} from './ToolPrimitives'
import {
  AMBIGUOUS_CHARACTERS,
  CHARACTER_SETS,
  DEFAULT_PASSPHRASE_OPTIONS,
  DEFAULT_PASSWORD_OPTIONS,
  PASSPHRASE_LIMITS,
  PASSPHRASE_SEPARATORS,
  PASSWORD_LIMITS,
  describeStrength,
  generatePassphrase,
  generatePassword,
  getPassphraseStats,
  getPasswordStats,
} from './passwordTools'
import { useToolActions } from './toolHelpers'
import { useToolMemory } from './toolsMemory'

const MODES = [
  { value: 'password', label: 'Password' },
  { value: 'passphrase', label: 'Passphrase' },
]

const COUNT_OPTIONS = [1, 5, 10, 20, PASSWORD_LIMITS.maxCount].map((value) => ({
  value: String(value),
  label: value === 1 ? '1 result' : `${value} results`,
}))

const STRENGTH_STYLES = [
  { bar: 'bg-red-500', text: 'text-red-700 dark:text-red-300' },
  { bar: 'bg-orange-500', text: 'text-orange-700 dark:text-orange-300' },
  { bar: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-300' },
  { bar: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-300' },
  { bar: 'bg-emerald-600', text: 'text-emerald-700 dark:text-emerald-300' },
]

// The 62 KB word list is its own chunk, loaded the first time passphrase
// mode is used. It is bundled with the app, so nothing is fetched remotely.
let wordlistCache = null
let wordlistPromise = null

function loadWordlist() {
  wordlistPromise ??= import('./effWordlist').then((module) => {
    wordlistCache = module.EFF_LARGE_WORDLIST
    return wordlistCache
  })
  return wordlistPromise
}

function createResults(mode, passwordOptions, passphraseOptions, count, wordlist) {
  try {
    const items = Array.from({ length: count }, () =>
      mode === 'password'
        ? generatePassword(passwordOptions)
        : generatePassphrase(passphraseOptions, wordlist),
    )
    return { mode, items, error: null }
  } catch (error) {
    return { mode, items: [], error: error.message }
  }
}

function computeStats(mode, passwordOptions, passphraseOptions, wordlist) {
  try {
    return mode === 'password'
      ? getPasswordStats(passwordOptions)
      : wordlist
        ? getPassphraseStats(passphraseOptions, wordlist)
        : null
  } catch {
    return null
  }
}

function ColoredSecret({ value, hidden }) {
  if (hidden) {
    return <span className="tracking-widest text-slate-400">{'•'.repeat(Math.min(value.length, 32))}</span>
  }

  return Array.from(value).map((char, index) => {
    const className = /\d/.test(char)
      ? 'text-blue-600 dark:text-blue-400'
      : /[A-Za-z]/.test(char)
        ? ''
        : 'text-rose-600 dark:text-rose-400'
    return (
      <span key={index} className={className}>
        {char}
      </span>
    )
  })
}

function StrengthMeter({ stats }) {
  if (!stats) return null
  const strength = describeStrength(stats.bits)
  const style = STRENGTH_STYLES[strength.score]

  return (
    <div className="grid gap-3 rounded-2xl border border-slate-200 bg-white/80 p-4 dark:border-slate-700 dark:bg-slate-950/50">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className={`text-sm font-black ${style.text}`}>{strength.label}</span>
        <span className="font-mono text-xs font-bold text-slate-500 dark:text-slate-400">
          {Math.floor(stats.bits)} bits of entropy
        </span>
      </div>
      <div className="grid grid-cols-5 gap-1" aria-hidden="true">
        {STRENGTH_STYLES.map((_, index) => (
          <span
            key={index}
            className={`h-1.5 rounded-full ${index <= strength.score ? style.bar : 'bg-slate-200 dark:bg-slate-800'}`}
          />
        ))}
      </div>
      <dl className="grid gap-1.5 text-xs">
        <div className="flex flex-wrap justify-between gap-x-3">
          <dt className="font-semibold text-slate-500 dark:text-slate-400">Offline attack, 10 billion guesses/s</dt>
          <dd className="font-bold text-slate-800 dark:text-slate-100">{strength.offline}</dd>
        </div>
        <div className="flex flex-wrap justify-between gap-x-3">
          <dt className="font-semibold text-slate-500 dark:text-slate-400">Online attack, 100 guesses/s</dt>
          <dd className="font-bold text-slate-800 dark:text-slate-100">{strength.online}</dd>
        </div>
      </dl>
      <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
        {stats.poolSize
          ? `Exact for these settings: ${stats.poolSize} possible characters per position${
              stats.groups.length > 1 ? ', counting only passwords that contain every selected type' : ''
            }.`
          : `Exact for these settings: ${stats.wordCount} words drawn from ${stats.listSize.toLocaleString()} (EFF word list).`}{' '}
        Average time to guess, assuming the attacker knows these settings.
      </p>
    </div>
  )
}

function LengthControl({ label, value, min, max, onChange }) {
  return (
    <label className="grid gap-1 sm:col-span-2">
      <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-500 dark:text-slate-400">{label}</span>
      <span className="flex items-center gap-3">
        <input
          type="range"
          min={min}
          max={max}
          value={Math.min(Math.max(Number(value) || min, min), max)}
          onChange={(event) => onChange(Number(event.target.value))}
          className="h-9 min-w-0 flex-1 cursor-pointer accent-blue-600"
        />
        <input
          type="number"
          min={min}
          max={max}
          value={value}
          onChange={(event) => onChange(event.target.value === '' ? '' : Number(event.target.value))}
          className="h-9 w-20 rounded-xl border border-slate-200 bg-white px-2.5 text-center font-mono text-sm text-slate-800 outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-500/10 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
        />
      </span>
    </label>
  )
}

export default function PasswordGeneratorTool({ addToast }) {
  const [mode, setMode] = useToolMemory('password:mode', 'password')
  const [passwordOptions, setPasswordOptions] = useToolMemory('password:options', DEFAULT_PASSWORD_OPTIONS)
  const [passphraseOptions, setPassphraseOptions] = useToolMemory('passphrase:options', DEFAULT_PASSPHRASE_OPTIONS)
  const [count, setCount] = useToolMemory('password:count', '5')
  const [hidden, setHidden] = useToolMemory('password:hidden', false)
  const [wordlist, setWordlist] = useState(wordlistCache)
  const [results, setResults] = useToolMemory('password:results', () =>
    createResults('password', DEFAULT_PASSWORD_OPTIONS, DEFAULT_PASSPHRASE_OPTIONS, 5, null),
  )
  const { copyText } = useToolActions(addToast)

  const needsWordlist = mode === 'passphrase' && !wordlist

  // First switch to passphrase mode: load the word list, then fill results.
  useEffect(() => {
    if (!needsWordlist) return undefined
    let isActive = true

    loadWordlist()
      .then((list) => {
        if (!isActive) return
        setWordlist(list)
        setResults((current) =>
          current.mode === 'passphrase' && current.items.length
            ? current
            : createResults('passphrase', passwordOptions, passphraseOptions, Number(count), list),
        )
      })
      .catch(() => {
        if (isActive) setResults({ mode: 'passphrase', items: [], error: 'The word list could not be loaded. Reload and try again.' })
      })

    return () => {
      isActive = false
    }
  }, [needsWordlist, passwordOptions, passphraseOptions, count, setResults])

  function regenerate(next = {}) {
    const nextMode = next.mode ?? mode
    if (nextMode === 'passphrase' && !wordlist) return
    setResults(
      createResults(
        nextMode,
        next.passwordOptions ?? passwordOptions,
        next.passphraseOptions ?? passphraseOptions,
        Number(next.count ?? count),
        wordlist,
      ),
    )
  }

  function changeMode(nextMode) {
    setMode(nextMode)
    regenerate({ mode: nextMode })
  }

  function updatePassword(patch) {
    const next = { ...passwordOptions, ...patch }
    setPasswordOptions(next)
    regenerate({ passwordOptions: next })
  }

  function updatePassphrase(patch) {
    const next = { ...passphraseOptions, ...patch }
    setPassphraseOptions(next)
    regenerate({ passphraseOptions: next })
  }

  function changeCount(nextCount) {
    setCount(nextCount)
    regenerate({ count: nextCount })
  }

  function resetOptions() {
    if (mode === 'password') {
      setPasswordOptions(DEFAULT_PASSWORD_OPTIONS)
      regenerate({ passwordOptions: DEFAULT_PASSWORD_OPTIONS })
    } else {
      setPassphraseOptions(DEFAULT_PASSPHRASE_OPTIONS)
      regenerate({ passphraseOptions: DEFAULT_PASSPHRASE_OPTIONS })
    }
  }

  const stats = computeStats(mode, passwordOptions, passphraseOptions, wordlist)
  const notes = mode === 'password' && stats?.notes ? stats.notes : []
  const items = results.mode === mode ? results.items : []
  const error = results.mode === mode ? results.error : null

  return (
    <ToolCard>
      <ToolHeader
        icon={LockKeyhole}
        title="Password Generator"
        description="Random passwords and memorable passphrases from your browser's secure random generator. Nothing is saved or sent."
      >
        <div className="flex rounded-xl border border-slate-200 bg-white p-1 dark:border-slate-700 dark:bg-slate-900">
          {MODES.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => changeMode(option.value)}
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
        <ToolButton icon={RotateCcw} variant="ghost" onClick={resetOptions}>
          Defaults
        </ToolButton>
      </ToolHeader>

      <div className="mt-4 grid gap-5 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="grid min-w-0 content-start gap-4">
          {mode === 'password' ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <LengthControl
                  label="Length"
                  value={passwordOptions.length}
                  min={PASSWORD_LIMITS.minLength}
                  max={PASSWORD_LIMITS.maxLength}
                  onChange={(length) => updatePassword({ length })}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                {CHARACTER_SETS.map((set) => (
                  <OptionToggle
                    key={set.id}
                    label={set.label}
                    checked={passwordOptions[set.id]}
                    onChange={(checked) => updatePassword({ [set.id]: checked })}
                  />
                ))}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <OptionInput
                  label="Symbols to use"
                  value={passwordOptions.symbolChars}
                  onChange={(symbolChars) => updatePassword({ symbolChars })}
                  placeholder="!@#$%"
                />
                <OptionInput
                  label="Never use these"
                  value={passwordOptions.exclude}
                  onChange={(exclude) => updatePassword({ exclude })}
                  placeholder="e.g. ' &quot; \ `"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <OptionToggle
                  label={`Avoid look-alikes (${AMBIGUOUS_CHARACTERS})`}
                  checked={passwordOptions.excludeAmbiguous}
                  onChange={(excludeAmbiguous) => updatePassword({ excludeAmbiguous })}
                />
                <OptionToggle
                  label="Include every selected type"
                  title="Only produce passwords with at least one character of each selected type"
                  checked={passwordOptions.requireEach}
                  onChange={(requireEach) => updatePassword({ requireEach })}
                />
              </div>
            </>
          ) : (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <LengthControl
                  label="Words"
                  value={passphraseOptions.wordCount}
                  min={PASSPHRASE_LIMITS.minWords}
                  max={PASSPHRASE_LIMITS.maxWords}
                  onChange={(wordCount) => updatePassphrase({ wordCount })}
                />
                <OptionSelect
                  label="Separator"
                  value={passphraseOptions.separator}
                  onChange={(separator) => updatePassphrase({ separator })}
                  options={PASSPHRASE_SEPARATORS}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <OptionToggle
                  label="Capitalize words"
                  checked={passphraseOptions.capitalize}
                  onChange={(capitalize) => updatePassphrase({ capitalize })}
                />
                <OptionToggle
                  label="Add a number"
                  checked={passphraseOptions.includeNumber}
                  onChange={(includeNumber) => updatePassphrase({ includeNumber })}
                />
              </div>
            </>
          )}

          <OptionSelect label="How many" value={count} onChange={changeCount} options={COUNT_OPTIONS} className="w-44" />

          {notes.map((note) => (
            <StatusLine key={note}>{note}</StatusLine>
          ))}
          <StrengthMeter stats={error ? null : stats} />
        </div>

        <div className="grid min-w-0 content-start gap-3">
          <div className="flex min-h-9 flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-[0.16em] text-slate-600 dark:text-slate-300">
              {mode === 'password' ? 'Passwords' : 'Passphrases'}
            </span>
            <div className="flex flex-wrap gap-1.5">
              <ToolButton icon={hidden ? Eye : EyeOff} variant="ghost" onClick={() => setHidden(!hidden)}>
                {hidden ? 'Show' : 'Hide'}
              </ToolButton>
              {items.length > 1 ? (
                <ToolButton icon={Copy} onClick={() => void copyText(items.join('\n'), `${items.length} copied, one per line.`)}>
                  Copy all
                </ToolButton>
              ) : null}
              <ToolButton icon={RefreshCw} variant="primary" onClick={() => regenerate()} disabled={needsWordlist}>
                Generate
              </ToolButton>
            </div>
          </div>

          {error ? <ErrorBox title="Cannot generate" message={error} /> : null}
          {needsWordlist ? (
            <p className="inline-flex items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
              Loading the word list…
            </p>
          ) : null}

          {items.length ? (
            <ul className="grid gap-2">
              {items.map((item, index) => (
                <li
                  key={`${index}:${item}`}
                  className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white/90 py-2 pl-4 pr-2 dark:border-slate-700 dark:bg-slate-950/80"
                >
                  <code
                    className={`min-w-0 flex-1 ${mode === 'password' ? 'break-all' : 'break-words'} font-mono leading-relaxed text-slate-900 dark:text-slate-100 ${
                      index === 0 ? 'text-base sm:text-lg' : 'text-sm'
                    }`}
                  >
                    <ColoredSecret value={item} hidden={hidden} />
                  </code>
                  <ToolButton
                    icon={Copy}
                    variant={index === 0 ? 'primary' : 'secondary'}
                    onClick={() => void copyText(item, mode === 'password' ? 'Password copied.' : 'Passphrase copied.')}
                    aria-label={`Copy ${mode} ${index + 1}`}
                  >
                    Copy
                  </ToolButton>
                </li>
              ))}
            </ul>
          ) : null}

          <StatusLine>
            Generated with crypto.getRandomValues (unbiased) inside this tab. Results live only in this tab&apos;s
            memory and disappear on reload or logout. Clipboard managers may keep anything you copy.
          </StatusLine>
        </div>
      </div>
    </ToolCard>
  )
}
