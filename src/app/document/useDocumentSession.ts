import { useCallback, useEffect, useRef, useState } from 'react'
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
  const identity = useRef(Symbol('document'))
  const [recoveryError, setRecoveryError] = useState<string | null>(null)
  const recovery = useRef<ReturnType<typeof createRecoveryWriter> | null>(null)
  const getDocumentIdentity = useCallback(() => identity.current, [])
  // Whole-document edits invalidate pending work but remain edits of this recovery session.
  const invalidateDocumentIdentity = useCallback(() => {
    identity.current = Symbol('document')
  }, [])
  const markOpened = useCallback(() => {
    invalidateDocumentIdentity()
    recovery.current?.replace()
  }, [invalidateDocumentIdentity])
  const [capture] = useState(createDocumentCapture)
  const baseline = useRef(capture().key)
  const update = useCallback(() => {
    // Drag positions arrive at frame rate. Mark the document dirty immediately, but
    // wait for drag completion before encoding the complete graph and scheduling recovery.
    const canvas = useCanvasStore.getState()
    if (hasDraggingNode(canvas.nodes)) {
      if (!canvas.isDirty) useCanvasStore.setState({ isDirty: true })
      return
    }
    const captured = capture()
    const dirty = baseline.current !== captured.key
    recovery.current?.observe(captured)
    if (useCanvasStore.getState().isDirty !== dirty) useCanvasStore.setState({ isDirty: dirty })
  }, [capture])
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
    const leave = (event: BeforeUnloadEvent) => {
      if (baseline.current === capture(true).key) return
      event.preventDefault()
      event.returnValue = ''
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
  const markSaved = useCallback(
    (snapshot: PersistedCanvasDocument) => {
      baseline.current = documentKey(snapshot)
      update()
    },
    [update],
  )
  const confirmReplace = useCallback(
    () => baseline.current === capture(true).key || window.confirm(t('shell.discardDocument')),
    [capture],
  )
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
