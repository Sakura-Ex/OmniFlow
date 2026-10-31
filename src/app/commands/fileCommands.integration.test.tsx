// @vitest-environment jsdom
import { fixtureValue } from '../../../fixtures/assertions'
import { createCanvasMutationCommands } from './canvasMutationCommands'
import { useCanvasOperations } from '@/features/canvas/hooks/useCanvasOperations'
import { useNodeOperations } from '@/features/recipe/hooks/useNodeOperations'
import { useWorkspace } from '../workspace/useWorkspace'
import { createHistoryCommands } from './historyCommands'
import 'fake-indexeddb/auto'
import { act, useLayoutEffect, useRef, useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount, click, change, button, required, eventually } from '../../../tests/helpers/reactDom'
import { db } from '../../../tests/helpers/documentDatabase'
import { t } from '@/common/i18n'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { captureDocument } from '@/features/file-io/captureDocument'
import { applyDocumentSnapshot } from '@/features/file-io/replaceDocument'
import { useFileIO } from '@/features/file-io/hooks/useFileIO'
import { useUndoRedo } from '@/features/canvas/hooks/useUndoRedo'
import { MenuBar, type MenuBarProps } from '../components/MenuBar'
import { useDocumentSession } from '../document/useDocumentSession'
import { runAuthorizedDocumentOperation } from '../document/authorizedDocumentOperation'
import { useEditorGuard } from '../workspace/useEditorGuard'
import { DraftLeaveDialog } from '../workspace/DraftLeaveDialog'
import { LocalDocumentsDialog } from '../workspace/LocalDocumentsDialog'
import { ScenarioDialog } from '../workspace/ScenarioDialog'
import { RecoverySnapshotsDialog } from '../workspace/RecoverySnapshotsDialog'
import { useFileCommands } from './useFileCommands'
import { useKeyboardShortcuts } from './useKeyboardShortcuts'
import { canvasShortcuts } from './shortcutMetadata'
import { shortcutLabel } from '../components/shortcutLabel'
import menuStyles from '../components/MenuBar.module.css'

const dangerClass = fixtureValue(menuStyles.danger)
const storageKey = 'file-commands-integration'
const initialCanvas = useCanvasStore.getState()
const initialSettings = useSettingsStore.getState()
const initialRecipes = useRecipeStore.getState()
const initialRegistry = useGlobalResourceTable.getState()
const initialDisplay = useNodeDisplayStore.getState()
let guard: ReturnType<typeof useEditorGuard>, history: ReturnType<typeof useUndoRedo>
let pendingIO: void | Promise<unknown>
let view: ReturnType<typeof mount> | undefined
beforeEach(async () => {
  await db.localDocuments.clear()
  await db.documentRecovery.clear()
  localStorage.removeItem(storageKey)
  useCanvasStore.getState().resetCanvas()
  vi.stubGlobal('alert', vi.fn())
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})
afterEach(() => {
  view?.unmount()
  useCanvasStore.setState(initialCanvas, true)
  useSettingsStore.setState(initialSettings, true)
  useRecipeStore.setState(initialRecipes, true)
  useGlobalResourceTable.setState(initialRegistry, true)
  useNodeDisplayStore.setState(initialDisplay, true)
  vi.restoreAllMocks()
})

/** Mount document command menus and keyboard with real mutation owners and modal actions.
 * @returns The menu and the real File dialogs.
 */
function Harness() {
  const canvas = useCanvasStore()
  const currentGuard = useEditorGuard()
  const currentHistory = useUndoRedo({ setNodes: canvas.setNodes, setEdges: canvas.setEdges })
  const currentSession = useDocumentSession()
  const nodesRef = useRef(canvas.nodes),
    edgesRef = useRef(canvas.edges)
  const currentWorkspace = useWorkspace({
    nodes: canvas.nodes,
    edges: canvas.edges,
    flow: useRef(null),
    request: currentGuard.request,
    activate: () => {},
  })
  useLayoutEffect(() => {
    guard = currentGuard
    history = currentHistory
    nodesRef.current = canvas.nodes
    edgesRef.current = canvas.edges
  })
  const operations = useCanvasOperations({
    ...canvas,
    ...currentHistory,
    getViewportCenter: () => ({ x: 0, y: 0 }),
  })
  const nodeOperations = useNodeOperations({
    nodesRef,
    edgesRef,
    ...canvas,
    ...currentHistory,
  })
  const canvasMutationCommands = createCanvasMutationCommands({
    ...canvas,
    ...operations,
    ...nodeOperations,
    request: currentGuard.request,
    confirmReplace: currentSession.confirmReplace,
    invalidateDocumentIdentity: currentSession.invalidateDocumentIdentity,
    resetGuard: currentGuard.reset,
    resetWorkspace: currentWorkspace.reset,
  })
  const [openMenu, setOpenMenu] = useState<string | null>('file')
  const file = useFileIO({
    storageKey,
    nodesRef,
    edgesRef,
    fileInputRef: useRef<HTMLInputElement>(null),
    setNodes: canvas.setNodes,
    setEdges: canvas.setEdges,
    commitEdit: currentHistory.commitEdit,
    confirmReplace: currentSession.confirmReplace,
    onSaved: currentSession.markSaved,
    onLoaded: snapshot => {
      currentSession.markOpened()
      currentSession.markSaved(snapshot)
      currentHistory.clearHistory()
      currentGuard.reset()
    },
    normalizeCanvasNode: node => node,
    resetSystemStats: canvas.resetCalculationState,
    getDocumentIdentity: currentSession.getDocumentIdentity,
    requestDocumentEdit: currentGuard.request,
    runDocumentOperation: operation =>
      runAuthorizedDocumentOperation(currentGuard.request, operation),
  })
  const fileMenu = useFileCommands({
    request: currentGuard.request,
    newDocument: () => {
      file.handleNewCanvas()
    },
    save: () => (pendingIO = file.handleSaveCanvas()),
    importJson: file.handleImportClick,
    exportJson: file.handleExportJson,
  })
  const noop = () => {}
  const otherActions: Omit<MenuBarProps, 'fileCommands' | 'menuRef' | 'openMenu' | 'setOpenMenu'> =
    {
      handleMenuAction: action => {
        action()
        setOpenMenu(null)
      },
      historyCommands: createHistoryCommands({ request: currentGuard.request, ...currentHistory }),
      handleCopy: async () => {},
      handleCut: noop,
      handlePaste: noop,
      handleDuplicate: noop,
      handleSelectAll: noop,
      handleClearSelection: noop,
      canvasMutationCommands,
      handleAddSplitter: noop,
      handleAddSource: noop,
      handleAddFurnace: noop,
      handleAddTarget: noop,
      handleAddCustomRecipe: noop,
      handleFitView: noop,
      handleCalculate: async () => {},
      onOpenSettings: noop,
    }
  useKeyboardShortcuts({
    ...otherActions,
    shortcuts: canvasShortcuts,
    deleteCommand: canvasMutationCommands.delete,
    isEditing: currentGuard.asking || openMenu !== null,
  })
  const apply: Parameters<typeof RecoverySnapshotsDialog>[0]['onApply'] = snapshot => {
    applyDocumentSnapshot(snapshot, currentHistory.commitEdit, {
      setNodes: canvas.setNodes,
      setEdges: canvas.setEdges,
      normalizeCanvasNode: node => node,
      resetSystemStats: canvas.resetCalculationState,
    })
    currentSession.invalidateDocumentIdentity()
  }
  return (
    <>
      <MenuBar
        {...otherActions}
        fileCommands={fileMenu.commands}
        menuRef={useRef<HTMLDivElement>(null)}
        openMenu={openMenu}
        setOpenMenu={setOpenMenu}
        isDirty={canvas.isDirty}
        documentName={file.activeDocumentName}
      />
      {currentGuard.asking && (
        <DraftLeaveDialog
          saving={currentGuard.saving}
          onSave={currentGuard.save}
          onDiscard={currentGuard.discard}
          onCancel={currentGuard.cancel}
        />
      )}
      {fileMenu.localDocumentMode && (
        <LocalDocumentsDialog
          mode={fileMenu.localDocumentMode}
          onSaveAs={name => (pendingIO = file.handleSaveAs(name))}
          onOpen={(id, signal) => (pendingIO = file.handleOpenLocalDocument(id, signal))}
          onOpenSavedSlot={file.handleLoadCanvas}
          onClose={fileMenu.closeLocalDocuments}
        />
      )}
      {fileMenu.showScenarios && (
        <ScenarioDialog
          request={currentGuard.request}
          onApply={snapshot => apply(snapshot.document)}
          onClose={fileMenu.closeScenarios}
        />
      )}
      {fileMenu.showRecovery && (
        <RecoverySnapshotsDialog
          request={currentGuard.request}
          operationSignal={currentGuard.getSignal()}
          getDocumentIdentity={currentSession.getDocumentIdentity}
          onApply={apply}
          onClose={fileMenu.closeRecovery}
        />
      )}
    </>
  )
}

/** Choose a File action through its actual DOM control, reopening the menu as needed.
 * @param label - Localized command to invoke.
 */
function choose(label: Parameters<typeof t>[0]) {
  if (!document.querySelector('#canvas-menu-file')) click(required('#canvas-menu-trigger-file'))
  click(button(t(label)))
}

it('preserves File order, unavailable extraction and the absence of shortcuts', () => {
  view = mount(<Harness />)
  const items = Array.from(document.querySelectorAll<HTMLButtonElement>('#canvas-menu-file button'))
  expect(items.map(item => item.textContent)).toEqual([
    t('action.new'),
    t('action.open'),
    t('action.recent'),
    t('action.save'),
    t('action.saveAs'),
    t('scenario.title'),
    t('recovery.title'),
    t('action.import'),
    t('action.export'),
    t('action.extractSelection') + t('common.unavailable'),
    t('action.example'),
  ])
  expect(items.filter(item => item.disabled).map(item => item.textContent)).toEqual([
    t('action.extractSelection') + t('common.unavailable'),
  ])
  expect(document.querySelectorAll('#canvas-menu-file [role=separator]')).toHaveLength(3)
  for (const item of items) expect(item.classList.contains(dangerClass)).toBe(false)
})

it.each(['save', 'discard', 'cancel', 'failed'] as const)(
  'saves only authorized committed content after the draft decision: %s',
  async decision => {
    view = mount(<Harness />)
    const originalTps = captureDocument().environment.ticksPerSecond
    act(() => history.commitEdit(() => useSettingsStore.getState().setTps(originalTps + 1)))
    const draft = {
      dirty: true,
      save: () => {
        if (decision === 'failed') return false
        history.commitEdit(() => useSettingsStore.getState().setTps(originalTps + 2))
        draft.dirty = false
        return true
      },
      discard: () => {
        draft.dirty = false
      },
    }
    act(() => guard.register(draft))
    choose('action.save')
    expect(localStorage.getItem(storageKey)).toBeNull()
    expect(document.querySelector('#canvas-menu-file')).toBeNull()
    const decisionLabels = {
      cancel: 'workspace.keepEditing',
      discard: 'workspace.discard',
      save: 'workspace.saveContinue',
      failed: 'workspace.saveContinue',
    } as const
    click(button(t(decisionLabels[decision])))
    await eventually(() => expect(guard.getSnapshot().asking).toBe(false))
    if (decision === 'save' || decision === 'discard') {
      expect(JSON.parse(localStorage.getItem(storageKey) ?? 'null')).toEqual(captureDocument())
      expect(captureDocument().environment.ticksPerSecond).toBe(
        originalTps + (decision === 'save' ? 2 : 1),
      )
      expect(useCanvasStore.getState().isDirty).toBe(false)
    } else {
      expect(localStorage.getItem(storageKey)).toBeNull()
      expect(draft.dirty).toBe(true)
      expect(useCanvasStore.getState().isDirty).toBe(true)
    }
  },
)

it('binds Save As, saves to that record and opens it through the real list', async () => {
  view = mount(<Harness />)
  choose('action.saveAs')
  change(required('dialog input'), 'Independent line')
  await act(async () => {
    click(button(t('localDocument.save')))
    await pendingIO
  })
  await eventually(() => expect(document.querySelector('dialog')).toBeNull())
  const [record] = await db.localDocuments.toArray()
  if (!record) throw new Error('Saved document missing')
  act(() => history.commitEdit(() => useSettingsStore.getState().setTps(40)))
  choose('action.save')
  await act(async () => {
    await pendingIO
  })
  await eventually(() => expect(useCanvasStore.getState().isDirty).toBe(false))
  expect(localStorage.getItem(storageKey)).toBeNull()
  expect((await db.localDocuments.get(record.id))?.document).toEqual(captureDocument())
  act(() => history.commitEdit(() => useSettingsStore.getState().setTps(60)))
  choose('action.open')
  await eventually(() =>
    expect(document.querySelector('option[value="' + record.id + '"]')).not.toBeNull(),
  )
  change(required('dialog select'), record.id)
  await act(async () => {
    click(button(t('localDocument.openSelected')))
    await pendingIO
  })
  await eventually(() => expect(document.querySelector('dialog')).toBeNull())
  expect(captureDocument().environment.ticksPerSecond).toBe(40)
  expect(useCanvasStore.getState().isDirty).toBe(false)
  expect(history.canUndo).toBe(false)
})

it('keeps cancelled New intact and clears history only after a successful replacement', () => {
  view = mount(<Harness />)
  act(() => history.commitEdit(() => useSettingsStore.getState().setTps(40)))
  const before = captureDocument()
  vi.mocked(window.confirm).mockReturnValue(false)
  choose('action.new')
  expect(captureDocument()).toEqual(before)
  expect(history.canUndo).toBe(true)
  vi.mocked(window.confirm).mockReturnValue(true)
  choose('action.new')
  expect(captureDocument().environment.ticksPerSecond).toBe(20)
  expect(useCanvasStore.getState().isDirty).toBe(false)
  expect(history.canUndo).toBe(false)
})

it.each(['scenario.title', 'recovery.title', 'action.export'] as const)(
  'does not arbitrate a draft on entry to %s',
  async label => {
    view = mount(<Harness />)
    act(() => guard.register({ dirty: true, save: () => false, discard: () => {} }))
    const before = captureDocument()
    const download = vi.fn(() => 'blob:document')
    vi.stubGlobal('URL', { createObjectURL: download, revokeObjectURL: () => {} })
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    choose(label)
    await eventually(() => expect(document.querySelector('#canvas-menu-file')).toBeNull())
    expect(guard.getSnapshot().asking).toBe(false)
    expect(guard.hasDraft()).toBe(true)
    expect(captureDocument()).toEqual(before)
    if (label === 'action.export') expect(download).toHaveBeenCalledOnce()
    else expect(document.querySelector('dialog[open]')).not.toBeNull()
  },
)

/** Invoke history through its real menu row or global key event.
 * @param action - History direction.
 * @param entry - User entry point.
 * @returns The consumed keyboard event, when applicable.
 */
function invokeHistory(action: 'undo' | 'redo', entry: 'menu' | 'keyboard') {
  if (entry === 'menu') {
    if (!document.querySelector('#canvas-menu-edit')) click(required('#canvas-menu-trigger-edit'))
    click(button(t(canvasShortcuts[action].labelKey) + shortcutLabel(canvasShortcuts[action].keys)))
    return
  }
  if (document.querySelector('#canvas-menu-file')) click(required('#canvas-menu-trigger-file'))
  const event = new KeyboardEvent('keydown', {
    key: action === 'undo' ? 'z' : 'y',
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  })
  act(() => {
    document.body.dispatchEvent(event)
  })
  return event
}

it('shares menu availability with keyboard dispatch and restores the whole document in both directions', () => {
  view = mount(<Harness />)
  click(required('#canvas-menu-trigger-edit'))
  expect(required<HTMLButtonElement>('#canvas-menu-edit button').disabled).toBe(true)
  click(required('#canvas-menu-trigger-edit'))
  expect(invokeHistory('undo', 'keyboard')?.defaultPrevented).toBe(true)
  expect(history.canUndo).toBe(false)
  const before = captureDocument()
  act(() =>
    history.commitEdit(() => {
      const canvas = useCanvasStore.getState()
      canvas.addRecipeNode(
        'machine',
        {
          recipe_id: 'machine',
          machine_name: 'History machine',
          system: 'custom',
          recipe_type_id: 'custom_generic',
          recipe_type_parameters: {},
          duration_seconds: 1,
          inputs: [],
          outputs: [],
          metadata: {},
        },
        { id: 'machine', type: 'recipeNode', position: { x: 10, y: 20 }, data: {} },
      )
      canvas.addNode({
        id: 'source',
        type: 'sourceNode',
        position: { x: 0, y: 0 },
        data: { ports: [] },
      })
      canvas.setEdges([{ id: 'wire', source: 'source', target: 'machine' }])
      canvas.setGroups([{ id: 'area', name: 'Area', nodeIds: ['machine'] }])
      canvas.setNetworkConfiguration({
        ...canvas.networkConfiguration,
        machines: { machine: { installed: 3, operatingUpper: null } },
      })
      useSettingsStore.getState().setTps(before.environment.ticksPerSecond + 1)
      useGlobalResourceTable.getState().addCategory({
        id: 'history-test',
        displayName: 'History',
        base_unit: 'history-widget',
        themeColor: 'blue',
        preferred_time_base: 'rate_per_tick',
      })
      useNodeDisplayStore.getState().restoreMode('detailed')
    }),
  )
  const after = captureDocument()
  expect(after).not.toEqual(before)
  invokeHistory('undo', 'menu')
  expect(captureDocument()).toEqual(before)
  expect(useCanvasStore.getState().isDirty).toBe(false)
  expect(history.canUndo).toBe(false)
  expect(history.canRedo).toBe(true)
  expect(invokeHistory('redo', 'keyboard')?.defaultPrevented).toBe(true)
  expect(captureDocument()).toEqual(after)
  expect(useRecipeStore.getState().recipes.machine?.machine_name).toBe('History machine')
  expect(useCanvasStore.getState().isDirty).toBe(true)
  invokeHistory('undo', 'keyboard')
  expect(captureDocument()).toEqual(before)
  invokeHistory('redo', 'menu')
  expect(captureDocument()).toEqual(after)
  expect(history.canRedo).toBe(false)
  expect(invokeHistory('redo', 'keyboard')?.defaultPrevented).toBe(true)
  expect(captureDocument()).toEqual(after)
})

it.each(['menu', 'keyboard'] as const)(
  'preserves the real draft guard for history via %s, including failed and delayed saves',
  async entry => {
    view = mount(<Harness />)
    const originalTps = captureDocument().environment.ticksPerSecond
    act(() => history.commitEdit(() => useSettingsStore.getState().setTps(originalTps + 1)))
    const before = captureDocument()
    const draft = {
      dirty: true,
      save: vi.fn((): boolean | Promise<boolean> => false),
      discard: vi.fn(),
    }
    act(() => guard.register(draft))
    invokeHistory('undo', entry)
    expect(guard.getSnapshot().asking).toBe(true)
    expect(captureDocument()).toEqual(before)
    click(button(t('workspace.keepEditing')))
    expect(captureDocument()).toEqual(before)
    expect(history.canUndo).toBe(true)
    invokeHistory('undo', entry)
    click(button(t('workspace.saveContinue')))
    await eventually(() => expect(guard.getSnapshot().failed).toBe(true))
    expect(captureDocument()).toEqual(before)
    let finishSave: (saved: boolean) => void = () => {
      throw new Error('Save not started')
    }
    draft.save.mockImplementation(
      () =>
        new Promise<boolean>(resolve => {
          finishSave = resolve
        }),
    )
    invokeHistory('undo', entry)
    click(button(t('workspace.saveContinue')))
    expect(guard.getSnapshot().saving).toBe(true)
    expect(captureDocument()).toEqual(before)
    expect(invokeHistory('redo', 'keyboard')?.defaultPrevented).toBe(false)
    act(() => {
      history.commitEdit(() => useSettingsStore.getState().setTps(originalTps + 2))
      draft.dirty = false
    })
    await act(async () => {
      finishSave(true)
      await Promise.resolve()
    })
    expect(captureDocument()).toEqual(before)
    expect(history.canRedo).toBe(true)
    invokeHistory('redo', entry)
    expect(captureDocument().environment.ticksPerSecond).toBe(originalTps + 2)
    expect(history.canRedo).toBe(false)
  },
)

it.each(['menu', 'keyboard'] as const)('guards Redo cancellation and discard via %s', entry => {
  view = mount(<Harness />)
  act(() => {
    history.commitEdit(() => useSettingsStore.getState().setTps(37))
    history.undo()
    guard.register({ dirty: true, save: () => false, discard: () => {} })
  })
  const before = captureDocument()
  invokeHistory('redo', entry)
  expect(guard.getSnapshot().asking).toBe(true)
  click(button(t('workspace.keepEditing')))
  expect(captureDocument()).toEqual(before)
  expect(history.canRedo).toBe(true)
  invokeHistory('redo', entry)
  click(button(t('workspace.discard')))
  expect(captureDocument().environment.ticksPerSecond).toBe(37)
  expect(history.canRedo).toBe(false)
})
