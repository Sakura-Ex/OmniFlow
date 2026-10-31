import type { EditorDraft } from '@/common/components/EditorDraftContext'
import type {
  DocumentEditAdmission,
  DocumentEditCancellation,
} from '@/common/types/documentOperation'

/** The only observable navigation state; form data remains inside the editor. */
export interface EditorGuardState {
  asking: boolean
  saving: boolean
  failed: boolean
  returnFocus: boolean
}

/** Serialize guarded navigation and settle rejected or abandoned requests.
 * @returns A draft registry and navigation controller with an observable state.
 */
export function createEditorGuard() {
  let draft: EditorDraft | null = null
  let lifetime = new AbortController()
  let pending: {
    action: () => void
    cancel?: (reason: DocumentEditCancellation) => void
    cleanup?: () => void
  } | null = null
  let state: EditorGuardState = { asking: false, saving: false, failed: false, returnFocus: false }
  const listeners = new Set<() => void>()
  const publish = (next: EditorGuardState) => {
    state = next
    listeners.forEach(listener => listener())
  }
  const finish = (reason?: DocumentEditCancellation) => {
    const navigation = pending
    pending = null
    navigation?.cleanup?.()
    const failed = reason === 'save-failed' || reason === 'discard-failed'
    publish({ asking: false, saving: false, failed, returnFocus: reason === 'cancelled' || failed })
    if (!reason) navigation?.action()
    else navigation?.cancel?.(reason)
  }
  return {
    register: (next: EditorDraft | null) => {
      draft = next
    },
    getSnapshot: () => state,
    getSignal: () => lifetime.signal,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    hasDraft: () => Boolean(draft?.dirty),
    request: (
      action: () => void,
      cancel?: (reason: DocumentEditCancellation) => void,
      signal?: AbortSignal,
    ): DocumentEditAdmission => {
      if (signal?.aborted) {
        cancel?.('disposed')
        return 'rejected'
      }
      if (pending) {
        cancel?.('busy')
        return 'rejected'
      }
      if (!draft?.dirty) {
        action()
        return 'accepted'
      }
      const aborted = () => finish('disposed')
      pending = { action, cancel, cleanup: () => signal?.removeEventListener('abort', aborted) }
      signal?.addEventListener('abort', aborted, { once: true })
      publish({ asking: true, saving: false, failed: false, returnFocus: false })
      return 'pending'
    },
    cancel: () => {
      if (pending && !state.saving) finish('cancelled')
    },
    discard: () => {
      if (!pending || state.saving) return
      try {
        draft?.discard()
      } catch {
        finish('discard-failed')
        return
      }
      finish()
    },
    save: async () => {
      if (!pending || state.saving) return
      const navigation = pending
      const editor = draft
      publish({ asking: true, saving: true, failed: false, returnFocus: false })
      let saved: boolean | undefined
      try {
        saved = await editor?.save()
      } catch {
        saved = false
      }
      if (pending === navigation) finish(saved ? undefined : 'save-failed')
    },
    reset: (reason: 'reset' | 'disposed' = 'reset') => {
      draft = null
      try {
        finish(reason)
      } finally {
        lifetime.abort()
        lifetime = new AbortController()
      }
    },
  }
}
