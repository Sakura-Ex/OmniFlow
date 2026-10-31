import { useEffect, useRef } from 'react'
import { Icon } from '@/common/components/Icon'
import { useTranslation } from '@/common/i18n'
import { canvasShortcuts } from '../commands/shortcutMetadata'
import styles from './ShortcutHelp.module.css'
import { shortcutLabel } from './shortcutLabel'

/** Show only shortcuts supported by the canvas command handler.
 * @param props - Dialog close action.
 * @param props.onClose - Return to the canvas.
 * @returns A focus-contained native dialog.
 */
export function ShortcutHelp({ onClose }: { onClose: () => void }) {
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
      aria-labelledby="shortcut-help-title"
      onCancel={event => {
        event.preventDefault()
        onClose()
      }}
    >
      <header>
        <h2 id="shortcut-help-title">{t('action.shortcuts')}</h2>
        <button type="button" autoFocus onClick={onClose} aria-label={t('common.close')}>
          <Icon name="close" />
        </button>
      </header>
      <p>{t('help.shortcutsHint')}</p>
      <dl>
        {Object.values(canvasShortcuts).map(shortcut => (
          <div key={shortcut.labelKey}>
            <dt>{t(shortcut.labelKey)}</dt>
            <dd>
              <kbd>{shortcutLabel(shortcut.keys, false)}</kbd>
            </dd>
          </div>
        ))}
      </dl>
    </dialog>
  )
}
