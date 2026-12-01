import { useCallback, useEffect, useRef, useState } from 'react'
import { requestUnloadConfirmation } from './requestUnloadConfirmation'
import { t } from '@/common/i18n'
import { documentKey } from '@/common/utils/saveBaseline'
import { createDocumentCapture } from '@/features/file-io/captureDocument'
import type { PersistedCanvasDocument } from '@/features/file-io/canvasDocument'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { createRecoveryWriter } from './recoveryWriter'
import { hasDraggingNode } from '@/features/canvas/canvas.utils'

/** Coordinate saved identity and leave protection across all document owners.
 * @returns Save acknowledgement and explicit document-replacement guard.
 */
export function useDocumentSession() {
  const setDirty = useCanvasStore(state => state.setDirty)
  const identity = useRef(Symbol('document'))
  const [recoveryError, setRecoveryError] = useState<string | null>(null)
  const recovery = useRef<ReturnType<typeof createRecoveryWriter> | null>(null)
  /**
   * Read the current identity used to reject stale document operations.
   * @returns Session token for the current document state.
   */
  const getDocumentIdentity = useCallback(() => identity.current, [])
  // Whole-document edits invalidate pending work but remain edits of this recovery session.
  /** Replace the document identity to invalidate previously prepared operations. */
  const invalidateDocumentIdentity = useCallback(() => {
    identity.current = Symbol('document')
  }, [])
  /** Start a new document identity and recovery session after loading a document. */
  const markOpened = useCallback(() => {
    invalidateDocumentIdentity()
    recovery.current?.replace()
  }, [invalidateDocumentIdentity])
  const [capture] = useState(createDocumentCapture)
  const baseline = useRef<string | null>(null)
  /** Refresh dirty state and observe recovery inputs once any canvas drag finishes. */
  const update = useCallback(() => {
    // Drag positions arrive at frame rate. Mark the document dirty immediately, but
    // wait for drag completion before encoding the complete graph and scheduling recovery.
    const canvas = useCanvasStore.getState()
    if (hasDraggingNode(canvas.nodes)) {
      recovery.current?.suspend()
      setDirty(true)
      return
    }
    const captured = capture()
    const dirty = baseline.current !== captured.key
    recovery.current?.observe(captured)
    setDirty(dirty)
  }, [capture, setDirty])
  useEffect(() => {
    // Initial graph seeding precedes this effect; it is not a user's unsaved edit.
    baseline.current = capture(true).key
    recovery.current = createRecoveryWriter(() => capture(true), setRecoveryError)
    update()
    const dispose = [
      useCanvasStore.subscribe(update),
      useRecipeStore.subscribe(update),
      useSettingsStore.subscribe(update),
      useGlobalResourceTable.subscribe(update),
      useNodeDisplayStore.subscribe(update),
    ]
    /**
     * Guard browser navigation while the document has unsaved changes.
     * @param event - Browser beforeunload event.
     */
    const leave = (event: BeforeUnloadEvent) => {
      if (baseline.current === capture(true).key) return
      requestUnloadConfirmation(event)
    }
    window.addEventListener('beforeunload', leave)
    return () => {
      recovery.current?.dispose()
      recovery.current = null
      invalidateDocumentIdentity()
      dispose.forEach(stop => stop())
      window.removeEventListener('beforeunload', leave)
    }
  }, [capture, update, invalidateDocumentIdentity])
  /**
   * Update the saved baseline and recompute the dirty state.
   * @param snapshot - Document content acknowledged by persistence.
   */
  const markSaved = useCallback(
    (snapshot: PersistedCanvasDocument) => {
      baseline.current = documentKey(snapshot)
      update()
    },
    [update],
  )
  /**
   * Check whether the current document can be replaced, confirming with the user if dirty.
   * @returns Whether the document is clean or the user approves replacement.
   */
  const confirmReplace = useCallback(
    () => baseline.current === capture(true).key || window.confirm(t('shell.discardDocument')),
    [capture],
  )
  /** Retry persistence of the active recovery snapshot. */
  const retryRecovery = useCallback(() => recovery.current?.retry(), [])
  return {
    markSaved,
    confirmReplace,
    getDocumentIdentity,
    markOpened,
    invalidateDocumentIdentity,
    recoveryError,
    retryRecovery,
  }
}
