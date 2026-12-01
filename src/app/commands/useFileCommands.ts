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
      /**
       * Display the example document picker.
       * @returns {void}
       */
      openExamples: () => setShowExamples(true),
      /**
       * Display the scenario comparison dialog.
       * @returns {void}
       */
      openScenarios: () => setShowScenarios(true),
      /**
       * Display the recovery snapshot picker.
       * @returns {void}
       */
      openRecovery: () => setShowRecovery(true),
    }),
    localDocumentMode,
    showExamples,
    showScenarios,
    showRecovery,
    /**
     * Close the local documents dialog.
     * @returns {void}
     */
    closeLocalDocuments: () => setLocalDocumentMode(null),
    /**
     * Close the example document picker.
     * @returns {void}
     */
    closeExamples: () => setShowExamples(false),
    /**
     * Close the scenario dialog.
     * @returns {void}
     */
    closeScenarios: () => setShowScenarios(false),
    /**
     * Close the recovery snapshot picker.
     * @returns {void}
     */
    closeRecovery: () => setShowRecovery(false),
  }
}
