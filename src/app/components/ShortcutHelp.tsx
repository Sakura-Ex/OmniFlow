import { useEffect, useRef } from 'react'
import { Icon } from '@/common/components/Icon'
import { useTranslation } from '@/common/i18n'
import { isCommandAvailable, type Command } from '../commands/command'
import styles from './ShortcutHelp.module.css'
import { shortcutLabel } from './shortcutLabel'

/** Show only shortcuts supported by the canvas command handler.
 * @param props - Current bound keyed commands and dialog close action.
 * @param props.commands - Registry projection in the established Help display order.
 * @param props.onClose - Return to the canvas.
 * @returns A focus-contained native dialog.
 */
export function ShortcutHelp({
  commands,
  onClose,
}: {
  commands: readonly Command[]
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
        {commands.map(
          command =>
            command.keys && (
              <div key={command.id} aria-disabled={!isCommandAvailable(command)}>
                <dt>{t(command.labelKey)}</dt>
                <dd>
                  <kbd>{shortcutLabel(command.keys, false)}</kbd>
                </dd>
              </div>
            ),
        )}
      </dl>
    </dialog>
  )
}
