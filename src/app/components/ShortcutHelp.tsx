import { Icon } from '@/common/components/Icon'
import { useModalDialog } from '@/common/components/useModalDialog'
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
  /** Close the keyboard shortcut reference. */
  onClose: () => void
}) {
  const { t } = useTranslation()
  const { ref, onCancel } = useModalDialog({ onRequestClose: onClose })
  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-labelledby="shortcut-help-title"
      onCancel={onCancel}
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
