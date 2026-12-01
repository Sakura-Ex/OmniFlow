import { memo, useEffect, useLayoutEffect, useRef, useState, type ComponentProps } from 'react'
import { Icon } from '@/common/components/Icon'
import { useTranslation } from '@/common/i18n'
import { ObjectBrowser } from '@/features/canvas/components/ObjectBrowser'
import type { RecipeLibraryPanel } from '@/features/recipe-library/RecipeLibraryPanel'
import { PanelTabs } from './PanelTabs'
import styles from './Workspace.module.css'

const PersistentObjectBrowser = memo(ObjectBrowser)

/** Keep interaction capabilities current without rerendering the table on parent movement. */
type ObjectActions = Omit<ComponentProps<typeof ObjectBrowser>, 'canReturn'>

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
 * @param props.open - Show the sidebar and activate its selected pane.
 * @param props.generation - Reset object filters when the document is replaced.
 * @param props.onClose - Invoke the workspace sidebar action.
 * @param props.onInstantiate - Commit the reviewed library plan through the application.
 * @param props.getPosition - Read the current insertion origin at preview time.
 * @param props.canReturn - Whether object navigation has a previous view.
 * @returns The workspace sidebar with its local tab selection.
 */
export function WorkspaceBrowser({
  open,
  generation,
  onClose,
  onInstantiate,
  getPosition,
  canReturn,
  ...objectActions
}: WorkspaceBrowserProps) {
  const { t } = useTranslation()
  const [tab, setTab] = useState<'production' | 'recipes'>('production')
  const [visited, setVisited] = useState({ production: false, recipes: false })
  const [library, setLibrary] = useState<typeof RecipeLibraryPanel | 'failed'>()
  const [loadAttempt, retryLoad] = useState(0)

  const latestActions = useRef(objectActions)
  const [browserActions] = useState<ObjectActions>(() => ({
    onGroup: (action, onApplied) => latestActions.current.onGroup(action, onApplied),
    onSelectMany: ids => latestActions.current.onSelectMany(ids),
    onLocateMany: ids => latestActions.current.onLocateMany(ids),
    onSelect: id => latestActions.current.onSelect(id),
    onLocate: id => latestActions.current.onLocate(id),
    onReturn: () => latestActions.current.onReturn(),
  }))
  useLayoutEffect(() => {
    latestActions.current = objectActions
  }, [objectActions])

  // Latch the first visible activation so hiding a pane preserves its state and work.
  if (open && !visited[tab]) setVisited({ ...visited, [tab]: true })
  useEffect(() => {
    if (!visited.recipes) return
    let active = true
    void import('@/features/recipe-library/RecipeLibraryPanel').then(
      module => {
        if (active) setLibrary(() => module.RecipeLibraryPanel)
      },
      () => {
        if (active) setLibrary('failed')
      },
    )
    return () => {
      active = false
    }
  }, [visited.recipes, loadAttempt])

  const Library = typeof library === 'function' ? library : null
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
        {visited.production && (
          <PersistentObjectBrowser key={generation} {...browserActions} canReturn={canReturn} />
        )}
      </div>
      <div
        className={styles.browserBody}
        hidden={tab !== 'recipes'}
        role="tabpanel"
        id="workspace-browser-panel-recipes"
        aria-labelledby="workspace-browser-tab-recipes"
      >
        {Library && <Library onInstantiate={onInstantiate} getPosition={getPosition} />}
        {visited.recipes &&
          !Library &&
          (library === 'failed' ? (
            <div>
              <p role="alert">
                {t(loadAttempt > 0 ? 'library.panelLoadFailedAgain' : 'library.panelLoadFailed')}
              </p>
              <button
                type="button"
                onClick={() => {
                  setLibrary(undefined)
                  retryLoad(attempt => attempt + 1)
                  document.getElementById('workspace-browser-tab-recipes')?.focus()
                }}
              >
                {t('library.retryPanelLoad')}
              </button>
            </div>
          ) : (
            <p role="status">{t('library.panelLoading')}</p>
          ))}
      </div>
    </aside>
  )
}
