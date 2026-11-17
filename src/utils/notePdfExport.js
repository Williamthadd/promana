// Browser actions for "MD File" notes: open the generated PDF in a separate
// tab of the same browser, or download it. The heavy converter/pdfmake code
// is loaded lazily the first time either action is used.

const PREVIEW_URL_LIFETIME_MS = 60_000
const DOWNLOAD_URL_LIFETIME_MS = 30_000

export class PdfPopupBlockedError extends Error {
  constructor() {
    super('The browser blocked the PDF preview window.')
    this.name = 'PdfPopupBlockedError'
  }
}

async function createPdf(note) {
  const { createMarkdownPdfBlob, getMarkdownPdfFileName } = await import(
    './markdownPdf.js'
  )
  const blob = await createMarkdownPdfBlob(note)

  return { blob, fileName: getMarkdownPdfFileName(note?.title) }
}

function renderPreviewPlaceholder(previewWindow) {
  try {
    const { document: previewDocument } = previewWindow
    previewDocument.title = 'Preparing PDF… · ProMana'

    const message = previewDocument.createElement('p')
    message.textContent = 'Preparing your PDF…'
    Object.assign(message.style, {
      margin: '0',
      font: '600 15px system-ui, -apple-system, Segoe UI, sans-serif',
      color: '#475569',
    })
    Object.assign(previewDocument.body.style, {
      margin: '0',
      minHeight: '100vh',
      display: 'grid',
      placeItems: 'center',
      background: '#f8fafc',
    })
    previewDocument.body.replaceChildren(message)
  } catch {
    // Cosmetic only; the PDF still loads into the window.
  }
}

/**
 * Opens the note as a PDF in a new tab. Must be called synchronously from a
 * user gesture (click) so the browser allows the window to open.
 */
export async function openNotePdfPreview(note) {
  const previewWindow = window.open('', '_blank')

  if (!previewWindow) {
    throw new PdfPopupBlockedError()
  }

  try {
    previewWindow.opener = null
  } catch {
    // Ignore: some browsers make `opener` read-only.
  }

  renderPreviewPlaceholder(previewWindow)

  try {
    const { blob } = await createPdf(note)
    const url = URL.createObjectURL(blob)

    previewWindow.location.replace(url)
    // The viewer reads the whole blob on load, so the URL (and the note
    // content it exposes) only needs to live briefly.
    window.setTimeout(() => URL.revokeObjectURL(url), PREVIEW_URL_LIFETIME_MS)
  } catch (error) {
    try {
      previewWindow.close()
    } catch {
      // Window may already be closed by the user.
    }
    throw error
  }
}

export async function downloadNotePdf(note) {
  const { blob, fileName } = await createPdf(note)
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')

  anchor.href = url
  anchor.download = fileName
  anchor.rel = 'noopener'
  anchor.style.display = 'none'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_LIFETIME_MS)

  return fileName
}
