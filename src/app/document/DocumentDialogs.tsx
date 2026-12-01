import { lazy, type ComponentProps } from 'react'
import type { useFileCommands } from '../commands/useFileCommands'
import { ClipboardPasteDialog } from '../workspace/ClipboardPasteDialog'
import { DraftLeaveDialog } from '../workspace/DraftLeaveDialog'
import { LocalDocumentsDialog } from '../workspace/LocalDocumentsDialog'
import { RecoverySnapshotsDialog } from '../workspace/RecoverySnapshotsDialog'
import { LazyDialog } from '../workspace/dialogs/LazyDialog'
import type { useEditorGuard } from '../workspace/useEditorGuard'
import type { useDocumentFacade } from './useDocumentFacade'
import type { useDocumentSession } from './useDocumentSession'

const ScenarioDialog = lazy(() =>
  import('../workspace/ScenarioDialog').then(module => ({ default: module.ScenarioDialog })),
)

/** Existing document owners and the pending clipboard review needed by this UI composition. */
type DocumentDialogsProps = {
  pasteReview: ComponentProps<typeof ClipboardPasteDialog> | null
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
  guard: Pick<
    ReturnType<typeof useEditorGuard>,
    'request' | 'getSignal' | 'asking' | 'saving' | 'save' | 'discard' | 'cancel'
  >
  session: Pick<ReturnType<typeof useDocumentSession>, 'getDocumentIdentity'>
}

/** Connect document edit review and File dialogs to the application's existing owners.
 * @param props - Current File destinations and document capabilities.
 * @param props.pasteReview - Pending review owned by the existing clipboard hook.
 * @param props.file - Dialog visibility and close actions from the command owner.
 * @param props.document - Existing save, open and synchronous snapshot application actions.
 * @param props.guard - Shared draft review, admission and current cancellation lifetime.
 * @param props.session - Shared document identity reader.
 * @returns Adjacent document dialogs in their application presentation order.
 */
export function DocumentDialogs({
  pasteReview,
  file,
  document,
  guard,
  session,
}: DocumentDialogsProps) {
  return (
    <>
      {pasteReview && <ClipboardPasteDialog {...pasteReview} />}
      {guard.asking && (
        <DraftLeaveDialog
          saving={guard.saving}
          onSave={guard.save}
          onDiscard={guard.discard}
          onCancel={guard.cancel}
        />
      )}
      {file.showScenarios && (
        <LazyDialog onClose={file.closeScenarios}>
          <ScenarioDialog
            request={guard.request}
            onClose={file.closeScenarios}
            onApply={snapshot => document.applySavedDocument(snapshot.document)}
          />
        </LazyDialog>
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
