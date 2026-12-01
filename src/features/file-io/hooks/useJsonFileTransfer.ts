import { useCallback, useEffect, useRef, type ChangeEvent, type RefObject } from 'react'
import { t } from '@/common/i18n'
import { captureDocument } from '../captureDocument'
import { readCanvasDocument } from '../canvasDocument'

/** Transfer JSON files through the browser, delegating document replacement to the caller.
 * @param fileInputRef - Input used to select an import file.
 * @param loadGraph - Validate and replace the current document.
 * @param getDocumentIdentity - Read the destination session identity.
 * @param requestDocumentEdit - Resolve active drafts before applying an import.
 * @returns File chooser, import and download handlers.
 */
export function useJsonFileTransfer(
  fileInputRef: RefObject<HTMLInputElement | null>,
  loadGraph: (payload: unknown) => boolean,
  getDocumentIdentity: () => unknown,
  requestDocumentEdit: (action: () => void, cancel?: () => void) => void,
) {
  const importGeneration = useRef(0)
  useEffect(
    () => () => {
      // Invalidate pending reader callbacks and deferred import acceptance on teardown.
      ++importGeneration.current
    },
    [],
  )
  /** Validate the current serialized document and download it as JSON. */
  const handleExportJson = useCallback(() => {
    const payload = captureDocument()
    readCanvasDocument(payload)
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `omniflow-canvas-${Date.now()}.json`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }, [])

  /** Open the document file chooser through the mounted input. */
  const handleImportClick = useCallback(() => {
    fileInputRef.current?.click()
  }, [fileInputRef])

  /**
   * Read a captured file and apply it only while the import and document are current.
   * @param file - File already captured from the browser selection.
   */
  const handleImportFile = useCallback(
    (file: File) => {
      const identity = getDocumentIdentity()
      const generation = ++importGeneration.current
      /**
       * Check whether both the import request and destination document are still current.
       * @returns Whether this import can update the active document.
       */
      const isCurrent = () =>
        identity === getDocumentIdentity() && generation === importGeneration.current
      const reader = new FileReader()
      /** Report the file read failure while the import still owns the document. */
      reader.onerror = () => {
        if (!isCurrent()) return
        console.error('read import file failed', reader.error)
        alert(t('canvas.import_failed_read_file'))
      }
      // Intentional aborts dispatch a separate event and need no failure notice.
      /** Parse the imported JSON and recheck authorization before replacing the document. */
      reader.onload = () => {
        if (!isCurrent()) return
        try {
          if (typeof reader.result !== 'string') throw new Error('Expected imported file text')
          const payload: unknown = JSON.parse(reader.result)
          // Reading may outlive a document switch or a newly opened editor draft.
          // Recheck both before asking and when the guard eventually accepts.
          requestDocumentEdit(() => {
            if (!isCurrent()) return
            try {
              loadGraph(payload)
            } catch (error) {
              console.error('import canvas failed', error)
              alert(t('canvas.import_failed_check_the_json_file_format'))
            }
          })
        } catch (error) {
          console.error('import canvas failed', error)
          alert(t('canvas.import_failed_check_the_json_file_format'))
        }
      }
      reader.readAsText(file)
    },
    [loadGraph, getDocumentIdentity, requestDocumentEdit],
  )

  /**
   * Capture a file selection and reset the input so the same file can be selected again.
   * @param event - Change event from the file input.
   */
  const handleImportJson = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0]
      event.target.value = ''
      if (file) handleImportFile(file)
    },
    [handleImportFile],
  )

  return { handleExportJson, handleImportClick, handleImportFile, handleImportJson }
}
