import type { StateCreator } from 'zustand'
import type { CanvasStore } from '../canvas.store.types'
import type { SessionSlice } from './session.types'

/**
 * Compose canvas bookkeeping; saved identity remains owned by useDocumentSession.
 * @param set - Update the shared canvas store with a complete action patch.
 * @returns Initial bookkeeping state and the shared store's dirty-status action.
 */
export const createSessionSlice: StateCreator<CanvasStore, [], [], SessionSlice> = set => ({
  isDirty: false,
  canvasId: null,
  projectId: null,
  /**
   * Update document dirtiness only when the flag changes.
   * @param dirty - Whether committed edits differ from the saved document.
   * @returns No value.
   */
  setDirty: dirty => set(state => (state.isDirty === dirty ? state : { isDirty: dirty })),
})
