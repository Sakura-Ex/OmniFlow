import { useEffect } from 'react'
import { dispatchCommand, type Command } from './command'
import type { HistoryCommands } from './historyCommands'
import type { ClipboardCommands } from './clipboardCommands'
import type { SelectCommands } from './selectCommands'
import { matchesShortcut, type ShortcutKey } from '@/common/utils/keyboardShortcut'

/** Route existing canvas keys through their owners' current bound commands. */
type UseKeyboardShortcutsParams = {
  historyCommands: HistoryCommands
  selectCommands: SelectCommands
  clipboardCommands: ClipboardCommands
  deleteCommand: Command & { keys: readonly ShortcutKey[] }
  isEditing: boolean
}

/**
 * Owns application-wide keyboard routing for canvas actions (Ctrl+Z/Y, Ctrl+C/V,
 * Ctrl+D, Ctrl+A, Delete, Escape, etc.).
 *
 * @param root0 - Hook parameters.
 * @param root0.historyCommands - Bound history commands, including entry authorization.
 * @param root0.selectCommands - Bound selection commands with their existing entry policies.
 * @param root0.clipboardCommands - Bound clipboard commands, including entry authorization.
 * @param root0.deleteCommand - Bound delete command, including availability and entry authorization.
 * @param root0.isEditing - When `true`, keyboard shortcuts are suppressed.
 */
export function useKeyboardShortcuts({
  historyCommands,
  selectCommands,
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

      const clipboardCommand = Object.values(clipboardCommands).find(command =>
        matchesShortcut(e, command.keys),
      )
      if (matchesShortcut(e, selectCommands.selectAll.keys)) {
        e.preventDefault()
        void dispatchCommand(selectCommands.selectAll)
      } else if (matchesShortcut(e, selectCommands.clearSelection.keys)) {
        void dispatchCommand(selectCommands.clearSelection)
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
  }, [selectCommands, clipboardCommands, isEditing, deleteCommand, historyCommands])
}
