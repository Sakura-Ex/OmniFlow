import { useEffect, useRef } from 'react'
import { Icon } from '@/common/components/Icon'
import { useTranslation, type UiTranslationKey } from '@/common/i18n'
import styles from './ShortcutHelp.module.css'
import { shortcutLabel } from './shortcutLabel'

const shortcuts: Array<[UiTranslationKey, string]> = [
  ['action.undo', 'Z'],
  ['action.redo', 'Shift+Z / Y'],
  ['action.copy', 'C'],
  ['action.cut', 'X'],
  ['action.paste', 'V'],
  ['action.duplicate', 'D'],
  ['action.selectAll', 'A'],
]

/** Show only shortcuts supported by the canvas command handler.
 * @param props - Dialog close action.
 * @param props.onClose - Return to the canvas.
 * @returns A focus-contained native dialog.
 */
export function ShortcutHelp({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation()
  const dialog = useRef<HTMLDialogElement>(null)
  const labels: Array<readonly [UiTranslationKey, string]> = [
    ...shortcuts.map(([key, chord]) => [key, shortcutLabel(chord)] as const),
    ['action.clearSelection', 'Escape'],
    ['action.delete', 'Delete / Backspace'],
  ]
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
        {labels.map(([key, chord]) => (
          <div key={key}>
            <dt>{t(key)}</dt>
            <dd>
              <kbd>{chord}</kbd>
            </dd>
          </div>
        ))}
      </dl>
    </dialog>
  )
}
