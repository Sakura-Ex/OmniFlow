import { useEffect, useRef } from 'react'
import { version } from '../../../package.json'
import { useTranslation } from '@/common/i18n'
import styles from '../workspace/ConstraintTrialDialog.module.css'

const sections = [
  'start',
  'library',
  'connect',
  'organize',
  'calculate',
  'analyze',
  'build',
  'save',
] as const

/** Present product guidance or verified application information in a native modal.
 * @param props - Requested help page and dismissal action.
 * @param props.page - User guide or application information.
 * @param props.onClose - Dismiss the modal and restore its originating focus.
 * @returns A keyboard-accessible guide or about dialog.
 */
export function ProductHelpDialog({
  page,
  onClose,
}: {
  page: 'guide' | 'about'
  onClose: () => void
}) {
  const { t } = useTranslation()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current,
      focus = document.activeElement
    element?.showModal()
    return () => {
      element?.close()
      if (focus instanceof HTMLElement && focus.isConnected) focus.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="product-help-title"
      onCancel={event => {
        event.preventDefault()
        onClose()
      }}
    >
      <h2 id="product-help-title">{t(page === 'guide' ? 'guide.title' : 'about.title')}</h2>
      {page === 'guide' ? (
        sections.map(section => (
          <section key={section} aria-labelledby={`guide-${section}-title`}>
            <h3 id={`guide-${section}-title`}>{t(`guide.${section}.title`)}</h3>
            <ol>
              {t(`guide.${section}.body`)
                .split('\n')
                .map((step, index) => (
                  <li key={index}>{step}</li>
                ))}
            </ol>
          </section>
        ))
      ) : (
        <>
          <h3>OmniFlow</h3>
          <p>{t('about.version', { version })}</p>
          <p>{t('about.description')}</p>
          <p>
            <a
              href="https://github.com/Sakura-Ex/OmniFlow"
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('about.repository')}
            </a>
          </p>
        </>
      )}
      <footer>
        <button autoFocus onClick={onClose}>
          {t('common.close')}
        </button>
      </footer>
    </dialog>
  )
}
