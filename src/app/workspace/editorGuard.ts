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
    /** Run the edit after the current draft has been resolved. */
    action: () => void
    /**
     * Notify the requester that its edit was cancelled.
     * @param reason - Cancellation reason.
     */
    cancel?: (reason: DocumentEditCancellation) => void
    /** Detach cancellation resources before releasing the pending request. */
    cleanup?: () => void
  } | null = null
  let state: EditorGuardState = { asking: false, saving: false, failed: false, returnFocus: false }
  const listeners = new Set<() => void>()
  /**
   * Publish the guard state and notify subscribers.
   * @param next - Next guard snapshot.
   */
  const publish = (next: EditorGuardState) => {
    state = next
    listeners.forEach(listener => listener())
  }
  /**
   * Remove the pending request and notify its cancellation callback.
   * @param reason - Reason for ending the pending request.
   */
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
    /**
     * Set the editor draft controlled by the guard.
     * @param next - Draft controls, or null to unregister.
     */
    register: (next: EditorDraft | null) => {
      draft = next
    },
    /**
     * Read the current state for external store subscribers.
     * @returns Current guard state object.
     */
    getSnapshot: () => state,
    /**
     * Read the abort signal shared by requests in the current guard session.
     * @returns Abort signal renewed when the guard resets.
     */
    getSignal: () => lifetime.signal,
    /**
     * Subscribe to changes in the guard state.
     * @param listener - Listener to call when the guard publishes a transition.
     * @returns Callback that unsubscribes the listener.
     */
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    /**
     * Check whether the registered editor has an unsaved draft.
     * @returns Whether the registered draft is dirty.
     */
    hasDraft: () => Boolean(draft?.dirty),
    /**
     * Run a clean edit immediately or queue it while the draft prompt is resolved.
     * @param action - Action to admit.
     * @param cancel - Optional cancellation callback.
     * @param signal - Optional request lifetime signal.
     * @returns Admission outcome for the request.
     */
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
      /**
       * Cancel the queued edit when its owner aborts.
       * @returns {void}
       */
      const aborted = () => finish('disposed')
      pending = {
        action,
        cancel,
        /**
         * Remove the abort listener for the queued edit.
         * @returns {void}
         */
        cleanup: () => signal?.removeEventListener('abort', aborted),
      }
      signal?.addEventListener('abort', aborted, { once: true })
      publish({ asking: true, saving: false, failed: false, returnFocus: false })
      return 'pending'
    },
    /** Cancel the pending edit and leave the current draft open. */
    cancel: () => {
      if (pending && !state.saving) finish('cancelled')
    },
    /** Drop the current draft and run the pending edit. */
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
    /**
     * Try to save the draft and run the pending edit if the save succeeds.
     * @returns Promise that settles after the save and any authorized action.
     */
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
    /**
     * Cancel pending edits and renew the abort signal for the next guard session.
     * @param reason - Reason to pass to the cancelled request.
     */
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
