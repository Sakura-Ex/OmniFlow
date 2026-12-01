import type { ReactNode } from 'react'
import { t, useTranslation } from '@/common/i18n'
import { Icon } from '@/common/components/Icon'
import { classNames } from '@/common/components/classNames'
import modal from '@/common/components/Modal.module.css'
import styles from './BoundaryEditor.module.css'

/** Host the planning editor body in the modal, embedded or sidebar frame.
 * @param props - Host mode, heading state and lifecycle actions.
 * @param props.embedded - Keep the editor inside the full settings page.
 * @param props.sidebar - Keep the editor in the coordinated object sidebar.
 * @param props.title - Heading for the current editor scope.
 * @param props.subtitle - Owner name under the heading in the modal host.
 * @param props.dirty - Whether the draft has unapplied changes.
 * @param props.applied - Whether the last save was accepted.
 * @param props.onClose - Dismiss the editor from a modal host.
 * @param props.onDiscard - Restore the committed baseline in a contained host.
 * @param props.onSave - Commit the current draft.
 * @param props.children - Editor body rendered between the header and footer.
 * @returns The host frame with header, body and footer.
 */
export function PlanningEditorShell({
  embedded,
  sidebar,
  title,
  subtitle,
  dirty,
  applied,
  onClose,
  onDiscard,
  onSave,
  children,
}: {
  embedded?: boolean
  sidebar?: boolean
  title: string
  subtitle?: string
  dirty: boolean
  applied: boolean
  onClose: () => void
  onDiscard: () => void
  onSave: () => void
  children: ReactNode
}) {
  useTranslation()
  const contained = embedded || sidebar
  return (
    <div className={contained ? styles.embeddedHost : modal.overlay}>
      <section
        role={contained ? undefined : 'dialog'}
        aria-modal={contained ? undefined : true}
        aria-labelledby={contained ? undefined : 'planning-title'}
        className={classNames(
          contained ? styles.embedded : modal.panel,
          styles.dialog,
          sidebar && styles.sidebar,
        )}
        onKeyDown={event => {
          if (event.key === 'Escape' && !contained) onClose()
        }}
      >
        {!contained && (
          <header className={styles.header}>
            <div>
              <h3 id="planning-title">{title}</h3>
              {subtitle !== undefined && <p>{subtitle}</p>}
            </div>
            <button aria-label={t('canvas.close_settings')} onClick={onClose}>
              <Icon name="close" />
            </button>
          </header>
        )}
        {children}
        <footer className={styles.footer}>
          <span role="status">
            {dirty ? t('settings.pending') : applied ? t('settings.applied') : ''}
          </span>
          <button
            onClick={() => {
              if (contained) onDiscard()
              else onClose()
            }}
          >
            {t(contained ? 'settings.reset' : 'canvas.cancel')}
          </button>
          <button className={styles.primary} onClick={onSave}>
            {t('settings.apply')}
          </button>
        </footer>
      </section>
    </div>
  )
}
