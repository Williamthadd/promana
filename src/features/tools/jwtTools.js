// JWT decoding and signature verification for the Tools workspace.
//
// Everything runs locally: decoding is plain base64url + JSON, and
// verification uses the browser's Web Crypto API with a key the user pastes.
// No JWKS URL or other remote key is ever fetched.
import { parseJson, printJson } from './jsonTools.js'

export class JwtError extends Error {
  constructor(message) {
    super(message)
    this.name = 'JwtError'
  }
}

// ---------- input clean-up ----------

/**
 * Accepts what engineers usually paste: a bare token, `Bearer <token>`, a
 * whole `Authorization:` header line, or a token wrapped in quotes or split
 * across lines.
 */
export function extractToken(input) {
  let text = String(input ?? '').trim()
  text = text.replace(/^authorization\s*:\s*/i, '')
  text = text.replace(/^bearer\s+/i, '')
  text = text.replace(/^(["'`])([\s\S]*)\1$/, '$2')
  return text.replace(/\s+/g, '')
}

// ---------- base64url ----------

export function base64UrlToBytes(segment, partName = 'segment') {
  const text = String(segment ?? '')

  if (!/^[A-Za-z0-9_\-+/]*={0,2}$/.test(text)) {
    const bad = text.match(/[^A-Za-z0-9_\-+/=]/)?.[0]
    throw new JwtError(
      bad
        ? `The ${partName} contains "${bad}", which is not valid base64url.`
        : `The ${partName} has misplaced "=" padding.`,
    )
  }

  const base64 = text.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/')
  if (base64.length % 4 === 1) {
    throw new JwtError(`The ${partName} has an impossible length for base64url; it may be cut off.`)
  }

  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
  return bytes
}

export function bytesToBase64Url(bytes) {
  let binary = ''
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function decodeUtf8(bytes, partName) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new JwtError(`The ${partName} is not UTF-8 text.`)
  }
}

function decodeJsonPart(segment, partName) {
  const text = decodeUtf8(base64UrlToBytes(segment, partName), partName)
  let ast
  let warnings
  try {
    ;({ ast, warnings } = parseJson(text))
  } catch (error) {
    throw new JwtError(`The ${partName} is not valid JSON: ${error.message}`)
  }
  return { text, ast, value: JSON.parse(text), pretty: printJson(ast, { indent: 2 }), warnings }
}

// ---------- decoding ----------

/**
 * Decodes a compact JWS (3 parts) or recognises a JWE (5 parts, encrypted, so
 * only its header can be shown). Throws JwtError with a readable reason.
 */
export function decodeJwt(input) {
  const token = extractToken(input)
  if (!token) throw new JwtError('Paste a JWT to decode it.')

  const parts = token.split('.')
  const warnings = []

  if (parts.length === 5) {
    const header = decodeJsonPart(parts[0], 'header')
    assertObject(header, 'header')
    return {
      kind: 'jwe',
      token,
      parts,
      header,
      payload: null,
      signature: null,
      warnings: [
        `This is an encrypted token (JWE, "enc": ${JSON.stringify(header.value.enc ?? 'unknown')}). Only the header can be read without the recipient's private key.`,
      ],
    }
  }

  if (parts.length !== 3) {
    throw new JwtError(
      parts.length === 1
        ? 'This does not look like a JWT: a JWT has three parts separated by dots (header.payload.signature).'
        : `A JWT has three dot-separated parts (or five for an encrypted JWE); this has ${parts.length}.`,
    )
  }

  const [headerSegment, payloadSegment, signatureSegment] = parts
  if (!headerSegment) throw new JwtError('The header part is empty.')

  const header = decodeJsonPart(headerSegment, 'header')
  assertObject(header, 'header')
  for (const warning of header.warnings) warnings.push(`Header: ${warning.message}`)

  let payload
  if (header.value.b64 === false) {
    payload = { text: payloadSegment, ast: null, value: null, pretty: payloadSegment, isJson: false }
    warnings.push('The header sets "b64": false, so the payload is shown unencoded, as sent.')
  } else {
    const payloadBytes = base64UrlToBytes(payloadSegment, 'payload')
    const payloadText = decodeUtf8(payloadBytes, 'payload')
    try {
      const { ast, warnings: jsonWarnings } = parseJson(payloadText)
      payload = {
        text: payloadText,
        ast,
        value: JSON.parse(payloadText),
        pretty: printJson(ast, { indent: 2 }),
        isJson: true,
      }
      for (const warning of jsonWarnings) warnings.push(`Payload: ${warning.message}`)
      if (ast.type !== 'object') warnings.push('The payload is JSON but not an object, so it has no claims.')
    } catch {
      payload = { text: payloadText, ast: null, value: null, pretty: payloadText, isJson: false }
      warnings.push('The payload is not JSON. It is shown as plain text.')
    }
  }

  const signatureBytes = signatureSegment ? base64UrlToBytes(signatureSegment, 'signature') : new Uint8Array()
  const alg = header.value.alg

  if (typeof alg !== 'string') {
    warnings.push('The header has no "alg", so the signature cannot be checked.')
  } else if (alg.toLowerCase() === 'none') {
    warnings.push(
      signatureBytes.length
        ? '"alg": "none" but a signature is present. Treat this token as unsigned and untrusted.'
        : 'Unsecured token ("alg": "none"): it has no signature, so anyone could have written it.',
    )
  } else if (!signatureBytes.length) {
    warnings.push(`The signature is missing even though "alg" is ${alg}.`)
  }

  if (Array.isArray(header.value.crit) && header.value.crit.length) {
    warnings.push(`The header lists critical extensions (${header.value.crit.join(', ')}) that a verifier must understand.`)
  }
  if (typeof header.value.jku === 'string' || typeof header.value.x5u === 'string') {
    warnings.push('The header points to a key URL (jku/x5u). Never trust a key location supplied by the token itself.')
  }

  return {
    kind: 'jws',
    token,
    parts,
    header,
    payload,
    signature: { segment: signatureSegment, bytes: signatureBytes },
    warnings,
  }
}

function assertObject(part, partName) {
  if (!part.value || typeof part.value !== 'object' || Array.isArray(part.value)) {
    throw new JwtError(`The ${partName} must be a JSON object.`)
  }
}

// ---------- claims ----------

export const TIME_CLAIMS = new Set(['exp', 'nbf', 'iat', 'auth_time', 'updated_at'])

const CLAIM_LABELS = {
  iss: 'Issuer',
  sub: 'Subject',
  aud: 'Audience',
  exp: 'Expires at',
  nbf: 'Not valid before',
  iat: 'Issued at',
  jti: 'Token ID',
  auth_time: 'Authenticated at',
  updated_at: 'Profile updated at',
  azp: 'Authorized party',
  nonce: 'Nonce',
  scope: 'Scopes',
  scp: 'Scopes',
  sid: 'Session ID',
  client_id: 'Client ID',
  email: 'Email',
  email_verified: 'Email verified',
  name: 'Name',
  preferred_username: 'Username',
  roles: 'Roles',
  groups: 'Groups',
  amr: 'Auth methods',
  acr: 'Auth context class',
  at_hash: 'Access token hash',
  c_hash: 'Code hash',
  tid: 'Tenant ID',
  oid: 'Object ID',
}

const HEADER_LABELS = {
  alg: 'Algorithm',
  typ: 'Type',
  kid: 'Key ID',
  cty: 'Content type',
  enc: 'Encryption',
  jku: 'Key set URL',
  x5u: 'Certificate URL',
  x5t: 'Certificate thumbprint',
  'x5t#S256': 'Certificate thumbprint (SHA-256)',
  zip: 'Compression',
  crit: 'Critical extensions',
}

export function getClaimLabel(name, part = 'payload') {
  return (part === 'header' ? HEADER_LABELS : CLAIM_LABELS)[name] ?? null
}

/** Human "in 3h 5m" / "2 days ago" for a difference in seconds. */
export function formatRelative(seconds) {
  const absolute = Math.abs(seconds)
  let text

  if (absolute < 60) text = `${Math.round(absolute)}s`
  else if (absolute < 3600) text = `${Math.floor(absolute / 60)}m ${Math.floor(absolute % 60)}s`
  else if (absolute < 86_400) text = `${Math.floor(absolute / 3600)}h ${Math.floor((absolute % 3600) / 60)}m`
  else if (absolute < 86_400 * 60) text = `${Math.floor(absolute / 86_400)}d ${Math.floor((absolute % 86_400) / 3600)}h`
  else if (absolute < 86_400 * 730) text = `${Math.floor(absolute / (86_400 * 30.44))} months`
  else text = `${(absolute / (86_400 * 365.25)).toFixed(1)} years`

  return seconds >= 0 ? `in ${text}` : `${text} ago`
}

/** Describes a NumericDate claim (seconds since the Unix epoch). */
export function describeTimestamp(value, nowSeconds) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { valid: false, note: 'Should be a number of seconds since 1970 (NumericDate).' }
  }

  const looksLikeMilliseconds = value > 1e11
  const date = new Date(value * 1000)
  if (Number.isNaN(date.getTime())) return { valid: false, note: 'Out of range for a date.' }

  return {
    valid: true,
    date,
    iso: date.toISOString().replace('.000Z', 'Z'),
    relative: formatRelative(value - nowSeconds),
    note: looksLikeMilliseconds
      ? 'This looks like milliseconds; JWT times must be in seconds, so most libraries will read it as a date far in the future.'
      : null,
  }
}

/**
 * Overall time validity from exp / nbf / iat, relative to `nowSeconds`.
 * state: 'valid' | 'expired' | 'not-yet-valid' | 'no-expiry' | 'unknown'
 */
export function getTokenTimeStatus(payload, nowSeconds) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { state: 'unknown' }

  const { exp, nbf, iat } = payload
  const lifetime =
    typeof exp === 'number' && typeof iat === 'number' && exp >= iat ? exp - iat : null

  if (exp !== undefined && typeof exp !== 'number') {
    return { state: 'unknown', message: '"exp" is not a number, so expiry cannot be determined.' }
  }
  if (typeof nbf === 'number' && nowSeconds < nbf) {
    return { state: 'not-yet-valid', message: `Not valid yet: becomes valid ${formatRelative(nbf - nowSeconds)}.`, at: nbf, lifetime }
  }
  if (typeof exp === 'number') {
    return nowSeconds >= exp
      ? { state: 'expired', message: `Expired ${formatRelative(exp - nowSeconds)}.`, at: exp, lifetime }
      : { state: 'valid', message: `Not expired: expires ${formatRelative(exp - nowSeconds)}.`, at: exp, lifetime }
  }
  return { state: 'no-expiry', message: 'No "exp" claim: this token never expires on its own.', lifetime }
}

export function formatDuration(seconds) {
  return formatRelative(seconds).replace(/^in /, '')
}

// ---------- signature verification ----------

const HASHES = { 256: 'SHA-256', 384: 'SHA-384', 512: 'SHA-512' }
const EC_CURVES = { ES256: ['P-256', 64], ES384: ['P-384', 96], ES512: ['P-521', 132] }

/** Which kind of key a given alg needs: 'secret', 'public', 'none', or null. */
export function getKeyKind(alg) {
  if (typeof alg !== 'string') return null
  if (/^HS(256|384|512)$/.test(alg)) return 'secret'
  if (/^(RS|PS)(256|384|512)$/.test(alg) || alg in EC_CURVES || alg === 'EdDSA' || alg === 'Ed25519') return 'public'
  if (alg.toLowerCase() === 'none') return 'none'
  return null
}

function getAlgorithm(alg) {
  const bits = alg.slice(2)
  if (alg.startsWith('RS')) return { importParams: { name: 'RSASSA-PKCS1-v1_5', hash: HASHES[bits] }, verifyParams: { name: 'RSASSA-PKCS1-v1_5' } }
  if (alg.startsWith('PS')) return { importParams: { name: 'RSA-PSS', hash: HASHES[bits] }, verifyParams: { name: 'RSA-PSS', saltLength: Number(bits) / 8 } }
  if (alg in EC_CURVES) {
    const [namedCurve, signatureLength] = EC_CURVES[alg]
    return { importParams: { name: 'ECDSA', namedCurve }, verifyParams: { name: 'ECDSA', hash: HASHES[bits] }, signatureLength }
  }
  return { importParams: { name: 'Ed25519' }, verifyParams: { name: 'Ed25519' } }
}

// Minimal DER reader: enough to pull SubjectPublicKeyInfo out of an X.509
// certificate and to wrap a PKCS#1 RSA key.
function readDer(bytes, offset) {
  const tag = bytes[offset]
  let length = bytes[offset + 1]
  let headerLength = 2

  if (length & 0x80) {
    const lengthBytes = length & 0x7f
    if (lengthBytes < 1 || lengthBytes > 4) throw new JwtError('The certificate is not valid DER.')
    length = 0
    for (let index = 0; index < lengthBytes; index += 1) length = length * 256 + bytes[offset + 2 + index]
    headerLength += lengthBytes
  }

  const start = offset + headerLength
  if (start + length > bytes.length) throw new JwtError('The certificate is truncated.')
  return { tag, offset, start, end: start + length, next: start + length }
}

function children(bytes, node) {
  const items = []
  let offset = node.start
  while (offset < node.end) {
    const child = readDer(bytes, offset)
    items.push(child)
    offset = child.next
  }
  return items
}

function spkiFromCertificate(der) {
  const certificate = readDer(der, 0)
  const [tbs] = children(der, certificate)
  const fields = children(der, tbs)
  const offset = fields[0]?.tag === 0xa0 ? 1 : 0 // optional [0] version
  const spki = fields[offset + 5]
  if (!spki || spki.tag !== 0x30) throw new JwtError('Could not find the public key inside this certificate.')
  return der.slice(spki.offset, spki.end)
}

function encodeDerLength(length) {
  if (length < 0x80) return [length]
  const bytes = []
  while (length > 0) {
    bytes.unshift(length & 0xff)
    length >>= 8
  }
  return [0x80 | bytes.length, ...bytes]
}

function derNode(tag, content) {
  return Uint8Array.from([tag, ...encodeDerLength(content.length), ...content])
}

function spkiFromPkcs1(pkcs1) {
  const rsaAlgorithm = Uint8Array.from([0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00])
  const bitString = derNode(0x03, Uint8Array.from([0x00, ...pkcs1]))
  return derNode(0x30, Uint8Array.from([...rsaAlgorithm, ...bitString]))
}

function pemToDer(pem, label) {
  const body = pem
    .replace(new RegExp(`-----BEGIN ${label}-----`), '')
    .replace(new RegExp(`-----END ${label}-----[\\s\\S]*`), '')
    .replace(/\s+/g, '')
  return base64UrlToBytes(body, 'key')
}

/** Parses a pasted public key: PEM (SPKI, PKCS#1, certificate), JWK, or JWKS. */
export function parsePublicKeyInput(text, kid) {
  const input = String(text ?? '').trim()

  if (/-----BEGIN (ENCRYPTED |RSA |EC )?PRIVATE KEY-----/.test(input)) {
    throw new JwtError('That is a private key. Paste the matching public key (or certificate) instead; a private key is never needed to verify.')
  }
  if (input.includes('-----BEGIN PUBLIC KEY-----')) return { format: 'spki', data: pemToDer(input, 'PUBLIC KEY') }
  if (input.includes('-----BEGIN RSA PUBLIC KEY-----')) return { format: 'spki', data: spkiFromPkcs1(pemToDer(input, 'RSA PUBLIC KEY')) }
  if (input.includes('-----BEGIN CERTIFICATE-----')) return { format: 'spki', data: spkiFromCertificate(pemToDer(input, 'CERTIFICATE')) }

  if (input.startsWith('{')) {
    let json
    try {
      json = JSON.parse(input)
    } catch {
      throw new JwtError('The key looks like JSON (JWK) but is not valid JSON.')
    }

    if (Array.isArray(json.keys)) {
      const candidates = json.keys.filter((key) => key && typeof key === 'object')
      const match = kid !== undefined ? candidates.find((key) => key.kid === kid) : candidates.length === 1 ? candidates[0] : null
      if (!match) {
        throw new JwtError(
          kid !== undefined
            ? `No key in this JWKS has "kid": ${JSON.stringify(kid)}.`
            : 'This JWKS has several keys and the token has no "kid"; paste the single key to use.',
        )
      }
      return { format: 'jwk', data: publicJwk(match) }
    }
    return { format: 'jwk', data: publicJwk(json) }
  }

  throw new JwtError('Paste a PEM public key ("-----BEGIN PUBLIC KEY-----"), a certificate, or a JWK / JWKS.')
}

function publicJwk(jwk) {
  if (jwk.d !== undefined) {
    throw new JwtError('That JWK contains a private part ("d"). Paste the public key only; it is all verification needs.')
  }
  // Drop fields that can make importKey refuse an otherwise fine key.
  const rest = { ...jwk }
  for (const field of ['key_ops', 'use', 'alg', 'ext']) delete rest[field]
  return rest
}

function secretToBytes(secret, encoding) {
  if (encoding === 'base64') {
    const compact = String(secret ?? '').replace(/\s+/g, '')
    return base64UrlToBytes(compact, 'secret')
  }
  return new TextEncoder().encode(String(secret ?? ''))
}

/**
 * Verifies a decoded JWS with a pasted secret or public key.
 * Returns { status: 'valid' | 'invalid' | 'error', message }.
 */
export async function verifyJwt(decoded, { key, secretEncoding = 'utf8' } = {}, subtle = globalThis.crypto?.subtle) {
  if (!decoded || decoded.kind !== 'jws') return { status: 'error', message: 'Only signed tokens (JWS) can be verified.' }
  if (!subtle) return { status: 'error', message: 'This browser does not provide Web Crypto here (it needs HTTPS or localhost).' }

  const alg = decoded.header.value.alg
  const keyKind = getKeyKind(alg)
  if (keyKind === 'none') return { status: 'invalid', message: 'Unsigned token ("alg": "none"): there is nothing to verify.' }
  if (!keyKind) return { status: 'error', message: `The algorithm ${JSON.stringify(alg)} is not supported for verification.` }
  if (!String(key ?? '').trim() && keyKind === 'public') return { status: 'error', message: 'Paste the public key.' }

  const [headerSegment, payloadSegment] = decoded.parts
  const signingInput = new TextEncoder().encode(`${headerSegment}.${payloadSegment}`)
  const signature = decoded.signature.bytes

  try {
    if (keyKind === 'secret') {
      const secretBytes = secretToBytes(key, secretEncoding)
      if (!secretBytes.length) return { status: 'error', message: 'Enter the shared secret.' }
      const cryptoKey = await subtle.importKey('raw', secretBytes, { name: 'HMAC', hash: HASHES[alg.slice(2)] }, false, ['verify'])
      const valid = await subtle.verify('HMAC', cryptoKey, signature, signingInput)
      return valid
        ? { status: 'valid', message: `Signature verified with ${alg} and this secret.` }
        : { status: 'invalid', message: 'Invalid signature: the secret is wrong or the token was changed.' }
    }

    const { importParams, verifyParams, signatureLength } = getAlgorithm(alg)
    if (signatureLength && signature.length !== signatureLength) {
      return { status: 'invalid', message: `An ${alg} signature must be ${signatureLength} bytes; this one is ${signature.length}.` }
    }
    const parsedKey = parsePublicKeyInput(key, decoded.header.value.kid)
    const cryptoKey = await subtle.importKey(parsedKey.format, parsedKey.data, importParams, false, ['verify'])
    const valid = await subtle.verify(verifyParams, cryptoKey, signature, signingInput)
    return valid
      ? { status: 'valid', message: `Signature verified with ${alg} and this public key.` }
      : { status: 'invalid', message: 'Invalid signature: this key did not sign the token, or the token was changed.' }
  } catch (error) {
    if (error instanceof JwtError) return { status: 'error', message: error.message }
    return {
      status: 'error',
      message: `The key could not be used for ${alg}: ${error?.message || 'unsupported or wrong key type'}.`,
    }
  }
}

/** Heuristic: an HMAC "secret" that is really a public key (alg confusion). */
export function looksLikePublicKey(text) {
  const value = String(text ?? '').trim()
  return /-----BEGIN [A-Z ]*(PUBLIC KEY|CERTIFICATE)-----/.test(value) || /^\{[\s\S]*"kty"\s*:/.test(value)
}
