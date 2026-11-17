// Markdown → PDF conversion for "MD File" notes. Exercises the pure converter
// and renders one real PDF through pdfmake to catch font / API regressions.
import assert from 'node:assert/strict'
import test from 'node:test'
import { Buffer } from 'node:buffer'
import {
  buildMarkdownPdfDefinition,
  createMarkdownPdfBlob,
  decodeHtmlEntities,
  getMarkdownPdfFileName,
  getSafePdfLink,
  markdownToPdfContent,
  stripEmoji,
} from '../src/utils/markdownPdf.js'
import {
  getNoteTypeLabel,
  isMarkdownNoteType,
  normalizeNoteType,
} from '../src/constants/noteOptions.js'

const SAMPLE = `# Runbook

Intro with **bold**, *italic*, \`code\` and [docs](https://example.com).

## Checklist

- [x] Done item
- [ ] Open item
  1. Nested step

| Env | Replicas |
|:----|---:|
| prod | 3 |

> Quoted *text*

\`\`\`bash
npm run build
\`\`\`

---
`

function collectText(node) {
  if (node == null) return ''
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(collectText).join('')
  return [node.text, node.stack, node.ul, node.ol, node.columns, node.table?.body]
    .map(collectText)
    .join('')
}

test('MD File is a first-class note type', () => {
  assert.equal(normalizeNoteType('markdown'), 'markdown')
  assert.equal(normalizeNoteType('MARKDOWN'), 'markdown')
  assert.equal(getNoteTypeLabel('markdown'), 'MD File')
  assert.equal(isMarkdownNoteType('markdown'), true)
  assert.equal(isMarkdownNoteType('text'), false)
})

test('markdown blocks map to structured pdf nodes', () => {
  const content = markdownToPdfContent(SAMPLE)
  // A heading and the short paragraph after it are kept on the same page.
  const intro = content[0]
  assert.equal(intro.unbreakable, true)
  const h1 = intro.stack[0]
  assert.equal(h1.stack[0].style, 'h1')

  const paragraph = intro.stack[1]
  assert.equal(paragraph.style, 'paragraph')
  assert.ok(paragraph.text.some((run) => run.text === 'bold' && run.bold))
  assert.ok(paragraph.text.some((run) => run.text === 'italic' && run.italics))
  assert.ok(paragraph.text.some((run) => run.text === 'code' && run.font === 'Courier'))
  assert.ok(
    paragraph.text.some((run) => run.text === 'docs' && run.link === 'https://example.com'),
  )

  const list = content.find((node) => node.ul)
  assert.equal(list.ul.length, 2)
  assert.equal(list.ul[0].listType, 'none', 'task items replace the bullet with a checkbox')
  assert.ok(list.ul[0].columns[0].canvas.some((shape) => shape.type === 'polyline'))
  assert.ok(!list.ul[1].columns[0].canvas.some((shape) => shape.type === 'polyline'))
  assert.ok(collectText(list.ul[1]).includes('Nested step'))

  const table = content.find((node) => node.table?.headerRows === 1)
  assert.equal(table.table.body.length, 2)
  assert.equal(table.table.body[0][0].bold, true)
  assert.equal(table.table.body[1][1].alignment, 'right')

  const code = content.find((node) => node.stack?.[0]?.style === 'codeLabel')
  assert.equal(code.stack[0].text, 'BASH')
  assert.equal(code.stack[1].table.body[0][0].text, 'npm run build')
  assert.equal(code.stack[1].table.body[0][0].preserveLeadingSpaces, true)

  assert.ok(content.some((node) => node.canvas?.[0]?.type === 'line'), 'hr rendered')
})

test('unsafe links and remote images are never active in the pdf', () => {
  assert.equal(getSafePdfLink('javascript:alert(1)'), null)
  assert.equal(getSafePdfLink('data:text/html,hi'), null)
  assert.equal(getSafePdfLink('mailto:a@b.co'), 'mailto:a@b.co')

  const content = markdownToPdfContent(
    '[x](javascript:alert(1)) ![logo](https://example.com/logo.png)',
  )
  const runs = content[0].text
  assert.ok(runs.every((run) => !String(run.link ?? '').startsWith('javascript')))
  assert.ok(runs.some((run) => run.text === '[Image: logo]'))
  assert.ok(!JSON.stringify(content).includes('"image"'), 'no pdfmake image nodes')
})

test('entities, html and emoji are cleaned for the bundled fonts', () => {
  assert.equal(decodeHtmlEntities('AT&amp;T &lt;b&gt; &#169; &#x2014;'), 'AT&T <b> © —')
  assert.equal(stripEmoji('Ship it 🚀 ✅ ⚠️ © ™'), 'Ship it    © ™')

  const content = markdownToPdfContent('<!-- secret -->\n<div>Raw <b>html</b></div>')
  assert.equal(collectText(content), 'Raw html')
})

test('document definition adds title block, toc and dedupes a matching h1', () => {
  const definition = buildMarkdownPdfDefinition({
    title: 'Runbook',
    content: '# Runbook\n## A\n## B\n### C\n## D',
    tags: ['ops'],
  })
  const titles = definition.content.filter((node) => node.style === 'documentTitle')
  assert.equal(titles.length, 1)
  assert.equal(titles[0].text, 'Runbook')
  assert.ok(definition.content.some((node) => node.toc), 'toc for 4+ headings')
  assert.ok(!collectText(definition.content.slice(5)).includes('Runbook'), 'h1 deduped')
  assert.equal(definition.info.title, 'Runbook')
  assert.equal(definition.info.keywords, 'ops')

  const untitled = buildMarkdownPdfDefinition({ content: '# From heading\ntext' })
  assert.equal(untitled.info.title, 'From heading')
  assert.ok(!untitled.content.some((node) => node.toc), 'no toc for short notes')
})

test('pdf file names are safe slugs', () => {
  assert.equal(getMarkdownPdfFileName('Café Release / Notes v2!'), 'cafe-release-notes-v2.pdf')
  assert.equal(getMarkdownPdfFileName('../../etc/passwd'), 'etc-passwd.pdf')
  assert.equal(getMarkdownPdfFileName(''), 'promana-note.pdf')
  assert.equal(getMarkdownPdfFileName('🚀'), 'promana-note.pdf')
})

test('renders a real pdf with embedded fonts', async () => {
  const blob = await createMarkdownPdfBlob({
    title: 'Render check',
    content: `${SAMPLE}\n\`日本語\` 🚀`,
    tags: ['test'],
  })
  const header = Buffer.from(await blob.slice(0, 5).arrayBuffer()).toString('latin1')
  assert.equal(blob.type, 'application/pdf')
  assert.equal(header, '%PDF-')
  assert.ok(blob.size > 10_000)
})

test('long paragraphs are not glued to their heading', () => {
  const content = markdownToPdfContent(`## Title\n\n${'word '.repeat(400)}`)
  assert.equal(content.length, 2)
  assert.ok(!content[0].unbreakable)
})

test('very long notes paginate without crashing', async () => {
  // Regression: a pdfmake 0.2-style pageBreakBefore hook crashed under 0.3
  // as soon as a heading landed near the bottom of a page.
  let markdown = '# Handbook\n\n'
  for (let index = 1; index <= 120; index += 1) {
    markdown += `## Section ${index}\n\nIntro ${index}. ${'Filler text. '.repeat(index % 9 * 5)}\n\n`
    markdown += `### Details ${index}\n\n- one\n- [x] two\n\n`
    if (index % 6 === 0) {
      markdown += '```js\n' + 'const value = 1\n'.repeat(15) + '```\n\n'
    }
  }
  markdown += '## Big table\n\n| k | v |\n|---|---|\n'
  markdown += Array.from({ length: 150 }, (_, row) => `| ${row} | ${'cell '.repeat(row % 25)} |`).join('\n')
  markdown += '\n\n## Big code\n\n```\n' + 'x = 1\n'.repeat(300) + '```\n'

  const blob = await createMarkdownPdfBlob({ title: 'Handbook', content: markdown })
  const pdf = Buffer.from(await blob.arrayBuffer()).toString('latin1')
  const pageCount = (pdf.match(/\/Type \/Page\b/g) ?? []).length
  assert.ok(pageCount > 20, `expected a long document, got ${pageCount} pages`)
})
