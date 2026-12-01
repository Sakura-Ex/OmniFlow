import { useCallback, useState } from 'react'
import type { RequestDocumentEdit } from '@/common/types/documentOperation'
import { createShellCommands } from './shellCommands'

/** Existing capabilities and admission policy supplied by the application. */
type ShellActions = Pick<
  Parameters<typeof createShellCommands>[0],
  'objects' | 'properties' | 'toggleObjects' | 'toggleProperties' | 'calculate' | 'isCalculating'
> & { request: RequestDocumentEdit }

/** Own the existing Help/Settings UI state and their direct or authorized entry actions.
 * @param actions - Existing workspace actions, calculation owner and draft admission.
 * @returns Seven commands, dialog state and direct close actions.
 */
export function useShellCommands(actions: ShellActions) {
  const [showSettings, setShowSettings] = useState(false)
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [helpPage, setHelpPage] = useState<'guide' | 'about' | null>(null)
  /**
   * Open settings after processing any active draft.
   * @returns Admission status for the draft leave request.
   */
  const { request } = actions
  const openSettings = useCallback(() => request(() => setShowSettings(true)), [request])
  return {
    commands: createShellCommands({
      ...actions,
      openSettings,
      /**
       * Open the keyboard shortcut reference.
       * @returns {void}
       */
      openShortcuts: () => setShowShortcuts(true),
      /**
       * Open the product guide.
       * @returns {void}
       */
      openGuide: () => setHelpPage('guide'),
      /**
       * Open product information.
       * @returns {void}
       */
      openAbout: () => setHelpPage('about'),
    }),
    showSettings,
    openSettings,
    showShortcuts,
    helpPage,
    /**
     * Close the application settings.
     * @returns {void}
     */
    closeSettings: () => setShowSettings(false),
    /**
     * Close the keyboard shortcut reference.
     * @returns {void}
     */
    closeShortcuts: () => setShowShortcuts(false),
    /**
     * Clear the active product help topic.
     * @returns {void}
     */
    closeHelp: () => setHelpPage(null),
  }
}
