import { classNames } from '@/common/components/classNames'
import { useId, type ComponentProps } from 'react'
import { Icon } from '@/common/components/Icon'
import { useModalDialog } from '@/common/components/useModalDialog'
import { useTranslation } from '@/common/i18n'
import { RecipeEditor } from './RecipeEditor'
import styles from './RecipeEditorSurface.module.css'

/** Change the editor container without replacing its inputs or draft registration. */
type RecipeEditorSurfaceProps = ComponentProps<typeof RecipeEditor> & {
  floating: boolean
  onDock: () => void
}

/** Keep one recipe editor mounted when moving between the sidebar and a dialog.
 * @param props - Recipe editor and presentation properties.
 * @param props.floating - Whether the native dialog is in the modal top layer.
 * @param props.onDock - Return the existing editing session to the sidebar.
 * @returns A stable dialog element containing one persistent recipe editor.
 */
export function RecipeEditorSurface({
  floating,
  onDock,
  ...editorProps
}: RecipeEditorSurfaceProps) {
  const { t } = useTranslation()
  const { ref, onCancel } = useModalDialog({
    modal: floating,
    onRequestClose: onDock,
    /**
     * Leave focus restoration to the recipe editor's caller.
     * @returns Null, so the dialog hook skips focusing an element.
     */
    restoreFocus: () => null,
  })
  const headingId = useId()

  return (
    <dialog
      ref={ref}
      className={classNames(styles.surface, floating ? styles.floating : styles.docked)}
      role={floating ? 'dialog' : 'region'}
      aria-modal={floating ? true : undefined}
      aria-labelledby={floating ? headingId : undefined}
      aria-label={floating ? undefined : t('editor.editRecipe')}
      onKeyDown={event => {
        event.stopPropagation()
      }}
      onCancel={onCancel}
    >
      <header className={styles.header} hidden={!floating}>
        <h2 id={headingId} title={editorProps.node?.data.machine_name}>
          {t('editor.editRecipe')}
        </h2>
        <div className={styles.actions}>
          <button type="button" className={styles.dockButton} onClick={onDock}>
            <Icon name="chevronRight" size={16} />
            {t('workspace.returnToSidebar')}
          </button>
          <button
            type="button"
            className={styles.closeButton}
            aria-label={t('editor.close')}
            onClick={editorProps.onClose}
          >
            <Icon name="close" />
          </button>
        </div>
      </header>
      <div className={styles.content}>
        <RecipeEditor {...editorProps} presentation={floating ? 'window' : 'sidebar'} />
      </div>
    </dialog>
  )
}
