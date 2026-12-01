import { Component, Suspense, useId, type ReactNode } from 'react'
import { useModalDialog } from '@/common/components/useModalDialog'
import { useTranslation } from '@/common/i18n'
import styles from '../ConstraintTrialDialog.module.css'

/** One independently opened dialog and its owner-controlled dismissal. */
type Props = {
  children: ReactNode
  onClose: () => void
}

/** Give each on-demand dialog an independent loading and failure state. */
export class LazyDialog extends Component<Props, { failed: boolean }> {
  state = { failed: false }

  /** Show a dismissible failure.
   * @returns State for the failed dialog.
   */
  static getDerivedStateFromError() {
    return { failed: true }
  }

  /** @returns Loading feedback, loaded content or a dismissible error. */
  render() {
    const { children, onClose } = this.props
    if (this.state.failed) return <DialogFeedback failed onClose={onClose} />

    return (
      <Suspense fallback={<DialogFeedback failed={false} onClose={onClose} />}>{children}</Suspense>
    )
  }
}

/** Keep keyboard focus in a dismissible modal while its content is unavailable.
 * @param props - Feedback state and dismissal action.
 * @param props.failed - Whether the dialog failed to load.
 * @param props.onClose - Dismiss the current dialog.
 * @returns Modal feedback with an accessible name and status.
 */
function DialogFeedback({ failed, onClose }: { failed: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const title = useId()
  const { ref, onCancel } = useModalDialog({
    onRequestClose: onClose,
    initialFocus: dialog => dialog.querySelector('button'),
  })

  return (
    <dialog ref={ref} className={styles.dialog} aria-labelledby={title} onCancel={onCancel}>
      <p id={title} role={failed ? 'alert' : 'status'}>
        {t(failed ? 'dialog.loadFailed' : 'dialog.loading')}
      </p>
      <button type="button" onClick={onClose}>
        {t('common.close')}
      </button>
    </dialog>
  )
}
