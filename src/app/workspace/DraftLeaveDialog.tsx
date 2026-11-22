import { useModalDialog } from '@/common/components/useModalDialog'
import { useTranslation } from '@/common/i18n'
import styles from './Workspace.module.css'

/** Keep the pending navigation reversible until the active draft is resolved.
 * @param props - Validated save, discard and cancellation actions.
 * @param props.saving - Whether a save is already in progress.
 * @param props.onSave - Save and continue only after validation succeeds.
 * @param props.onDiscard - Discard the active editor draft and continue.
 * @param props.onCancel - Restore the original selection and editor.
 * @returns A native modal dialog with focus containment and restoration.
 */
export function DraftLeaveDialog({
  saving,
  onSave,
  onDiscard,
  onCancel,
}: {
  saving: boolean
  /** Save the editor draft before proceeding with the queued action. */
  onSave: () => Promise<void>
  /** Discard the editor draft and proceed with the queued action. */
  onDiscard: () => void
  /** Keep editing and cancel the queued action. */
  onCancel: () => void
}) {
  const { t } = useTranslation()
  const { ref, onCancel: cancel } = useModalDialog({
    /** Treat dismissing the leave dialog like cancelling the queued action. */
    onRequestClose: () => {
      if (!saving) onCancel()
    },
  })
  return (
    <dialog
      ref={ref}
      className={styles.leaveDialog}
      aria-labelledby="workspace-leave-title"
      onCancel={cancel}
    >
      <h3 id="workspace-leave-title">{t('workspace.unsavedTitle')}</h3>
      <p>{t('workspace.unsavedDescription')}</p>
      <footer>
        <button disabled={saving} onClick={onCancel} autoFocus>
          {t('workspace.keepEditing')}
        </button>
        <button disabled={saving} onClick={onDiscard}>
          {t('workspace.discard')}
        </button>
        <button
          disabled={saving}
          onClick={() => {
            void onSave()
          }}
        >
          {t('workspace.saveContinue')}
        </button>
      </footer>
    </dialog>
  )
}
