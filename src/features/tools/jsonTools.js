// JSON engine for the Tools workspace.
//
// A small purpose-built parser is used instead of JSON.parse so that:
//  - number literals keep their exact source text (JSON.parse silently turns
//    IDs such as 1234567890123456789 into 1234567890123456800),
//  - every browser reports the same precise line/column for syntax errors,
//  - a lenient mode can accept comments and trailing commas (JSON pasted from
//    JS/JSONC config files) and emit strict JSON.
// Everything here runs locally in the browser; nothing is persisted.

const MAX_DEPTH = 2000
const NUMBER_PATTERN = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
const IDENTIFIER_PATTERN = /^[A-Za-z_$][\w$]*$/

export class JsonSyntaxError extends Error {
  constructor(message, source, position) {
    const { line, column } = getLineColumn(source, position)
    super(`${message} (line ${line}, column ${column})`)
    this.name = 'JsonSyntaxError'
    this.reason = message
    this.position = position
    this.line = line
    this.column = column
  }
}

export function getLineColumn(source, position) {
  let line = 1
  let lineStart = 0
  const end = Math.min(position, source.length)

  for (let index = 0; index < end; index += 1) {
    if (source.charCodeAt(index) === 10) {
      line += 1
      lineStart = index + 1
    }
  }

  return { line, column: end - lineStart + 1 }
}

/** Returns the offending line plus a caret marker, for error display. */
export function getErrorExcerpt(source, error) {
  if (!(error instanceof JsonSyntaxError)) return null
  const lines = source.split('\n')
  const text = (lines[error.line - 1] ?? '').replace(/\r$/, '')
  const start = Math.max(0, error.column - 60)
  const excerpt = text.slice(start, start + 120)
  const caret = `${' '.repeat(Math.max(0, error.column - 1 - start))}^`

  return { line: error.line, text: excerpt, caret }
}

function describeChar(char) {
  if (char === undefined) return 'end of input'
  if (char === '\n') return 'a line break'
  if (char === '\t') return 'a tab'
  return `'${char}'`
}

export function parseJson(source, { lenient = false } = {}) {
  const text = String(source ?? '')
  const warnings = []
  let index = 0

  function fail(message, position = index) {
    throw new JsonSyntaxError(message, text, position)
  }

  function skipWhitespace() {
    while (index < text.length) {
      const code = text.charCodeAt(index)

      if (code === 32 || code === 9 || code === 10 || code === 13) {
        index += 1
        continue
      }

      // Byte-order mark at the very start of a pasted/opened file.
      if (code === 0xfeff && index === 0) {
        index += 1
        continue
      }

      if (code === 47) {
        const next = text[index + 1]

        if (next !== '/' && next !== '*') {
          fail("Unexpected '/'")
        }

        if (!lenient) {
          fail('Comments are not allowed in strict JSON (enable lenient mode)')
        }

        if (next === '/') {
          const end = text.indexOf('\n', index)
          index = end === -1 ? text.length : end
        } else {
          const end = text.indexOf('*/', index + 2)
          if (end === -1) fail('Unterminated block comment')
          index = end + 2
        }
        continue
      }

      break
    }
  }

  function parseString() {
    const start = index
    index += 1

    while (true) {
      const code = text.charCodeAt(index)

      if (Number.isNaN(code)) {
        fail('Unterminated string', start)
      }

      if (code === 34) {
        index += 1
        break
      }

      if (code === 92) {
        const escape = text[index + 1]

        if (escape === 'u') {
          if (!/^[0-9a-fA-F]{4}$/.test(text.slice(index + 2, index + 6))) {
            fail('Invalid unicode escape, expected \\u followed by 4 hex digits')
          }
          index += 6
          continue
        }

        if (!'"\\/bfnrt'.includes(escape ?? '')) {
          fail(`Invalid escape sequence '\\${escape ?? ''}'`)
        }

        index += 2
        continue
      }

      if (code < 32) {
        fail(
          code === 10
            ? 'Line break inside a string (use \\n instead)'
            : 'Unescaped control character inside a string',
        )
      }

      index += 1
    }

    const raw = text.slice(start, index)
    return { type: 'string', raw, value: JSON.parse(raw) }
  }

  function parseNumber() {
    NUMBER_PATTERN.lastIndex = index
    const match = NUMBER_PATTERN.exec(text)

    if (!match) {
      fail(text[index] === '-' ? "Expected a digit after '-'" : 'Invalid number')
    }

    const raw = match[0]
    const next = text[index + raw.length]

    if (next !== undefined && /[0-9.eE+\-A-Za-z_]/.test(next)) {
      if (/^-?0$/.test(raw) && /[0-9]/.test(next)) {
        fail('Numbers cannot have leading zeros')
      }
      fail(`Invalid number '${raw}${next}'`, index + raw.length)
    }

    index += raw.length
    return { type: 'number', raw }
  }

  function parseLiteral() {
    for (const [word, node] of [
      ['true', { type: 'boolean', value: true }],
      ['false', { type: 'boolean', value: false }],
      ['null', { type: 'null' }],
    ]) {
      if (text.startsWith(word, index)) {
        index += word.length
        return node
      }
    }

    const word = /^[A-Za-z_$][\w$]*/.exec(text.slice(index, index + 40))?.[0]

    if (word) {
      if (['NaN', 'Infinity', 'undefined', 'True', 'False', 'None'].includes(word)) {
        fail(`'${word}' is not valid JSON`)
      }
      fail(`Unexpected word '${word}' (strings must be wrapped in double quotes)`)
    }

    fail(`Unexpected ${describeChar(text[index])}`)
  }

  function parseValue(depth) {
    if (depth > MAX_DEPTH) fail(`Nesting is deeper than ${MAX_DEPTH} levels`)
    skipWhitespace()
    const char = text[index]

    if (char === '{') return parseObject(depth)
    if (char === '[') return parseArray(depth)
    if (char === '"') return parseString()
    if (char === '-' || (char >= '0' && char <= '9')) return parseNumber()
    if (char === "'") fail('Strings must use double quotes, not single quotes')
    if (char === undefined) fail('Unexpected end of input, a value was expected')
    if (char === '}' || char === ']' || char === ',') {
      fail(`Unexpected ${describeChar(char)}, a value was expected`)
    }
    return parseLiteral()
  }

  function parseObject(depth) {
    const node = { type: 'object', entries: [] }
    const seenKeys = new Set()
    index += 1
    skipWhitespace()

    if (text[index] === '}') {
      index += 1
      return node
    }

    while (true) {
      skipWhitespace()

      if (text[index] !== '"') {
        if (text[index] === "'") fail('Property names must use double quotes')
        fail(`Expected a double-quoted property name but found ${describeChar(text[index])}`)
      }

      const keyStart = index
      const key = parseString()

      if (seenKeys.has(key.value)) {
        const { line, column } = getLineColumn(text, keyStart)
        warnings.push({
          message: `Duplicate key ${key.raw} (the last value wins)`,
          line,
          column,
        })
      }
      seenKeys.add(key.value)

      skipWhitespace()
      if (text[index] !== ':') {
        fail(`Expected ':' after property name but found ${describeChar(text[index])}`)
      }
      index += 1

      const value = parseValue(depth + 1)
      node.entries.push({ key: key.value, keyRaw: key.raw, value })
      skipWhitespace()

      if (text[index] === ',') {
        const commaPosition = index
        index += 1
        skipWhitespace()

        if (text[index] === '}') {
          if (!lenient) {
            fail('Trailing commas are not allowed in strict JSON (enable lenient mode)', commaPosition)
          }
          index += 1
          return node
        }
        continue
      }

      if (text[index] === '}') {
        index += 1
        return node
      }

      fail(`Expected ',' or '}' after property value but found ${describeChar(text[index])}`)
    }
  }

  function parseArray(depth) {
    const node = { type: 'array', items: [] }
    index += 1
    skipWhitespace()

    if (text[index] === ']') {
      index += 1
      return node
    }

    while (true) {
      node.items.push(parseValue(depth + 1))
      skipWhitespace()

      if (text[index] === ',') {
        const commaPosition = index
        index += 1
        skipWhitespace()

        if (text[index] === ']') {
          if (!lenient) {
            fail('Trailing commas are not allowed in strict JSON (enable lenient mode)', commaPosition)
          }
          index += 1
          return node
        }
        continue
      }

      if (text[index] === ']') {
        index += 1
        return node
      }

      fail(`Expected ',' or ']' after array item but found ${describeChar(text[index])}`)
    }
  }

  skipWhitespace()

  if (index >= text.length) {
    fail('Input is empty')
  }

  const ast = parseValue(0)
  skipWhitespace()

  if (index < text.length) {
    fail('Unexpected content after the JSON value (is there a missing comma or a second document?)')
  }

  return { ast, warnings }
}

/** Parses tool input into { status: 'empty' | 'ok' | 'error', ... } for the UI. */
export function parseJsonInput(source, lenient = false) {
  if (!String(source ?? '').trim()) return { status: 'empty' }

  try {
    const { ast, warnings } = parseJson(source, { lenient })
    return { status: 'ok', ast, warnings }
  } catch (error) {
    return {
      status: 'error',
      error,
      excerpt: error instanceof JsonSyntaxError ? getErrorExcerpt(source, error) : null,
    }
  }
}

// ---------- printing ----------

function sortedEntries(entries, sortKeys) {
  if (!sortKeys) return entries
  return [...entries].sort((left, right) =>
    left.key < right.key ? -1 : left.key > right.key ? 1 : 0,
  )
}

export function formatPath(parentPath, segment) {
  if (typeof segment === 'number') return `${parentPath}[${segment}]`
  return IDENTIFIER_PATTERN.test(segment)
    ? `${parentPath}.${segment}`
    : `${parentPath}[${JSON.stringify(segment)}]`
}

function scalarText(node) {
  if (node.type === 'string' || node.type === 'number') return node.raw
  if (node.type === 'boolean') return node.value ? 'true' : 'false'
  return 'null'
}

/**
 * Pretty-prints an AST into lines, each tagged with the JSON path of the value
 * it belongs to (used by JSON compare to highlight changed lines).
 */
export function printJsonLines(ast, { indent = 2, sortKeys = false } = {}) {
  const unit = indent === 'tab' ? '\t' : ' '.repeat(indent)
  const lines = []

  function emit(node, path, depth, prefix, suffix) {
    const pad = unit.repeat(depth)

    if (node.type === 'object') {
      if (!node.entries.length) {
        lines.push({ text: `${pad}${prefix}{}${suffix}`, path })
        return
      }
      lines.push({ text: `${pad}${prefix}{`, path })
      const entries = sortedEntries(node.entries, sortKeys)
      entries.forEach((entry, position) => {
        emit(
          entry.value,
          formatPath(path, entry.key),
          depth + 1,
          `${entry.keyRaw}: `,
          position < entries.length - 1 ? ',' : '',
        )
      })
      lines.push({ text: `${pad}}${suffix}`, path })
      return
    }

    if (node.type === 'array') {
      if (!node.items.length) {
        lines.push({ text: `${pad}${prefix}[]${suffix}`, path })
        return
      }
      lines.push({ text: `${pad}${prefix}[`, path })
      node.items.forEach((item, position) => {
        emit(
          item,
          formatPath(path, position),
          depth + 1,
          '',
          position < node.items.length - 1 ? ',' : '',
        )
      })
      lines.push({ text: `${pad}]${suffix}`, path })
      return
    }

    lines.push({ text: `${pad}${prefix}${scalarText(node)}${suffix}`, path })
  }

  emit(ast, '$', 0, '', '')
  return lines
}

export function printJson(ast, { indent = 2, sortKeys = false } = {}) {
  if (indent === 0) return minifyJson(ast, { sortKeys })
  return printJsonLines(ast, { indent, sortKeys })
    .map((line) => line.text)
    .join('\n')
}

export function minifyJson(ast, { sortKeys = false } = {}) {
  const parts = []

  function emit(node) {
    if (node.type === 'object') {
      parts.push('{')
      sortedEntries(node.entries, sortKeys).forEach((entry, position) => {
        if (position) parts.push(',')
        parts.push(entry.keyRaw, ':')
        emit(entry.value)
      })
      parts.push('}')
    } else if (node.type === 'array') {
      parts.push('[')
      node.items.forEach((item, position) => {
        if (position) parts.push(',')
        emit(item)
      })
      parts.push(']')
    } else {
      parts.push(scalarText(node))
    }
  }

  emit(ast)
  return parts.join('')
}

export function getJsonStats(ast) {
  let keys = 0
  let values = 0
  let maxDepth = 0

  function walk(node, depth) {
    values += 1
    maxDepth = Math.max(maxDepth, depth)
    if (node.type === 'object') {
      keys += node.entries.length
      node.entries.forEach((entry) => walk(entry.value, depth + 1))
    } else if (node.type === 'array') {
      node.items.forEach((item) => walk(item, depth + 1))
    }
  }

  walk(ast, 0)
  return { keys, values, maxDepth, rootType: ast.type }
}

// ---------- comparison ----------

function isIntegerLiteral(raw) {
  return /^-?\d+$/.test(raw)
}

export function numbersEqual(leftRaw, rightRaw) {
  if (leftRaw === rightRaw) return true

  if (isIntegerLiteral(leftRaw) && isIntegerLiteral(rightRaw)) {
    return BigInt(leftRaw) === BigInt(rightRaw)
  }

  return Number(leftRaw) === Number(rightRaw)
}

function lastValueByKey(entries) {
  const map = new Map()
  for (const entry of entries) map.set(entry.key, entry.value)
  return map
}

/**
 * Structural diff. Object key order never matters; array items are compared
 * by index. Numbers compare by value (1.0 equals 1) without losing precision.
 */
export function diffJson(left, right, { limit = 5000 } = {}) {
  const differences = []
  let truncated = false

  function push(difference) {
    if (differences.length >= limit) {
      truncated = true
      return
    }
    differences.push(difference)
  }

  function compare(a, b, path) {
    if (truncated) return

    if (a.type !== b.type) {
      push({ path, kind: 'changed', left: a, right: b, typeChanged: true })
      return
    }

    if (a.type === 'object') {
      const leftMap = lastValueByKey(a.entries)
      const rightMap = lastValueByKey(b.entries)

      for (const [key, value] of leftMap) {
        const childPath = formatPath(path, key)
        if (rightMap.has(key)) compare(value, rightMap.get(key), childPath)
        else push({ path: childPath, kind: 'removed', left: value })
      }
      for (const [key, value] of rightMap) {
        if (!leftMap.has(key)) push({ path: formatPath(path, key), kind: 'added', right: value })
      }
      return
    }

    if (a.type === 'array') {
      const shared = Math.min(a.items.length, b.items.length)
      for (let index = 0; index < shared; index += 1) {
        compare(a.items[index], b.items[index], formatPath(path, index))
      }
      for (let index = shared; index < a.items.length; index += 1) {
        push({ path: formatPath(path, index), kind: 'removed', left: a.items[index] })
      }
      for (let index = shared; index < b.items.length; index += 1) {
        push({ path: formatPath(path, index), kind: 'added', right: b.items[index] })
      }
      return
    }

    const equal =
      a.type === 'number'
        ? numbersEqual(a.raw, b.raw)
        : a.type === 'string'
          ? a.value === b.value
          : a.type === 'boolean'
            ? a.value === b.value
            : true

    if (!equal) push({ path, kind: 'changed', left: a, right: b })
  }

  compare(left, right, '$')
  return { differences, truncated }
}

export function previewJsonNode(node, maxLength = 120) {
  if (!node) return ''
  const text = minifyJson(node)
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text
}

/** True when `path` is `ancestor` itself or nested inside it. */
export function isPathWithin(path, ancestor) {
  if (path === ancestor) return true
  if (!path.startsWith(ancestor)) return false
  const next = path[ancestor.length]
  return next === '.' || next === '['
}
