import { useEffect } from 'react'
import { dispatchCommand, type Command } from './command'
import type { HistoryCommands } from './historyCommands'
import type { ClipboardCommands } from './clipboardCommands'
import type { CanvasShortcutAction } from './shortcutMetadata'
import { matchesShortcut, type ShortcutKey } from '@/common/utils/keyboardShortcut'

/** Global routing; legacy callbacks are removed with their corresponding command group. */
type UseKeyboardShortcutsParams = {
  shortcuts: Readonly<
    Record<
      Exclude<CanvasShortcutAction, 'undo' | 'redo' | 'delete' | keyof ClipboardCommands>,
      { keys: readonly ShortcutKey[] }
    >
  >
  historyCommands: HistoryCommands
  handleSelectAll: () => void
  handleClearSelection: () => void
  clipboardCommands: ClipboardCommands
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
 * @param root0.clipboardCommands - Bound clipboard commands, including entry authorization.
 * @param root0.deleteCommand - Bound delete command, including availability and entry authorization.
 * @param root0.isEditing - When `true`, keyboard shortcuts are suppressed.
 */
export function useKeyboardShortcuts({
  shortcuts,
  historyCommands,
  handleSelectAll,
  handleClearSelection,
  clipboardCommands,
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

      const matches = (action: keyof typeof shortcuts) => matchesShortcut(e, shortcuts[action].keys)
      const clipboardCommand = Object.values(clipboardCommands).find(command =>
        matchesShortcut(e, command.keys),
      )
      if (matches('selectAll')) {
        e.preventDefault()
        handleSelectAll()
      } else if (matches('clearSelection')) {
        handleClearSelection()
      } else if (clipboardCommand) {
        e.preventDefault()
        void dispatchCommand(clipboardCommand)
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
    clipboardCommands,
    handleSelectAll,
    isEditing,
    deleteCommand,
    historyCommands,
    shortcuts,
  ])
}
