import { useId, useRef, useState, type ReactNode } from 'react'
import { Icon } from '@/common/components/Icon'
import { useModalDialog } from '@/common/components/useModalDialog'
import { t, useTranslation } from '@/common/i18n'
import { classNames } from '@/common/components/classNames'
import styles from './NodePresentation.module.css'

/** Explicit temporary inspection in the top layer leaves canvas geometry untouched.
 * @param root0 - Inspection content and trigger label.
 * @param root0.title - Accessible dialog title.
 * @param root0.children - Full node information.
 * @param root0.label - Optional contextual trigger label.
 * @param root0.inline - Fit the glyph into a resource auxiliary row, retaining a larger hit area.
 * @param root0.triggerContent - Optional compact content in place of the detail glyph.
 * @returns A button and modal in the browser's top layer.
 */
export function NodeDetails({
  title,
  children,
  label,
  inline = false,
  triggerContent,
}: {
  title: string
  children: ReactNode
  label?: string
  inline?: boolean
  triggerContent?: ReactNode
}) {
  useTranslation()
  const [modal, setModal] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const { ref: dialog, onCancel } = useModalDialog({
    modal,
    /**
     * Close the controlled node detail dialog.
     * @returns No value.
     */
    onRequestClose: () => setModal(false),
    // Native close owns trigger focus, including Inspect's close-before-navigation path.
    /**
     * Leave focus restoration to the detail trigger's close handler.
     * @returns Null so the native dialog hook leaves focus restoration to the trigger.
     */
    restoreFocus: () => null,
  })
  const titleId = useId()
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={classNames(styles.detailsButton, inline && styles.inlineButton, 'nodrag nopan')}
        title={label ?? t('canvas.nodeDetails')}
        aria-label={label ?? t('canvas.nodeDetails')}
        onKeyDown={event => event.stopPropagation()}
        onClick={event => {
          event.stopPropagation()
          setModal(true)
        }}
      >
        {triggerContent ?? <Icon name="more" size={15} />}
      </button>
      <dialog
        ref={dialog}
        className={classNames(styles.dialog, 'nodrag nopan nowheel')}
        aria-labelledby={titleId}
        onClick={event => event.stopPropagation()}
        onKeyDown={event => event.stopPropagation()}
        onCancel={onCancel}
        onClose={() => {
          setModal(false)
          trigger.current?.focus({ preventScroll: true })
        }}
      >
        <header className={styles.detailsHeader}>
          <strong id={titleId}>{title}</strong>
          <button
            type="button"
            className={styles.detailsButton}
            aria-label={t('canvas.close')}
            onClick={() => setModal(false)}
          >
            <Icon name="close" />
          </button>
        </header>
        <div className={styles.detailsBody}>{children}</div>
      </dialog>
    </>
  )
}
