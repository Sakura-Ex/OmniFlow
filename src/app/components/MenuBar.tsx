import { useRef } from 'react'
import type { ComponentProps, KeyboardEvent, RefObject } from 'react'
import { Icon } from '@/common/components/Icon'
import { useTranslation } from '@/common/i18n'
import styles from './MenuBar.module.css'
import { shortcutLabel as shortcut } from './shortcutLabel'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { NODE_DISPLAY_MODES } from '@/common/types/nodeDisplay'
import type { ManualLayoutAction } from '@/features/canvas/manualLayout'
import type { ProductionLayoutDirection } from '@/features/canvas/productionLayout'
import type { NetworkTraceMode } from '@/features/calculation/networkTrace'

/** Optional capabilities stay visibly unavailable until a real handler is supplied. */
export type MenuBarProps = {
  isDirty?: boolean
  documentName?: string | null
  menuRef: RefObject<HTMLDivElement | null>
  openMenu: string | null
  setOpenMenu: (menu: string | null) => void
  handleMenuAction: (action: () => void) => void
  handleSaveCanvas: () => void
  handleLoadCanvas: () => void
  handleExportJson: () => void
  handleImportClick: () => void
  undo: () => void
  redo: () => void
  handleCopy: () => Promise<unknown>
  handleCut: () => void
  handlePaste: () => void
  handleDuplicate: () => void
  handleSelectAll: () => void
  handleClearSelection: () => void
  handleDeleteSelected: () => void
  handleDeleteSelectedNodes: () => void
  handleDeleteSelectedEdges: () => void
  handleClear: () => void
  handleAddSplitter: () => void
  handleAddSource: () => void
  handleAddFurnace: () => void
  handleAddTarget: () => void
  handleAddCustomRecipe: () => void
  handleAutoFillSelected: () => void
  handleFitView: () => void
  handleCalculate: () => Promise<void>
  onOpenSettings: () => void
  onNewCanvas?: () => void
  onSaveAs?: () => void
  onOpenRecent?: () => void
  onOpenExample?: () => void
  onManualLayout?: (action: ManualLayoutAction) => void
  onProductionLayout?: (direction: ProductionLayoutDirection, byGroup?: boolean) => void
  onTraceSelection?: (mode: NetworkTraceMode) => void
  includeGlobalBus?: boolean
  onToggleGlobalBus?: () => void
  selectedNodeCount?: number
  onGroupSelection?: () => void
  onRenameGroup?: () => void
  onUngroup?: () => void
  hasSelectedGroup?: boolean
  handleInvertSelection?: () => void
  handleFocusSelection?: () => void
  handleZoom100?: () => void
  onOpenScenarios?: () => void
  onOpenRecovery?: () => void
  onOpenParameterScan?: () => void
  onOpenConstructionReport?: () => void
  onOpenProblems?: () => void
  onReturnView?: () => void
  canReturnView?: boolean
  onToggleObjects?: () => void
  onToggleProperties?: () => void
  showObjects?: boolean
  showProperties?: boolean
  onToggleResults?: () => void
  onToggleEdgeLabels?: () => void
  onOpenShortcuts?: () => void
  onOpenGuide?: () => void
  onOpenAbout?: () => void
  showResults?: boolean
  showEdgeLabels?: boolean
  canUndo?: boolean
  canRedo?: boolean
  hasSelection?: boolean
  hasSelectedNodes?: boolean
  hasSelectedEdges?: boolean
  hasSelectedRecipes?: boolean
  hasCanvasContent?: boolean
  isCalculating?: boolean
  status?: {
    kind: 'idle' | 'running' | 'success' | 'feasible' | 'stale' | 'error' | 'retained'
    message?: string
  }
}

/** One flat action row; missing actions are distinct from context-disabled actions. */
type MenuAction = {
  label: string
  icon: ComponentProps<typeof Icon>['name']
  action?: () => void | Promise<void>
  shortcut?: string
  disabled?: boolean
  checked?: boolean
  radio?: boolean
  groupLabel?: string
  danger?: boolean
}

const mainMenuIds = ['file', 'edit', 'select', 'add', 'arrange', 'view', 'layout'] as const
const utilityMenuIds = ['settings', 'help'] as const
const menuIds = [...mainMenuIds, ...utilityMenuIds] as const

/** Render the document menus and the single primary calculation action.
 * @param props - Existing canvas commands and explicitly supported optional capabilities.
 * @returns Accessible menu bar with flat command groups.
 */
export function MenuBar(props: MenuBarProps) {
  const { t } = useTranslation()
  const nodeDisplayMode = useNodeDisplayStore(state => state.mode)
  const triggers = useRef<Record<string, HTMLButtonElement | null>>({})
  const {
    openMenu,
    setOpenMenu,
    menuRef,
    handleMenuAction,
    hasSelection = true,
    hasSelectedNodes = true,
    hasSelectedEdges = true,
    hasSelectedRecipes = true,
    hasCanvasContent = true,
  } = props
  const menus: Record<(typeof menuIds)[number], (MenuAction | null)[]> = {
    file: [
      { label: t('action.new'), icon: 'plus', action: props.onNewCanvas },
      { label: t('action.open'), icon: 'folder', action: props.handleLoadCanvas },
      { label: t('action.recent'), icon: 'clock', action: props.onOpenRecent },
      null,
      { label: t('action.save'), icon: 'save', action: props.handleSaveCanvas },
      { label: t('action.saveAs'), icon: 'save', action: props.onSaveAs },
      { label: t('scenario.title'), icon: 'folder', action: props.onOpenScenarios },
      { label: t('recovery.title'), icon: 'clock', action: props.onOpenRecovery },
      null,
      { label: t('action.import'), icon: 'upload', action: props.handleImportClick },
      { label: t('action.export'), icon: 'download', action: props.handleExportJson },
      { label: t('action.extractSelection'), icon: 'duplicate' },
      null,
      { label: t('action.example'), icon: 'folder', action: props.onOpenExample },
    ],
    edit: [
      {
        label: t('action.undo'),
        icon: 'undo',
        action: props.undo,
        shortcut: shortcut('Z'),
        disabled: props.canUndo === false,
      },
      {
        label: t('action.redo'),
        icon: 'redo',
        action: props.redo,
        shortcut: shortcut('Shift+Z / Y'),
        disabled: props.canRedo === false,
      },
      null,
      {
        label: t('action.cut'),
        icon: 'cut',
        action: props.handleCut,
        shortcut: shortcut('X'),
        disabled: !hasSelectedNodes,
      },
      {
        label: t('action.copy'),
        icon: 'copy',
        action: async () => {
          await props.handleCopy()
        },
        shortcut: shortcut('C'),
        disabled: !hasSelectedNodes,
      },
      {
        label: t('action.paste'),
        icon: 'paste',
        action: props.handlePaste,
        shortcut: shortcut('V'),
      },
      {
        label: t('action.duplicate'),
        icon: 'duplicate',
        action: props.handleDuplicate,
        shortcut: shortcut('D'),
        disabled: !hasSelectedNodes,
      },
      null,
      {
        label: t('action.delete'),
        icon: 'trash',
        action: props.handleDeleteSelected,
        shortcut: 'Del / ⌫',
        disabled: !hasSelection,
        danger: true,
      },
      {
        label: t('action.deleteNodes'),
        icon: 'trash',
        action: props.handleDeleteSelectedNodes,
        disabled: !hasSelectedNodes,
        danger: true,
      },
      {
        label: t('action.deleteEdges'),
        icon: 'unlink',
        action: props.handleDeleteSelectedEdges,
        disabled: !hasSelectedEdges,
        danger: true,
      },
      null,
      {
        label: t('action.autofill'),
        icon: 'wand',
        action: props.handleAutoFillSelected,
        disabled: !hasSelectedRecipes,
      },
      {
        label: t('action.clear'),
        icon: 'clear',
        action: props.handleClear,
        disabled: !hasCanvasContent,
        danger: true,
      },
    ],
    select: [
      {
        label: t('action.selectAll'),
        icon: 'selectAll',
        action: props.handleSelectAll,
        shortcut: shortcut('A'),
        disabled: !hasCanvasContent,
      },
      {
        label: t('action.clearSelection'),
        icon: 'clearSelection',
        action: props.handleClearSelection,
        shortcut: 'Esc',
        disabled: !hasSelection,
      },
      {
        label: t('action.invertSelection'),
        icon: 'selectAll',
        action: props.handleInvertSelection,
        disabled: !hasCanvasContent,
      },
      null,
      {
        label: t('action.selectUpstream'),
        icon: 'undo',
        action: props.onTraceSelection ? () => props.onTraceSelection!('upstream') : undefined,
        disabled: !hasSelectedNodes,
      },
      {
        label: t('action.selectDownstream'),
        icon: 'redo',
        action: props.onTraceSelection ? () => props.onTraceSelection!('downstream') : undefined,
        disabled: !hasSelectedNodes,
      },
      {
        label: t('action.selectDirectUpstream'),
        icon: 'undo',
        action: props.onTraceSelection
          ? () => props.onTraceSelection!('directUpstream')
          : undefined,
        disabled: !hasSelectedNodes,
      },
      {
        label: t('action.selectDirectDownstream'),
        icon: 'redo',
        action: props.onTraceSelection
          ? () => props.onTraceSelection!('directDownstream')
          : undefined,
        disabled: !hasSelectedNodes,
      },
      {
        label: t('action.selectConnectedLine'),
        icon: 'link',
        action: props.onTraceSelection ? () => props.onTraceSelection!('connected') : undefined,
        disabled: !hasSelectedNodes,
      },
      {
        label: t('action.selectBetweenNodes'),
        icon: 'link',
        action: props.onTraceSelection ? () => props.onTraceSelection!('between') : undefined,
        disabled: props.selectedNodeCount !== 2,
      },
      null,
      {
        label: t('action.includeGlobalBus'),
        icon: 'link',
        action: props.onToggleGlobalBus,
        checked: props.includeGlobalBus,
      },
    ],
    arrange: [
      ...(
        [
          ['horizontal', 'action.arrangeLeftToRight'],
          ['vertical', 'action.arrangeTopToBottom'],
        ] as const
      ).map(([direction, label]): MenuAction => ({
        label: t(label),
        icon: 'wand',
        action: props.onProductionLayout ? () => props.onProductionLayout!(direction) : undefined,
        disabled: (props.selectedNodeCount ?? 0) < 2,
      })),
      ...(
        [
          ['horizontal', 'action.arrangeGroupsLeftToRight'],
          ['vertical', 'action.arrangeGroupsTopToBottom'],
        ] as const
      ).map(([direction, label]): MenuAction => ({
        label: t(label),
        icon: 'folder',
        action: props.onProductionLayout
          ? () => props.onProductionLayout!(direction, true)
          : undefined,
        disabled: (props.selectedNodeCount ?? 0) < 2,
      })),
      null,
      ...(
        [
          ['left', 'action.alignLeft'],
          ['center', 'action.alignCenter'],
          ['right', 'action.alignRight'],
          ['top', 'action.alignTop'],
          ['middle', 'action.alignMiddle'],
          ['bottom', 'action.alignBottom'],
        ] as const
      ).map(([direction, label]): MenuAction => ({
        label: t(label),
        icon: 'selectAll',
        action: props.onManualLayout ? () => props.onManualLayout!(direction) : undefined,
        disabled: (props.selectedNodeCount ?? 0) < 2,
      })),
      null,
      ...(
        [
          ['horizontal', 'action.distributeHorizontally'],
          ['vertical', 'action.distributeVertically'],
        ] as const
      ).map(([direction, label]): MenuAction => ({
        label: t(label),
        icon: 'selectAll',
        action: props.onManualLayout ? () => props.onManualLayout!(direction) : undefined,
        disabled: (props.selectedNodeCount ?? 0) < 3,
      })),
      null,
      {
        label: t('action.groupSelection'),
        icon: 'folder',
        action: props.onGroupSelection,
        disabled: !hasSelectedNodes,
      },
      {
        label: t('action.renameGroup'),
        icon: 'folder',
        action: props.onRenameGroup,
        disabled: !props.hasSelectedGroup,
      },
      {
        label: t('action.ungroup'),
        icon: 'unlink',
        action: props.onUngroup,
        disabled: !props.hasSelectedGroup,
      },
    ],
    add: [
      { label: t('action.recipe'), icon: 'plus', action: props.handleAddFurnace },
      { label: t('action.source'), icon: 'plus', action: props.handleAddSource },
      { label: t('action.target'), icon: 'plus', action: props.handleAddTarget },
      { label: t('action.splitter'), icon: 'plus', action: props.handleAddSplitter },
      null,
      { label: t('action.customRecipe'), icon: 'plus', action: props.handleAddCustomRecipe },
    ],
    view: [
      {
        label: t('action.fitView'),
        icon: 'fitView',
        action: props.handleFitView,
        disabled: !hasCanvasContent,
      },
      {
        label: t('action.focusSelection'),
        icon: 'fitView',
        action: props.handleFocusSelection,
        disabled: !hasSelection,
      },
      {
        label: t('action.returnView'),
        icon: 'undo',
        action: props.onReturnView,
        disabled: !props.canReturnView,
      },
      { label: t('action.zoom100'), icon: 'fitView', action: props.handleZoom100 },
      { label: t('action.locateProblemNodes'), icon: 'warning', action: props.onOpenProblems },
      { label: t('build.title'), icon: 'folder', action: props.onOpenConstructionReport },
      {
        label: t('scan.title'),
        icon: 'settings',
        action: props.onOpenParameterScan,
        disabled: !hasCanvasContent,
      },
      null,
      {
        label: t('action.results'),
        icon: 'check',
        action: props.onToggleResults,
        checked: props.showResults,
      },
      {
        label: t('action.edgeLabels'),
        icon: 'link',
        action: props.onToggleEdgeLabels,
        checked: props.showEdgeLabels,
      },
      null,
      ...NODE_DISPLAY_MODES.map((mode, index): MenuAction => ({
        label: t(`nodeDisplay.${mode}`),
        icon: 'selectAll',
        radio: true,
        groupLabel: index === 0 ? t('nodeDisplay.label') : undefined,
        checked: nodeDisplayMode === mode,
        action: () => useNodeDisplayStore.getState().selectMode(mode),
      })),
    ],
    layout: [
      {
        label: t('action.leftSidebar'),
        icon: 'folder',
        action: props.onToggleObjects,
        checked: props.showObjects ?? false,
      },
      {
        label: t('action.rightSidebar'),
        icon: 'settings',
        action: props.onToggleProperties,
        checked: props.showProperties ?? false,
      },
    ],
    settings: [],
    help: [
      { label: t('action.shortcuts'), icon: 'selectAll', action: props.onOpenShortcuts },
      { label: t('action.guide'), icon: 'folder', action: props.onOpenGuide },
      { label: t('action.about'), icon: 'settings', action: props.onOpenAbout },
    ],
  }
  const focusItems = (id: string, last = false) => {
    requestAnimationFrame(() => {
      const items = menuRef.current?.querySelectorAll<HTMLButtonElement>(
        `[data-menu="${id}"] button:not(:disabled)`,
      )
      items?.[last ? items.length - 1 : 0]?.focus()
    })
  }
  const switchMenu = (id: string, focus = false, last = false) => {
    setOpenMenu(id === 'settings' ? null : id)
    if (focus && id !== 'settings') focusItems(id, last)
  }
  const closeMenu = () => {
    if (openMenu) triggers.current[openMenu]?.focus()
    setOpenMenu(null)
  }
  const onTriggerKeyDown = (
    event: KeyboardEvent<HTMLButtonElement>,
    id: (typeof menuIds)[number],
  ) => {
    if (
      ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape'].includes(
        event.key,
      )
    ) {
      event.preventDefault()
      event.stopPropagation()
      if (event.key === 'Escape') closeMenu()
      else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (id !== 'settings') switchMenu(id, true, event.key === 'ArrowUp')
      } else {
        const index = menuIds.indexOf(id)
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? menuIds.length - 1
              : (index + (event.key === 'ArrowRight' ? 1 : -1) + menuIds.length) % menuIds.length
        // The fixed nonempty menu tuple and member ID keep this index in bounds.
        const nextId = menuIds[next]!
        triggers.current[nextId]?.focus()
        if (openMenu) switchMenu(nextId)
      }
    }
  }
  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>, id: (typeof menuIds)[number]) => {
    if (event.key === 'Tab') {
      setOpenMenu(null)
      return
    }
    if (
      !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'Escape'].includes(
        event.key,
      )
    )
      return
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') closeMenu()
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const index =
        (menuIds.indexOf(id) + (event.key === 'ArrowRight' ? 1 : -1) + menuIds.length) %
        menuIds.length
      // Wrapping a member index stays within the fixed nonempty menu tuple.
      const nextId = menuIds[index]!
      triggers.current[nextId]?.focus()
      switchMenu(nextId, true)
    } else {
      const items = [
        ...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
      ]
      const current = items.indexOf(document.activeElement as HTMLButtonElement)
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? items.length - 1
            : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      items[next]?.focus()
    }
  }
  const renderMenu = (id: (typeof menuIds)[number]) => (
    <div className={styles.group} key={id}>
      <button
        ref={element => {
          triggers.current[id] = element
        }}
        className={styles.trigger}
        type="button"
        role="menuitem"
        aria-haspopup={id === 'settings' ? 'dialog' : 'menu'}
        aria-expanded={id === 'settings' ? undefined : openMenu === id}
        aria-controls={id === 'settings' ? 'application-settings' : `canvas-menu-${id}`}
        id={`canvas-menu-trigger-${id}`}
        data-workspace-properties-toggle={id === 'layout' ? '' : undefined}
        onClick={() => {
          if (id === 'settings') handleMenuAction(props.onOpenSettings)
          else setOpenMenu(openMenu === id ? null : id)
        }}
        onPointerEnter={() => {
          if (openMenu && openMenu !== id) switchMenu(id)
        }}
        onKeyDown={event => onTriggerKeyDown(event, id)}
      >
        {t(`menu.${id}`)}
        {id !== 'settings' && <Icon name="chevronDown" size={12} />}
      </button>
      {openMenu === id && (
        <div
          className={`${styles.dropdown} ${id === 'help' || id === 'settings' ? styles.alignEnd : ''}`}
          role="menu"
          aria-labelledby={`canvas-menu-trigger-${id}`}
          id={`canvas-menu-${id}`}
          data-menu={id}
          onKeyDown={event => onMenuKeyDown(event, id)}
        >
          {menus[id].map((item, index) =>
            item === null ? (
              <div key={`divider-${index}`} role="separator" className={styles.divider} />
            ) : (
              <div key={item.label} role="presentation">
                {item.groupLabel && <div className={styles.groupLabel}>{item.groupLabel}</div>}
                <button
                  className={`${styles.item} ${item.danger ? styles.danger : ''}`}
                  type="button"
                  role={
                    item.radio
                      ? 'menuitemradio'
                      : item.checked === undefined
                        ? 'menuitem'
                        : 'menuitemcheckbox'
                  }
                  aria-checked={item.checked}
                  disabled={!item.action || item.disabled}
                  onClick={
                    item.action && !item.disabled
                      ? () => {
                          triggers.current[id]?.focus()
                          handleMenuAction(() => {
                            void item.action?.()
                          })
                        }
                      : undefined
                  }
                >
                  <span className={styles.itemIcon}>
                    <Icon name={item.checked ? 'check' : item.icon} />
                  </span>
                  <span className={styles.label}>{item.label}</span>
                  <span className={styles.hint}>
                    {!item.action ? t('common.unavailable') : item.shortcut}
                  </span>
                </button>
              </div>
            ),
          )}
        </div>
      )}
    </div>
  )
  const status = props.isCalculating ? 'running' : (props.status?.kind ?? 'idle')
  return (
    <div className={styles.bar} ref={menuRef}>
      <div className={styles.menus} role="menubar" aria-label="OmniFlow">
        {mainMenuIds.map(renderMenu)}
      </div>
      <button
        className={styles.calculate}
        type="button"
        disabled={props.isCalculating}
        onClick={() => {
          setOpenMenu(null)
          void props.handleCalculate()
        }}
      >
        <Icon name="bolt" />
        {t(props.isCalculating ? 'calculation.running' : 'calculation.calculate')}
      </button>
      <div
        className={`${styles.status} ${styles[status]}`}
        role="status"
        title={props.status?.message || t(`calculation.${status}`)}
      >
        <span className={styles.statusDot} aria-hidden="true" />
        <span className={styles.statusText}>{t(`calculation.${status}`)}</span>
      </div>
      <div className={styles.utilities} role="menubar" aria-label={t('menu.settings')}>
        {utilityMenuIds.map(renderMenu)}
      </div>
      {props.documentName && (
        <span className={styles.status} title={props.documentName}>
          <span className={styles.statusText}>{props.documentName}</span>
        </span>
      )}
      {props.isDirty && (
        <span className={styles.status} role="status">
          {t('shell.unsaved')}
        </span>
      )}
    </div>
  )
}
