// Converts an "MD File" note into a structured, text-selectable PDF.
//
// The Markdown source is tokenised with `marked` and every token is mapped to a
// pdfmake node (headings, paragraphs, nested/task lists, tables, code blocks,
// blockquotes, rules), so the exported document keeps the note's structure
// instead of being a screenshot of it. pdfmake itself (~2 MB with fonts) is
// only loaded on demand by createMarkdownPdfBlob(); the converter half of this
// module is pure and runs under Node for tests.
import { Lexer } from 'marked'

const PAGE_MARGINS = [48, 64, 48, 60]
const A4_WIDTH = 595.28
export const PDF_CONTENT_WIDTH = A4_WIDTH - PAGE_MARGINS[0] - PAGE_MARGINS[2]

const COLORS = {
  text: '#1e293b',
  heading: '#0f172a',
  muted: '#64748b',
  accent: '#2563eb',
  link: '#1d4ed8',
  rule: '#e2e8f0',
  inlineCode: '#9d174d',
  inlineCodeBackground: '#f1f5f9',
  codeText: '#0f172a',
  codeBackground: '#f8fafc',
  codeBorder: '#e2e8f0',
  quoteBackground: '#eff6ff',
  quoteBorder: '#60a5fa',
  quoteText: '#334155',
  tableHeaderBackground: '#e2e8f0',
  tableStripeBackground: '#f8fafc',
  tableBorder: '#cbd5e1',
  checkbox: '#475569',
}

// Courier is one of PDF's standard 14 fonts and only covers WinAnsi. Code that
// contains anything else (CJK, emoji, box drawing...) falls back to Roboto so
// characters are not silently dropped.
const MONO_FONT = 'Courier'
const MONO_SAFE_PATTERN = /^[\t\n\r\u0020-\u007e\u00a0-\u00ff]*$/
const TOC_MIN_HEADINGS = 4
const SAFE_LINK_PATTERN = /^(https?:|mailto:)/i
// The embedded Roboto font has no emoji glyphs; drop them (and the joiners /
// variation selectors that build emoji sequences) rather than print empty boxes.
const EMOJI_PATTERN =
  /\p{Emoji_Presentation}|\p{Extended_Pictographic}(?=\uFE0F)|\uFE0F|\u200D|\u20E3|\p{Emoji_Modifier}/gu

export function stripEmoji(value) {
  return String(value ?? '').replace(EMOJI_PATTERN, '')
}

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  copy: '©',
  reg: '®',
  trade: '™',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  laquo: '«',
  raquo: '»',
  bull: '•',
  middot: '·',
  times: '×',
  rarr: '→',
  larr: '←',
}

export function decodeHtmlEntities(value) {
  return String(value ?? '').replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (match, entity) => {
      if (entity[0] === '#') {
        const codePoint =
          entity[1] === 'x' || entity[1] === 'X'
            ? Number.parseInt(entity.slice(2), 16)
            : Number.parseInt(entity.slice(1), 10)

        if (
          Number.isInteger(codePoint) &&
          codePoint > 0 &&
          codePoint <= 0x10ffff &&
          (codePoint < 0xd800 || codePoint > 0xdfff)
        ) {
          return String.fromCodePoint(codePoint)
        }

        return match
      }

      return NAMED_ENTITIES[entity.toLowerCase()] ?? match
    },
  )
}

function stripHtml(value) {
  return decodeHtmlEntities(
    String(value ?? '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
      .replace(/<[^>]*>/g, ''),
  )
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function getSafePdfLink(href) {
  const value = String(href ?? '').trim()
  return SAFE_LINK_PATTERN.test(value) ? value : null
}

function getMonoFont(text) {
  return MONO_SAFE_PATTERN.test(text) ? MONO_FONT : undefined
}

function createRun(rawText, marks) {
  const text = stripEmoji(rawText)
  const node = { text }

  if (marks.bold) node.bold = true
  if (marks.italics) node.italics = true
  if (marks.strike) node.decoration = 'lineThrough'

  if (marks.code) {
    const font = getMonoFont(text)
    if (font) node.font = font
    node.color = COLORS.inlineCode
    node.background = COLORS.inlineCodeBackground
    node.fontSize = 9.5
  }

  if (marks.link) {
    node.link = marks.link
    node.color = COLORS.link
    if (!marks.strike) node.decoration = 'underline'
  }

  if (marks.color && !marks.link && !marks.code) node.color = marks.color

  return node
}

function inlineRuns(tokens = [], marks = {}) {
  const runs = []

  for (const token of tokens) {
    switch (token.type) {
      case 'strong':
        runs.push(...inlineRuns(token.tokens, { ...marks, bold: true }))
        break
      case 'em':
        runs.push(...inlineRuns(token.tokens, { ...marks, italics: true }))
        break
      case 'del':
        runs.push(...inlineRuns(token.tokens, { ...marks, strike: true }))
        break
      case 'codespan':
        runs.push(createRun(decodeHtmlEntities(token.text), { ...marks, code: true }))
        break
      case 'link': {
        const link = getSafePdfLink(token.href)
        runs.push(...inlineRuns(token.tokens, link ? { ...marks, link } : marks))
        break
      }
      case 'image': {
        // Remote images are never fetched: they would leak the reader's IP
        // and are blocked by the app's CSP anyway. Keep a readable marker.
        const link = getSafePdfLink(token.href)
        const label = `[Image: ${decodeHtmlEntities(token.text) || 'untitled'}]`
        runs.push(
          createRun(label, {
            ...marks,
            italics: true,
            color: COLORS.muted,
            ...(link ? { link } : {}),
          }),
        )
        break
      }
      case 'br':
        runs.push(createRun('\n', marks))
        break
      case 'escape':
        runs.push(createRun(token.text, marks))
        break
      case 'html': {
        const text = /^<br\s*\/?>$/i.test(token.text.trim())
          ? '\n'
          : stripHtml(token.text)
        if (text) runs.push(createRun(text, marks))
        break
      }
      case 'checkbox':
        // Rendered as a drawn box by the list item.
        break
      case 'text':
        if (token.tokens?.length) {
          runs.push(...inlineRuns(token.tokens, marks))
        } else {
          runs.push(
            createRun(decodeHtmlEntities(token.text).replace(/\n/g, ' '), marks),
          )
        }
        break
      default:
        if (token.tokens?.length) {
          runs.push(...inlineRuns(token.tokens, marks))
        } else if (token.text) {
          runs.push(createRun(decodeHtmlEntities(token.text), marks))
        }
    }
  }

  return runs
}

function plainText(tokens = []) {
  return inlineRuns(tokens)
    .map((run) => run.text)
    .join('')
    .trim()
}

function horizontalRule(color = COLORS.rule, lineWidth = 1, margin = [0, 6, 0, 12]) {
  return {
    canvas: [
      {
        type: 'line',
        x1: 0,
        y1: 0,
        x2: PDF_CONTENT_WIDTH,
        y2: 0,
        lineWidth,
        lineColor: color,
      },
    ],
    margin,
  }
}

function checkboxCanvas(checked) {
  const canvas = [
    {
      type: 'rect',
      x: 0,
      y: 2.5,
      w: 9,
      h: 9,
      r: 1.5,
      lineWidth: 1,
      lineColor: COLORS.checkbox,
      ...(checked ? { color: COLORS.accent } : {}),
    },
  ]

  if (checked) {
    canvas.push({
      type: 'polyline',
      points: [
        { x: 2, y: 7 },
        { x: 4, y: 9.2 },
        { x: 7.4, y: 4.6 },
      ],
      lineWidth: 1.4,
      lineColor: '#ffffff',
    })
  }

  return canvas
}

const codeBlockLayout = {
  hLineWidth: () => 0.75,
  vLineWidth: () => 0.75,
  hLineColor: () => COLORS.codeBorder,
  vLineColor: () => COLORS.codeBorder,
  fillColor: () => COLORS.codeBackground,
  paddingLeft: () => 10,
  paddingRight: () => 10,
  paddingTop: () => 8,
  paddingBottom: () => 8,
}

const blockquoteLayout = {
  hLineWidth: () => 0,
  vLineWidth: (index) => (index === 0 ? 3 : 0),
  vLineColor: () => COLORS.quoteBorder,
  fillColor: () => COLORS.quoteBackground,
  paddingLeft: () => 12,
  paddingRight: () => 10,
  paddingTop: () => 8,
  paddingBottom: () => 2,
}

const dataTableLayout = {
  hLineWidth: (index, node) =>
    index === 0 || index === node.table.body.length ? 0.75 : 0.5,
  vLineWidth: () => 0.5,
  hLineColor: () => COLORS.tableBorder,
  vLineColor: () => COLORS.tableBorder,
  fillColor: (rowIndex) => {
    if (rowIndex === 0) return COLORS.tableHeaderBackground
    return rowIndex % 2 === 0 ? COLORS.tableStripeBackground : null
  },
  paddingLeft: () => 6,
  paddingRight: () => 6,
  paddingTop: () => 4,
  paddingBottom: () => 4,
}

function codeBlock(token) {
  const code = stripEmoji(token.text).replace(/\t/g, '    ')
  const font = getMonoFont(code)
  const block = {
    table: {
      widths: ['*'],
      body: [
        [
          {
            text: code || ' ',
            ...(font ? { font } : {}),
            fontSize: 8.5,
            lineHeight: 1.25,
            color: COLORS.codeText,
            preserveLeadingSpaces: true,
          },
        ],
      ],
    },
    layout: codeBlockLayout,
  }
  const language = String(token.lang ?? '').trim().split(/\s+/)[0]

  if (!language) {
    return { ...block, margin: [0, 2, 0, 10] }
  }

  return {
    stack: [{ text: language.toUpperCase(), style: 'codeLabel' }, block],
    margin: [0, 2, 0, 10],
  }
}

function tableBlock(token) {
  const columnCount = token.header.length
  const cell = (source, isHeader) => ({
    text: inlineRuns(source.tokens),
    alignment: source.align ?? 'left',
    ...(isHeader ? { bold: true, color: COLORS.heading } : {}),
  })
  const body = [
    token.header.map((source) => cell(source, true)),
    ...token.rows.map((row) => {
      const cells = row.map((source) => cell(source, false))
      while (cells.length < columnCount) cells.push({ text: '' })
      return cells.slice(0, columnCount)
    }),
  ]

  return {
    table: {
      headerRows: 1,
      widths: Array.from({ length: columnCount }, () => '*'),
      body,
    },
    layout: dataTableLayout,
    fontSize: 9.5,
    margin: [0, 2, 0, 12],
  }
}

function listItem(item, context) {
  const nodes = blocksToPdf(
    item.tokens.filter((token) => token.type !== 'checkbox'),
    { ...context, inList: true },
  )
  const content = nodes.length === 1 ? nodes[0] : { stack: nodes }

  if (!item.task) {
    return content
  }

  return {
    columns: [
      { width: 13, canvas: checkboxCanvas(Boolean(item.checked)) },
      {
        width: '*',
        stack: [content],
        ...(item.checked ? { color: COLORS.muted } : {}),
      },
    ],
    columnGap: 2,
    listType: 'none',
  }
}

function listBlock(token, context) {
  const items = token.items.map((item) => listItem(item, context))
  const node = token.ordered ? { ol: items } : { ul: items }

  if (token.ordered && Number.isInteger(token.start) && token.start !== 1) {
    node.start = token.start
  }

  node.markerColor = COLORS.muted
  node.margin = context.inList ? [0, 2, 0, 2] : [0, 0, 0, 10]
  return node
}

function headingBlock(token, context) {
  const depth = Math.min(Math.max(token.depth, 1), 6)
  const text = {
    text: inlineRuns(token.tokens),
    style: `h${depth}`,
  }

  if (context.toc && depth <= 3) {
    text.tocItem = true
    text.tocMargin = [(depth - 1) * 14, 0, 0, 2]
  }

  if (depth <= 2) {
    return {
      stack: [
        text,
        horizontalRule(depth === 1 ? COLORS.accent : COLORS.rule, depth === 1 ? 1.2 : 0.75, [
          0,
          3,
          0,
          8,
        ]),
      ],
    }
  }

  return text
}

// Paragraphs up to this size are kept on the same page as the heading above
// them. Anything longer is allowed to flow so very long notes still paginate.
const KEEP_WITH_HEADING_MAX_CHARS = 600

function textLength(node) {
  if (typeof node?.text === 'string') return node.text.length
  if (Array.isArray(node?.text)) {
    return node.text.reduce((sum, run) => sum + String(run?.text ?? '').length, 0)
  }
  return Number.POSITIVE_INFINITY
}

function blocksToPdf(tokens = [], context = {}) {
  const nodes = []
  let headingIndex = -1

  for (const token of tokens) {
    const countBefore = nodes.length
    const previousHeadingIndex = headingIndex
    headingIndex = -1

    switch (token.type) {
      case 'space':
      case 'def':
        headingIndex = previousHeadingIndex
        break
      case 'heading':
        nodes.push(headingBlock(token, context))
        headingIndex = nodes.length - 1
        break
      case 'paragraph':
        nodes.push({
          text: inlineRuns(token.tokens),
          style: context.inList ? 'listParagraph' : 'paragraph',
        })
        break
      case 'text':
        nodes.push({
          text: token.tokens?.length
            ? inlineRuns(token.tokens)
            : decodeHtmlEntities(token.text),
          ...(context.inList ? { margin: [0, 0, 0, 2] } : { style: 'paragraph' }),
        })
        break
      case 'list':
        nodes.push(listBlock(token, context))
        break
      case 'code':
        nodes.push(codeBlock(token))
        break
      case 'blockquote':
        nodes.push({
          table: {
            widths: ['*'],
            body: [
              [
                {
                  stack: blocksToPdf(token.tokens, { ...context, inList: false }),
                  color: COLORS.quoteText,
                  italics: true,
                },
              ],
            ],
          },
          layout: blockquoteLayout,
          margin: [0, 2, 0, 12],
        })
        break
      case 'table':
        nodes.push(tableBlock(token))
        break
      case 'hr':
        nodes.push(horizontalRule(COLORS.rule, 1, [0, 8, 0, 14]))
        break
      case 'html': {
        const text = stripHtml(token.text)
        if (text) nodes.push({ text, style: 'paragraph' })
        break
      }
      default:
        if (token.tokens?.length) {
          nodes.push({ text: inlineRuns(token.tokens), style: 'paragraph' })
        } else if (token.text) {
          nodes.push({ text: decodeHtmlEntities(token.text), style: 'paragraph' })
        }
    }

    // Avoid orphaned headings at the bottom of a page without pdfmake's
    // pageBreakBefore hook, which re-lays out the whole document per break
    // and becomes very slow for long notes.
    if (
      previousHeadingIndex !== -1 &&
      nodes.length === countBefore + 1 &&
      token.type === 'paragraph' &&
      textLength(nodes[countBefore]) <= KEEP_WITH_HEADING_MAX_CHARS
    ) {
      const paragraph = nodes.pop()
      nodes[previousHeadingIndex] = {
        stack: [nodes[previousHeadingIndex], paragraph],
        unbreakable: true,
      }
    }
  }

  return nodes
}

export function lexMarkdown(markdown) {
  return new Lexer({ gfm: true, breaks: false }).lex(String(markdown ?? ''))
}

export function markdownToPdfContent(markdown, { toc = false } = {}) {
  return blocksToPdf(lexMarkdown(markdown), { toc })
}

function toDate(value) {
  if (!value) return null
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value
  if (typeof value.toDate === 'function') return value.toDate()
  if (typeof value.seconds === 'number') return new Date(value.seconds * 1000)

  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

function formatDate(date) {
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function getMarkdownPdfFileName(title) {
  const slug = String(title ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '')

  return `${slug || 'promana-note'}.pdf`
}

export function buildMarkdownPdfDefinition(note, { exportedAt = new Date() } = {}) {
  const tokens = lexMarkdown(note?.content)
  const firstHeading = tokens.find((token) => token.type !== 'space')
  const firstHeadingText =
    firstHeading?.type === 'heading' && firstHeading.depth === 1
      ? plainText(firstHeading.tokens)
      : ''
  const explicitTitle = String(note?.title ?? '').trim()
  const title = explicitTitle || firstHeadingText || 'Untitled note'

  // Avoid printing the same title twice when the Markdown starts with it.
  const bodyTokens =
    firstHeadingText && firstHeadingText.toLowerCase() === title.toLowerCase()
      ? tokens.filter((token) => token !== firstHeading)
      : tokens
  const headingCount = bodyTokens.filter(
    (token) => token.type === 'heading' && token.depth <= 3,
  ).length
  const toc = headingCount >= TOC_MIN_HEADINGS
  const body = blocksToPdf(bodyTokens, { toc })
  const tags = Array.isArray(note?.tags) ? note.tags.filter(Boolean) : []
  const updatedAt = toDate(note?.lastUpdatedAt)
  const exportedLabel = formatDate(exportedAt)
  const metaParts = [
    updatedAt ? `Updated ${formatDate(updatedAt)}` : null,
    `Exported ${exportedLabel}`,
  ].filter(Boolean)

  const content = [
    { text: 'MD FILE  ·  PROMANA NOTE', style: 'eyebrow' },
    { text: stripEmoji(title).trim() || 'Untitled note', style: 'documentTitle' },
    { text: metaParts.join('   ·   '), style: 'documentMeta' },
    ...(tags.length
      ? [
          {
            text: stripEmoji(tags.map((tag) => `#${tag}`).join('   ')),
            style: 'documentTags',
          },
        ]
      : []),
    horizontalRule(COLORS.accent, 2, [0, 10, 0, 18]),
  ]

  if (toc) {
    content.push({
      toc: {
        title: { text: 'Contents', style: 'tocTitle' },
        textStyle: { fontSize: 10, color: COLORS.text },
        numberStyle: { fontSize: 10, color: COLORS.muted },
      },
      margin: [0, 0, 0, 10],
    })
    content.push(horizontalRule(COLORS.rule, 0.75, [0, 0, 0, 16]))
  }

  content.push(
    ...(body.length
      ? body
      : [{ text: 'This note has no content yet.', italics: true, color: COLORS.muted }]),
  )

  return {
    pageSize: 'A4',
    pageMargins: PAGE_MARGINS,
    info: {
      title,
      author: 'ProMana',
      creator: 'ProMana',
      producer: 'ProMana',
      subject: 'Markdown note export',
      ...(tags.length ? { keywords: tags.join(', ') } : {}),
    },
    header: (currentPage) =>
      currentPage === 1
        ? null
        : {
            columns: [
              { text: stripEmoji(title).trim(), width: '*' },
              { text: 'ProMana', width: 'auto', alignment: 'right' },
            ],
            margin: [PAGE_MARGINS[0], 28, PAGE_MARGINS[2], 0],
            fontSize: 8,
            color: COLORS.muted,
          },
    footer: (currentPage, pageCount) => ({
      columns: [
        { text: `Exported from ProMana · ${exportedLabel}`, width: '*' },
        { text: `Page ${currentPage} of ${pageCount}`, width: 'auto', alignment: 'right' },
      ],
      margin: [PAGE_MARGINS[0], 24, PAGE_MARGINS[2], 0],
      fontSize: 8,
      color: COLORS.muted,
    }),
    content,
    defaultStyle: {
      font: 'Roboto',
      fontSize: 10.5,
      lineHeight: 1.35,
      color: COLORS.text,
    },
    styles: {
      eyebrow: { fontSize: 8, bold: true, color: COLORS.accent, characterSpacing: 1.2 },
      documentTitle: {
        fontSize: 24,
        bold: true,
        color: COLORS.heading,
        lineHeight: 1.15,
        margin: [0, 6, 0, 6],
      },
      documentMeta: { fontSize: 9, color: COLORS.muted },
      documentTags: { fontSize: 9, color: COLORS.accent, margin: [0, 4, 0, 0] },
      tocTitle: { fontSize: 13, bold: true, color: COLORS.heading, margin: [0, 0, 0, 8] },
      h1: { fontSize: 19, bold: true, color: COLORS.heading, margin: [0, 14, 0, 0] },
      h2: { fontSize: 15.5, bold: true, color: COLORS.heading, margin: [0, 12, 0, 0] },
      h3: { fontSize: 13, bold: true, color: COLORS.heading, margin: [0, 10, 0, 6] },
      h4: { fontSize: 11.5, bold: true, color: COLORS.heading, margin: [0, 8, 0, 4] },
      h5: { fontSize: 10.5, bold: true, color: COLORS.text, margin: [0, 8, 0, 4] },
      h6: {
        fontSize: 9.5,
        bold: true,
        color: COLORS.muted,
        characterSpacing: 0.6,
        margin: [0, 8, 0, 4],
      },
      paragraph: { margin: [0, 0, 0, 9] },
      listParagraph: { margin: [0, 0, 0, 4] },
      codeLabel: {
        fontSize: 7.5,
        bold: true,
        color: COLORS.muted,
        characterSpacing: 0.8,
        margin: [0, 0, 0, 3],
      },
    },
  }
}

let pdfMakePromise

async function loadPdfMake() {
  pdfMakePromise ??= (async () => {
    const [pdfMakeModule, vfsModule, courierModule] = await Promise.all([
      import('pdfmake/build/pdfmake.js'),
      import('pdfmake/build/vfs_fonts.js'),
      import('pdfmake/build/standard-fonts/Courier.js'),
    ])
    const pdfMake = pdfMakeModule.default ?? pdfMakeModule

    pdfMake.addVirtualFileSystem(vfsModule.default ?? vfsModule)
    pdfMake.addFontContainer(courierModule.default ?? courierModule)
    // Never let a document definition fetch remote resources.
    pdfMake.setUrlAccessPolicy(() => false)

    return pdfMake
  })().catch((error) => {
    pdfMakePromise = undefined
    throw error
  })

  return pdfMakePromise
}

export async function createMarkdownPdfBlob(note) {
  const pdfMake = await loadPdfMake()
  return pdfMake.createPdf(buildMarkdownPdfDefinition(note)).getBlob()
}
