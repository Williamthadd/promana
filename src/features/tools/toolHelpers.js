import { useCallback } from 'react'
import { downloadBlob } from '../../utils/downloadFile'

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

export function utf8Length(text) {
  return new TextEncoder().encode(String(text ?? '')).length
}

/** Copy/download helpers shared by every tool; all output stays local. */
export function useToolActions(addToast) {
  const copyText = useCallback(
    async (text, successMessage = 'Copied to clipboard.') => {
      if (!text) {
        addToast?.('There is nothing to copy yet.', 'info')
        return
      }

      try {
        await navigator.clipboard.writeText(text)
        addToast?.(successMessage, 'success')
      } catch {
        addToast?.('Unable to copy to the clipboard.', 'error')
      }
    },
    [addToast],
  )

  const downloadText = useCallback(
    (text, fileName, mimeType = 'text/plain;charset=utf-8') => {
      if (!text) {
        addToast?.('There is nothing to download yet.', 'info')
        return
      }

      downloadBlob(new Blob([text], { type: mimeType }), fileName)
      addToast?.(`Downloaded ${fileName}.`, 'success')
    },
    [addToast],
  )

  return { copyText, downloadText }
}
