import { useEffect } from 'react'
import { dispatchCommand, type Command } from './command'
import type { HistoryCommands } from './historyCommands'
import type { CanvasShortcutAction } from './shortcutMetadata'
import { matchesShortcut, type ShortcutKey } from '@/common/utils/keyboardShortcut'

/** Global routing; legacy callbacks are removed with their corresponding command group. */
type UseKeyboardShortcutsParams = {
  shortcuts: Readonly<
    Record<
      Exclude<CanvasShortcutAction, 'undo' | 'redo' | 'delete'>,
      { keys: readonly ShortcutKey[] }
    >
  >
  historyCommands: HistoryCommands
  handleSelectAll: () => void
  handleClearSelection: () => void
  handleCopy: () => Promise<unknown>
  handleCut: () => void
  handlePaste: () => void
  handleDuplicate: () => void
  deleteCommand: Command & { keys: readonly ShortcutKey[] }
  isEditing: boolean
}

/**
 * Owns application-wide keyboard routing for canvas actions (Ctrl+Z/Y, Ctrl+C/V,
 * Ctrl+D, Ctrl+A, Delete, Escape, etc.).
 *
 * @param root0 - Hook parameters.
 * @param root0.shortcuts - Key metadata supplied by the application command surface.
 * @param root0.historyCommands - Bound history commands, including entry authorization.
 * @param root0.handleSelectAll - Select-all callback.
 * @param root0.handleClearSelection - Clear-selection callback.
 * @param root0.handleCopy - Copy callback.
 * @param root0.handleCut - Cut callback.
 * @param root0.handlePaste - Paste callback.
 * @param root0.handleDuplicate - Duplicate callback.
 * @param root0.deleteCommand - Bound delete command, including availability and entry authorization.
 * @param root0.isEditing - When `true`, keyboard shortcuts are suppressed.
 */
export function useKeyboardShortcuts({
  shortcuts,
  historyCommands,
  handleSelectAll,
  handleClearSelection,
  handleCopy,
  handleCut,
  handlePaste,
  handleDuplicate,
  deleteCommand,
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

      const matches = (action: Exclude<CanvasShortcutAction, 'undo' | 'redo' | 'delete'>) =>
        matchesShortcut(e, shortcuts[action].keys)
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
      } else if (matchesShortcut(e, historyCommands.undo.keys)) {
        e.preventDefault()
        void dispatchCommand(historyCommands.undo)
      } else if (matchesShortcut(e, historyCommands.redo.keys)) {
        e.preventDefault()
        void dispatchCommand(historyCommands.redo)
      } else if (matchesShortcut(e, deleteCommand.keys)) {
        e.preventDefault()
        void dispatchCommand(deleteCommand)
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
    deleteCommand,
    historyCommands,
    shortcuts,
  ])
}
