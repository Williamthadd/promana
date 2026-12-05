import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import {
  CircleCheck,
  CircleX,
  Clock,
  Copy,
  Eraser,
  FlaskConical,
  KeyRound,
  LoaderCircle,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
} from 'lucide-react'
import {
  CodeArea,
  ErrorBox,
  OptionSelect,
  StatusLine,
  ToolButton,
  ToolCard,
  ToolHeader,
  WarningList,
} from './ToolPrimitives'
import {
  TIME_CLAIMS,
  decodeJwt,
  describeTimestamp,
  formatDuration,
  getClaimLabel,
  getKeyKind,
  getTokenTimeStatus,
  looksLikePublicKey,
  verifyJwt,
} from './jwtTools'
import { useToolActions } from './toolHelpers'
import { useToolMemory } from './toolsMemory'
import { FULL_VIEW_TABLE_MAX_HEIGHT, useToolView } from './toolView'

// HS256, signed with the secret "promana-demo-secret"; expires in 2100.
const SAMPLE_TOKEN =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCIsImtpZCI6ImsxIn0.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkFkYSBMb3ZlbGFjZSIsImVtYWlsIjoiYWRhQGV4YW1wbGUuY29tIiwicm9sZXMiOlsiYWRtaW4iLCJlZGl0b3IiXSwiaXNzIjoiaHR0cHM6Ly9hdXRoLmV4YW1wbGUuY29tIiwiYXVkIjoicHJvbWFuYSIsImlhdCI6MTc2NDg5MjgwMCwiZXhwIjo0MTAyNDQ0ODAwfQ.Bz7hgMtC67lI5HGV96R3k4_XmyLQJtCIFc7XOoFActY'
const SAMPLE_SECRET = 'promana-demo-secret'

const PART_STYLES = [
  { name: 'Header', text: 'text-rose-600 dark:text-rose-400', dot: 'bg-rose-500' },
  { name: 'Payload', text: 'text-violet-600 dark:text-violet-400', dot: 'bg-violet-500' },
  { name: 'Signature', text: 'text-sky-600 dark:text-sky-400', dot: 'bg-sky-500' },
  { name: 'Ciphertext', text: 'text-amber-600 dark:text-amber-400', dot: 'bg-amber-500' },
  { name: 'Tag', text: 'text-emerald-600 dark:text-emerald-400', dot: 'bg-emerald-500' },
]

const SECRET_ENCODING_OPTIONS = [
  { value: 'utf8', label: 'Plain text' },
  { value: 'base64', label: 'Base64 / base64url' },
]

const STATUS_STYLES = {
  valid: { icon: ShieldCheck, label: 'Not expired', className: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200' },
  expired: { icon: ShieldAlert, label: 'Expired', className: 'border-red-200 bg-red-50 text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200' },
  'not-yet-valid': { icon: Clock, label: 'Not valid yet', className: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200' },
  'no-expiry': { icon: ShieldQuestion, label: 'No expiry', className: 'border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200' },
  unknown: { icon: ShieldQuestion, label: 'Unknown', className: 'border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200' },
}

const VERIFY_STYLES = {
  valid: { icon: CircleCheck, className: 'text-emerald-700 dark:text-emerald-300' },
  invalid: { icon: CircleX, className: 'text-red-700 dark:text-red-300' },
  error: { icon: ShieldQuestion, className: 'text-amber-700 dark:text-amber-300' },
}

/** Current time in whole seconds, refreshed every second while `active`. */
function useNowSeconds(active) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))

  useEffect(() => {
    if (!active) return undefined
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [active])

  return now
}

function formatLocal(date) {
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })
}

function SectionLabel({ dot, children }) {
  return (
    <span className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-slate-600 dark:text-slate-300">
      {dot ? <span className={`h-2 w-2 rounded-full ${dot}`} /> : null}
      {children}
    </span>
  )
}

function ColoredToken({ parts }) {
  return (
    <p className="max-h-48 overflow-auto break-all rounded-2xl border border-slate-200 bg-white/90 p-4 font-mono text-[13px] leading-relaxed dark:border-slate-700 dark:bg-slate-950/80">
      {parts.map((part, index) => (
        <span key={index}>
          {index ? <span className="text-slate-400">.</span> : null}
          <span className={PART_STYLES[index].text}>{part || ' '}</span>
        </span>
      ))}
    </p>
  )
}

function JsonPanel({ label, dot, text, onCopy }) {
  const { isFullView } = useToolView()

  return (
    <div className="grid min-w-0 grid-rows-[auto_1fr] gap-2">
      <div className="flex min-h-9 items-center justify-between gap-2">
        <SectionLabel dot={dot}>{label}</SectionLabel>
        <ToolButton icon={Copy} variant="ghost" onClick={onCopy} disabled={!text}>
          Copy
        </ToolButton>
      </div>
      <pre
        className={`${isFullView ? FULL_VIEW_TABLE_MAX_HEIGHT : 'max-h-80'} overflow-auto whitespace-pre-wrap break-words rounded-2xl border border-slate-200 bg-slate-50/90 p-4 font-mono text-[13px] leading-relaxed text-slate-900 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-100`}
      >
        {text}
      </pre>
    </div>
  )
}

function ClaimValue({ name, value, now }) {
  if (TIME_CLAIMS.has(name)) {
    const time = describeTimestamp(value, now)

    if (!time.valid) {
      return (
        <>
          <span className="font-mono">{JSON.stringify(value)}</span>
          <span className="block text-amber-700 dark:text-amber-300">{time.note}</span>
        </>
      )
    }

    return (
      <>
        <span className="font-semibold text-slate-800 dark:text-slate-100">{formatLocal(time.date)}</span>
        <span className="text-slate-500 dark:text-slate-400"> · {time.relative}</span>
        <span className="block font-mono text-[11px] text-slate-400">
          {value} · {time.iso}
        </span>
        {time.note ? <span className="block text-amber-700 dark:text-amber-300">{time.note}</span> : null}
      </>
    )
  }

  if (typeof value === 'string') return <span className="break-all font-mono">{value}</span>
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
    return (
      <span className="flex flex-wrap gap-1">
        {value.length ? value.map((item, index) => (
          <span key={index} className="rounded-full bg-slate-100 px-2 py-0.5 font-mono dark:bg-slate-800">
            {item}
          </span>
        )) : <span className="font-mono">[]</span>}
      </span>
    )
  }
  return <span className="break-all font-mono">{JSON.stringify(value)}</span>
}

function ClaimsTable({ title, entries, part, now }) {
  if (!entries.length) return null

  return (
    <div className="grid gap-2">
      <SectionLabel>{title}</SectionLabel>
      <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-700">
        <table className="w-full border-collapse text-left text-xs">
          <tbody>
            {entries.map(([name, value]) => {
              const label = getClaimLabel(name, part)

              return (
                <tr key={name} className="border-t border-slate-100 align-top first:border-t-0 dark:border-slate-800">
                  <th scope="row" className="w-40 whitespace-nowrap bg-slate-50/80 px-3 py-2 font-normal dark:bg-slate-900/60">
                    <span className="block font-mono font-bold text-slate-800 dark:text-slate-100">{name}</span>
                    {label ? <span className="text-[11px] text-slate-500 dark:text-slate-400">{label}</span> : null}
                  </th>
                  <td className="px-3 py-2 text-slate-700 dark:text-slate-200">
                    <ClaimValue name={part === 'payload' ? name : ''} value={value} now={now} />
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function TimeStatus({ status }) {
  const style = STATUS_STYLES[status.state] ?? STATUS_STYLES.unknown
  const Icon = style.icon

  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border px-4 py-3 text-sm ${style.className}`}>
      <span className="inline-flex items-center gap-2 font-bold">
        <Icon className="h-4.5 w-4.5 shrink-0" />
        {status.message ?? style.label}
      </span>
      {status.lifetime !== null && status.lifetime !== undefined ? (
        <span className="font-medium opacity-75">Lifetime {formatDuration(status.lifetime)}</span>
      ) : null}
    </div>
  )
}

function VerifyPanel({ decoded, keyText, setKeyText, secretEncoding, setSecretEncoding }) {
  const alg = decoded.header.value.alg
  const keyKind = getKeyKind(alg)
  const deferredKey = useDeferredValue(keyText)
  const [settled, setSettled] = useState(null)

  // One request per (token, key, encoding); its result is only shown while it
  // is still the current request, so stale async results are ignored.
  const request = useMemo(
    () =>
      keyKind && keyKind !== 'none' && deferredKey.trim()
        ? { decoded, key: deferredKey, secretEncoding }
        : null,
    [decoded, deferredKey, secretEncoding, keyKind],
  )

  useEffect(() => {
    if (!request) return undefined
    let isActive = true

    verifyJwt(request.decoded, request).then((next) => {
      if (isActive) setSettled({ request, ...next })
    })

    return () => {
      isActive = false
    }
  }, [request])

  const result = !request ? null : settled?.request === request ? settled : { status: 'checking' }

  if (keyKind === 'none') {
    return (
      <div className="grid gap-2">
        <SectionLabel dot={PART_STYLES[2].dot}>Verify signature</SectionLabel>
        <p className="rounded-2xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-800 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200">
          Unsigned token (&quot;alg&quot;: &quot;none&quot;). There is no signature to verify, so nothing in it can be trusted.
        </p>
      </div>
    )
  }

  if (!keyKind) {
    return (
      <div className="grid gap-2">
        <SectionLabel dot={PART_STYLES[2].dot}>Verify signature</SectionLabel>
        <StatusLine>
          Verification is not available for &quot;alg&quot;: {JSON.stringify(alg ?? null)}. Supported: HS, RS, PS,
          ES (256/384/512) and EdDSA.
        </StatusLine>
      </div>
    )
  }

  const verifyStyle = result && VERIFY_STYLES[result.status]
  const VerifyIcon = verifyStyle?.icon

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <SectionLabel dot={PART_STYLES[2].dot}>Verify signature · {alg}</SectionLabel>
        {keyKind === 'secret' ? (
          <OptionSelect
            label="Secret format"
            value={secretEncoding}
            onChange={setSecretEncoding}
            options={SECRET_ENCODING_OPTIONS}
            className="w-44"
          />
        ) : null}
      </div>
      <CodeArea
        label={keyKind === 'secret' ? 'Shared secret' : 'Public key'}
        value={keyText}
        onChange={setKeyText}
        wrap
        heightClass="h-32"
        growInFullView={false}
        placeholder={
          keyKind === 'secret'
            ? 'The HMAC secret the issuer signs with'
            : '-----BEGIN PUBLIC KEY----- …, a certificate, a JWK, or a JWKS ({"keys": [...]}); matched by "kid"'
        }
      />
      {keyKind === 'secret' && looksLikePublicKey(keyText) ? (
        <p className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          This looks like a public key, but {alg} uses a shared secret. If a server accepts this token when
          the public key is used as the HMAC secret, it is vulnerable to algorithm confusion.
        </p>
      ) : null}
      {result?.status === 'checking' ? (
        <p className="inline-flex items-center gap-2 text-xs font-semibold text-slate-500 dark:text-slate-400">
          <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
          Checking signature…
        </p>
      ) : verifyStyle ? (
        <p className={`inline-flex items-start gap-2 text-sm font-bold ${verifyStyle.className}`}>
          <VerifyIcon className="mt-0.5 h-4 w-4 shrink-0" />
          {result.message}
        </p>
      ) : (
        <StatusLine>
          Optional. Decoding alone does not prove a token is genuine; paste the{' '}
          {keyKind === 'secret' ? 'secret' : 'public key'} to check the signature. It stays in this tab.
        </StatusLine>
      )}
    </div>
  )
}

export default function JwtDecoderTool({ addToast }) {
  const [input, setInput] = useToolMemory('jwt:input', '')
  const [keyText, setKeyText] = useToolMemory('jwt:key', '')
  const [secretEncoding, setSecretEncoding] = useToolMemory('jwt:secret-encoding', 'utf8')
  const deferredInput = useDeferredValue(input)
  const { copyText } = useToolActions(addToast)

  const result = useMemo(() => {
    if (!deferredInput.trim()) return { status: 'empty' }
    try {
      return { status: 'ok', decoded: decodeJwt(deferredInput) }
    } catch (error) {
      return { status: 'error', message: error.message }
    }
  }, [deferredInput])

  const decoded = result.decoded
  const payloadObject =
    decoded?.payload?.value && typeof decoded.payload.value === 'object' && !Array.isArray(decoded.payload.value)
      ? decoded.payload.value
      : null
  const hasTimeClaims = Boolean(payloadObject && Object.keys(payloadObject).some((name) => TIME_CLAIMS.has(name)))
  const now = useNowSeconds(hasTimeClaims)
  const timeStatus = payloadObject ? getTokenTimeStatus(payloadObject, now) : null

  function loadSample() {
    setInput(SAMPLE_TOKEN)
    setKeyText(SAMPLE_SECRET)
    setSecretEncoding('utf8')
  }

  function clearAll() {
    setInput('')
    setKeyText('')
  }

  return (
    <ToolCard>
      <ToolHeader
        icon={KeyRound}
        title="JWT Decoder"
        description="Decode a JSON Web Token's header and claims, see when it expires, and optionally verify its signature. The token never leaves this tab."
      >
        <ToolButton icon={FlaskConical} variant="ghost" onClick={loadSample}>
          Sample
        </ToolButton>
        <ToolButton icon={Eraser} variant="ghost" onClick={clearAll} disabled={!input && !keyText}>
          Clear
        </ToolButton>
      </ToolHeader>

      <div className="mt-4 grid gap-5 xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="grid min-w-0 content-start gap-4">
          <CodeArea
            label="Encoded token"
            value={input}
            onChange={setInput}
            wrap
            heightClass="h-44"
            growInFullView={false}
            tone={result.status === 'error' ? 'error' : 'default'}
            placeholder="Paste a JWT: eyJhbGciOi… (a leading “Bearer ” or “Authorization:” is fine)"
          />

          {decoded ? (
            <div className="grid gap-2">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                {decoded.parts.map((_, index) => (
                  <span key={index} className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    <span className={`h-2 w-2 rounded-full ${PART_STYLES[index].dot}`} />
                    {decoded.kind === 'jwe'
                      ? ['Header', 'Encrypted key', 'IV', 'Ciphertext', 'Tag'][index]
                      : PART_STYLES[index].name}
                  </span>
                ))}
              </div>
              <ColoredToken parts={decoded.parts} />
            </div>
          ) : null}

          {result.status === 'error' ? <ErrorBox title="Cannot decode" message={result.message} /> : null}
          {result.status === 'empty' ? (
            <StatusLine>
              Paste a token or load the sample. Nothing is sent anywhere, and the token is cleared on reload or logout.
            </StatusLine>
          ) : null}

          {decoded?.kind === 'jws' ? (
            <VerifyPanel
              decoded={decoded}
              keyText={keyText}
              setKeyText={setKeyText}
              secretEncoding={secretEncoding}
              setSecretEncoding={setSecretEncoding}
            />
          ) : null}
        </div>

        <div className={`grid min-w-0 content-start gap-4 ${deferredInput !== input ? 'opacity-60 transition-opacity' : 'transition-opacity'}`}>
          {timeStatus ? <TimeStatus status={timeStatus} /> : null}
          {decoded?.warnings.length ? (
            <WarningList warnings={decoded.warnings.map((message) => ({ message }))} />
          ) : null}

          {decoded ? (
            <div className="grid gap-4 2xl:grid-cols-2">
              <JsonPanel
                label="Header"
                dot={PART_STYLES[0].dot}
                text={decoded.header.pretty}
                onCopy={() => void copyText(decoded.header.pretty, 'Header copied.')}
              />
              {decoded.payload ? (
                <JsonPanel
                  label={decoded.payload.isJson ? 'Payload' : 'Payload (text)'}
                  dot={PART_STYLES[1].dot}
                  text={decoded.payload.pretty}
                  onCopy={() => void copyText(decoded.payload.pretty, 'Payload copied.')}
                />
              ) : null}
            </div>
          ) : null}

          {payloadObject ? (
            <ClaimsTable title="Claims" entries={Object.entries(payloadObject)} part="payload" now={now} />
          ) : null}
          {decoded ? (
            <ClaimsTable title="Header fields" entries={Object.entries(decoded.header.value)} part="header" now={now} />
          ) : null}
        </div>
      </div>
    </ToolCard>
  )
}
