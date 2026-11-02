import { useCallback, type ChangeEvent } from 'react'
import type { RequestDocumentEdit } from '@/common/types/documentOperation'
import { useFileIO } from '@/features/file-io/hooks/useFileIO'
import type { PersistedCanvasDocument } from '@/features/file-io/canvasDocument'
import { applyDocumentSnapshot } from '@/features/file-io/replaceDocument'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import type { useEditorGuard } from '../workspace/useEditorGuard'
import { runAuthorizedDocumentOperation } from './authorizedDocumentOperation'
import type { useDocumentSession } from './useDocumentSession'

/** Existing IO adapters and application-owned lifecycle capabilities. */
type DocumentFacadeOptions = Omit<
  Parameters<typeof useFileIO>[0],
  | 'confirmReplace'
  | 'onLoaded'
  | 'onSaved'
  | 'getDocumentIdentity'
  | 'requestDocumentEdit'
  | 'runDocumentOperation'
> & {
  session: Pick<
    ReturnType<typeof useDocumentSession>,
    | 'confirmReplace'
    | 'markOpened'
    | 'markSaved'
    | 'getDocumentIdentity'
    | 'invalidateDocumentIdentity'
  >
  guard: Pick<ReturnType<typeof useEditorGuard>, 'request' | 'reset' | 'getSignal'>
  clearHistory: () => void
  resetWorkspace: () => void
  closeNetworkInspection: () => void
  clearProblemLocation: () => void
  closeLocalDocuments: () => void
  resetViewport: () => void
}

/** Compose file operations and snapshot edits with existing document owners.
 * Snapshot authorization stays with the dialogs; application retains history and save baselines.
 * @param options - Existing owner capabilities; closeLocalDocuments is resolved only at event time.
 * @param options.session - The shared saved baseline and document identity owner.
 * @param options.guard - Existing draft admission, reset and cancellation lifetime.
 * @param options.clearHistory - Discard history only after an ordinary load succeeds.
 * @param options.resetWorkspace - Clear document-specific selection and view navigation.
 * @param options.closeNetworkInspection - Release inspection of the previous graph.
 * @param options.clearProblemLocation - Release previous document diagnostics navigation.
 * @param options.closeLocalDocuments - Resolve the current File dialog close action on cancellation.
 * @param options.resetViewport - Restore the initial view only after successful New.
 * @returns File actions, authorized file selection and synchronous snapshot application.
 */
export function useDocumentFacade({
  session,
  guard,
  clearHistory,
  resetWorkspace,
  closeNetworkInspection,
  clearProblemLocation,
  closeLocalDocuments,
  resetViewport,
  ...adapters
}: DocumentFacadeOptions) {
  const { markOpened, markSaved } = session
  const { request, reset, getSignal } = guard
  const onLoaded = useCallback(
    (snapshot: Parameters<typeof markSaved>[0]) => {
      markOpened()
      markSaved(snapshot)
      clearHistory()
      reset()
      resetWorkspace()
      closeNetworkInspection()
      clearProblemLocation()
    },
    [
      markOpened,
      markSaved,
      clearHistory,
      reset,
      resetWorkspace,
      closeNetworkInspection,
      clearProblemLocation,
    ],
  )
  const requestFileEdit = useCallback<RequestDocumentEdit>(
    (action, cancel, signal) =>
      request(
        action,
        reason => {
          if (reason === 'cancelled' || reason === 'save-failed' || reason === 'discard-failed')
            closeLocalDocuments()
          cancel?.(reason)
        },
        signal,
      ),
    [request, closeLocalDocuments],
  )
  const io = useFileIO({
    ...adapters,
    confirmReplace: session.confirmReplace,
    getDocumentIdentity: session.getDocumentIdentity,
    onLoaded,
    onSaved: markSaved,
    requestDocumentEdit: requestFileEdit,
    runDocumentOperation: operation =>
      runAuthorizedDocumentOperation(requestFileEdit, {
        ...operation,
        signal: operation.signal ? AbortSignal.any([operation.signal, getSignal()]) : getSignal(),
      }),
  })
  const applySavedDocument = (document: PersistedCanvasDocument) => {
    adapters.nodesRef.current = applyDocumentSnapshot(document, adapters.commitEdit, adapters)
    session.invalidateDocumentIdentity()
    adapters.edgesRef.current = useCanvasStore.getState().edges
    resetWorkspace()
    closeNetworkInspection()
    clearProblemLocation()
  }
  const { handleNewCanvas, handleImportJson } = io
  const handleNewDocument = useCallback(() => {
    if (handleNewCanvas()) resetViewport()
  }, [handleNewCanvas, resetViewport])
  const handleImportSelection = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const input = event.currentTarget
      request(() => handleImportJson({ target: input } as ChangeEvent<HTMLInputElement>))
    },
    [request, handleImportJson],
  )
  return { ...io, handleNewDocument, handleImportSelection, applySavedDocument }
}
