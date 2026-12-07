// Password and passphrase generation for the Tools workspace.
//
// All randomness comes from the Web Crypto CSPRNG (crypto.getRandomValues),
// never Math.random, and every choice uses rejection sampling so no character
// or word is more likely than another. Strength figures are exact entropy of
// the generator settings, not a guess based on how the result looks.

export const CHARACTER_SETS = [
  { id: 'upper', label: 'A–Z', chars: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' },
  { id: 'lower', label: 'a–z', chars: 'abcdefghijklmnopqrstuvwxyz' },
  { id: 'digits', label: '0–9', chars: '0123456789' },
  { id: 'symbols', label: 'Symbols', chars: '!@#$%^&*()-_=+[]{};:,.<>/?~' },
]

/** Characters that are easy to confuse when read or typed. */
export const AMBIGUOUS_CHARACTERS = 'Il1|O0o'

export const PASSWORD_LIMITS = { minLength: 4, maxLength: 256, maxCount: 50 }
export const PASSPHRASE_LIMITS = { minWords: 3, maxWords: 20 }

export const DEFAULT_PASSWORD_OPTIONS = {
  length: 20,
  upper: true,
  lower: true,
  digits: true,
  symbols: true,
  symbolChars: CHARACTER_SETS[3].chars,
  excludeAmbiguous: false,
  exclude: '',
  requireEach: true,
}

export const DEFAULT_PASSPHRASE_OPTIONS = {
  wordCount: 6,
  separator: '-',
  capitalize: true,
  includeNumber: true,
}

export class PasswordOptionsError extends Error {
  constructor(message) {
    super(message)
    this.name = 'PasswordOptionsError'
  }
}

// ---------- randomness ----------

function defaultRandomValues(array) {
  if (!globalThis.crypto?.getRandomValues) {
    throw new PasswordOptionsError('This browser has no secure random number generator.')
  }
  return globalThis.crypto.getRandomValues(array)
}

/** Uniform integer in [0, max) using rejection sampling on 32-bit values. */
export function randomIndex(max, randomValues = defaultRandomValues) {
  if (!Number.isInteger(max) || max < 1 || max > 2 ** 32) throw new RangeError('max must be 1..2^32')
  if (max === 1) return 0

  const limit = 2 ** 32 - (2 ** 32 % max) // largest multiple of max
  const buffer = new Uint32Array(1)
  for (;;) {
    randomValues(buffer)
    if (buffer[0] < limit) return buffer[0] % max
  }
}

// ---------- big-number helpers ----------

/** log2 of a positive BigInt, accurate to well under 0.01 bits. */
export function log2BigInt(value) {
  if (value <= 0n) return -Infinity
  const bits = value.toString(2).length
  if (bits <= 53) return Math.log2(Number(value))
  const shift = BigInt(bits - 53)
  return Math.log2(Number(value >> shift)) + Number(shift)
}

// ---------- passwords ----------

function uniqueChars(text) {
  return [...new Set(Array.from(String(text ?? '')))].join('')
}

/**
 * Resolves the options into disjoint character groups. Each character belongs
 * to the first group that contains it, so custom symbols that repeat letters
 * or digits are not double-counted.
 */
export function buildCharacterGroups(options) {
  const excluded = new Set(
    Array.from(`${options.exclude ?? ''}${options.excludeAmbiguous ? AMBIGUOUS_CHARACTERS : ''}`),
  )
  const seen = new Set()
  const groups = []
  const notes = []

  for (const set of CHARACTER_SETS) {
    if (!options[set.id]) continue
    const source = set.id === 'symbols' ? uniqueChars(options.symbolChars).replace(/\s/g, '') : set.chars
    const chars = Array.from(source).filter((char) => !excluded.has(char) && !seen.has(char))
    chars.forEach((char) => seen.add(char))

    if (chars.length) groups.push({ id: set.id, label: set.label, chars: chars.join('') })
    else notes.push(`${set.label} is on, but every one of its characters is excluded.`)
  }

  return { groups, pool: groups.map((group) => group.chars).join(''), notes }
}

/**
 * Exact number of passwords the settings can produce. With requireEach, this
 * counts only strings containing every group (inclusion-exclusion).
 */
export function countPasswords(groups, length, requireEach) {
  const sizes = groups.map((group) => BigInt(Array.from(group.chars).length))
  const pool = sizes.reduce((sum, size) => sum + size, 0n)
  const exponent = BigInt(length)

  if (!requireEach || sizes.length <= 1) return pool ** exponent
  if (length < sizes.length) return 0n

  let total = 0n
  const subsetCount = 1 << sizes.length
  for (let mask = 0; mask < subsetCount; mask += 1) {
    let missing = 0n
    let bits = 0
    for (let index = 0; index < sizes.length; index += 1) {
      if (mask & (1 << index)) {
        missing += sizes[index]
        bits += 1
      }
    }
    const term = (pool - missing) ** exponent
    total += bits % 2 ? -term : term
  }
  return total
}

export function validatePasswordOptions(options) {
  const length = Number(options.length)
  if (!Number.isInteger(length) || length < PASSWORD_LIMITS.minLength || length > PASSWORD_LIMITS.maxLength) {
    throw new PasswordOptionsError(
      `Length must be a whole number from ${PASSWORD_LIMITS.minLength} to ${PASSWORD_LIMITS.maxLength}.`,
    )
  }

  const resolved = buildCharacterGroups(options)
  if (!resolved.groups.length) throw new PasswordOptionsError('Turn on at least one character type.')
  if (options.requireEach && length < resolved.groups.length) {
    throw new PasswordOptionsError(
      `A ${length}-character password cannot contain all ${resolved.groups.length} selected character types.`,
    )
  }
  return { ...resolved, length }
}

/**
 * Generates one password. "Require every type" regenerates the whole string
 * until it qualifies, which keeps every valid password equally likely
 * (inserting one forced character per type would not).
 */
export function generatePassword(options, randomValues = defaultRandomValues) {
  const { groups, pool, length } = validatePasswordOptions(options)
  const poolChars = Array.from(pool)

  for (let attempt = 0; attempt < 10_000; attempt += 1) {
    const chars = Array.from({ length }, () => poolChars[randomIndex(poolChars.length, randomValues)])
    if (!options.requireEach || groups.every((group) => chars.some((char) => group.chars.includes(char)))) {
      return chars.join('')
    }
  }
  throw new PasswordOptionsError('Could not satisfy every character type; add length or character types.')
}

export function getPasswordStats(options) {
  const { groups, pool, length, notes } = validatePasswordOptions(options)
  const combinations = countPasswords(groups, length, options.requireEach)
  return { bits: log2BigInt(combinations), poolSize: Array.from(pool).length, groups, notes }
}

// ---------- passphrases ----------

export const PASSPHRASE_SEPARATORS = [
  { value: '-', label: 'Hyphen (word-word)' },
  { value: ' ', label: 'Space (word word)' },
  { value: '.', label: 'Period (word.word)' },
  { value: '_', label: 'Underscore (word_word)' },
  { value: '', label: 'None (WordWord)' },
  { value: 'digit', label: 'Random digit (word4word)' },
]

function capitalizeWord(word) {
  return word.charAt(0).toUpperCase() + word.slice(1)
}

export function validatePassphraseOptions(options, wordlist) {
  const wordCount = Number(options.wordCount)
  if (!Number.isInteger(wordCount) || wordCount < PASSPHRASE_LIMITS.minWords || wordCount > PASSPHRASE_LIMITS.maxWords) {
    throw new PasswordOptionsError(
      `Use ${PASSPHRASE_LIMITS.minWords} to ${PASSPHRASE_LIMITS.maxWords} words.`,
    )
  }
  if (!wordlist?.length) throw new PasswordOptionsError('The word list is not loaded yet.')
  return wordCount
}

export function generatePassphrase(options, wordlist, randomValues = defaultRandomValues) {
  const wordCount = validatePassphraseOptions(options, wordlist)
  const words = Array.from({ length: wordCount }, () => {
    const word = wordlist[randomIndex(wordlist.length, randomValues)]
    return options.capitalize ? capitalizeWord(word) : word
  })

  if (options.includeNumber) {
    const index = randomIndex(wordCount, randomValues)
    words[index] += String(randomIndex(10, randomValues))
  }

  if (options.separator === 'digit') {
    return words.reduce((text, word, index) =>
      index ? `${text}${randomIndex(10, randomValues)}${word}` : word, '')
  }
  return words.join(options.separator ?? '-')
}

export function getPassphraseStats(options, wordlist) {
  const wordCount = validatePassphraseOptions(options, wordlist)
  let bits = wordCount * Math.log2(wordlist.length)
  if (options.includeNumber) bits += Math.log2(10 * wordCount)
  if (options.separator === 'digit') bits += (wordCount - 1) * Math.log2(10)
  return { bits, wordCount, listSize: wordlist.length }
}

// ---------- strength ----------

const STRENGTH_LEVELS = [
  { min: 0, label: 'Very weak', score: 0 },
  { min: 28, label: 'Weak', score: 1 },
  { min: 45, label: 'Fair', score: 2 },
  { min: 60, label: 'Strong', score: 3 },
  { min: 80, label: 'Very strong', score: 4 },
]

/** Offline attacker trying 10 billion guesses a second (fast hash, GPU rig). */
export const OFFLINE_GUESSES_PER_SECOND = 1e10
/** Online attacker limited to 100 guesses a second by the service. */
export const ONLINE_GUESSES_PER_SECOND = 100

export function formatCrackTime(seconds) {
  if (!Number.isFinite(seconds)) return 'longer than the age of the universe'
  if (seconds < 1) return 'instantly'

  const units = [
    ['year', 31_557_600],
    ['day', 86_400],
    ['hour', 3600],
    ['minute', 60],
    ['second', 1],
  ]
  if (seconds >= 31_557_600 * 1e9) {
    const years = seconds / 31_557_600
    if (years >= 1.4e10) return 'longer than the age of the universe'
    return `${Math.round(years / 1e9)} billion years`
  }
  if (seconds >= 31_557_600 * 1e6) return `${Math.round(seconds / 31_557_600 / 1e6)} million years`
  if (seconds >= 31_557_600 * 1000) return `${Math.round(seconds / 31_557_600 / 1000)} thousand years`

  for (const [unit, size] of units) {
    if (seconds >= size) {
      const value = Math.round(seconds / size)
      return `${value} ${unit}${value === 1 ? '' : 's'}`
    }
  }
  return 'instantly'
}

/** Average time to guess: half the search space at the given rate. */
export function estimateCrackSeconds(bits, guessesPerSecond) {
  return 2 ** (bits - 1) / guessesPerSecond
}

export function describeStrength(bits) {
  const level = [...STRENGTH_LEVELS].reverse().find((candidate) => bits >= candidate.min) ?? STRENGTH_LEVELS[0]
  return {
    ...level,
    bits,
    offline: formatCrackTime(estimateCrackSeconds(bits, OFFLINE_GUESSES_PER_SECOND)),
    online: formatCrackTime(estimateCrackSeconds(bits, ONLINE_GUESSES_PER_SECOND)),
  }
}
