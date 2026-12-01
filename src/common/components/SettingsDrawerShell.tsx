import { t, useTranslation } from '@/common/i18n'
import { Icon } from '@/common/components/Icon'
import type { ReactNode } from 'react'
import modalStyles from '@/common/components/Modal.module.css'
import { classNames } from './classNames'
import styles from './SettingsDrawerShell.module.css'

/**
 *
 */
type SettingsDrawerShellProps = {
  title: string
  eyebrow?: string
  /** Request dismissal of the settings drawer. */
  /** Request dismissal of the settings drawer. */
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  embedded?: boolean
}

/**
 * Reusable modal/drawer shell component for settings panels.
 * Renders an overlay with a centered panel containing a title, optional eyebrow text,
 * close button, body content area, and optional footer.
 *
 * @param props - Component props
 * @param props.title - Modal title text
 * @param props.eyebrow - Optional small label displayed above the title
 * @param props.onClose - Callback invoked when the overlay is clicked or close button pressed
 * @param props.children - Body content rendered inside the modal
 * @param props.footer - Optional footer content rendered at the bottom of the modal
 * @param props.embedded - Render only content inside the full settings page.
 * @returns Rendered JSX element for the settings drawer shell.
 */
export function SettingsDrawerShell({
  title,
  eyebrow,
  onClose,
  children,
  footer,
  embedded,
}: SettingsDrawerShellProps) {
  useTranslation()
  if (embedded)
    return (
      <section className={styles.embedded}>
        <div className={styles.body}>{children}</div>
        {footer && <footer className={styles.footer}>{footer}</footer>}
      </section>
    )
  return (
    <div className={modalStyles.overlay} onClick={onClose} role="presentation">
      <div
        className={classNames(modalStyles.panel, styles.modal)}
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <header className={modalStyles.header}>
          <div>
            {eyebrow && <p className={modalStyles.eyebrow}>{eyebrow}</p>}
            <h3 className={styles.title}>{title}</h3>
          </div>
          <button className={modalStyles.closeBtn} onClick={onClose} aria-label={t('canvas.close')}>
            <Icon name="close" size={16} />
          </button>
        </header>

        <div className={styles.body}>{children}</div>

        {footer && <footer className={styles.footer}>{footer}</footer>}
      </div>
    </div>
  )
}
