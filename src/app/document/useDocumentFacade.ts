import { useCallback, type ChangeEvent } from 'react'
import type { RequestDocumentEdit } from '@/common/types/documentOperation'
import { publishGraphRefs } from '@/common/utils/graphRefs'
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
  /** Clear the undo and redo stacks. */
  clearHistory: () => void
  /** Reset workspace state tied to the outgoing document. */
  resetWorkspace: () => void
  /** Close active network inspection. */
  closeNetworkInspection: () => void
  /** Clear the current problem marker or location. */
  clearProblemLocation: () => void
  /** Close the local document picker. */
  closeLocalDocuments: () => void
  /** Reset the canvas viewport. */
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
  const { markOpened, markSaved, getDocumentIdentity } = session
  const { request, reset, getSignal } = guard
  /**
   * Start a document session, mark its baseline saved, and reset state from the prior document.
   * @param snapshot - Persisted snapshot applied by the load action.
   */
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
  /**
   * Request draft authorization and dismiss the local document picker after specific guard cancellations.
   * @param action - Document action to authorize.
   * @param cancel - Optional callback for a cancelled request.
   * @param signal - Optional lifetime signal for the requesting owner.
   * @returns Immediate, deferred, or rejected admission status.
   */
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
    getDocumentIdentity,
    onLoaded,
    onSaved: markSaved,
    requestDocumentEdit: requestFileEdit,
    /**
     * Submit a document operation under the active editor guard.
     * @param operation - Operation with preparation and validation callbacks.
     * @returns Promise for the committed or cancelled result.
     */
    runDocumentOperation: operation =>
      runAuthorizedDocumentOperation(requestFileEdit, {
        ...operation,
        signal: operation.signal ? AbortSignal.any([operation.signal, getSignal()]) : getSignal(),
      }),
  })
  /**
   * Apply a saved document and reset state tied to the previous document.
   * @param document - Document selected for loading.
   */
  const applySavedDocument = (document: PersistedCanvasDocument) => {
    const nodes = applyDocumentSnapshot(document, adapters.commitEdit, adapters)
    session.invalidateDocumentIdentity()
    publishGraphRefs(
      adapters,
      { nodes, edges: useCanvasStore.getState().edges },
      adapters.syncGraphRefsFromStore,
    )
    resetWorkspace()
    closeNetworkInspection()
    clearProblemLocation()
  }
  const { handleNewCanvas, handleImportFile } = io
  /** Create a blank document and reset the viewport after successful replacement. */
  const handleNewDocument = useCallback(() => {
    if (handleNewCanvas()) resetViewport()
  }, [handleNewCanvas, resetViewport])
  /**
   * Capture the file selection before deferring its import to draft authorization.
   * @param event - Change event whose current target is the file input.
   */
  const handleImportSelection = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const input = event.currentTarget
      const file = input.files?.[0]
      input.value = ''
      if (!file) return
      const identity = getDocumentIdentity()
      request(() => {
        if (identity === getDocumentIdentity()) handleImportFile(file)
      })
    },
    [request, getDocumentIdentity, handleImportFile],
  )
  return { ...io, handleNewDocument, handleImportSelection, applySavedDocument }
}
