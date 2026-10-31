// @vitest-environment jsdom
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

const storageKey = 'file-commands-integration'
const initialCanvas = useCanvasStore.getState()
const initialSettings = useSettingsStore.getState()
const initialRecipes = useRecipeStore.getState()
const initialRegistry = useGlobalResourceTable.getState()
const initialDisplay = useNodeDisplayStore.getState()
let guard: ReturnType<typeof useEditorGuard>, history: ReturnType<typeof useUndoRedo>
let view: ReturnType<typeof mount> | undefined
beforeEach(async () => {
  await db.localDocuments.clear()
  await db.documentRecovery.clear()
  localStorage.removeItem(storageKey)
  useCanvasStore.getState().resetCanvas()
  vi.stubGlobal('alert', vi.fn())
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

/** Mount the File menu with real document owners and modal actions.
 * @returns The menu and the real File dialogs.
 */
function Harness() {
  const canvas = useCanvasStore()
  const currentGuard = useEditorGuard()
  const currentHistory = useUndoRedo({ setNodes: canvas.setNodes, setEdges: canvas.setEdges })
  const session = useDocumentSession()
  const nodesRef = useRef(canvas.nodes),
    edgesRef = useRef(canvas.edges)
  useLayoutEffect(() => {
    guard = currentGuard
    history = currentHistory
    nodesRef.current = canvas.nodes
    edgesRef.current = canvas.edges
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
    confirmReplace: session.confirmReplace,
    onSaved: session.markSaved,
    onLoaded: snapshot => {
      session.markOpened()
      session.markSaved(snapshot)
      currentHistory.clearHistory()
      currentGuard.reset()
    },
    normalizeCanvasNode: node => node,
    resetSystemStats: canvas.resetCalculationState,
    getDocumentIdentity: session.getDocumentIdentity,
    requestDocumentEdit: currentGuard.request,
    runDocumentOperation: operation =>
      runAuthorizedDocumentOperation(currentGuard.request, operation),
  })
  const fileMenu = useFileCommands({
    request: currentGuard.request,
    newDocument: () => {
      file.handleNewCanvas()
    },
    save: file.handleSaveCanvas,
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
      undo: currentHistory.undo,
      redo: currentHistory.redo,
      handleCopy: async () => {},
      handleCut: noop,
      handlePaste: noop,
      handleDuplicate: noop,
      handleSelectAll: noop,
      handleClearSelection: noop,
      handleDeleteSelected: noop,
      handleDeleteSelectedNodes: noop,
      handleDeleteSelectedEdges: noop,
      handleClear: noop,
      handleAddSplitter: noop,
      handleAddSource: noop,
      handleAddFurnace: noop,
      handleAddTarget: noop,
      handleAddCustomRecipe: noop,
      handleAutoFillSelected: noop,
      handleFitView: noop,
      handleCalculate: async () => {},
      onOpenSettings: noop,
    }
  const apply: Parameters<typeof RecoverySnapshotsDialog>[0]['onApply'] = snapshot => {
    applyDocumentSnapshot(snapshot, currentHistory.commitEdit, {
      setNodes: canvas.setNodes,
      setEdges: canvas.setEdges,
      normalizeCanvasNode: node => node,
      resetSystemStats: canvas.resetCalculationState,
    })
    session.invalidateDocumentIdentity()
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
          onSaveAs={file.handleSaveAs}
          onOpen={file.handleOpenLocalDocument}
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
          getDocumentIdentity={session.getDocumentIdentity}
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
  click(button(t('localDocument.save')))
  await eventually(() => expect(document.querySelector('dialog')).toBeNull())
  const [record] = await db.localDocuments.toArray()
  if (!record) throw new Error('Saved document missing')
  act(() => history.commitEdit(() => useSettingsStore.getState().setTps(40)))
  choose('action.save')
  await eventually(() => expect(useCanvasStore.getState().isDirty).toBe(false))
  expect(localStorage.getItem(storageKey)).toBeNull()
  expect((await db.localDocuments.get(record.id))?.document).toEqual(captureDocument())
  act(() => history.commitEdit(() => useSettingsStore.getState().setTps(60)))
  choose('action.open')
  await eventually(() =>
    expect(document.querySelector('option[value="' + record.id + '"]')).not.toBeNull(),
  )
  change(required('dialog select'), record.id)
  click(button(t('localDocument.openSelected')))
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
