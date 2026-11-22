import { useState, type ComponentProps } from 'react'
import { Icon } from '@/common/components/Icon'
import { useTranslation } from '@/common/i18n'
import { ObjectBrowser } from '@/features/canvas/components/ObjectBrowser'
import { RecipeLibraryPanel } from '@/features/recipe-library/RecipeLibraryPanel'
import { PanelTabs } from './PanelTabs'
import styles from './Workspace.module.css'

/** Borrow pane actions while keeping visibility and document reset independent. */
interface WorkspaceBrowserProps
  extends ComponentProps<typeof ObjectBrowser>, ComponentProps<typeof RecipeLibraryPanel> {
  open: boolean
  generation: number
  /** Close the workspace browser from either the Objects or Recipe Library tab. */
  onClose: () => void
}

/** Compose the persistent browser panes with document-scoped object filters.
 * @param props - Visibility, document generation and application-owned browser actions.
 * @param props.open - Show the mounted sidebar.
 * @param props.generation - Reset object filters when the document is replaced.
 * @param props.onClose - Invoke the workspace sidebar action.
 * @param props.onInstantiate - Commit the reviewed library plan through the application.
 * @param props.getPosition - Read the current insertion origin at preview time.
 * @returns The workspace sidebar with its local tab selection.
 */
export function WorkspaceBrowser({
  open,
  generation,
  onClose,
  onInstantiate,
  getPosition,
  ...objectActions
}: WorkspaceBrowserProps) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<'production' | 'recipes'>('production')
  return (
    <aside className={styles.sidebar} hidden={!open} aria-label={t('workspace.objects')}>
      <PanelTabs
        id="workspace-browser"
        label={t('workspace.objects')}
        items={[
          { value: 'production', label: t('workspace.production') },
          { value: 'recipes', label: t('workspace.recipes') },
        ]}
        value={tab}
        onChange={setTab}
        trailing={
          <button aria-label={t('canvas.close')} onClick={onClose}>
            <Icon name="close" />
          </button>
        }
      />
      <div
        className={styles.browserBody}
        hidden={tab !== 'production'}
        role="tabpanel"
        id="workspace-browser-panel-production"
        aria-labelledby="workspace-browser-tab-production"
      >
        <ObjectBrowser key={generation} {...objectActions} />
      </div>
      <div
        className={styles.browserBody}
        hidden={tab !== 'recipes'}
        role="tabpanel"
        id="workspace-browser-panel-recipes"
        aria-labelledby="workspace-browser-tab-recipes"
      >
        <RecipeLibraryPanel onInstantiate={onInstantiate} getPosition={getPosition} />
      </div>
    </aside>
  )
}
