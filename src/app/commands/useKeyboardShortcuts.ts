import { useEffect } from 'react'
import { dispatchCommand, type Command } from './command'
import { matchesShortcut } from '@/common/utils/keyboardShortcut'

/** Route existing canvas keys through their owners' current bound commands. */
type UseKeyboardShortcutsParams = {
  commands: readonly Command[]
  isEditing: boolean
}

/**
 * Owns application-wide keyboard routing for canvas actions (Ctrl+Z/Y, Ctrl+C/V,
 * Ctrl+D, Ctrl+A, Delete, Escape, etc.).
 *
 * @param root0 - Hook parameters.
 * @param root0.commands - Registry projection in the existing matching priority.
 * @param root0.isEditing - When `true`, keyboard shortcuts are suppressed.
 */
export function useKeyboardShortcuts({ commands, isEditing }: UseKeyboardShortcutsParams) {
  useEffect(() => {
    /**
     * Dispatch the command bound to a matching keyboard shortcut.
     * @param e - Document keydown event.
     */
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

      const command = commands.find(command => command.keys && matchesShortcut(e, command.keys))
      if (!command) return
      if (command.preventDefault !== false) e.preventDefault()
      void dispatchCommand(command)
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [commands, isEditing])
}
