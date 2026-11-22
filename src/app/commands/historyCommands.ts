import type { RequestDocumentEdit } from '@/common/types/documentOperation'
import type { Command } from './command'
import { canvasShortcuts } from './shortcutMetadata'

/** History remains owned by useUndoRedo; bindings share its availability and draft entry. */
interface HistoryBindings {
  request: RequestDocumentEdit
  /** Restore the previous committed document state. */
  undo: () => void
  /** Restore the next document state after an undo. */
  redo: () => void
  canUndo: boolean
  canRedo: boolean
}

/** Bind real history actions without creating another history or authorization owner.
 * @param bindings - Current history state and the existing editor arbiter.
 * @returns Commands shared by menu presentation and keyboard dispatch.
 */
export function createHistoryCommands(bindings: HistoryBindings) {
  /**
   * Wrap a history action in the draft leave guard.
   * @param action - Undo or redo action.
   * @returns Command callback that requests authorization before running the history action.
   */
  const guarded = (action: () => void) => () => {
    bindings.request(action)
  }
  return {
    undo: {
      ...canvasShortcuts.undo,
      id: 'edit.undo',
      icon: 'undo',
      enabled: bindings.canUndo,
      run: guarded(bindings.undo),
    },
    redo: {
      ...canvasShortcuts.redo,
      id: 'edit.redo',
      icon: 'redo',
      enabled: bindings.canRedo,
      run: guarded(bindings.redo),
    },
  } satisfies Record<'undo' | 'redo', Command>
}

/** Bound history commands with required semantic keys. */
export type HistoryCommands = ReturnType<typeof createHistoryCommands>
