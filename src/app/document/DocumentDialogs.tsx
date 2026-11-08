import type { useFileCommands } from '../commands/useFileCommands'
import { LocalDocumentsDialog } from '../workspace/LocalDocumentsDialog'
import { RecoverySnapshotsDialog } from '../workspace/RecoverySnapshotsDialog'
import { ScenarioDialog } from '../workspace/ScenarioDialog'
import type { useEditorGuard } from '../workspace/useEditorGuard'
import type { useDocumentFacade } from './useDocumentFacade'
import type { useDocumentSession } from './useDocumentSession'

type DocumentDialogsProps = {
  file: Pick<
    ReturnType<typeof useFileCommands>,
    | 'showScenarios'
    | 'showRecovery'
    | 'localDocumentMode'
    | 'closeScenarios'
    | 'closeRecovery'
    | 'closeLocalDocuments'
  >
  document: Pick<
    ReturnType<typeof useDocumentFacade>,
    'applySavedDocument' | 'handleSaveAs' | 'handleOpenLocalDocument' | 'handleLoadCanvas'
  >
  guard: Pick<ReturnType<typeof useEditorGuard>, 'request' | 'getSignal'>
  session: Pick<ReturnType<typeof useDocumentSession>, 'getDocumentIdentity'>
}

/** Connect File workflow dialogs to the application's existing document owners.
 * @param props - Current File destinations and document capabilities.
 * @param props.file - Dialog visibility and close actions from the command owner.
 * @param props.document - Existing save, open and synchronous snapshot application actions.
 * @param props.guard - Shared draft admission and current cancellation lifetime.
 * @param props.session - Shared document identity reader.
 * @returns Adjacent document dialogs in their application presentation order.
 */
export function DocumentDialogs({ file, document, guard, session }: DocumentDialogsProps) {
  return (
    <>
      {file.showScenarios && (
        <ScenarioDialog
          request={guard.request}
          onClose={file.closeScenarios}
          onApply={snapshot => document.applySavedDocument(snapshot.document)}
        />
      )}
      {file.showRecovery && (
        <RecoverySnapshotsDialog
          operationSignal={guard.getSignal()}
          request={guard.request}
          getDocumentIdentity={session.getDocumentIdentity}
          onApply={document.applySavedDocument}
          onClose={file.closeRecovery}
        />
      )}
      {file.localDocumentMode && (
        <LocalDocumentsDialog
          key={file.localDocumentMode}
          mode={file.localDocumentMode}
          onSaveAs={document.handleSaveAs}
          onOpen={document.handleOpenLocalDocument}
          onOpenSavedSlot={document.handleLoadCanvas}
          onClose={file.closeLocalDocuments}
        />
      )}
    </>
  )
}
