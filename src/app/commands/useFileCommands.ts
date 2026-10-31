import { useState } from 'react'
import type { LocalDocumentsMode } from '../workspace/LocalDocumentsDialog'
import { createFileCommands, type FileCommandBindings } from './fileCommands'

/** File IO remains owned by the document hook; this hook owns File dialog entry state. */
type FileActions = Pick<
  FileCommandBindings,
  'request' | 'newDocument' | 'save' | 'importJson' | 'exportJson'
>

/** Bind current File actions and own their dialog destinations without invoking IO in render.
 * @param actions - Document-owner actions, invoked only after dispatch and existing authorization.
 * @returns Bound commands, dialog state and explicit close actions.
 */
export function useFileCommands(actions: FileActions) {
  const [localDocumentMode, setLocalDocumentMode] = useState<LocalDocumentsMode | null>(null)
  const [showExamples, setShowExamples] = useState(false)
  const [showScenarios, setShowScenarios] = useState(false)
  const [showRecovery, setShowRecovery] = useState(false)
  return {
    commands: createFileCommands({
      ...actions,
      openLocalDocuments: setLocalDocumentMode,
      openExamples: () => setShowExamples(true),
      openScenarios: () => setShowScenarios(true),
      openRecovery: () => setShowRecovery(true),
    }),
    localDocumentMode,
    showExamples,
    showScenarios,
    showRecovery,
    closeLocalDocuments: () => setLocalDocumentMode(null),
    closeExamples: () => setShowExamples(false),
    closeScenarios: () => setShowScenarios(false),
    closeRecovery: () => setShowRecovery(false),
  }
}
