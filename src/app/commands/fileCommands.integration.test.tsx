import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import * as shortcutHelp from '../components/ShortcutHelp'
import * as commandDispatch from './command'
import { WorkspaceDialogs } from '../workspace/dialogs/WorkspaceDialogs'
import { DocumentEditProvider } from '@/common/components/DocumentEditContext'
import { useTheme } from '@/hooks/useTheme'
import type { CommandRegistry } from './registry'
import { createLocalDocument, updateLocalDocument } from '@/features/file-io/localDocuments'
import { documentKey } from '@/common/utils/saveBaseline'
import { saveDocumentRecovery } from '@/features/file-io/documentRecovery'
import { createScenarioSnapshot, saveScenarioSnapshot } from '@/features/file-io/scenarioSnapshots'
import { useApplicationCommands } from './useApplicationCommands'
import { useWorkspacePreferences } from '../workspace/workspacePreferences'
import { useCalculation } from '@/features/calculation/hooks/useCalculation'
import { requestCalculation } from '@/features/calculation/calculationTransport'
import { compilerFixture } from '../../../fixtures/compiler/cases'
import { CoreResultSummary } from '@/features/canvas/components/CoreResultSummary'
import { useEdgeDisplayStore } from '@/features/settings/edgeDisplay.store'
import { calculationDocumentKey } from '@/features/calculation/calculationSession'
// @vitest-environment jsdom
import { fixtureValue } from '../../../fixtures/assertions'
import { dispatchCommand } from './command'
import type { Edge, FitViewOptions, Node, ReactFlowInstance } from 'reactflow'
import { useClipboard } from '@/features/file-io/hooks/useClipboard'
import { readCanvasDocument } from '@/features/file-io/canvasDocument'
import { useCanvasOperations } from '@/features/canvas/hooks/useCanvasOperations'
import { useNodeOperations } from '@/features/recipe/hooks/useNodeOperations'
import { useWorkspace } from '../workspace/useWorkspace'
import { act, useLayoutEffect, useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  mount,
  click,
  change,
  button,
  required,
  eventually,
  modal,
} from '../../../tests/helpers/reactDom'
import { db } from '../../../tests/helpers/documentDatabase'
import { t } from '@/common/i18n'
import { useCanvasStore } from '@/features/canvas/canvas.store'
import { useSettingsStore } from '@/features/settings/settings.store'
import { useRecipeStore } from '@/features/recipe/recipe.store'
import { useGlobalResourceTable } from '@/features/resource-registry/registry.store'
import { useNodeDisplayStore } from '@/features/settings/nodeDisplay.store'
import { captureDocument } from '@/features/file-io/captureDocument'
import { useDocumentFacade } from '../document/useDocumentFacade'
import { useUndoRedo } from '@/features/canvas/hooks/useUndoRedo'
import { MenuBar } from '../components/MenuBar'
import { useMenuController } from '../components/useMenuController'
import { useDocumentSession } from '../document/useDocumentSession'
import { runAuthorizedDocumentOperation } from '../document/authorizedDocumentOperation'
import { useEditorGuard } from '../workspace/useEditorGuard'
import { useKeyboardShortcuts } from './useKeyboardShortcuts'
import { canvasShortcuts } from './shortcutMetadata'
import { shortcutLabel } from '../components/shortcutLabel'
import menuStyles from '../components/MenuBar.module.css'

vi.mock('@/features/calculation/calculationTransport', () => ({ requestCalculation: vi.fn() }))

const initialPanels = useWorkspacePreferences.getState()
const dangerClass = fixtureValue(menuStyles.danger)
const storageKey = 'file-commands-integration'
const initialCanvas = useCanvasStore.getState()
const initialSettings = useSettingsStore.getState()
const initialRecipes = useRecipeStore.getState()
const initialRegistry = useGlobalResourceTable.getState()
const initialDisplay = useNodeDisplayStore.getState()
const initialEdgeDisplay = useEdgeDisplayStore.getState()
const viewFlow = {
  fitView: vi.fn<(options?: FitViewOptions) => void>(),
  zoomTo: vi.fn<(zoom: number) => void>(),
  /**
   * Use a panned and zoomed viewport for file-command assertions.
   * @returns Viewport with translation and zoom.
   */
  getViewport: vi.fn(() => ({ x: 37, y: -12, zoom: 0.65 })),
  setViewport: vi.fn(),
}
let guard: ReturnType<typeof useEditorGuard>, history: ReturnType<typeof useUndoRedo>
let session: ReturnType<typeof useDocumentSession>, workspace: ReturnType<typeof useWorkspace>
let openLocalDocument: ReturnType<typeof useDocumentFacade>['handleOpenLocalDocument']
let readGraphRefs: () => { nodes: Node[]; edges: Edge[] }
let shell: ReturnType<typeof useApplicationCommands>['shell']
let commandRegistry: CommandRegistry
let arrange: ReturnType<typeof useApplicationCommands>['arrange']
let canvasOperations: ReturnType<typeof useCanvasOperations>
/**
 * Return the origin as the mocked viewport center.
 * @returns Origin in canvas coordinates.
 */
const getViewportCenter = () => ({ x: 0, y: 0 })
/**
 * Simulate missing measured nodes.
 * @returns Undefined to exercise the unmeasured layout path.
 */
const getMeasuredNodes = vi.fn<() => Node[] | undefined>(() => undefined)
const groupRejected = vi.fn()
const closeNetworkInspection = vi.fn(),
  clearProblemLocation = vi.fn()
const snapshotApplied = vi.fn<(nodes: Node[], edges: Edge[]) => void>()
let pendingIO: Promise<void> | Promise<boolean> | undefined
/**
 * Use a predictable viewport for trace navigation.
 * @returns Viewport reported to the trace command.
 */
const getTraceViewport = vi.fn(() => ({ x: 10, y: 20, zoom: 1 }))
/**
 * Record clipboard completions without wrapping their promises.
 * @param operation - Clipboard completion value being tracked.
 * @returns The original completion value.
 */
const clipboardCompletions = vi.fn<(operation: Promise<void>) => Promise<void>>(
  operation => operation,
)
let view: ReturnType<typeof mount> | undefined
const readText = vi.fn<() => Promise<string>>()
const writeText = vi.fn<(text: string) => Promise<void>>()
const themeKey = 'omniflow.theme.v1'
let previousTheme: { attribute: string | null; stored: string | null }
beforeEach(async () => {
  previousTheme = {
    attribute: document.documentElement.getAttribute('data-theme'),
    stored: localStorage.getItem(themeKey),
  }
  useWorkspacePreferences.setState({ objects: true, properties: false })
  vi.mocked(requestCalculation).mockReset()
  viewFlow.fitView.mockClear()
  viewFlow.zoomTo.mockClear()
  viewFlow.getViewport.mockClear()
  viewFlow.setViewport.mockClear()
  useNodeDisplayStore.getState().restoreMode('compact')
  useEdgeDisplayStore.setState({ showLabels: true })
  localStorage.removeItem('omniflow.ui.nodeDisplayMode')
  localStorage.removeItem('omniflow.ui.edgeLabels')
  getMeasuredNodes.mockClear()
  groupRejected.mockClear()
  closeNetworkInspection.mockClear()
  clearProblemLocation.mockClear()
  snapshotApplied.mockClear()
  clipboardCompletions.mockClear()
  getTraceViewport.mockClear()
  await db.localDocuments.clear()
  await db.documentRecovery.clear()
  await db.savedScenarios.clear()
  localStorage.removeItem(storageKey)
  useCanvasStore.getState().resetCanvas()
  vi.stubGlobal('alert', vi.fn())
  readText.mockReset().mockResolvedValue('')
  writeText.mockReset().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { readText, writeText } })
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    /** Stub event registration for the mock browser capability. */
    addEventListener: () => {},
    /** Stub event unregistration for the mock browser capability. */
    removeEventListener: () => {},
  }))
  vi.spyOn(window, 'confirm').mockReturnValue(true)
})
afterEach(() => {
  view?.unmount()
  if (previousTheme.attribute === null) document.documentElement.removeAttribute('data-theme')
  else document.documentElement.setAttribute('data-theme', previousTheme.attribute)
  if (previousTheme.stored === null) localStorage.removeItem(themeKey)
  else localStorage.setItem(themeKey, previousTheme.stored)
  useWorkspacePreferences.setState(initialPanels, true)
  useCanvasStore.setState(initialCanvas, true)
  useSettingsStore.setState(initialSettings, true)
  useRecipeStore.setState(initialRecipes, true)
  useGlobalResourceTable.setState(initialRegistry, true)
  useNodeDisplayStore.setState(initialDisplay, true)
  useEdgeDisplayStore.setState(initialEdgeDisplay, true)
  vi.restoreAllMocks()
})

/** Mount document command menus and keyboard with real mutation owners and modal actions.
 * @param root0 - Optional calculation executor for primary-button integration.
 * @param root0.calculate - Production calculation owner or a controlled executor.
 * @returns The menu and the real File dialogs.
 */
function Harness({
  calculate = async () => {},
}: {
  /**
   * Provide the calculation callback required by the test harness.
   * @returns Promise for the mocked calculation.
   */
  calculate?: () => Promise<void>
}) {
  const canvas = useCanvasStore()
  const { theme, toggleTheme } = useTheme()
  const currentGuard = useEditorGuard()
  const currentHistory = useUndoRedo({ setNodes: canvas.setNodes, setEdges: canvas.setEdges })
  const currentSession = useDocumentSession()
  const nodesRef = useRef(canvas.nodes),
    edgesRef = useRef(canvas.edges)
  const flow = useRef(viewFlow as unknown as ReactFlowInstance)
  const currentWorkspace = useWorkspace({
    nodes: canvas.nodes,
    edges: canvas.edges,
    flow,
    request: currentGuard.request,
    /** Provide the editor activation callback required by the test harness. */
    activate: () => {},
  })
  useLayoutEffect(() => {
    session = currentSession
    workspace = currentWorkspace
    guard = currentGuard
    history = currentHistory
    /**
     * Read the nodes and edges from refs at the time of an assertion.
     * @returns The test harness's current node and edge arrays.
     */
    readGraphRefs = () => ({ nodes: nodesRef.current, edges: edgesRef.current })
    nodesRef.current = canvas.nodes
    edgesRef.current = canvas.edges
  })
  const operations = useCanvasOperations({
    takeSnapshot: currentHistory.takeSnapshot,
    getViewportCenter,
  })
  useLayoutEffect(() => {
    canvasOperations = operations
  })
  const nodeOperations = useNodeOperations({
    nodesRef,
    edgesRef,
    ...canvas,
    ...currentHistory,
  })
  const clipboard = useClipboard({
    nodesRef,
    edgesRef,
    setNodes: canvas.setNodes,
    setEdges: canvas.setEdges,
    commitEdit: currentHistory.commitEdit,
    onDeleteSelected: operations.handleDeleteSelected,
    getDocumentIdentity: currentSession.getDocumentIdentity,
    requestDocumentEdit: currentGuard.request,
    /**
     * Run the operation through the test document guard.
     * @param operation - Operation submitted by the fixture.
     * @returns Promise for the committed or cancelled outcome.
     */
    runDocumentOperation: operation =>
      runAuthorizedDocumentOperation(currentGuard.request, {
        ...operation,
        signal: operation.signal
          ? AbortSignal.any([operation.signal, currentGuard.getSignal()])
          : currentGuard.getSignal(),
      }),
  })
  const fileInputRef = useRef<HTMLInputElement>(null)
  const menus = useMenuController('file')
  const file = useDocumentFacade({
    storageKey,
    nodesRef,
    edgesRef,
    fileInputRef,
    setNodes: canvas.setNodes,
    setEdges: canvas.setEdges,
    commitEdit: currentHistory.commitEdit,
    session: currentSession,
    guard: currentGuard,
    clearHistory: currentHistory.clearHistory,
    resetWorkspace: currentWorkspace.reset,
    closeNetworkInspection,
    clearProblemLocation,
    /**
     * Dismiss the local document picker from the fixture.
     * @returns {void}
     */
    closeLocalDocuments: () => fileMenu.closeLocalDocuments(),
    /** Reset the mocked viewport to its origin and actual size. */
    resetViewport: () => {
      viewFlow.setViewport({ x: 0, y: 0, zoom: 1 })
    },
    /**
     * Pass fixture nodes through local file loading without normalization.
     * @param node - Graph node being loaded.
     * @returns The supplied node.
     */
    normalizeCanvasNode: node => node,
    resetSystemStats: canvas.resetCalculationState,
  })
  useLayoutEffect(() => {
    openLocalDocument = file.handleOpenLocalDocument
  })
  const application = useApplicationCommands({
    ...canvas,
    request: currentGuard.request,
    resetGuard: currentGuard.reset,
    operations,
    autoFillSelected: nodeOperations.handleAutoFillSelected,
    history: currentHistory,
    clipboard: {
      ...clipboard,
      /**
       * Track the pending clipboard cut operation.
       * @returns Promise recorded by the clipboard completion tracker.
       */
      handleCut: () => clipboardCompletions(clipboard.handleCut()),
      /**
       * Track the pending clipboard paste operation.
       * @returns Promise recorded by the clipboard completion tracker.
       */
      handlePaste: () => clipboardCompletions(clipboard.handlePaste()),
    },
    document: currentSession,
    file: {
      newDocument: file.handleNewDocument,
      /**
       * Start the fixture document save and track the pending operation.
       * @returns The pending save operation, when started.
       */
      save: () => (pendingIO = file.handleSaveCanvas() ?? undefined),
      importJson: file.handleImportClick,
      exportJson: file.handleExportJson,
    },
    workspace: currentWorkspace,
    flow: {
      getViewport: getTraceViewport,
      getMeasuredNodes,
      /**
       * Send the viewport fit options to the mocked renderer.
       * @param options - Fit options supplied by the action.
       */
      fitView: options => {
        void flow.current.fitView(options)
      },
      /**
       * Send the requested zoom to the mocked renderer.
       * @param zoom - Zoom multiplier supplied by the action.
       */
      zoomTo: zoom => {
        flow.current.zoomTo(zoom)
      },
    },
    /**
     * Open the group name prompt using the fixture translation.
     * @param initialName - Name prefilled in the prompt.
     * @returns Entered name, or null if cancelled.
     */
    promptGroupName: initialName => window.prompt(t('workspace.groupName'), initialName),
    onGroupRejected: groupRejected,
    calculate,
    isCalculating: canvas.calculationStatus === 'running',
  })
  const {
    registry,
    file: fileMenu,
    select,
    arrange: arrangeMenu,
    view: viewMenu,
    shell: shellMenu,
  } = application
  useLayoutEffect(() => {
    commandRegistry = registry
    shell = shellMenu
    arrange = arrangeMenu
  })
  useKeyboardShortcuts({
    commands: registry.keyboardCommands,
    isEditing:
      currentWorkspace.recipeWindow ||
      currentGuard.asking ||
      shellMenu.showSettings ||
      shellMenu.showShortcuts ||
      select.traceMode !== null ||
      menus.openMenu !== null,
  })
  /**
   * Apply a snapshot and expose its state before the next layout effect changes the harness.
   * @param snapshot - Captured document to apply.
   */
  const apply: typeof file.applySavedDocument = snapshot => {
    file.applySavedDocument(snapshot)
    // Observe before a later React layout effect can repair missing synchronous refs.
    snapshotApplied(nodesRef.current, edgesRef.current)
  }
  return (
    <DocumentEditProvider value={currentHistory.commitEdit}>
      <MenuBar
        registry={registry}
        status={{ kind: canvas.calculationStatus }}
        handleMenuAction={menus.handleMenuAction}
        menuRef={menus.menuRef}
        openMenu={menus.openMenu}
        setOpenMenu={menus.setOpenMenu}
        isDirty={canvas.isDirty}
        documentName={file.activeDocumentName}
      />
      <output data-shell-settings>{String(shellMenu.showSettings)}</output>
      <output data-shell-shortcuts>{String(shellMenu.showShortcuts)}</output>
      <output data-shell-help>{shellMenu.helpPage}</output>
      <button
        onClick={() => {
          void dispatchCommand(registry.settings)
        }}
      >
        Planning settings
      </button>
      <CoreResultSummary showDetails={viewMenu.showResults} onShowDetails={viewMenu.openResults} />
      <output data-view-results>{String(viewMenu.showResults)}</output>
      <output data-problem-request>{viewMenu.problemBrowserRequest}</output>
      {arrangeMenu.layoutFailure && (
        <output data-layout-failure>{arrangeMenu.layoutFailure}</output>
      )}
      <WorkspaceDialogs
        pasteReview={clipboard.pasteReview}
        file={fileMenu}
        shell={shellMenu}
        view={viewMenu}
        select={select}
        theme={theme}
        toggleTheme={toggleTheme}
        helpCommands={registry.helpCommands}
        onLoadExample={file.handleLoadExample}
        fileInputRef={fileInputRef}
        onImportSelection={file.handleImportSelection}
        document={{
          /**
           * Track the promise for saving the named local document.
           * @param name - Name chosen for the local record.
           * @returns Promise recorded for the fixture's pending operation.
           */
          handleSaveAs: name => (pendingIO = file.handleSaveAs(name)),
          /**
           * Track the promise for opening the chosen local record.
           * @param id - Identifier of the targeted fixture record or node.
           * @param signal - Signal controlling the request lifetime.
           * @returns Promise recorded for the fixture's pending operation.
           */
          handleOpenLocalDocument: (id, signal) =>
            (pendingIO = file.handleOpenLocalDocument(id, signal)),
          handleLoadCanvas: file.handleLoadCanvas,
          applySavedDocument: apply,
        }}
        guard={currentGuard}
        session={currentSession}
      />
    </DocumentEditProvider>
  )
}

/** Choose a File action through its actual DOM control, reopening the menu as needed.
 * @param label - Localized command to invoke.
 */
function choose(label: Parameters<typeof t>[0]) {
  if (!document.querySelector('#canvas-menu-file')) click(required('#canvas-menu-trigger-file'))
  click(button(t(label)))
}

it('dismisses only outside the menu and resumes real canvas keyboard commands after dismissal', () => {
  useCanvasStore.getState().setNodes([
    {
      id: 'menu-source',
      type: 'sourceNode',
      position: { x: 0, y: 0 },
      data: { ports: [] },
      selected: true,
    },
  ])
  view = mount(<Harness />)
  const before = captureDocument()
  /**
   * Dispatch a cancelable Delete keystroke to the document.
   * @returns Dispatched event, including its default-prevention state.
   */
  const pressDelete = () => {
    const event = new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })
    void act(() => document.body.dispatchEvent(event))
    return event
  }
  void act(() =>
    required('#canvas-menu-trigger-file').dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true }),
    ),
  )
  expect(required('#canvas-menu-file')).toBeTruthy()
  expect(pressDelete().defaultPrevented).toBe(false)
  expect(captureDocument()).toEqual(before)
  void act(() => document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })))
  expect(document.querySelector('[role="menu"]')).toBeNull()
  expect(captureDocument()).toEqual(before)
  expect(history.canUndo).toBe(false)
  expect(guard.getSnapshot().asking).toBe(false)
  expect(pressDelete().defaultPrevented).toBe(true)
  expect(useCanvasStore.getState().nodes).toEqual([])
  expect(history.canUndo).toBe(true)
  invokeHistory('undo', 'keyboard')
  expect(captureDocument()).toEqual(before)
})

const addCases = [
  ['action.recipe', 'recipeNode', 'gt_electric'],
  ['action.source', 'sourceNode', null],
  ['action.target', 'targetNode', null],
  ['action.splitter', 'splitterNode', null],
  ['action.customRecipe', 'recipeNode', 'custom_generic'],
] as const

it('retains Add order, the separator after splitter, plus icons and no shortcuts', () => {
  view = mount(<Harness />)
  click(required('#canvas-menu-trigger-add'))
  const menu = required('#canvas-menu-add')
  const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('button'))
  expect(items.map(item => item.textContent)).toEqual(addCases.map(([label]) => t(label)))
  expect(Array.from(menu.children).map(item => item.role)).toEqual([
    'presentation',
    'presentation',
    'presentation',
    'presentation',
    'separator',
    'presentation',
  ])
  for (const item of items) {
    expect(item.disabled).toBe(false)
    expect(item.querySelector('svg path')?.getAttribute('d')).toBe('M12 5v14M5 12h14')
    expect(item.querySelector(`.${fixtureValue(menuStyles.hint)}`)?.textContent).toBe('')
  }
})

it.each(addCases)(
  'creates %s directly with a dirty draft, then undoes/redoes the complete document once',
  (label, type, recipeType) => {
    seedArrange(0)
    view = mount(<Harness />)
    const before = captureDocument()
    const recipesBefore = structuredClone(useRecipeStore.getState().recipes)
    const draft = {
      dirty: true,
      /**
       * Reject the draft save so the guarded operation cannot proceed.
       * @returns False to report the failed save.
       */
      save: vi.fn(() => false),
      discard: vi.fn(),
    }
    act(() => guard.register(draft))
    click(required('#canvas-menu-trigger-add'))
    click(button(t(label)))
    const after = captureDocument()
    const added = fixtureValue(after.ui.nodes.at(-1))
    expect(after.ui.nodes).toHaveLength(before.ui.nodes.length + 1)
    expect(after.ui.nodes.slice(0, -1)).toEqual(before.ui.nodes)
    expect(added.type).toBe(type)
    expect(after.ui.groups).toEqual(before.ui.groups)
    expect(after.ui.edges).toEqual(before.ui.edges)
    expect(after.environment).toEqual(before.environment)
    // The electric recipe registers its generated utility dependency in the compact DTO.
    expect(after.registry).toEqual({
      ...before.registry,
      entries: {
        ...before.registry.entries,
        ...(recipeType === 'gt_electric' ? { 'energy:gt_eu': {} } : {}),
      },
    })
    if (recipeType) {
      expect(useRecipeStore.getState().recipes).toMatchObject(recipesBefore)
      expect(Object.keys(useRecipeStore.getState().recipes)).toHaveLength(
        Object.keys(recipesBefore).length + 1,
      )
      expect(useRecipeStore.getState().recipes[added.id]?.recipe_type_id).toBe(recipeType)
      expect(readCanvasDocument(after).document.domain.recipes[added.id]?.recipe_type_id).toBe(
        recipeType,
      )
    } else expect(useRecipeStore.getState().recipes).toEqual(recipesBefore)
    expect(useCanvasStore.getState().isDirty).toBe(true)
    expect(history.canUndo).toBe(true)
    expect(guard.getSnapshot().asking).toBe(false)
    expect(document.querySelector('[role=dialog], dialog')).toBeNull()
    expect(guard.hasDraft()).toBe(true)
    expect(draft.save).not.toHaveBeenCalled()
    expect(draft.discard).not.toHaveBeenCalled()
    act(() => guard.register(null))
    invokeHistory('undo', 'menu')
    expect(captureDocument()).toEqual(before)
    expect(useRecipeStore.getState().recipes).toEqual(recipesBefore)
    expect(history.canUndo).toBe(false)
    expect(history.canRedo).toBe(true)
    invokeHistory('redo', 'menu')
    expect(captureDocument()).toEqual(after)
    expect(history.canUndo).toBe(true)
    expect(history.canRedo).toBe(false)
  },
)

it.each(addCases)('creates %s on an empty canvas without selection or content gating', label => {
  view = mount(<Harness />)
  expect(useCanvasStore.getState().nodes).toHaveLength(0)
  click(required('#canvas-menu-trigger-add'))
  const item = button(t(label))
  expect(item.disabled).toBe(false)
  click(item)
  expect(useCanvasStore.getState().nodes).toHaveLength(1)
  expect(history.canUndo).toBe(true)
  expect(guard.getSnapshot().asking).toBe(false)
})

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
      /**
       * Exercise the configured draft-save outcome in the guard.
       * @returns Whether the fixture accepts the draft save.
       */
      save: () => {
        if (decision === 'failed') return false
        history.commitEdit(() => useSettingsStore.getState().setTps(originalTps + 2))
        draft.dirty = false
        return true
      },
      /** Clear the fixture draft before the guard runs the pending action. */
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

it('rolls back a failed named open before session cleanup and resets its owners only on retry', async () => {
  seedArrange(0)
  const resetStats = vi.spyOn(useCanvasStore.getState(), 'resetCalculationState')
  view = mount(<Harness />)
  act(() => {
    history.commitEdit(() => useSettingsStore.getState().setTps(40))
    workspace.openProperties('a', 'resources')
    workspace.locate('a')
  })
  const before = captureDocument(),
    identity = session.getDocumentIdentity(),
    signal = guard.getSignal(),
    generation = workspace.generation
  const incoming = structuredClone(before)
  incoming.environment.ticksPerSecond = 60
  const record = await createLocalDocument('Retry line', incoming)
  choose('action.open')
  await eventually(() =>
    expect(document.querySelector('option[value="' + record.id + '"]')).not.toBeNull(),
  )
  change(required('dialog select'), record.id)
  resetStats.mockImplementationOnce(() => {
    throw new Error('replacement failed after owner writes')
  })
  click(button(t('localDocument.openSelected')))
  await eventually(() =>
    expect(required('[role="alert"]').textContent).toContain('replacement failed'),
  )
  expect(captureDocument()).toEqual(before)
  expect(session.getDocumentIdentity()).toBe(identity)
  expect(signal.aborted).toBe(false)
  expect(useCanvasStore.getState().isDirty).toBe(true)
  expect(history.canUndo).toBe(true)
  expect(workspace.canReturn).toBe(true)
  expect(workspace.generation).toBe(generation)
  expect(closeNetworkInspection).not.toHaveBeenCalled()
  expect(clearProblemLocation).not.toHaveBeenCalled()
  await act(async () => {
    click(button(t('localDocument.openSelected')))
    await pendingIO
  })
  await eventually(() => expect(document.querySelector('dialog')).toBeNull())
  expect(captureDocument().environment.ticksPerSecond).toBe(60)
  expect(session.getDocumentIdentity()).not.toBe(identity)
  expect(signal.aborted).toBe(true)
  expect(useCanvasStore.getState().isDirty).toBe(false)
  expect(history.canUndo).toBe(false)
  expect(workspace.target.id).toBeNull()
  expect(workspace.canReturn).toBe(false)
  expect(workspace.generation).toBe(generation + 1)
  expect(closeNetworkInspection).toHaveBeenCalledOnce()
  expect(clearProblemLocation).toHaveBeenCalledOnce()
  expect(viewFlow.setViewport).not.toHaveBeenCalled()
})

/** Open a persisted snapshot through its real File dialog and select its application input.
 * @param kind - Snapshot owner whose persistence and authorization remain in use.
 * @param snapshotDocument - Retained inputs to apply.
 * @returns The localized apply action for the selected input.
 */
async function selectSnapshot(
  kind: 'scenario' | 'recovery',
  snapshotDocument: ReturnType<typeof captureDocument>,
) {
  let id: string
  if (kind === 'scenario') {
    const snapshot = createScenarioSnapshot('Candidate', snapshotDocument)
    id = await saveScenarioSnapshot(snapshot)
    choose('scenario.title')
  } else {
    id = 'snapshot-source'
    const now = '2026-11-01T00:00:00.000Z'
    await saveDocumentRecovery({
      id,
      createdAt: now,
      updatedAt: now,
      reason: 'automatic',
      revision: 1,
      document: snapshotDocument,
    })
    choose('recovery.title')
  }
  await eventually(() => expect(document.querySelector(`option[value="${id}"]`)).not.toBeNull())
  const selects = document.querySelectorAll<HTMLSelectElement>('dialog select')
  change(fixtureValue(selects[kind === 'scenario' ? 1 : 0]), id)
  return t(kind === 'scenario' ? 'scenario.apply' : 'recovery.restore')
}

/** Establish a real named save target through the existing File menu.
 * @returns The sole saved record used to verify that snapshot edits retain their target.
 */
async function saveNamedLine() {
  choose('action.saveAs')
  change(required('dialog input'), 'Snapshot line')
  await act(async () => {
    button(t('localDocument.save')).click()
    await pendingIO
  })
  await eventually(() => expect(document.querySelector('dialog')).toBeNull())
  return fixtureValue((await db.localDocuments.toArray())[0])
}

it('retains its baseline and history after a real named-save conflict, then reopens and saves', async () => {
  seedSnapshotLine()
  view = mount(<Harness />)
  const record = await saveNamedLine(),
    baseline = captureDocument()
  act(() => {
    history.commitEdit(() =>
      useSettingsStore.getState().setTps(baseline.environment.ticksPerSecond + 1),
    )
    workspace.locate('machine')
  })
  const before = captureDocument(),
    identity = session.getDocumentIdentity(),
    signal = guard.getSignal(),
    generation = workspace.generation
  const external = structuredClone(baseline)
  external.environment.ticksPerSecond += 2
  external.ui.nodeDisplayMode = 'detailed'
  const updated = await updateLocalDocument(record.id, documentKey(record.document), external)
  const conflict = 'Local document changed since it was opened'
  for (let attempt = 0; attempt < 2; attempt++) {
    vi.mocked(alert).mockClear()
    choose('action.save')
    await act(async () => {
      await pendingIO
    })
    expect(alert).toHaveBeenCalledWith(expect.stringContaining(conflict))
    expect(await db.localDocuments.get(record.id)).toEqual(updated)
    expect(await db.localDocuments.count()).toBe(1)
    expect(captureDocument()).toEqual(before)
    expect(session.getDocumentIdentity()).toBe(identity)
    expect(guard.getSignal()).toBe(signal)
    expect(signal.aborted).toBe(false)
    expect(workspace.generation).toBe(generation)
    expect(workspace.canReturn).toBe(true)
    expect(document.body.textContent).toContain(record.name)
    expect(localStorage.getItem(storageKey)).toBeNull()
    expect(closeNetworkInspection).not.toHaveBeenCalled()
    expect(clearProblemLocation).not.toHaveBeenCalled()
    expect(useCanvasStore.getState().isDirty).toBe(true)
    act(() => history.undo())
    expect(captureDocument()).toEqual(baseline)
    expect(useCanvasStore.getState().isDirty).toBe(false)
    expect(history.canUndo).toBe(false)
    expect(history.canRedo).toBe(true)
    act(() => history.redo())
    expect(captureDocument()).toEqual(before)
    expect(useCanvasStore.getState().isDirty).toBe(true)
    expect(history.canUndo).toBe(true)
    expect(history.canRedo).toBe(false)
  }
  choose('action.open')
  await eventually(() =>
    expect(document.querySelector(`option[value="${record.id}"]`)).not.toBeNull(),
  )
  change(required('dialog select'), record.id)
  await act(async () => {
    click(button(t('localDocument.openSelected')))
    await pendingIO
  })
  await eventually(() => expect(document.querySelector('dialog')).toBeNull())
  expect(captureDocument()).toEqual(updated.document)
  expect(session.getDocumentIdentity()).not.toBe(identity)
  expect(useCanvasStore.getState().isDirty).toBe(false)
  expect(history.canUndo).toBe(false)
  expect(history.canRedo).toBe(false)
  act(() =>
    history.commitEdit(() =>
      useSettingsStore.getState().setTps(external.environment.ticksPerSecond + 1),
    ),
  )
  const recovered = captureDocument()
  choose('action.save')
  await act(async () => {
    await pendingIO
  })
  expect((await db.localDocuments.get(record.id))?.document).toEqual(recovered)
  expect(await db.localDocuments.count()).toBe(1)
  expect(document.body.textContent).toContain(record.name)
  expect(localStorage.getItem(storageKey)).toBeNull()
  expect(useCanvasStore.getState().isDirty).toBe(false)
})

it('commits one concurrent local open through the same facade and cleans up only that replacement', async () => {
  seedSnapshotLine()
  view = mount(<Harness />)
  act(() => {
    history.commitEdit(() => useSettingsStore.getState().setTps(30))
    workspace.locate('machine')
  })
  const before = captureDocument(),
    identity = session.getDocumentIdentity(),
    signal = guard.getSignal(),
    generation = workspace.generation,
    open = openLocalDocument
  const candidates = [structuredClone(before), structuredClone(before)]
  fixtureValue(candidates[0]).environment.ticksPerSecond = 37
  fixtureValue(candidates[1]).environment.ticksPerSecond = 41
  fixtureValue(candidates[1]).ui.nodeDisplayMode = 'detailed'
  const records = await Promise.all(
    candidates.map((candidate, i) => createLocalDocument(`Concurrent ${i}`, candidate)),
  )
  let release!: () => void, entered!: () => void
  const gate = new Promise<void>(resolve => {
      release = resolve
    }),
    started = new Promise<void>(resolve => {
      entered = resolve
    })
  const lock = db.transaction('rw', db.localDocuments, async () => {
    entered()
    await Dexie.waitFor(gate)
  })
  await started
  /**
   * Return stored document records from the injected reader.
   * @param record - Persisted record the test supplies to the reader.
   * @returns The same record for subsequent validation.
   */
  const read = vi.fn((record: unknown) => record)
  db.localDocuments.hook('reading', read)
  await Dexie.ignoreTransaction(async () => {
    const requests: Promise<boolean>[] = [],
      settled: boolean[] = []
    try {
      for (const [i, record] of records.entries()) {
        settled[i] = false
        requests.push(
          open(record.id).finally(() => {
            settled[i] = true
          }),
        )
      }
      await Promise.resolve()
      expect(settled).toEqual([false, false])
      expect(read).not.toHaveBeenCalled()
      expect(captureDocument()).toEqual(before)
      expect(session.getDocumentIdentity()).toBe(identity)
      expect(signal.aborted).toBe(false)
      expect(history.canUndo).toBe(true)
      expect(history.canRedo).toBe(false)
      expect(useCanvasStore.getState().isDirty).toBe(true)
      expect(workspace.generation).toBe(generation)
      expect(closeNetworkInspection).not.toHaveBeenCalled()
      expect(clearProblemLocation).not.toHaveBeenCalled()
      await act(async () => {
        release()
        await lock
        const outcomes = await Promise.all(requests)
        expect(outcomes).toHaveLength(2)
        expect(outcomes).toContain(true)
        expect(outcomes).toContain(false)
        const winner = fixtureValue(records[outcomes.findIndex(Boolean)])
        const openedIdentity = session.getDocumentIdentity()
        /** Assert that a concurrent replacement remains the active document. */
        const checkReplacement = () => {
          expect(captureDocument()).toEqual(winner.document)
          expect(session.getDocumentIdentity()).toBe(openedIdentity)
          expect(openedIdentity).not.toBe(identity)
          expect(signal.aborted).toBe(true)
          expect(guard.getSignal()).not.toBe(signal)
          expect(guard.getSignal().aborted).toBe(false)
          expect(useCanvasStore.getState().isDirty).toBe(false)
          expect(history.canUndo).toBe(false)
          expect(history.canRedo).toBe(false)
          expect(workspace.generation).toBe(generation + 1)
          expect(workspace.target.id).toBeNull()
          expect(workspace.canReturn).toBe(false)
          expect(closeNetworkInspection).toHaveBeenCalledOnce()
          expect(clearProblemLocation).toHaveBeenCalledOnce()
          expect(viewFlow.setViewport).not.toHaveBeenCalled()
          expect(readGraphRefs()).toEqual({
            nodes: useCanvasStore.getState().nodes,
            edges: useCanvasStore.getState().edges,
          })
          expect(document.body.textContent).toContain(winner.name)
        }
        await eventually(() => {
          for (const record of records)
            expect(read).toHaveBeenCalledWith(expect.objectContaining({ id: record.id }))
        })
        checkReplacement()
        await db.localDocuments.count()
        checkReplacement()
        for (const record of records)
          expect((await db.localDocuments.get(record.id))?.document).toEqual(record.document)
      })
    } finally {
      release()
      try {
        await lock
      } finally {
        await Promise.allSettled(requests)
        await db.localDocuments.count()
        db.localDocuments.hook('reading').unsubscribe(read)
      }
    }
  })
})

/** Seed connected, round-trippable document inputs before creating the session baseline. */
function seedSnapshotLine() {
  seedMutations()
  const { document: parsed } = readCanvasDocument(captureDocument())
  const canvas = useCanvasStore.getState()
  canvas.setNodes(parsed.ui.nodes)
  canvas.setEdges(parsed.ui.edges)
  canvas.setNetworkConfiguration(parsed.networkConfiguration)
  useRecipeStore.getState().loadAll(parsed.domain.recipes)
}

it.each(['scenario', 'recovery'] as const)(
  'applies a %s snapshot through the facade while retaining named save and earlier history',
  async kind => {
    seedSnapshotLine()
    view = mount(<Harness />)
    const record = await saveNamedLine(),
      baseline = captureDocument()
    act(() => {
      history.commitEdit(() => useSettingsStore.getState().setTps(40))
      workspace.openProperties('machine', 'recipe')
      workspace.locate('machine')
    })
    const before = captureDocument(),
      identity = session.getDocumentIdentity(),
      signal = guard.getSignal(),
      generation = workspace.generation
    const incoming = structuredClone(before)
    incoming.environment.ticksPerSecond = 60
    incoming.ui.nodeDisplayMode = 'detailed'
    fixtureValue(incoming.ui.nodes[0]).position.x += 300
    fixtureValue(incoming.ui.edges[0]).id = 'snapshot-candidate-attached'
    incoming.ui.groups = [{ id: 'retained-group', name: 'Candidate', nodeIds: ['machine'] }]
    const action = await selectSnapshot(kind, incoming)
    await act(async () => {
      button(action).click()
      await vi.waitFor(() => expect(snapshotApplied).toHaveBeenCalledOnce())
    })
    expect(document.querySelector('dialog')).toBeNull()
    expect(captureDocument()).toEqual(incoming)
    const [nodes, edges] = fixtureValue(snapshotApplied.mock.calls[0])
    expect(nodes.map(node => [node.id, node.position])).toEqual(
      useCanvasStore.getState().nodes.map(node => [node.id, node.position]),
    )
    expect(edges).toEqual(incoming.ui.edges)
    expect(session.getDocumentIdentity()).not.toBe(identity)
    expect(guard.getSignal()).toBe(signal)
    expect(signal.aborted).toBe(false)
    expect(workspace.generation).toBe(generation + 1)
    expect(workspace.target.id).toBeNull()
    expect(workspace.canReturn).toBe(false)
    expect(closeNetworkInspection).toHaveBeenCalledOnce()
    expect(clearProblemLocation).toHaveBeenCalledOnce()
    expect(viewFlow.setViewport).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain(record.name)
    expect(useCanvasStore.getState().isDirty).toBe(true)
    const backups = (await db.documentRecovery.toArray()).filter(r => r.reason === 'before_restore')
    expect(backups).toHaveLength(kind === 'recovery' ? 1 : 0)
    if (kind === 'recovery') expect(fixtureValue(backups[0]).document).toEqual(before)
    act(() => history.undo())
    expect(captureDocument()).toEqual(before)
    expect(useCanvasStore.getState().isDirty).toBe(true)
    act(() => history.undo())
    expect(captureDocument()).toEqual(baseline)
    expect(useCanvasStore.getState().isDirty).toBe(false)
    act(() => {
      history.redo()
      history.redo()
    })
    expect(captureDocument()).toEqual(incoming)
    choose('action.save')
    await act(async () => {
      await pendingIO
    })
    expect((await db.localDocuments.get(record.id))?.document).toEqual(incoming)
    expect(await db.localDocuments.count()).toBe(1)
    expect(localStorage.getItem(storageKey)).toBeNull()
    expect(useCanvasStore.getState().isDirty).toBe(false)
  },
)

it('rolls back a failed scenario snapshot without success cleanup and retries through the same facade', async () => {
  seedSnapshotLine()
  const resetStats = vi.spyOn(useCanvasStore.getState(), 'resetCalculationState')
  view = mount(<Harness />)
  const record = await saveNamedLine()
  act(() => {
    history.commitEdit(() => useSettingsStore.getState().setTps(40))
    workspace.locate('machine')
  })
  const before = captureDocument(),
    identity = session.getDocumentIdentity(),
    signal = guard.getSignal(),
    generation = workspace.generation
  const incoming = structuredClone(before)
  incoming.environment.ticksPerSecond = 60
  const action = await selectSnapshot('scenario', incoming)
  resetStats.mockImplementationOnce(() => {
    throw new Error('snapshot replacement failed')
  })
  await act(async () => {
    button(action).click()
    await vi.waitFor(() =>
      expect(required('[role=alert]').textContent).toContain('snapshot replacement failed'),
    )
  })
  expect(captureDocument()).toEqual(before)
  expect(readGraphRefs()).toEqual({
    nodes: useCanvasStore.getState().nodes,
    edges: useCanvasStore.getState().edges,
  })
  expect(session.getDocumentIdentity()).toBe(identity)
  expect(signal.aborted).toBe(false)
  expect(history.canUndo).toBe(true)
  expect(useCanvasStore.getState().isDirty).toBe(true)
  expect(workspace.canReturn).toBe(true)
  expect(workspace.generation).toBe(generation)
  expect(snapshotApplied).not.toHaveBeenCalled()
  expect(closeNetworkInspection).not.toHaveBeenCalled()
  expect(clearProblemLocation).not.toHaveBeenCalled()
  expect((await db.localDocuments.get(record.id))?.document).toEqual(record.document)
  await act(async () => {
    button(action).click()
    await vi.waitFor(() => expect(snapshotApplied).toHaveBeenCalledOnce())
  })
  expect(captureDocument()).toEqual(incoming)
  act(() => history.undo())
  expect(captureDocument()).toEqual(before)
  act(() => history.undo())
  expect(captureDocument()).toEqual(record.document)
  expect(useCanvasStore.getState().isDirty).toBe(false)
})

it('rereads the real recovery source after backup and delayed draft authorization', async () => {
  seedSnapshotLine()
  view = mount(<Harness />)
  const before = captureDocument(),
    identity = session.getDocumentIdentity(),
    signal = guard.getSignal(),
    generation = workspace.generation
  const incoming = structuredClone(before)
  incoming.environment.ticksPerSecond = 60
  const action = await selectSnapshot('recovery', incoming)
  const draft = {
    dirty: true,
    /**
     * Report a failed save to the guard.
     * @returns False to keep the draft open.
     */
    save: () => false,
    /** Clear the fixture draft before the guard runs the pending action. */
    discard: () => {
      draft.dirty = false
    },
  }
  /**
   * Register a draft when a pre-restore backup is recorded.
   * @param _key - Storage key passed by the backup writer.
   * @param record - Recovery record passed to persistence.
   * @param record.reason - Why the recovery record was written.
   */
  const afterBackup = (_key: unknown, record: { reason: string }) => {
    if (record.reason === 'before_restore') act(() => guard.register(draft))
  }
  db.documentRecovery.hook('creating', afterBackup)
  try {
    await act(async () => {
      button(action).click()
      await vi.waitFor(() => expect(guard.getSnapshot().asking).toBe(true))
    })
    await db.documentRecovery.delete('snapshot-source')
    click(button(t('workspace.discard')))
    await eventually(() =>
      expect(required('[role=alert]').textContent).toContain(t('recovery.sourceChanged')),
    )
    expect(captureDocument()).toEqual(before)
    expect(session.getDocumentIdentity()).toBe(identity)
    expect(signal.aborted).toBe(false)
    expect(history.canUndo).toBe(false)
    expect(workspace.generation).toBe(generation)
    expect(snapshotApplied).not.toHaveBeenCalled()
    expect(closeNetworkInspection).not.toHaveBeenCalled()
    expect(clearProblemLocation).not.toHaveBeenCalled()
    const backups = (await db.documentRecovery.toArray()).filter(r => r.reason === 'before_restore')
    expect(backups).toHaveLength(1)
    expect(fixtureValue(backups[0]).document).toEqual(before)
  } finally {
    db.documentRecovery.hook('creating').unsubscribe(afterBackup)
  }
})

it.each(['discard', 'cancel', 'stale'] as const)(
  'captures the authorized file and clears the input before deferred %s authorization',
  decision => {
    view = mount(<Harness />)
    const before = captureDocument(),
      identity = session.getDocumentIdentity(),
      incoming = structuredClone(before)
    incoming.environment.ticksPerSecond = 40
    const input = required<HTMLInputElement>('input[type="file"]'),
      selected = new File(['{}'], 'deferred.json')
    let files: File[] = []
    const clear = vi.fn((value: string) => {
      expect(value).toBe('')
      files = []
    })
    Object.defineProperties(input, {
      files: { configurable: true, get: () => files },
      value: { configurable: true, set: clear },
    })
    /**
     * Select a file through the mounted input.
     * @param file - Browser file from the simulated picker.
     */
    const chooseFile = (file: File) => {
      files = [file]
      act(() => {
        input.dispatchEvent(new Event('change', { bubbles: true }))
      })
      expect(files).toEqual([])
    }
    const readers: FileReader[] = []
    const read = vi.spyOn(FileReader.prototype, 'readAsText').mockImplementation(function (
      this: FileReader,
    ) {
      readers.push(this)
    })
    const draft = {
      dirty: true,
      /**
       * Report a failed save to the guard.
       * @returns False to keep the draft open.
       */
      save: () => false,
      /** Clear the fixture draft before the guard runs the pending action. */
      discard: () => {
        draft.dirty = false
      },
    }
    act(() => guard.register(draft))
    chooseFile(selected)
    expect(guard.getSnapshot().asking).toBe(true)
    chooseFile(new File(['{}'], 'busy.json'))
    expect(clear).toHaveBeenCalledTimes(2)
    expect(read).not.toHaveBeenCalled()
    expect(required('input[type="file"]')).toBe(input)
    expect(captureDocument()).toEqual(before)
    if (decision === 'stale') act(() => session.invalidateDocumentIdentity())
    click(button(t(decision === 'cancel' ? 'workspace.keepEditing' : 'workspace.discard')))
    if (decision === 'cancel') {
      expect(read).not.toHaveBeenCalled()
      expect(session.getDocumentIdentity()).toBe(identity)
      expect(draft.dirty).toBe(true)
      chooseFile(selected)
      expect(read).not.toHaveBeenCalled()
      click(button(t('workspace.discard')))
      expect(read).toHaveBeenCalledExactlyOnceWith(selected)
    } else if (decision === 'stale') {
      expect(read).not.toHaveBeenCalled()
      expect(captureDocument()).toEqual(before)
    } else {
      expect(read).toHaveBeenCalledExactlyOnceWith(selected)
      const activeReader = fixtureValue(readers.at(-1))
      Object.defineProperty(activeReader, 'result', { value: JSON.stringify(incoming) })
      act(() => {
        activeReader.dispatchEvent(new ProgressEvent('load'))
      })
      expect(captureDocument().environment.ticksPerSecond).toBe(40)
      expect(session.getDocumentIdentity()).not.toBe(identity)
      expect(useCanvasStore.getState().isDirty).toBe(false)
      expect(history.canUndo).toBe(false)
      expect(closeNetworkInspection).toHaveBeenCalledOnce()
      expect(clearProblemLocation).toHaveBeenCalledOnce()
    }
    expect(required('input[type="file"]')).toBe(input)
  },
)

it.each(['local-open', 'import'] as const)(
  'closes LocalDocuments through the event-time %s callback on every draft failure',
  async entry => {
    seedArrange(2)
    view = mount(<Harness />)
    const before = captureDocument()
    const identity = session.getDocumentIdentity()
    const incoming = { ...before, environment: { ...before.environment, ticksPerSecond: 40 } }
    const record = await createLocalDocument('Incoming', incoming)
    const readers: FileReader[] = []
    if (entry === 'import') {
      vi.spyOn(FileReader.prototype, 'readAsText').mockImplementation(function (this: FileReader) {
        readers.push(this)
      })
    }
    for (const reason of ['cancelled', 'save-failed', 'discard-failed'] as const) {
      act(() => guard.register(null))
      if (entry === 'import') {
        const input = required<HTMLInputElement>('input[type="file"]')
        Object.defineProperty(input, 'files', {
          configurable: true,
          value: [new File(['{}'], 'line.json')],
        })
        act(() => {
          input.dispatchEvent(new Event('change', { bubbles: true }))
        })
      }
      choose('action.open')
      await eventually(() =>
        expect(document.querySelector('option[value="' + record.id + '"]')).not.toBeNull(),
      )
      const draft = {
        dirty: true,
        /**
         * Reject the draft save so the guarded operation cannot proceed.
         * @returns False to report the failed save.
         */
        save: vi.fn(() => false),
        /**
         * Inject a failure when the draft is discarded.
         * @returns {never}
         */
        discard: vi.fn(() => {
          throw new Error('Discard failed')
        }),
      }
      act(() => guard.register(draft))
      if (entry === 'local-open') {
        change(required('dialog select'), record.id)
        click(button(t('localDocument.openSelected')))
      } else {
        const activeReader = fixtureValue(readers.at(-1))
        Object.defineProperty(activeReader, 'result', { value: JSON.stringify(incoming) })
        act(() => {
          activeReader.dispatchEvent(new ProgressEvent('load'))
        })
      }
      await eventually(() => expect(guard.getSnapshot().asking).toBe(true))
      expect(
        document.querySelector('dialog[aria-labelledby="local-documents-title"]'),
      ).not.toBeNull()
      click(
        button(
          t(
            reason === 'cancelled'
              ? 'workspace.keepEditing'
              : reason === 'save-failed'
                ? 'workspace.saveContinue'
                : 'workspace.discard',
          ),
        ),
      )
      await eventually(() =>
        expect(
          document.querySelector('dialog[aria-labelledby="local-documents-title"]'),
        ).toBeNull(),
      )
      if (entry === 'local-open')
        await act(async () => {
          await pendingIO
        })
      expect(guard.getSnapshot().asking).toBe(false)
      expect(guard.hasDraft()).toBe(true)
      expect(session.getDocumentIdentity()).toBe(identity)
      expect(captureDocument()).toEqual(before)
      expect(history.canUndo).toBe(false)
      expect(draft.save).toHaveBeenCalledTimes(reason === 'save-failed' ? 1 : 0)
      expect(draft.discard).toHaveBeenCalledTimes(reason === 'discard-failed' ? 1 : 0)
    }
  },
)

it.each(['initial', 'after-backup'] as const)(
  'returns recovery focus to the retained draft after every %s guard failure',
  async phase => {
    view = mount(<Harness />)
    const before = captureDocument(),
      identity = session.getDocumentIdentity()
    const now = '2026-11-01T00:00:00.000Z'
    await saveDocumentRecovery({
      id: 'modal-reviewed',
      createdAt: now,
      updatedAt: now,
      reason: 'automatic',
      revision: 1,
      document: before,
    })
    const panel = document.body.appendChild(document.createElement('aside'))
    panel.setAttribute('data-workspace-properties', '')
    const field = panel.appendChild(document.createElement('input'))
    field.value = 'Retained recovery draft'
    /** Register a dirty draft that refuses to save. */
    const startDraft = () => {
      guard.register({
        dirty: true,
        /**
         * Report a failed save to the guard.
         * @returns False to keep the draft open.
         */
        save: () => false,
        /** Simulate failure while discarding the draft. */
        discard: () => {
          throw new Error('discard failed')
        },
      })
    }
    for (const reason of ['cancelled', 'save-failed', 'discard-failed'] as const) {
      act(() => {
        guard.register(null)
        field.focus()
      })
      choose('recovery.title')
      await eventually(() =>
        expect(document.querySelector('option[value="modal-reviewed"]')).not.toBeNull(),
      )
      const dialog = required<HTMLDialogElement>('dialog[aria-labelledby="recovery-title"]')
      change(required('dialog select'), 'modal-reviewed')
      /**
       * Start a pending draft when the pre-restore backup is recorded.
       * @param _key - Storage key passed by the backup writer.
       * @param record - Recovery record passed to persistence.
       * @param record.reason - Why the recovery record was written.
       */
      const afterBackup = (_key: unknown, record: { reason: string }) => {
        if (record.reason === 'before_restore') act(startDraft)
      }
      if (phase === 'initial') act(startDraft)
      else db.documentRecovery.hook('creating', afterBackup)
      try {
        await act(async () => {
          button(t('recovery.restore')).click()
          await vi.waitFor(() => expect(guard.getSnapshot().asking).toBe(true))
        })
        expect(dialog.open).toBe(true)
        click(
          button(
            t(
              reason === 'cancelled'
                ? 'workspace.keepEditing'
                : reason === 'save-failed'
                  ? 'workspace.saveContinue'
                  : 'workspace.discard',
            ),
          ),
        )
        await eventually(() => expect(document.activeElement).toBe(field))
        expect(dialog.open).toBe(false)
        expect(document.querySelector('dialog[aria-labelledby="recovery-title"]')).toBeNull()
        expect(field.value).toBe('Retained recovery draft')
        expect(guard.hasDraft()).toBe(true)
        expect(captureDocument()).toEqual(before)
        expect(session.getDocumentIdentity()).toBe(identity)
        expect(history.canUndo).toBe(false)
      } finally {
        db.documentRecovery.hook('creating').unsubscribe(afterBackup)
      }
    }
    expect(
      (await db.documentRecovery.toArray()).filter(record => record.reason === 'before_restore'),
    ).toHaveLength(phase === 'initial' ? 0 : 3)
  },
)

it.each([0, 2])(
  'shares canonical metadata, availability and dispatch across actual entry points with %s selected',
  count => {
    seedArrange(count)
    const dispatch = vi.spyOn(commandDispatch, 'dispatchCommand')
    const helpRender = vi.spyOn(shortcutHelp, 'ShortcutHelp')
    view = mount(<Harness />)
    const canonical = Object.values(commandRegistry.menus)
      .flat()
      .filter(command => command !== null)
    expect(commandRegistry.keyboardCommands.map(command => command.id).sort()).toEqual(
      canonical
        .filter(command => command.keys !== undefined)
        .map(command => command.id)
        .sort(),
    )
    for (const command of [...commandRegistry.keyboardCommands, ...commandRegistry.helpCommands])
      expect(command).toBe(canonical.find(item => item.id === command.id))
    expect(commandRegistry.keyboardCommands.map(command => command.id)).toEqual([
      'select.all',
      'select.clear',
      'edit.copy',
      'edit.cut',
      'edit.paste',
      'edit.duplicate',
      'edit.undo',
      'edit.redo',
      'edit.delete',
    ])
    expect(commandRegistry.helpCommands.map(command => command.id)).toEqual([
      'edit.undo',
      'edit.redo',
      'edit.copy',
      'edit.cut',
      'edit.paste',
      'edit.duplicate',
      'select.all',
      'select.clear',
      'edit.delete',
    ])
    for (const [menu, entries] of Object.entries(commandRegistry.menus)) {
      if (menu === 'settings') continue
      if (!document.querySelector('#canvas-menu-' + menu))
        click(required('#canvas-menu-trigger-' + menu))
      const rows = Array.from(
        document.querySelectorAll<HTMLButtonElement>('#canvas-menu-' + menu + ' button'),
      )
      entries
        .filter(command => command !== null)
        .forEach((command, index) => {
          const row = fixtureValue(rows[index])
          expect(row.querySelector('.' + fixtureValue(menuStyles.label))?.textContent).toBe(
            t(command.labelKey),
          )
          expect(row.disabled).toBe(!commandDispatch.isCommandAvailable(command))
          expect(row.querySelector('.' + fixtureValue(menuStyles.hint))?.textContent).toBe(
            !command.run
              ? t('common.unavailable')
              : command.keys
                ? shortcutLabel(command.keys)
                : '',
          )
        })
    }
    click(button(t('action.shortcuts')))
    const helpCommands = fixtureValue(helpRender.mock.calls.at(-1))[0].commands
    expect(helpCommands).toBe(commandRegistry.helpCommands)
    const helpRows = Array.from(document.querySelectorAll('dialog dl > div'))
    expect(helpRows).toHaveLength(helpCommands.length)
    helpCommands.forEach((command, index) => {
      const row = fixtureValue(helpRows[index])
      expect(command).toBe(commandRegistry.keyboardCommands.find(item => item.id === command.id))
      expect(row.querySelector('dt')?.textContent).toBe(t(command.labelKey))
      expect(row.querySelector('kbd')?.textContent).toBe(
        shortcutLabel(fixtureValue(command.keys), false),
      )
      expect(row.getAttribute('aria-disabled')).toBe(
        String(!commandDispatch.isCommandAvailable(command)),
      )
    })
    const suppressed = new KeyboardEvent('keydown', {
      key: 'a',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    const calls = dispatch.mock.calls.length
    act(() => {
      document.body.dispatchEvent(suppressed)
    })
    expect(dispatch).toHaveBeenCalledTimes(calls)
    expect(suppressed.defaultPrevented).toBe(false)
    click(required('dialog button'))
    click(required('#canvas-menu-trigger-select'))
    const selectAll = fixtureValue(
      commandRegistry.keyboardCommands.find(command => command.id === 'select.all'),
    )
    const menuCommand = fixtureValue(
      commandRegistry.menus.select
        .filter(command => command !== null)
        .find(command => command.id === 'select.all'),
    )
    expect(menuCommand).toBe(selectAll)
    if (commandDispatch.isCommandAvailable(menuCommand)) {
      click(button(t(menuCommand.labelKey) + shortcutLabel(fixtureValue(menuCommand.keys))))
      expect(dispatch.mock.calls.at(-1)?.[0]).toBe(menuCommand)
    } else click(required('#canvas-menu-trigger-select'))
    const keyboardCommand = fixtureValue(
      commandRegistry.keyboardCommands.find(command => command.id === 'select.all'),
    )
    const event = new KeyboardEvent('keydown', {
      key: 'a',
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    })
    act(() => {
      document.body.dispatchEvent(event)
    })
    expect(dispatch.mock.calls.at(-1)?.[0]).toBe(keyboardCommand)
    expect(event.defaultPrevented).toBe(true)
  },
)

/** Seed measured outlines, a wired pair, a complete group and an untouched obstacle.
 * @param selectedCount - Number of selected nodes, in document order.
 */
function seedArrange(selectedCount = 3) {
  const canvas = useCanvasStore.getState()
  canvas.setNodes(
    ['a', 'b', 'c', 'obstacle'].map((id, index) => ({
      id,
      type: 'sourceNode',
      selected: index < selectedCount,
      width: 60,
      height: 40,
      position: { x: [0, 200, 500, 1500][index] ?? 0, y: [0, 100, 250, 1500][index] ?? 0 },
      data: { ports: [] },
    })),
  )
  canvas.setEdges([{ id: 'ab', source: 'a', target: 'b' }])
  canvas.setGroups([
    { id: 'area', name: 'Area', nodeIds: ['a', 'b'] },
    { id: 'empty', name: 'Empty', nodeIds: [] },
  ])
}

/** Invoke the real Arrange menu, reopening it after each action.
 * @param label - Localized Arrange action.
 */
function chooseArrange(label: Parameters<typeof t>[0]) {
  if (!document.querySelector('#canvas-menu-arrange'))
    click(required('#canvas-menu-trigger-arrange'))
  click(button(t(label)))
}

const layoutCases = [
  ['action.arrangeLeftToRight', 'x', null],
  ['action.arrangeTopToBottom', 'y', null],
  ['action.arrangeGroupsLeftToRight', 'x', null],
  ['action.arrangeGroupsTopToBottom', 'y', null],
  ['action.alignLeft', 'x', [0, 0, 0]],
  ['action.alignCenter', 'x', [250, 250, 250]],
  ['action.alignRight', 'x', [500, 500, 500]],
  ['action.alignTop', 'y', [0, 0, 0]],
  ['action.alignMiddle', 'y', [125, 125, 125]],
  ['action.alignBottom', 'y', [250, 250, 250]],
  ['action.distributeHorizontally', 'x', [0, 250, 500]],
  ['action.distributeVertically', 'y', [0, 125, 250]],
] as const

it.each([0, 1, 2, 3])(
  'binds Arrange order, icons and availability for %s selected nodes',
  count => {
    seedArrange(count)
    view = mount(<Harness />)
    click(required('#canvas-menu-trigger-arrange'))
    const items = Array.from(
      document.querySelectorAll<HTMLButtonElement>('#canvas-menu-arrange button'),
    )
    expect(items.map(item => item.textContent)).toEqual([
      ...layoutCases.map(([label]) => t(label)),
      t('action.groupSelection'),
      t('action.renameGroup'),
      t('action.ungroup'),
    ])
    expect(items.map(item => item.disabled)).toEqual([
      ...Array<boolean>(10).fill(count < 2),
      count < 3,
      count < 3,
      count < 1,
      count !== 2,
      count !== 2,
    ])
    expect(Array.from(required('#canvas-menu-arrange').children).map(item => item.role)).toEqual([
      ...Array<string>(4).fill('presentation'),
      'separator',
      ...Array<string>(6).fill('presentation'),
      'separator',
      'presentation',
      'presentation',
      'separator',
      'presentation',
      'presentation',
      'presentation',
    ])
    expect(
      commandRegistry.menus.arrange
        .filter(command => command !== null)
        .map(command => command.icon),
    ).toEqual([
      'wand',
      'wand',
      'folder',
      'folder',
      ...Array<string>(8).fill('selectAll'),
      'folder',
      'folder',
      'unlink',
    ])
    expect(
      commandRegistry.menus.arrange
        .filter(command => command !== null)
        .every(command => command.keys === undefined),
    ).toBe(true)
    for (const item of items.filter(item => item.disabled)) click(item)
    expect(guard.getSnapshot().asking).toBe(false)
    expect(history.canUndo).toBe(false)
    expect(getMeasuredNodes).not.toHaveBeenCalled()
  },
)

it.each(layoutCases)(
  'applies %s through MenuBar as one reversible edit',
  (label, axis, positions) => {
    seedArrange()
    view = mount(<Harness />)
    const before = captureDocument()
    const obstacle = useCanvasStore.getState().nodes[3]
    chooseArrange(label)
    const after = captureDocument()
    const nodes = useCanvasStore.getState().nodes
    if (positions) expect(nodes.slice(0, 3).map(node => node.position[axis])).toEqual(positions)
    else {
      expect(fixtureValue(nodes[1]).position[axis]).toBeGreaterThan(
        fixtureValue(nodes[0]).position[axis],
      )
      const cross = axis === 'x' ? 'y' : 'x'
      expect(fixtureValue(nodes[1]).position[cross]).toBe(fixtureValue(nodes[0]).position[cross])
    }
    expect(getMeasuredNodes).toHaveBeenCalledTimes(positions ? 0 : 1)
    expect(after).not.toEqual(before)
    expect(nodes[3]).toBe(obstacle)
    expect(after.ui.groups).toEqual(before.ui.groups)
    expect(after.ui.edges).toEqual(before.ui.edges)
    expect(nodes.slice(0, 3).every(node => node.selected)).toBe(true)
    act(() => history.undo())
    expect(captureDocument()).toEqual(before)
    expect(history.canUndo).toBe(false)
    act(() => history.redo())
    expect(captureDocument()).toEqual(after)
  },
)

it.each(['action.alignLeft', 'action.arrangeGroupsTopToBottom'] as const)(
  'authorizes %s once, then reads live dimensions; failures add no history',
  label => {
    seedArrange()
    view = mount(<Harness />)
    const before = captureDocument()
    const draft = {
      dirty: true,
      /**
       * Report a failed save to the guard.
       * @returns False to keep the draft open.
       */
      save: () => false,
      /** Clear the fixture draft before the guard runs the pending action. */
      discard: () => {
        draft.dirty = false
        const canvas = useCanvasStore.getState()
        canvas.setNodes(canvas.nodes.map(node => ({ ...node, width: undefined })))
      },
    }
    act(() => guard.register(draft))
    chooseArrange(label)
    expect(guard.getSnapshot().asking).toBe(true)
    expect(getMeasuredNodes).not.toHaveBeenCalled()
    click(button(t('workspace.keepEditing')))
    expect(captureDocument()).toEqual(before)
    expect(arrange.layoutFailure).toBeNull()
    chooseArrange(label)
    click(button(t('workspace.discard')))
    expect(guard.getSnapshot().asking).toBe(false)
    expect(required('[data-layout-failure]').textContent).toBe('dimensions')
    expect(history.canUndo).toBe(false)
    expect(useCanvasStore.getState().nodes.map(node => node.position)).toEqual(
      before.ui.nodes.map(node => node.position),
    )
    act(() => {
      const canvas = useCanvasStore.getState()
      canvas.setNodes(canvas.nodes.map(node => ({ ...node, width: 60 })))
    })
    chooseArrange(label)
    expect(document.querySelector('[data-layout-failure]')).toBeNull()
    expect(history.canUndo).toBe(true)
    act(() => history.undo())
    expect(captureDocument()).toEqual(before)
    expect(history.canUndo).toBe(false)
  },
)

it.each(['create', 'rename', 'ungroup'] as const)(
  'shares group authorization and transaction ownership for menu %s',
  action => {
    seedArrange(2)
    view = mount(<Harness />)
    const before = captureDocument()
    const prompt = vi.spyOn(window, 'prompt').mockReturnValue(null)
    const label = {
      create: 'action.groupSelection',
      rename: 'action.renameGroup',
      ungroup: 'action.ungroup',
    } as const
    const draft = {
      dirty: true,
      /**
       * Report a failed save to the guard.
       * @returns False to keep the draft open.
       */
      save: () => false,
      /** Clear the fixture draft before the guard runs the pending action. */
      discard: () => {
        draft.dirty = false
      },
    }
    act(() => guard.register(draft))
    chooseArrange(label[action])
    expect(prompt).not.toHaveBeenCalled()
    expect(guard.getSnapshot().asking).toBe(true)
    click(button(t('workspace.keepEditing')))
    expect(captureDocument()).toEqual(before)
    chooseArrange(label[action])
    click(button(t('workspace.discard')))
    expect(guard.getSnapshot().asking).toBe(false)
    if (action !== 'ungroup') {
      expect(prompt).toHaveBeenCalledExactlyOnceWith(
        t('workspace.groupName'),
        action === 'rename' ? 'Area' : '',
      )
      expect(captureDocument()).toEqual(before)
      expect(history.canUndo).toBe(false)
      prompt.mockReturnValue('Named')
      chooseArrange(label[action])
    } else expect(prompt).not.toHaveBeenCalled()
    const after = captureDocument()
    if (action === 'ungroup') expect(after.ui.groups.map(group => group.id)).toEqual(['empty'])
    else expect(after.ui.groups.find(group => group.name === 'Named')?.nodeIds).toEqual(['a', 'b'])
    expect(groupRejected).not.toHaveBeenCalled()
    act(() => history.undo())
    expect(captureDocument()).toEqual(before)
    expect(history.canUndo).toBe(false)
    act(() => history.redo())
    expect(captureDocument()).toEqual(after)
  },
)

it('rechecks complete group membership when dispatching a formerly enabled binding', () => {
  seedArrange(2)
  view = mount(<Harness />)
  const rename = fixtureValue(
    commandRegistry.menus.arrange
      .filter(command => command !== null)
      .find(command => command.id === 'arrange.rename'),
  )
  const prompt = vi.spyOn(window, 'prompt')
  act(() => {
    const canvas = useCanvasStore.getState()
    canvas.setNodes(canvas.nodes.map(node => ({ ...node, selected: node.id === 'a' })))
    guard.register({
      dirty: true,
      /**
       * Report a failed save to the guard.
       * @returns False to keep the draft open.
       */
      save: () => false,
      /** Provide a discard callback for a draft with no cleanup effects. */
      discard: () => {},
    })
  })
  expect(
    fixtureValue(
      commandRegistry.menus.arrange
        .filter(command => command !== null)
        .find(command => command.id === 'arrange.rename'),
    ).enabled,
  ).toBe(false)
  expect(
    fixtureValue(
      commandRegistry.menus.arrange
        .filter(command => command !== null)
        .find(command => command.id === 'arrange.ungroup'),
    ).enabled,
  ).toBe(false)
  act(() => {
    void dispatchCommand(rename)
  })
  expect(guard.getSnapshot().asking).toBe(false)
  expect(prompt).not.toHaveBeenCalled()
  expect(history.canUndo).toBe(false)
})

it('retains the shared sidebar group request without a menu prompt or second guard', () => {
  seedArrange(1)
  view = mount(<Harness />)
  const prompt = vi.spyOn(window, 'prompt')
  const applied = vi.fn()
  const before = captureDocument()
  const draft = {
    dirty: true,
    /**
     * Report a failed save to the guard.
     * @returns False to keep the draft open.
     */
    save: () => false,
    /** Clear the fixture draft before the guard runs the pending action. */
    discard: () => {
      draft.dirty = false
    },
  }
  act(() => guard.register(draft))
  act(() => arrange.requestGroup({ kind: 'create', name: 'Sidebar' }, { onApplied: applied }))
  expect(captureDocument()).toEqual(before)
  click(button(t('workspace.discard')))
  expect(guard.getSnapshot().asking).toBe(false)
  expect(applied).toHaveBeenCalledOnce()
  expect(prompt).not.toHaveBeenCalled()
  expect(useCanvasStore.getState().groups.find(group => group.name === 'Sidebar')?.nodeIds).toEqual(
    ['a'],
  )
  act(() => history.undo())
  expect(captureDocument()).toEqual(before)
  expect(history.canUndo).toBe(false)
})

it('keeps cancelled New intact and clears history only after a successful replacement', () => {
  seedArrange(0)
  view = mount(<Harness />)
  act(() => {
    history.commitEdit(() => useSettingsStore.getState().setTps(40))
    workspace.openProperties('a', 'resources')
    workspace.locate('a')
  })
  const before = captureDocument(),
    identity = session.getDocumentIdentity(),
    signal = guard.getSignal(),
    generation = workspace.generation
  vi.mocked(window.confirm).mockReturnValue(false)
  choose('action.new')
  expect(captureDocument()).toEqual(before)
  expect(history.canUndo).toBe(true)
  expect(session.getDocumentIdentity()).toBe(identity)
  expect(signal.aborted).toBe(false)
  expect(workspace.canReturn).toBe(true)
  expect(viewFlow.setViewport).not.toHaveBeenCalled()
  expect(closeNetworkInspection).not.toHaveBeenCalled()
  expect(clearProblemLocation).not.toHaveBeenCalled()
  vi.mocked(window.confirm).mockReturnValue(true)
  choose('action.new')
  expect(captureDocument().environment.ticksPerSecond).toBe(20)
  expect(useCanvasStore.getState().isDirty).toBe(false)
  expect(history.canUndo).toBe(false)
  expect(session.getDocumentIdentity()).not.toBe(identity)
  expect(signal.aborted).toBe(true)
  expect(workspace.target.id).toBeNull()
  expect(workspace.canReturn).toBe(false)
  expect(workspace.generation).toBe(generation + 1)
  expect(viewFlow.setViewport).toHaveBeenCalledExactlyOnceWith({ x: 0, y: 0, zoom: 1 })
  expect(closeNetworkInspection).toHaveBeenCalledOnce()
  expect(clearProblemLocation).toHaveBeenCalledOnce()
})

it.each(['scenario.title', 'recovery.title', 'action.export'] as const)(
  'does not arbitrate a draft on entry to %s',
  async label => {
    view = mount(<Harness />)
    act(() =>
      guard.register({
        dirty: true,
        /**
         * Report a failed save to the guard.
         * @returns False to keep the draft open.
         */
        save: () => false,
        /** Provide a discard callback for a draft with no cleanup effects. */
        discard: () => {},
      }),
    )
    const before = captureDocument()
    /**
     * Supply a stable URL for the generated document download.
     * @returns Fixture blob URL.
     */
    const download = vi.fn(() => 'blob:document')
    vi.stubGlobal('URL', {
      createObjectURL: download,
      /** Stub browser URL cleanup for generated downloads. */
      revokeObjectURL: () => {},
    })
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
      /**
       * Reject the draft save so the guarded operation cannot proceed.
       * @returns False to report the failed save.
       */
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
    /** Fail if the test tries to finish saving before the asynchronous save starts. */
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
    guard.register({
      dirty: true,
      /**
       * Report a failed save to the guard.
       * @returns False to keep the draft open.
       */
      save: () => false,
      /** Provide a discard callback for a draft with no cleanup effects. */
      discard: () => {},
    })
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

/** Invoke the same clipboard binding through its rendered menu or global keyboard entry.
 * @param action - Clipboard operation.
 * @param entry - User entry point.
 * @returns The consumed keyboard event, when applicable.
 */
function invokeClipboard(
  action: 'copy' | 'cut' | 'paste' | 'duplicate',
  entry: 'menu' | 'keyboard',
) {
  if (entry === 'menu') {
    if (!document.querySelector('#canvas-menu-edit')) click(required('#canvas-menu-trigger-edit'))
    click(button(t(canvasShortcuts[action].labelKey) + shortcutLabel(canvasShortcuts[action].keys)))
    return
  }
  for (const menu of ['file', 'edit']) {
    if (document.querySelector('#canvas-menu-' + menu))
      click(required('#canvas-menu-trigger-' + menu))
  }
  const event = new KeyboardEvent('keydown', {
    key: { copy: 'c', cut: 'x', paste: 'v', duplicate: 'd' }[action],
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  })
  act(() => {
    document.body.dispatchEvent(event)
  })
  return event
}

it.each(['empty', 'edge-only'] as const)(
  'shares Clipboard availability across menu and keyboard for %s selection',
  async selection => {
    if (selection === 'edge-only') {
      seedMutations()
      useCanvasStore
        .getState()
        .setNodes(useCanvasStore.getState().nodes.map(node => ({ ...node, selected: false })))
    }
    view = mount(<Harness />)
    const before = captureDocument()
    click(required('#canvas-menu-trigger-edit'))
    for (const action of ['copy', 'cut', 'duplicate', 'paste'] as const) {
      expect(
        button(t(canvasShortcuts[action].labelKey) + shortcutLabel(canvasShortcuts[action].keys))
          .disabled,
      ).toBe(action !== 'paste')
      if (action !== 'paste') invokeClipboard(action, 'menu')
    }
    for (const action of ['copy', 'cut', 'duplicate'] as const)
      expect(invokeClipboard(action, 'keyboard')?.defaultPrevented).toBe(true)
    expect(writeText).not.toHaveBeenCalled()
    expect(readText).not.toHaveBeenCalled()
    expect(captureDocument()).toEqual(before)
    expect(history.canUndo).toBe(false)
    invokeClipboard('paste', 'keyboard')
    await eventually(() => expect(readText).toHaveBeenCalledOnce())
  },
)

it.each(['menu', 'keyboard'] as const)(
  'copies committed owner data without draft arbitration via %s',
  async entry => {
    seedMutations()
    view = mount(<Harness />)
    act(() =>
      guard.register({
        dirty: true,
        /**
         * Report a failed save to the guard.
         * @returns False to keep the draft open.
         */
        save: () => false,
        /** Provide a discard callback for a draft with no cleanup effects. */
        discard: () => {},
      }),
    )
    const before = captureDocument()
    invokeClipboard('copy', entry)
    await eventually(() => expect(writeText).toHaveBeenCalledOnce())
    expect(guard.getSnapshot().asking).toBe(false)
    expect(guard.hasDraft()).toBe(true)
    expect(captureDocument()).toEqual(before)
    expect(history.canUndo).toBe(false)
    // Copy uses the authoritative recipe owner, including its selected group and policy.
    const { document: payload } = readCanvasDocument(
      JSON.parse(fixtureValue(writeText.mock.calls[0])[0]),
    )
    expect(payload.domain.recipes.machine?.machine_name).toBe('Machine')
    expect(payload.ui.nodes.map(node => node.id)).toEqual(['machine'])
    expect(payload.ui.groups).toEqual([{ id: 'area', name: 'Area', nodeIds: ['machine'] }])
    expect(payload.networkConfiguration.machines.machine?.installed).toBe(3)
  },
)

it.each([
  ['cut', 'menu'],
  ['cut', 'keyboard'],
  ['paste', 'menu'],
  ['paste', 'keyboard'],
  ['duplicate', 'menu'],
  ['duplicate', 'keyboard'],
] as const)(
  'guards %s via %s before I/O and commits one reversible edit',
  async (action, entry) => {
    seedMutations()
    readText.mockResolvedValue(JSON.stringify(captureDocument()))
    view = mount(<Harness />)
    const before = captureDocument()
    const draft = {
      dirty: true,
      /**
       * Report a failed save to the guard.
       * @returns False to keep the draft open.
       */
      save: () => false,
      /** Clear the fixture draft before the guard runs the pending action. */
      discard: () => {
        draft.dirty = false
      },
    }
    act(() => guard.register(draft))
    invokeClipboard(action, entry)
    expect(guard.getSnapshot().asking).toBe(true)
    expect(readText).not.toHaveBeenCalled()
    expect(writeText).not.toHaveBeenCalled()
    expect(captureDocument()).toEqual(before)
    click(button(t('workspace.keepEditing')))
    expect(captureDocument()).toEqual(before)
    invokeClipboard(action, entry)
    click(button(t('workspace.discard')))
    await eventually(() => expect(history.canUndo).toBe(true))
    expect(useCanvasStore.getState().nodes).toHaveLength(
      action === 'cut' ? 2 : action === 'paste' ? 6 : 4,
    )
    expect(writeText).toHaveBeenCalledTimes(action === 'cut' ? 1 : 0)
    expect(readText).toHaveBeenCalledTimes(action === 'paste' ? 1 : 0)
    const after = captureDocument()
    invokeHistory('undo', 'menu')
    expect(captureDocument()).toEqual(before)
    expect(history.canUndo).toBe(false)
    invokeHistory('redo', 'keyboard')
    expect(captureDocument()).toEqual(after)
  },
)

it.each(['cut', 'paste'] as const)(
  'retains %s owner authorization when a draft opens during clipboard I/O',
  async action => {
    seedMutations()
    let finish: (() => void) | undefined
    if (action === 'paste') {
      const text = JSON.stringify(captureDocument())
      readText.mockImplementation(() => new Promise(resolve => (finish = () => resolve(text))))
    } else {
      writeText.mockImplementation(() => new Promise(resolve => (finish = resolve)))
    }
    view = mount(<Harness />)
    const before = captureDocument()
    invokeClipboard(action, 'keyboard')
    await eventually(() => expect(action === 'paste' ? readText : writeText).toHaveBeenCalledOnce())
    act(() =>
      guard.register({
        dirty: true,
        /**
         * Report a failed save to the guard.
         * @returns False to keep the draft open.
         */
        save: () => false,
        /** Provide a discard callback for a draft with no cleanup effects. */
        discard: () => {},
      }),
    )
    act(() => fixtureValue(finish)())
    await eventually(() => expect(guard.getSnapshot().asking).toBe(true))
    expect(captureDocument()).toEqual(before)
    expect(history.canUndo).toBe(false)
    click(button(t('workspace.keepEditing')))
    await act(async () => {
      await fixtureValue(clipboardCompletions.mock.lastCall)[0]
    })
    expect(captureDocument()).toEqual(before)
    expect(history.canUndo).toBe(false)
  },
)

/** Open a real cross-TPS paste through the production command and dialog composition.
 * @param entry - Existing menu or keyboard entry point.
 * @returns Unchanged document evidence and the pending review's actual lifetime.
 */
async function openCommandPasteReview(entry: 'menu' | 'keyboard') {
  seedMutations()
  const before = captureDocument()
  readText.mockResolvedValue(
    JSON.stringify({
      ...before,
      environment: { ...before.environment, ticksPerSecond: before.environment.ticksPerSecond + 1 },
    }),
  )
  view = mount(<Harness />)
  const identity = session.getDocumentIdentity(),
    dirty = useCanvasStore.getState().isDirty
  invokeClipboard('paste', entry)
  await eventually(() => expect(document.querySelector('#clipboard-paste-title')).not.toBeNull())
  const review = required<HTMLDialogElement>('dialog[aria-labelledby="clipboard-paste-title"]')
  expect(captureDocument()).toEqual(before)
  expect(history.canUndo).toBe(false)
  expect(button(t('clipboard.paste')).disabled).toBe(true)
  return {
    before,
    identity,
    dirty,
    review,
    completion: fixtureValue(clipboardCompletions.mock.lastCall)[0],
  }
}

it.each([
  ['menu', 'button'],
  ['keyboard', 'escape'],
] as const)(
  'settles the real %s paste review through %s and permits retry',
  async (entry, close) => {
    const { before, identity, dirty, review, completion } = await openCommandPasteReview(entry)
    expect(document.activeElement).toBe(button(t('clipboard.cancel')))
    const acceptance = required<HTMLInputElement>('dialog input[type="checkbox"]')
    act(() => acceptance.focus())
    click(acceptance)
    act(() => useCanvasStore.getState().setSelection({ type: 'none' }))
    expect(required('dialog')).toBe(review)
    expect(acceptance.checked).toBe(true)
    expect(document.activeElement).toBe(acceptance)
    expect(modal.show).toHaveBeenCalledExactlyOnceWith(review)
    if (close === 'button') click(button(t('clipboard.cancel')))
    else
      act(() => {
        const event = new Event('cancel', { cancelable: true })
        review.dispatchEvent(event)
        expect(event.defaultPrevented).toBe(true)
      })
    await act(async () => {
      await completion
    })
    expect(review.open).toBe(false)
    expect(document.querySelector('dialog')).toBeNull()
    expect(captureDocument()).toEqual(before)
    expect(useCanvasStore.getState().isDirty).toBe(dirty)
    expect(session.getDocumentIdentity()).toBe(identity)
    expect(history.canUndo).toBe(false)
    invokeClipboard('paste', entry)
    await eventually(() => expect(document.querySelector('#clipboard-paste-title')).not.toBeNull())
    click(button(t('clipboard.cancel')))
    await act(async () => {
      await fixtureValue(clipboardCompletions.mock.lastCall)[0]
    })
    expect(alert).not.toHaveBeenCalled()
  },
)

it.each([
  ['menu', 'cancel'],
  ['keyboard', 'invalid'],
  ['menu', 'throw'],
] as const)('retains a new draft after %s paste review then %s', async (entry, decision) => {
  const { before, identity, dirty, review, completion } = await openCommandPasteReview(entry)
  act(() =>
    guard.register({
      dirty: true,
      discard: vi.fn(),
      /**
       * Exercise the configured draft-save outcome in the guard.
       * @returns Whether the fixture accepts the draft save.
       */
      save: () => {
        if (decision === 'throw') throw new Error('Invalid draft')
        return false
      },
    }),
  )
  click(required<HTMLInputElement>('dialog input[type="checkbox"]'))
  click(button(t('clipboard.paste')))
  await eventually(() => expect(guard.getSnapshot().asking).toBe(true))
  expect(review.open).toBe(false)
  expect(required('dialog').getAttribute('aria-labelledby')).toBe('workspace-leave-title')
  click(button(t(decision === 'cancel' ? 'workspace.keepEditing' : 'workspace.saveContinue')))
  await act(async () => {
    await completion
  })
  expect(document.querySelector('dialog')).toBeNull()
  expect(guard.hasDraft()).toBe(true)
  expect(guard.getSnapshot().failed).toBe(decision !== 'cancel')
  expect(captureDocument()).toEqual(before)
  expect(useCanvasStore.getState().isDirty).toBe(dirty)
  expect(session.getDocumentIdentity()).toBe(identity)
  expect(history.canUndo).toBe(false)
  expect(alert).not.toHaveBeenCalled()
})

it.each([
  ['menu', 'discard'],
  ['keyboard', 'save'],
] as const)(
  'commits reviewed %s paste after draft %s as one reversible edit',
  async (entry, decision) => {
    const { before, identity, completion } = await openCommandPasteReview(entry)
    const draft = {
      dirty: true,
      /** Clear the fixture draft before the guard runs the pending action. */
      discard: () => {
        draft.dirty = false
      },
      /**
       * Exercise the configured draft-save outcome in the guard.
       * @returns Whether the fixture accepts the draft save.
       */
      save: () => {
        history.commitEdit(() =>
          useSettingsStore.getState().setTps(before.environment.ticksPerSecond + 3),
        )
        draft.dirty = false
        return true
      },
    }
    act(() => guard.register(draft))
    click(required<HTMLInputElement>('dialog input[type="checkbox"]'))
    click(button(t('clipboard.paste')))
    await eventually(() => expect(guard.getSnapshot().asking).toBe(true))
    click(button(t(decision === 'save' ? 'workspace.saveContinue' : 'workspace.discard')))
    let saved = before
    if (decision === 'save') {
      await eventually(() =>
        expect(document.querySelector('#clipboard-paste-title')).not.toBeNull(),
      )
      saved = captureDocument()
      expect(saved.ui.nodes).toHaveLength(before.ui.nodes.length)
      const acceptance = required<HTMLInputElement>('dialog input[type="checkbox"]')
      expect(acceptance.checked).toBe(false)
      expect(button(t('clipboard.paste')).disabled).toBe(true)
      click(acceptance)
      click(button(t('clipboard.paste')))
    }
    await act(async () => {
      await completion
    })
    const after = captureDocument()
    expect(after.ui.nodes).toHaveLength(before.ui.nodes.length * 2)
    expect(after.environment.ticksPerSecond).toBe(saved.environment.ticksPerSecond)
    expect(session.getDocumentIdentity()).toBe(identity)
    expect(document.querySelector('dialog')).toBeNull()
    expect(guard.hasDraft()).toBe(false)
    invokeHistory('undo', 'menu')
    expect(captureDocument()).toEqual(saved)
    expect(history.canUndo).toBe(decision === 'save')
    invokeHistory('redo', 'keyboard')
    expect(captureDocument()).toEqual(after)
    expect(history.canRedo).toBe(false)
    expect(alert).not.toHaveBeenCalled()
  },
)

/** Build an ordinary connected recipe and an independently selected connection. */
function seedMutations() {
  const canvas = useCanvasStore.getState()
  canvas.addRecipeNode(
    'machine',
    {
      recipe_id: 'machine',
      machine_name: 'Machine',
      system: 'custom',
      recipe_type_id: 'custom_generic',
      recipe_type_parameters: {},
      duration_seconds: 1,
      inputs: [{ portId: 'in', category: 'item', id: 'ore', amount: 1 }],
      outputs: [{ portId: 'out', category: 'item', id: 'plate', amount: 1 }],
      metadata: {},
    },
    { id: 'machine', type: 'recipeNode', selected: true, position: { x: 100, y: 0 }, data: {} },
  )
  for (const [id, type, portId] of [
    ['source', 'sourceNode', 'supply'],
    ['target', 'targetNode', 'demand'],
  ] as const) {
    canvas.addNode({
      id,
      type,
      position: { x: 0, y: 0 },
      data: {
        ports: [{ portId, category: 'item', id: 'ore', amount: 1 }],
      },
    })
  }
  canvas.setEdges([
    {
      id: 'attached',
      source: 'source',
      sourceHandle: 'supply',
      target: 'machine',
      targetHandle: 'in',
    },
    {
      id: 'independent',
      source: 'source',
      sourceHandle: 'supply',
      target: 'target',
      targetHandle: 'demand',
      selected: true,
    },
  ])
  canvas.setGroups([{ id: 'area', name: 'Area', nodeIds: ['machine'] }])
  canvas.setNetworkConfiguration({
    ...useCanvasStore.getState().networkConfiguration,
    machines: { machine: { installed: 3, operatingUpper: null } },
  })
}

/** Invoke a mutation through its actual menu or bound Delete/Backspace key.
 * @param label - Localized mutation action.
 * @param key - Delete or Backspace for keyboard entry; absent for a menu click.
 * @returns The consumed keyboard event, when applicable.
 */
function invokeMutation(label: Parameters<typeof t>[0], key?: string) {
  if (!key) {
    if (!document.querySelector('#canvas-menu-edit')) click(required('#canvas-menu-trigger-edit'))
    click(
      button(
        t(label) + (label === 'action.delete' ? shortcutLabel(canvasShortcuts.delete.keys) : ''),
      ),
    )
    return
  }
  for (const menu of ['file', 'edit']) {
    if (document.querySelector('#canvas-menu-' + menu))
      click(required('#canvas-menu-trigger-' + menu))
  }
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  act(() => {
    document.body.dispatchEvent(event)
  })
  return event
}

it.each([
  ['action.delete', undefined, []],
  ['action.deleteNodes', undefined, ['independent']],
  ['action.deleteEdges', undefined, ['attached']],
  ['action.delete', 'Delete', []],
  ['action.delete', 'Backspace', []],
] as const)(
  'deletes the authorized scope via %s %s with one undo/redo',
  (label, key, remainingEdges) => {
    seedMutations()
    view = mount(<Harness />)
    const before = captureDocument()
    const draft = {
      dirty: true,
      /**
       * Report a failed save to the guard.
       * @returns False to keep the draft open.
       */
      save: () => false,
      /** Clear the fixture draft before the guard runs the pending action. */
      discard: () => {
        draft.dirty = false
      },
    }
    act(() => guard.register(draft))
    invokeMutation(label, key)
    expect(guard.getSnapshot().asking).toBe(true)
    expect(captureDocument()).toEqual(before)
    expect(history.canUndo).toBe(false)
    click(button(t('workspace.keepEditing')))
    expect(captureDocument()).toEqual(before)
    expect(invokeMutation(label, key)?.defaultPrevented).toBe(key ? true : undefined)
    click(button(t('workspace.discard')))
    const retainsMachine = label === 'action.deleteEdges'
    const canvas = useCanvasStore.getState()
    expect(canvas.nodes.map(node => node.id)).toEqual(
      retainsMachine ? ['machine', 'source', 'target'] : ['source', 'target'],
    )
    expect(canvas.edges.map(edge => edge.id)).toEqual(remainingEdges)
    expect(Boolean(useRecipeStore.getState().recipes.machine)).toBe(retainsMachine)
    expect(canvas.groups[0]?.nodeIds).toEqual(retainsMachine ? ['machine'] : [])
    expect(canvas.networkConfiguration.machines.machine).toEqual(
      retainsMachine ? { installed: 3, operatingUpper: null } : undefined,
    )
    const after = captureDocument()
    invokeHistory('undo', 'menu')
    expect(captureDocument()).toEqual(before)
    expect(history.canUndo).toBe(false)
    invokeHistory('redo', 'keyboard')
    expect(captureDocument()).toEqual(after)
  },
)

it('composes synchronous edits and selection from an earlier real operations callback', () => {
  seedMutations()
  view = mount(<Harness />)
  const operations = canvasOperations
  act(() => {
    operations.handleAddSource()
    operations.handleAddTarget()
    const canvas = useCanvasStore.getState()
    const target = fixtureValue(canvas.nodes.find(node => node.id === 'target'))
    canvas.setNodes([...canvas.nodes, { ...target, id: 'late-target' }])
    canvas.setEdges([])
    operations.onConnect({
      source: 'source',
      sourceHandle: 'supply',
      target: 'machine',
      targetHandle: 'in',
    })
    operations.onConnect({
      source: 'source',
      sourceHandle: 'supply',
      target: 'late-target',
      targetHandle: 'demand',
    })
    operations.handleSelectAll()
  })
  const selected = useCanvasStore.getState()
  expect(selected.nodes).toHaveLength(6)
  expect(selected.edges.map(edge => edge.target)).toEqual(['machine', 'late-target'])
  expect(selected.nodes.every(node => node.selected)).toBe(true)
  expect(selected.edges.every(edge => edge.selected)).toBe(true)
  act(() => operations.handleClearSelection())
  expect(useCanvasStore.getState().nodes).toHaveLength(6)
  expect(useCanvasStore.getState().edges).toHaveLength(2)
  expect(useCanvasStore.getState().nodes.every(node => !node.selected)).toBe(true)
  expect(useCanvasStore.getState().edges.every(edge => !edge.selected)).toBe(true)
})

it('dispatches the selected action after an action-only store update and rerender', () => {
  view = mount(<Harness />)
  const original = useCanvasStore.getState().addNode
  const replacement = vi.fn(original)
  const before = canvasOperations.handleAddSource
  act(() => useCanvasStore.setState({ addNode: replacement }))
  expect(canvasOperations.handleAddSource).not.toBe(before)
  act(() => canvasOperations.handleAddSource())
  expect(replacement).toHaveBeenCalledOnce()
  expect(fixtureValue(replacement.mock.calls[0])[0]).toMatchObject({ type: 'sourceNode' })
  expect(useCanvasStore.getState().nodes).toHaveLength(1)
})

it('deletes the event-time selection after deferred draft saving with one undo/redo', async () => {
  seedMutations()
  view = mount(<Harness />)
  /** Fail if the test tries to finish saving before the asynchronous save starts. */
  let finishSave: (saved: boolean) => void = () => {
    throw new Error('Save not started')
  }
  const draft = {
    dirty: true,
    /**
     * Keep the save pending until the test resolves it.
     * @returns Promise that resolves when the test supplies a save outcome.
     */
    save: () =>
      new Promise<boolean>(resolve => {
        finishSave = resolve
      }),
    discard: vi.fn(),
  }
  act(() => guard.register(draft))
  const original = captureDocument()
  invokeMutation('action.delete')
  click(button(t('workspace.saveContinue')))
  expect(guard.getSnapshot().saving).toBe(true)
  expect(captureDocument()).toEqual(original)
  act(() => {
    const canvas = useCanvasStore.getState()
    canvas.setNodes(canvas.nodes.map(node => ({ ...node, selected: node.id === 'target' })))
    canvas.setEdges(canvas.edges.map(edge => ({ ...edge, selected: false })))
    draft.dirty = false
  })
  const beforeDelete = captureDocument()
  await act(async () => {
    finishSave(true)
    await Promise.resolve()
  })
  await eventually(() =>
    expect(useCanvasStore.getState().nodes.map(node => node.id)).toEqual(['machine', 'source']),
  )
  expect(useCanvasStore.getState().edges.map(edge => edge.id)).toEqual(['attached'])
  expect(useRecipeStore.getState().recipes.machine).toBeDefined()
  const after = captureDocument()
  invokeHistory('undo', 'menu')
  expect(captureDocument()).toEqual(beforeDelete)
  expect(history.canUndo).toBe(false)
  invokeHistory('redo', 'keyboard')
  expect(captureDocument()).toEqual(after)
})

it('consumes disabled Delete keys without admitting an edit and retains edge-only availability', () => {
  view = mount(<Harness />)
  click(required('#canvas-menu-trigger-edit'))
  const labels = [
    'action.delete',
    'action.deleteNodes',
    'action.deleteEdges',
    'action.autofill',
    'action.clear',
  ] as const
  /**
   * Read the disabled states of the named selection menu actions.
   * @returns Disabled state of each requested command in label order.
   */
  const disabled = () =>
    labels.map(
      label =>
        button(
          t(label) + (label === 'action.delete' ? shortcutLabel(canvasShortcuts.delete.keys) : ''),
        ).disabled,
    )
  expect(disabled()).toEqual([true, true, true, true, true])
  const dangerous = Array.from(document.querySelectorAll('#canvas-menu-edit button'))
    .filter(item => item.classList.contains(dangerClass))
    .map(item => item.textContent)
  expect(dangerous).toEqual([
    t('action.delete') + shortcutLabel(canvasShortcuts.delete.keys),
    t('action.deleteNodes'),
    t('action.deleteEdges'),
    t('action.clear'),
  ])
  const before = captureDocument()
  for (const key of ['Delete', 'Backspace'])
    expect(invokeMutation('action.delete', key)?.defaultPrevented).toBe(true)
  expect(captureDocument()).toEqual(before)
  expect(history.canUndo).toBe(false)
  act(() => {
    seedMutations()
    const canvas = useCanvasStore.getState()
    canvas.setNodes(canvas.nodes.map(node => ({ ...node, selected: false })))
  })
  click(required('#canvas-menu-trigger-edit'))
  expect(disabled()).toEqual([false, true, false, true, false])
})

it('keeps Clear undoable and dirty after draft and document confirmation, resetting only on success', () => {
  seedMutations()
  view = mount(<Harness />)
  const saved = captureDocument()
  const identity = session.getDocumentIdentity(),
    signal = guard.getSignal(),
    generation = workspace.generation
  act(() =>
    history.commitEdit(() =>
      useSettingsStore.getState().setTps(saved.environment.ticksPerSecond + 1),
    ),
  )
  const before = captureDocument()
  const draft = {
    dirty: true,
    /**
     * Report a failed save to the guard.
     * @returns False to keep the draft open.
     */
    save: () => false,
    /** Clear the fixture draft before the guard runs the pending action. */
    discard: () => {
      draft.dirty = false
    },
  }
  act(() => guard.register(draft))
  invokeMutation('action.clear')
  expect(window.confirm).not.toHaveBeenCalled()
  click(button(t('workspace.keepEditing')))
  expect(captureDocument()).toEqual(before)
  vi.mocked(window.confirm).mockReturnValue(false)
  invokeMutation('action.clear')
  click(button(t('workspace.discard')))
  expect(window.confirm).toHaveBeenCalledOnce()
  expect(captureDocument()).toEqual(before)
  expect(session.getDocumentIdentity()).toBe(identity)
  expect(signal.aborted).toBe(false)
  expect(workspace.generation).toBe(generation)
  vi.mocked(window.confirm).mockReturnValue(true)
  invokeMutation('action.clear')
  const cleared = captureDocument()
  expect(useCanvasStore.getState().nodes).toEqual([])
  expect(useCanvasStore.getState().edges).toEqual([])
  expect(useRecipeStore.getState().recipes).toEqual({})
  expect(useCanvasStore.getState().groups).toEqual([])
  expect(useCanvasStore.getState().networkConfiguration.machines).toEqual({})
  expect(useCanvasStore.getState().networkConfiguration.ports).toEqual({})
  expect(session.getDocumentIdentity()).not.toBe(identity)
  expect(signal.aborted).toBe(true)
  expect(workspace.generation).toBe(generation + 1)
  expect(useCanvasStore.getState().isDirty).toBe(true)
  invokeHistory('undo', 'menu')
  expect(captureDocument()).toEqual(before)
  invokeHistory('redo', 'keyboard')
  expect(captureDocument()).toEqual(cleared)
  invokeHistory('undo', 'menu')
  invokeHistory('undo', 'keyboard')
  expect(captureDocument()).toEqual(saved)
  expect(useCanvasStore.getState().isDirty).toBe(false)
})

it('fills only selected recipes after authorization and does not add history for a complete selection', () => {
  seedMutations()
  const canvas = useCanvasStore.getState(),
    recipe = useRecipeStore.getState().recipes.machine
  if (!recipe) throw new Error('Seeded recipe missing')
  canvas.addRecipeNode(
    'other',
    { ...recipe, recipe_id: 'other' },
    {
      id: 'other',
      type: 'recipeNode',
      position: { x: 200, y: 0 },
      data: {},
    },
  )
  view = mount(<Harness />)
  const before = captureDocument()
  act(() =>
    guard.register({
      dirty: true,
      /**
       * Report a failed save to the guard.
       * @returns False to keep the draft open.
       */
      save: () => false,
      /** Provide a discard callback for a draft with no cleanup effects. */
      discard: () => {},
    }),
  )
  invokeMutation('action.autofill')
  expect(captureDocument()).toEqual(before)
  expect(history.canUndo).toBe(false)
  click(button(t('workspace.discard')))
  act(() => guard.register(null))
  expect(useCanvasStore.getState().nodes).toHaveLength(5)
  const added = useCanvasStore
    .getState()
    .edges.filter(edge => !['attached', 'independent'].includes(edge.id))
  expect(added).toHaveLength(1)
  expect(added[0]?.source).toBe('machine')
  expect(added[0]?.sourceHandle).toBe('out')
  expect(Object.keys(useCanvasStore.getState().networkConfiguration.ports)).toHaveLength(3)
  const after = captureDocument()
  invokeMutation('action.autofill')
  expect(captureDocument()).toEqual(after)
  invokeHistory('undo', 'menu')
  expect(captureDocument()).toEqual(before)
  expect(history.canUndo).toBe(false)
  invokeHistory('redo', 'keyboard')
  expect(captureDocument()).toEqual(after)
})

/** Invoke Select through the same menu bindings or existing canvas keys.
 * @param action - Existing keyed selection command.
 * @param entry - Real user entry point.
 * @returns The keyboard event when invoked from the canvas.
 */
function invokeSelect(action: 'selectAll' | 'clearSelection', entry: 'menu' | 'keyboard') {
  const metadata = canvasShortcuts[action]
  if (entry === 'menu') {
    if (!document.querySelector('#canvas-menu-select'))
      click(required('#canvas-menu-trigger-select'))
    click(button(t(metadata.labelKey) + shortcutLabel(metadata.keys)))
    return
  }
  for (const menu of ['file', 'select']) {
    if (document.querySelector('#canvas-menu-' + menu))
      click(required('#canvas-menu-trigger-' + menu))
  }
  const event = new KeyboardEvent('keydown', {
    key: action === 'selectAll' ? 'a' : 'Escape',
    ctrlKey: action === 'selectAll',
    bubbles: true,
    cancelable: true,
  })
  act(() => {
    document.body.dispatchEvent(event)
  })
  return event
}

it.each([
  ['selectAll', 'menu'],
  ['selectAll', 'keyboard'],
  ['clearSelection', 'menu'],
  ['clearSelection', 'keyboard'],
] as const)('authorizes %s through %s while preserving selection on refusal', (action, entry) => {
  seedMutations()
  view = mount(<Harness />)
  const before = useCanvasStore.getState()
  act(() =>
    guard.register({
      dirty: true,
      /**
       * Report a failed save to the guard.
       * @returns False to keep the draft open.
       */
      save: () => false,
      /** Provide a discard callback for a draft with no cleanup effects. */
      discard: () => {},
    }),
  )
  const event = invokeSelect(action, entry)
  expect(event?.defaultPrevented).toBe(entry === 'menu' ? undefined : action === 'selectAll')
  expect(guard.getSnapshot().asking).toBe(true)
  expect(useCanvasStore.getState().nodes).toBe(before.nodes)
  expect(useCanvasStore.getState().edges).toBe(before.edges)
  click(button(t('workspace.keepEditing')))
  expect(useCanvasStore.getState().nodes).toBe(before.nodes)
  invokeSelect(action, entry)
  click(button(t('workspace.discard')))
  const canvas = useCanvasStore.getState()
  expect(canvas.nodes.every(node => node.selected === (action === 'selectAll'))).toBe(true)
  expect(canvas.edges.every(edge => edge.selected === (action === 'selectAll'))).toBe(true)
  expect(history.canUndo).toBe(false)
  expect(canvas.isDirty).toBe(before.isDirty)
})

it('shares empty and edge-only selection availability with keyboard dispatch', () => {
  view = mount(<Harness />)
  act(() =>
    guard.register({
      dirty: true,
      /**
       * Report a failed save to the guard.
       * @returns False to keep the draft open.
       */
      save: () => false,
      /** Provide a discard callback for a draft with no cleanup effects. */
      discard: () => {},
    }),
  )
  click(required('#canvas-menu-trigger-select'))
  /**
   * Read the currently rendered Select menu buttons.
   * @returns The rendered action labels and disabled states.
   */
  const rows = () =>
    Array.from(document.querySelectorAll<HTMLButtonElement>('#canvas-menu-select button'))
  expect(rows()).toHaveLength(10)
  expect(rows().map(row => row.disabled)).toEqual([
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    false,
  ])
  expect(rows()[9]?.getAttribute('role')).toBe('menuitemcheckbox')
  expect(rows()[9]?.getAttribute('aria-checked')).toBe('false')
  expect(invokeSelect('selectAll', 'keyboard')?.defaultPrevented).toBe(true)
  expect(invokeSelect('clearSelection', 'keyboard')?.defaultPrevented).toBe(false)
  expect(guard.getSnapshot().asking).toBe(false)
  act(() =>
    useCanvasStore.setState({ edges: [{ id: 'edge', source: 'a', target: 'b', selected: true }] }),
  )
  click(required('#canvas-menu-trigger-select'))
  expect(rows().map(row => row.disabled)).toEqual([
    true,
    false,
    true,
    true,
    true,
    true,
    true,
    true,
    true,
    false,
  ])
  invokeSelect('clearSelection', 'keyboard')
  expect(guard.getSnapshot().asking).toBe(true)
  click(button(t('workspace.discard')))
  expect(useCanvasStore.getState().edges[0]?.selected).toBe(false)
  act(() => {
    guard.register(null)
    seedMutations()
    const canvas = useCanvasStore.getState()
    canvas.setNodes(canvas.nodes.map(node => ({ ...node, selected: node.id !== 'target' })))
  })
  click(required('#canvas-menu-trigger-select'))
  expect(rows().map(row => row.disabled)).toEqual(Array<boolean>(10).fill(false))
  act(() => {
    const canvas = useCanvasStore.getState()
    canvas.setNodes(canvas.nodes.map(node => ({ ...node, selected: true })))
  })
  expect(button(t('action.selectBetweenNodes')).disabled).toBe(true)
  expect(button(t('action.selectUpstream')).disabled).toBe(false)
})

it('inverts nodes and edges and toggles the bus without requesting draft authorization', () => {
  seedMutations()
  view = mount(<Harness />)
  const before = useCanvasStore.getState()
  act(() =>
    guard.register({
      dirty: true,
      /**
       * Report a failed save to the guard.
       * @returns False to keep the draft open.
       */
      save: () => false,
      /** Provide a discard callback for a draft with no cleanup effects. */
      discard: () => {},
    }),
  )
  click(required('#canvas-menu-trigger-select'))
  click(button(t('action.invertSelection')))
  const after = useCanvasStore.getState()
  expect(after.nodes.map(node => node.selected)).toEqual(before.nodes.map(node => !node.selected))
  expect(after.edges.map(edge => edge.selected)).toEqual(before.edges.map(edge => !edge.selected))
  expect(guard.getSnapshot().asking).toBe(false)
  for (const checked of ['true', 'false']) {
    click(required('#canvas-menu-trigger-select'))
    click(button(t('action.includeGlobalBus')))
    expect(guard.getSnapshot().asking).toBe(false)
    click(required('#canvas-menu-trigger-select'))
    expect(button(t('action.includeGlobalBus')).getAttribute('aria-checked')).toBe(checked)
    click(required('#canvas-menu-trigger-select'))
  }
  expect(history.canUndo).toBe(false)
  expect(useCanvasStore.getState().isDirty).toBe(before.isDirty)
})

it('authorizes trace entry and final application separately, capturing the viewport only on admission', async () => {
  seedMutations()
  view = mount(<Harness />)
  const before = useCanvasStore.getState()
  act(() =>
    guard.register({
      dirty: true,
      /**
       * Report a failed save to the guard.
       * @returns False to keep the draft open.
       */
      save: () => false,
      /** Provide a discard callback for a draft with no cleanup effects. */
      discard: () => {},
    }),
  )
  /** Open the Select menu and invoke the trace command under test. */
  const enter = () => {
    click(required('#canvas-menu-trigger-select'))
    click(button(t('action.selectUpstream')))
  }
  enter()
  expect(getTraceViewport).not.toHaveBeenCalled()
  expect(document.querySelector('#trace-title')).toBeNull()
  click(button(t('workspace.keepEditing')))
  enter()
  click(button(t('workspace.discard')))
  expect(getTraceViewport).toHaveBeenCalledOnce()
  await eventually(() => expect(document.querySelector('#trace-title')).not.toBeNull())
  expect(useCanvasStore.getState().nodes).toBe(before.nodes)
  click(button(t('trace.apply')))
  expect(guard.getSnapshot().asking).toBe(true)
  expect(useCanvasStore.getState().nodes).toBe(before.nodes)
  click(button(t('workspace.keepEditing')))
  expect(document.querySelector('#trace-title')).not.toBeNull()
  click(button(t('trace.apply')))
  click(button(t('workspace.discard')))
  expect(document.querySelector('#trace-title')).toBeNull()
  expect(
    useCanvasStore
      .getState()
      .nodes.filter(node => node.selected)
      .map(node => node.id),
  ).toEqual(['machine', 'source'])
  expect(
    useCanvasStore
      .getState()
      .edges.filter(edge => edge.selected)
      .map(edge => edge.id),
  ).toEqual(['attached'])
  expect(getTraceViewport).toHaveBeenCalledOnce()
  expect(history.canUndo).toBe(false)
})

/** Invoke the real View menu, reopening it after each command.
 * @param label - Localized View action.
 */
function chooseView(label: Parameters<typeof t>[0]) {
  if (!document.querySelector('#canvas-menu-view')) click(required('#canvas-menu-trigger-view'))
  click(button(t(label)))
}

const viewLabels = [
  'action.fitView',
  'action.focusSelection',
  'action.returnView',
  'action.zoom100',
  'action.locateProblemNodes',
  'build.title',
  'scan.title',
  'action.results',
  'action.edgeLabels',
  'nodeDisplay.compact',
  'nodeDisplay.standard',
  'nodeDisplay.detailed',
] as const

it('retains all twelve View rows, original separators, radio grouping and no shortcuts', () => {
  view = mount(<Harness />)
  click(required('#canvas-menu-trigger-view'))
  const menu = required('#canvas-menu-view')
  const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('button'))
  expect(items.map(item => item.textContent)).toEqual(viewLabels.map(label => t(label)))
  expect(Array.from(menu.children).map(item => item.role)).toEqual([
    ...Array<string>(7).fill('presentation'),
    'separator',
    'presentation',
    'presentation',
    'separator',
    'presentation',
    'presentation',
    'presentation',
  ])
  expect(items.map(item => item.role)).toEqual([
    ...Array<string>(7).fill('menuitem'),
    'menuitemcheckbox',
    'menuitemcheckbox',
    'menuitemradio',
    'menuitemradio',
    'menuitemradio',
  ])
  expect(items.slice(7).map(item => item.getAttribute('aria-checked'))).toEqual([
    'true',
    'true',
    'true',
    'false',
    'false',
  ])
  expect(menu.querySelectorAll('.' + fixtureValue(menuStyles.groupLabel))).toHaveLength(1)
  expect(menu.querySelector('.' + fixtureValue(menuStyles.groupLabel))?.textContent).toBe(
    t('nodeDisplay.label'),
  )
  expect(items.map(item => item.disabled)).toEqual([
    true,
    true,
    true,
    false,
    false,
    false,
    true,
    false,
    false,
    false,
    false,
    false,
  ])
  for (const item of items)
    expect(item.querySelector('.' + fixtureValue(menuStyles.hint))?.textContent).toBe('')
  expect(viewFlow.fitView).not.toHaveBeenCalled()
  expect(viewFlow.zoomTo).not.toHaveBeenCalled()
  expect(viewFlow.getViewport).not.toHaveBeenCalled()
  expect(required('[data-view-results]').textContent).toBe('true')
  expect(required('[data-problem-request]').textContent).toBe('0')
  expect(document.querySelector('dialog')).toBeNull()
})

it.each([0, 1])(
  'navigates directly with a dirty draft and %s selected nodes plus an edge',
  count => {
    seedArrange(count)
    useCanvasStore.getState().setEdges([{ id: 'ab', source: 'a', target: 'b', selected: true }])
    view = mount(<Harness />)
    const before = captureDocument()
    const draft = {
      dirty: true,
      /**
       * Reject the draft save so the guarded operation cannot proceed.
       * @returns False to report the failed save.
       */
      save: vi.fn(() => false),
      discard: vi.fn(),
    }
    act(() => guard.register(draft))
    chooseView('action.fitView')
    expect(viewFlow.fitView).toHaveBeenLastCalledWith({ padding: 0.2 })
    chooseView('action.focusSelection')
    expect(viewFlow.fitView).toHaveBeenLastCalledWith({
      nodes: useCanvasStore.getState().nodes.filter(node => ['a', 'b'].includes(node.id)),
      padding: 0.3,
    })
    chooseView('action.zoom100')
    expect(viewFlow.zoomTo).toHaveBeenCalledExactlyOnceWith(1)
    chooseView('action.locateProblemNodes')
    chooseView('action.locateProblemNodes')
    expect(required('[data-problem-request]').textContent).toBe('2')
    act(() => workspace.locateMany(['a']))
    expect(workspace.canReturn).toBe(true)
    chooseView('action.returnView')
    expect(viewFlow.setViewport).toHaveBeenCalledExactlyOnceWith({ x: 37, y: -12, zoom: 0.65 })
    expect(workspace.canReturn).toBe(false)
    click(required('#canvas-menu-trigger-view'))
    expect(button(t('action.returnView')).disabled).toBe(true)
    expect(guard.getSnapshot().asking).toBe(false)
    expect(guard.hasDraft()).toBe(true)
    expect(draft.save).not.toHaveBeenCalled()
    expect(draft.discard).not.toHaveBeenCalled()
    expect(captureDocument()).toEqual(before)
    expect(history.canUndo).toBe(false)
    expect(useCanvasStore.getState().isDirty).toBe(false)
  },
)

it('keeps node-only focus available and disables focus when the last selection is cleared', () => {
  seedArrange(1)
  view = mount(<Harness />)
  chooseView('action.focusSelection')
  expect(viewFlow.fitView).toHaveBeenLastCalledWith({
    nodes: [fixtureValue(useCanvasStore.getState().nodes[0])],
    padding: 0.3,
  })
  act(() =>
    useCanvasStore
      .getState()
      .setNodes(useCanvasStore.getState().nodes.map(node => ({ ...node, selected: false }))),
  )
  click(required('#canvas-menu-trigger-view'))
  expect(button(t('action.focusSelection')).disabled).toBe(true)
  expect(button(t('action.fitView')).disabled).toBe(false)
  expect(button(t('scan.title')).disabled).toBe(false)
})

it('toggles presentation directly and reversibly, preserving domain identity and existing history/dirty policy', () => {
  seedArrange(0)
  view = mount(<Harness />)
  act(() => history.commitEdit(() => useSettingsStore.getState().setTps(41)))
  act(() => history.undo())
  expect(history.canUndo).toBe(false)
  expect(history.canRedo).toBe(true)
  const before = captureDocument()
  const canvas = useCanvasStore.getState()
  const key = calculationDocumentKey(
    canvas.nodes,
    canvas.edges,
    useRecipeStore.getState().recipes,
    canvas.networkConfiguration,
    useSettingsStore.getState().units,
  )
  act(() =>
    guard.register({
      dirty: true,
      /**
       * Report a failed save to the guard.
       * @returns False to keep the draft open.
       */
      save: () => false,
      /** Provide a discard callback for a draft with no cleanup effects. */
      discard: () => {},
    }),
  )
  for (const expected of [false, true]) {
    chooseView('action.results')
    expect(required('[data-view-results]').textContent).toBe(String(expected))
    chooseView('action.edgeLabels')
    expect(useEdgeDisplayStore.getState().showLabels).toBe(expected)
    expect(localStorage.getItem('omniflow.ui.edgeLabels')).toBe(String(expected))
    expect(captureDocument()).toEqual(before)
    expect(useCanvasStore.getState().isDirty).toBe(false)
  }
  for (const mode of ['compact', 'standard', 'detailed', 'compact'] as const) {
    chooseView(
      mode === 'compact'
        ? 'nodeDisplay.compact'
        : mode === 'standard'
          ? 'nodeDisplay.standard'
          : 'nodeDisplay.detailed',
    )
    expect(useNodeDisplayStore.getState().mode).toBe(mode)
    expect(localStorage.getItem('omniflow.ui.nodeDisplayMode')).toBe(mode)
    expect(captureDocument()).toEqual({ ...before, ui: { ...before.ui, nodeDisplayMode: mode } })
    // Display is already persisted in the document; the real session retains its dirty policy.
    expect(useCanvasStore.getState().isDirty).toBe(mode !== 'compact')
    click(required('#canvas-menu-trigger-view'))
    expect(
      Array.from(required('#canvas-menu-view').querySelectorAll('[role="menuitemradio"]')).map(
        item => item.getAttribute('aria-checked'),
      ),
    ).toEqual(['compact', 'standard', 'detailed'].map(value => String(value === mode)))
    expect(guard.getSnapshot().asking).toBe(false)
    expect(history.canUndo).toBe(false)
    expect(history.canRedo).toBe(true)
    expect(
      calculationDocumentKey(
        canvas.nodes,
        canvas.edges,
        useRecipeStore.getState().recipes,
        canvas.networkConfiguration,
        useSettingsStore.getState().units,
      ),
    ).toBe(key)
    expect(useCanvasStore.getState().nodes).toBe(canvas.nodes)
    expect(useCanvasStore.getState().edges).toBe(canvas.edges)
  }
  act(() => guard.register(null))
  act(() => history.redo())
  expect(useSettingsStore.getState().tps).toBe(41)
  act(() => history.undo())
  expect(captureDocument()).toEqual(before)
})

it.each(['build.title', 'scan.title'] as const)(
  'retains draft cancellation, failed save, acceptance and direct close for %s',
  async label => {
    if (label === 'scan.title') seedArrange(0)
    view = mount(<Harness />)
    const before = captureDocument()
    const draft = {
      dirty: true,
      /**
       * Reject the draft save so the guarded operation cannot proceed.
       * @returns False to report the failed save.
       */
      save: vi.fn(() => false),
      /** Clear the registered draft's dirty flag on discard. */
      discard: vi.fn(() => {
        draft.dirty = false
      }),
    }
    act(() => guard.register(draft))
    chooseView(label)
    expect(guard.getSnapshot().asking).toBe(true)
    expect(document.querySelector('#construction-report-title, #parameter-scan-title')).toBeNull()
    click(button(t('workspace.keepEditing')))
    expect(document.querySelector('dialog')).toBeNull()
    chooseView(label)
    click(button(t('workspace.saveContinue')))
    await eventually(() => expect(guard.getSnapshot().failed).toBe(true))
    expect(document.querySelector('#construction-report-title, #parameter-scan-title')).toBeNull()
    expect(document.querySelector('dialog')).toBeNull()
    chooseView(label)
    click(button(t('workspace.discard')))
    await eventually(() =>
      expect(
        document.querySelector('#construction-report-title, #parameter-scan-title'),
      ).not.toBeNull(),
    )
    act(() =>
      guard.register({
        dirty: true,
        /**
         * Report a failed save to the guard.
         * @returns False to keep the draft open.
         */
        save: () => false,
        /** Provide a discard callback for a draft with no cleanup effects. */
        discard: () => {},
      }),
    )
    click(button(t('common.close')))
    expect(document.querySelector('dialog')).toBeNull()
    expect(guard.getSnapshot().asking).toBe(false)
    expect(guard.hasDraft()).toBe(true)
    const savedDraft = {
      dirty: true,
      /**
       * Complete a successful save and clear the draft's dirty flag.
       * @returns True to confirm the save.
       */
      save: vi.fn(() => {
        savedDraft.dirty = false
        return true
      }),
      discard: vi.fn(),
    }
    act(() => guard.register(savedDraft))
    chooseView(label)
    click(button(t('workspace.saveContinue')))
    await eventually(() =>
      expect(
        document.querySelector('#construction-report-title, #parameter-scan-title'),
      ).not.toBeNull(),
    )
    click(button(t('common.close')))
    expect(document.querySelector('dialog')).toBeNull()
    expect(captureDocument()).toEqual(before)
    expect(history.canUndo).toBe(false)
  },
)

it('restores results from the existing summary control while retaining reversible menu visibility', () => {
  view = mount(<Harness />)
  act(() =>
    guard.register({
      dirty: true,
      /**
       * Report a failed save to the guard.
       * @returns False to keep the draft open.
       */
      save: () => false,
      /** Provide a discard callback for a draft with no cleanup effects. */
      discard: () => {},
    }),
  )
  const details = required<HTMLButtonElement>('button[aria-label="' + t('summary.details') + '"]')
  chooseView('action.results')
  expect(required('[data-view-results]').textContent).toBe('false')
  click(details)
  expect(required('[data-view-results]').textContent).toBe('true')
  expect(details.getAttribute('aria-expanded')).toBe('true')
  chooseView('action.results')
  expect(details.getAttribute('aria-expanded')).toBe('false')
  chooseView('action.results')
  expect(details.getAttribute('aria-expanded')).toBe('true')
  click(details)
  expect(details.getAttribute('aria-expanded')).toBe('false')
  expect(required('[data-view-results]').textContent).toBe('true')
  expect(guard.getSnapshot().asking).toBe(false)
})

/** Invoke the real Layout or Help row after opening its menu.
 * @param menu - Existing shell menu.
 * @param label - Localized row to invoke.
 */
function chooseShell(menu: 'layout' | 'help', label: Parameters<typeof t>[0]) {
  click(required(`#canvas-menu-trigger-${menu}`))
  click(button(t(label)))
}

it('presents Layout checks and Help order without introducing shortcuts', () => {
  view = mount(<Harness />)
  click(required('#canvas-menu-trigger-layout'))
  const rows = Array.from(
    document.querySelectorAll<HTMLButtonElement>('#canvas-menu-layout button'),
  )
  expect(rows.map(row => row.textContent)).toEqual([
    t('action.leftSidebar'),
    t('action.rightSidebar'),
  ])
  expect(rows.map(row => row.getAttribute('role'))).toEqual([
    'menuitemcheckbox',
    'menuitemcheckbox',
  ])
  expect(rows.map(row => row.getAttribute('aria-checked'))).toEqual(['true', 'false'])
  click(required('#canvas-menu-trigger-help'))
  expect(
    Array.from(document.querySelectorAll('#canvas-menu-help button')).map(row => row.textContent),
  ).toEqual([t('action.shortcuts'), t('action.guide'), t('action.about')])
  expect([
    ...commandRegistry.menus.layout,
    ...commandRegistry.menus.help,
    commandRegistry.settings,
    commandRegistry.calculate,
  ]).toHaveLength(7)
  expect(
    [
      ...commandRegistry.menus.layout,
      ...commandRegistry.menus.help,
      commandRegistry.settings,
      commandRegistry.calculate,
    ].every(command => command !== null && !('keys' in command)),
  ).toBe(true)
})

it.each(['menu', 'planning'] as const)(
  'shares Settings admission through %s and preserves history on cancel, failed save and acceptance',
  async entry => {
    seedArrange(1)
    const dispatch = vi.spyOn(commandDispatch, 'dispatchCommand')
    view = mount(<Harness />)
    const before = captureDocument()
    const draft = {
      dirty: true,
      /**
       * Reject the draft save so the guarded operation cannot proceed.
       * @returns False to report the failed save.
       */
      save: vi.fn(() => false),
      discard: vi.fn(),
    }
    act(() => guard.register(draft))
    /**
     * Open the settings entry point selected by the test case.
     * @returns {void}
     */
    const open = () =>
      click(
        entry === 'menu' ? required('#canvas-menu-trigger-settings') : button('Planning settings'),
      )
    const settings = commandRegistry.settings
    open()
    expect(dispatch.mock.calls.at(-1)?.[0]).toBe(settings)
    expect(guard.getSnapshot().asking).toBe(true)
    expect(shell.showSettings).toBe(false)
    expect(document.querySelector('#application-settings')).toBeNull()
    click(button(t('workspace.keepEditing')))
    expect(shell.showSettings).toBe(false)
    open()
    click(button(t('workspace.saveContinue')))
    await eventually(() => expect(guard.getSnapshot().failed).toBe(true))
    expect(shell.showSettings).toBe(false)
    expect(document.querySelector('#application-settings')).toBeNull()
    open()
    click(button(t('workspace.discard')))
    expect(shell.showSettings).toBe(true)
    await eventually(() =>
      expect(required<HTMLDialogElement>('#application-settings').open).toBe(true),
    )
    act(() => shell.closeSettings())
    expect(shell.showSettings).toBe(false)
    expect(document.querySelector('#application-settings')).toBeNull()
    expect(captureDocument()).toEqual(before)
    expect(history.canUndo).toBe(false)
    expect(draft.save).toHaveBeenCalledOnce()
    expect(draft.discard).toHaveBeenCalledOnce()
  },
)

it('opens Settings after a real draft save and keeps that edit as exactly one undo step', async () => {
  seedArrange(1)
  view = mount(<Harness />)
  const before = captureDocument()
  /**
   * Move the nodes during the save to exercise fresh document capture.
   * @returns True to confirm the save after committing the move.
   */
  const save = vi.fn(() => {
    history.commitEdit(() => {
      const canvas = useCanvasStore.getState()
      canvas.setNodes(
        canvas.nodes.map(node => ({
          ...node,
          position: { ...node.position, x: node.position.x + 10 },
        })),
      )
    })
    return true
  })
  act(() =>
    guard.register({
      dirty: true,
      save,
      /** Provide a discard callback for a draft with no cleanup effects. */
      discard: () => {},
    }),
  )
  click(required('#canvas-menu-trigger-settings'))
  expect(shell.showSettings).toBe(false)
  click(button(t('workspace.saveContinue')))
  await eventually(() => expect(shell.showSettings).toBe(true))
  await eventually(() =>
    expect(required<HTMLDialogElement>('#application-settings').open).toBe(true),
  )
  expect(save).toHaveBeenCalledOnce()
  const after = captureDocument()
  expect(after).not.toEqual(before)
  act(() => {
    shell.closeSettings()
    guard.register(null)
  })
  invokeHistory('undo', 'menu')
  expect(captureDocument()).toEqual(before)
  expect(history.canUndo).toBe(false)
  invokeHistory('redo', 'menu')
  expect(captureDocument()).toEqual(after)
})

it('shares real Settings transactions and preserves the modal and import input across owner updates', async () => {
  seedArrange(1)
  view = mount(<Harness />)
  const before = captureDocument()
  const input = required('input[type="file"]')
  click(required('#canvas-menu-trigger-settings'))
  await eventually(() =>
    expect(required<HTMLDialogElement>('#application-settings').open).toBe(true),
  )
  const dialog = required<HTMLDialogElement>('#application-settings')
  expect(dialog.parentElement).toBe(view.host)
  expect(dialog.nextElementSibling).toBe(input)
  const nextTheme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'
  click(button(t(`action.${nextTheme}`)))
  expect(document.documentElement.dataset.theme).toBe(nextTheme)
  expect(localStorage.getItem(themeKey)).toBe(nextTheme)
  expect(required('#application-settings')).toBe(dialog)
  expect(modal.show).toHaveBeenCalledExactlyOnceWith(dialog)
  expect(required('input[type="file"]')).toBe(input)
  click(button(t('settings.units')))
  const tps = required<HTMLInputElement>(`input[aria-label="${t('canvas.ticksPerSecond')}"]`)
  act(() => tps.focus())
  change(tps, '0')
  vi.mocked(window.confirm).mockReturnValue(false)
  const cancel = new Event('cancel', { cancelable: true })
  void act(() => dialog.dispatchEvent(cancel))
  expect(cancel.defaultPrevented).toBe(true)
  expect(dialog.open).toBe(true)
  expect(tps.value).toBe('0')
  expect(captureDocument()).toEqual(before)
  change(tps, String(before.environment.ticksPerSecond + 1))
  act(() => tps.blur())
  const after = captureDocument()
  expect(after.environment.ticksPerSecond).toBe(before.environment.ticksPerSecond + 1)
  expect(history.canUndo).toBe(true)
  click(button(t('settings.back')))
  expect(document.querySelector('#application-settings')).toBeNull()
  expect(modal.close).toHaveBeenCalledExactlyOnceWith(dialog)
  invokeHistory('undo', 'menu')
  expect(captureDocument()).toEqual(before)
  expect(history.canUndo).toBe(false)
  invokeHistory('redo', 'menu')
  expect(captureDocument()).toEqual(after)
  click(required('#canvas-menu-trigger-settings'))
  const reopened = required<HTMLDialogElement>('#application-settings')
  expect(reopened).not.toBe(dialog)
  void act(() => reopened.dispatchEvent(new Event('cancel', { cancelable: true })))
  expect(document.querySelector('#application-settings')).toBeNull()
  expect(required('input[type="file"]')).toBe(input)
})

it('loads Examples through the real File chooser after declining replacement and retaining its selection', () => {
  seedArrange(1)
  view = mount(<Harness />)
  act(() => history.commitEdit(() => useSettingsStore.getState().setTps(40)))
  const before = captureDocument(),
    identity = session.getDocumentIdentity()
  const input = required('input[type="file"]')
  choose('action.example')
  const dialog = required<HTMLDialogElement>('dialog[aria-labelledby="example-title"]')
  const selection = required<HTMLSelectElement>('dialog[aria-labelledby="example-title"] select')
  change(selection, 'simple')
  vi.mocked(window.confirm).mockReturnValueOnce(false)
  click(button(t('example.open')))
  expect(captureDocument()).toEqual(before)
  expect(session.getDocumentIdentity()).toBe(identity)
  expect(dialog.open).toBe(true)
  expect(selection.value).toBe('simple')
  expect(required('dialog[aria-labelledby="example-title"]')).toBe(dialog)
  expect(modal.show).toHaveBeenCalledExactlyOnceWith(dialog)
  click(button(t('example.open')))
  expect(document.querySelector('dialog[aria-labelledby="example-title"]')).toBeNull()
  expect(session.getDocumentIdentity()).not.toBe(identity)
  expect(useCanvasStore.getState().nodes).toHaveLength(3)
  expect(captureDocument()).not.toEqual(before)
  expect(history.canUndo).toBe(false)
  expect(modal.close).toHaveBeenCalledExactlyOnceWith(dialog)
  expect(required('input[type="file"]')).toBe(input)
})

it.each([
  ['action.shortcuts', 'shortcuts'],
  ['action.guide', 'guide'],
  ['action.about', 'about'],
] as const)('opens and closes %s directly while a dirty draft survives', (label, page) => {
  seedArrange(0)
  view = mount(<Harness />)
  const before = captureDocument()
  const draft = {
    dirty: true,
    /**
     * Reject the draft save so the guarded operation cannot proceed.
     * @returns False to report the failed save.
     */
    save: vi.fn(() => false),
    discard: vi.fn(),
  }
  act(() => guard.register(draft))
  chooseShell('help', label)
  expect(shell.showShortcuts).toBe(page === 'shortcuts')
  expect(shell.helpPage).toBe(page === 'shortcuts' ? null : page)
  expect(document.querySelector('#canvas-menu-help')).toBeNull()
  expect(guard.getSnapshot().asking).toBe(false)
  const selector = `dialog[aria-labelledby="${page === 'shortcuts' ? 'shortcut-help-title' : 'product-help-title'}"]`
  const dialog = required<HTMLDialogElement>(selector)
  expect(dialog.open).toBe(true)
  act(() => {
    shell.closeShortcuts()
    shell.closeHelp()
  })
  expect(shell.showShortcuts).toBe(false)
  expect(shell.helpPage).toBeNull()
  expect(document.querySelector(selector)).toBeNull()
  chooseShell('help', label)
  const reopened = required<HTMLDialogElement>(selector)
  expect(reopened).not.toBe(dialog)
  const cancel = new Event('cancel', { cancelable: true })
  void act(() => reopened.dispatchEvent(cancel))
  expect(cancel.defaultPrevented).toBe(true)
  expect(document.querySelector(selector)).toBeNull()
  expect(guard.hasDraft()).toBe(true)
  expect(draft.save).not.toHaveBeenCalled()
  expect(draft.discard).not.toHaveBeenCalled()
  expect(captureDocument()).toEqual(before)
  expect(history.canUndo).toBe(false)
})

it.each([false, true])('retains workspace Layout authorization on narrow=%s', narrow => {
  vi.stubGlobal('matchMedia', () => ({
    matches: narrow,
    /** Stub event registration for the mock browser capability. */
    addEventListener: () => {},
    /** Stub event unregistration for the mock browser capability. */
    removeEventListener: () => {},
  }))
  seedArrange(1)
  view = mount(<Harness />)
  const before = captureDocument()
  const draft = {
    dirty: true,
    /**
     * Reject the draft save so the guarded operation cannot proceed.
     * @returns False to report the failed save.
     */
    save: vi.fn(() => false),
    discard: vi.fn(),
  }
  act(() => guard.register(draft))
  chooseShell('layout', 'action.leftSidebar')
  expect(workspace.objects).toBe(false)
  expect(guard.getSnapshot().asking).toBe(false)
  chooseShell('layout', 'action.leftSidebar')
  expect(workspace.objects).toBe(true)
  expect(guard.getSnapshot().asking).toBe(false)
  chooseShell('layout', 'action.leftSidebar')
  chooseShell('layout', 'action.rightSidebar')
  expect(guard.getSnapshot().asking).toBe(true)
  click(button(t('workspace.discard')))
  expect(workspace.properties).toBe(true)
  expect(workspace.target.id).toBe('a')
  chooseShell('layout', 'action.leftSidebar')
  expect(guard.getSnapshot().asking).toBe(narrow)
  if (narrow) {
    expect(workspace.objects).toBe(false)
    click(button(t('workspace.keepEditing')))
    expect(workspace.properties).toBe(true)
    chooseShell('layout', 'action.leftSidebar')
    click(button(t('workspace.discard')))
  }
  expect(workspace.objects).toBe(true)
  expect(workspace.properties).toBe(!narrow)
  chooseShell('layout', 'action.leftSidebar')
  expect(workspace.objects).toBe(false)
  expect(guard.getSnapshot().asking).toBe(false)
  expect(captureDocument()).toEqual(before)
  expect(history.canUndo).toBe(false)
})

it.each([
  [0, false],
  [1, false],
  [2, false],
  [1, true],
] as const)(
  'resolves the right-sidebar target for %s selected nodes and selectedEdge=%s',
  (count, selectedEdge) => {
    seedArrange(count)
    if (selectedEdge)
      useCanvasStore
        .getState()
        .setEdges(useCanvasStore.getState().edges.map(edge => ({ ...edge, selected: true })))
    view = mount(<Harness />)
    chooseShell('layout', 'action.rightSidebar')
    expect(workspace.target.id).toBe(count === 1 && !selectedEdge ? 'a' : null)
    const before = captureDocument()
    act(() =>
      guard.register({
        dirty: true,
        /**
         * Report a failed save to the guard.
         * @returns False to keep the draft open.
         */
        save: () => false,
        /** Provide a discard callback for a draft with no cleanup effects. */
        discard: () => {},
      }),
    )
    chooseShell('layout', 'action.rightSidebar')
    expect(workspace.properties).toBe(true)
    click(button(t('workspace.keepEditing')))
    expect(workspace.properties).toBe(true)
    chooseShell('layout', 'action.rightSidebar')
    click(button(t('workspace.discard')))
    expect(workspace.properties).toBe(false)
    expect(captureDocument()).toEqual(before)
    expect(history.canUndo).toBe(false)
  },
)

/** Use the production calculation owner behind the real primary button.
 * @returns The existing menu harness bound to the real calculation executor.
 */
function CalculationHarness() {
  const { handleCalculate } = useCalculation()
  return <Harness calculate={handleCalculate} />
}

it('dispatches Calculate directly on empty canvas with a dirty draft', () => {
  /**
   * Record calculation command dispatch in this fixture.
   * @returns A fulfilled promise with no value.
   */
  const calculate = vi.fn(async () => {})
  view = mount(<Harness calculate={calculate} />)
  const before = captureDocument()
  const draft = {
    dirty: true,
    /**
     * Reject the draft save so the guarded operation cannot proceed.
     * @returns False to report the failed save.
     */
    save: vi.fn(() => false),
    discard: vi.fn(),
  }
  act(() => guard.register(draft))
  click(button(t('calculation.calculate')))
  expect(calculate).toHaveBeenCalledOnce()
  expect(document.querySelector('#canvas-menu-file')).toBeNull()
  expect(guard.getSnapshot().asking).toBe(false)
  expect(draft.save).not.toHaveBeenCalled()
  expect(draft.discard).not.toHaveBeenCalled()
  expect(captureDocument()).toEqual(before)
  expect(history.canUndo).toBe(false)
})

it('keeps Calculate running-only availability, label and status with the real calculation owner', async () => {
  const input = compilerFixture()
  useRecipeStore.setState({ recipes: input.recipes })
  useCanvasStore.setState({
    nodes: input.nodes,
    edges: input.edges,
    networkConfiguration: fixtureValue(input.configuration),
  })
  /** Fail if the test tries to reject a calculation before it is submitted. */
  let rejectRun: (error: Error) => void = () => {
    throw new Error('Run has not started')
  }
  vi.mocked(requestCalculation).mockImplementation(
    () =>
      new Promise((_, reject) => {
        rejectRun = reject
      }),
  )
  view = mount(<CalculationHarness />)
  const before = captureDocument()
  const draft = {
    dirty: true,
    /**
     * Reject the draft save so the guarded operation cannot proceed.
     * @returns False to report the failed save.
     */
    save: vi.fn(() => false),
    discard: vi.fn(),
  }
  act(() => guard.register(draft))
  click(button(t('calculation.calculate')))
  expect(requestCalculation).toHaveBeenCalledOnce()
  expect(button(t('calculation.running')).disabled).toBe(true)
  expect(document.querySelectorAll('[role=status]')[0]?.textContent).toBe(t('calculation.running'))
  expect(guard.getSnapshot().asking).toBe(false)
  click(button(t('calculation.running')))
  expect(requestCalculation).toHaveBeenCalledOnce()
  act(() => {
    rejectRun(new Error('controlled transport failure'))
  })
  await eventually(() => expect(useCanvasStore.getState().calculationStatus).toBe('error'))
  expect(button(t('calculation.calculate')).disabled).toBe(false)
  expect(useCanvasStore.getState().calculationStatus).toBe('error')
  expect(document.querySelectorAll('[role=status]')[0]?.textContent).toBe(t('calculation.error'))
  expect(captureDocument()).toEqual(before)
  expect(history.canUndo).toBe(false)
  expect(draft.save).not.toHaveBeenCalled()
  expect(draft.discard).not.toHaveBeenCalled()
})
