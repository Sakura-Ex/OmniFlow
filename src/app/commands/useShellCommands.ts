import { useState } from 'react'
import type { RequestDocumentEdit } from '@/common/types/documentOperation'
import { createShellCommands } from './shellCommands'

/** Existing capabilities and admission policy supplied by the application. */
type ShellActions = Pick<
  Parameters<typeof createShellCommands>[0],
  'objects' | 'properties' | 'toggleObjects' | 'toggleProperties' | 'calculate' | 'isCalculating'
> & { request: RequestDocumentEdit }

/** Own the existing Help/Settings UI state and their direct or authorized entry actions.
 * @param actions - Existing workspace actions, calculation owner and draft admission.
 * @returns Seven commands, dialog state and shared Settings admission for planning links.
 */
export function useShellCommands(actions: ShellActions) {
  const [showSettings, setShowSettings] = useState(false)
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [helpPage, setHelpPage] = useState<'guide' | 'about' | null>(null)
  const openSettings = () => actions.request(() => setShowSettings(true))
  return {
    commands: createShellCommands({
      ...actions,
      openSettings,
      openShortcuts: () => setShowShortcuts(true),
      openGuide: () => setHelpPage('guide'),
      openAbout: () => setHelpPage('about'),
    }),
    showSettings,
    showShortcuts,
    helpPage,
    openSettings,
    closeSettings: () => setShowSettings(false),
    closeShortcuts: () => setShowShortcuts(false),
    closeHelp: () => setHelpPage(null),
  }
}
