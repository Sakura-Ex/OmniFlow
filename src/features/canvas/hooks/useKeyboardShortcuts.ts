import { useEffect } from 'react'
import { matchesShortcut, type ShortcutKey } from '@/common/utils/keyboardShortcut'

/** Existing callback identities; application metadata supplies their key alternatives. */
export type CanvasShortcutAction =
  | 'undo'
  | 'redo'
  | 'selectAll'
  | 'clearSelection'
  | 'copy'
  | 'cut'
  | 'paste'
  | 'duplicate'
  | 'delete'

/** Parameters for the `useKeyboardShortcuts` hook. */
type UseKeyboardShortcutsParams = {
  shortcuts: Readonly<Record<CanvasShortcutAction, { keys: readonly ShortcutKey[] }>>
  undo: () => void
  redo: () => void
  handleSelectAll: () => void
  handleClearSelection: () => void
  handleCopy: () => Promise<unknown>
  handleCut: () => void
  handlePaste: () => void
  handleDuplicate: () => void
  onDelete: () => void
  isEditing: boolean
}

/**
 * Registers global keyboard shortcuts for canvas actions (Ctrl+Z/Y, Ctrl+C/V,
 * Ctrl+D, Ctrl+A, Delete, Escape, etc.).
 *
 * @param root0 - Hook parameters.
 * @param root0.shortcuts - Key metadata supplied by the application command surface.
 * @param root0.undo - Undo callback.
 * @param root0.redo - Redo callback.
 * @param root0.handleSelectAll - Select-all callback.
 * @param root0.handleClearSelection - Clear-selection callback.
 * @param root0.handleCopy - Copy callback.
 * @param root0.handleCut - Cut callback.
 * @param root0.handlePaste - Paste callback.
 * @param root0.handleDuplicate - Duplicate callback.
 * @param root0.onDelete - Delete-selected callback.
 * @param root0.isEditing - When `true`, keyboard shortcuts are suppressed.
 */
export function useKeyboardShortcuts({
  shortcuts,
  undo,
  redo,
  handleSelectAll,
  handleClearSelection,
  handleCopy,
  handleCut,
  handlePaste,
  handleDuplicate,
  onDelete,
  isEditing,
}: UseKeyboardShortcutsParams) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Native dialogs block pointer/focus access, but key events still reach window.
      if (
        document.querySelector('dialog:modal') ||
        (e.target instanceof Element && e.target.closest('dialog[open]'))
      )
        return
      if (e.defaultPrevented || (e.target instanceof HTMLElement && e.target.isContentEditable))
        return
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return
      }

      if (isEditing) {
        return
      }

      const matches = (action: CanvasShortcutAction) => matchesShortcut(e, shortcuts[action].keys)
      if (matches('selectAll')) {
        e.preventDefault()
        handleSelectAll()
      } else if (matches('clearSelection')) {
        handleClearSelection()
      } else if (matches('copy')) {
        e.preventDefault()
        void handleCopy()
      } else if (matches('cut')) {
        e.preventDefault()
        void handleCut()
      } else if (matches('paste')) {
        e.preventDefault()
        void handlePaste()
      } else if (matches('duplicate')) {
        e.preventDefault()
        handleDuplicate()
      } else if (matches('undo')) {
        e.preventDefault()
        undo()
      } else if (matches('redo')) {
        e.preventDefault()
        redo()
      } else if (matches('delete')) {
        e.preventDefault()
        onDelete()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    handleClearSelection,
    handleCopy,
    handleCut,
    handleDuplicate,
    handlePaste,
    handleSelectAll,
    isEditing,
    onDelete,
    redo,
    shortcuts,
    undo,
  ])
}
