// Plain-text formatter for the Tools workspace: a fixed pipeline of
// line-oriented clean-up steps, case conversion, sorting and quoting/joining.

export const TEXT_CASE_OPTIONS = [
  { value: 'none', label: 'Keep case' },
  { value: 'upper', label: 'UPPER CASE' },
  { value: 'lower', label: 'lower case' },
  { value: 'title', label: 'Title Case' },
  { value: 'sentence', label: 'Sentence case' },
  { value: 'camel', label: 'camelCase' },
  { value: 'pascal', label: 'PascalCase' },
  { value: 'snake', label: 'snake_case' },
  { value: 'constant', label: 'CONSTANT_CASE' },
  { value: 'kebab', label: 'kebab-case' },
]

export const TEXT_SORT_OPTIONS = [
  { value: 'none', label: 'Keep order' },
  { value: 'asc', label: 'A → Z' },
  { value: 'desc', label: 'Z → A' },
  { value: 'natural', label: 'Natural (item2 < item10)' },
  { value: 'length', label: 'By length' },
  { value: 'reverse', label: 'Reverse lines' },
]

export const TEXT_QUOTE_OPTIONS = [
  { value: 'none', label: 'No quotes' },
  { value: 'single', label: "'single' (SQL-escaped)" },
  { value: 'double', label: '"double" (JSON-escaped)' },
  { value: 'backtick', label: '`backtick`' },
]

export const TEXT_JOIN_OPTIONS = [
  { value: 'newline', label: 'One per line' },
  { value: 'comma-space', label: 'Comma + space' },
  { value: 'comma', label: 'Comma' },
  { value: 'space', label: 'Space' },
  { value: 'tab', label: 'Tab' },
  { value: 'pipe', label: 'Pipe ( | )' },
]

const JOIN_SEPARATORS = {
  newline: '\n',
  'comma-space': ', ',
  comma: ',',
  space: ' ',
  tab: '\t',
  pipe: ' | ',
}

export const DEFAULT_TEXT_OPTIONS = {
  trimLines: true,
  collapseSpaces: false,
  removeEmptyLines: false,
  collapseEmptyLines: true,
  removeDuplicates: false,
  tabsToSpaces: 'keep',
  caseMode: 'none',
  sort: 'none',
  quote: 'none',
  join: 'newline',
  linePrefix: '',
  lineSuffix: '',
  wrapBefore: '',
  wrapAfter: '',
  lineEnding: 'lf',
}

export const TEXT_PRESETS = [
  {
    id: 'cleanup',
    label: 'Clean up',
    options: { trimLines: true, collapseSpaces: true, collapseEmptyLines: true },
  },
  {
    id: 'unique',
    label: 'Unique sorted list',
    options: {
      trimLines: true,
      removeEmptyLines: true,
      removeDuplicates: true,
      sort: 'natural',
    },
  },
  {
    id: 'sql-in',
    label: "SQL IN ('a', 'b')",
    options: {
      trimLines: true,
      removeEmptyLines: true,
      removeDuplicates: true,
      quote: 'single',
      join: 'comma-space',
      wrapBefore: '(',
      wrapAfter: ')',
    },
  },
  {
    id: 'json-array',
    label: 'JSON array',
    options: {
      trimLines: true,
      removeEmptyLines: true,
      quote: 'double',
      join: 'comma-space',
      wrapBefore: '[',
      wrapAfter: ']',
    },
  },
]

function splitWords(line) {
  return line
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
}

function capitalize(word) {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
}

export function convertCase(line, mode) {
  switch (mode) {
    case 'upper':
      return line.toUpperCase()
    case 'lower':
      return line.toLowerCase()
    case 'title':
      return line.toLowerCase().replace(/(^|[\s\-_/([{"'])(\p{L})/gu, (match, before, letter) =>
        `${before}${letter.toUpperCase()}`,
      )
    case 'sentence': {
      const lower = line.toLowerCase()
      return lower.replace(/(^\s*\p{L})|([.!?]\s+\p{L})/gu, (match) => match.toUpperCase())
    }
    case 'camel': {
      const words = splitWords(line)
      return words
        .map((word, index) => (index === 0 ? word.toLowerCase() : capitalize(word)))
        .join('')
    }
    case 'pascal':
      return splitWords(line).map(capitalize).join('')
    case 'snake':
      return splitWords(line).map((word) => word.toLowerCase()).join('_')
    case 'constant':
      return splitWords(line).map((word) => word.toUpperCase()).join('_')
    case 'kebab':
      return splitWords(line).map((word) => word.toLowerCase()).join('-')
    default:
      return line
  }
}

function quoteLine(line, mode) {
  if (mode === 'single') return `'${line.replace(/'/g, "''")}'`
  if (mode === 'double') return JSON.stringify(line)
  if (mode === 'backtick') return `\`${line.replace(/`/g, '``')}\``
  return line
}

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function sortLines(lines, mode) {
  if (mode === 'asc') return [...lines].sort((a, b) => a.localeCompare(b))
  if (mode === 'desc') return [...lines].sort((a, b) => b.localeCompare(a))
  if (mode === 'natural') return [...lines].sort(naturalCollator.compare)
  if (mode === 'length') {
    return [...lines].sort((a, b) => a.length - b.length || a.localeCompare(b))
  }
  if (mode === 'reverse') return [...lines].reverse()
  return lines
}

export function formatText(input, overrides = {}) {
  const options = { ...DEFAULT_TEXT_OPTIONS, ...overrides }
  let lines = String(input ?? '').replace(/\r\n?/g, '\n').split('\n')

  if (options.tabsToSpaces === '2' || options.tabsToSpaces === '4') {
    const spaces = ' '.repeat(Number(options.tabsToSpaces))
    lines = lines.map((line) => line.replace(/\t/g, spaces))
  } else if (options.tabsToSpaces === 'spaces-to-tabs') {
    lines = lines.map((line) =>
      line.replace(/^( {2,})/, (indent) => '\t'.repeat(Math.floor(indent.length / 4)) + ' '.repeat(indent.length % 4)),
    )
  }

  if (options.trimLines) lines = lines.map((line) => line.trim())
  if (options.collapseSpaces) {
    lines = lines.map((line) => line.replace(/(\S)[ \t]{2,}/g, '$1 '))
  }
  if (options.caseMode !== 'none') {
    lines = lines.map((line) => convertCase(line, options.caseMode))
  }

  if (options.removeEmptyLines) {
    lines = lines.filter((line) => line.trim() !== '')
  } else if (options.collapseEmptyLines) {
    lines = lines.filter(
      (line, index) => line.trim() !== '' || (index > 0 && lines[index - 1].trim() !== ''),
    )
    while (lines.length && lines[0].trim() === '') lines.shift()
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop()
  }

  if (options.removeDuplicates) {
    const seen = new Set()
    lines = lines.filter((line) => {
      if (seen.has(line)) return false
      seen.add(line)
      return true
    })
  }

  lines = sortLines(lines, options.sort)

  if (options.quote !== 'none' || options.linePrefix || options.lineSuffix) {
    lines = lines.map(
      (line) => `${options.linePrefix}${quoteLine(line, options.quote)}${options.lineSuffix}`,
    )
  }

  const separator = JOIN_SEPARATORS[options.join] ?? '\n'
  let output = lines.join(separator)

  if (options.wrapBefore || options.wrapAfter) {
    output = `${options.wrapBefore}${output}${options.wrapAfter}`
  }

  if (options.lineEnding === 'crlf') output = output.replace(/\n/g, '\r\n')

  return output
}

export function getTextStats(text) {
  const value = String(text ?? '')
  const trimmed = value.trim()

  return {
    characters: value.length,
    charactersNoSpaces: value.replace(/\s/g, '').length,
    words: trimmed ? trimmed.split(/\s+/).length : 0,
    lines: value ? value.split(/\r\n|\r|\n/).length : 0,
    bytes: new TextEncoder().encode(value).length,
  }
}
