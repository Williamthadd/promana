// SQL helpers for the Tools workspace. Formatting is delegated to
// `sql-formatter` (loaded lazily, it is large); minification is a small
// scanner that never touches string literals, quoted identifiers or hints.

export const SQL_DIALECTS = [
  { value: 'sql', label: 'Standard SQL' },
  { value: 'postgresql', label: 'PostgreSQL' },
  { value: 'mysql', label: 'MySQL' },
  { value: 'mariadb', label: 'MariaDB' },
  { value: 'sqlite', label: 'SQLite' },
  { value: 'transactsql', label: 'SQL Server (T-SQL)' },
  { value: 'plsql', label: 'Oracle PL/SQL' },
  { value: 'bigquery', label: 'BigQuery' },
  { value: 'snowflake', label: 'Snowflake' },
  { value: 'redshift', label: 'Amazon Redshift' },
  { value: 'trino', label: 'Trino / Presto' },
  { value: 'spark', label: 'Spark SQL' },
  { value: 'hive', label: 'Hive' },
  { value: 'clickhouse', label: 'ClickHouse' },
  { value: 'duckdb', label: 'DuckDB' },
  { value: 'db2', label: 'IBM Db2' },
  { value: 'singlestoredb', label: 'SingleStoreDB' },
  { value: 'tidb', label: 'TiDB' },
  { value: 'n1ql', label: 'Couchbase N1QL' },
]

const BACKSLASH_ESCAPE_DIALECTS = new Set([
  'mysql',
  'mariadb',
  'bigquery',
  'spark',
  'hive',
  'singlestoredb',
  'tidb',
  'clickhouse',
])

export const DEFAULT_SQL_OPTIONS = {
  language: 'postgresql',
  keywordCase: 'upper',
  functionCase: 'preserve',
  dataTypeCase: 'preserve',
  indent: '2',
  indentStyle: 'standard',
  logicalOperatorNewline: 'before',
  linesBetweenQueries: '1',
  denseOperators: false,
  newlineBeforeSemicolon: false,
}

let formatterPromise

export function loadSqlFormatter() {
  formatterPromise ??= import('sql-formatter').catch((error) => {
    formatterPromise = undefined
    throw error
  })
  return formatterPromise
}

export function formatSqlWith(formatter, sql, overrides = {}) {
  const options = { ...DEFAULT_SQL_OPTIONS, ...overrides }

  return formatter.format(sql, {
    language: options.language,
    keywordCase: options.keywordCase,
    functionCase: options.functionCase,
    dataTypeCase: options.dataTypeCase,
    tabWidth: options.indent === 'tab' ? 2 : Number(options.indent),
    useTabs: options.indent === 'tab',
    indentStyle: options.indentStyle,
    logicalOperatorNewline: options.logicalOperatorNewline,
    linesBetweenQueries: Number(options.linesBetweenQueries),
    denseOperators: options.denseOperators,
    newlineBeforeSemicolon: options.newlineBeforeSemicolon,
  })
}

/**
 * Collapses a query onto one line: comments are dropped (except optimizer
 * hints like `/*+ INDEX(...) *\/` and MySQL `/*! ... *\/`), whitespace runs
 * become a single space, and quoted text is copied verbatim.
 */
export function minifySql(sql, { language = 'sql' } = {}) {
  const text = String(sql ?? '')
  const backslashEscapes = BACKSLASH_ESCAPE_DIALECTS.has(language)
  // MySQL-family `# comment` lines; elsewhere `#` is meaningful (T-SQL temp tables).
  const hashComments = language === 'mysql' || language === 'mariadb'
  let output = ''
  let pendingSpace = false
  let index = 0

  function append(token) {
    if (pendingSpace && output && !/[(,\s]$/.test(output)) {
      output += ' '
    }
    pendingSpace = false
    output += token
  }

  function readQuoted(open, close) {
    const start = index
    index += 1

    while (index < text.length) {
      const char = text[index]

      if (backslashEscapes && char === '\\' && open !== '[') {
        index += 2
        continue
      }

      if (char === close) {
        if (text[index + 1] === close) {
          index += 2
          continue
        }
        index += 1
        break
      }

      index += 1
    }

    return text.slice(start, index)
  }

  while (index < text.length) {
    const char = text[index]

    if (/\s/.test(char)) {
      pendingSpace = true
      index += 1
      continue
    }

    if ((char === '-' && text[index + 1] === '-') || (char === '#' && hashComments)) {
      const end = text.indexOf('\n', index)
      index = end === -1 ? text.length : end
      pendingSpace = true
      continue
    }

    if (char === '/' && text[index + 1] === '*') {
      const end = text.indexOf('*/', index + 2)
      const stop = end === -1 ? text.length : end + 2
      const comment = text.slice(index, stop)
      index = stop

      if (comment.startsWith('/*+') || comment.startsWith('/*!')) {
        append(comment)
      } else {
        pendingSpace = true
      }
      continue
    }

    if (char === "'" || char === '"' || char === '`') {
      append(readQuoted(char, char))
      continue
    }

    if (char === '[') {
      append(readQuoted('[', ']'))
      continue
    }

    if (char === '$') {
      const tag = /^\$[A-Za-z_]*\$/.exec(text.slice(index, index + 64))?.[0]
      if (tag) {
        const end = text.indexOf(tag, index + tag.length)
        const stop = end === -1 ? text.length : end + tag.length
        append(text.slice(index, stop))
        index = stop
        continue
      }
    }

    if (char === '(') {
      append('(')
      index += 1
      continue
    }

    if (char === ')' || char === ',' || char === ';') {
      // No space is needed before closing punctuation.
      pendingSpace = false
      output += char
      index += 1
      continue
    }

    let end = index + 1
    while (end < text.length && !/[\s(),;'"`[]/.test(text[end]) && !text.startsWith('--', end) && !text.startsWith('/*', end)) {
      end += 1
    }
    append(text.slice(index, end))
    index = end
  }

  return output.trim()
}

export function getSqlErrorMessage(error) {
  const message = String(error?.message ?? error ?? 'Unable to format this SQL.')
  return message.split('\n').slice(0, 6).join('\n')
}
