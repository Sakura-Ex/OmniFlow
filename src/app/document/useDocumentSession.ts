import { useCallback, useEffect, useRef, useState } from 'react'
import { t } from '@/common/i18n'
import { createSaveBaseline } from '@/common/utils/saveBaseline'
import { captureDocument } from '@/features/file-io/captureDocument'
import type { PersistedCanvasDocument } from '@/features/file-io/canvasDocument'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { createRecoveryWriter } from './recoveryWriter'

/** Coordinate saved identity and leave protection across all document owners.
 * @returns Save acknowledgement and explicit document-replacement guard.
 */
export function useDocumentSession() {
  const identity = useRef(Symbol('document'))
  const [recoveryError, setRecoveryError] = useState<string | null>(null)
  const recovery = useRef<ReturnType<typeof createRecoveryWriter> | null>(null)
  const getDocumentIdentity = useCallback(() => identity.current, [])
  // Whole-document edits invalidate pending work but remain edits of this recovery session.
  const invalidateDocumentIdentity = useCallback(() => { identity.current = Symbol('document') }, [])
  const markOpened = useCallback(() => { invalidateDocumentIdentity(); recovery.current?.replace() }, [invalidateDocumentIdentity])
  const [baseline] = useState(() => createSaveBaseline(captureDocument()))
  const update = useCallback(() => {
    const document = captureDocument()
    const dirty = baseline.isDirty(document)
    recovery.current?.observe(document)
    if (useCanvasStore.getState().isDirty !== dirty) useCanvasStore.setState({ isDirty: dirty })
  }, [baseline])
  useEffect(() => {
    // Initial graph seeding precedes this effect; it is not a user's unsaved edit.
    baseline.markSaved(captureDocument())
    recovery.current = createRecoveryWriter(captureDocument, setRecoveryError)
    update()
    const dispose = [useCanvasStore.subscribe(update), useRecipeStore.subscribe(update),
      useSettingsStore.subscribe(update), useGlobalResourceTable.subscribe(update), useNodeDisplayStore.subscribe(update)]
    const leave = (event: BeforeUnloadEvent) => {
      if (!baseline.isDirty(captureDocument())) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', leave)
    return () => { recovery.current?.dispose(); recovery.current = null; invalidateDocumentIdentity(); dispose.forEach(stop => stop()); window.removeEventListener('beforeunload', leave) }
  }, [baseline, update, invalidateDocumentIdentity])
  const markSaved = useCallback((snapshot: PersistedCanvasDocument) => { baseline.markSaved(snapshot); update() }, [baseline, update])
  const confirmReplace = useCallback(() => !baseline.isDirty(captureDocument()) || window.confirm(t('shell.discardDocument')), [baseline])
  const retryRecovery = useCallback(() => recovery.current?.retry(), [])
  return { markSaved, confirmReplace, getDocumentIdentity, markOpened, invalidateDocumentIdentity, recoveryError, retryRecovery }
}
