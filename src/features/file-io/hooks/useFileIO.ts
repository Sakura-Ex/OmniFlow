import type { RunDocumentOperation } from '@/common/types/documentOperation'
import { captureDocument } from '../captureDocument'
import { t } from '@/common/i18n'
import {
  encodeCanvasDocument,
  readCanvasDocument,
  type PersistedCanvasDocument,
} from '../canvasDocument'
import { replaceDocument } from '../replaceDocument'
import { createBlankDocument } from '../createBlankDocument'
import { createExampleDocument } from '../exampleDocuments'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChangeEvent, MutableRefObject } from 'react'
import type { Edge } from 'reactflow'
import type { GraphNode as Node } from '@/common/types/graphNode'
import { documentKey } from '@/common/utils/saveBaseline'
import {
  createLocalDocument,
  readLocalDocument,
  updateLocalDocument,
  markLocalDocumentOpened,
  type LocalDocumentRecord,
} from '../localDocuments'

/** Parameters for the `useFileIO` hook. */
type UseFileIOParams = {
  storageKey: string
  fileInputRef: MutableRefObject<HTMLInputElement | null>
  nodesRef: MutableRefObject<Node[]>
  edgesRef: MutableRefObject<Edge[]>
  setNodes: (nodes: Node[]) => void
  setEdges: (edges: Edge[]) => void
  commitEdit: (action: () => void) => void
  confirmReplace: () => boolean
  onLoaded: (snapshot: PersistedCanvasDocument) => void
  onSaved: (snapshot: PersistedCanvasDocument) => void
  normalizeCanvasNode: (node: Node) => Node
  resetSystemStats: () => void
  getDocumentIdentity: () => unknown
  requestDocumentEdit: (action: () => void, cancel?: () => void) => void
  runDocumentOperation: RunDocumentOperation
}

/**
 * Provides canvas save/load, JSON export/import and local-storage persistence.
 *
 * @param root0 - Hook parameters.
 * @param root0.storageKey - localStorage key used for saving/loading.
 * @param root0.fileInputRef - Hidden `<input>` ref triggered for JSON import.
 * @param root0.nodesRef - Mutable ref holding the current node array.
 * @param root0.edgesRef - Mutable ref holding the current edge array.
 * @param root0.setNodes - State setter for nodes.
 * @param root0.setEdges - State setter for edges.
 * @param root0.commitEdit - Apply replacement atomically.
 * @param root0.confirmReplace - Protect unsaved document content.
 * @param root0.onLoaded - Establish the loaded baseline.
 * @param root0.onSaved - Acknowledge a successful save.
 * @param root0.normalizeCanvasNode - Callback that normalises a deserialised node.
 * @param root0.resetSystemStats - Resets system-level statistics after loading.
 * @param root0.getDocumentIdentity - Read the stable identity of the current document session.
 * @param root0.requestDocumentEdit - Resolve current editor drafts before accepting an asynchronous edit.
 * @param root0.runDocumentOperation - Coordinate asynchronous local opening with application authorization.
 * @returns An object with {@link handleNewCanvas}, {@link handleLoadExample}, {@link handleSaveCanvas}, {@link handleLoadCanvas},
 *          {@link handleExportJson}, {@link handleImportClick} and
 *          {@link handleImportJson}.
 */
export function useFileIO({
  storageKey,
  fileInputRef,
  nodesRef,
  edgesRef,
  setNodes,
  setEdges,
  commitEdit,
  confirmReplace,
  onLoaded,
  onSaved,
  normalizeCanvasNode,
  resetSystemStats,
  getDocumentIdentity,
  requestDocumentEdit,
  runDocumentOperation,
}: UseFileIOParams) {
  const serializeGraph = captureDocument
  const importGeneration = useRef(0)
  const operationLifetime = useRef(new AbortController())
  useEffect(() => {
    operationLifetime.current = new AbortController()
    return () => operationLifetime.current.abort()
  }, [])
  useEffect(
    () => () => {
      // Invalidate pending reader callbacks and deferred import acceptance on teardown.
      ++importGeneration.current
    },
    [],
  )
  const savedDocument = useRef<LocalDocumentRecord | null>(null)
  const saveBusy = useRef(false)
  const saveGeneration = useRef(0)
  const [activeDocumentName, setActiveDocumentName] = useState<string | null>(null)

  const loadGraph = useCallback(
    (payload: unknown) => {
      const { document, warnings } = readCanvasDocument(payload)
      if (!confirmReplace()) return false
      commitEdit(() => {
        const normalizedNodes = replaceDocument(document, {
          setNodes,
          setEdges,
          normalizeCanvasNode,
          resetSystemStats,
        })
        nodesRef.current = normalizedNodes
        edgesRef.current = document.ui.edges
      })
      onLoaded(captureDocument())
      savedDocument.current = null
      setActiveDocumentName(null)
      ++saveGeneration.current
      if (warnings.length) alert(warnings.join('\n'))
      return true
    },
    [
      edgesRef,
      nodesRef,
      normalizeCanvasNode,
      resetSystemStats,
      setEdges,
      setNodes,
      commitEdit,
      confirmReplace,
      onLoaded,
    ],
  )

  const handleNewCanvas = useCallback(() => {
    try {
      return loadGraph(encodeCanvasDocument(createBlankDocument()))
    } catch (error) {
      console.error('new canvas failed', error)
      alert(t('canvas.new_document_failed'))
      return false
    }
  }, [loadGraph])

  const handleLoadExample = useCallback(
    (id: string): boolean => {
      try {
        return loadGraph(encodeCanvasDocument(createExampleDocument(id)))
      } catch (error) {
        console.error('load example failed', error)
        alert(t('canvas.example_load_failed'))
        return false
      }
    },
    [loadGraph],
  )

  const handleSaveAs = useCallback(
    async (name: string): Promise<void> => {
      if (saveBusy.current) throw new Error(t('localDocument.saveBusy'))
      const identity = getDocumentIdentity(),
        generation = ++saveGeneration.current
      const snapshot = serializeGraph()
      saveBusy.current = true
      try {
        const record = await createLocalDocument(name, snapshot)
        if (identity !== getDocumentIdentity() || generation !== saveGeneration.current)
          throw new Error(t('localDocument.savedAfterSwitch'))
        savedDocument.current = record
        setActiveDocumentName(record.name)
        onSaved(snapshot)
      } finally {
        saveBusy.current = false
      }
    },
    [getDocumentIdentity, onSaved, serializeGraph],
  )

  const handleSaveCanvas = useCallback((): void | Promise<void> => {
    if (saveBusy.current) {
      alert(t('localDocument.saveBusy'))
      return
    }
    const target = savedDocument.current
    if (target) {
      const identity = getDocumentIdentity(),
        generation = ++saveGeneration.current
      let snapshot: PersistedCanvasDocument
      try {
        snapshot = serializeGraph()
      } catch (error) {
        alert(String(error))
        return
      }
      saveBusy.current = true
      return updateLocalDocument(target.id, documentKey(target.document), snapshot)
        .then(record => {
          if (generation !== saveGeneration.current || savedDocument.current !== target) return
          // A scenario/recovery can replace the editor session while retaining this target.
          // Its dirty state must compare against what actually reached that same file.
          savedDocument.current = record
          setActiveDocumentName(record.name)
          onSaved(snapshot)
          if (identity !== getDocumentIdentity()) return
          alert(t('canvas.canvas_saved_locally'))
        })
        .catch(error => {
          alert(error instanceof Error ? error.message : String(error))
        })
        .finally(() => {
          saveBusy.current = false
        })
    }
    try {
      const payload = serializeGraph()
      readCanvasDocument(payload)
      localStorage.setItem(storageKey, JSON.stringify(payload))
      onSaved(payload)
      alert(t('canvas.canvas_saved_locally'))
    } catch (error) {
      console.error('save canvas failed', error)
      alert(t('canvas.save_failed_check_browser_storage_permissions'))
    }
  }, [serializeGraph, storageKey, onSaved, getDocumentIdentity])

  const handleLoadCanvas = useCallback(() => {
    try {
      const raw = localStorage.getItem(storageKey)
      if (!raw) {
        alert(t('canvas.no_saved_canvas_found'))
        return false
      }
      const payload: unknown = JSON.parse(raw)
      return loadGraph(payload)
    } catch (error) {
      console.error('load canvas failed', error)
      alert(t('canvas.load_failed_check_the_saved_data_format'))
      return false
    }
  }, [loadGraph, storageKey])

  const handleOpenLocalDocument = useCallback(
    (id: string, signal?: AbortSignal): Promise<boolean> => {
      const identity = getDocumentIdentity()
      // The guard owns admission; only a committed document switch invalidates an
      // admitted local open. A rejected file/local request must not supersede it.
      const verify = () => {
        if (identity !== getDocumentIdentity()) throw new Error(t('localDocument.changed'))
      }
      return runDocumentOperation<boolean>({
        signal: signal
          ? AbortSignal.any([signal, operationLifetime.current.signal])
          : operationLifetime.current.signal,
        verify,
        prepare: async ready => {
          const record = await readLocalDocument(id)
          verify()
          if (!record) throw new Error(t('localDocument.notFound'))
          ready(() => {
            if (!loadGraph(record.document)) return false
            savedDocument.current = record
            setActiveDocumentName(record.name)
            // Recency metadata must not turn an already successful open into a failure.
            void markLocalDocumentOpened(id).catch(error =>
              console.error('update document recency failed', error),
            )
            return true
          })
        },
      }).then(result => (result.status === 'committed' ? result.value : false))
    },
    [getDocumentIdentity, loadGraph, runDocumentOperation],
  )

  const handleExportJson = useCallback(() => {
    const payload = serializeGraph()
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
  }, [serializeGraph])

  const handleImportClick = useCallback(() => {
    fileInputRef.current?.click()
  }, [fileInputRef])

  const handleImportJson = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0]
      if (!file) return
      const identity = getDocumentIdentity()
      const generation = ++importGeneration.current
      const isCurrent = () =>
        identity === getDocumentIdentity() && generation === importGeneration.current
      const reader = new FileReader()
      reader.onerror = () => {
        if (!isCurrent()) return
        console.error('read import file failed', reader.error)
        alert(t('canvas.import_failed_read_file'))
      }
      // Intentional aborts dispatch a separate event and need no failure notice.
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
      event.target.value = ''
    },
    [loadGraph, getDocumentIdentity, requestDocumentEdit],
  )

  return {
    handleNewCanvas,
    handleLoadExample,
    handleSaveCanvas,
    handleSaveAs,
    handleOpenLocalDocument,
    activeDocumentName,
    handleLoadCanvas,
    handleExportJson,
    handleImportClick,
    handleImportJson,
  }
}
